import { randomUUID } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { Pool } from "pg";
import request from "supertest";
import { hash } from "../../src/modules/auth/services/password";

/**
 * Seeds an ACTIVE admin with a known password (bypassing the invite flow) and
 * logs in, returning an `Authorization` header value. The access token is a
 * stateless JWT, so it stays valid across the per-test `TRUNCATE`.
 */
export async function seedAdminAndLogin(
	app: NestFastifyApplication,
	pool: Pool,
): Promise<string> {
	const email = `auth-${randomUUID()}@rb.io`;
	const password = "e2e-password-1234";
	const passwordHash = await hash(password);

	await pool.query(
		`INSERT INTO admins (name, email, birth_date, password_hash, status, is_password_creation_pending)
		 VALUES ($1, $2, $3, $4, 'ACTIVE', false)`,
		["E2E Auth", email, "1990-01-01", passwordHash],
	);

	const response = await request(app.getHttpServer())
		.post("/auth/login")
		.send({ email, password });

	return `Bearer ${response.body.accessToken}`;
}
