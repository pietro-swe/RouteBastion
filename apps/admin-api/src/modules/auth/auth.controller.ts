import { env } from "@Modules/config/env";
import { ErrorOutput } from "@Shared/http/outputs/error";
import {
	Body,
	Controller,
	ForbiddenException,
	Get,
	HttpCode,
	HttpStatus,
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
import { ZodResponse } from "nestjs-zod";
import { AuthService } from "./auth.service";
import {
	type AuthenticatedAdmin,
	CurrentAdmin,
} from "./decorators/current-admin.decorator";
import { Public } from "./decorators/public.decorator";
import { AdminBlockedException } from "./exceptions/admin-blocked.exception";
import { PasswordCreationPendingException } from "./exceptions/password-creation-pending.exception";
import { LoginInput } from "./inputs/login";
import { RefreshTokenInput } from "./inputs/refresh-token";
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
	@ZodResponse({
		status: HttpStatus.OK,
		type: TokenPairOutput,
		description: "Issued access and refresh tokens",
	})
	@ApiUnauthorizedResponse({ type: ErrorOutput.Output })
	@ApiForbiddenResponse({ type: ErrorOutput.Output })
	async login(@Body() input: LoginInput): Promise<TokenPairOutput> {
		const [error, tokens] = await this.service.login(input);

		if (error) {
			throw toHttpException(error);
		}

		return tokens;
	}

	@Post("refresh")
	@Public()
	@HttpCode(HttpStatus.OK)
	@ZodResponse({
		status: HttpStatus.OK,
		type: TokenPairOutput,
		description: "Rotated access and refresh tokens",
	})
	@ApiUnauthorizedResponse({ type: ErrorOutput.Output })
	async refresh(@Body() input: RefreshTokenInput): Promise<TokenPairOutput> {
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
	async logout(@Body() input: RefreshTokenInput): Promise<void> {
		await this.service.logout(input.refreshToken);
	}

	@Get("me")
	@ZodResponse({
		status: HttpStatus.OK,
		type: MeOutput,
		description: "The currently authenticated admin",
	})
	@ApiUnauthorizedResponse({ type: ErrorOutput.Output })
	async me(@CurrentAdmin() admin: AuthenticatedAdmin): Promise<MeOutput> {
		const [error, me] = await this.service.me(admin.id);

		if (error) {
			throw new UnauthorizedException();
		}

		return me;
	}
}

function toHttpException(error: Error): Error {
	if (error instanceof AdminBlockedException) {
		return new ForbiddenException({ error: error.message });
	}

	if (error instanceof PasswordCreationPendingException) {
		return new UnauthorizedException({ error: error.message });
	}

	return new UnauthorizedException({ error: "Invalid email or password" });
}
