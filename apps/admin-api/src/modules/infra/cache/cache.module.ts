import type { Env } from "@Modules/config/env";
import { Global, Inject, Module, type OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Redis } from "ioredis";

export const REDIS = "REDIS";

@Global()
@Module({
	providers: [
		{
			provide: REDIS,
			inject: [ConfigService],
			useFactory: (configService: ConfigService<Env, true>): Redis => {
				const password = configService.get<string>("REDIS_PASSWORD");

				return new Redis({
					host: configService.get<string>("REDIS_HOST"),
					port: configService.get<number>("REDIS_PORT"),
					password: password === "" ? undefined : password,
				});
			},
		},
	],
	exports: [REDIS],
})
export class CacheModule implements OnModuleDestroy {
	constructor(@Inject(REDIS) private readonly redis: Redis) {}

	async onModuleDestroy(): Promise<void> {
		await this.redis.quit();
	}
}
