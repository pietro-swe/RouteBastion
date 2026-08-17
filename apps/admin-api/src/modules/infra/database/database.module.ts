import { AdminsRepository } from "@Modules/admins/admins.repository";
import { ApiKeysRepository } from "@Modules/api-keys/api-keys.repository";
import { CustomersRepository } from "@Modules/customers/customers.repository";
import { ProvidersRepository } from "@Modules/providers/providers.repository";
import { Module } from "@nestjs/common";
import { DrizzleService } from "./drizzle/drizzle.service";
import { DrizzleAdminsRepository } from "./drizzle/repositories/drizzle-admins.repository";
import { DrizzleApiKeysRepository } from "./drizzle/repositories/drizzle-api-keys.repository";
import { DrizzleCustomersRepository } from "./drizzle/repositories/drizzle-customers.repository";
import { DrizzleProvidersRepository } from "./drizzle/repositories/drizzle-providers.repository";

@Module({
	providers: [
		DrizzleService,
		{
			provide: AdminsRepository,
			useClass: DrizzleAdminsRepository,
		},
		{
			provide: CustomersRepository,
			useClass: DrizzleCustomersRepository,
		},
		{
			provide: ApiKeysRepository,
			useClass: DrizzleApiKeysRepository,
		},
		{
			provide: ProvidersRepository,
			useClass: DrizzleProvidersRepository,
		},
	],
	exports: [
		DrizzleService,
		AdminsRepository,
		CustomersRepository,
		ApiKeysRepository,
		ProvidersRepository,
	],
})
export class DatabaseModule {}
