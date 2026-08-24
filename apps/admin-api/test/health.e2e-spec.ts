import { REDIS } from "@Modules/infra/cache/cache.module";
import {
	FastifyAdapter,
	type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { Redis } from "ioredis";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module";

let app: NestFastifyApplication;

beforeAll(async () => {
	const moduleRef = await Test.createTestingModule({
		imports: [AppModule],
	}).compile();

	app = moduleRef.createNestApplication<NestFastifyApplication>(
		new FastifyAdapter(),
	);

	await app.init();
	await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
	await app?.close();
});

describe("GET /health", () => {
	// No Authorization header and no auth helper: reaching the handler at all is
	// what proves @Public(). A 401 here means the decorator went missing.
	it("answers without a credential when every dependency is up", async () => {
		const response = await request(app.getHttpServer()).get("/health");

		expect(response.status).toBe(200);
		expect(response.body.status).toBe("ok");
		expect(response.body.info).toMatchObject({
			database: { status: "up" },
			cache: { status: "up" },
			brokerCache: { status: "up" },
			memoryHeap: { status: "up" },
			memoryRss: { status: "up" },
			disk: { status: "up" },
		});
		expect(response.body.error).toEqual({});
	});

	// The throttler sets these headers on every response it does not skip, so
	// their absence is a positive signal that @SkipThrottle() is live. Without
	// this assertion someone can delete the decorator and every test still
	// passes -- until Redis goes down in production and /health returns 500.
	it("is exempt from the global throttler", async () => {
		const response = await request(app.getHttpServer()).get("/health");

		expect(response.headers["x-ratelimit-limit"]).toBeUndefined();
		expect(response.headers["x-ratelimit-remaining"]).toBeUndefined();
	});

	it("reports each dependency's latency", async () => {
		const response = await request(app.getHttpServer()).get("/health");

		expect(response.body.details.database.latencyMs).toBeTypeOf("number");
		expect(response.body.details.cache.latencyMs).toBeTypeOf("number");
		expect(response.body.details.brokerCache.latencyMs).toBeTypeOf("number");
	});
});

// Last block in the file on purpose: it severs a connection the whole app
// shares, and the reconnect is best-effort.
describe("GET /health with the admin cache severed", () => {
	let redis: Redis;

	beforeAll(() => {
		redis = app.get<Redis>(REDIS);
		// disconnect() makes ioredis reject commands immediately instead of
		// queueing them, so this does not depend on the probe timeout elapsing.
		redis.disconnect();
	});

	afterAll(async () => {
		await redis.connect().catch(() => undefined);
	});

	it("returns 503 naming the cache, with the others still up", async () => {
		const response = await request(app.getHttpServer()).get("/health");

		expect(response.status).toBe(503);
		expect(response.body.status).toBe("error");
		expect(response.body.error.cache).toMatchObject({ status: "down" });
		expect(response.body.info).toMatchObject({
			database: { status: "up" },
			brokerCache: { status: "up" },
		});
	});

	it("does not leak the driver's error message", async () => {
		const response = await request(app.getHttpServer()).get("/health");

		expect(response.body.error.cache.reason).toBe("error");
		expect(JSON.stringify(response.body)).not.toContain("ECONNREFUSED");
	});
});
