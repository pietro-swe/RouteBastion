import type {
	ConfirmResetInput,
	LoginInput,
	MeOutput,
	RequestResetInput,
	SetPasswordInput,
	TokenPair,
} from "@route-bastion/contracts";
import { authHttp, http } from "@/shared/http/client";

export class AuthService {
	static login(input: LoginInput): Promise<TokenPair> {
		return authHttp.post("auth/login", { json: input }).json<TokenPair>();
	}

	static logout(refreshToken: string): Promise<void> {
		return authHttp
			.post("auth/logout", { json: { refreshToken } })
			.then(() => undefined);
	}

	static me(): Promise<MeOutput> {
		return http.get("auth/me").json<MeOutput>();
	}

	static setPassword(input: SetPasswordInput): Promise<void> {
		return authHttp
			.post("auth/set-password", { json: input })
			.then(() => undefined);
	}

	static requestReset(input: RequestResetInput): Promise<void> {
		return authHttp
			.post("auth/password-reset/request", { json: input })
			.then(() => undefined);
	}

	static confirmReset(input: ConfirmResetInput): Promise<void> {
		return authHttp
			.post("auth/password-reset/confirm", { json: input })
			.then(() => undefined);
	}
}
