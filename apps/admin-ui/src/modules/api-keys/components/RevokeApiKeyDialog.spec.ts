import type { ApiKey } from "@route-bastion/contracts";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import PrimeVue from "primevue/config";
import ToastService from "primevue/toastservice";
import { beforeEach, describe, expect, it } from "vitest";
import RevokeApiKeyDialog from "./RevokeApiKeyDialog.vue";

const DialogStub = {
	props: ["visible"],
	template: `<div><slot /></div>`,
};

const apiKey: ApiKey = {
	id: "1",
	name: "CI",
	last4: "aZ2x",
	status: "active",
	lastUsedAt: null,
	revokedAt: null,
	createdAt: "2026-06-18T12:00:00.000Z",
};

function mountDialog() {
	return mount(RevokeApiKeyDialog, {
		props: { visible: true, apiKey },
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
describe("RevokeApiKeyDialog", () => {
	it("names the key and shows its masked value", () => {
		const wrapper = mountDialog();
		const message = wrapper.find('[data-testid="revoke-message"]').text();
		expect(message).toContain("CI");
		expect(message).toContain("rb_…aZ2x");
	});

	it("cancel emits update:visible false", async () => {
		const wrapper = mountDialog();
		await wrapper.find('[data-testid="revoke-cancel"]').trigger("click");
		expect(wrapper.emitted("update:visible")?.at(-1)).toEqual([false]);
	});
});
