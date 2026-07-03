import type { CreatedApiKey } from "@route-bastion/contracts";
import { mount } from "@vue/test-utils";
import PrimeVue from "primevue/config";
import ToastService from "primevue/toastservice";
import { describe, expect, it } from "vitest";
import RevealApiKeyDialog from "./RevealApiKeyDialog.vue";

const DialogStub = {
	props: ["visible"],
	template: `<div><slot /></div>`,
};

const apiKey: CreatedApiKey = {
	id: "1",
	name: "CI",
	last4: "aZ2x",
	secret: "rb_super-secret",
	createdAt: "2026-06-18T12:00:00.000Z",
};

function mountDialog(visible: boolean) {
	return mount(RevealApiKeyDialog, {
		props: { visible, apiKey },
		global: {
			plugins: [PrimeVue, ToastService],
			stubs: { Dialog: DialogStub },
		},
	});
}

// biome-ignore lint/security/noSecrets: false positive — this is a test suite name, not a secret
describe("RevealApiKeyDialog", () => {
	it("shows the full secret once", () => {
		const wrapper = mountDialog(true);
		expect(wrapper.find('[data-testid="reveal-secret"]').text()).toBe(
			"rb_super-secret",
		);
	});

	it("done emits update:visible false", async () => {
		const wrapper = mountDialog(true);
		await wrapper.find('[data-testid="reveal-done"]').trigger("click");
		expect(wrapper.emitted("update:visible")?.at(-1)).toEqual([false]);
	});
});
