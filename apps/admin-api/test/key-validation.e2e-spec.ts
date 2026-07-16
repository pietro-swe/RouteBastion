import { join } from "node:path";
import {
	credentials,
	loadPackageDefinition,
	type ServiceError,
} from "@grpc/grpc-js";
import { loadSync } from "@grpc/proto-loader";
import { MicroserviceOptions, Transport } from "@nestjs/microservices";
import {
	FastifyAdapter,
	type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module";
import { ApiKeyTokenService } from "../src/modules/api-keys/api-key-token";
import { seedAdminAndLogin } from "./helpers/auth";

process.env.GRPC_URL = "0.0.0.0:50051";

const GRPC_TARGET = "127.0.0.1:50051";
const PROTO_PATH = join(
	__dirname,
	"../src/proto/routebastion/keyvalidation/v1/keyvalidation.proto",
);

// Wire values from routebastion.keyvalidation.v1.KeyStatus.
const KEY_STATUS_ACTIVE = 1;
const KEY_STATUS_REVOKED = 2;
const KEY_STATUS_NOT_FOUND = 3;

type ValidateResponse = {
	status: number;
	customerId: string;
	apiKeyId: string;
};

// biome-ignore lint/suspicious/noExplicitAny: dynamically-loaded gRPC client has no static type
let client: any;
let app: NestFastifyApplication;
let pool: Pool;
let agent: ReturnType<typeof request.agent>;
let tokenService: ApiKeyTokenService;

function callValidate(token: string): Promise<ValidateResponse> {
	return new Promise((resolve, reject) => {
		client.Validate(
			{ token },
			(err: ServiceError | null, response: ValidateResponse) => {
				if (err) {
					reject(err);
					return;
				}
				resolve(response);
			},
		);
	});
}

function callRecordUsage(apiKeyId: string): Promise<Record<string, never>> {
	return new Promise((resolve, reject) => {
		client.RecordUsage(
			{ apiKeyId },
			(err: ServiceError | null, response: Record<string, never>) => {
				if (err) {
					reject(err);
					return;
				}
				resolve(response);
			},
		);
	});
}

async function createCustomer(): Promise<string> {
	const res = await agent
		.post("/customers")
		.send({ name: "Acme Ltda", businessIdentifier: "11222333000181" });

	return res.body.id;
}

async function seedKey(
	customerId: string,
	overrides: { revoked?: boolean } = {},
): Promise<{ apiKeyId: string; token: string }> {
	const { token, keyHash, last4 } = tokenService.generate();

	const { rows } = await pool.query(
		`INSERT INTO api_keys (customer_id, name, key_hash, last4, revoked_at)
		 VALUES ($1, $2, $3, $4, $5)
		 RETURNING id`,
		[
			customerId,
			"E2E key",
			keyHash,
			last4,
			overrides.revoked ? new Date() : null,
		],
	);

	return { apiKeyId: rows[0].id, token };
}

beforeAll(async () => {
	const moduleRef = await Test.createTestingModule({
		imports: [AppModule],
	}).compile();

	app = moduleRef.createNestApplication<NestFastifyApplication>(
		new FastifyAdapter(),
	);

	app.connectMicroservice<MicroserviceOptions>({
		transport: Transport.GRPC,
		options: {
			package: "routebastion.keyvalidation.v1",
			protoPath: PROTO_PATH,
			url: process.env.GRPC_URL,
		},
	});

	await app.startAllMicroservices();
	await app.init();
	await app.getHttpAdapter().getInstance().ready();

	tokenService = app.get(ApiKeyTokenService);

	pool = new Pool({ connectionString: process.env.DATABASE_URL });

	agent = request.agent(app.getHttpServer());
	agent.set("Authorization", await seedAdminAndLogin(app, pool));

	const packageDefinition = loadSync(PROTO_PATH, {
		defaults: true,
	});
	const proto = loadPackageDefinition(
		packageDefinition,
		// biome-ignore lint/suspicious/noExplicitAny: dynamically-loaded package has no static type
	) as any;
	client = new proto.routebastion.keyvalidation.v1.KeyValidationService(
		GRPC_TARGET,
		credentials.createInsecure(),
	);
});

afterAll(async () => {
	client?.close();
	await pool.end();
	await app.close();
});

beforeEach(async () => {
	await pool.query("TRUNCATE customers RESTART IDENTITY CASCADE");
});

describe("KeyValidationService.Validate (e2e, real gRPC client)", () => {
	it("returns ACTIVE with customerId/apiKeyId for an active key", async () => {
		const customerId = await createCustomer();
		const { apiKeyId, token } = await seedKey(customerId);

		const response = await callValidate(token);

		expect(response.status).toBe(KEY_STATUS_ACTIVE);
		expect(response.customerId).toBe(customerId);
		expect(response.apiKeyId).toBe(apiKeyId);
	});

	it("returns REVOKED for a revoked key", async () => {
		const customerId = await createCustomer();
		const { token } = await seedKey(customerId, { revoked: true });

		const response = await callValidate(token);

		expect(response.status).toBe(KEY_STATUS_REVOKED);
	});

	it("returns NOT_FOUND for an unknown token", async () => {
		const response = await callValidate("rb_this-token-was-never-issued");

		expect(response.status).toBe(KEY_STATUS_NOT_FOUND);
	});

	it("does not affect the hybrid server's HTTP side", async () => {
		const res = await agent.get("/customers");

		expect(res.status).toBe(200);
	});
});

describe("KeyValidationService.RecordUsage (e2e, real gRPC client)", () => {
	it("advances last_used_at for the given key", async () => {
		const customerId = await createCustomer();
		const { apiKeyId } = await seedKey(customerId);

		const before = await pool.query(
			"SELECT last_used_at FROM api_keys WHERE id = $1",
			[apiKeyId],
		);
		expect(before.rows[0].last_used_at).toBeNull();

		await callRecordUsage(apiKeyId);

		const after = await pool.query(
			"SELECT last_used_at FROM api_keys WHERE id = $1",
			[apiKeyId],
		);
		expect(after.rows[0].last_used_at).not.toBeNull();
	});
});
