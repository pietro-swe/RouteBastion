import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { generateApiKey, hashToken } from "./api-key-token";

describe("hashToken", () => {
	it("returns the sha256 hex of the token", () => {
		const token = "rb_example";
		expect(hashToken(token)).toBe(
			createHash("sha256").update(token).digest("hex"),
		);
	});
});

describe("generateApiKey", () => {
	it("produces an rb_-prefixed token whose hash and last4 match", () => {
		const { token, keyHash, last4 } = generateApiKey();

		expect(token.startsWith("rb_")).toBe(true);
		expect(keyHash).toBe(hashToken(token));
		expect(last4).toBe(token.slice(-4));
		expect(keyHash).not.toBe(token);
	});

	it("produces a different token on each call", () => {
		expect(generateApiKey().token).not.toBe(generateApiKey().token);
	});
});
