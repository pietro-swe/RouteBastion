import type { Env } from "@Modules/config/env";
import type { DrizzleService } from "@Modules/infra/database/drizzle/drizzle.service";
import type { ConfigService } from "@nestjs/config";
import type { Redis } from "ioredis";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HealthProbes } from "./health.probes";

const TIMEOUT_MS = 20;

function makeDrizzle(): DrizzleService {
	return {
		db: { execute: vi.fn().mockResolvedValue(undefined) },
	} as unknown as DrizzleService;
}

function makeRedis(): Redis {
	return { ping: vi.fn().mockResolvedValue("PONG") } as unknown as Redis;
}

function makeConfig(): ConfigService<Env, true> {
	return {
		get: vi.fn().mockReturnValue(TIMEOUT_MS),
	} as unknown as ConfigService<Env, true>;
}

/** A promise that never settles, to stand in for a black-holed dependency. */
function hang(): Promise<never> {
	// biome-ignore lint/suspicious/noEmptyBlockStatements: a promise that never settles is the point
	return new Promise(() => {});
}

function build(
	overrides: {
		drizzle?: DrizzleService;
		redis?: Redis;
		brokerRedis?: Redis;
	} = {},
) {
	const drizzle = overrides.drizzle ?? makeDrizzle();
	const redis = overrides.redis ?? makeRedis();
	const brokerRedis = overrides.brokerRedis ?? makeRedis();

	return {
		drizzle,
		redis,
		brokerRedis,
		probes: new HealthProbes(drizzle, redis, brokerRedis, makeConfig()),
	};
}

const ALL = ["database", "cache", "brokerCache"] as const;

describe("HealthProbes.check", () => {
	it("reports every dependency up when they all answer", async () => {
		const { probes } = build();

		const report = await probes.check([...ALL]);

		expect(Object.keys(report)).toHaveLength(ALL.length);
		for (const result of Object.values(report)) {
			expect(result.ok).toBe(true);
			expect(result.latencyMs).toBeGreaterThanOrEqual(0);
			expect(result.reason).toBeUndefined();
		}
	});

	it("isolates a database failure from the caches", async () => {
		const drizzle = makeDrizzle();
		(drizzle.db.execute as ReturnType<typeof vi.fn>).mockRejectedValue(
			new Error("connection refused"),
		);
		const { probes } = build({ drizzle });

		const report = await probes.check([...ALL]);

		expect(report).toMatchObject({
			database: { ok: false, reason: "error" },
			cache: { ok: true },
			brokerCache: { ok: true },
		});
	});

	it("isolates an admin cache failure", async () => {
		const redis = makeRedis();
		(redis.ping as ReturnType<typeof vi.fn>).mockRejectedValue(
			new Error("down"),
		);
		const { probes } = build({ redis });

		const report = await probes.check([...ALL]);

		expect(report).toMatchObject({
			cache: { ok: false, reason: "error" },
			database: { ok: true },
			brokerCache: { ok: true },
		});
	});

	// The discriminating test for the likeliest wiring bug: injecting REDIS into
	// both slots. With one shared connection this case is indistinguishable from
	// the one above.
	it("isolates a broker cache failure and probes both connections", async () => {
		const brokerRedis = makeRedis();
		(brokerRedis.ping as ReturnType<typeof vi.fn>).mockRejectedValue(
			new Error("down"),
		);
		const { probes, redis } = build({ brokerRedis });

		const report = await probes.check([...ALL]);

		expect(report).toMatchObject({
			brokerCache: { ok: false, reason: "error" },
			cache: { ok: true },
		});
		expect(redis.ping).toHaveBeenCalledTimes(1);
		expect(brokerRedis.ping).toHaveBeenCalledTimes(1);
	});

	it("never leaks a driver error message to the caller", async () => {
		const drizzle = makeDrizzle();
		(drizzle.db.execute as ReturnType<typeof vi.fn>).mockRejectedValue(
			new Error('password authentication failed for user "docker"'),
		);
		const { probes } = build({ drizzle });

		const report = await probes.check(["database"]);

		expect(JSON.stringify(report)).not.toContain("password");
	});

	it("probes only what it is asked for", async () => {
		const { probes, drizzle, redis, brokerRedis } = build();

		const report = await probes.check(["database"]);

		expect(Object.keys(report)).toEqual(["database"]);
		expect(drizzle.db.execute).toHaveBeenCalledTimes(1);
		expect(redis.ping).not.toHaveBeenCalled();
		expect(brokerRedis.ping).not.toHaveBeenCalled();
	});

	it("touches no driver for an empty subset", async () => {
		const { probes, drizzle, redis, brokerRedis } = build();

		const report = await probes.check([]);

		expect(report).toEqual({});
		expect(drizzle.db.execute).not.toHaveBeenCalled();
		expect(redis.ping).not.toHaveBeenCalled();
		expect(brokerRedis.ping).not.toHaveBeenCalled();
	});
});

describe("HealthProbes.check with a hung dependency", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("times the hung probe out without stalling the others", async () => {
		const brokerRedis = makeRedis();
		(brokerRedis.ping as ReturnType<typeof vi.fn>).mockImplementation(hang);
		const { probes } = build({ brokerRedis });

		const pending = probes.check([...ALL]);
		await vi.advanceTimersByTimeAsync(TIMEOUT_MS + 1);
		const report = await pending;

		expect(report).toMatchObject({
			brokerCache: { ok: false, reason: "timeout" },
			database: { ok: true },
			cache: { ok: true },
		});
	});

	// When the race is lost the underlying promise is still live. Left
	// unattended, its later rejection surfaces as an unhandledRejection.
	it("does not emit an unhandled rejection when the loser settles late", async () => {
		// biome-ignore lint/suspicious/noEmptyBlockStatements: placeholder until the mock assigns the real reject
		let rejectLate: (error: Error) => void = () => {};
		const brokerRedis = makeRedis();
		(brokerRedis.ping as ReturnType<typeof vi.fn>).mockImplementation(
			() =>
				new Promise((_resolve, reject) => {
					rejectLate = reject;
				}),
		);
		const { probes } = build({ brokerRedis });

		const unhandled = vi.fn();
		process.on("unhandledRejection", unhandled);

		const pending = probes.check(["brokerCache"]);
		await vi.advanceTimersByTimeAsync(TIMEOUT_MS + 1);
		await pending;

		rejectLate(new Error("too late"));
		await vi.advanceTimersByTimeAsync(1);
		await Promise.resolve();

		process.off("unhandledRejection", unhandled);
		expect(unhandled).not.toHaveBeenCalled();
	});

	it("leaves no pending timer behind after a fast success", async () => {
		const { probes } = build();

		await probes.check([...ALL]);

		expect(vi.getTimerCount()).toBe(0);
	});
});
