import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http } from "./client";
import { ACCESS_TOKEN_KEY, REFRESH_TOKEN_KEY } from "./tokens";

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
}

function authHeaderOf(call: unknown[] | undefined): string | null {
	const [input, init] = (call ?? []) as [
		Request | string | undefined,
		RequestInit | undefined,
	];

	if (input instanceof Request) {
		return input.headers.get("Authorization");
	}

	return new Headers(init?.headers).get("Authorization");
}

beforeEach(() => {
	vi.stubGlobal("fetch", fetchMock);
	fetchMock.mockReset();
	localStorage.clear();
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("http client", () => {
	it("attaches the stored access token as a bearer (AUTH-06)", async () => {
		localStorage.setItem(ACCESS_TOKEN_KEY, "acc-1");
		fetchMock.mockResolvedValue(jsonResponse({ ok: true }));

		await http.get("auth/me").json();

		expect(authHeaderOf(fetchMock.mock.calls[0])).toBe("Bearer acc-1");
	});

	it("refreshes once on 401 and retries with the new token (AUTH-08)", async () => {
		localStorage.setItem(ACCESS_TOKEN_KEY, "old-acc");
		localStorage.setItem(REFRESH_TOKEN_KEY, "ref-1");
		fetchMock
			.mockResolvedValueOnce(jsonResponse({ error: "unauthorized" }, 401))
			.mockResolvedValueOnce(
				jsonResponse({ accessToken: "new-acc", refreshToken: "new-ref" }),
			)
			.mockResolvedValueOnce(jsonResponse({ ok: true }));

		const result = await http.get("auth/me").json();

		expect(result).toEqual({ ok: true });
		expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBe("new-acc");
		expect(localStorage.getItem(REFRESH_TOKEN_KEY)).toBe("new-ref");
		expect(authHeaderOf(fetchMock.mock.calls[2])).toBe("Bearer new-acc");
	});

	it("clears tokens and redirects when the refresh fails (AUTH-08)", async () => {
		const assign = vi.fn();
		Object.defineProperty(window, "location", {
			configurable: true,
			value: { pathname: "/dashboard", assign },
		});
		localStorage.setItem(ACCESS_TOKEN_KEY, "old-acc");
		localStorage.setItem(REFRESH_TOKEN_KEY, "ref-1");
		fetchMock
			.mockResolvedValueOnce(jsonResponse({ error: "unauthorized" }, 401))
			.mockResolvedValueOnce(jsonResponse({ error: "bad" }, 401));

		await expect(http.get("auth/me").json()).rejects.toThrow();

		expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull();
		expect(localStorage.getItem(REFRESH_TOKEN_KEY)).toBeNull();
		expect(assign).toHaveBeenCalledWith("/auth");
	});
});
