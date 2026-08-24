import { DatabaseModule } from "@Modules/infra/database/database.module";
import { Module } from "@nestjs/common";
import { TerminusModule } from "@nestjs/terminus";
import { HealthGrpcController } from "./grpc/health.controller";
import { HealthController } from "./health.controller";
import { HealthProbes } from "./health.probes";
import { CacheHealthIndicator } from "./indicators/cache.health";
import { DatabaseHealthIndicator } from "./indicators/database.health";

// CacheModule is @Global(), so REDIS and BROKER_REDIS need no import here.
// DatabaseModule is not, and DrizzleService comes from it.
@Module({
	imports: [TerminusModule, DatabaseModule],
	providers: [HealthProbes, DatabaseHealthIndicator, CacheHealthIndicator],
	controllers: [HealthController, HealthGrpcController],
})
export class HealthModule {}
