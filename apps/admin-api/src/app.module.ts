import { AdminsModule } from "@Modules/admins/admins.module";
import { ApiKeysModule } from "@Modules/api-keys/api-keys.module";
import { AuthModule } from "@Modules/auth/auth.module";
import { CustomersModule } from "@Modules/customers/customers.module";
import { HealthModule } from "@Modules/health/health.module";
import { DatabaseModule } from "@Modules/infra/database/database.module";
import { ZodExceptionFilter } from "@Modules/infra/http/filters/zod-exception.filter";
import { ProvidersModule } from "@Modules/providers/providers.module";
import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from "@nestjs/core";
import { ZodSerializerInterceptor, ZodValidationPipe } from "nestjs-zod";
import env from "./modules/config/env";

@Module({
	imports: [
		ConfigModule.forRoot({
			skipProcessEnv: true,
			isGlobal: true,
			load: [env],
		}),
		DatabaseModule,
		AuthModule,
		AdminsModule,
		CustomersModule,
		ApiKeysModule,
		ProvidersModule,
		HealthModule,
	],
	providers: [
		{
			provide: APP_PIPE,
			useClass: ZodValidationPipe,
		},
		{
			provide: APP_INTERCEPTOR,
			useClass: ZodSerializerInterceptor,
		},
		{
			provide: APP_FILTER,
			useClass: ZodExceptionFilter,
		},
	],
})
export class AppModule {}
