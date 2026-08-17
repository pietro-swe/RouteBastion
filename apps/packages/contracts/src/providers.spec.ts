import { describe, expect, it } from "vitest";
import {
	accessMethodInputSchema,
	accessMethodsInputSchema,
	communicationMethodIdSchema,
	communicationMethodOutputSchema,
	createProviderInputSchema,
	listCommunicationMethodsOutputSchema,
	listProvidersOutputSchema,
	listProvidersQuerySchema,
	providerOutputSchema,
	updateProviderInputSchema,
} from "./providers";

function accessMethod(overrides: Record<string, unknown> = {}) {
	return {
		communicationMethodId: 1,
		url: "https://routes.googleapis.com/x",
		...overrides,
	};
}

function providerInput(overrides: Record<string, unknown> = {}) {
	return {
		name: "Acme Routing",
		accessMethods: [accessMethod()],
		supportsAsyncOperations: false,
		maxWaypointsPerRequest: 25,
		...overrides,
	};
}

describe("communicationMethodIdSchema", () => {
	it("rejects 0", () => {
		expect(() => communicationMethodIdSchema.parse(0)).toThrow();
	});

	it("rejects a negative id", () => {
		expect(() => communicationMethodIdSchema.parse(-1)).toThrow();
	});

	it("rejects a fractional id", () => {
		expect(() => communicationMethodIdSchema.parse(1.5)).toThrow();
	});

	it("accepts a positive integer id", () => {
		expect(communicationMethodIdSchema.parse(2)).toBe(2);
	});
});

describe("accessMethodInputSchema — url", () => {
	it("accepts host:port shorthand (host:50051)", () => {
		expect(
			accessMethodInputSchema.parse(accessMethod({ url: "host:50051" })).url,
		).toBe("host:50051");
	});

	it("accepts a bare host:port with a domain (routes.googleapis.com:443)", () => {
		expect(
			accessMethodInputSchema.parse(
				accessMethod({ url: "routes.googleapis.com:443" }),
			).url,
		).toBe("routes.googleapis.com:443");
	});

	it("accepts a full https:// url", () => {
		expect(
			accessMethodInputSchema.parse(
				accessMethod({ url: "https://routes.googleapis.com/x" }),
			).url,
		).toBe("https://routes.googleapis.com/x");
	});

	it("rejects an empty url", () => {
		expect(() =>
			accessMethodInputSchema.parse(accessMethod({ url: "" })),
		).toThrow();
	});

	it("rejects a value that is not a url", () => {
		expect(() =>
			accessMethodInputSchema.parse(accessMethod({ url: "not a url" })),
		).toThrow();
	});

	it("rejects a bare scheme (http://)", () => {
		expect(() =>
			accessMethodInputSchema.parse(accessMethod({ url: "http://" })),
		).toThrow();
	});

	it("rejects a url longer than 2048 characters", () => {
		const longUrl = `https://example.com/${"a".repeat(2049 - "https://example.com/".length)}`;
		expect(longUrl.length).toBe(2049);
		expect(() =>
			accessMethodInputSchema.parse(accessMethod({ url: longUrl })),
		).toThrow();
	});
});

describe("accessMethodInputSchema — communicationMethodId", () => {
	it("rejects 0", () => {
		expect(() =>
			accessMethodInputSchema.parse(accessMethod({ communicationMethodId: 0 })),
		).toThrow();
	});

	it("rejects a negative id", () => {
		expect(() =>
			accessMethodInputSchema.parse(
				accessMethod({ communicationMethodId: -1 }),
			),
		).toThrow();
	});

	it("rejects a fractional id", () => {
		expect(() =>
			accessMethodInputSchema.parse(
				accessMethod({ communicationMethodId: 1.5 }),
			),
		).toThrow();
	});

	it("rejects a missing id", () => {
		const { communicationMethodId, ...rest } = accessMethod();
		expect(() => accessMethodInputSchema.parse(rest)).toThrow();
	});
});

describe("accessMethodsInputSchema", () => {
	it("rejects zero access methods", () => {
		expect(() => accessMethodsInputSchema.parse([])).toThrow();
	});

	it("rejects a duplicate (communicationMethodId, url) pair", () => {
		expect(() =>
			accessMethodsInputSchema.parse([accessMethod(), accessMethod()]),
		).toThrow();
	});

	it("accepts the same communicationMethodId with different urls", () => {
		const parsed = accessMethodsInputSchema.parse([
			accessMethod({ url: "https://a.example.com" }),
			accessMethod({ url: "https://b.example.com" }),
		]);
		expect(parsed).toHaveLength(2);
	});
});

describe("createProviderInputSchema", () => {
	it("accepts a valid payload", () => {
		const parsed = createProviderInputSchema.parse(providerInput());
		expect(parsed.name).toBe("Acme Routing");
		expect(parsed.accessMethods).toHaveLength(1);
	});

	it("rejects a whitespace-only name", () => {
		expect(() =>
			createProviderInputSchema.parse(providerInput({ name: "   " })),
		).toThrow();
	});
});

// biome-ignore lint/security/noSecrets: false positive — this is a test suite name, not a secret
describe("createProviderInputSchema — maxWaypointsPerRequest", () => {
	it("rejects 0", () => {
		expect(() =>
			createProviderInputSchema.parse(
				providerInput({ maxWaypointsPerRequest: 0 }),
			),
		).toThrow();
	});

	it("rejects a negative value", () => {
		expect(() =>
			createProviderInputSchema.parse(
				providerInput({ maxWaypointsPerRequest: -1 }),
			),
		).toThrow();
	});

	it("rejects a fractional value", () => {
		expect(() =>
			createProviderInputSchema.parse(
				providerInput({ maxWaypointsPerRequest: 1.5 }),
			),
		).toThrow();
	});

	it("rejects a missing value", () => {
		const { maxWaypointsPerRequest, ...rest } = providerInput();
		expect(() => createProviderInputSchema.parse(rest)).toThrow();
	});

	it("accepts the maximum PG integer value", () => {
		const parsed = createProviderInputSchema.parse(
			providerInput({ maxWaypointsPerRequest: 2147483647 }),
		);
		expect(parsed.maxWaypointsPerRequest).toBe(2147483647);
	});
});

describe("createProviderInputSchema — supportsAsyncOperations", () => {
	it("rejects a non-boolean value", () => {
		expect(() =>
			createProviderInputSchema.parse(
				providerInput({ supportsAsyncOperations: "yes" }),
			),
		).toThrow();
	});

	it("rejects a missing value", () => {
		const { supportsAsyncOperations, ...rest } = providerInput();
		expect(() => createProviderInputSchema.parse(rest)).toThrow();
	});
});

// biome-ignore lint/security/noSecrets: false positive — this is a test suite name, not a secret
describe("updateProviderInputSchema", () => {
	it("accepts a valid payload with an existing access method id", () => {
		const parsed = updateProviderInputSchema.parse(
			providerInput({
				accessMethods: [
					accessMethod({ id: "018f8c2a-0000-7000-8000-000000000000" }),
				],
			}),
		);
		expect(parsed.accessMethods[0].id).toBe(
			"018f8c2a-0000-7000-8000-000000000000",
		);
	});

	it("rejects zero access methods", () => {
		expect(() =>
			updateProviderInputSchema.parse(providerInput({ accessMethods: [] })),
		).toThrow();
	});
});

describe("communicationMethodOutputSchema / listCommunicationMethodsOutputSchema", () => {
	it("accepts a valid lookup row", () => {
		expect(
			communicationMethodOutputSchema.parse({ id: 1, label: "HTTP" }),
		).toEqual({ id: 1, label: "HTTP" });
	});

	it("accepts a list of lookup rows", () => {
		const parsed = listCommunicationMethodsOutputSchema.parse({
			items: [
				{ id: 1, label: "HTTP" },
				{ id: 2, label: "Protocol Buffers" },
			],
		});
		expect(parsed.items).toHaveLength(2);
	});
});

describe("providerOutputSchema", () => {
	it("accepts a provider with populated access methods and a null modifiedAt", () => {
		const parsed = providerOutputSchema.parse({
			id: "018f8c2a-0000-7000-8000-000000000000",
			name: "Acme Routing",
			accessMethods: [
				{
					id: "018f8c2a-0000-7000-8000-000000000001",
					communicationMethodId: 1,
					url: "https://routes.googleapis.com/x",
				},
			],
			supportsAsyncOperations: true,
			maxWaypointsPerRequest: 25,
			createdAt: "2026-06-15T12:00:00.000Z",
			modifiedAt: null,
		});
		expect(parsed.modifiedAt).toBeNull();
		expect(parsed.accessMethods).toHaveLength(1);
	});
});

// biome-ignore lint/security/noSecrets: false positive — this is a test suite name, not a secret
describe("listProvidersQuerySchema", () => {
	it("allows an empty query", () => {
		expect(listProvidersQuerySchema.parse({})).toEqual({});
	});

	it("keeps cursor and search", () => {
		expect(
			listProvidersQuerySchema.parse({ cursor: "abc", search: "acme" }),
		).toEqual({ cursor: "abc", search: "acme" });
	});
});

// biome-ignore lint/security/noSecrets: false positive — this is a test suite name, not a secret
describe("listProvidersOutputSchema", () => {
	it("accepts items + null nextCursor", () => {
		const parsed = listProvidersOutputSchema.parse({
			items: [],
			nextCursor: null,
		});
		expect(parsed.nextCursor).toBeNull();
	});
});
