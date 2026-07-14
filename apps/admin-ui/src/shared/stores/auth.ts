import type { MeOutput, TokenPair } from "@route-bastion/contracts";
import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { AuthService } from "@/modules/auth/services/auth.service";
import {
	clearTokens,
	getAccessToken,
	getRefreshToken,
	setTokens,
} from "@/shared/http/tokens";

export const useAuthStore = defineStore("Auth", () => {
	const admin = ref<MeOutput | null>(null);
	const accessToken = ref<string | null>(getAccessToken());
	const refreshToken = ref<string | null>(getRefreshToken());

	const isAuthenticated = computed(() => accessToken.value !== null);

	function persist(tokens: TokenPair) {
		accessToken.value = tokens.accessToken;
		refreshToken.value = tokens.refreshToken;
		setTokens(tokens);
	}

	function clear() {
		admin.value = null;
		accessToken.value = null;
		refreshToken.value = null;
		clearTokens();
	}

	async function login(email: string, password: string) {
		persist(await AuthService.login({ email, password }));
		admin.value = await AuthService.me();
	}

	async function logout() {
		if (refreshToken.value) {
			try {
				await AuthService.logout(refreshToken.value);
			} catch {
				// A network failure on logout still clears the local session.
			}
		}

		clear();
	}

	async function hydrate() {
		if (!accessToken.value) {
			return;
		}

		try {
			admin.value = await AuthService.me();
		} catch {
			clear();
		}
	}

	function setPassword(token: string, password: string) {
		return AuthService.setPassword({ token, password });
	}

	function requestReset(email: string) {
		return AuthService.requestReset({ email });
	}

	function confirmReset(token: string, password: string) {
		return AuthService.confirmReset({ token, password });
	}

	return {
		admin,
		accessToken,
		refreshToken,
		isAuthenticated,
		login,
		logout,
		hydrate,
		setPassword,
		requestReset,
		confirmReset,
	};
});
