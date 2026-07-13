import { randomUUID } from "node:crypto";
import {
	FastifyAdapter,
	type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module";
import { EmailSender } from "../src/modules/infra/email/email-sender";
import type { FakeEmailSender } from "../src/modules/infra/email/fake-email-sender";
import { seedAdminAndLogin } from "./helpers/auth";

let app: NestFastifyApplication;
let pool: Pool;
let agent: ReturnType<typeof request.agent>;
let emails: FakeEmailSender;

const NEW_PASSWORD = "a-brand-new-pass-123";
const TOKEN_QUERY_REGEX = /token=([^"&]+)/;

async function seedPendingAdmin(): Promise<{ id: string; email: string }> {
	const email = `pending-${randomUUID()}@rb.io`;
	const { rows } = await pool.query(
		`INSERT INTO admins (name, email, birth_date, status, is_password_creation_pending)
		 VALUES ($1, $2, $3, 'ACTIVE', true) RETURNING id`,
		["Pending Admin", email, "1990-01-01"],
	);

	return { id: rows[0].id, email };
}

function inviteToken(email: string): string {
	const message = emails.sent.find((sent) => sent.to === email);
	const match = message?.html.match(TOKEN_QUERY_REGEX);

	return match?.[1] ?? "";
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
	emails = app.get(EmailSender) as FakeEmailSender;
});

afterAll(async () => {
	await pool.end();
	await app.close();
});

beforeEach(async () => {
	await pool.query("TRUNCATE admins RESTART IDENTITY CASCADE");
	emails.sent.length = 0;
});

describe("invite / set-password e2e", () => {
	it("invite -> set-password -> login (AUTH-14/AUTH-15)", async () => {
		const admin = await seedPendingAdmin();

		const resend = await agent
			.post("/auth/invite/resend")
			.send({ adminId: admin.id });
		expect(resend.status).toBe(204);

		const token = inviteToken(admin.email);
		expect(token.length).toBeGreaterThan(0);

		const set = await request(app.getHttpServer())
			.post("/auth/set-password")
			.send({ token, password: NEW_PASSWORD });
		expect(set.status).toBe(204);

		const { rows } = await pool.query(
			"SELECT is_password_creation_pending FROM admins WHERE id = $1",
			[admin.id],
		);
		expect(rows[0].is_password_creation_pending).toBe(false);

		const login = await request(app.getHttpServer())
			.post("/auth/login")
			.send({ email: admin.email, password: NEW_PASSWORD });
		expect(login.status).toBe(200);
	});

	it("rejects an invalid invite token with 400 (AUTH-16)", async () => {
		const res = await request(app.getHttpServer())
			.post("/auth/set-password")
			.send({ token: "not-a-real-token", password: NEW_PASSWORD });

		expect(res.status).toBe(400);
	});

	it("is single-use: reusing the invite token fails (AUTH-16)", async () => {
		const admin = await seedPendingAdmin();
		await agent.post("/auth/invite/resend").send({ adminId: admin.id });
		const token = inviteToken(admin.email);

		await request(app.getHttpServer())
			.post("/auth/set-password")
			.send({ token, password: NEW_PASSWORD });
		const second = await request(app.getHttpServer())
			.post("/auth/set-password")
			.send({ token, password: "another-valid-pass-456" });

		expect(second.status).toBe(400);
	});

	it("rejects a password shorter than 12 chars with 422 (AUTH-18)", async () => {
		const admin = await seedPendingAdmin();
		await agent.post("/auth/invite/resend").send({ adminId: admin.id });
		const token = inviteToken(admin.email);

		const res = await request(app.getHttpServer())
			.post("/auth/set-password")
			.send({ token, password: "short" });

		expect(res.status).toBe(422);
	});

	it("requires auth to resend an invite (AD-008)", async () => {
		const admin = await seedPendingAdmin();

		const res = await request(app.getHttpServer())
			.post("/auth/invite/resend")
			.send({ adminId: admin.id });

		expect(res.status).toBe(401);
	});
});
