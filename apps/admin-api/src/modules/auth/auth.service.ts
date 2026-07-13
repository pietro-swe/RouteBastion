import { AdminsRepository } from "@Modules/admins/admins.repository";
import type { Env } from "@Modules/config/env";
import { EmailSender } from "@Modules/infra/email/email-sender";
import { inviteEmail, resetEmail } from "@Modules/infra/email/templates";
import { Result } from "@Types/result";
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { LoginInput, MeOutput, TokenPair } from "@route-bastion/contracts";
import { AdminBlockedException } from "./exceptions/admin-blocked.exception";
import { InvalidCredentialsException } from "./exceptions/invalid-credentials.exception";
import { PasswordCreationPendingException } from "./exceptions/password-creation-pending.exception";
import { AccessTokenService } from "./services/access-token";
import { hash, verify } from "./services/password";
import { SessionStore } from "./services/session.store";
import { TokenStore } from "./services/token.store";

@Injectable()
export class AuthService {
	constructor(
		private readonly admins: AdminsRepository,
		private readonly accessToken: AccessTokenService,
		private readonly sessions: SessionStore,
		private readonly tokens: TokenStore,
		private readonly email: EmailSender,
		private readonly config: ConfigService<Env, true>,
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

	async sendInvite(adminId: string): Promise<Result<Error, void>> {
		const admin = await this.admins.getByID(adminId);

		if (!admin) {
			return [new Error("Admin not found"), null];
		}

		const token = await this.tokens.issue(
			"invite",
			adminId,
			this.config.get("INVITE_TTL"),
		);
		const url = `${this.config.get("ADMIN_UI_URL")}/auth/set-password?token=${token}`;

		await this.email.send(inviteEmail(admin.email, url));

		return [null, undefined];
	}

	async setPassword(
		token: string,
		password: string,
	): Promise<Result<Error, void>> {
		const [error, adminId] = await this.tokens.consume("invite", token);

		if (error) {
			return [error, null];
		}

		await this.admins.setPassword(adminId, await hash(password));

		return [null, undefined];
	}

	async requestReset(email: string): Promise<void> {
		const admin = await this.admins.getByEmail(email);

		if (!admin) {
			return;
		}

		try {
			const token = await this.tokens.issue(
				"reset",
				admin.id,
				this.config.get("RESET_TTL"),
			);
			const url = `${this.config.get("ADMIN_UI_URL")}/auth/reset-password?token=${token}`;

			await this.email.send(resetEmail(admin.email, url));
		} catch {
			// Swallow delivery failures so the response is identical whether or
			// not the email exists (no account enumeration).
		}
	}

	async confirmReset(
		token: string,
		password: string,
	): Promise<Result<Error, void>> {
		const [error, adminId] = await this.tokens.consume("reset", token);

		if (error) {
			return [error, null];
		}

		await this.admins.setPassword(adminId, await hash(password));
		await this.sessions.revokeAllForAdmin(adminId);

		return [null, undefined];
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
