import { AdminsRepository } from "@Modules/admins/admins.repository";
import { ApiKeysRepository } from "@Modules/api-keys/api-keys.repository";
import { CustomersRepository } from "@Modules/customers/customers.repository";
import { ProvidersRepository } from "@Modules/providers/providers.repository";
import { VendorCatalogRepository } from "@Modules/vendor-catalog/vendor-catalog.repository";
import { Module } from "@nestjs/common";
import { DrizzleService } from "./drizzle/drizzle.service";
import { DrizzleAdminsRepository } from "./drizzle/repositories/drizzle-admins.repository";
import { DrizzleApiKeysRepository } from "./drizzle/repositories/drizzle-api-keys.repository";
import { DrizzleCustomersRepository } from "./drizzle/repositories/drizzle-customers.repository";
import { DrizzleProvidersRepository } from "./drizzle/repositories/drizzle-providers.repository";
import { DrizzleVendorCatalogRepository } from "./drizzle/repositories/drizzle-vendor-catalog.repository";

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
		{
			provide: VendorCatalogRepository,
			useClass: DrizzleVendorCatalogRepository,
		},
	],
	exports: [
		DrizzleService,
		AdminsRepository,
		CustomersRepository,
		ApiKeysRepository,
		ProvidersRepository,
		VendorCatalogRepository,
	],
})
export class DatabaseModule {}
