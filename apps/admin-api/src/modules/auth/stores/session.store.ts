import type { Env } from "@Modules/config/env";
import { REDIS } from "@Modules/infra/cache/cache.module";
import { Result } from "@Types/result";
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Redis } from "ioredis";
import { TokenService } from "../services/token";

export interface RotatedSession {
	refreshToken: string;
	adminId: string;
}

/**
 * Atomically rotates a refresh token. Keys are computed inside the script so a
 * concurrent replay cannot slip between a read and a write.
 * ARGV: [oldHash, newHash, idleTtl, nowMs] -> ["ok"|"reuse"|"expired"|"invalid", adminId?]
 */
const ROTATE_LUA = `
local familyId = redis.call('GET', 'authrt:' .. ARGV[1])
if not familyId then return {'invalid'} end
local sessKey = 'authsess:' .. familyId
local sessRaw = redis.call('GET', sessKey)
if not sessRaw then return {'invalid'} end
local sess = cjson.decode(sessRaw)
if sess.currentHash ~= ARGV[1] then
  redis.call('DEL', sessKey)
  redis.call('SREM', 'authadmin:' .. sess.adminId, familyId)
  return {'reuse', sess.adminId}
end
if tonumber(ARGV[4]) > tonumber(sess.absoluteExpiresAt) then
  redis.call('DEL', sessKey)
  redis.call('SREM', 'authadmin:' .. sess.adminId, familyId)
  return {'expired'}
end
redis.call('SET', 'authrt:' .. ARGV[2], familyId, 'EX', ARGV[3])
sess.currentHash = ARGV[2]
redis.call('SET', sessKey, cjson.encode(sess), 'EX', ARGV[3])
return {'ok', sess.adminId}
`;

@Injectable()
export class SessionStore {
	constructor(
		@Inject(REDIS) private readonly redis: Redis,
		private readonly configService: ConfigService<Env, true>,
		private readonly tokens: TokenService,
	) {}

	async create(adminId: string): Promise<string> {
		const familyId = randomUUID();
		const token = this.tokens.generate();
		const idleTtl = this.configService.get("REFRESH_IDLE_TTL");
		const absoluteTtl = this.configService.get("REFRESH_ABSOLUTE_TTL");
		const session = {
			adminId,
			currentHash: this.tokens.hash(token),
			absoluteExpiresAt: Date.now() + absoluteTtl * 1000,
		};

		await this.redis
			.multi()
			.set(`authrt:${session.currentHash}`, familyId, "EX", idleTtl)
			.set(`authsess:${familyId}`, JSON.stringify(session), "EX", idleTtl)
			.sadd(`authadmin:${adminId}`, familyId)
			.expire(`authadmin:${adminId}`, absoluteTtl)
			.exec();

		return token;
	}

	async rotate(token: string): Promise<Result<Error, RotatedSession>> {
		const newToken = this.tokens.generate();

		const [status, adminId] = (await this.redis.eval(
			ROTATE_LUA,
			0,
			this.tokens.hash(token),
			this.tokens.hash(newToken),
			String(this.configService.get("REFRESH_IDLE_TTL")),
			String(Date.now()),
		)) as [string, string?];

		if (status !== "ok") {
			return [new Error(`refresh token ${status}`), null];
		}

		return [null, { refreshToken: newToken, adminId: adminId as string }];
	}

	async revoke(token: string): Promise<void> {
		const familyId = await this.redis.get(`authrt:${this.tokens.hash(token)}`);

		if (familyId === null) {
			return;
		}

		const sessionRaw = await this.redis.get(`authsess:${familyId}`);
		await this.redis.del(`authsess:${familyId}`);

		if (sessionRaw !== null) {
			const { adminId } = JSON.parse(sessionRaw) as { adminId: string };
			await this.redis.srem(`authadmin:${adminId}`, familyId);
		}
	}

	async revokeAllForAdmin(adminId: string): Promise<void> {
		const familyIds = await this.redis.smembers(`authadmin:${adminId}`);

		if (familyIds.length > 0) {
			await this.redis.del(...familyIds.map((id) => `authsess:${id}`));
		}

		await this.redis.del(`authadmin:${adminId}`);
	}
}
