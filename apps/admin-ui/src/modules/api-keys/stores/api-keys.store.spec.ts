import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiKeysService } from "@/modules/api-keys/services/api-keys.service";
import { useApiKeysStore } from "@/modules/api-keys/stores/api-keys.store";

const CUSTOMER_ID = "018f8c2a-0000-7000-8000-0000000000c0";

vi.mock("@/modules/api-keys/services/api-keys.service", () => ({
	ApiKeysService: {
		list: vi.fn(),
		create: vi.fn(),
		update: vi.fn(),
		remove: vi.fn(),
	},
}));

beforeEach(() => {
	setActivePinia(createPinia());
	vi.clearAllMocks();
});

// biome-ignore lint/security/noSecrets: false positive — this is a test suite name, not a secret
describe("useApiKeysStore", () => {
	it("loads keys and the customer name for the active customer", async () => {
		vi.mocked(ApiKeysService.list).mockResolvedValue({
			customer: { id: CUSTOMER_ID, name: "Acme Ltda" },
			items: [],
			nextCursor: null,
		});
		const store = useApiKeysStore();
		store.setCustomer(CUSTOMER_ID);

		await store.fetchFirstPage();

		expect(ApiKeysService.list).toHaveBeenCalledWith(CUSTOMER_ID, {
			cursor: undefined,
		});
		expect(store.customerName).toBe("Acme Ltda");
	});

	it("create() returns the one-time secret and refetches", async () => {
		vi.mocked(ApiKeysService.create).mockResolvedValue({
			id: "1",
			name: "CI",
			last4: "aZ2x",
			secret: "rb_secret",
			createdAt: "2026-06-18T12:00:00.000Z",
		});
		vi.mocked(ApiKeysService.list).mockResolvedValue({
			customer: { id: CUSTOMER_ID, name: "Acme Ltda" },
			items: [],
			nextCursor: null,
		});
		const store = useApiKeysStore();
		store.setCustomer(CUSTOMER_ID);

		const created = await store.create({ name: "CI" });

		expect(created?.secret).toBe("rb_secret");
		expect(ApiKeysService.list).toHaveBeenCalled();
	});

	it("does nothing when no customer is set", async () => {
		const store = useApiKeysStore();

		await store.fetchFirstPage();

		expect(ApiKeysService.list).not.toHaveBeenCalled();
	});
});
