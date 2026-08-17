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

function updateProvider(id: string, overrides: Record<string, unknown> = {}) {
	return agent.put(`/providers/${id}`).send({
		name: nextProviderName(),
		accessMethods: [
			{ communicationMethodId: 1, url: "https://routes.googleapis.com/x" },
		],
		supportsAsyncOperations: false,
		maxWaypointsPerRequest: 25,
		...overrides,
	});
}

async function snapshotProvider(id: string) {
	const [provider, accessMethods, features, constraints] = await Promise.all([
		pool.query("SELECT * FROM providers WHERE id = $1", [id]),
		pool.query(
			"SELECT * FROM provider_access_methods WHERE provider_id = $1 ORDER BY id",
			[id],
		),
		pool.query("SELECT * FROM provider_features WHERE provider_id = $1", [id]),
		pool.query("SELECT * FROM provider_constraints WHERE provider_id = $1", [
			id,
		]),
	]);

	return {
		provider: provider.rows[0],
		accessMethods: accessMethods.rows,
		features: features.rows[0],
		constraints: constraints.rows[0],
	};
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

async function softDeleteProvider(id: string): Promise<void> {
	await pool.query("UPDATE providers SET deleted_at = now() WHERE id = $1", [
		id,
	]);
}

async function softDeleteAccessMethod(id: string): Promise<void> {
	await pool.query(
		"UPDATE provider_access_methods SET deleted_at = now() WHERE id = $1",
		[id],
	);
}

describe("GET /providers — listing", () => {
	it("returns only non-deleted providers, each with its full aggregate (PROV-07)", async () => {
		const kept = await createProvider({ name: "Kept Provider" });
		const deleted = await createProvider({ name: "Deleted Provider" });
		await softDeleteProvider(deleted.body.id);

		const res = await agent.get("/providers");

		expect(res.status).toBe(200);
		expect(res.body.items).toHaveLength(1);
		expect(res.body.items[0]).toMatchObject({
			id: kept.body.id,
			name: "Kept Provider",
			supportsAsyncOperations: false,
			maxWaypointsPerRequest: 25,
		});
		expect(res.body.items[0].accessMethods).toEqual([
			{
				id: expect.any(String),
				communicationMethodId: 1,
				url: "https://routes.googleapis.com/x",
			},
		]);
	});

	it("returns empty items and a null nextCursor when the table is empty (PROV-09)", async () => {
		const res = await agent.get("/providers");

		expect(res.status).toBe(200);
		expect(res.body).toEqual({ items: [], nextCursor: null });
	});
});

describe("GET /providers — search", () => {
	it("filters by name and excludes soft-deleted matches (PROV-08)", async () => {
		const match = await createProvider({ name: "Search Target Alpha" });
		await createProvider({ name: "Other Name" });
		const deletedMatch = await createProvider({ name: "Search Target Beta" });
		await softDeleteProvider(deletedMatch.body.id);

		const res = await agent
			.get("/providers")
			.query({ search: "Search Target" });

		expect(res.status).toBe(200);
		expect(res.body.items).toHaveLength(1);
		expect(res.body.items[0].id).toBe(match.body.id);
	});

	it("returns empty items when the search matches nothing (PROV-09)", async () => {
		await createProvider({ name: "Acme Routing" });

		const res = await agent
			.get("/providers")
			.query({ search: "no-such-provider" });

		expect(res.status).toBe(200);
		expect(res.body).toEqual({ items: [], nextCursor: null });
	});
});

describe("GET /providers — pagination", () => {
	it("pages across 3 pages with stable, non-overlapping, complete ordering", async () => {
		for (let i = 0; i < 25; i++) {
			// biome-ignore lint/performance/noAwaitInLoops: parallel creates overwhelm the test server's connection handling (ECONNRESET) — sequential is required for stability
			await createProvider();
		}

		const seenIds = new Set<string>();
		let cursor: string | undefined;
		let pages = 0;

		for (let i = 0; i < 10; i++) {
			// biome-ignore lint/performance/noAwaitInLoops: each page's request depends on the previous page's cursor — genuinely sequential
			const res = await agent.get("/providers").query(cursor ? { cursor } : {});
			expect(res.status).toBe(200);

			for (const item of res.body.items) {
				expect(seenIds.has(item.id)).toBe(false);
				seenIds.add(item.id);
			}

			pages++;
			cursor = res.body.nextCursor;

			if (!cursor) {
				break;
			}
		}

		expect(pages).toBeGreaterThanOrEqual(3);
		expect(seenIds.size).toBe(25);
		expect(cursor).toBeNull();
	});
});

describe("GET /providers — aggregate rendering", () => {
	it("renders a provider with 2 access methods and one with 0 active methods correctly", async () => {
		const twoMethods = await createProvider({
			accessMethods: [
				{ communicationMethodId: 1, url: "https://a.example.com" },
				{ communicationMethodId: 2, url: "host:50051" },
			],
		});
		const zeroMethods = await createProvider();
		await softDeleteAccessMethod(zeroMethods.body.accessMethods[0].id);

		const res = await agent.get("/providers");

		expect(res.status).toBe(200);
		const twoMethodsItem = res.body.items.find(
			(item: { id: string }) => item.id === twoMethods.body.id,
		);
		const zeroMethodsItem = res.body.items.find(
			(item: { id: string }) => item.id === zeroMethods.body.id,
		);

		expect(twoMethodsItem.accessMethods).toHaveLength(2);
		expect(zeroMethodsItem.accessMethods).toEqual([]);
	});
});

describe("PUT /providers/:id — happy path", () => {
	it("applies a valid update and returns 200 with a non-null modifiedAt (PROV-10)", async () => {
		const created = await createProvider({ name: "Before Rename" });

		const res = await updateProvider(created.body.id, {
			name: "After Rename",
			maxWaypointsPerRequest: 50,
		});

		expect(res.status).toBe(200);
		expect(res.body.name).toBe("After Rename");
		expect(res.body.maxWaypointsPerRequest).toBe(50);
		expect(res.body.modifiedAt).not.toBeNull();
	});

	it("soft-deletes a removed access method while the provider keeps at least one active method (PROV-11)", async () => {
		const created = await createProvider({
			accessMethods: [
				{ communicationMethodId: 1, url: "https://a.example.com" },
				{ communicationMethodId: 2, url: "host:50051" },
			],
		});
		const [kept, removed] = created.body.accessMethods;

		const res = await updateProvider(created.body.id, {
			accessMethods: [
				{
					id: kept.id,
					communicationMethodId: kept.communicationMethodId,
					url: kept.url,
				},
			],
		});

		expect(res.status).toBe(200);
		expect(res.body.accessMethods).toEqual([
			{ id: kept.id, communicationMethodId: 1, url: "https://a.example.com" },
		]);

		const removedRow = await pool.query(
			"SELECT deleted_at FROM provider_access_methods WHERE id = $1",
			[removed.id],
		);
		expect(removedRow.rows[0].deleted_at).not.toBeNull();
	});
});

describe("PUT /providers/:id — schema validation (422)", () => {
	it("rejects zero access methods and changes nothing (PROV-12)", async () => {
		const created = await createProvider();
		const before = await snapshotProvider(created.body.id);

		const res = await updateProvider(created.body.id, { accessMethods: [] });

		expect(res.status).toBe(422);
		expect(await snapshotProvider(created.body.id)).toEqual(before);
	});
});

describe("PUT /providers/:id — service-level errors", () => {
	it("rejects a rename onto another active provider's name (409) and changes nothing (PROV-13)", async () => {
		const providerA = await createProvider({ name: "Taken Name" });
		const providerB = await createProvider({ name: "Original Name" });
		const before = await snapshotProvider(providerB.body.id);

		const res = await updateProvider(providerB.body.id, {
			name: providerA.body.name,
		});

		expect(res.status).toBe(409);
		expect(await snapshotProvider(providerB.body.id)).toEqual(before);
	});

	it("returns 404 for an unknown id (PROV-14)", async () => {
		const res = await updateProvider("018f8c2a-0000-7000-8000-0000000000ff");
		expect(res.status).toBe(404);
	});

	it("returns 404 for a soft-deleted id (PROV-14)", async () => {
		const created = await createProvider();
		await softDeleteProvider(created.body.id);

		const res = await updateProvider(created.body.id);
		expect(res.status).toBe(404);
	});
});

describe("PUT /providers/:id — atomicity", () => {
	it("rolls back all four tables to a byte-identical pre-update state on a mid-update failure (PROV-15)", async () => {
		const created = await createProvider({ name: "Atomicity Target" });
		const before = await snapshotProvider(created.body.id);

		// A write-only fault: this CHECK constraint doesn't affect the
		// pre-transaction getByID read (a SELECT), only the constraints
		// UPDATE inside updateAggregate's transaction — the failure must
		// land after providers/features already updated, proving rollback.
		await pool.query(
			"ALTER TABLE provider_constraints ADD CONSTRAINT fail_on_purpose CHECK (max_waypoints_per_request != 999999)",
		);

		try {
			const res = await updateProvider(created.body.id, {
				name: "Should Not Apply",
				maxWaypointsPerRequest: 999999,
			});
			expect(res.status).toBeGreaterThanOrEqual(500);
		} finally {
			await pool.query(
				"ALTER TABLE provider_constraints DROP CONSTRAINT fail_on_purpose",
			);
		}

		expect(await snapshotProvider(created.body.id)).toEqual(before);
	});
});

describe("PUT /providers/:id — access-method diff", () => {
	it("a foreign access-method id does not mutate the other provider (R-08)", async () => {
		const providerA = await createProvider();
		const providerB = await createProvider();
		const foreignAccessMethodId = providerA.body.accessMethods[0].id;
		const before = await snapshotProvider(providerA.body.id);

		await updateProvider(providerB.body.id, {
			accessMethods: [
				{
					id: foreignAccessMethodId,
					communicationMethodId: 2,
					url: "host:50051",
				},
			],
		});

		expect(await snapshotProvider(providerA.body.id)).toEqual(before);
	});
});

describe("DELETE /providers/:id — happy path", () => {
	it("deletes a provider (204) and it disappears from GET /providers (PROV-16)", async () => {
		const created = await createProvider();

		const res = await agent.delete(`/providers/${created.body.id}`);
		expect(res.status).toBe(204);

		const list = await agent.get("/providers");
		expect(
			list.body.items.some(
				(item: { id: string }) => item.id === created.body.id,
			),
		).toBe(false);
	});

	it("allows a new provider to reuse the freed name after deletion (201, PROV-18)", async () => {
		const created = await createProvider({ name: "Freed Name" });
		await agent.delete(`/providers/${created.body.id}`);

		const res = await createProvider({ name: "Freed Name" });
		expect(res.status).toBe(201);
	});
});

describe("DELETE /providers/:id — not found", () => {
	it("returns 404 for an unknown id", async () => {
		const res = await agent.delete(
			"/providers/018f8c2a-0000-7000-8000-0000000000ff",
		);
		expect(res.status).toBe(404);
	});

	it("returns 404 on a second delete of the same id (PROV-17)", async () => {
		const created = await createProvider();

		const first = await agent.delete(`/providers/${created.body.id}`);
		expect(first.status).toBe(204);

		const second = await agent.delete(`/providers/${created.body.id}`);
		expect(second.status).toBe(404);
	});
});

describe("DELETE /providers/:id — soft-delete semantics", () => {
	it("leaves sub-rows in the DB but unreachable through the API (R-06)", async () => {
		const created = await createProvider();
		const accessMethodId = created.body.accessMethods[0].id;

		await agent.delete(`/providers/${created.body.id}`);

		const accessMethodRow = await pool.query(
			"SELECT id FROM provider_access_methods WHERE id = $1",
			[accessMethodId],
		);
		expect(accessMethodRow.rows).toHaveLength(1);

		const featuresRow = await pool.query(
			"SELECT id FROM provider_features WHERE provider_id = $1",
			[created.body.id],
		);
		expect(featuresRow.rows).toHaveLength(1);

		const getRes = await agent.get("/providers");
		expect(
			getRes.body.items.some(
				(item: { id: string }) => item.id === created.body.id,
			),
		).toBe(false);
	});
});
