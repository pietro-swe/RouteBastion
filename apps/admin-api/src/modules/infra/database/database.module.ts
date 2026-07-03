import { AdminsRepository } from "@Modules/admins/admins.repository";
import { ApiKeysRepository } from "@Modules/api-keys/api-keys.repository";
import { CustomersRepository } from "@Modules/customers/customers.repository";
import { Module } from "@nestjs/common";
import { DrizzleService } from "./drizzle/drizzle.service";
import { DrizzleAdminsRepository } from "./drizzle/repositories/drizzle-admins.repository";
import { DrizzleApiKeysRepository } from "./drizzle/repositories/drizzle-api-keys.repository";
import { DrizzleCustomersRepository } from "./drizzle/repositories/drizzle-customers.repository";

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
	],
	exports: [
		DrizzleService,
		AdminsRepository,
		CustomersRepository,
		ApiKeysRepository,
	],
})
export class DatabaseModule {}
