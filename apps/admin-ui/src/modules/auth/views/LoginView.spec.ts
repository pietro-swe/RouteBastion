import { flushPromises, mount } from "@vue/test-utils";
import PrimeVue from "primevue/config";
import ToastService from "primevue/toastservice";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LoginView from "./LoginView.vue";

const login = vi.fn();
const push = vi.fn();
// biome-ignore lint/security/noSecrets: test password literal
const PASSWORD = "the-password";

vi.mock("@/shared/stores/auth", () => ({
	useAuthStore: () => ({ login }),
}));
vi.mock("vue-router", () => ({
	useRouter: () => ({ push }),
}));

function mountView() {
	return mount(LoginView, {
		global: { plugins: [PrimeVue, ToastService] },
	});
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe("LoginView", () => {
	it("logs in and navigates to the dashboard on success (AUTH-01)", async () => {
		login.mockResolvedValue(undefined);
		const wrapper = mountView();

		await wrapper.get('[data-testid="email"]').setValue("ana@rb.io");
		await wrapper.get('[data-testid="pwd-field"] input').setValue(PASSWORD);
		await wrapper.get("form").trigger("submit");
		await flushPromises();

		expect(login).toHaveBeenCalledWith("ana@rb.io", PASSWORD);
		expect(push).toHaveBeenCalledWith("/dashboard");
	});

	it("shows an error and does not navigate when login fails (AUTH-02)", async () => {
		login.mockRejectedValue(new Error("401"));
		const wrapper = mountView();

		await wrapper.get("form").trigger("submit");
		await flushPromises();

		expect(wrapper.find('[data-testid="login-error"]').exists()).toBe(true);
		expect(push).not.toHaveBeenCalled();
	});
});
