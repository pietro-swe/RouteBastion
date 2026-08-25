import type { Provider } from "@route-bastion/contracts";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import PrimeVue from "primevue/config";
import Select from "primevue/select";
import ToastService from "primevue/toastservice";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProvidersService } from "@/modules/providers/services/providers.service";
import { useProvidersStore } from "@/modules/providers/stores/providers.store";
import {
	makeProvider as makeBaseProvider,
	makeReferenceData,
	PROTOCOL_BUFFERS,
} from "@/modules/providers/test-fixtures";
import ProviderFormDialog from "./ProviderFormDialog.vue";

vi.mock("@/modules/providers/services/providers.service", () => ({
	ProvidersService: {
		list: vi.fn(),
		create: vi.fn(),
		update: vi.fn(),
		remove: vi.fn(),
		listReferenceData: vi.fn(),
	},
}));

const DialogStub = {
	props: ["visible"],
	template: `<div><slot /></div>`,
};

const REFERENCE_DATA = makeReferenceData();

const PROVIDER_ID = "018f8c2a-0000-7000-8000-000000000000";

function makeProvider(overrides: Partial<Provider> = {}): Provider {
	return makeBaseProvider({
		id: PROVIDER_ID,
		supportsAsyncOperations: true,
		maxAsyncWaypoints: 10000,
		...overrides,
	});
}

// The dialog has four Selects, so positional lookups would silently grab the
// wrong one.
function byTestId(wrapper: ReturnType<typeof mountDialog>, testId: string) {
	return wrapper.findComponent<typeof Select>(`[data-testid="${testId}"]`);
}

function mountDialog(props: {
	visible: boolean;
	mode: "create" | "edit";
	provider: Provider | null;
}) {
	setActivePinia(createPinia());
	const store = useProvidersStore();
	store.referenceData = REFERENCE_DATA;

	vi.mocked(ProvidersService.list).mockResolvedValue({
		items: [],
		nextCursor: null,
	});
	vi.mocked(ProvidersService.create).mockResolvedValue(makeProvider());
	vi.mocked(ProvidersService.update).mockResolvedValue(makeProvider());

	const wrapper = mount(ProviderFormDialog, {
		props,
		global: {
			plugins: [PrimeVue, ToastService],
			stubs: { Dialog: DialogStub },
		},
	});

	return wrapper;
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe("ProviderFormDialog — rendering", () => {
	it("renders the form in create mode", () => {
		const wrapper = mountDialog({
			visible: true,
			mode: "create",
			provider: null,
		});
		expect(wrapper.find('[data-testid="provider-form"]').exists()).toBe(true);
	});

	it("cancel emits update:visible false", async () => {
		const wrapper = mountDialog({
			visible: true,
			mode: "create",
			provider: null,
		});
		await wrapper.find('[data-testid="cancel"]').trigger("click");
		expect(wrapper.emitted("update:visible")?.at(-1)).toEqual([false]);
	});

	it("prefills from the passed provider in edit mode", () => {
		const provider = makeProvider();
		const wrapper = mountDialog({ visible: true, mode: "edit", provider });

		const nameInput = wrapper.find<HTMLInputElement>("input#name");
		expect(nameInput.element.value).toBe("Acme Routing");

		const urlInput = wrapper.find<HTMLInputElement>("input#connectionUrl");
		expect(urlInput.element.value).toBe("https://a.example.com");
	});

	it("prefills every configuration field in edit mode", async () => {
		const provider = makeProvider();
		const wrapper = mountDialog({ visible: true, mode: "edit", provider });

		await wrapper.find("form").trigger("submit");
		await vi.waitFor(() => expect(ProvidersService.update).toHaveBeenCalled());

		const [, input] = vi.mocked(ProvidersService.update).mock.calls[0]!;
		expect(input).toMatchObject({
			name: provider.name,
			adapterId: provider.adapterId,
			communicationMethodId: provider.communicationMethodId,
			connectionUrl: provider.connectionUrl,
			supportsAsyncOperations: provider.supportsAsyncOperations,
			supportsTextualAddress: provider.supportsTextualAddress,
			maxSyncWaypoints: provider.maxSyncWaypoints,
			maxAsyncWaypoints: provider.maxAsyncWaypoints,
			sla: provider.sla,
			priceTypeId: provider.priceTypeId,
			price: provider.price,
			securityCertificateIds: provider.securityCertificateIds,
		});
	});

	// An empty MultiSelect must submit [], not fall out of the payload: the
	// API reads a missing field as a schema violation, not as "no change".
	it("submits an empty certificate list as [] rather than dropping the field", async () => {
		const provider = makeProvider({ securityCertificateIds: [] });
		const wrapper = mountDialog({ visible: true, mode: "edit", provider });

		await wrapper.find("form").trigger("submit");
		await vi.waitFor(() => expect(ProvidersService.update).toHaveBeenCalled());

		const [, input] = vi.mocked(ProvidersService.update).mock.calls[0]!;
		expect(input.securityCertificateIds).toEqual([]);
	});

	// The form re-applies the API's cross-field rule, so this never reaches
	// the network.
	it("does not submit an incoherent async pair", async () => {
		const provider = makeProvider({
			supportsAsyncOperations: true,
			maxAsyncWaypoints: 0,
		});
		const wrapper = mountDialog({ visible: true, mode: "edit", provider });

		await wrapper.find("form").trigger("submit");
		await wrapper.vm.$nextTick();

		expect(ProvidersService.update).not.toHaveBeenCalled();
	});
});

describe("ProviderFormDialog — select options (PROV-25)", () => {
	it("renders the mocked lookup response as the select options, not a hardcoded array", () => {
		const wrapper = mountDialog({
			visible: true,
			mode: "create",
			provider: null,
		});

		expect(byTestId(wrapper, "field-method").props("options")).toEqual(
			REFERENCE_DATA.communicationMethods,
		);
	});

	it("feeds the adapter and price-type selects from the reference data", () => {
		const wrapper = mountDialog({
			visible: true,
			mode: "create",
			provider: null,
		});

		expect(byTestId(wrapper, "field-adapter").props("options")).toEqual(
			REFERENCE_DATA.adapters,
		);
		expect(byTestId(wrapper, "field-price-type").props("options")).toEqual(
			REFERENCE_DATA.priceTypes,
		);
		expect(byTestId(wrapper, "field-certificates").props("options")).toEqual(
			REFERENCE_DATA.securityCertificates,
		);
	});
});

describe("ProviderFormDialog — submit validation (PROV-20)", () => {
	it("an invalid submit shows field-level errors and does not close the dialog", async () => {
		const wrapper = mountDialog({
			visible: true,
			mode: "create",
			provider: null,
		});

		await wrapper.find("form").trigger("submit");
		// Successor to the repeater's row-error-0: without a named target
		// here, "an invalid submit reports something" would stop being covered
		// with no test turning red.
		await vi.waitFor(() =>
			expect(
				wrapper.find('[data-testid="error-connection-url"]').exists(),
			).toBe(true),
		);

		expect(wrapper.emitted("update:visible")).toBeUndefined();
	});

	// host:port rather than an https url: the Protocol Buffers form has to
	// survive the round trip through the form's own validation, not only the
	// API's.
	it("a valid submit sends the edited connection url", async () => {
		const provider = makeProvider({
			communicationMethodId: PROTOCOL_BUFFERS,
			connectionUrl: "https://old.example.com",
		});
		const wrapper = mountDialog({ visible: true, mode: "edit", provider });

		await wrapper
			.find('[data-testid="field-url"]')
			.setValue("routes.googleapis.com:443");

		await wrapper.find("form").trigger("submit");
		await vi.waitFor(() => expect(ProvidersService.update).toHaveBeenCalled());

		const [id, input] = vi.mocked(ProvidersService.update).mock.calls[0]!;
		expect(id).toBe(PROVIDER_ID);
		expect(input.communicationMethodId).toBe(PROTOCOL_BUFFERS);
		expect(input.connectionUrl).toBe("routes.googleapis.com:443");
	});
});
