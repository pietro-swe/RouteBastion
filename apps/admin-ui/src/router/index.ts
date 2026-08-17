import { createRouter, createWebHistory } from "vue-router";
import DashboardLayout from "@/shared/layouts/DashboardLayout.vue";
import { useAuthStore } from "@/shared/stores/auth";

export const routes = {
	Login: "/auth",
	ForgotPassword: "/forgot-password",
	SetPassword: "/auth/set-password",
	ResetPassword: "/auth/reset-password",
	Dashboard: "/dashboard",
	Admins: "/dashboard/admins",
	Customers: "/dashboard/customers",
	ApiKeys: "/dashboard/customers/:customerId/api-keys",
	Providers: "/dashboard/providers",
} as const;

declare module "vue-router" {
	interface RouteMeta {
		requiresAuth?: boolean;
		guestOnly?: boolean;
	}
}

/**
 * Decides where a navigation should go: protected routes need a session,
 * guest-only routes (login/reset) bounce authenticated admins to the dashboard.
 */
export function resolveNavigation(
	meta: { requiresAuth?: boolean; guestOnly?: boolean },
	isAuthenticated: boolean,
): string | true {
	if (meta.requiresAuth && !isAuthenticated) {
		return routes.Login;
	}

	if (meta.guestOnly && isAuthenticated) {
		return routes.Dashboard;
	}

	return true;
}

const router = createRouter({
	history: createWebHistory(import.meta.env.BASE_URL),
	routes: [
		{
			path: routes.Login,
			name: "Login",
			component: () => import("@/modules/auth/views/LoginView.vue"),
			meta: { guestOnly: true },
		},
		{
			path: routes.ForgotPassword,
			name: "ForgotPassword",
			component: () => import("@/modules/auth/views/ForgotPasswordView.vue"),
			meta: { guestOnly: true },
		},
		{
			path: routes.SetPassword,
			name: "SetPassword",
			component: () => import("@/modules/auth/views/SetPasswordView.vue"),
			meta: { guestOnly: true },
		},
		{
			path: routes.ResetPassword,
			name: "ResetPassword",
			component: () => import("@/modules/auth/views/ResetPasswordView.vue"),
			meta: { guestOnly: true },
		},
		{
			path: routes.Dashboard,
			component: DashboardLayout,
			meta: { requiresAuth: true },
			children: [
				{
					path: "admins",
					name: "Admins",
					component: () => import("@/modules/admins/views/AdminsView.vue"),
				},
				{
					path: "customers",
					name: "Customers",
					component: () =>
						import("@/modules/customers/views/CustomersView.vue"),
				},
				{
					path: "customers/:customerId/api-keys",
					name: "ApiKeys",
					component: () => import("@/modules/api-keys/views/ApiKeysView.vue"),
				},
				{
					path: "providers",
					name: "Providers",
					component: () =>
						import("@/modules/providers/views/ProvidersView.vue"),
				},
			],
		},
	],
});

router.beforeEach((to) => {
	const auth = useAuthStore();
	const target = resolveNavigation(to.meta, auth.isAuthenticated);

	return target === true ? true : { path: target };
});

export default router;
