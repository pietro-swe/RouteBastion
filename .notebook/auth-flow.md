# Auth Flow (admin-auth)
> JWT bearer: short access (stateless) + rotating opaque refresh (Redis, reuse-detection). Full-stack, delivered on `feat/admin-auth` (PR #5).

Backend entry: `apps/admin-api/src/modules/auth/auth.controller.ts` (`@Controller("auth")`)
Frontend entry: `apps/admin-ui/src/shared/http/client.ts` + `src/shared/stores/auth.ts`
Design of record: `.specs/features/admin-auth/{spec,design,tasks,validation}.md` + decision log `.specs/STATE.md` (AD-001..008).

## Routes (auth.controller.ts)
`@Public()` = no bearer needed; everything else is behind the global guard.
- `POST /auth/login` — @Public, @Throttle → token pair. Wrong pw/unknown email → 401; BLOCKED → 403; password-pending → 401 w/ invite hint (AUTH-04).
- `POST /auth/refresh` — @Public → rotated pair. Replaying a spent RT → 401 (family revoked).
- `POST /auth/logout` — @Public → 204 (revokes the session).
- `GET  /auth/me` — **guarded** → current admin.
- `POST /auth/set-password` — @Public (consumes invite token).
- `POST /auth/invite/resend` — **guarded** (an admin re-invites another).
- `POST /auth/password-reset/request` — @Public, @Throttle (silent, no enumeration).
- `POST /auth/password-reset/confirm` — @Public (consumes reset token, revokes all sessions).

## Backend pieces
- Orchestrator: `auth.service.ts` (login/refresh/logout/me/sendInvite/setPassword/requestReset/confirmReset), Result tuples.
- Access token: `services/access-token.ts:AccessTokenService` — `@nestjs/jwt` signAsync/verifyAsync, stateless (~15min).
- Password: `services/password.ts` — `hash`/`verify`/`needsRehash` via `node-argon2` (argon2id). AD-002.
- Opaque tokens: `services/token.ts:TokenService` (`@Injectable`) — `generate()` = randomBytes(32).base64url; `hash()` = sha256; injected into the stores. Same pattern as `api-keys/api-key-token.ts:ApiKeyTokenService`. AD-007.
- Sessions: `stores/session.store.ts:SessionStore` — create/rotate/revoke/revokeAllForAdmin.
- Invite/reset tokens: `stores/token.store.ts:TokenStore` — issue/consume, single-use via `GETDEL`.

## Redis key schema (all in Redis via infra/cache `REDIS` ioredis provider)
- `authrt:<sha256(refreshToken)>` → familyId (EX idleTtl) — refresh-token lookup index.
- `authsess:<familyId>` → JSON `{adminId, currentHash, absoluteExpiresAt}` (EX idleTtl).
- `authadmin:<adminId>` → SET of familyIds (EX absoluteTtl) — index for revokeAllForAdmin.
- `authtok:<invite|reset>:<sha256(token)>` → adminId (EX ttl) — single-use.

**Rotation + reuse-detection is a Lua script** (`stores/scripts/rotate.lua`, loaded via `readFileSync(__dirname/scripts/rotate.lua)` in `stores/session.store.ts`; copied to `dist` by nest-cli `assets:["**/*.lua"]` — swc build has no bundler so `?raw`/import-attribute imports don't work): keys computed inside the script so a concurrent replay can't slip between read and write. If the presented hash ≠ `sess.currentHash` → **reuse**: deletes the session and drops the family from `authadmin:` (whole family revoked). Also enforces the absolute-expiry ceiling.

## Guarding (AD-005 / AD-008)
- `guards/jwt-auth.guard.ts:JwtAuthGuard` — global `APP_GUARD`, verifies bearer, attaches admin. Opt-out via `decorators/public.decorator.ts` `@Public()`. Read the admin with `decorators/current-admin.decorator.ts` `@CurrentAdmin()`.
- **All back-office routes (/admins, /customers, /api-keys) now require a JWT** — only `/auth/*`, health, docs are @Public. Existing e2e authenticate via `test/helpers/auth.ts:seedAdminAndLogin` (returns `Bearer <token>`; suites use `request.agent`).
- Rate limit: `guards/login-throttler.guard.ts:LoginThrottlerGuard` — 2nd global `APP_GUARD`; `getTracker` = IP+email → 429. `@nestjs/throttler` + `@nest-lab/throttler-storage-redis` sharing the same ioredis (AD-003, wired in `auth.module.ts`).

## Email (AD-006)
- Port `infra/email/email-sender.ts:EmailSender`; `@Global` `email.module.ts` picks `ResendEmailSender` (prod, `resend` SDK) vs `FakeEmailSender` (dev/e2e, in-memory) by NODE_ENV. Templates in `templates.ts`.
- First-access: `AdminsService.create` calls `AuthService.sendInvite` post-commit in a try/catch — **email failure never rolls back admin creation** (AUTH-17).

## Frontend (admin-ui)
- `shared/http/client.ts` exports two ky clients: `authHttp` (bare, for public auth calls — no refresh loop) and `http` (bearer + `afterResponse` 401→refresh→retry-once, guarded by an `x-rb-retry` header). On refresh failure → `clearTokens()` + `window.location` to `/auth`. Tokens in localStorage via `shared/http/tokens.ts` (`rb.accessToken`/`rb.refreshToken`).
- Store `shared/stores/auth.ts` (Pinia setup store): login/logout/hydrate/setPassword/requestReset/confirmReset; `hydrate()` runs on boot from `main.ts`.
- Route guard `router/index.ts` (`meta.requiresAuth`/`guestOnly`, `beforeEach`; pure `resolveNavigation()`). Views: `modules/auth/views/{Login,SetPassword,ForgotPassword,ResetPassword}View.vue`.

## Gotchas (cost real time — see also [[admin-ui-skeleton]])
- **Redis is a hard dependency** of login/refresh — net-new infra. A BLOCKED admin keeps access until the ~15min access token expires (documented tradeoff; refresh re-checks status).
- **ky 2.0.2 hook API** differs from 1.x: hooks take a **state object** (`{request}` / `{request,response}`) and the option is `prefix`, not `prefixUrl`. Retry is a manual `return http(request)`, not a ky retry marker.
- **Node 26 localStorage**: ships an experimental global `localStorage` that shadows jsdom's and breaks tests — fixed with an in-memory polyfill in `apps/admin-ui/src/test/setup.ts`.
- **biome `noSecrets` false positives** on `this.name` in exceptions, test password consts, and the CSS selector `input[type=password]` — suppressed with `biome-ignore`, const extraction, and a `[data-testid="pwd-field"]` selector.
- **Stale `dist/` polluted vitest unit collection** (admin-api) — `vitest.config.ts` now excludes `**/dist/**` and `**/.tmp/**`.
- `@nestjs/cache-manager`/`@keyv/redis` were removed (unused; auth uses ioredis directly).

Updated: 2026-07-14
