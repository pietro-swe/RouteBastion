import ky from "ky";
import {
	clearTokens,
	getAccessToken,
	getRefreshToken,
	type StoredTokens,
	setTokens,
} from "./tokens";

const prefix = import.meta.env.VITE_API_URL;

/**
 * Bare client for public auth endpoints (login/logout/set-password/reset) and
 * for the refresh call itself — no bearer injection and no 401→refresh loop.
 */
export const authHttp = ky.create({ prefix });

async function refreshAccessToken(): Promise<string | null> {
	const refreshToken = getRefreshToken();

	if (!refreshToken) {
		return null;
	}

	try {
		const tokens = await authHttp
			.post("auth/refresh", { json: { refreshToken } })
			.json<StoredTokens>();

		setTokens(tokens);

		return tokens.accessToken;
	} catch {
		return null;
	}
}

function redirectToLogin(): void {
	if (
		typeof window !== "undefined" &&
		!window.location.pathname.startsWith("/auth")
	) {
		window.location.assign("/auth");
	}
}

/** Authenticated client: attaches the bearer and refreshes once on a 401. */
export const http = ky.create({
	prefix,
	hooks: {
		beforeRequest: [
			({ request }) => {
				const token = getAccessToken();

				if (token) {
					request.headers.set("Authorization", `Bearer ${token}`);
				}
			},
		],
		afterResponse: [
			async ({ request, response }) => {
				if (response.status !== 401 || request.headers.has("x-rb-retry")) {
					return response;
				}

				const token = await refreshAccessToken();

				if (!token) {
					clearTokens();
					redirectToLogin();

					return response;
				}

				request.headers.set("Authorization", `Bearer ${token}`);
				request.headers.set("x-rb-retry", "1");

				return http(request);
			},
		],
	},
});
