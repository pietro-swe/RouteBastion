import { DatabaseModule } from "@Modules/infra/database/database.module";
import { DrizzleVendorCatalogRepository } from "@Modules/infra/database/drizzle/repositories/drizzle-vendor-catalog.repository";
import { Module } from "@nestjs/common";
import { VendorCatalogPublisher } from "./vendor-catalog.publisher";
import { VendorCatalogRepository } from "./vendor-catalog.repository";

// CacheModule is @Global(), so BROKER_REDIS needs no import here.
@Module({
	imports: [DatabaseModule],
	providers: [
		{
			provide: VendorCatalogRepository,
			useClass: DrizzleVendorCatalogRepository,
		},
		VendorCatalogPublisher,
	],
	exports: [VendorCatalogPublisher],
})
export class VendorCatalogModule {}
