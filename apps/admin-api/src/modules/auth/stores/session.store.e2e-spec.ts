import type { Env } from "@Modules/config/env";
import type { ConfigService } from "@nestjs/config";
import { Redis } from "ioredis";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { TokenService } from "../services/token";
import { SessionStore } from "./session.store";

const redis = new Redis({
	host: process.env.REDIS_HOST,
	port: Number(process.env.REDIS_PORT),
});

function makeStore(absoluteTtl = 2592000): SessionStore {
	const config = {
		get: (key: string) => (key === "REFRESH_IDLE_TTL" ? 604800 : absoluteTtl),
	} as unknown as ConfigService<Env, true>;

	return new SessionStore(redis, config, new TokenService());
}

const store = makeStore();

beforeEach(async () => {
	await redis.flushall();
});

afterAll(async () => {
	await redis.quit();
});

describe("SessionStore", () => {
	it("rotates a refresh token, returning a new token for the admin (AUTH-06)", async () => {
		const rt1 = await store.create("admin-1");

		const [error, rotated] = await store.rotate(rt1);

		expect(error).toBeNull();
		expect(rotated?.adminId).toBe("admin-1");
		expect(rotated?.refreshToken).not.toBe(rt1);
	});

	it("detects reuse of a rotated token and revokes the whole family (AUTH-07)", async () => {
		const rt1 = await store.create("admin-1");
		const [, rotated] = await store.rotate(rt1);

		// Replaying the already-rotated rt1 is reuse → family revoked.
		const [reuseError] = await store.rotate(rt1);
		expect(reuseError).not.toBeNull();

		// The legitimately-rotated token stops working too.
		const [afterRevoke] = await store.rotate(rotated?.refreshToken as string);
		expect(afterRevoke).not.toBeNull();
	});

	it("rejects an unknown refresh token", async () => {
		const [error, rotated] = await store.rotate("not-a-real-token");

		expect(rotated).toBeNull();
		expect(error).not.toBeNull();
	});

	it("revoke() makes the token unusable (AUTH-11 logout)", async () => {
		const rt1 = await store.create("admin-1");

		await store.revoke(rt1);
		const [error] = await store.rotate(rt1);

		expect(error).not.toBeNull();
	});

	// biome-ignore lint/security/noSecrets: test description string, not a secret
	it("revokeAllForAdmin() kills every session of that admin (AUTH-20 reset)", async () => {
		const rtA = await store.create("admin-1");
		const rtB = await store.create("admin-1");
		const rtOther = await store.create("admin-2");

		await store.revokeAllForAdmin("admin-1");

		expect((await store.rotate(rtA))[0]).not.toBeNull();
		expect((await store.rotate(rtB))[0]).not.toBeNull();
		// A different admin's session is untouched.
		expect((await store.rotate(rtOther))[0]).toBeNull();
	});

	it("rejects rotation past the absolute expiry", async () => {
		const expiredStore = makeStore(-10);
		const rt1 = await expiredStore.create("admin-1");

		const [error] = await expiredStore.rotate(rt1);

		expect(error).not.toBeNull();
	});
});
