import { REDIS } from "@Modules/infra/cache/cache.module";
import {
	credentials,
	loadPackageDefinition,
	type ServiceError,
} from "@grpc/grpc-js";
import { loadSync } from "@grpc/proto-loader";
import type { MicroserviceOptions } from "@nestjs/microservices";
import {
	FastifyAdapter,
	type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { Redis } from "ioredis";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module";
import {
	grpcMicroserviceOptions,
	HEALTH_PROTO_PATH,
} from "../src/modules/config/grpc";

// A port of its own, so this never races the key-validation spec.
process.env.GRPC_URL = "0.0.0.0:50052";
const GRPC_TARGET = "127.0.0.1:50052";

const SERVING = 1;
const NOT_SERVING = 2;

type HealthCheckResponse = { status: number };
type HealthClient = {
	Check(
		request: { service: string },
		callback: (
			error: ServiceError | null,
			response: HealthCheckResponse,
		) => void,
	): void;
	Watch(request: { service: string }): {
		on(event: string, listener: (payload: unknown) => void): void;
	};
	close(): void;
};

let app: NestFastifyApplication;
let client: HealthClient;

function check(service: string): Promise<HealthCheckResponse> {
	return new Promise((resolve, reject) => {
		client.Check({ service }, (error, response) =>
			error ? reject(error) : resolve(response),
		);
	});
}

beforeAll(async () => {
	const moduleRef = await Test.createTestingModule({
		imports: [AppModule],
	}).compile();

	app = moduleRef.createNestApplication<NestFastifyApplication>(
		new FastifyAdapter(),
	);

	app.connectMicroservice<MicroserviceOptions>(
		grpcMicroserviceOptions(process.env.GRPC_URL as string),
	);

	await app.startAllMicroservices();
	await app.init();
	await app.getHttpAdapter().getInstance().ready();

	const proto = loadPackageDefinition(
		loadSync(HEALTH_PROTO_PATH, { defaults: true }),
		// biome-ignore lint/suspicious/noExplicitAny: dynamically-loaded package has no static type
	) as any;
	client = new proto.grpc.health.v1.Health(
		GRPC_TARGET,
		credentials.createInsecure(),
	);
});

afterAll(async () => {
	client?.close();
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

describe("grpc.health.v1.Health/Check", () => {
	// No credentials of any kind. If the global JwtAuthGuard ever starts
	// reaching RPC handlers, this is what catches it.
	it("serves the overall check", async () => {
		await expect(check("")).resolves.toEqual({ status: SERVING });
	});

	it("serves its own health service", async () => {
		await expect(check("grpc.health.v1.Health")).resolves.toEqual({
			status: SERVING,
		});
	});

	it("serves key validation", async () => {
		await expect(
			check("routebastion.keyvalidation.v1.KeyValidationService"),
		).resolves.toEqual({ status: SERVING });
	});

	it("reports an unknown service as NOT_FOUND", async () => {
		const error = (await check("nope.Nope").catch(
			(thrown: ServiceError) => thrown,
		)) as ServiceError;

		expect(error.code).toBe(5);
		expect(error.details).toBe("unknown service");
	});

	// UNIMPLEMENTED is a decision, and an untested decision drifts.
	it("answers Watch with UNIMPLEMENTED", async () => {
		const code = await new Promise<number>((resolve) => {
			const stream = client.Watch({ service: "" });
			stream.on("error", (error) => resolve((error as ServiceError).code));
		});

		expect(code).toBe(12);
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

	// The subset design, exercised rather than merely compiled: overall health
	// is down, but key validation does not use Redis, so it still serves.
	it("stops serving overall on gRPC but keeps key validation serving", async () => {
		await expect(check("")).resolves.toEqual({ status: NOT_SERVING });
		await expect(
			check("routebastion.keyvalidation.v1.KeyValidationService"),
		).resolves.toEqual({ status: SERVING });
	});

	it("does not leak the driver's error message", async () => {
		const response = await request(app.getHttpServer()).get("/health");

		expect(response.body.error.cache.reason).toBe("error");
		expect(JSON.stringify(response.body)).not.toContain("ECONNREFUSED");
	});
});
