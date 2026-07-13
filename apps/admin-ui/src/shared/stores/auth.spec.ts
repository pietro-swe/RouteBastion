import type { MeOutput } from "@route-bastion/contracts";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthService } from "@/modules/auth/services/auth.service";
import { ACCESS_TOKEN_KEY, REFRESH_TOKEN_KEY } from "@/shared/http/tokens";
import { useAuthStore } from "./auth";

vi.mock("@/modules/auth/services/auth.service", () => ({
	AuthService: {
		login: vi.fn(),
		logout: vi.fn(),
		me: vi.fn(),
		setPassword: vi.fn(),
		requestReset: vi.fn(),
		confirmReset: vi.fn(),
	},
}));

const admin: MeOutput = {
	id: "018f8c2a-0000-7000-8000-000000000000",
	name: "Ana Lima",
	email: "ana@rb.io",
	status: "ACTIVE",
};

beforeEach(() => {
	setActivePinia(createPinia());
	localStorage.clear();
	vi.clearAllMocks();
});

describe("Auth store", () => {
	it("login stores tokens and loads the admin (AUTH-01/AUTH-13)", async () => {
		vi.mocked(AuthService.login).mockResolvedValue({
			accessToken: "acc",
			refreshToken: "ref",
		});
		vi.mocked(AuthService.me).mockResolvedValue(admin);
		const store = useAuthStore();

		await store.login("ana@rb.io", "the-password");

		expect(store.isAuthenticated).toBe(true);
		expect(store.admin).toEqual(admin);
		expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBe("acc");
		expect(localStorage.getItem(REFRESH_TOKEN_KEY)).toBe("ref");
	});

	it("logout revokes the session and clears state (AUTH-11)", async () => {
		localStorage.setItem(ACCESS_TOKEN_KEY, "acc");
		localStorage.setItem(REFRESH_TOKEN_KEY, "ref");
		const store = useAuthStore();

		await store.logout();

		expect(AuthService.logout).toHaveBeenCalledWith("ref");
		expect(store.isAuthenticated).toBe(false);
		expect(store.admin).toBeNull();
		expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull();
	});

	it("hydrate loads the admin when a token is present (AUTH-12)", async () => {
		localStorage.setItem(ACCESS_TOKEN_KEY, "acc");
		vi.mocked(AuthService.me).mockResolvedValue(admin);
		const store = useAuthStore();

		await store.hydrate();

		expect(store.admin).toEqual(admin);
	});

	it("hydrate clears the session when /me fails (AUTH-12)", async () => {
		localStorage.setItem(ACCESS_TOKEN_KEY, "acc");
		vi.mocked(AuthService.me).mockRejectedValue(new Error("401"));
		const store = useAuthStore();

		await store.hydrate();

		expect(store.admin).toBeNull();
		expect(store.isAuthenticated).toBe(false);
		expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull();
	});

	it("delegates set-password / reset flows to the service (AUTH-15/19/20)", async () => {
		const store = useAuthStore();

		await store.setPassword("invite-tok", "a-brand-new-pass-1");
		await store.requestReset("ana@rb.io");
		await store.confirmReset("reset-tok", "another-fresh-pass-2");

		expect(AuthService.setPassword).toHaveBeenCalledWith({
			token: "invite-tok",
			password: "a-brand-new-pass-1",
		});
		expect(AuthService.requestReset).toHaveBeenCalledWith({
			email: "ana@rb.io",
		});
		expect(AuthService.confirmReset).toHaveBeenCalledWith({
			token: "reset-tok",
			password: "another-fresh-pass-2",
		});
	});
});
