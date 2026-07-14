import { flushPromises, mount } from "@vue/test-utils";
import PrimeVue from "primevue/config";
import ToastService from "primevue/toastservice";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ResetPasswordView from "./ResetPasswordView.vue";

const confirmReset = vi.fn();
const push = vi.fn();
// biome-ignore lint/security/noSecrets: test password literal
const PASSWORD = "another-fresh-pass-2";

vi.mock("@/shared/stores/auth", () => ({
	useAuthStore: () => ({ confirmReset }),
}));
vi.mock("vue-router", () => ({
	useRouter: () => ({ push }),
	useRoute: () => ({ query: { token: "reset-token" } }),
}));

function mountView() {
	return mount(ResetPasswordView, {
		global: { plugins: [PrimeVue, ToastService] },
	});
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe("ResetPasswordView", () => {
	it("confirms the reset with the URL token and navigates to login (AUTH-20)", async () => {
		confirmReset.mockResolvedValue(undefined);
		const wrapper = mountView();

		await wrapper.get('[data-testid="pwd-field"] input').setValue(PASSWORD);
		await wrapper.get("form").trigger("submit");
		await flushPromises();

		expect(confirmReset).toHaveBeenCalledWith("reset-token", PASSWORD);
		expect(push).toHaveBeenCalledWith("/auth");
	});

	it("shows an error when the reset token is invalid (AUTH-21)", async () => {
		confirmReset.mockRejectedValue(new Error("400"));
		const wrapper = mountView();

		await wrapper.get('[data-testid="pwd-field"] input').setValue(PASSWORD);
		await wrapper.get("form").trigger("submit");
		await flushPromises();

		expect(wrapper.find('[data-testid="reset-password-error"]').exists()).toBe(
			true,
		);
		expect(push).not.toHaveBeenCalled();
	});
});
