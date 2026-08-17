import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it } from "vitest";
import router, { resolveNavigation, routes } from "./index";

describe("resolveNavigation", () => {
	it("redirects to login when a protected route is opened without a session (AUTH-09)", () => {
		expect(resolveNavigation({ requiresAuth: true }, false)).toBe(routes.Login);
	});

	it("allows a protected route when authenticated", () => {
		expect(resolveNavigation({ requiresAuth: true }, true)).toBe(true);
	});

	it("redirects an authenticated admin away from a guest-only route (AUTH-10)", () => {
		expect(resolveNavigation({ guestOnly: true }, true)).toBe(routes.Dashboard);
	});

	it("allows a guest-only route without a session", () => {
		expect(resolveNavigation({ guestOnly: true }, false)).toBe(true);
	});

	it("allows routes with no auth meta", () => {
		expect(resolveNavigation({}, false)).toBe(true);
		expect(resolveNavigation({}, true)).toBe(true);
	});
});

describe("providers route", () => {
	beforeEach(() => {
		setActivePinia(createPinia());
		localStorage.clear();
	});

	it("resolves an unauthenticated visit to the providers path to the login route", async () => {
		await router.push(routes.Providers);

		expect(router.currentRoute.value.path).toBe(routes.Login);
	});
});
