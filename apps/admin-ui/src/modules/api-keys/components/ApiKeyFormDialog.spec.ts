import type { ApiKey } from "@route-bastion/contracts";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import PrimeVue from "primevue/config";
import ToastService from "primevue/toastservice";
import { beforeEach, describe, expect, it } from "vitest";
import ApiKeyFormDialog from "./ApiKeyFormDialog.vue";

const DialogStub = {
	props: ["visible"],
	template: `<div><slot /></div>`,
};

function mountDialog(props: {
	visible: boolean;
	mode: "create" | "edit";
	apiKey: ApiKey | null;
}) {
	return mount(ApiKeyFormDialog, {
		props,
		global: {
			plugins: [PrimeVue, ToastService],
			stubs: { Dialog: DialogStub },
		},
	});
}

beforeEach(() => {
	setActivePinia(createPinia());
});

// biome-ignore lint/security/noSecrets: false positive — this is a test suite name, not a secret
describe("ApiKeyFormDialog", () => {
	it("renders the form in create mode", () => {
		const wrapper = mountDialog({
			visible: true,
			mode: "create",
			apiKey: null,
		});
		expect(wrapper.find('[data-testid="api-key-form"]').exists()).toBe(true);
	});

	it("cancel emits update:visible false", async () => {
		const wrapper = mountDialog({
			visible: true,
			mode: "create",
			apiKey: null,
		});
		await wrapper.find('[data-testid="cancel"]').trigger("click");
		expect(wrapper.emitted("update:visible")?.at(-1)).toEqual([false]);
	});
});
