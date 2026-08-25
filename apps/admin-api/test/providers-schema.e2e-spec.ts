import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

let pool: Pool;

const GOOGLE_ROUTES_ADAPTER_ID = 2;
const HTTP_METHOD_ID = 1;
const CONNECTION_URL = "https://routes.googleapis.com/x";

async function insertProvider(
	name: string,
	deletedAt: Date | null = null,
): Promise<{ id: string }> {
	const result = await pool.query<{ id: string }>(
		`INSERT INTO providers (name, adapter_id, communication_method_id, connection_url, deleted_at)
		 VALUES ($1, $2, $3, $4, $5) RETURNING id`,
		[name, GOOGLE_ROUTES_ADAPTER_ID, HTTP_METHOD_ID, CONNECTION_URL, deletedAt],
	);
	return result.rows[0];
}

async function hasForeignKey(
	table: string,
	column: string,
	referencedTable: string,
): Promise<boolean> {
	const result = await pool.query(
		`SELECT 1
		 FROM information_schema.table_constraints tc
		 JOIN information_schema.key_column_usage kcu
		   ON tc.constraint_name = kcu.constraint_name
		 JOIN information_schema.constraint_column_usage ccu
		   ON tc.constraint_name = ccu.constraint_name
		 WHERE tc.constraint_type = 'FOREIGN KEY'
		   AND tc.table_name = $1
		   AND kcu.column_name = $2
		   AND ccu.table_name = $3`,
		[table, column, referencedTable],
	);
	return result.rows.length > 0;
}

beforeAll(() => {
	pool = new Pool({ connectionString: process.env.DATABASE_URL });
});

afterAll(async () => {
	await pool.end();
});

beforeEach(async () => {
	await pool.query("TRUNCATE providers CASCADE");
});

describe("providers schema — providers_name_unique partial index", () => {
	it("rejects a second active row with the same name", async () => {
		await insertProvider("Acme Routing");

		await expect(insertProvider("Acme Routing")).rejects.toMatchObject({
			code: "23505",
		});
	});

	it("accepts the same name again once the original row is soft-deleted", async () => {
		const first = await insertProvider("Acme Routing");
		await pool.query("UPDATE providers SET deleted_at = now() WHERE id = $1", [
			first.id,
		]);

		await expect(insertProvider("Acme Routing")).resolves.toMatchObject({
			id: expect.any(String),
		});
	});

	it("allows two soft-deleted rows to share the same name", async () => {
		await insertProvider("Acme Routing", new Date());

		await expect(
			insertProvider("Acme Routing", new Date()),
		).resolves.toMatchObject({
			id: expect.any(String),
		});
	});
});

describe("providers schema — communication_methods lookup table", () => {
	it("holds exactly the two seeded rows, ordered by id, with their keys", async () => {
		const result = await pool.query<{
			id: number;
			key: string;
			label: string;
		}>(`SELECT id, key, label FROM communication_methods ORDER BY id`);

		expect(result.rows).toEqual([
			{ id: 1, key: "HTTP", label: "HTTP" },
			{ id: 2, key: "PROTOCOL_BUFFERS", label: "Protocol Buffers" },
		]);
	});

	it("no longer has a communication_method PG enum type (PROV-21)", async () => {
		const result = await pool.query(
			`SELECT 1 FROM pg_type WHERE typname = 'communication_method'`,
		);

		expect(result.rows).toEqual([]);
	});

	it("providers carries the connection, and provider_access_methods is gone (AD-040)", async () => {
		const columns = await pool.query<{
			column_name: string;
			data_type: string;
			is_nullable: string;
		}>(
			`SELECT column_name, data_type, is_nullable
			   FROM information_schema.columns
			  WHERE table_name = 'providers'
			    AND column_name IN ('communication_method_id', 'connection_url')
			  ORDER BY column_name`,
		);
		expect(columns.rows).toEqual([
			{
				column_name: "communication_method_id",
				data_type: "integer",
				is_nullable: "NO",
			},
			{ column_name: "connection_url", data_type: "text", is_nullable: "NO" },
		]);

		// The discriminating assertion: dropping the table is what makes the
		// two columns above a collapse rather than a duplication.
		const dropped = await pool.query(
			`SELECT to_regclass('public.provider_access_methods') AS relation`,
		);
		expect(dropped.rows[0].relation).toBeNull();
	});

	it("providers.communication_method_id has an FK constraint to communication_methods(id)", async () => {
		await expect(
			hasForeignKey(
				"providers",
				"communication_method_id",
				"communication_methods",
			),
		).resolves.toBe(true);
	});

	it("re-running the seed INSERT is a no-op (PROV-22)", async () => {
		await pool.query(
			`INSERT INTO "communication_methods" ("id", "key", "label") VALUES
				(1, 'HTTP', 'HTTP'),
				(2, 'PROTOCOL_BUFFERS', 'Protocol Buffers')
			 ON CONFLICT ("id") DO NOTHING`,
		);

		const result = await pool.query("SELECT id FROM communication_methods");
		expect(result.rows).toHaveLength(2);
	});

	// The backfill in 0005 had to add this column nullable first: unlike every
	// other lookup added there, this table already held rows.
	it("key is NOT NULL and unique", async () => {
		const nullability = await pool.query<{ is_nullable: string }>(
			`SELECT is_nullable FROM information_schema.columns
			 WHERE table_name = 'communication_methods' AND column_name = 'key'`,
		);
		expect(nullability.rows).toEqual([{ is_nullable: "NO" }]);

		await expect(
			pool.query(
				`INSERT INTO communication_methods (id, key, label)
				 VALUES (99, 'HTTP', 'duplicate key')`,
			),
		).rejects.toMatchObject({ code: "23505" });
	});
});

describe("providers schema — adapters lookup table", () => {
	it("holds the three seeded rows, ordered by id", async () => {
		const result = await pool.query<{
			id: number;
			key: string;
			label: string;
		}>(`SELECT id, key, label FROM adapters ORDER BY id`);

		expect(result.rows).toEqual([
			{
				id: 1,
				key: "google-fleet-routing",
				label: "Google Cloud Fleet Routing",
			},
			{ id: 2, key: "google-routes", label: "Google Maps Routes" },
			{ id: 3, key: "fake", label: "Fake Route Optimizer (desenvolvimento)" },
		]);
	});

	it("providers.adapter_id has an FK constraint to adapters(id)", async () => {
		await expect(
			hasForeignKey("providers", "adapter_id", "adapters"),
		).resolves.toBe(true);
	});

	it("rejects a provider pointing at an unknown adapter", async () => {
		await expect(
			pool.query(
				`INSERT INTO providers (name, adapter_id, communication_method_id, connection_url)
				 VALUES ('Ghost', 999, $1, $2)`,
				[HTTP_METHOD_ID, CONNECTION_URL],
			),
		).rejects.toMatchObject({ code: "23503" });
	});

	it("re-running the seed INSERT is a no-op", async () => {
		await pool.query(
			`INSERT INTO "adapters" ("id", "key", "label") VALUES
				(1, 'google-fleet-routing', 'Google Cloud Fleet Routing'),
				(2, 'google-routes', 'Google Maps Routes'),
				(3, 'fake', 'Fake Route Optimizer (desenvolvimento)')
			 ON CONFLICT ("id") DO NOTHING`,
		);

		const result = await pool.query("SELECT id FROM adapters");
		expect(result.rows).toHaveLength(3);
	});
});

describe("providers schema — price_types lookup table", () => {
	it("holds the two seeded rows, ordered by id", async () => {
		const result = await pool.query<{
			id: number;
			key: string;
			label: string;
		}>(`SELECT id, key, label FROM price_types ORDER BY id`);

		expect(result.rows).toEqual([
			{ id: 1, key: "PER_REQUEST", label: "Por requisição" },
			{ id: 2, key: "PER_WAYPOINT", label: "Por waypoint" },
		]);
	});

	it("provider_pricing has FK constraints to providers and price_types", async () => {
		await expect(
			hasForeignKey("provider_pricing", "provider_id", "providers"),
		).resolves.toBe(true);
		await expect(
			hasForeignKey("provider_pricing", "price_type_id", "price_types"),
		).resolves.toBe(true);
	});

	it("keeps price at numeric(12, 6)", async () => {
		const result = await pool.query<{
			data_type: string;
			numeric_precision: number;
			numeric_scale: number;
		}>(
			`SELECT data_type, numeric_precision, numeric_scale
			 FROM information_schema.columns
			 WHERE table_name = 'provider_pricing' AND column_name = 'price'`,
		);

		expect(result.rows).toEqual([
			{ data_type: "numeric", numeric_precision: 12, numeric_scale: 6 },
		]);
	});
});

describe("providers schema — security_certificates lookup table", () => {
	// The keys and their order mirror the iota of engine.SecurityCertificate
	// in apps/broker/pkg/engine/models.go. A missing or reordered value here
	// would publish a provider holding the wrong certificate, silently.
	it("holds all eleven values, in the order of the Go iota", async () => {
		const result = await pool.query<{ id: number; key: string }>(
			`SELECT id, key FROM security_certificates ORDER BY id`,
		);

		expect(result.rows.map((row) => row.key)).toEqual([
			"ISO_IEC_27001",
			"ISO_IEC_27017",
			"ISO_IEC_27018",
			"SOC1",
			"SOC2",
			"SOC3",
			"PCI_DSS",
			"HIPAA",
			"FedRAMP",
			"CSA_STAR",
			"HITRUST_CSF",
		]);
	});

	it("labels every seeded certificate", async () => {
		const result = await pool.query<{ count: string }>(
			`SELECT count(*) AS count FROM security_certificates WHERE label = ''`,
		);

		expect(result.rows[0].count).toBe("0");
	});

	it("provider_security_certificates has FK constraints on both columns", async () => {
		await expect(
			hasForeignKey(
				"provider_security_certificates",
				"provider_id",
				"providers",
			),
		).resolves.toBe(true);
		await expect(
			hasForeignKey(
				"provider_security_certificates",
				"certificate_id",
				"security_certificates",
			),
		).resolves.toBe(true);
	});

	// A pure join: the pair is the identity. No surrogate id, which is what
	// lets the repository reconcile it by delete-then-insert.
	it("is keyed by the (provider_id, certificate_id) pair", async () => {
		const result = await pool.query<{ column_name: string }>(
			`SELECT kcu.column_name
			 FROM information_schema.table_constraints tc
			 JOIN information_schema.key_column_usage kcu
			   ON tc.constraint_name = kcu.constraint_name
			 WHERE tc.constraint_type = 'PRIMARY KEY'
			   AND tc.table_name = 'provider_security_certificates'
			 ORDER BY kcu.ordinal_position`,
		);

		expect(result.rows.map((row) => row.column_name)).toEqual([
			"provider_id",
			"certificate_id",
		]);
	});

	it("rejects the same certificate twice for one provider", async () => {
		const provider = await insertProvider("Acme Routing");

		await pool.query(
			`INSERT INTO provider_security_certificates (provider_id, certificate_id)
			 VALUES ($1, 5)`,
			[provider.id],
		);

		await expect(
			pool.query(
				`INSERT INTO provider_security_certificates (provider_id, certificate_id)
				 VALUES ($1, 5)`,
				[provider.id],
			),
		).rejects.toMatchObject({ code: "23505" });
	});
});

describe("providers schema — provider_constraints waypoint split", () => {
	it("replaced max_waypoints_per_request with a sync/async pair", async () => {
		const result = await pool.query<{ column_name: string }>(
			`SELECT column_name FROM information_schema.columns
			 WHERE table_name = 'provider_constraints'`,
		);

		const columns = result.rows.map((row) => row.column_name);

		expect(columns).toContain("max_sync_waypoints");
		expect(columns).toContain("max_async_waypoints");
		expect(columns).toContain("sla");
		expect(columns).not.toContain("max_waypoints_per_request");
	});

	it("keeps sla at numeric(5, 2)", async () => {
		const result = await pool.query<{
			numeric_precision: number;
			numeric_scale: number;
		}>(
			`SELECT numeric_precision, numeric_scale
			 FROM information_schema.columns
			 WHERE table_name = 'provider_constraints' AND column_name = 'sla'`,
		);

		expect(result.rows).toEqual([{ numeric_precision: 5, numeric_scale: 2 }]);
	});
});
