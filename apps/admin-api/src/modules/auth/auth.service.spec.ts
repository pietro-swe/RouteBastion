import type { Admin } from "@Modules/admins/@types";
import type { AdminsRepository } from "@Modules/admins/admins.repository";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthService } from "./auth.service";
import { AdminBlockedException } from "./exceptions/admin-blocked.exception";
import { InvalidCredentialsException } from "./exceptions/invalid-credentials.exception";
import { PasswordCreationPendingException } from "./exceptions/password-creation-pending.exception";
import type { AccessTokenService } from "./services/access-token";
import { verify } from "./services/password";
import type { SessionStore } from "./services/session.store";

vi.mock("./services/password", () => ({ verify: vi.fn() }));

function makeAdmin(overrides: Partial<Admin> = {}): Admin {
	return {
		id: "018f8c2a-0000-7000-8000-000000000000",
		name: "Ana Lima",
		email: "ana@rb.io",
		birthDate: new Date("1990-04-12"),
		passwordHash: "argon-hash",
		status: "ACTIVE",
		statusChangedAt: null,
		isPasswordCreationPending: false,
		createdAt: new Date("2026-06-15"),
		modifiedAt: null,
		...overrides,
	};
}

let admins: AdminsRepository;
let accessToken: AccessTokenService;
let sessions: SessionStore;
let service: AuthService;

beforeEach(() => {
	vi.clearAllMocks();

	admins = {
		getByEmail: vi.fn(),
		getByID: vi.fn(),
	} as unknown as AdminsRepository;

	accessToken = {
		sign: vi.fn().mockResolvedValue("access-token"),
	} as unknown as AccessTokenService;

	sessions = {
		create: vi.fn().mockResolvedValue("refresh-token"),
		rotate: vi.fn(),
		revoke: vi.fn().mockResolvedValue(undefined),
	} as unknown as SessionStore;

	service = new AuthService(admins, accessToken, sessions);
});

describe("AuthService.login", () => {
	it("issues an access + refresh token for valid credentials (AUTH-01)", async () => {
		vi.mocked(admins.getByEmail).mockResolvedValue(makeAdmin());
		vi.mocked(verify).mockResolvedValue(true);

		const [error, tokens] = await service.login({
			email: "ana@rb.io",
			password: "correct-horse-battery",
		});

		expect(error).toBeNull();
		expect(tokens).toEqual({
			accessToken: "access-token",
			refreshToken: "refresh-token",
		});
	});

	it("rejects an unknown email with invalid credentials (AUTH-02)", async () => {
		vi.mocked(admins.getByEmail).mockResolvedValue(null);

		const [error, tokens] = await service.login({
			email: "nobody@rb.io",
			password: "whatever",
		});

		expect(tokens).toBeNull();
		expect(error).toBeInstanceOf(InvalidCredentialsException);
	});

	it("rejects a wrong password with invalid credentials (AUTH-02)", async () => {
		vi.mocked(admins.getByEmail).mockResolvedValue(makeAdmin());
		vi.mocked(verify).mockResolvedValue(false);

		const [error, tokens] = await service.login({
			email: "ana@rb.io",
			password: "wrong",
		});

		expect(tokens).toBeNull();
		expect(error).toBeInstanceOf(InvalidCredentialsException);
	});

	it("rejects a blocked admin regardless of password (AUTH-03)", async () => {
		vi.mocked(admins.getByEmail).mockResolvedValue(
			makeAdmin({ status: "BLOCKED" }),
		);

		const [error, tokens] = await service.login({
			email: "ana@rb.io",
			password: "correct-horse-battery",
		});

		expect(tokens).toBeNull();
		expect(error).toBeInstanceOf(AdminBlockedException);
		expect(verify).not.toHaveBeenCalled();
	});

	it("rejects an admin with a pending password (AUTH-04)", async () => {
		vi.mocked(admins.getByEmail).mockResolvedValue(
			makeAdmin({ isPasswordCreationPending: true, passwordHash: null }),
		);

		const [error, tokens] = await service.login({
			email: "ana@rb.io",
			password: "whatever",
		});

		expect(tokens).toBeNull();
		expect(error).toBeInstanceOf(PasswordCreationPendingException);
	});
});

describe("AuthService.refresh", () => {
	it("rotates the session and issues a fresh access token (AUTH-06)", async () => {
		vi.mocked(sessions.rotate).mockResolvedValue([
			null,
			{
				refreshToken: "refresh-token-2",
				adminId: "018f8c2a-0000-7000-8000-000000000000",
			},
		]);
		vi.mocked(admins.getByID).mockResolvedValue(makeAdmin());

		const [error, tokens] = await service.refresh("refresh-token-1");

		expect(error).toBeNull();
		expect(tokens).toEqual({
			accessToken: "access-token",
			refreshToken: "refresh-token-2",
		});
	});

	it("rejects an invalid/expired refresh token (AUTH-07)", async () => {
		vi.mocked(sessions.rotate).mockResolvedValue([
			new Error("refresh token invalid"),
			null,
		]);

		const [error, tokens] = await service.refresh("bad-token");

		expect(tokens).toBeNull();
		expect(error).not.toBeNull();
	});

	it("revokes and rejects when the admin became blocked (AUTH-03)", async () => {
		vi.mocked(sessions.rotate).mockResolvedValue([
			null,
			{
				refreshToken: "refresh-token-2",
				adminId: "018f8c2a-0000-7000-8000-000000000000",
			},
		]);
		vi.mocked(admins.getByID).mockResolvedValue(
			makeAdmin({ status: "BLOCKED" }),
		);

		const [error, tokens] = await service.refresh("refresh-token-1");

		expect(tokens).toBeNull();
		expect(error).toBeInstanceOf(AdminBlockedException);
		expect(sessions.revoke).toHaveBeenCalledWith("refresh-token-2");
	});
});

describe("AuthService.logout / me", () => {
	it("revokes the refresh token on logout (AUTH-11)", async () => {
		await service.logout("refresh-token-1");

		expect(sessions.revoke).toHaveBeenCalledWith("refresh-token-1");
	});

	it("returns the current admin subset (AUTH-12)", async () => {
		vi.mocked(admins.getByID).mockResolvedValue(makeAdmin());

		const [error, me] = await service.me(
			"018f8c2a-0000-7000-8000-000000000000",
		);

		expect(error).toBeNull();
		expect(me).toEqual({
			id: "018f8c2a-0000-7000-8000-000000000000",
			name: "Ana Lima",
			email: "ana@rb.io",
			status: "ACTIVE",
		});
	});

	it("rejects me() for an unknown admin id (AUTH-12)", async () => {
		vi.mocked(admins.getByID).mockResolvedValue(null);

		const [error, me] = await service.me("missing");

		expect(me).toBeNull();
		expect(error).not.toBeNull();
	});
});
