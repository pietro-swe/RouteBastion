import type { Env } from "@Modules/config/env";
import { Result } from "@Types/result";
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";

export interface AccessTokenClaims {
	sub: string;
	email: string;
	iat: number;
	exp: number;
}

@Injectable()
export class AccessTokenService {
	constructor(
		private readonly jwtService: JwtService,
		private readonly configService: ConfigService<Env, true>,
	) {}

	sign(payload: { sub: string; email: string }): Promise<string> {
		return this.jwtService.signAsync(
			{ sub: payload.sub, email: payload.email },
			{
				secret: this.configService.get("JWT_ACCESS_SECRET"),
				expiresIn: this.configService.get("ACCESS_TTL"),
			},
		);
	}

	async verify(token: string): Promise<Result<Error, AccessTokenClaims>> {
		try {
			const claims = await this.jwtService.verifyAsync<AccessTokenClaims>(
				token,
				{ secret: this.configService.get("JWT_ACCESS_SECRET") },
			);

			return [null, claims];
		} catch (error) {
			return [error as Error, null];
		}
	}
}
