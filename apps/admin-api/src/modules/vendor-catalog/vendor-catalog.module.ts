import { DatabaseModule } from "@Modules/infra/database/database.module";
import { Module } from "@nestjs/common";
import { VendorCatalogPublisher } from "./vendor-catalog.publisher";

// CacheModule is @Global(), so BROKER_REDIS needs no import here.
@Module({
	imports: [DatabaseModule],
	// The repository binding lives in DatabaseModule with every other one, so
	// that module stays the single place a Drizzle repository is wired.
	providers: [VendorCatalogPublisher],
	exports: [VendorCatalogPublisher],
})
export class VendorCatalogModule {}
