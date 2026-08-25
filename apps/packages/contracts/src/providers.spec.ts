import { describe, expect, it } from "vitest";
import {
	accessMethodInputSchema,
	accessMethodsInputSchema,
	communicationMethodIdSchema,
	createProviderInputSchema,
	listProvidersOutputSchema,
	listProvidersQuerySchema,
	lookupItemSchema,
	providerInputShapeSchema,
	providerOutputSchema,
	referenceDataOutputSchema,
	securityCertificateIdsSchema,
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
		adapterId: 2,
		accessMethods: [accessMethod()],
		supportsAsyncOperations: false,
		supportsTextualAddress: true,
		maxSyncWaypoints: 25,
		maxAsyncWaypoints: 0,
		sla: 99.9,
		priceTypeId: 2,
		price: 0.005,
		securityCertificateIds: [1, 5],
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

describe("securityCertificateIdsSchema", () => {
	it("accepts an empty list", () => {
		expect(securityCertificateIdsSchema.parse([])).toEqual([]);
	});

	it("rejects a duplicate id", () => {
		expect(() => securityCertificateIdsSchema.parse([1, 5, 1])).toThrow();
	});

	it("rejects a non-positive id", () => {
		expect(() => securityCertificateIdsSchema.parse([0])).toThrow();
	});

	it("keeps a list of distinct ids", () => {
		expect(securityCertificateIdsSchema.parse([1, 5, 9])).toEqual([1, 5, 9]);
	});
});

describe("createProviderInputSchema", () => {
	it("accepts a valid payload", () => {
		const parsed = createProviderInputSchema.parse(providerInput());
		expect(parsed.name).toBe("Acme Routing");
		expect(parsed.accessMethods).toHaveLength(1);
		expect(parsed.adapterId).toBe(2);
		expect(parsed.securityCertificateIds).toEqual([1, 5]);
	});

	it("rejects a whitespace-only name", () => {
		expect(() =>
			createProviderInputSchema.parse(providerInput({ name: "   " })),
		).toThrow();
	});

	it("rejects a missing adapterId", () => {
		const { adapterId, ...rest } = providerInput();
		expect(() => createProviderInputSchema.parse(rest)).toThrow();
	});

	it("rejects a non-positive adapterId", () => {
		expect(() =>
			createProviderInputSchema.parse(providerInput({ adapterId: 0 })),
		).toThrow();
	});

	it("rejects a missing priceTypeId", () => {
		const { priceTypeId, ...rest } = providerInput();
		expect(() => createProviderInputSchema.parse(rest)).toThrow();
	});
});

describe("createProviderInputSchema — waypoint ceilings", () => {
	it("rejects maxSyncWaypoints of 0", () => {
		expect(() =>
			createProviderInputSchema.parse(providerInput({ maxSyncWaypoints: 0 })),
		).toThrow();
	});

	it("rejects a fractional maxSyncWaypoints", () => {
		expect(() =>
			createProviderInputSchema.parse(providerInput({ maxSyncWaypoints: 1.5 })),
		).toThrow();
	});

	it("rejects a missing maxSyncWaypoints", () => {
		const { maxSyncWaypoints, ...rest } = providerInput();
		expect(() => createProviderInputSchema.parse(rest)).toThrow();
	});

	it("accepts the maximum PG integer value", () => {
		const parsed = createProviderInputSchema.parse(
			providerInput({ maxSyncWaypoints: 2147483647 }),
		);
		expect(parsed.maxSyncWaypoints).toBe(2147483647);
	});

	it("rejects a negative maxAsyncWaypoints", () => {
		expect(() =>
			createProviderInputSchema.parse(
				providerInput({
					supportsAsyncOperations: true,
					maxAsyncWaypoints: -1,
				}),
			),
		).toThrow();
	});
});

// The broker narrows with `SupportsAsync && count <= MaxAsyncWaypoints`, so
// an incoherent pair produces a provider that is silently never eligible.
describe("createProviderInputSchema — the async pair rule", () => {
	it("rejects supportsAsyncOperations: true with a ceiling of 0", () => {
		const result = createProviderInputSchema.safeParse(
			providerInput({ supportsAsyncOperations: true, maxAsyncWaypoints: 0 }),
		);

		expect(result.success).toBe(false);
		expect(result.error?.issues[0].path).toEqual(["maxAsyncWaypoints"]);
	});

	it("rejects supportsAsyncOperations: false with a non-zero ceiling", () => {
		const result = createProviderInputSchema.safeParse(
			providerInput({ supportsAsyncOperations: false, maxAsyncWaypoints: 500 }),
		);

		expect(result.success).toBe(false);
		expect(result.error?.issues[0].path).toEqual(["maxAsyncWaypoints"]);
	});

	it("accepts supportsAsyncOperations: true with a positive ceiling", () => {
		const parsed = createProviderInputSchema.parse(
			providerInput({
				supportsAsyncOperations: true,
				maxAsyncWaypoints: 10000,
			}),
		);
		expect(parsed.maxAsyncWaypoints).toBe(10000);
	});

	it("accepts supportsAsyncOperations: false with a ceiling of 0", () => {
		const parsed = createProviderInputSchema.parse(
			providerInput({ supportsAsyncOperations: false, maxAsyncWaypoints: 0 }),
		);
		expect(parsed.maxAsyncWaypoints).toBe(0);
	});
});

describe("createProviderInputSchema — sla", () => {
	it("accepts two decimal places", () => {
		expect(
			createProviderInputSchema.parse(providerInput({ sla: 99.99 })).sla,
		).toBe(99.99);
	});

	it("rejects three decimal places", () => {
		expect(() =>
			createProviderInputSchema.parse(providerInput({ sla: 99.999 })),
		).toThrow();
	});

	it("rejects a value above 100", () => {
		expect(() =>
			createProviderInputSchema.parse(providerInput({ sla: 100.5 })),
		).toThrow();
	});

	it("rejects a negative value", () => {
		expect(() =>
			createProviderInputSchema.parse(providerInput({ sla: -1 })),
		).toThrow();
	});

	it("accepts exactly 100", () => {
		expect(
			createProviderInputSchema.parse(providerInput({ sla: 100 })).sla,
		).toBe(100);
	});
});

describe("createProviderInputSchema — price", () => {
	it("accepts six decimal places", () => {
		expect(
			createProviderInputSchema.parse(providerInput({ price: 1.234567 })).price,
		).toBe(1.234567);
	});

	it("rejects seven decimal places", () => {
		expect(() =>
			createProviderInputSchema.parse(providerInput({ price: 0.0000005 })),
		).toThrow();
	});

	it("rejects a negative price", () => {
		expect(() =>
			createProviderInputSchema.parse(providerInput({ price: -0.01 })),
		).toThrow();
	});

	it("accepts a free provider", () => {
		expect(
			createProviderInputSchema.parse(providerInput({ price: 0 })).price,
		).toBe(0);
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

describe("createProviderInputSchema — supportsTextualAddress", () => {
	it("rejects a missing value", () => {
		const { supportsTextualAddress, ...rest } = providerInput();
		expect(() => createProviderInputSchema.parse(rest)).toThrow();
	});

	it("rejects a non-boolean value", () => {
		expect(() =>
			createProviderInputSchema.parse(
				providerInput({ supportsTextualAddress: 1 }),
			),
		).toThrow();
	});
});

// The Admin UI builds its form schema by omitting accessMethods, and zod 4
// refuses .omit() on an object carrying refinements. The unrefined shape is
// exported for exactly that reason; if it ever gains a refinement, the UI
// breaks at import time.
describe("providerInputShapeSchema", () => {
	it("can be omitted from", () => {
		const formSchema = providerInputShapeSchema.omit({ accessMethods: true });
		const { accessMethods, ...rest } = providerInput();

		expect(formSchema.parse(rest).name).toBe("Acme Routing");
	});

	it("does NOT carry the async pair rule on its own", () => {
		const { accessMethods, ...rest } = providerInput({
			supportsAsyncOperations: true,
			maxAsyncWaypoints: 0,
		});

		expect(
			providerInputShapeSchema.omit({ accessMethods: true }).safeParse(rest)
				.success,
		).toBe(true);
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

	it("enforces the async pair rule too", () => {
		expect(() =>
			updateProviderInputSchema.parse(
				providerInput({ supportsAsyncOperations: true, maxAsyncWaypoints: 0 }),
			),
		).toThrow();
	});
});

describe("lookupItemSchema / referenceDataOutputSchema", () => {
	it("accepts a valid lookup row", () => {
		expect(
			lookupItemSchema.parse({ id: 1, key: "HTTP", label: "HTTP" }),
		).toEqual({ id: 1, key: "HTTP", label: "HTTP" });
	});

	it("rejects a lookup row without a key", () => {
		expect(() => lookupItemSchema.parse({ id: 1, label: "HTTP" })).toThrow();
	});

	it("accepts the four reference lists", () => {
		const parsed = referenceDataOutputSchema.parse({
			communicationMethods: [{ id: 1, key: "HTTP", label: "HTTP" }],
			adapters: [{ id: 2, key: "google-routes", label: "Google Maps Routes" }],
			priceTypes: [{ id: 1, key: "PER_REQUEST", label: "Por requisição" }],
			securityCertificates: [{ id: 5, key: "SOC2", label: "SOC 2" }],
		});

		expect(parsed.adapters[0].key).toBe("google-routes");
	});

	it("rejects a payload missing one of the four lists", () => {
		expect(() =>
			referenceDataOutputSchema.parse({
				communicationMethods: [],
				adapters: [],
				priceTypes: [],
			}),
		).toThrow();
	});
});

describe("providerOutputSchema", () => {
	it("accepts a provider with populated access methods and a null modifiedAt", () => {
		const parsed = providerOutputSchema.parse({
			id: "018f8c2a-0000-7000-8000-000000000000",
			name: "Acme Routing",
			adapterId: 2,
			accessMethods: [
				{
					id: "018f8c2a-0000-7000-8000-000000000001",
					communicationMethodId: 1,
					url: "https://routes.googleapis.com/x",
				},
			],
			supportsAsyncOperations: true,
			supportsTextualAddress: false,
			maxSyncWaypoints: 25,
			maxAsyncWaypoints: 10000,
			sla: 99.9,
			priceTypeId: 2,
			price: 0.005,
			securityCertificateIds: [1, 5],
			createdAt: "2026-06-15T12:00:00.000Z",
			modifiedAt: null,
		});
		expect(parsed.modifiedAt).toBeNull();
		expect(parsed.accessMethods).toHaveLength(1);
		expect(parsed.price).toBe(0.005);
	});

	// numeric columns come back as strings unless drizzle is told mode:
	// "number". This assertion is what catches that regression.
	it("rejects a stringified sla or price", () => {
		const base = {
			id: "018f8c2a-0000-7000-8000-000000000000",
			name: "Acme Routing",
			adapterId: 2,
			accessMethods: [],
			supportsAsyncOperations: false,
			supportsTextualAddress: false,
			maxSyncWaypoints: 25,
			maxAsyncWaypoints: 0,
			sla: 99.9,
			priceTypeId: 2,
			price: 0.005,
			securityCertificateIds: [],
			createdAt: "2026-06-15T12:00:00.000Z",
			modifiedAt: null,
		};

		expect(() =>
			providerOutputSchema.parse({ ...base, sla: "99.90" }),
		).toThrow();
		expect(() =>
			providerOutputSchema.parse({ ...base, price: "0.005000" }),
		).toThrow();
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
