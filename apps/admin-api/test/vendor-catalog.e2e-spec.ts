import { CATALOGUE_KEY } from "@Modules/vendor-catalog/vendor-catalog.publisher";
import {
	FastifyAdapter,
	type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import type { VendorCatalogPayload } from "@route-bastion/contracts";
import { Redis } from "ioredis";
import { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module";
import { seedAdminAndLogin } from "./helpers/auth";

let app: NestFastifyApplication;
let pool: Pool;
let redis: Redis;
let agent: ReturnType<typeof request.agent>;

let providerNameSeq = 0;
function nextProviderName(): string {
	providerNameSeq++;

	return `Catalogue Provider ${providerNameSeq}`;
}

// The seeded lookup ids, and the keys the catalogue must carry instead.
const HTTP = 1;
const GOOGLE_ROUTES = 2;
const PER_WAYPOINT = 2;
const ISO_27001 = 1;
const SOC2 = 5;

function providerPayload(overrides: Record<string, unknown> = {}) {
	return {
		name: nextProviderName(),
		adapterId: GOOGLE_ROUTES,
		communicationMethodId: HTTP,
		connectionUrl: "https://routes.googleapis.com/x",
		supportsAsyncOperations: false,
		supportsTextualAddress: true,
		maxSyncWaypoints: 25,
		maxAsyncWaypoints: 0,
		sla: 99.9,
		priceTypeId: PER_WAYPOINT,
		price: 0.005,
		securityCertificateIds: [ISO_27001, SOC2],
		...overrides,
	};
}

function afterMilliseconds(milliseconds: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * The publish is fire-and-forget by design (VCAT-02), so the response landing
 * says nothing about the key yet. Poll to a bound rather than sleep to a
 * guess.
 */
async function waitForCatalogue(
	matches: (payload: VendorCatalogPayload) => boolean,
): Promise<VendorCatalogPayload> {
	const deadline = Date.now() + 5_000;
	let last: string | null = null;

	while (Date.now() < deadline) {
		// biome-ignore lint/performance/noAwaitInLoops: polling is the point
		last = await redis.get(CATALOGUE_KEY);

		if (last !== null) {
			const payload = JSON.parse(last) as VendorCatalogPayload;

			if (matches(payload)) {
				return payload;
			}
		}

		await afterMilliseconds(25);
	}

	throw new Error(`the catalogue never matched. Last value read: ${last}`);
}

function findVendor(payload: VendorCatalogPayload, id: string) {
	return payload.vendors.find((vendor) => vendor.id === id);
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
	redis = new Redis({
		host: process.env.BROKER_REDIS_HOST,
		port: Number(process.env.BROKER_REDIS_PORT),
	});

	agent = request.agent(app.getHttpServer());
	agent.set("Authorization", await seedAdminAndLogin(app, pool));
});

afterAll(async () => {
	await redis.quit();
	await pool.end();
	await app.close();
});

beforeEach(async () => {
	await pool.query("TRUNCATE providers CASCADE");
});

describe("vendorcatalog:v1 — provider mutations (VCAT-02)", () => {
	it("carries a newly created provider, with every lookup as its key", async () => {
		const created = await agent.post("/providers").send(providerPayload());
		expect(created.status).toBe(201);

		const payload = await waitForCatalogue(
			(catalogue) => findVendor(catalogue, created.body.id) !== undefined,
		);

		expect(findVendor(payload, created.body.id)).toEqual({
			id: created.body.id,
			name: created.body.name,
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
		});
	});

	it("reflects an updated field after a PUT", async () => {
		const created = await agent.post("/providers").send(providerPayload());
		await waitForCatalogue(
			(catalogue) => findVendor(catalogue, created.body.id) !== undefined,
		);

		const updated = await agent
			.put(`/providers/${created.body.id}`)
			.send(providerPayload({ name: created.body.name, price: 0.25 }));
		expect(updated.status).toBe(200);

		const payload = await waitForCatalogue(
			(catalogue) => findVendor(catalogue, created.body.id)?.price === 0.25,
		);

		expect(findVendor(payload, created.body.id)?.price).toBe(0.25);
	});

	it("drops a provider from the catalogue after a DELETE (VCAT-07)", async () => {
		const created = await agent.post("/providers").send(providerPayload());
		await waitForCatalogue(
			(catalogue) => findVendor(catalogue, created.body.id) !== undefined,
		);

		const deleted = await agent.delete(`/providers/${created.body.id}`);
		expect(deleted.status).toBe(204);

		const payload = await waitForCatalogue(
			(catalogue) => findVendor(catalogue, created.body.id) === undefined,
		);

		expect(payload.vendors.map((vendor) => vendor.id)).not.toContain(
			created.body.id,
		);
	});

	it("keeps the key free of any expiry (VCAT-04)", async () => {
		const created = await agent.post("/providers").send(providerPayload());
		await waitForCatalogue(
			(catalogue) => findVendor(catalogue, created.body.id) !== undefined,
		);

		// -1 is "key exists, no expiry"; -2 would be "key does not exist".
		expect(await redis.ttl(CATALOGUE_KEY)).toBe(-1);
	});
});

describe("vendorcatalog:v1 — bootstrap publish (VCAT-01)", () => {
	async function bootAnotherApp(): Promise<NestFastifyApplication> {
		const moduleRef = await Test.createTestingModule({
			imports: [AppModule],
		}).compile();

		const booted = moduleRef.createNestApplication<NestFastifyApplication>(
			new FastifyAdapter(),
		);
		await booted.init();

		return booted;
	}

	// An absent key and a key holding `vendors: []` are different facts: the
	// first says the publisher never ran, the second says it ran and found
	// nothing. The broker's boot retry (VCAT-13) depends on telling them apart.
	it("writes the key with an empty vendors array when there are no providers", async () => {
		await redis.del(CATALOGUE_KEY);
		expect(await redis.exists(CATALOGUE_KEY)).toBe(0);

		const booted = await bootAnotherApp();

		try {
			const payload = await waitForCatalogue(() => true);

			expect(await redis.exists(CATALOGUE_KEY)).toBe(1);
			expect(payload.version).toBe(1);
			expect(payload.vendors).toEqual([]);
		} finally {
			await booted.close();
		}
	});

	it("writes the providers that already exist when it starts", async () => {
		const created = await agent.post("/providers").send(providerPayload());
		await waitForCatalogue(
			(catalogue) => findVendor(catalogue, created.body.id) !== undefined,
		);

		await redis.del(CATALOGUE_KEY);

		const booted = await bootAnotherApp();

		try {
			const payload = await waitForCatalogue(
				(catalogue) => catalogue.vendors.length > 0,
			);

			expect(payload.vendors.map((vendor) => vendor.id)).toEqual([
				created.body.id,
			]);
		} finally {
			await booted.close();
		}
	});
});
