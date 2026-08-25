import { describe, expect, it } from "vitest";
import { makeProviderInput } from "@/modules/providers/test-fixtures";
import {
	accessMethodsSchema,
	mapIssuesByIndex,
	providerFormSchema,
	toProviderInput,
} from "./form";

// Same payload as the API's, minus the rows the form manages separately.
function formValues(overrides: Record<string, unknown> = {}) {
	const { accessMethods, ...rest } = makeProviderInput();
	return { ...rest, ...overrides };
}

describe("providerFormSchema", () => {
	it("accepts a valid form and parses it", () => {
		const result = providerFormSchema.safeParse(formValues());

		expect(result.success).toBe(true);
		expect(result.data).toEqual(formValues());
	});

	it("rejects a blank name", () => {
		expect(
			providerFormSchema.safeParse(formValues({ name: "   " })).success,
		).toBe(false);
	});

	it("rejects maxSyncWaypoints of 0", () => {
		expect(
			providerFormSchema.safeParse(formValues({ maxSyncWaypoints: 0 })).success,
		).toBe(false);
	});

	it("rejects a negative maxSyncWaypoints", () => {
		expect(
			providerFormSchema.safeParse(formValues({ maxSyncWaypoints: -1 }))
				.success,
		).toBe(false);
	});

	it("rejects a fractional maxSyncWaypoints", () => {
		expect(
			providerFormSchema.safeParse(formValues({ maxSyncWaypoints: 1.5 }))
				.success,
		).toBe(false);
	});

	it("rejects a missing adapterId", () => {
		const { adapterId, ...rest } = formValues();

		expect(providerFormSchema.safeParse(rest).success).toBe(false);
	});

	it("rejects an sla above 100", () => {
		expect(providerFormSchema.safeParse(formValues({ sla: 101 })).success).toBe(
			false,
		);
	});

	it("keeps six decimal places on the price", () => {
		const result = providerFormSchema.safeParse(formValues({ price: 0.005 }));

		expect(result.success).toBe(true);
		expect(result.data?.price).toBe(0.005);
	});

	// The form re-applies the API's cross-field rule, so an incoherent pair
	// never reaches the network.
	it("rejects async support with a ceiling of 0", () => {
		expect(
			providerFormSchema.safeParse(
				formValues({ supportsAsyncOperations: true, maxAsyncWaypoints: 0 }),
			).success,
		).toBe(false);
	});

	it("rejects no async support with a non-zero ceiling", () => {
		expect(
			providerFormSchema.safeParse(
				formValues({ supportsAsyncOperations: false, maxAsyncWaypoints: 10 }),
			).success,
		).toBe(false);
	});

	it("accepts an empty certificate list", () => {
		const result = providerFormSchema.safeParse(
			formValues({ securityCertificateIds: [] }),
		);

		expect(result.success).toBe(true);
		expect(result.data?.securityCertificateIds).toEqual([]);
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
	const values = formValues();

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

	it("carries every configuration field through to the payload", () => {
		const input = toProviderInput(values, [
			{
				key: 0,
				id: null,
				communicationMethodId: 1,
				url: "https://a.example.com",
			},
		]);

		expect(input).toMatchObject({
			name: values.name,
			adapterId: values.adapterId,
			supportsAsyncOperations: values.supportsAsyncOperations,
			supportsTextualAddress: values.supportsTextualAddress,
			maxSyncWaypoints: values.maxSyncWaypoints,
			maxAsyncWaypoints: values.maxAsyncWaypoints,
			sla: values.sla,
			priceTypeId: values.priceTypeId,
			price: values.price,
			securityCertificateIds: values.securityCertificateIds,
		});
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
