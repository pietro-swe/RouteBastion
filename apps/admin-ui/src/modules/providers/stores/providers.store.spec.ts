import type { Provider } from "@route-bastion/contracts";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProvidersService } from "@/modules/providers/services/providers.service";
import { useProvidersStore } from "./providers.store";

vi.mock("@/modules/providers/services/providers.service", () => ({
	ProvidersService: {
		list: vi.fn(),
		create: vi.fn(),
		update: vi.fn(),
		remove: vi.fn(),
		listCommunicationMethods: vi.fn(),
	},
}));

function makeProvider(overrides: Partial<Provider> = {}): Provider {
	return {
		id: "1",
		name: "Acme Routing",
		accessMethods: [
			{ id: "am1", communicationMethodId: 1, url: "https://a.example.com" },
		],
		supportsAsyncOperations: false,
		maxWaypointsPerRequest: 25,
		createdAt: "2026-06-15T12:00:00.000Z",
		modifiedAt: null,
		...overrides,
	};
}

beforeEach(() => {
	setActivePinia(createPinia());
	vi.clearAllMocks();
});

describe("useProvidersStore — pagination", () => {
	it("fetchFirstPage loads items and nextCursor", async () => {
		vi.mocked(ProvidersService.list).mockResolvedValue({
			items: [makeProvider()],
			nextCursor: "c1",
		});

		const store = useProvidersStore();
		await store.fetchFirstPage();

		expect(store.items).toHaveLength(1);
		expect(store.hasNext).toBe(true);
		expect(store.hasPrev).toBe(false);
		expect(ProvidersService.list).toHaveBeenCalledWith({
			cursor: undefined,
			search: "",
		});
	});

	it("fetchNext pushes the cursor; fetchPrev pops it", async () => {
		vi.mocked(ProvidersService.list)
			.mockResolvedValueOnce({ items: [makeProvider()], nextCursor: "c1" })
			.mockResolvedValueOnce({
				items: [makeProvider({ id: "2" })],
				nextCursor: "c2",
			})
			.mockResolvedValueOnce({ items: [makeProvider()], nextCursor: "c1" });

		const store = useProvidersStore();
		await store.fetchFirstPage();
		await store.fetchNext();

		expect(ProvidersService.list).toHaveBeenLastCalledWith({
			cursor: "c1",
			search: "",
		});
		expect(store.hasPrev).toBe(true);

		await store.fetchPrev();
		expect(ProvidersService.list).toHaveBeenLastCalledWith({
			cursor: undefined,
			search: "",
		});
		expect(store.hasPrev).toBe(false);
	});

	it("setSearch trims the term and refetches from the first page", async () => {
		vi.mocked(ProvidersService.list).mockResolvedValue({
			items: [],
			nextCursor: null,
		});

		const store = useProvidersStore();
		await store.setSearch("  acme  ");

		expect(store.search).toBe("acme");
		expect(ProvidersService.list).toHaveBeenLastCalledWith({
			cursor: undefined,
			search: "acme",
		});
	});
});

describe("useProvidersStore — error handling", () => {
	it("sets an error message when loading fails, clearing items and nextCursor", async () => {
		vi.mocked(ProvidersService.list)
			.mockResolvedValueOnce({ items: [makeProvider()], nextCursor: "c1" })
			.mockRejectedValueOnce(new Error("boom"));

		const store = useProvidersStore();
		await store.fetchFirstPage();
		await store.fetchFirstPage();

		expect(store.error).toBe("Falha ao carregar providers");
		expect(store.items).toEqual([]);
		expect(store.hasNext).toBe(false);
	});
});

describe("useProvidersStore — writes", () => {
	it("create() calls the service and refetches from the first page", async () => {
		vi.mocked(ProvidersService.list).mockResolvedValue({
			items: [makeProvider()],
			nextCursor: null,
		});
		vi.mocked(ProvidersService.create).mockResolvedValue(makeProvider());

		const store = useProvidersStore();
		await store.create({
			name: "New",
			accessMethods: [
				{ communicationMethodId: 1, url: "https://a.example.com" },
			],
			supportsAsyncOperations: false,
			maxWaypointsPerRequest: 25,
		});

		expect(ProvidersService.create).toHaveBeenCalled();
		expect(ProvidersService.list).toHaveBeenCalledTimes(1);
	});

	it("update() calls the service with (id, input) and refetches", async () => {
		vi.mocked(ProvidersService.list).mockResolvedValue({
			items: [makeProvider()],
			nextCursor: null,
		});
		vi.mocked(ProvidersService.update).mockResolvedValue(makeProvider());

		const store = useProvidersStore();
		const input = {
			name: "Renamed",
			accessMethods: [
				{ communicationMethodId: 1, url: "https://a.example.com" },
			],
			supportsAsyncOperations: false,
			maxWaypointsPerRequest: 25,
		};
		await store.update("1", input);

		expect(ProvidersService.update).toHaveBeenCalledWith("1", input);
		expect(ProvidersService.list).toHaveBeenCalledTimes(1);
	});

	it("remove() calls the service and refetches", async () => {
		vi.mocked(ProvidersService.list).mockResolvedValue({
			items: [],
			nextCursor: null,
		});
		vi.mocked(ProvidersService.remove).mockResolvedValue();

		const store = useProvidersStore();
		await store.remove("1");

		expect(ProvidersService.remove).toHaveBeenCalledWith("1");
		expect(ProvidersService.list).toHaveBeenCalledTimes(1);
	});
});

describe("useProvidersStore — communication methods", () => {
	// biome-ignore lint/security/noSecrets: false positive — this is a test name, not a secret
	it("loadCommunicationMethods() calls the service only once across repeated invocations", async () => {
		vi.mocked(ProvidersService.listCommunicationMethods).mockResolvedValue({
			items: [
				{ id: 1, label: "HTTP" },
				{ id: 2, label: "Protocol Buffers" },
			],
		});

		const store = useProvidersStore();
		await Promise.all([
			store.loadCommunicationMethods(),
			store.loadCommunicationMethods(),
		]);
		await store.loadCommunicationMethods();

		expect(ProvidersService.listCommunicationMethods).toHaveBeenCalledTimes(1);
		expect(store.communicationMethods).toHaveLength(2);
	});

	it("methodLabel returns the label for a known id", async () => {
		vi.mocked(ProvidersService.listCommunicationMethods).mockResolvedValue({
			items: [{ id: 1, label: "HTTP" }],
		});

		const store = useProvidersStore();
		await store.loadCommunicationMethods();

		expect(store.methodLabel(1)).toBe("HTTP");
	});

	it("methodLabel returns a safe fallback for an unknown id", async () => {
		vi.mocked(ProvidersService.listCommunicationMethods).mockResolvedValue({
			items: [{ id: 1, label: "HTTP" }],
		});

		const store = useProvidersStore();
		await store.loadCommunicationMethods();

		expect(store.methodLabel(999)).toBe("#999");
	});
});
