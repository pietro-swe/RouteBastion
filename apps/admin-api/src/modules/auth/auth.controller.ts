import { env } from "@Modules/config/env";
import { SchemaResponse } from "@Shared/http/decorators/schema-response";
import { ErrorOutput } from "@Shared/http/outputs/error";
import {
	BadRequestException,
	Body,
	Controller,
	ForbiddenException,
	Get,
	HttpCode,
	HttpStatus,
	NotFoundException,
	Post,
	UnauthorizedException,
} from "@nestjs/common";
import {
	ApiForbiddenResponse,
	ApiNoContentResponse,
	ApiTags,
	ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { seconds, Throttle } from "@nestjs/throttler";
import { AuthService } from "./auth.service";
import {
	type AuthenticatedAdmin,
	CurrentAdmin,
} from "./decorators/current-admin.decorator";
import { Public } from "./decorators/public.decorator";
import { AdminBlockedException } from "./exceptions/admin-blocked.exception";
import { PasswordCreationPendingException } from "./exceptions/password-creation-pending.exception";
import { ConfirmResetInput } from "./inputs/confirm-reset";
import { LoginInput } from "./inputs/login";
import { RefreshTokenInput } from "./inputs/refresh-token";
import { RequestResetInput } from "./inputs/request-reset";
import { ResendInviteInput } from "./inputs/resend-invite";
import { SetPasswordInput } from "./inputs/set-password";
import { MeOutput } from "./outputs/me";
import { TokenPairOutput } from "./outputs/token-pair";

@Controller("auth")
@ApiTags("auth")
export class AuthController {
	constructor(private readonly service: AuthService) {}

	@Post("login")
	@Public()
	@Throttle({
		default: {
			limit: env.THROTTLE_LOGIN_LIMIT,
			ttl: seconds(env.THROTTLE_LOGIN_TTL),
		},
	})
	@HttpCode(HttpStatus.OK)
	@SchemaResponse({
		status: HttpStatus.OK,
		schema: TokenPairOutput,
		description: "Issued access and refresh tokens",
	})
	@ApiUnauthorizedResponse({ standardSchema: ErrorOutput })
	@ApiForbiddenResponse({ standardSchema: ErrorOutput })
	async login(
		@Body({ schema: LoginInput }) input: LoginInput,
	): Promise<TokenPairOutput> {
		const [error, tokens] = await this.service.login(input);

		if (error) {
			throw this.toHttpException(error);
		}

		return tokens;
	}

	@Post("refresh")
	@Public()
	@HttpCode(HttpStatus.OK)
	@SchemaResponse({
		status: HttpStatus.OK,
		schema: TokenPairOutput,
		description: "Rotated access and refresh tokens",
	})
	@ApiUnauthorizedResponse({ standardSchema: ErrorOutput })
	async refresh(
		@Body({ schema: RefreshTokenInput }) input: RefreshTokenInput,
	): Promise<TokenPairOutput> {
		const [error, tokens] = await this.service.refresh(input.refreshToken);

		if (error) {
			throw new UnauthorizedException({ error: "Invalid refresh token" });
		}

		return tokens;
	}

	@Post("logout")
	@Public()
	@HttpCode(HttpStatus.NO_CONTENT)
	@ApiNoContentResponse({ description: "Session revoked" })
	async logout(
		@Body({ schema: RefreshTokenInput }) input: RefreshTokenInput,
	): Promise<void> {
		await this.service.logout(input.refreshToken);
	}

	@Get("me")
	@SchemaResponse({
		status: HttpStatus.OK,
		schema: MeOutput,
		description: "The currently authenticated admin",
	})
	@ApiUnauthorizedResponse({ standardSchema: ErrorOutput })
	async me(@CurrentAdmin() admin: AuthenticatedAdmin): Promise<MeOutput> {
		const [error, me] = await this.service.me(admin.id);

		if (error) {
			throw new UnauthorizedException();
		}

		return me;
	}

	@Post("set-password")
	@Public()
	@HttpCode(HttpStatus.NO_CONTENT)
	@ApiNoContentResponse({ description: "Password set from an invite token" })
	async setPassword(
		@Body({ schema: SetPasswordInput }) input: SetPasswordInput,
	): Promise<void> {
		const [error] = await this.service.setPassword(input.token, input.password);

		if (error) {
			throw new BadRequestException({ error: error.message });
		}
	}

	@Post("invite/resend")
	@HttpCode(HttpStatus.NO_CONTENT)
	@ApiNoContentResponse({ description: "Invite email re-sent" })
	async resendInvite(
		@Body({ schema: ResendInviteInput }) input: ResendInviteInput,
	): Promise<void> {
		const [error] = await this.service.sendInvite(input.adminId);

		if (error) {
			throw new NotFoundException({ error: error.message });
		}
	}

	@Post("password-reset/request")
	@Public()
	@Throttle({
		default: {
			limit: env.THROTTLE_LOGIN_LIMIT,
			ttl: seconds(env.THROTTLE_LOGIN_TTL),
		},
	})
	@HttpCode(HttpStatus.NO_CONTENT)
	@ApiNoContentResponse({
		description: "A reset email is sent when the account exists",
	})
	async requestReset(
		@Body({ schema: RequestResetInput }) input: RequestResetInput,
	): Promise<void> {
		await this.service.requestReset(input.email);
	}

	@Post("password-reset/confirm")
	@Public()
	@HttpCode(HttpStatus.NO_CONTENT)
	@ApiNoContentResponse({ description: "Password reset from a reset token" })
	async confirmReset(
		@Body({ schema: ConfirmResetInput }) input: ConfirmResetInput,
	): Promise<void> {
		const [error] = await this.service.confirmReset(
			input.token,
			input.password,
		);

		if (error) {
			throw new BadRequestException({ error: error.message });
		}
	}

	private toHttpException(error: Error): Error {
		if (error instanceof AdminBlockedException) {
			return new ForbiddenException({ error: error.message });
		}

		if (error instanceof PasswordCreationPendingException) {
			return new UnauthorizedException({ error: error.message });
		}

		return new UnauthorizedException({ error: "Invalid email or password" });
	}
}
