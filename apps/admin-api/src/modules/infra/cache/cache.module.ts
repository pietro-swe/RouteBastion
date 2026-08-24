import type { Env } from "@Modules/config/env";
import { Global, Inject, Module, type OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Redis } from "ioredis";

/** The Admin API's own cache: sessions, refresh-token families, throttling. */
export const REDIS = "REDIS";

/**
 * The broker's cache.
 *
 * The Admin API is the publishing side of the vendor-configuration handoff:
 * it writes what the broker's engine reads. Nothing in the Admin API reads
 * back from here, and it must never be used for the Admin API's own state -
 * that is what REDIS is for.
 */
export const BROKER_REDIS = "BROKER_REDIS";

/** An empty password is how the dev compose runs Redis: unauthenticated. */
const connect = (host: string, port: number, password: string): Redis =>
	new Redis({
		host,
		port,
		password: password === "" ? undefined : password,
	});

@Global()
@Module({
	providers: [
		{
			provide: REDIS,
			inject: [ConfigService],
			useFactory: (configService: ConfigService<Env, true>): Redis =>
				connect(
					configService.get<string>("REDIS_HOST"),
					configService.get<number>("REDIS_PORT"),
					configService.get<string>("REDIS_PASSWORD"),
				),
		},
		{
			provide: BROKER_REDIS,
			inject: [ConfigService],
			useFactory: (configService: ConfigService<Env, true>): Redis =>
				connect(
					configService.get<string>("BROKER_REDIS_HOST"),
					configService.get<number>("BROKER_REDIS_PORT"),
					configService.get<string>("BROKER_REDIS_PASSWORD"),
				),
		},
	],
	exports: [REDIS, BROKER_REDIS],
})
export class CacheModule implements OnModuleDestroy {
	constructor(
		@Inject(REDIS) private readonly redis: Redis,
		@Inject(BROKER_REDIS) private readonly brokerRedis: Redis,
	) {}

	async onModuleDestroy(): Promise<void> {
		await Promise.all([this.redis.quit(), this.brokerRedis.quit()]);
	}
}
