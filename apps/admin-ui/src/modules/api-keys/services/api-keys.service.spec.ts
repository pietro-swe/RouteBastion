import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiKeysService } from "./api-keys.service";

const CUSTOMER_ID = "018f8c2a-0000-7000-8000-0000000000c0";

function mockFetch(body: unknown, status = 200) {
	return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
		const req = input as Request;
		if (req.body) {
			(req as unknown as Record<string, unknown>)._capturedBody =
				await req.json();
		}
		return new Response(JSON.stringify(body), {
			status,
			headers: { "content-type": "application/json" },
		});
	});
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("ApiKeysService", () => {
	it("list() builds the nested URL with cursor", async () => {
		const fetchSpy = mockFetch({
			customer: { id: CUSTOMER_ID, name: "Acme" },
			items: [],
			nextCursor: null,
		});

		await ApiKeysService.list(CUSTOMER_ID, { cursor: "abc" });

		const request = fetchSpy.mock.calls[0]![0] as Request;
		expect(request.method).toBe("GET");
		expect(request.url).toBe(
			`http://localhost:3000/api/customers/${CUSTOMER_ID}/api-keys?cursor=abc`,
		);
	});

	it("create() POSTs the json body to the nested URL", async () => {
		const fetchSpy = mockFetch({ id: "1", secret: "rb_x" }, 201);

		await ApiKeysService.create(CUSTOMER_ID, { name: "CI" });

		const request = fetchSpy.mock.calls[0]![0] as Request;
		expect(request.method).toBe("POST");
		expect(request.url).toBe(
			`http://localhost:3000/api/customers/${CUSTOMER_ID}/api-keys`,
		);
		expect(
			(request as unknown as Record<string, unknown>)._capturedBody,
		).toEqual({ name: "CI" });
	});

	it("update() PUTs to the nested key URL", async () => {
		const fetchSpy = mockFetch({ id: "1" });

		await ApiKeysService.update(CUSTOMER_ID, "1", { name: "New" });

		const request = fetchSpy.mock.calls[0]![0] as Request;
		expect(request.method).toBe("PUT");
		expect(request.url).toBe(
			`http://localhost:3000/api/customers/${CUSTOMER_ID}/api-keys/1`,
		);
	});

	it("remove() DELETEs the nested key URL", async () => {
		vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(null, { status: 204 }),
		);

		await ApiKeysService.remove(CUSTOMER_ID, "1");

		const request = vi.mocked(globalThis.fetch).mock.calls[0]![0] as Request;
		expect(request.method).toBe("DELETE");
		expect(request.url).toBe(
			`http://localhost:3000/api/customers/${CUSTOMER_ID}/api-keys/1`,
		);
	});
});
