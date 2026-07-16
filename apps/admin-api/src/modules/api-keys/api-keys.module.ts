import { DatabaseModule } from "@Modules/infra/database/database.module";
import { Module } from "@nestjs/common";
import { ApiKeyTokenService } from "./api-key-token";
import { ApiKeyValidationService } from "./api-key-validation.service";
import { ApiKeysController } from "./api-keys.controller";
import { ApiKeysService } from "./api-keys.service";
import { ApiKeyValidationController } from "./grpc/api-key-validation.controller";

@Module({
	imports: [DatabaseModule],
	providers: [ApiKeysService, ApiKeyTokenService, ApiKeyValidationService],
	controllers: [ApiKeysController, ApiKeyValidationController],
})
export class ApiKeysModule {}
