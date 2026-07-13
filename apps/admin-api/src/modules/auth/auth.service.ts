import { AdminsRepository } from "@Modules/admins/admins.repository";
import { Result } from "@Types/result";
import { Injectable } from "@nestjs/common";
import type { LoginInput, MeOutput, TokenPair } from "@route-bastion/contracts";
import { AdminBlockedException } from "./exceptions/admin-blocked.exception";
import { InvalidCredentialsException } from "./exceptions/invalid-credentials.exception";
import { PasswordCreationPendingException } from "./exceptions/password-creation-pending.exception";
import { AccessTokenService } from "./services/access-token";
import { verify } from "./services/password";
import { SessionStore } from "./services/session.store";

@Injectable()
export class AuthService {
	constructor(
		private readonly admins: AdminsRepository,
		private readonly accessToken: AccessTokenService,
		private readonly sessions: SessionStore,
	) {}

	async login(input: LoginInput): Promise<Result<Error, TokenPair>> {
		const admin = await this.admins.getByEmail(input.email);

		if (!admin) {
			return [new InvalidCredentialsException(), null];
		}

		if (admin.status === "BLOCKED") {
			return [new AdminBlockedException(), null];
		}

		if (admin.isPasswordCreationPending || admin.passwordHash === null) {
			return [new PasswordCreationPendingException(), null];
		}

		const matches = await verify(admin.passwordHash, input.password);

		if (!matches) {
			return [new InvalidCredentialsException(), null];
		}

		return [null, await this.issueTokens(admin.id, admin.email)];
	}

	async refresh(refreshToken: string): Promise<Result<Error, TokenPair>> {
		const [error, rotated] = await this.sessions.rotate(refreshToken);

		if (error) {
			return [error, null];
		}

		const admin = await this.admins.getByID(rotated.adminId);

		if (!admin || admin.status === "BLOCKED") {
			await this.sessions.revoke(rotated.refreshToken);
			return [new AdminBlockedException(), null];
		}

		const accessToken = await this.accessToken.sign({
			sub: admin.id,
			email: admin.email,
		});

		return [null, { accessToken, refreshToken: rotated.refreshToken }];
	}

	async logout(refreshToken: string): Promise<void> {
		await this.sessions.revoke(refreshToken);
	}

	async me(adminId: string): Promise<Result<Error, MeOutput>> {
		const admin = await this.admins.getByID(adminId);

		if (!admin) {
			return [new InvalidCredentialsException(), null];
		}

		return [
			null,
			{
				id: admin.id,
				name: admin.name,
				email: admin.email,
				status: admin.status,
			},
		];
	}

	private async issueTokens(
		adminId: string,
		email: string,
	): Promise<TokenPair> {
		const accessToken = await this.accessToken.sign({ sub: adminId, email });
		const refreshToken = await this.sessions.create(adminId);

		return { accessToken, refreshToken };
	}
}
