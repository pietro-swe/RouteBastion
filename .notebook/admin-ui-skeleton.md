# admin-ui (wired)
> Vue 3 admin panel — dashboard CRUD + auth flow both live

Stack: Vue 3 + Vite + PrimeVue (Aura theme, `inputVariant: filled`, ripple) + Pinia + Vue Router + Tailwind v4 + ky (HTTP) + Zod.
Entry: `src/main.ts` — registers Pinia, router, PrimeVue. Mounts `#app`.

Structure: feature-module layout `src/modules/<x>/{views,stores}` + `src/shared/`. Three modules built: **admins**, **customers**, **api-keys** — each with a `*View.vue` + a Pinia store + specs. Consumes shared Zod contracts from `apps/packages/contracts`.

Router `src/router/index.ts`: WIRED. `DashboardLayout` with nested children `admins`, `customers`, `customers/:customerId/api-keys`. Auth routes now registered (`/auth`, `/auth/set-password`, `/forgot-password`, `/auth/reset-password`) with a `beforeEach` guard reading `meta.requiresAuth`/`guestOnly` (pure `resolveNavigation()`).

Auth flow (delivered on `feat/admin-auth`): store `src/shared/stores/auth.ts` (Pinia setup store, localStorage-persisted, `hydrate()` on boot from `main.ts`); HTTP in `src/shared/http/client.ts` — `http` (bearer + 401→refresh→retry-once) and `authHttp` (bare, public auth calls); views `src/modules/auth/views/{Login,SetPassword,ForgotPassword,ResetPassword}View.vue`. Full flow → [[auth-flow]].

⚠ admin-ui gotchas (from auth work): ky is **2.0.2** — hooks take a state object (`{request}`), option is `prefix` not `prefixUrl`. Node 26's experimental global `localStorage` breaks tests → in-memory polyfill in `src/test/setup.ts`. See [[auth-flow]] Gotchas.

Tests: Vitest + @vue/test-utils + jsdom. ~30 spec files (view + store + http specs).

Updated: 2026-07-14
