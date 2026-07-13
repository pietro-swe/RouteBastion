import { flushPromises, mount } from "@vue/test-utils";
import PrimeVue from "primevue/config";
import ToastService from "primevue/toastservice";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SetPasswordView from "./SetPasswordView.vue";

const setPassword = vi.fn();
const push = vi.fn();
// biome-ignore lint/security/noSecrets: test password literal
const PASSWORD = "a-brand-new-pass-1";

vi.mock("@/shared/stores/auth", () => ({
	useAuthStore: () => ({ setPassword }),
}));
vi.mock("vue-router", () => ({
	useRouter: () => ({ push }),
	useRoute: () => ({ query: { token: "invite-token" } }),
}));

function mountView() {
	return mount(SetPasswordView, {
		global: { plugins: [PrimeVue, ToastService] },
	});
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe("SetPasswordView", () => {
	it("sets the password with the URL token and navigates to login (AUTH-15)", async () => {
		setPassword.mockResolvedValue(undefined);
		const wrapper = mountView();

		await wrapper.get('[data-testid="pwd-field"] input').setValue(PASSWORD);
		await wrapper.get("form").trigger("submit");
		await flushPromises();

		expect(setPassword).toHaveBeenCalledWith("invite-token", PASSWORD);
		expect(push).toHaveBeenCalledWith("/auth");
	});

	it("blocks a password shorter than 12 chars without calling the service (AUTH-18)", async () => {
		const wrapper = mountView();

		await wrapper.get('[data-testid="pwd-field"] input').setValue("short");
		await wrapper.get("form").trigger("submit");
		await flushPromises();

		expect(setPassword).not.toHaveBeenCalled();
		expect(wrapper.find('[data-testid="set-password-error"]').exists()).toBe(
			true,
		);
	});

	it("shows an error when the token is invalid (AUTH-16)", async () => {
		setPassword.mockRejectedValue(new Error("400"));
		const wrapper = mountView();

		await wrapper.get('[data-testid="pwd-field"] input').setValue(PASSWORD);
		await wrapper.get("form").trigger("submit");
		await flushPromises();

		expect(wrapper.find('[data-testid="set-password-error"]').exists()).toBe(
			true,
		);
		expect(push).not.toHaveBeenCalled();
	});
});
