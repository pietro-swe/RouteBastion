import { AdminsModule } from "@Modules/admins/admins.module";
import { ApiKeysModule } from "@Modules/api-keys/api-keys.module";
import { AuthModule } from "@Modules/auth/auth.module";
import { CustomersModule } from "@Modules/customers/customers.module";
import { HealthModule } from "@Modules/health/health.module";
import { DatabaseModule } from "@Modules/infra/database/database.module";
import { SchemaValidationException } from "@Modules/infra/http/exceptions/schema.exception";
import { SchemaExceptionFilter } from "@Modules/infra/http/filters/schema-exception.filter";
import { SchemaSerializerInterceptor } from "@Modules/infra/http/interceptors/schema-serializer.interceptor";
import { ProvidersModule } from "@Modules/providers/providers.module";
import {
	HttpStatus,
	Module,
	StandardSchemaValidationPipe,
} from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from "@nestjs/core";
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
			// The pipe defaults to 400; this API has always answered 422 for a
			// payload that fails its schema, and the e2e suite pins that.
			useFactory: () =>
				new StandardSchemaValidationPipe({
					errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
					exceptionFactory: (issues) => new SchemaValidationException(issues),
				}),
		},
		{
			provide: APP_INTERCEPTOR,
			useClass: SchemaSerializerInterceptor,
		},
		{
			provide: APP_FILTER,
			useClass: SchemaExceptionFilter,
		},
	],
})
export class AppModule {}
