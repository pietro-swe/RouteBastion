import { mount } from "@vue/test-utils";
import PrimeVue from "primevue/config";
import ToastService from "primevue/toastservice";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ApiKeysView from "./ApiKeysView.vue";

const CUSTOMER_ID = "018f8c2a-0000-7000-8000-0000000000c0";

const storeState = {
	customerName: "Acme Ltda",
	items: [
		{
			id: "1",
			name: "Produção",
			last4: "aZ2x",
			status: "active",
			lastUsedAt: null,
			revokedAt: null,
			createdAt: "2026-06-18T12:00:00.000Z",
		},
		{
			id: "2",
			name: "Antiga",
			last4: "9kPq",
			status: "revoked",
			lastUsedAt: null,
			revokedAt: "2026-06-18T13:00:00.000Z",
			createdAt: "2026-06-17T12:00:00.000Z",
		},
	],
	loading: false,
	hasPrev: false,
	hasNext: false,
	setCustomer: vi.fn(),
	fetchFirstPage: vi.fn(),
	fetchNext: vi.fn(),
	fetchPrev: vi.fn(),
};

vi.mock("@/modules/api-keys/stores/api-keys.store", () => ({
	useApiKeysStore: () => storeState,
}));

vi.mock("vue-router", () => ({
	useRoute: () => ({ params: { customerId: CUSTOMER_ID } }),
}));

function mountView() {
	return mount(ApiKeysView, {
		global: {
			plugins: [PrimeVue, ToastService],
			stubs: {
				ApiKeyFormDialog: true,
				RevealApiKeyDialog: true,
				RevokeApiKeyDialog: true,
			},
		},
	});
}

beforeEach(() => {
	vi.clearAllMocks();
});

// biome-ignore lint/security/noSecrets: false positive — this is a test suite name, not a secret
describe("ApiKeysView", () => {
	it("sets the active customer and loads the first page on mount", () => {
		mountView();
		expect(storeState.setCustomer).toHaveBeenCalledWith(CUSTOMER_ID);
		expect(storeState.fetchFirstPage).toHaveBeenCalled();
	});

	it("renders the customer name and both active and revoked rows", () => {
		const wrapper = mountView();
		expect(wrapper.find('[data-testid="customer-name"]').text()).toBe(
			"Acme Ltda",
		);
		expect(wrapper.text()).toContain("Produção");
		expect(wrapper.text()).toContain("Revogada");
		expect(wrapper.text()).toContain("rb_…aZ2x");
	});
});
