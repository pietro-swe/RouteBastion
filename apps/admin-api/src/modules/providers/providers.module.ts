import { DatabaseModule } from "@Modules/infra/database/database.module";
import { Module } from "@nestjs/common";
import { ProvidersController } from "./providers.controller";
import { ProvidersService } from "./providers.service";

@Module({
	imports: [DatabaseModule],
	providers: [ProvidersService],
	controllers: [ProvidersController],
})
export class ProvidersModule {}
