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

describe("providers e2e", () => {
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
});
