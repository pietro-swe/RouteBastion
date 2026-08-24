import { Injectable } from "@nestjs/common";
import { HealthIndicatorService } from "@nestjs/terminus";
import { HealthProbes } from "../health.probes";

/**
 * Terminus ships indicators for TypeORM, Sequelize, Mongoose, MikroORM and
 * Prisma -- but not Drizzle, so the probe is ours and this only wraps it.
 */
@Injectable()
export class DatabaseHealthIndicator {
	constructor(
		private readonly probes: HealthProbes,
		private readonly healthIndicatorService: HealthIndicatorService,
	) {}

	async isHealthy(key: string) {
		const indicator = this.healthIndicatorService.check(key);
		const result = await this.probes.probe("database");

		return result.ok
			? indicator.up({ latencyMs: result.latencyMs })
			: indicator.down({ latencyMs: result.latencyMs, reason: result.reason });
	}
}
