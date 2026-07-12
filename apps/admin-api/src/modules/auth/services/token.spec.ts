import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { generate, hashToken } from "./token";

const BASE64URL = /^[A-Za-z0-9_-]+$/;

describe("token.hashToken", () => {
	it("returns the sha256 hex digest of the token", () => {
		const token = "some-opaque-token";

		expect(hashToken(token)).toBe(
			createHash("sha256").update(token).digest("hex"),
		);
	});

	it("is deterministic for the same input", () => {
		const token = generate();

		expect(hashToken(token)).toBe(hashToken(token));
	});
});

describe("token.generate", () => {
	it("produces a url-safe base64 token whose hash is a distinct value", () => {
		const token = generate();

		expect(token).toMatch(BASE64URL);
		expect(hashToken(token)).not.toBe(token);
	});

	it("produces a different token on each call", () => {
		expect(generate()).not.toBe(generate());
	});
});
