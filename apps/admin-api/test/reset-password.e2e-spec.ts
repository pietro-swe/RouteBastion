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
import { hash } from "../src/modules/auth/services/password";
import { EmailSender } from "../src/modules/infra/email/email-sender";
import type { FakeEmailSender } from "../src/modules/infra/email/fake-email-sender";

let app: NestFastifyApplication;
let pool: Pool;
let emails: FakeEmailSender;

const OLD_PASSWORD = "old-password-1234";
const NEW_PASSWORD = "new-password-5678";
const TOKEN_QUERY_REGEX = /token=([^"&]+)/;

async function seedActiveAdmin(): Promise<string> {
	const email = `reset-${randomUUID()}@rb.io`;
	await pool.query(
		`INSERT INTO admins (name, email, birth_date, password_hash, status, is_password_creation_pending)
		 VALUES ($1, $2, $3, $4, 'ACTIVE', false)`,
		["Reset Admin", email, "1990-01-01", await hash(OLD_PASSWORD)],
	);

	return email;
}

function resetToken(email: string): string {
	const message = emails.sent.find((sent) => sent.to === email);

	return message?.html.match(TOKEN_QUERY_REGEX)?.[1] ?? "";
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

describe("password reset e2e", () => {
	it("emails a reset link for a known account (AUTH-19)", async () => {
		const email = await seedActiveAdmin();

		const res = await request(app.getHttpServer())
			.post("/auth/password-reset/request")
			.send({ email });

		expect(res.status).toBe(204);
		expect(resetToken(email).length).toBeGreaterThan(0);
	});

	it("responds identically for an unknown account without emailing (AUTH-19)", async () => {
		const res = await request(app.getHttpServer())
			.post("/auth/password-reset/request")
			.send({ email: "ghost@rb.io" });

		expect(res.status).toBe(204);
		expect(emails.sent).toHaveLength(0);
	});

	it("resets the password and revokes existing sessions (AUTH-20)", async () => {
		const email = await seedActiveAdmin();
		const login = await request(app.getHttpServer())
			.post("/auth/login")
			.send({ email, password: OLD_PASSWORD });
		const oldRefresh = login.body.refreshToken;

		await request(app.getHttpServer())
			.post("/auth/password-reset/request")
			.send({ email });
		const confirm = await request(app.getHttpServer())
			.post("/auth/password-reset/confirm")
			.send({ token: resetToken(email), password: NEW_PASSWORD });
		expect(confirm.status).toBe(204);

		const relogin = await request(app.getHttpServer())
			.post("/auth/login")
			.send({ email, password: NEW_PASSWORD });
		expect(relogin.status).toBe(200);

		const oldSession = await request(app.getHttpServer())
			.post("/auth/refresh")
			.send({ refreshToken: oldRefresh });
		expect(oldSession.status).toBe(401);
	});

	it("rejects an invalid reset token with 400 (AUTH-21)", async () => {
		const res = await request(app.getHttpServer())
			.post("/auth/password-reset/confirm")
			.send({ token: "not-a-real-token", password: NEW_PASSWORD });

		expect(res.status).toBe(400);
	});

	it("rate-limits repeated reset requests with 429 (AUTH-22)", async () => {
		const email = await seedActiveAdmin();

		let blocked = false;
		for (let attempt = 0; attempt < 12; attempt++) {
			// biome-ignore lint/performance/noAwaitInLoops: attempts must be sequential to trip the per-email limiter
			const res = await request(app.getHttpServer())
				.post("/auth/password-reset/request")
				.send({ email });
			if (res.status === 429) {
				blocked = true;
				break;
			}
		}

		expect(blocked).toBe(true);
	});
});
