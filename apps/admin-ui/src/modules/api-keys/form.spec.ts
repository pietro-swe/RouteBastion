import { describe, expect, it } from "vitest";
import { apiKeyFormSchema, toApiKeyInput } from "./form";

// biome-ignore lint/security/noSecrets: false positive — this is a test suite name, not a secret
describe("apiKeyFormSchema", () => {
	it("rejects an empty name", () => {
		expect(apiKeyFormSchema.safeParse({ name: "" }).success).toBe(false);
	});

	it("accepts a name", () => {
		expect(apiKeyFormSchema.safeParse({ name: "CI" }).success).toBe(true);
	});
});

// biome-ignore lint/security/noSecrets: false positive — this is a test suite name, not a secret
describe("toApiKeyInput", () => {
	it("maps the name", () => {
		expect(toApiKeyInput({ name: "CI" })).toEqual({ name: "CI" });
	});
});
