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

let app: NestFastifyApplication;
let pool: Pool;

const INVITE_HINT = /invite/i;

async function seedAdmin(
	overrides: { status?: string; pending?: boolean; password?: string } = {},
): Promise<{ email: string; password: string }> {
	const email = `admin-${randomUUID()}@rb.io`;
	const password = overrides.password ?? "e2e-password-1234";
	const status = overrides.status ?? "ACTIVE";
	const pending = overrides.pending ?? false;
	const passwordHash = pending ? null : await hash(password);

	await pool.query(
		`INSERT INTO admins (name, email, birth_date, password_hash, status, is_password_creation_pending)
		 VALUES ($1, $2, $3, $4, $5, $6)`,
		["Ana Lima", email, "1990-01-01", passwordHash, status, pending],
	);

	return { email, password };
}

function login(email: string, password: string) {
	return request(app.getHttpServer())
		.post("/auth/login")
		.send({ email, password });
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
	await pool.query("TRUNCATE admins RESTART IDENTITY CASCADE");
});

describe("auth e2e", () => {
	it("logs in with valid credentials and returns tokens (AUTH-01)", async () => {
		const { email, password } = await seedAdmin();

		const res = await login(email, password);

		expect(res.status).toBe(200);
		expect(res.body.accessToken).toEqual(expect.any(String));
		expect(res.body.refreshToken).toEqual(expect.any(String));
	});

	it("rejects a wrong password with 401 (AUTH-02)", async () => {
		const { email } = await seedAdmin();

		const res = await login(email, "the-wrong-password");

		expect(res.status).toBe(401);
	});

	it("rejects an unknown email with 401 (AUTH-02)", async () => {
		const res = await login("nobody@rb.io", "whatever-password");

		expect(res.status).toBe(401);
	});

	it("rejects a blocked admin with 403 (AUTH-03)", async () => {
		const { email, password } = await seedAdmin({ status: "BLOCKED" });

		const res = await login(email, password);

		expect(res.status).toBe(403);
	});

	it("rejects a password-pending admin and points to the invite (AUTH-04)", async () => {
		const { email } = await seedAdmin({ pending: true });

		const res = await login(email, "whatever-password");

		expect(res.status).toBe(401);
		// Distinct from an AUTH-02 invalid-credentials 401: it must guide the
		// admin to the invite link rather than read as a bad password.
		expect(res.body.error).toMatch(INVITE_HINT);
	});

	it("rotates the refresh token; replaying the old one is rejected (AUTH-06/AUTH-07)", async () => {
		const { email, password } = await seedAdmin();
		const first = await login(email, password);
		const rt1 = first.body.refreshToken;

		const refreshed = await request(app.getHttpServer())
			.post("/auth/refresh")
			.send({ refreshToken: rt1 });

		expect(refreshed.status).toBe(200);
		expect(refreshed.body.refreshToken).not.toBe(rt1);

		const reuse = await request(app.getHttpServer())
			.post("/auth/refresh")
			.send({ refreshToken: rt1 });

		expect(reuse.status).toBe(401);
	});

	it("logout revokes the session so the refresh token stops working (AUTH-11)", async () => {
		const { email, password } = await seedAdmin();
		const first = await login(email, password);
		const rt = first.body.refreshToken;

		const loggedOut = await request(app.getHttpServer())
			.post("/auth/logout")
			.send({ refreshToken: rt });

		expect(loggedOut.status).toBe(204);

		const afterLogout = await request(app.getHttpServer())
			.post("/auth/refresh")
			.send({ refreshToken: rt });

		expect(afterLogout.status).toBe(401);
	});

	it("GET /auth/me returns the admin with a token and 401 without (AUTH-12)", async () => {
		const { email, password } = await seedAdmin();
		const first = await login(email, password);

		const me = await request(app.getHttpServer())
			.get("/auth/me")
			.set("Authorization", `Bearer ${first.body.accessToken}`);

		expect(me.status).toBe(200);
		expect(me.body.email).toBe(email);

		const anonymous = await request(app.getHttpServer()).get("/auth/me");
		expect(anonymous.status).toBe(401);
	});

	it("protects existing back-office routes without a token (AD-008)", async () => {
		const res = await request(app.getHttpServer()).get("/admins");

		expect(res.status).toBe(401);
	});

	it("rate-limits repeated login attempts with 429 (AUTH-05)", async () => {
		const { email } = await seedAdmin();

		let blocked = false;
		for (let attempt = 0; attempt < 12; attempt++) {
			// biome-ignore lint/performance/noAwaitInLoops: attempts must be sequential to trip the per-email limiter
			const res = await login(email, "wrong-on-purpose");
			if (res.status === 429) {
				blocked = true;
				break;
			}
		}

		expect(blocked).toBe(true);
	});
});
