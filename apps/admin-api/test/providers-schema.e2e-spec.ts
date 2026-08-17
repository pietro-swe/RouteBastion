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
