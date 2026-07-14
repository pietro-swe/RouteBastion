import { DatabaseModule } from "@Modules/infra/database/database.module";
import { Module } from "@nestjs/common";
import { ApiKeyTokenService } from "./api-key-token";
import { ApiKeysController } from "./api-keys.controller";
import { ApiKeysService } from "./api-keys.service";

@Module({
	imports: [DatabaseModule],
	providers: [ApiKeysService, ApiKeyTokenService],
	controllers: [ApiKeysController],
})
export class ApiKeysModule {}
