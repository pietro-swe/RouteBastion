import type { Provider } from "@route-bastion/contracts";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import PrimeVue from "primevue/config";
import ToastService from "primevue/toastservice";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProvidersService } from "@/modules/providers/services/providers.service";
import DeleteProviderDialog from "./DeleteProviderDialog.vue";

vi.mock("@/modules/providers/services/providers.service", () => ({
	ProvidersService: {
		remove: vi.fn(),
		list: vi.fn(),
		create: vi.fn(),
		update: vi.fn(),
		listCommunicationMethods: vi.fn(),
	},
}));

const toastAdd = vi.fn();
vi.mock("primevue/usetoast", () => ({
	useToast: () => ({ add: toastAdd }),
}));

const DialogStub = { props: ["visible"], template: `<div><slot /></div>` };

const provider: Provider = {
	id: "018f8c2a-0000-7000-8000-000000000000",
	name: "Acme Routing",
	accessMethods: [],
	supportsAsyncOperations: false,
	maxWaypointsPerRequest: 25,
	createdAt: "2026-06-15T12:00:00.000Z",
	modifiedAt: null,
};

function mountDialog() {
	return mount(DeleteProviderDialog, {
		props: { visible: true, provider },
		global: {
			plugins: [PrimeVue, ToastService],
			stubs: { Dialog: DialogStub },
		},
	});
}

beforeEach(() => {
	setActivePinia(createPinia());
	vi.clearAllMocks();
	vi.mocked(ProvidersService.list).mockResolvedValue({
		items: [],
		nextCursor: null,
	});
});

describe("DeleteProviderDialog", () => {
	it("shows the provider name in the confirmation message", () => {
		const wrapper = mountDialog();
		expect(wrapper.find('[data-testid="delete-message"]').text()).toContain(
			"Acme Routing",
		);
	});

	it("confirm calls store.remove exactly once and closes", async () => {
		vi.mocked(ProvidersService.remove).mockResolvedValue();
		const wrapper = mountDialog();

		await wrapper.find('[data-testid="delete-confirm"]').trigger("click");
		await flushPromises();

		expect(ProvidersService.remove).toHaveBeenCalledTimes(1);
		expect(ProvidersService.remove).toHaveBeenCalledWith(provider.id);
		expect(wrapper.emitted("update:visible")?.at(-1)).toEqual([false]);
	});

	it("cancel emits update:visible false without calling the store", async () => {
		const wrapper = mountDialog();
		await wrapper.find('[data-testid="delete-cancel"]').trigger("click");
		expect(ProvidersService.remove).not.toHaveBeenCalled();
		expect(wrapper.emitted("update:visible")?.at(-1)).toEqual([false]);
	});

	it("a rejected removal keeps the dialog open and surfaces the error", async () => {
		vi.mocked(ProvidersService.remove).mockRejectedValue(new Error("boom"));
		const wrapper = mountDialog();

		await wrapper.find('[data-testid="delete-confirm"]').trigger("click");
		await flushPromises();

		expect(wrapper.emitted("update:visible")).toBeUndefined();
		expect(toastAdd).toHaveBeenCalledWith(
			expect.objectContaining({ severity: "error" }),
		);
	});
});
