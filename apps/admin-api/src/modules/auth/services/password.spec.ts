import { describe, expect, it } from "vitest";
import { hash, needsRehash, verify } from "./password";

const PLAIN = "correct horse battery staple";

describe("password.hash", () => {
	it("produces an argon2id PHC-encoded hash, never the plaintext", async () => {
		const digest = await hash(PLAIN);

		expect(digest).not.toBe(PLAIN);
		expect(digest.startsWith("$argon2id$")).toBe(true);
	});

	it("produces a different hash on each call for the same password", async () => {
		expect(await hash(PLAIN)).not.toBe(await hash(PLAIN));
	});
});

describe("password.verify", () => {
	it("returns true for the correct password", async () => {
		const digest = await hash(PLAIN);

		expect(await verify(digest, PLAIN)).toBe(true);
	});

	it("returns false for an incorrect password", async () => {
		const digest = await hash(PLAIN);

		expect(await verify(digest, "wrong password")).toBe(false);
	});
});

describe("password.needsRehash", () => {
	it("does not flag a hash created with the current defaults", async () => {
		const digest = await hash(PLAIN);

		expect(needsRehash(digest)).toBe(false);
	});
});
