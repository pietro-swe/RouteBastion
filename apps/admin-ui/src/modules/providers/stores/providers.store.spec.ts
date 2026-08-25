import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProvidersService } from "@/modules/providers/services/providers.service";
import {
	makeProvider,
	makeProviderInput,
	makeReferenceData,
} from "@/modules/providers/test-fixtures";
import { useProvidersStore } from "./providers.store";

vi.mock("@/modules/providers/services/providers.service", () => ({
	ProvidersService: {
		list: vi.fn(),
		create: vi.fn(),
		update: vi.fn(),
		remove: vi.fn(),
		listReferenceData: vi.fn(),
	},
}));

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
		await store.create(makeProviderInput({ name: "New" }));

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
		const input = makeProviderInput({ name: "Renamed" });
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

describe("useProvidersStore — reference data", () => {
	it("loadReferenceData() calls the service only once across repeated invocations", async () => {
		vi.mocked(ProvidersService.listReferenceData).mockResolvedValue(
			makeReferenceData(),
		);

		const store = useProvidersStore();
		await Promise.all([store.loadReferenceData(), store.loadReferenceData()]);
		await store.loadReferenceData();

		expect(ProvidersService.listReferenceData).toHaveBeenCalledTimes(1);
		expect(store.communicationMethods).toHaveLength(2);
		expect(store.adapters).toHaveLength(2);
		expect(store.priceTypes).toHaveLength(2);
		expect(store.securityCertificates).toHaveLength(2);
	});

	it("resolves a label for each lookup", async () => {
		vi.mocked(ProvidersService.listReferenceData).mockResolvedValue(
			makeReferenceData(),
		);

		const store = useProvidersStore();
		await store.loadReferenceData();

		expect(store.methodLabel(1)).toBe("HTTP");
		expect(store.adapterLabel(2)).toBe("Google Maps Routes");
		expect(store.priceTypeLabel(2)).toBe("Por waypoint");
		expect(store.certificateLabel(5)).toBe("SOC 2");
	});

	// A provider referencing a lookup row the list no longer carries has to
	// stay visible; rendering blank would hide the row entirely.
	it("falls back to #id for an unknown id in every lookup", async () => {
		vi.mocked(ProvidersService.listReferenceData).mockResolvedValue(
			makeReferenceData(),
		);

		const store = useProvidersStore();
		await store.loadReferenceData();

		expect(store.methodLabel(999)).toBe("#999");
		expect(store.adapterLabel(999)).toBe("#999");
		expect(store.priceTypeLabel(999)).toBe("#999");
		expect(store.certificateLabel(999)).toBe("#999");
	});

	it("resolves labels against empty lists before the fetch resolves", () => {
		const store = useProvidersStore();

		expect(store.adapterLabel(2)).toBe("#2");
	});
});
