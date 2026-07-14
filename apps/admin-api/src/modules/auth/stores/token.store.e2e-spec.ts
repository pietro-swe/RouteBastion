import { Redis } from "ioredis";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { TokenInvalidException } from "../exceptions/token-invalid.exception";
import { TokenService } from "../services/token";
import { TokenStore } from "./token.store";

const redis = new Redis({
	host: process.env.REDIS_HOST,
	port: Number(process.env.REDIS_PORT),
});

const store = new TokenStore(redis, new TokenService());

beforeEach(async () => {
	await redis.flushall();
});

afterAll(async () => {
	await redis.quit();
});

describe("TokenStore", () => {
	it("issues a token and consumes it back to the admin id (AUTH-15/AUTH-20)", async () => {
		const token = await store.issue("invite", "admin-1", 60);

		const [error, adminId] = await store.consume("invite", token);

		expect(error).toBeNull();
		expect(adminId).toBe("admin-1");
	});

	it("is single-use: a second consume fails (AUTH-16/AUTH-21)", async () => {
		const token = await store.issue("invite", "admin-1", 60);

		await store.consume("invite", token);
		const [error, adminId] = await store.consume("invite", token);

		expect(adminId).toBeNull();
		expect(error).toBeInstanceOf(TokenInvalidException);
	});

	it("rejects an unknown token", async () => {
		const [error, adminId] = await store.consume("invite", "not-a-real-token");

		expect(adminId).toBeNull();
		expect(error).toBeInstanceOf(TokenInvalidException);
	});

	it("rejects a token consumed under the wrong kind", async () => {
		const token = await store.issue("invite", "admin-1", 60);

		const [error, adminId] = await store.consume("reset", token);

		expect(adminId).toBeNull();
		expect(error).toBeInstanceOf(TokenInvalidException);
	});

	it("expires by native TTL (AUTH-16/AUTH-21)", async () => {
		const token = await store.issue("reset", "admin-1", 1);

		await new Promise((resolve) => setTimeout(resolve, 1200));
		const [error, adminId] = await store.consume("reset", token);

		expect(adminId).toBeNull();
		expect(error).toBeInstanceOf(TokenInvalidException);
	}, 5000);
});
