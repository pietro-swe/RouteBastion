import { Logger } from "@nestjs/common";
import type {
	CatalogueRow,
	VendorCatalogPayload,
} from "@route-bastion/contracts";
import type { Redis } from "ioredis";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	CATALOGUE_KEY,
	DRAIN_TIMEOUT_MS,
	VendorCatalogPublisher,
} from "./vendor-catalog.publisher";
import type { VendorCatalogRepository } from "./vendor-catalog.repository";

function makeRow(overrides: Partial<CatalogueRow> = {}): CatalogueRow {
	return {
		id: "018f8c2a-0000-7000-8000-00000000000a",
		name: "Acme Routing",
		adapterKey: "google-routes",
		communicationMethodKey: "HTTP",
		connectionUrl: "https://routes.googleapis.com/x",
		supportsAsyncOperations: false,
		supportsTextualAddress: true,
		maxSyncWaypoints: 25,
		maxAsyncWaypoints: 0,
		sla: 99.9,
		priceTypeKey: "PER_WAYPOINT",
		price: 0.005,
		securityCertificateKeys: ["ISO_IEC_27001", "SOC2"],
		...overrides,
	};
}

function afterMilliseconds(milliseconds: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Captures anything Node would report as an unhandled rejection while `run`
 * executes. VCAT-16 is about the absence of one, so a spy on the logger alone
 * would not prove it.
 */
async function unhandledRejectionsDuring(
	run: () => Promise<void> | void,
): Promise<unknown[]> {
	const captured: unknown[] = [];
	const capture = (reason: unknown) => captured.push(reason);

	process.on("unhandledRejection", capture);

	try {
		await run();
		await new Promise((resolve) => setImmediate(resolve));
		await new Promise((resolve) => setImmediate(resolve));
	} finally {
		process.off("unhandledRejection", capture);
	}

	return captured;
}

let repository: { listCatalogue: ReturnType<typeof vi.fn> };
let redis: { set: ReturnType<typeof vi.fn> };
let loggedErrors: unknown[][];
let publisher: VendorCatalogPublisher;

function writtenPayloads(): VendorCatalogPayload[] {
	return redis.set.mock.calls.map((call) => JSON.parse(call[1] as string));
}

beforeEach(() => {
	repository = { listCatalogue: vi.fn().mockResolvedValue([]) };
	redis = { set: vi.fn().mockResolvedValue("OK") };

	loggedErrors = [];
	vi.spyOn(Logger.prototype, "error").mockImplementation(
		(...args: unknown[]) => {
			loggedErrors.push(args);
		},
	);

	publisher = new VendorCatalogPublisher(
		repository as unknown as VendorCatalogRepository,
		redis as unknown as Redis,
	);
});

afterEach(() => {
	vi.restoreAllMocks();
});

// biome-ignore lint/security/noSecrets: test description string, not a secret
describe("VendorCatalogPublisher.publish — the written envelope (VCAT-04)", () => {
	it("writes the key with no expiry argument at all", async () => {
		await publisher.publish();

		// Exactly two arguments: ioredis takes the TTL as a third and fourth
		// ("EX", seconds), so an arity of 2 is what "no expiry" means here.
		expect(redis.set.mock.calls[0]).toEqual([
			CATALOGUE_KEY,
			expect.any(String),
		]);
	});

	it("writes a single envelope carrying version, publishedAt and vendors", async () => {
		repository.listCatalogue.mockResolvedValue([makeRow()]);

		await publisher.publish();

		const [payload] = writtenPayloads();
		expect(payload.version).toBe(1);
		expect(new Date(payload.publishedAt).toISOString()).toBe(
			payload.publishedAt,
		);
		expect(payload.vendors).toEqual([
			{
				id: "018f8c2a-0000-7000-8000-00000000000a",
				name: "Acme Routing",
				adapter: "google-routes",
				connectionMethod: "HTTP",
				connectionUrl: "https://routes.googleapis.com/x",
				supportsAsync: false,
				supportsTextualAddress: true,
				maxSyncWaypoints: 25,
				maxAsyncWaypoints: 0,
				priceType: "PER_WAYPOINT",
				price: 0.005,
				sla: 99.9,
				securityCertificates: ["ISO_IEC_27001", "SOC2"],
			},
		]);
	});

	it("orders the vendors deterministically, whatever order the rows arrive in", async () => {
		repository.listCatalogue.mockResolvedValue([
			makeRow({ id: "018f8c2a-0000-7000-8000-00000000000c", name: "Third" }),
			makeRow({ id: "018f8c2a-0000-7000-8000-00000000000a", name: "First" }),
			makeRow({ id: "018f8c2a-0000-7000-8000-00000000000b", name: "Second" }),
		]);

		await publisher.publish();

		expect(writtenPayloads()[0].vendors.map((vendor) => vendor.id)).toEqual([
			"018f8c2a-0000-7000-8000-00000000000a",
			"018f8c2a-0000-7000-8000-00000000000b",
			"018f8c2a-0000-7000-8000-00000000000c",
		]);
	});
});

// biome-ignore lint/security/noSecrets: test description string, not a secret
describe("VendorCatalogPublisher.publish — errors as values", () => {
	it("returns [null, null] once the snapshot is written", async () => {
		expect(await publisher.publish()).toEqual([null, null]);
	});

	it("returns the repository failure as a value instead of throwing", async () => {
		repository.listCatalogue.mockRejectedValue(new Error("postgres is down"));

		const [error, value] = await publisher.publish();

		expect(error).toBeInstanceOf(Error);
		expect(error?.message).toBe("postgres is down");
		expect(value).toBeNull();
	});

	it("returns the redis failure as a value instead of throwing", async () => {
		redis.set.mockRejectedValue(new Error("broker cache is down"));

		const [error, value] = await publisher.publish();

		expect(error?.message).toBe("broker cache is down");
		expect(value).toBeNull();
	});
});

// biome-ignore lint/security/noSecrets: test description string, not a secret
describe("VendorCatalogPublisher.publish — serialization (VCAT-15)", () => {
	/**
	 * The read has to sit inside the same critical section as the write. This
	 * ordering is what proves it: the second read only starts after the first
	 * write has landed. Move the read outside the mutex and `read:start:2`
	 * jumps ahead of `write:snapshot-1`.
	 */
	it("holds the mutex across the repository read and the redis write", async () => {
		const events: string[] = [];
		let reads = 0;

		repository.listCatalogue.mockImplementation(async () => {
			const sequence = ++reads;
			events.push(`read:start:${sequence}`);
			// The first read is the slow one: unguarded, it would resolve last
			// and overwrite the newer snapshot with its own staler one.
			await afterMilliseconds(sequence === 1 ? 30 : 0);
			events.push(`read:end:${sequence}`);

			return [makeRow({ name: `snapshot-${sequence}` })];
		});

		redis.set.mockImplementation((_key: string, value: string) => {
			events.push(`write:${JSON.parse(value).vendors[0].name}`);

			return Promise.resolve("OK");
		});

		await Promise.all([publisher.publish(), publisher.publish()]);

		expect(events).toEqual([
			"read:start:1",
			"read:end:1",
			"write:snapshot-1",
			"read:start:2",
			"read:end:2",
			"write:snapshot-2",
		]);
	});

	it("leaves the snapshot that was read last as the final write", async () => {
		let reads = 0;

		repository.listCatalogue.mockImplementation(async () => {
			const sequence = ++reads;
			await afterMilliseconds(sequence === 1 ? 30 : 0);

			return [makeRow({ name: `snapshot-${sequence}` })];
		});

		await Promise.all([publisher.publish(), publisher.publish()]);

		const payloads = writtenPayloads();
		expect(payloads).toHaveLength(2);
		expect(payloads.at(-1)?.vendors[0].name).toBe("snapshot-2");
	});
});

// biome-ignore lint/security/noSecrets: test description string, not a secret
describe("VendorCatalogPublisher.publishInBackground (VCAT-16)", () => {
	it("returns before the publish has written anything", () => {
		let releaseRead: (rows: CatalogueRow[]) => void = () => undefined;
		repository.listCatalogue.mockReturnValue(
			new Promise<CatalogueRow[]>((resolve) => {
				releaseRead = resolve;
			}),
		);

		expect(publisher.publishInBackground()).toBeUndefined();
		expect(redis.set).not.toHaveBeenCalled();

		releaseRead([]);
	});

	it("swallows a repository failure: no unhandled rejection, logged at error level", async () => {
		const failure = new Error("postgres is down");
		repository.listCatalogue.mockRejectedValue(failure);

		const unhandled = await unhandledRejectionsDuring(() => {
			publisher.publishInBackground();
		});

		expect(unhandled).toEqual([]);
		expect(loggedErrors).toHaveLength(1);
		expect(loggedErrors[0][0]).toContain("postgres is down");
	});

	it("swallows a redis failure: no unhandled rejection, logged at error level", async () => {
		redis.set.mockRejectedValue(new Error("broker cache is down"));

		const unhandled = await unhandledRejectionsDuring(() => {
			publisher.publishInBackground();
		});

		expect(unhandled).toEqual([]);
		expect(loggedErrors).toHaveLength(1);
		expect(loggedErrors[0][0]).toContain("broker cache is down");
	});

	// The mutation the caller just committed must not be affected by the
	// failure of the publish that follows it.
	it("leaves the caller free to carry on after a failed publish", async () => {
		redis.set.mockRejectedValueOnce(new Error("broker cache is down"));

		const unhandled = await unhandledRejectionsDuring(async () => {
			publisher.publishInBackground();
			expect(await publisher.publish()).toEqual([null, null]);
		});

		expect(unhandled).toEqual([]);
		expect(redis.set).toHaveBeenCalledTimes(2);
	});
});

// biome-ignore lint/security/noSecrets: test description string, not a secret
describe("VendorCatalogPublisher.onApplicationBootstrap (VCAT-01)", () => {
	it("publishes exactly once at startup", async () => {
		repository.listCatalogue.mockResolvedValue([makeRow()]);

		await publisher.onApplicationBootstrap();

		expect(redis.set).toHaveBeenCalledTimes(1);
		expect(writtenPayloads()[0].vendors).toHaveLength(1);
	});

	it("writes an empty vendors array when there are no providers", async () => {
		repository.listCatalogue.mockResolvedValue([]);

		await publisher.onApplicationBootstrap();

		expect(writtenPayloads()[0].vendors).toEqual([]);
	});

	it("logs and continues when the startup publish fails", async () => {
		repository.listCatalogue.mockRejectedValue(new Error("postgres is down"));

		await expect(publisher.onApplicationBootstrap()).resolves.toBeUndefined();
		expect(loggedErrors[0][0]).toContain("postgres is down");
	});
});

// biome-ignore lint/security/noSecrets: test description string, not a secret
describe("VendorCatalogPublisher.onModuleDestroy (VCAT-16)", () => {
	it("waits for the in-flight publish to finish writing", async () => {
		const events: string[] = [];

		repository.listCatalogue.mockImplementation(async () => {
			await afterMilliseconds(20);

			return [];
		});
		redis.set.mockImplementation(() => {
			events.push("write");

			return Promise.resolve("OK");
		});

		publisher.publishInBackground();
		await publisher.onModuleDestroy();
		events.push("destroyed");

		expect(events).toEqual(["write", "destroyed"]);
	});

	it("gives up on a publish that never settles, bounded by the drain timeout", async () => {
		vi.useFakeTimers();

		try {
			repository.listCatalogue.mockReturnValue(new Promise(() => undefined));
			publisher.publishInBackground();

			let drained = false;
			const destroying = publisher.onModuleDestroy().then(() => {
				drained = true;
			});

			await vi.advanceTimersByTimeAsync(DRAIN_TIMEOUT_MS - 1);
			expect(drained).toBe(false);

			await vi.advanceTimersByTimeAsync(1);
			await destroying;
			expect(drained).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});
});
