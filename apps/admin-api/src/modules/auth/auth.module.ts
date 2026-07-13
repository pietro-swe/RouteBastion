import { CacheModule } from "@Modules/infra/cache/cache.module";
import { DatabaseModule } from "@Modules/infra/database/database.module";
import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { JwtModule } from "@nestjs/jwt";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { JwtAuthGuard } from "./guards/jwt-auth.guard";
import { AccessTokenService } from "./services/access-token";
import { SessionStore } from "./services/session.store";
import { TokenStore } from "./services/token.store";

@Module({
	imports: [DatabaseModule, CacheModule, JwtModule.register({})],
	controllers: [AuthController],
	providers: [
		AuthService,
		AccessTokenService,
		SessionStore,
		TokenStore,
		{ provide: APP_GUARD, useClass: JwtAuthGuard },
	],
	exports: [AuthService, SessionStore, TokenStore],
})
export class AuthModule {}
