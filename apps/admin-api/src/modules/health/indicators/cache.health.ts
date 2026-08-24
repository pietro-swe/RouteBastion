import { Injectable } from "@nestjs/common";
import { HealthIndicatorService } from "@nestjs/terminus";
import type { DependencyName } from "../health.probes";
import { HealthProbes } from "../health.probes";

/**
 * Terminus has no Redis indicator. The nearest thing, MicroserviceHealthIndicator
 * with Transport.REDIS, opens a *new* connection -- which answers "is Redis up?"
 * when the question a readiness gate needs answered is "is the connection this
 * app already holds still alive?".
 */
@Injectable()
export class CacheHealthIndicator {
	constructor(
		private readonly probes: HealthProbes,
		private readonly healthIndicatorService: HealthIndicatorService,
	) {}

	async isHealthy(
		key: string,
		dependency: Extract<DependencyName, "cache" | "brokerCache">,
	) {
		const indicator = this.healthIndicatorService.check(key);
		const result = await this.probes.probe(dependency);

		return result.ok
			? indicator.up({ latencyMs: result.latencyMs })
			: indicator.down({ latencyMs: result.latencyMs, reason: result.reason });
	}
}
