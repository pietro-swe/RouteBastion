import { REDIS } from "@Modules/infra/cache/cache.module";
import { Result } from "@Types/result";
import { Inject, Injectable } from "@nestjs/common";
import { Redis } from "ioredis";
import { TokenInvalidException } from "../exceptions/token-invalid.exception";
import { TokenService } from "../services/token";

export type TokenKind = "invite" | "reset";

/**
 * Stores single-use invite/reset tokens in Redis, hashed at rest, with a
 * native TTL. Consuming a token deletes it atomically (single-use).
 */
@Injectable()
export class TokenStore {
	constructor(
		@Inject(REDIS) private readonly redis: Redis,
		private readonly tokens: TokenService,
	) {}

	async issue(
		kind: TokenKind,
		adminId: string,
		ttlSeconds: number,
	): Promise<string> {
		const token = this.tokens.generate();

		await this.redis.set(
			this.keyFor(kind, this.tokens.hash(token)),
			adminId,
			"EX",
			ttlSeconds,
		);

		return token;
	}

	async consume(
		kind: TokenKind,
		token: string,
	): Promise<Result<TokenInvalidException, string>> {
		const adminId = await this.redis.getdel(
			this.keyFor(kind, this.tokens.hash(token)),
		);

		if (adminId === null) {
			return [new TokenInvalidException(), null];
		}

		return [null, adminId];
	}

	private keyFor(kind: TokenKind, tokenHash: string): string {
		return `authtok:${kind}:${tokenHash}`;
	}
}
