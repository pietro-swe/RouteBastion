import { describe, expect, it } from "vitest";
import {
	accessMethodsSchema,
	mapIssuesByIndex,
	providerFormSchema,
	toProviderInput,
} from "./form";

describe("providerFormSchema", () => {
	it("accepts a valid form and parses it", () => {
		const result = providerFormSchema.safeParse({
			name: "Acme Routing",
			supportsAsyncOperations: false,
			maxWaypointsPerRequest: 25,
		});
		expect(result.success).toBe(true);
		expect(result.data).toEqual({
			name: "Acme Routing",
			supportsAsyncOperations: false,
			maxWaypointsPerRequest: 25,
		});
	});

	it("rejects a blank name", () => {
		const result = providerFormSchema.safeParse({
			name: "   ",
			supportsAsyncOperations: false,
			maxWaypointsPerRequest: 25,
		});
		expect(result.success).toBe(false);
	});

	it("rejects maxWaypointsPerRequest of 0", () => {
		const result = providerFormSchema.safeParse({
			name: "Acme Routing",
			supportsAsyncOperations: false,
			maxWaypointsPerRequest: 0,
		});
		expect(result.success).toBe(false);
	});

	// biome-ignore lint/security/noSecrets: false positive — this is a test name, not a secret
	it("rejects a negative maxWaypointsPerRequest", () => {
		const result = providerFormSchema.safeParse({
			name: "Acme Routing",
			supportsAsyncOperations: false,
			maxWaypointsPerRequest: -1,
		});
		expect(result.success).toBe(false);
	});

	// biome-ignore lint/security/noSecrets: false positive — this is a test name, not a secret
	it("rejects a fractional maxWaypointsPerRequest", () => {
		const result = providerFormSchema.safeParse({
			name: "Acme Routing",
			supportsAsyncOperations: false,
			maxWaypointsPerRequest: 1.5,
		});
		expect(result.success).toBe(false);
	});
});

describe("accessMethodsSchema", () => {
	it("rejects a row with communicationMethodId: null", () => {
		const result = accessMethodsSchema.safeParse([
			{ key: 0, id: null, communicationMethodId: null, url: "host:50051" },
		]);
		expect(result.success).toBe(false);
	});

	it("rejects an invalid url", () => {
		const result = accessMethodsSchema.safeParse([
			{ key: 0, id: null, communicationMethodId: 1, url: "not a url" },
		]);
		expect(result.success).toBe(false);
	});

	it("accepts a host:port shorthand (host:50051)", () => {
		const result = accessMethodsSchema.safeParse([
			{ key: 0, id: null, communicationMethodId: 2, url: "host:50051" },
		]);
		expect(result.success).toBe(true);
	});

	it("rejects a duplicate (communicationMethodId, url) pair", () => {
		const result = accessMethodsSchema.safeParse([
			{
				key: 0,
				id: null,
				communicationMethodId: 1,
				url: "https://a.example.com",
			},
			{
				key: 1,
				id: null,
				communicationMethodId: 1,
				url: "https://a.example.com",
			},
		]);
		expect(result.success).toBe(false);
	});
});

describe("toProviderInput", () => {
	const values = {
		name: "Acme Routing",
		supportsAsyncOperations: true,
		maxWaypointsPerRequest: 25,
	};

	it("drops the client-only key field and preserves id for existing rows", () => {
		const input = toProviderInput(values, [
			{
				key: 7,
				id: "018f8c2a-0000-7000-8000-000000000001",
				communicationMethodId: 1,
				url: "https://a.example.com",
			},
		]);

		expect(input.accessMethods).toEqual([
			{
				id: "018f8c2a-0000-7000-8000-000000000001",
				communicationMethodId: 1,
				url: "https://a.example.com",
			},
		]);
	});

	it("omits id for new rows (id: null)", () => {
		const input = toProviderInput(values, [
			{
				key: 0,
				id: null,
				communicationMethodId: 1,
				url: "https://a.example.com",
			},
		]);

		expect(input.accessMethods[0]).toEqual({
			communicationMethodId: 1,
			url: "https://a.example.com",
		});
		expect("id" in input.accessMethods[0]!).toBe(false);
	});
});

describe("mapIssuesByIndex", () => {
	it("groups zod issues under the right row index", () => {
		const result = accessMethodsSchema.safeParse([
			{
				key: 0,
				id: null,
				communicationMethodId: 1,
				url: "https://a.example.com",
			},
			{
				key: 1,
				id: null,
				communicationMethodId: null,
				url: "https://b.example.com",
			},
		]);

		expect(result.success).toBe(false);
		const grouped = result.success ? {} : mapIssuesByIndex(result.error.issues);

		expect(grouped[1]).toBeDefined();
		expect(grouped[0]).toBeUndefined();
	});
});
