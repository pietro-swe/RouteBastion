import { BROKER_REDIS } from "@Modules/infra/cache/cache.module";
import type { Result } from "@Types/result";
import {
	Inject,
	Injectable,
	Logger,
	type OnApplicationBootstrap,
	type OnModuleDestroy,
} from "@nestjs/common";
import { encodeVendorCatalogue } from "@route-bastion/contracts";
import type { Redis } from "ioredis";
import { VendorCatalogRepository } from "./vendor-catalog.repository";

/**
 * The single key the broker reads. Full-snapshot rewrite: a deletion needs no
 * tombstone and no orphan key can exist, and the version in the name lets two
 * broker versions coexist during a rollout.
 */
export const CATALOGUE_KEY = "vendorcatalog:v1";

/**
 * How long shutdown waits for an in-flight publish before giving up. The wait
 * exists so a SIGTERM mid-publish does not silently drop an update (VCAT-16);
 * the bound exists so a wedged Redis cannot hold the process open.
 */
export const DRAIN_TIMEOUT_MS = 5_000;

function toError(cause: unknown): Error {
	return cause instanceof Error ? cause : new Error(String(cause));
}

function afterTimeout(milliseconds: number): Promise<void> {
	return new Promise((resolve) => {
		const timer = setTimeout(resolve, milliseconds);
		timer.unref?.();
	});
}

@Injectable()
export class VendorCatalogPublisher
	implements OnApplicationBootstrap, OnModuleDestroy
{
	private readonly logger = new Logger(VendorCatalogPublisher.name);

	/**
	 * The critical section, as a promise chain — one process, one key, so a
	 * lock library would be ceremony.
	 *
	 * It spans the Postgres read *and* the Redis write, which is the whole of
	 * VCAT-15: with the read inside, read order is write order, so the last
	 * writer is always the one that read last. A chain that only wrapped the
	 * SET would let a slow read publish a snapshot that a newer publish had
	 * already superseded.
	 *
	 * It also doubles as the shutdown drain handle: awaiting it awaits every
	 * publish still queued or in flight.
	 */
	private inFlight: Promise<void> = Promise.resolve();

	constructor(
		private readonly repository: VendorCatalogRepository,
		@Inject(BROKER_REDIS) private readonly redis: Redis,
	) {}

	/** Errors come back as values, per docs/CODING-STANDARDS.md. */
	publish(): Promise<Result<Error, null>> {
		const run = this.inFlight.then(() => this.writeSnapshot());

		this.inFlight = run.then(() => undefined);

		return run;
	}

	/**
	 * Fire-and-forget: the HTTP response never waits on Redis, and a publish
	 * failure never reaches the caller (VCAT-16). `writeSnapshot` converts
	 * every failure into a value, so this can neither reject nor leave an
	 * unhandled rejection behind.
	 */
	publishInBackground(): void {
		this.publish().then(([error]) => {
			if (error) {
				this.logFailure(error);
			}
		});
	}

	/**
	 * VCAT-01: the key exists from startup, including with zero providers —
	 * an empty `vendors` array, which is what makes a fresh or flushed Redis
	 * distinguishable from a publisher that has never run.
	 */
	async onApplicationBootstrap(): Promise<void> {
		const [error] = await this.publish();

		if (error) {
			this.logFailure(error);
		}
	}

	async onModuleDestroy(): Promise<void> {
		await Promise.race([this.inFlight, afterTimeout(DRAIN_TIMEOUT_MS)]);
	}

	private async writeSnapshot(): Promise<Result<Error, null>> {
		try {
			const rows = await this.repository.listCatalogue();
			const payload = encodeVendorCatalogue(rows, new Date());

			// Two arguments, deliberately: any expiry would turn "the Admin API
			// has been down for an hour" from a stale catalogue into no
			// catalogue at all (VCAT-04).
			await this.redis.set(CATALOGUE_KEY, JSON.stringify(payload));

			return [null, null];
		} catch (cause) {
			return [toError(cause), null];
		}
	}

	private logFailure(error: Error): void {
		this.logger.error(
			`failed to publish the vendor catalogue: ${error.message}`,
			error.stack,
		);
	}
}
