import { DatabaseModule } from "@Modules/infra/database/database.module";
import { VendorCatalogModule } from "@Modules/vendor-catalog/vendor-catalog.module";
import { Module } from "@nestjs/common";
import { ProvidersController } from "./providers.controller";
import { ProvidersService } from "./providers.service";

@Module({
	imports: [DatabaseModule, VendorCatalogModule],
	providers: [ProvidersService],
	controllers: [ProvidersController],
})
export class ProvidersModule {}
