import type { Provider } from "@route-bastion/contracts";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import PrimeVue from "primevue/config";
import Select from "primevue/select";
import ToastService from "primevue/toastservice";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProvidersService } from "@/modules/providers/services/providers.service";
import { useProvidersStore } from "@/modules/providers/stores/providers.store";
import ProviderFormDialog from "./ProviderFormDialog.vue";

vi.mock("@/modules/providers/services/providers.service", () => ({
	ProvidersService: {
		list: vi.fn(),
		create: vi.fn(),
		update: vi.fn(),
		remove: vi.fn(),
		listCommunicationMethods: vi.fn(),
	},
}));

const DialogStub = {
	props: ["visible"],
	template: `<div><slot /></div>`,
};

const MOCKED_METHODS = [
	{ id: 1, label: "HTTP" },
	{ id: 2, label: "Protocol Buffers" },
];

const PROVIDER_ID = "018f8c2a-0000-7000-8000-000000000000";
const ACCESS_METHOD_ID = "018f8c2a-0000-7000-8000-000000000001";
const KEEP_ID = "018f8c2a-0000-7000-8000-000000000002";
const DROP_ID = "018f8c2a-0000-7000-8000-000000000003";

function makeProvider(overrides: Partial<Provider> = {}): Provider {
	return {
		id: PROVIDER_ID,
		name: "Acme Routing",
		accessMethods: [
			{
				id: ACCESS_METHOD_ID,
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

function mountDialog(props: {
	visible: boolean;
	mode: "create" | "edit";
	provider: Provider | null;
}) {
	setActivePinia(createPinia());
	const store = useProvidersStore();
	store.communicationMethods = MOCKED_METHODS;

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

		const rows = wrapper.findAll('[data-testid^="access-method-row-"]');
		expect(rows).toHaveLength(1);

		const select = wrapper.findComponent(Select);
		expect(select.props("modelValue")).toBe(1);
	});
});

describe("ProviderFormDialog — select options (PROV-25)", () => {
	it("renders the mocked lookup response as the select options, not a hardcoded array", () => {
		const wrapper = mountDialog({
			visible: true,
			mode: "create",
			provider: null,
		});

		const select = wrapper.findComponent(Select);
		expect(select.props("options")).toEqual(MOCKED_METHODS);
	});
});

describe("ProviderFormDialog — repeater", () => {
	it("adding a row renders another repeater entry", async () => {
		const wrapper = mountDialog({
			visible: true,
			mode: "create",
			provider: null,
		});

		expect(wrapper.findAll('[data-testid^="access-method-row-"]')).toHaveLength(
			1,
		);

		await wrapper.find('[data-testid="add-access-method"]').trigger("click");

		expect(wrapper.findAll('[data-testid^="access-method-row-"]')).toHaveLength(
			2,
		);
	});

	it("removing a row excludes it from the submitted payload (R-01 discriminator)", async () => {
		const provider = makeProvider({
			accessMethods: [
				{
					id: KEEP_ID,
					communicationMethodId: 1,
					url: "https://keep.example.com",
				},
				{ id: DROP_ID, communicationMethodId: 2, url: "host:50051" },
			],
		});
		const wrapper = mountDialog({ visible: true, mode: "edit", provider });

		await wrapper
			.find('[data-testid="remove-access-method-1"]')
			.trigger("click");

		await wrapper.find("form").trigger("submit");
		await vi.waitFor(() => expect(ProvidersService.update).toHaveBeenCalled());

		const [, input] = vi.mocked(ProvidersService.update).mock.calls[0]!;
		expect(input.accessMethods).toEqual([
			{
				id: KEEP_ID,
				communicationMethodId: 1,
				url: "https://keep.example.com",
			},
		]);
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
		await vi.waitFor(() =>
			expect(wrapper.find('[data-testid="row-error-0"]').exists()).toBe(true),
		);

		expect(wrapper.emitted("update:visible")).toBeUndefined();
	});

	it("a valid submit emits the payload with id preserved on existing rows and absent on new ones", async () => {
		const provider = makeProvider();
		const wrapper = mountDialog({ visible: true, mode: "edit", provider });

		await wrapper.find('[data-testid="add-access-method"]').trigger("click");
		await wrapper
			.find('[data-testid="field-url-1"]')
			.setValue("https://new.example.com");

		const newSelect = wrapper.findAllComponents(Select)[1]!;
		newSelect.vm.$emit("update:modelValue", 2);
		await wrapper.vm.$nextTick();

		await wrapper.find("form").trigger("submit");
		await vi.waitFor(() => expect(ProvidersService.update).toHaveBeenCalled());

		const [id, input] = vi.mocked(ProvidersService.update).mock.calls[0]!;
		expect(id).toBe(PROVIDER_ID);
		expect(input.accessMethods).toEqual([
			{
				id: ACCESS_METHOD_ID,
				communicationMethodId: 1,
				url: "https://a.example.com",
			},
			{ communicationMethodId: 2, url: "https://new.example.com" },
		]);
	});
});
