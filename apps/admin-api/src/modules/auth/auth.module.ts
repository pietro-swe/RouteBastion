import { CacheModule, REDIS } from "@Modules/infra/cache/cache.module";
import { DatabaseModule } from "@Modules/infra/database/database.module";
import { EmailModule } from "@Modules/infra/email/email.module";
import { ThrottlerStorageRedisService } from "@nest-lab/throttler-storage-redis";
import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { JwtModule } from "@nestjs/jwt";
import { seconds, ThrottlerModule } from "@nestjs/throttler";
import type { Redis } from "ioredis";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { JwtAuthGuard } from "./guards/jwt-auth.guard";
import { LoginThrottlerGuard } from "./guards/login-throttler.guard";
import { AccessTokenService } from "./services/access-token";
import { TokenService } from "./services/token";
import { SessionStore } from "./stores/session.store";
import { TokenStore } from "./stores/token.store";

@Module({
	imports: [
		DatabaseModule,
		CacheModule,
		EmailModule,
		JwtModule.register({}),
		ThrottlerModule.forRootAsync({
			// @nestjs/throttler types `imports` through
			// `Pick<ModuleMetadata, 'imports'>`, importing ModuleMetadata from
			// the "@nestjs/common/interfaces" subpath. Nest 12's ESM exports map
			// no longer resolves that directory, so ModuleMetadata degrades to
			// `any` and the property stops being optional. CacheModule is
			// @Global(), so naming it here is a no-op at runtime.
			imports: [CacheModule],
			inject: [REDIS],
			useFactory: (redis: Redis) => ({
				throttlers: [{ ttl: seconds(60), limit: 1000 }],
				storage: new ThrottlerStorageRedisService(redis),
			}),
		}),
	],
	controllers: [AuthController],
	providers: [
		AuthService,
		AccessTokenService,
		TokenService,
		SessionStore,
		TokenStore,
		{ provide: APP_GUARD, useClass: JwtAuthGuard },
		{ provide: APP_GUARD, useClass: LoginThrottlerGuard },
	],
	exports: [AuthService, SessionStore, TokenStore],
})
export class AuthModule {}
