import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ApiKeyTokenService } from "./api-key-token";

const apiKeyToken = new ApiKeyTokenService();

// biome-ignore lint/security/noSecrets: test description string, not a secret
describe("ApiKeyTokenService.hash", () => {
	it("returns the sha256 hex of the token", () => {
		const token = "rb_example";
		expect(apiKeyToken.hash(token)).toBe(
			createHash("sha256").update(token).digest("hex"),
		);
	});
});

// biome-ignore lint/security/noSecrets: test description string, not a secret
describe("ApiKeyTokenService.generate", () => {
	it("produces an rb_-prefixed token whose hash and last4 match", () => {
		const { token, keyHash, last4 } = apiKeyToken.generate();

		expect(token.startsWith("rb_")).toBe(true);
		expect(keyHash).toBe(apiKeyToken.hash(token));
		expect(last4).toBe(token.slice(-4));
		expect(keyHash).not.toBe(token);
	});

	it("produces a different token on each call", () => {
		expect(apiKeyToken.generate().token).not.toBe(apiKeyToken.generate().token);
	});
});
