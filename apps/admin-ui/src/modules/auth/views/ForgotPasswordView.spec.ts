import { flushPromises, mount } from "@vue/test-utils";
import PrimeVue from "primevue/config";
import ToastService from "primevue/toastservice";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ForgotPasswordView from "./ForgotPasswordView.vue";

const requestReset = vi.fn();

vi.mock("@/shared/stores/auth", () => ({
	useAuthStore: () => ({ requestReset }),
}));

function mountView() {
	return mount(ForgotPasswordView, {
		global: { plugins: [PrimeVue, ToastService] },
	});
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe("ForgotPasswordView", () => {
	it("requests a reset and shows a neutral confirmation (AUTH-19)", async () => {
		requestReset.mockResolvedValue(undefined);
		const wrapper = mountView();

		await wrapper.get('[data-testid="email"]').setValue("ana@rb.io");
		await wrapper.get("form").trigger("submit");
		await flushPromises();

		expect(requestReset).toHaveBeenCalledWith("ana@rb.io");
		expect(wrapper.find('[data-testid="reset-sent"]').exists()).toBe(true);
	});
});
