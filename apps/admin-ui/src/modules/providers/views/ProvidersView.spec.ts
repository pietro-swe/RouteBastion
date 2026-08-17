import type { Provider } from "@route-bastion/contracts";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import PrimeVue from "primevue/config";
import ToastService from "primevue/toastservice";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DeleteProviderDialog from "@/modules/providers/components/DeleteProviderDialog.vue";
import ProviderFormDialog from "@/modules/providers/components/ProviderFormDialog.vue";
import { ProvidersService } from "@/modules/providers/services/providers.service";
import { useProvidersStore } from "@/modules/providers/stores/providers.store";
import ProvidersView from "./ProvidersView.vue";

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
		id: "018f8c2a-0000-7000-8000-000000000000",
		name: "Acme Routing",
		accessMethods: [
			{
				id: "018f8c2a-0000-7000-8000-000000000001",
				communicationMethodId: 1,
				url: "https://a.example.com",
			},
		],
		supportsAsyncOperations: true,
		maxWaypointsPerRequest: 25,
		createdAt: "2026-06-15T12:00:00.000Z",
		modifiedAt: null,
		...overrides,
	};
}

function mountView() {
	return mount(ProvidersView, {
		global: {
			plugins: [PrimeVue, ToastService],
			stubs: { ProviderFormDialog: true, DeleteProviderDialog: true },
		},
	});
}

beforeEach(() => {
	setActivePinia(createPinia());
	vi.clearAllMocks();
	vi.mocked(ProvidersService.list).mockResolvedValue({
		items: [
			makeProvider(),
			makeProvider({
				id: "018f8c2a-0000-7000-8000-000000000002",
				name: "Beta Routing",
			}),
		],
		nextCursor: "c1",
	});
	vi.mocked(ProvidersService.listCommunicationMethods).mockResolvedValue({
		items: [
			{ id: 1, label: "HTTP" },
			{ id: 2, label: "Protocol Buffers" },
		],
	});
});

afterEach(() => {
	vi.useRealTimers();
});

describe("ProvidersView — rendering", () => {
	it("renders one row per provider after load", async () => {
		const wrapper = mountView();
		await flushPromises();
		expect(wrapper.findAll('[data-testid="provider-row"]')).toHaveLength(2);
	});

	it("renders access method labels (not raw ids) resolved via the store", async () => {
		const wrapper = mountView();
		await flushPromises();
		expect(wrapper.html()).toContain("HTTP");
		expect(wrapper.html()).not.toContain(">1<");
	});

	it("shows the empty state when there are no providers", async () => {
		vi.mocked(ProvidersService.list).mockResolvedValue({
			items: [],
			nextCursor: null,
		});
		const wrapper = mountView();
		await flushPromises();
		expect(wrapper.find('[data-testid="empty"]').exists()).toBe(true);
	});
});

describe("ProvidersView — search & pagination", () => {
	it("debounced search triggers a search-scoped refetch", async () => {
		vi.useFakeTimers();
		const wrapper = mountView();
		await vi.runAllTimersAsync();
		vi.mocked(ProvidersService.list).mockClear();

		const input = wrapper.find('[data-testid="search"]');
		await input.setValue("acme");
		await input.trigger("input");
		await vi.advanceTimersByTimeAsync(300);

		expect(ProvidersService.list).toHaveBeenLastCalledWith({
			cursor: undefined,
			search: "acme",
		});
	});

	it("Próxima loads the next page with the current nextCursor", async () => {
		const wrapper = mountView();
		await flushPromises();
		vi.mocked(ProvidersService.list).mockClear();
		vi.mocked(ProvidersService.list).mockResolvedValue({
			items: [makeProvider({ id: "018f8c2a-0000-7000-8000-000000000003" })],
			nextCursor: null,
		});

		await wrapper.find('[data-testid="next"]').trigger("click");
		await flushPromises();

		expect(ProvidersService.list).toHaveBeenCalledWith({
			cursor: "c1",
			search: "",
		});
	});

	it("prev/next respect hasPrev/hasNext disabled state", async () => {
		const wrapper = mountView();
		await flushPromises();

		expect(
			wrapper.find('[data-testid="prev"]').attributes("disabled"),
		).toBeDefined();
		expect(
			wrapper.find('[data-testid="next"]').attributes("disabled"),
		).toBeUndefined();
	});
});

describe("ProvidersView — opening dialogs", () => {
	it("the create action opens ProviderFormDialog in create mode", async () => {
		const wrapper = mountView();
		await flushPromises();

		await wrapper.find('[data-testid="new-provider"]').trigger("click");

		const dialog = wrapper.findComponent(ProviderFormDialog);
		expect(dialog.props("visible")).toBe(true);
		expect(dialog.props("mode")).toBe("create");
		expect(dialog.props("provider")).toBeNull();
	});

	it("a row's edit action opens the dialog prefilled", async () => {
		const wrapper = mountView();
		await flushPromises();

		await wrapper.findAll('[data-testid="edit"]')[0]!.trigger("click");

		const dialog = wrapper.findComponent(ProviderFormDialog);
		expect(dialog.props("visible")).toBe(true);
		expect(dialog.props("mode")).toBe("edit");
		expect(dialog.props("provider")).toMatchObject({ name: "Acme Routing" });
	});

	it("a row's delete action opens DeleteProviderDialog", async () => {
		const wrapper = mountView();
		await flushPromises();

		await wrapper.findAll('[data-testid="delete"]')[0]!.trigger("click");

		const dialog = wrapper.findComponent(DeleteProviderDialog);
		expect(dialog.props("visible")).toBe(true);
		expect(dialog.props("provider")).toMatchObject({ name: "Acme Routing" });
	});
});

describe("ProvidersView — write completion", () => {
	it("a successful write closes the dialog and the list reflects the refetch (PROV-20)", async () => {
		const wrapper = mountView();
		await flushPromises();
		const store = useProvidersStore();

		await wrapper.find('[data-testid="new-provider"]').trigger("click");
		expect(wrapper.findComponent(ProviderFormDialog).props("visible")).toBe(
			true,
		);

		const refreshed = [
			makeProvider({
				id: "018f8c2a-0000-7000-8000-000000000099",
				name: "Freshly Created",
			}),
		];
		store.items = refreshed;

		await wrapper
			.findComponent(ProviderFormDialog)
			.vm.$emit("update:visible", false);
		await wrapper.vm.$nextTick();

		expect(wrapper.findComponent(ProviderFormDialog).props("visible")).toBe(
			false,
		);
		expect(wrapper.html()).toContain("Freshly Created");
	});
});
