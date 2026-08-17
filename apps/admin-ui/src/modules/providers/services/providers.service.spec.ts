import { afterEach, describe, expect, it, vi } from "vitest";
import { ProvidersService } from "./providers.service";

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

describe("ProvidersService.list", () => {
	it("builds the URL with cursor and search", async () => {
		const fetchSpy = mockFetch({ items: [], nextCursor: null });

		await ProvidersService.list({ cursor: "abc", search: "acme" });

		const request = fetchSpy.mock.calls[0]![0] as Request;
		expect(request.method).toBe("GET");
		expect(request.url).toBe(
			// biome-ignore lint/security/noSecrets: false positive — this is a test URL, not a secret
			"http://localhost:3000/api/providers?cursor=abc&search=acme",
		);
	});

	it("omits undefined params and returns the parsed body", async () => {
		const fetchSpy = mockFetch({ items: [], nextCursor: null });

		const result = await ProvidersService.list({});

		const request = fetchSpy.mock.calls[0]![0] as Request;
		expect(request.url).toBe("http://localhost:3000/api/providers");
		expect(result).toEqual({ items: [], nextCursor: null });
	});
});

describe("ProvidersService.create / update / remove", () => {
	it("create() POSTs the json body", async () => {
		const fetchSpy = mockFetch({ id: "1" }, 201);
		const input = {
			name: "Acme Routing",
			accessMethods: [
				{ communicationMethodId: 1, url: "https://a.example.com" },
			],
			supportsAsyncOperations: false,
			maxWaypointsPerRequest: 25,
		};

		await ProvidersService.create(input);

		const request = fetchSpy.mock.calls[0]![0] as Request;
		expect(request.method).toBe("POST");
		expect(request.url).toBe("http://localhost:3000/api/providers");
		expect(
			(request as unknown as Record<string, unknown>)._capturedBody,
		).toEqual(input);
	});

	it("update() PUTs to /providers/:id", async () => {
		const fetchSpy = mockFetch({ id: "1" });

		await ProvidersService.update("1", {
			name: "Acme Routing",
			accessMethods: [
				{ communicationMethodId: 1, url: "https://a.example.com" },
			],
			supportsAsyncOperations: false,
			maxWaypointsPerRequest: 25,
		});

		const request = fetchSpy.mock.calls[0]![0] as Request;
		expect(request.method).toBe("PUT");
		expect(request.url).toBe("http://localhost:3000/api/providers/1");
	});

	it("remove() DELETEs /providers/:id", async () => {
		vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(null, { status: 204 }),
		);

		await ProvidersService.remove("1");

		const request = vi.mocked(globalThis.fetch).mock.calls[0]![0] as Request;
		expect(request.method).toBe("DELETE");
		expect(request.url).toBe("http://localhost:3000/api/providers/1");
	});
});

describe("ProvidersService.listCommunicationMethods & error propagation", () => {
	// biome-ignore lint/security/noSecrets: false positive — this is a test name, not a secret
	it("listCommunicationMethods() GETs /providers/communication-methods", async () => {
		const fetchSpy = mockFetch({
			items: [
				{ id: 1, label: "HTTP" },
				{ id: 2, label: "Protocol Buffers" },
			],
		});

		const result = await ProvidersService.listCommunicationMethods();

		const request = fetchSpy.mock.calls[0]![0] as Request;
		expect(request.method).toBe("GET");
		expect(request.url).toBe(
			"http://localhost:3000/api/providers/communication-methods",
		);
		expect(result.items).toHaveLength(2);
	});

	it("lets an HTTP error propagate to the caller", async () => {
		vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(JSON.stringify({ error: "boom" }), { status: 409 }),
		);

		await expect(
			ProvidersService.create({
				name: "Acme Routing",
				accessMethods: [
					{ communicationMethodId: 1, url: "https://a.example.com" },
				],
				supportsAsyncOperations: false,
				maxWaypointsPerRequest: 25,
			}),
		).rejects.toThrow();
	});
});
