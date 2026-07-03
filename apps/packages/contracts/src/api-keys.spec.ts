import { describe, expect, it } from "vitest";
import {
	apiKeyOutputSchema,
	createApiKeyInputSchema,
	createApiKeyOutputSchema,
	listApiKeysOutputSchema,
} from "./api-keys.js";

describe("createApiKeyInputSchema", () => {
	it("accepts a non-empty name", () => {
		expect(createApiKeyInputSchema.parse({ name: "Produção" })).toEqual({
			name: "Produção",
		});
	});

	it("rejects an empty name", () => {
		expect(createApiKeyInputSchema.safeParse({ name: "" }).success).toBe(false);
	});
});

describe("apiKeyOutputSchema", () => {
	it("accepts a revoked key with nullable timestamps", () => {
		const parsed = apiKeyOutputSchema.parse({
			id: "018f8c2a-0000-7000-8000-000000000000",
			name: "CI",
			last4: "aZ2x",
			status: "revoked",
			lastUsedAt: null,
			revokedAt: "2026-06-18T10:00:00.000Z",
			createdAt: "2026-06-18T09:00:00.000Z",
		});
		expect(parsed.status).toBe("revoked");
	});

	it("rejects an unknown status", () => {
		const result = apiKeyOutputSchema.safeParse({
			id: "018f8c2a-0000-7000-8000-000000000000",
			name: "CI",
			last4: "aZ2x",
			status: "expired",
			lastUsedAt: null,
			revokedAt: null,
			createdAt: "2026-06-18T09:00:00.000Z",
		});
		expect(result.success).toBe(false);
	});
});

describe("createApiKeyOutputSchema", () => {
	it("includes the one-time secret", () => {
		const parsed = createApiKeyOutputSchema.parse({
			id: "018f8c2a-0000-7000-8000-000000000000",
			name: "CI",
			last4: "aZ2x",
			secret: "rb_abc",
			createdAt: "2026-06-18T09:00:00.000Z",
		});
		expect(parsed.secret).toBe("rb_abc");
	});
});

describe("listApiKeysOutputSchema", () => {
	it("wraps items with the customer mini-object", () => {
		const parsed = listApiKeysOutputSchema.parse({
			customer: { id: "018f8c2a-0000-7000-8000-000000000000", name: "Acme" },
			items: [],
			nextCursor: null,
		});
		expect(parsed.customer.name).toBe("Acme");
	});
});
