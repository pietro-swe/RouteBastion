import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

let pool: Pool;

async function insertProvider(
	name: string,
	deletedAt: Date | null = null,
): Promise<{ id: string }> {
	const result = await pool.query<{ id: string }>(
		`INSERT INTO providers (name, deleted_at) VALUES ($1, $2) RETURNING id`,
		[name, deletedAt],
	);
	return result.rows[0];
}

beforeAll(async () => {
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
	it("holds exactly the two seeded rows, ordered by id", async () => {
		const result = await pool.query<{ id: number; label: string }>(
			`SELECT id, label FROM communication_methods ORDER BY id`,
		);

		expect(result.rows).toEqual([
			{ id: 1, label: "HTTP" },
			{ id: 2, label: "Protocol Buffers" },
		]);
	});

	it("no longer has a communication_method PG enum type (PROV-21)", async () => {
		const result = await pool.query(
			`SELECT 1 FROM pg_type WHERE typname = 'communication_method'`,
		);

		expect(result.rows).toEqual([]);
	});

	it("provider_access_methods.communication_method_id is an integer column", async () => {
		const columnResult = await pool.query<{ data_type: string }>(
			`SELECT data_type FROM information_schema.columns
			 WHERE table_name = 'provider_access_methods'
			   AND column_name = 'communication_method_id'`,
		);
		expect(columnResult.rows).toEqual([{ data_type: "integer" }]);
	});

	it("provider_access_methods.communication_method_id has an FK constraint to communication_methods(id)", async () => {
		const fkResult = await pool.query(
			`SELECT 1
			 FROM information_schema.table_constraints tc
			 JOIN information_schema.key_column_usage kcu
			   ON tc.constraint_name = kcu.constraint_name
			 JOIN information_schema.constraint_column_usage ccu
			   ON tc.constraint_name = ccu.constraint_name
			 WHERE tc.constraint_type = 'FOREIGN KEY'
			   AND tc.table_name = 'provider_access_methods'
			   AND kcu.column_name = 'communication_method_id'
			   AND ccu.table_name = 'communication_methods'`,
		);
		expect(fkResult.rows).toHaveLength(1);
	});

	it("re-running the seed INSERT is a no-op (PROV-22)", async () => {
		await pool.query(
			`INSERT INTO "communication_methods" ("id", "label") VALUES
				(1, 'HTTP'),
				(2, 'Protocol Buffers')
			 ON CONFLICT ("id") DO NOTHING`,
		);

		const result = await pool.query("SELECT id FROM communication_methods");
		expect(result.rows).toHaveLength(2);
	});
});
