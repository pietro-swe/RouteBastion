import {
	FastifyAdapter,
	type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module";
import { seedAdminAndLogin } from "./helpers/auth";

let app: NestFastifyApplication;
let pool: Pool;
let agent: ReturnType<typeof request.agent>;

let providerNameSeq = 0;
function nextProviderName(): string {
	providerNameSeq++;
	return `Acme Routing ${providerNameSeq}`;
}

function createProvider(overrides: Record<string, unknown> = {}) {
	return agent.post("/providers").send({
		name: nextProviderName(),
		accessMethods: [
			{ communicationMethodId: 1, url: "https://routes.googleapis.com/x" },
		],
		supportsAsyncOperations: false,
		maxWaypointsPerRequest: 25,
		...overrides,
	});
}

async function tableCounts() {
	const [providersCount, accessMethodsCount, featuresCount, constraintsCount] =
		await Promise.all([
			pool.query("SELECT count(*) FROM providers"),
			pool.query("SELECT count(*) FROM provider_access_methods"),
			pool.query("SELECT count(*) FROM provider_features"),
			pool.query("SELECT count(*) FROM provider_constraints"),
		]);

	return {
		providers: Number(providersCount.rows[0].count),
		accessMethods: Number(accessMethodsCount.rows[0].count),
		features: Number(featuresCount.rows[0].count),
		constraints: Number(constraintsCount.rows[0].count),
	};
}

beforeAll(async () => {
	const moduleRef = await Test.createTestingModule({
		imports: [AppModule],
	}).compile();

	app = moduleRef.createNestApplication<NestFastifyApplication>(
		new FastifyAdapter(),
	);
	await app.init();
	await app.getHttpAdapter().getInstance().ready();

	pool = new Pool({ connectionString: process.env.DATABASE_URL });

	agent = request.agent(app.getHttpServer());
	agent.set("Authorization", await seedAdminAndLogin(app, pool));
});

afterAll(async () => {
	await pool.end();
	await app.close();
});

beforeEach(async () => {
	await pool.query("TRUNCATE providers CASCADE");
});

describe("GET /providers/communication-methods", () => {
	it("returns the seeded lookup rows (200)", async () => {
		const res = await agent.get("/providers/communication-methods");

		expect(res.status).toBe(200);
		expect(res.body).toEqual({
			items: [
				{ id: 1, label: "HTTP" },
				{ id: 2, label: "Protocol Buffers" },
			],
		});
	});

	it("rejects an unauthenticated request (401)", async () => {
		const res = await request(app.getHttpServer()).get(
			"/providers/communication-methods",
		);

		expect(res.status).toBe(401);
	});
});

describe("POST /providers — happy path", () => {
	it("creates a provider and returns the full aggregate (201, PROV-01)", async () => {
		const res = await createProvider({ name: "Acme Routing" });

		expect(res.status).toBe(201);
		expect(res.body).toMatchObject({
			name: "Acme Routing",
			supportsAsyncOperations: false,
			maxWaypointsPerRequest: 25,
			modifiedAt: null,
		});
		expect(res.body.id).toBeDefined();
		expect(res.body.accessMethods).toEqual([
			{
				id: expect.any(String),
				communicationMethodId: 1,
				url: "https://routes.googleapis.com/x",
			},
		]);
	});

	it("accepts two access methods sharing a communicationMethodId with different urls (201)", async () => {
		const res = await createProvider({
			accessMethods: [
				{ communicationMethodId: 1, url: "https://a.example.com" },
				{ communicationMethodId: 1, url: "https://b.example.com" },
			],
		});

		expect(res.status).toBe(201);
		expect(res.body.accessMethods).toHaveLength(2);
	});
});

describe("POST /providers — schema validation (422)", () => {
	it("rejects zero access methods (PROV-03)", async () => {
		const res = await createProvider({ accessMethods: [] });
		expect(res.status).toBe(422);
	});

	it("rejects an invalid url (PROV-04)", async () => {
		const res = await createProvider({
			accessMethods: [{ communicationMethodId: 1, url: "not a url" }],
		});
		expect(res.status).toBe(422);
	});

	it("rejects a non-positive communicationMethodId (PROV-04)", async () => {
		const res = await createProvider({
			accessMethods: [
				{ communicationMethodId: -1, url: "https://a.example.com" },
			],
		});
		expect(res.status).toBe(422);
	});

	it("rejects a fractional communicationMethodId (PROV-04)", async () => {
		const res = await createProvider({
			accessMethods: [
				{ communicationMethodId: 1.5, url: "https://a.example.com" },
			],
		});
		expect(res.status).toBe(422);
	});

	it("rejects a blank name (PROV-05)", async () => {
		const res = await createProvider({ name: "   " });
		expect(res.status).toBe(422);
	});

	it("rejects maxWaypointsPerRequest of 0 (PROV-05)", async () => {
		const res = await createProvider({ maxWaypointsPerRequest: 0 });
		expect(res.status).toBe(422);
	});

	it("rejects a non-boolean supportsAsyncOperations (PROV-05)", async () => {
		const res = await createProvider({ supportsAsyncOperations: "yes" });
		expect(res.status).toBe(422);
	});

	it("rejects a duplicate (communicationMethodId, url) pair", async () => {
		const res = await createProvider({
			accessMethods: [
				{ communicationMethodId: 1, url: "https://a.example.com" },
				{ communicationMethodId: 1, url: "https://a.example.com" },
			],
		});
		expect(res.status).toBe(422);
	});
});

describe("POST /providers — service-level errors", () => {
	it("rejects a duplicate active name (409) and leaves the row count unchanged (PROV-02)", async () => {
		await createProvider({ name: "Acme Duplicate" });

		const res = await createProvider({ name: "Acme Duplicate" });
		expect(res.status).toBe(409);

		const count = await pool.query("SELECT count(*) FROM providers");
		expect(Number(count.rows[0].count)).toBe(1);
	});

	it("rejects a well-formed but unknown communicationMethodId (400) with nothing persisted (PROV-24)", async () => {
		const before = await tableCounts();

		const res = await createProvider({
			accessMethods: [
				{ communicationMethodId: 999, url: "https://a.example.com" },
			],
		});

		expect(res.status).toBe(400);
		expect(await tableCounts()).toEqual(before);
	});
});

describe("POST /providers — atomicity", () => {
	it("rolls back all four tables on a mid-aggregate failure (R-04, PROV-06)", async () => {
		await pool.query(
			"ALTER TABLE provider_constraints RENAME TO provider_constraints_disabled",
		);

		try {
			const res = await createProvider({ name: "Acme Atomicity" });
			expect(res.status).toBeGreaterThanOrEqual(500);
		} finally {
			await pool.query(
				"ALTER TABLE provider_constraints_disabled RENAME TO provider_constraints",
			);
		}

		expect(await tableCounts()).toEqual({
			providers: 0,
			accessMethods: 0,
			features: 0,
			constraints: 0,
		});
	});
});
