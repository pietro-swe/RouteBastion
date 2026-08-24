import { Public } from "@Modules/auth/decorators/public.decorator";
import type { Env } from "@Modules/config/env";
import { Controller, Get } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ApiTags } from "@nestjs/swagger";
import {
	DiskHealthIndicator,
	HealthCheck,
	HealthCheckService,
	MemoryHealthIndicator,
} from "@nestjs/terminus";
import { SkipThrottle } from "@nestjs/throttler";
import { CacheHealthIndicator } from "./indicators/cache.health";
import { DatabaseHealthIndicator } from "./indicators/database.health";

const BYTES_PER_MB = 1024 * 1024;

/**
 * Unlike the gRPC health controller, both class decorators here are
 * load-bearing: the HTTP pipeline really does run the global guards.
 *
 * `@Public()` because the global JwtAuthGuard would otherwise 401 the compose
 * healthcheck, leaving the container permanently unhealthy.
 *
 * `@SkipThrottle()` because the global throttler is backed by the admin Redis
 * and runs before this handler. Without it, Redis being down produces a 500
 * from the throttler instead of the 503 that names Redis as the cause -- the
 * health check would break for the very thing it exists to report.
 */
@Controller("health")
@ApiTags("health")
@Public()
@SkipThrottle()
export class HealthController {
	private readonly heapBytes: number;
	private readonly rssBytes: number;
	private readonly diskPath: string;
	private readonly diskThreshold: number;

	constructor(
		private readonly health: HealthCheckService,
		private readonly database: DatabaseHealthIndicator,
		private readonly cache: CacheHealthIndicator,
		private readonly memory: MemoryHealthIndicator,
		private readonly disk: DiskHealthIndicator,
		configService: ConfigService<Env, true>,
	) {
		this.heapBytes =
			configService.get<number>("HEALTH_HEAP_THRESHOLD_MB") * BYTES_PER_MB;
		this.rssBytes =
			configService.get<number>("HEALTH_RSS_THRESHOLD_MB") * BYTES_PER_MB;
		this.diskPath = configService.get<string>("HEALTH_DISK_PATH");
		this.diskThreshold = configService.get<number>(
			"HEALTH_DISK_THRESHOLD_PERCENT",
		);
	}

	@Get()
	@HealthCheck()
	check() {
		return this.health.check([
			() => this.database.isHealthy("database"),
			() => this.cache.isHealthy("cache", "cache"),
			() => this.cache.isHealthy("brokerCache", "brokerCache"),
			() => this.memory.checkHeap("memoryHeap", this.heapBytes),
			() => this.memory.checkRSS("memoryRss", this.rssBytes),
			() =>
				this.disk.checkStorage("disk", {
					path: this.diskPath,
					thresholdPercent: this.diskThreshold,
				}),
		]);
	}
}
