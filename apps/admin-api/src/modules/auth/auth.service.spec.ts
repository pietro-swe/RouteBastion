import type { Admin } from "@Modules/admins/@types";
import type { AdminsRepository } from "@Modules/admins/admins.repository";
import type { Env } from "@Modules/config/env";
import type { EmailSender } from "@Modules/infra/email/email-sender";
import type { ConfigService } from "@nestjs/config";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthService } from "./auth.service";
import { AdminBlockedException } from "./exceptions/admin-blocked.exception";
import { InvalidCredentialsException } from "./exceptions/invalid-credentials.exception";
import { PasswordCreationPendingException } from "./exceptions/password-creation-pending.exception";
import { TokenInvalidException } from "./exceptions/token-invalid.exception";
import type { AccessTokenService } from "./services/access-token";
import { hash, verify } from "./services/password";
import type { SessionStore } from "./services/session.store";
import type { TokenStore } from "./services/token.store";

vi.mock("./services/password", () => ({ verify: vi.fn(), hash: vi.fn() }));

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
let tokens: TokenStore;
let email: EmailSender;
let config: ConfigService<Env, true>;
let service: AuthService;

beforeEach(() => {
	vi.clearAllMocks();

	admins = {
		getByEmail: vi.fn(),
		getByID: vi.fn(),
		setPassword: vi.fn().mockResolvedValue(undefined),
	} as unknown as AdminsRepository;

	accessToken = {
		sign: vi.fn().mockResolvedValue("access-token"),
	} as unknown as AccessTokenService;

	sessions = {
		create: vi.fn().mockResolvedValue("refresh-token"),
		rotate: vi.fn(),
		revoke: vi.fn().mockResolvedValue(undefined),
		revokeAllForAdmin: vi.fn().mockResolvedValue(undefined),
	} as unknown as SessionStore;

	tokens = {
		issue: vi.fn().mockResolvedValue("raw-token"),
		consume: vi.fn(),
	} as unknown as TokenStore;

	email = {
		send: vi.fn().mockResolvedValue(undefined),
	} as unknown as EmailSender;

	config = {
		get: vi.fn((key: string) =>
			key === "ADMIN_UI_URL" ? "https://admin.rb.io" : 3600,
		),
	} as unknown as ConfigService<Env, true>;

	service = new AuthService(
		admins,
		accessToken,
		sessions,
		tokens,
		email,
		config,
	);
});

describe("AuthService.login", () => {
	it("issues an access + refresh token for valid credentials (AUTH-01)", async () => {
		vi.mocked(admins.getByEmail).mockResolvedValue(makeAdmin());
		vi.mocked(verify).mockResolvedValue(true);

		const [error, result] = await service.login({
			email: "ana@rb.io",
			password: "correct-horse-battery",
		});

		expect(error).toBeNull();
		expect(result).toEqual({
			accessToken: "access-token",
			refreshToken: "refresh-token",
		});
	});

	it("rejects an unknown email with invalid credentials (AUTH-02)", async () => {
		vi.mocked(admins.getByEmail).mockResolvedValue(null);

		const [error, result] = await service.login({
			email: "nobody@rb.io",
			password: "whatever",
		});

		expect(result).toBeNull();
		expect(error).toBeInstanceOf(InvalidCredentialsException);
	});

	it("rejects a wrong password with invalid credentials (AUTH-02)", async () => {
		vi.mocked(admins.getByEmail).mockResolvedValue(makeAdmin());
		vi.mocked(verify).mockResolvedValue(false);

		const [error, result] = await service.login({
			email: "ana@rb.io",
			password: "wrong",
		});

		expect(result).toBeNull();
		expect(error).toBeInstanceOf(InvalidCredentialsException);
	});

	it("rejects a blocked admin regardless of password (AUTH-03)", async () => {
		vi.mocked(admins.getByEmail).mockResolvedValue(
			makeAdmin({ status: "BLOCKED" }),
		);

		const [error, result] = await service.login({
			email: "ana@rb.io",
			password: "correct-horse-battery",
		});

		expect(result).toBeNull();
		expect(error).toBeInstanceOf(AdminBlockedException);
		expect(verify).not.toHaveBeenCalled();
	});

	it("rejects an admin with a pending password (AUTH-04)", async () => {
		vi.mocked(admins.getByEmail).mockResolvedValue(
			makeAdmin({ isPasswordCreationPending: true, passwordHash: null }),
		);

		const [error, result] = await service.login({
			email: "ana@rb.io",
			password: "whatever",
		});

		expect(result).toBeNull();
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

		const [error, result] = await service.refresh("refresh-token-1");

		expect(error).toBeNull();
		expect(result).toEqual({
			accessToken: "access-token",
			refreshToken: "refresh-token-2",
		});
	});

	it("rejects an invalid/expired refresh token (AUTH-07)", async () => {
		vi.mocked(sessions.rotate).mockResolvedValue([
			new Error("refresh token invalid"),
			null,
		]);

		const [error, result] = await service.refresh("bad-token");

		expect(result).toBeNull();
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

		const [error, result] = await service.refresh("refresh-token-1");

		expect(result).toBeNull();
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

describe("AuthService.sendInvite", () => {
	it("issues an invite token and emails the set-password link (AUTH-14)", async () => {
		vi.mocked(admins.getByID).mockResolvedValue(makeAdmin());

		const [error] = await service.sendInvite(
			"018f8c2a-0000-7000-8000-000000000000",
		);

		expect(error).toBeNull();
		expect(tokens.issue).toHaveBeenCalledWith(
			"invite",
			"018f8c2a-0000-7000-8000-000000000000",
			3600,
		);
		expect(email.send).toHaveBeenCalledWith(
			expect.objectContaining({
				to: "ana@rb.io",
				html: expect.stringContaining(
					"https://admin.rb.io/auth/set-password?token=raw-token",
				),
			}),
		);
	});

	it("fails when the admin does not exist", async () => {
		vi.mocked(admins.getByID).mockResolvedValue(null);

		const [error] = await service.sendInvite("missing");

		expect(error).not.toBeNull();
		expect(email.send).not.toHaveBeenCalled();
	});
});

describe("AuthService.setPassword", () => {
	it("consumes the token and stores the hashed password (AUTH-15)", async () => {
		vi.mocked(tokens.consume).mockResolvedValue([
			null,
			"018f8c2a-0000-7000-8000-000000000000",
		]);
		vi.mocked(hash).mockResolvedValue("new-argon-hash");

		const [error] = await service.setPassword("raw-token", "a-strong-pass-123");

		expect(error).toBeNull();
		expect(admins.setPassword).toHaveBeenCalledWith(
			"018f8c2a-0000-7000-8000-000000000000",
			"new-argon-hash",
		);
	});

	it("rejects an invalid/used invite token (AUTH-16)", async () => {
		vi.mocked(tokens.consume).mockResolvedValue([
			new TokenInvalidException(),
			null,
		]);

		const [error] = await service.setPassword("bad-token", "a-strong-pass-123");

		expect(error).toBeInstanceOf(TokenInvalidException);
		expect(admins.setPassword).not.toHaveBeenCalled();
	});
});

describe("AuthService.requestReset", () => {
	it("issues a reset token and emails the link for a known account (AUTH-19)", async () => {
		vi.mocked(admins.getByEmail).mockResolvedValue(makeAdmin());

		await service.requestReset("ana@rb.io");

		expect(tokens.issue).toHaveBeenCalledWith(
			"reset",
			"018f8c2a-0000-7000-8000-000000000000",
			3600,
		);
		expect(email.send).toHaveBeenCalled();
	});

	it("does nothing for an unknown account (no enumeration) (AUTH-19)", async () => {
		vi.mocked(admins.getByEmail).mockResolvedValue(null);

		await service.requestReset("nobody@rb.io");

		expect(tokens.issue).not.toHaveBeenCalled();
		expect(email.send).not.toHaveBeenCalled();
	});
});

describe("AuthService.confirmReset", () => {
	it("stores the new password and revokes all sessions (AUTH-20)", async () => {
		vi.mocked(tokens.consume).mockResolvedValue([null, "admin-1"]);
		vi.mocked(hash).mockResolvedValue("new-hash");

		const [error] = await service.confirmReset(
			"reset-token",
			"a-strong-pass-123",
		);

		expect(error).toBeNull();
		expect(admins.setPassword).toHaveBeenCalledWith("admin-1", "new-hash");
		expect(sessions.revokeAllForAdmin).toHaveBeenCalledWith("admin-1");
	});

	it("rejects an invalid/used reset token (AUTH-21)", async () => {
		vi.mocked(tokens.consume).mockResolvedValue([
			new TokenInvalidException(),
			null,
		]);

		const [error] = await service.confirmReset(
			"bad-token",
			"a-strong-pass-123",
		);

		expect(error).toBeInstanceOf(TokenInvalidException);
		expect(admins.setPassword).not.toHaveBeenCalled();
		expect(sessions.revokeAllForAdmin).not.toHaveBeenCalled();
	});
});
