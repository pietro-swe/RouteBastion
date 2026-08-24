import type { Env } from "@Modules/config/env";
import { BROKER_REDIS, REDIS } from "@Modules/infra/cache/cache.module";
import { DrizzleService } from "@Modules/infra/database/drizzle/drizzle.service";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { sql } from "drizzle-orm";
import type { Redis } from "ioredis";

export const DEPENDENCY_NAMES = ["database", "cache", "brokerCache"] as const;

export type DependencyName = (typeof DEPENDENCY_NAMES)[number];

export type ProbeResult = {
	ok: boolean;
	latencyMs: number;
	/**
	 * Why it failed, as a closed set. The driver's own message stays in the
	 * logs: /health is public, and `getaddrinfo ENOTFOUND broker-cache` or
	 * `password authentication failed for user "docker"` hands out topology.
	 */
	reason?: "timeout" | "error";
};

const TIMED_OUT = Symbol("probe timed out");

/**
 * The raw dependency probes, shared by the REST health endpoint (through thin
 * Terminus indicators) and by the gRPC health service (directly).
 *
 * Unlike the rest of the app, nothing here returns a `Result<Error, T>` and
 * nothing throws: a failed probe *is* the payload. A health check that can
 * throw is a health check that cannot report.
 */
@Injectable()
export class HealthProbes {
	private readonly logger = new Logger(HealthProbes.name);

	private readonly timeoutMs: number;

	constructor(
		private readonly drizzle: DrizzleService,
		@Inject(REDIS) private readonly redis: Redis,
		@Inject(BROKER_REDIS) private readonly brokerRedis: Redis,
		configService: ConfigService<Env, true>,
	) {
		this.timeoutMs = configService.get<number>("HEALTH_TIMEOUT_MS");
	}

	/** Probes exactly the named dependencies, in parallel. */
	async check(
		names: DependencyName[],
	): Promise<Partial<Record<DependencyName, ProbeResult>>> {
		const results = await Promise.all(
			names.map(async (name) => [name, await this.probe(name)] as const),
		);

		return Object.fromEntries(results);
	}

	/**
	 * Probes one dependency. The Terminus indicators use this rather than
	 * `check`, so they get a `ProbeResult` instead of a partial record they
	 * would have to narrow.
	 */
	probe(name: DependencyName): Promise<ProbeResult> {
		switch (name) {
			case "database":
				return this.measure(name, () => this.drizzle.db.execute(sql`select 1`));
			case "cache":
				return this.measure(name, () => this.redis.ping());
			case "brokerCache":
				return this.measure(name, () => this.brokerRedis.ping());
		}
	}

	private async measure(
		name: DependencyName,
		run: () => Promise<unknown>,
	): Promise<ProbeResult> {
		const startedAt = performance.now();

		// Neither client fails fast as configured: ioredis queues commands
		// offline and retries forever, and the pg Pool has no
		// connectionTimeoutMillis. Without this race a black-holed dependency
		// hangs the endpoint, which is worse than one that answers wrongly --
		// Docker would then kill the probe with no explanation at all.
		let timer: NodeJS.Timeout | undefined;
		const deadline = new Promise<typeof TIMED_OUT>((resolve) => {
			timer = setTimeout(() => resolve(TIMED_OUT), this.timeoutMs);
		});

		const attempt = run();
		// The loser of the race is still live and will settle with nobody
		// listening. Claim its rejection now so it cannot become an
		// unhandledRejection later.
		// biome-ignore lint/suspicious/noEmptyBlockStatements: claiming the rejection is the entire point; a body here would swallow nothing extra
		attempt.catch(() => {});

		try {
			const outcome = await Promise.race([attempt, deadline]);
			const latencyMs = Math.round(performance.now() - startedAt);

			if (outcome === TIMED_OUT) {
				this.logger.error(`${name} probe timed out after ${this.timeoutMs}ms`);

				return { ok: false, latencyMs, reason: "timeout" };
			}

			return { ok: true, latencyMs };
		} catch (error) {
			this.logger.error(`${name} probe failed`, error);

			return {
				ok: false,
				latencyMs: Math.round(performance.now() - startedAt),
				reason: "error",
			};
		} finally {
			// Without this a still-armed timer keeps the event loop busy after a
			// fast success, which makes vitest warn about open handles.
			clearTimeout(timer);
		}
	}
}
