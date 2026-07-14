import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { TokenService } from "./token";

const BASE64URL = /^[A-Za-z0-9_-]+$/;

const tokens = new TokenService();

describe("TokenService.hash", () => {
	it("returns the sha256 hex digest of the token", () => {
		const token = "some-opaque-token";

		expect(tokens.hash(token)).toBe(
			createHash("sha256").update(token).digest("hex"),
		);
	});

	it("is deterministic for the same input", () => {
		const token = tokens.generate();

		expect(tokens.hash(token)).toBe(tokens.hash(token));
	});
});

describe("TokenService.generate", () => {
	it("produces a url-safe base64 token whose hash is a distinct value", () => {
		const token = tokens.generate();

		expect(token).toMatch(BASE64URL);
		expect(tokens.hash(token)).not.toBe(token);
	});

	it("produces a different token on each call", () => {
		expect(tokens.generate()).not.toBe(tokens.generate());
	});
});
