import { createHash } from "node:crypto";
import {
	FastifyAdapter,
	type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module";

let app: NestFastifyApplication;
let pool: Pool;

const VALID_CNPJ = "11222333000181";
const MISSING_ID = "018f8c2a-0000-7000-8000-0000000000ff";

async function createCustomer(): Promise<string> {
	const res = await request(app.getHttpServer())
		.post("/customers")
		.send({ name: "Acme Ltda", businessIdentifier: VALID_CNPJ });

	return res.body.id;
}

function createKey(customerId: string, name = "Produção") {
	return request(app.getHttpServer())
		.post(`/customers/${customerId}/api-keys`)
		.send({ name });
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
});

afterAll(async () => {
	await pool.end();
	await app.close();
});

beforeEach(async () => {
	await pool.query("TRUNCATE customers RESTART IDENTITY CASCADE");
});

describe("api-keys e2e", () => {
	it("creates a key and returns the one-time secret (201)", async () => {
		const customerId = await createCustomer();
		const res = await createKey(customerId, "CI");

		expect(res.status).toBe(201);
		expect(res.body).toMatchObject({ name: "CI" });
		expect(typeof res.body.secret).toBe("string");
		expect(res.body.secret.startsWith("rb_")).toBe(true);
		expect(res.body.last4).toBe(res.body.secret.slice(-4));
		expect(res.body.keyHash).toBeUndefined();

		const { rows } = await pool.query(
			"SELECT key_hash FROM api_keys WHERE id = $1",
			[res.body.id],
		);
		const expectedHash = createHash("sha256")
			.update(res.body.secret)
			.digest("hex");
		expect(rows[0].key_hash).toBe(expectedHash);
	});

	it("rejects an empty name with 422", async () => {
		const customerId = await createCustomer();
		const res = await createKey(customerId, "");

		expect(res.status).toBe(422);
	});

	it("returns 404 when the customer does not exist", async () => {
		const res = await createKey(MISSING_ID, "CI");

		expect(res.status).toBe(404);
	});

	it("lists active and revoked keys with derived status and customer envelope", async () => {
		const customerId = await createCustomer();
		const active = await createKey(customerId, "Active");
		const revoked = await createKey(customerId, "Revoked");
		await request(app.getHttpServer()).delete(
			`/customers/${customerId}/api-keys/${revoked.body.id}`,
		);

		const list = await request(app.getHttpServer()).get(
			`/customers/${customerId}/api-keys`,
		);

		expect(list.status).toBe(200);
		expect(list.body.customer).toMatchObject({
			id: customerId,
			name: "Acme Ltda",
		});
		expect(list.body.items).toHaveLength(2);
		const statuses: Record<string, string> = Object.fromEntries(
			list.body.items.map((k: { id: string; status: string }) => [
				k.id,
				k.status,
			]),
		);
		expect(statuses[active.body.id]).toBe("active");
		expect(statuses[revoked.body.id]).toBe("revoked");
	});

	it("paginates with a cursor of 10", async () => {
		const customerId = await createCustomer();
		for (let i = 0; i < 12; i++) {
			// biome-ignore lint/performance/noAwaitInLoops: sequential creation gives deterministic created_at ordering
			await createKey(customerId, `Key ${i}`);
		}

		const first = await request(app.getHttpServer()).get(
			`/customers/${customerId}/api-keys`,
		);
		expect(first.body.items).toHaveLength(10);
		expect(first.body.nextCursor).not.toBeNull();

		const second = await request(app.getHttpServer())
			.get(`/customers/${customerId}/api-keys`)
			.query({ cursor: first.body.nextCursor });
		expect(second.body.items).toHaveLength(2);
		expect(second.body.nextCursor).toBeNull();
	});

	it("renames a key (200) and 404s for a missing key", async () => {
		const customerId = await createCustomer();
		const created = await createKey(customerId, "Old");

		const res = await request(app.getHttpServer())
			.put(`/customers/${customerId}/api-keys/${created.body.id}`)
			.send({ name: "New" });
		expect(res.status).toBe(200);
		expect(res.body.name).toBe("New");

		const missing = await request(app.getHttpServer())
			.put(`/customers/${customerId}/api-keys/${MISSING_ID}`)
			.send({ name: "X" });
		expect(missing.status).toBe(404);
	});

	it("revokes a key (204) and 404s on re-revoke", async () => {
		const customerId = await createCustomer();
		const created = await createKey(customerId, "Temp");

		const del = await request(app.getHttpServer()).delete(
			`/customers/${customerId}/api-keys/${created.body.id}`,
		);
		expect(del.status).toBe(204);

		const { rows } = await pool.query(
			"SELECT revoked_at FROM api_keys WHERE id = $1",
			[created.body.id],
		);
		expect(rows[0].revoked_at).not.toBeNull();

		const again = await request(app.getHttpServer()).delete(
			`/customers/${customerId}/api-keys/${created.body.id}`,
		);
		expect(again.status).toBe(404);
	});
});
