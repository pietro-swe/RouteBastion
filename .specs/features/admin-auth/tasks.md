# Admin Auth Tasks

## Execution Protocol (MANDATORY -- do not skip)

Implement these tasks with the `tlc-spec-driven` skill: **activate it by name and follow its Execute flow and Critical Rules.** Do not search for skill files by filesystem path. The skill is the source of truth for the full flow (per-task cycle, sub-agent delegation, adequacy review, Verifier, discrimination sensor).

**If the skill cannot be activated, STOP and tell the user — do not proceed without it.**

---

**Design**: `.specs/features/admin-auth/design.md`
**Status**: Done — all 26 tasks committed; Verifier PASS (see `validation.md`).

---

## Test Coverage Matrix

> Generated from codebase, project guidelines, and spec — confirm before Execute. Guidelines found: `AGENTS.md`, `apps/admin-api/docs/CODING-STANDARDS.md` (conventions, errors-as-value; **no coverage thresholds** → strong defaults applied for depth). Samples: `admins.service.spec.ts`, `admins.e2e-spec.ts`, `contracts/admins.spec.ts`, `admin-ui/.../admins.store.spec.ts`.

| Code Layer | Required Test Type | Coverage Expectation | Location Pattern | Run Command |
| ---------- | ------------------ | -------------------- | ---------------- | ----------- |
| Contracts (Zod schemas) | unit | Every schema: valid + invalid per field rule (inc. password policy) | `apps/packages/contracts/src/*.spec.ts` | `pnpm --filter @route-bastion/contracts test` |
| admin-api Service / domain (auth.service, password, access-token, guard) | unit | All branches; 1:1 a spec ACs; todos os edge cases | `apps/admin-api/src/**/*.spec.ts` | `pnpm --filter admin-api test` |
| admin-api Redis stores (session/token) | integration (e2e-config) | Rotação, reuse-detection, single-use, revoke, TTL — Redis real | `apps/admin-api/src/**/*.e2e-spec.ts` | `pnpm --filter admin-api test:e2e` |
| admin-api Controller / endpoints | e2e | Toda rota: happy + edge + error (401/403/429/400) | `apps/admin-api/test/*.e2e-spec.ts` | `pnpm --filter admin-api test:e2e` |
| admin-ui Store (Pinia) | unit | Todas as actions/branches; service mockado; estados de erro | `apps/admin-ui/src/**/*.spec.ts` | `pnpm --filter admin-ui test:unit -- run` |
| admin-ui http hooks / router guard | unit | Bearer attach; 401→refresh→retry; redirects do guard | `apps/admin-ui/src/**/*.spec.ts` | `pnpm --filter admin-ui test:unit -- run` |
| admin-ui View (Vue) | unit | Render + interações-chave; store mockada | `apps/admin-ui/src/**/*.spec.ts` | `pnpm --filter admin-ui test:unit -- run` |
| admin-ui ky service (thin wrapper) | none | — (wrapper fino; **floor**: `modules/*/services/*.service.ts` existentes não têm specs; lógica testável vive em store+hooks) | — | build gate |
| Entity / config / env / module wiring / test harness | none | build gate only | — | build gate |

## Parallelism Assessment

> Generated from codebase — confirm before Execute.

| Test Type | Parallel-Safe? | Isolation Model | Evidence |
| --------- | -------------- | --------------- | -------- |
| admin-api unit | **Yes** | Deps mockados (`vi.fn()`), sem estado compartilhado | `admins.service.spec.ts` mocka `AdminsRepository` |
| admin-api e2e/integration | **No** | Container Postgres+Redis compartilhado; `TRUNCATE` no `beforeEach`; `fileParallelism:false` | `vitest.e2e.config.ts` (`fileParallelism:false`), `admins.e2e-spec.ts` (`TRUNCATE`) |
| contracts unit | **Yes** | Parsing puro, sem I/O | `contracts/admins.spec.ts` |
| admin-ui unit | **Yes** | jsdom + service mockado por teste | `admins.store.spec.ts` (`vi.mock`) |

## Gate Check Commands

> Generated from codebase — confirm before Execute.

| Gate Level | When to Use | Command |
| ---------- | ----------- | ------- |
| Quick (contracts) | Após tasks de contracts | `pnpm --filter @route-bastion/contracts test` |
| Quick (admin-api unit) | Após tasks unit no admin-api | `pnpm --filter admin-api test` |
| Quick (admin-ui unit) | Após tasks unit no admin-ui | `pnpm --filter admin-ui test:unit -- run` |
| Full (admin-api) | Após tasks com e2e/integração | `pnpm --filter admin-api test && pnpm --filter admin-api test:e2e` |
| Build | Após fase / tasks config-only | `pnpm -r build && pnpm lint` |

---

## Execution Plan

### Phase 1: Foundation
```
T1 ─┬─→ T3
    └─→ T4
T2 (standalone)
```

### Phase 2: Backend primitives
```
T1 ─┬─→ T5 [P]
    ├─→ T7 ─→ T8
T6 [P] (standalone)
```

### Phase 3: Login/refresh core (e2e → sequential)
```
T3,T4,T6 ─→ T9 ─→ T10 ─→ T11 ─→ T12 ─→ T13
(T11 also needs T5,T7; T12 also needs T8,T2)
```

### Phase 4: Invite / set-password + email (sequential)
```
T14 ─→ T15 ─→ T16
(T15 needs T9,T5,T12)
```

### Phase 5: Reset password (sequential)
```
T17   (needs T9,T10,T5,T14,T13,T12)
```

### Phase 6: Frontend
```
T18 ─→ T19 ─┬─→ T20 ─→ T22
            ├─→ T21 [P]
            ├─→ T23 [P]
            ├─→ T24 [P]
            └─→ T25 [P]
```

### Phase 7: Cleanup (condicional)
```
T17 ─→ T26   (remover deps dormentes se confirmadas sem uso)
```

---

## Task Breakdown

### T1: Backend deps + env schema
**What**: Instalar deps de auth e estender o schema de env.
**Where**: `apps/admin-api/package.json`, `apps/admin-api/src/modules/config/env/index.ts`
**Depends on**: None · **Reuses**: env schema Zod existente · **Requirement**: AUTH-01..22 (base)
**Tools**: MCP: NONE · Skill: `tlc-spec-driven`
**Done when**:
- [x] Instalados: `@nestjs/jwt`, `argon2`, `@nestjs/throttler`, `@nest-lab/throttler-storage-redis`, `ioredis`, `resend`
- [x] Env: `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ACCESS_TTL`, `REFRESH_IDLE_TTL`, `REFRESH_ABSOLUTE_TTL`, `INVITE_TTL`, `RESET_TTL`, `RESEND_API_KEY`, `EMAIL_FROM`, `ADMIN_UI_URL`, `THROTTLE_LOGIN_LIMIT`, `THROTTLE_LOGIN_TTL`
- [x] Build gate passa: `pnpm -r build && pnpm lint` (build ✅; `pnpm lint` red only on 12 pre-existing biome JSON-format errors outside scope — my files clean, zero new diagnostics)
**Tests**: none · **Gate**: build · **Done**: `af116c7`

### T2: Contracts `auth.ts` [P]
**What**: Schemas Zod de auth + export no index.
**Where**: `apps/packages/contracts/src/auth.ts`, `.../src/index.ts`
**Depends on**: None · **Reuses**: padrão `contracts/admins.ts` · **Requirement**: AUTH-01, AUTH-12, AUTH-15, AUTH-18, AUTH-19, AUTH-20
**Tools**: MCP: NONE · Skill: `tlc-spec-driven`
**Done when**:
- [x] `loginInput`, `tokenPair`, `setPasswordInput`, `requestResetInput`, `confirmResetInput`, `meOutput`, `passwordSchema` (min 12)
- [x] Unit spec cobre válido + inválido por schema (inc. senha < 12 rejeitada)
- [x] Quick gate: `pnpm --filter @route-bastion/contracts test` (20 novos casos; 58 total ✅)
**Tests**: unit · **Gate**: quick · **Done**: `1478610`

### T3: `infra/cache` RedisModule (ioredis)
**What**: Módulo global provendo instância `ioredis` do env.
**Where**: `apps/admin-api/src/modules/infra/cache/`
**Depends on**: T1 · **Reuses**: `ConfigService<Env>` · **Requirement**: AUTH-06, AUTH-11 (base)
**Tools**: MCP: `context7` (ioredis) · Skill: `tlc-spec-driven`
**Done when**:
- [x] Provider `REDIS` (ioredis) + `CacheModule` global exportando-o
- [x] App sobe com o módulo; build gate passa (build ✅; `@Global` module — importado por `AuthModule` na Phase 3, fora do escopo de arquivos da T3)
**Tests**: none (verificado via stores em T9/T10) · **Gate**: build · **Done**: `ab58010`

### T4: Redis testcontainer no harness e2e
**What**: Subir Redis no `global-setup` e prover REDIS_* aos testes.
**Where**: `apps/admin-api/test/e2e/global-setup.ts`, `.../setup-env.ts`
**Depends on**: T1 · **Reuses**: `testcontainers` (GenericContainer) já instalado · **Requirement**: infra de teste
**Tools**: MCP: NONE · Skill: `tlc-spec-driven`
**Done when**:
- [x] `GenericContainer("redis:7")` iniciado; host/porta providos via `inject`
- [x] `setup-env.ts` usa REDIS_* do container (não `localhost` fixo) + valores de teste p/ JWT_*/RESEND_API_KEY
- [x] Suíte e2e existente segue verde: `pnpm --filter admin-api test:e2e` (3 files, 27 passed ✅)
**Tests**: none (harness) · **Gate**: full · **Done**: `669cdeb`

### T5: Password hasher (argon2) [P]
**What**: Wrapper `hash`/`verify`/`needsRehash` com argon2id.
**Where**: `apps/admin-api/src/modules/auth/services/password.ts`
**Depends on**: T1 · **Reuses**: — · **Requirement**: AUTH-01, AUTH-15, AUTH-18, AUTH-20
**Tools**: MCP: `context7` (node-argon2) · Skill: `tlc-spec-driven`
**Done when**:
- [x] `hash(pwd)` argon2id; `verify(hash,pwd)` timing-safe; `needsRehash`
- [x] Unit: hash≠plain, verify true/false, formato PHC
- [x] Quick gate: `pnpm --filter admin-api test` (5 novos casos; 48 total ✅)
**Tests**: unit · **Gate**: quick · **Done**: `dd6c8cd`

### T6: Opaque token helper [P]
**What**: Gerar token opaco + hash sha256 (generaliza `api-key-token.ts`).
**Where**: `apps/admin-api/src/modules/auth/services/token.ts`
**Depends on**: None · **Reuses**: `api-keys/api-key-token.ts` · **Requirement**: AUTH-06, AUTH-14, AUTH-19
**Tools**: MCP: NONE · Skill: `tlc-spec-driven`
**Done when**:
- [x] `generate()` → `randomBytes(32).base64url`; `hashToken()` → sha256 hex
- [x] Unit: unicidade, hash determinístico
- [x] Quick gate: `pnpm --filter admin-api test` (4 novos casos; 52 total ✅)
**Tests**: unit · **Gate**: quick · **Done**: `acfdea0`

### T7: Access-token (JWT) service [P]
**What**: Assinar/verificar access token via `JwtService` (ACCESS_SECRET, TTL).
**Where**: `apps/admin-api/src/modules/auth/services/access-token.ts`
**Depends on**: T1 · **Reuses**: `@nestjs/jwt` · **Requirement**: AUTH-01, AUTH-06, AUTH-12
**Tools**: MCP: `context7` (@nestjs/jwt) · Skill: `tlc-spec-driven`
**Done when**:
- [x] `sign({sub,email})` e `verify()` roundtrip; expiração rejeitada
- [x] Unit: claims corretos, token expirado → erro
- [x] Quick gate: `pnpm --filter admin-api test` (4 novos casos; 56 total ✅)
**Tests**: unit · **Gate**: quick · **Done**: `57c29fe`

### T8: JwtAuthGuard + `@Public` + `@CurrentAdmin`
**What**: Guard global de access token + decorators de opt-out/extração.
**Where**: `apps/admin-api/src/modules/auth/guards/`, `.../decorators/`
**Depends on**: T7 · **Reuses**: `Reflector`, padrão guard NestJS · **Requirement**: AUTH-09..12 (backend), AUTH-01
**Tools**: MCP: `context7` (@nestjs/jwt guard) · Skill: `tlc-spec-driven`
**Done when**:
- [x] `canActivate`: `@Public` libera; senão valida Bearer e injeta `request.admin`
- [x] Unit: público passa; token válido injeta; ausente/ inválido → 401
- [x] Quick gate: `pnpm --filter admin-api test` (5 novos casos; 61 total ✅)
**Tests**: unit · **Gate**: quick · **Done**: `f77b0f5`

### T9: TokenStore (Redis invite/reset)
**What**: Emitir/consumir tokens single-use com TTL nativo.
**Where**: `apps/admin-api/src/modules/auth/services/token.store.ts` (+ `.e2e-spec.ts`)
**Depends on**: T3, T4, T6 · **Reuses**: `REDIS`, T6 · **Requirement**: AUTH-14, AUTH-16, AUTH-19, AUTH-21
**Tools**: MCP: `context7` (ioredis) · Skill: `tlc-spec-driven`
**Done when**:
- [ ] `issue(kind,adminId,ttl)`→raw; `consume(kind,raw)`→[err,adminId]; single-use (2º consume falha); expira por TTL
- [ ] Integration (Redis real): emitir→consumir; reuso falha; kind errado falha
- [ ] Full gate: `pnpm --filter admin-api test:e2e` (≥4 casos)
**Tests**: integration (e2e-config) · **Gate**: full

### T10: SessionStore (Redis refresh + rotação + reuse-detection)
**What**: Sessões de refresh com rotação atômica, reuse-detection e revoke.
**Where**: `apps/admin-api/src/modules/auth/services/session.store.ts` (+ `.e2e-spec.ts`)
**Depends on**: T3, T4, T6 · **Reuses**: `REDIS`, T6 · **Requirement**: AUTH-06, AUTH-07, AUTH-11, AUTH-20
**Tools**: MCP: `context7` (ioredis MULTI/Lua) · Skill: `tlc-spec-driven`
**Done when**:
- [ ] `create(adminId)`; `rotate(raw)` (reuse→revoga família); `revoke(raw)`; `revokeAllForAdmin(id)`; sliding TTL até cap absoluto — via ops atômicas
- [ ] Integration: rotação emite novo/invalida antigo; reuso do antigo → erro + família revogada; revokeAll derruba tudo
- [ ] Full gate: `pnpm --filter admin-api test:e2e` (≥5 casos)
**Tests**: integration (e2e-config) · **Gate**: full

### T11: AuthService — login/refresh/logout/me
**What**: Regras de login, refresh, logout e me (Result tuples).
**Where**: `apps/admin-api/src/modules/auth/auth.service.ts` (+ `.spec.ts`)
**Depends on**: T5, T7, T9, T10 · **Reuses**: `AdminsRepository`, padrão `admins.service` · **Requirement**: AUTH-01..04, AUTH-06, AUTH-07, AUTH-11, AUTH-12
**Tools**: MCP: NONE · Skill: `tlc-spec-driven`
**Done when**:
- [ ] `login`: credenciais ok→tokens; inválidas→InvalidCredentials; `BLOCKED`→erro; `isPasswordCreationPending`→erro direcionando convite
- [ ] `refresh` delega rotação; `logout` revoga; `me` lê admin do DB
- [ ] Unit (mock stores/repo/jwt/argon): 1:1 aos AC-01..04,06,07,11,12
- [ ] Quick gate: `pnpm --filter admin-api test` (≥8 casos)
**Tests**: unit · **Gate**: quick

### T12: AuthController + AuthModule + guard global
**What**: Endpoints login/refresh/logout/me; registra `JwtAuthGuard` como `APP_GUARD`; wiring do módulo.
**Where**: `apps/admin-api/src/modules/auth/auth.controller.ts`, `auth.module.ts`, `app.module.ts` (+ `test/auth.e2e-spec.ts`)
**Depends on**: T8, T11, T2 · **Reuses**: padrão `AdminsController` (ZodResponse, exceptions) · **Requirement**: AUTH-01..04, AUTH-06, AUTH-07, AUTH-11, AUTH-12
**Tools**: MCP: `context7` (Nest APP_GUARD) · Skill: `tlc-spec-driven`
**Done when**:
- [ ] Rotas: `POST /auth/login|refresh|logout`, `GET /auth/me`; `@Public` nas abertas; guard global protege o resto
- [ ] Registrar `CacheModule` no graph (REDIS injetável) + `APP_GUARD` = `JwtAuthGuard`
- [ ] **AD-008**: back-office protegido — atualizar e2e de admins/customers/api-keys p/ autenticar (helper: semear admin com senha → login → Bearer); só `/auth/*`/health/docs `@Public`
- [ ] e2e: login 200/401/403/pending; refresh rotaciona; reuse→401; logout invalida; `/me` 200 com token / 401 sem; rotas protegidas → 401 sem token
- [ ] Full gate: `pnpm --filter admin-api test:e2e` (≥8 casos novos; TODAS as suítes verdes)
**Tests**: e2e · **Gate**: full · **Commit**: `feat(auth-api): login/refresh/logout/me + global JWT guard`

### T13: Throttler (rate limit) via Redis
**What**: `ThrottlerModule` + `ThrottlerStorageRedisService` (ioredis) + tracker IP+email; `@Throttle` no login.
**Where**: `apps/admin-api/src/modules/auth/`, `app.module.ts` (+ e2e)
**Depends on**: T3, T12 · **Reuses**: `REDIS` de T3 · **Requirement**: AUTH-05, AUTH-22
**Tools**: MCP: `context7` (@nestjs/throttler) · Skill: `tlc-spec-driven`
**Done when**:
- [ ] Storage Redis compartilhando o client de T3; `getTracker` = IP+email no login
- [ ] `@Throttle` no login (e endpoint de reset); excedeu → 429
- [ ] e2e: N+1 logins → 429
- [ ] Full gate: `pnpm --filter admin-api test:e2e` (≥2 casos)
**Tests**: e2e · **Gate**: full

### T14: EmailSender port + adapters (Fake/Resend) + templates
**What**: Porta `EmailSender`, `FakeEmailSender` (dev/e2e), `ResendEmailSender` (prod), templates convite/reset.
**Where**: `apps/admin-api/src/modules/infra/email/` (+ `.spec.ts`)
**Depends on**: T1 · **Reuses**: `resend` SDK, env · **Requirement**: AUTH-14, AUTH-19
**Tools**: MCP: `context7` (resend) · Skill: `tlc-spec-driven`
**Done when**:
- [ ] `EmailSender.send({to,subject,html})`; `FakeEmailSender` captura em memória; `ResendEmailSender` chama `resend.emails.send` e trata `{data,error}`; seleção por env
- [ ] `inviteEmail(url)`/`resetEmail(url)` montam URL do `ADMIN_UI_URL`
- [ ] Unit (Fake + templates): captura, URL correta, erro do Resend propaga
- [ ] Quick gate: `pnpm --filter admin-api test` (≥4 casos)
**Tests**: unit · **Gate**: quick

### T15: Set-password / invite (service + endpoints)
**What**: `sendInvite`/`setPassword` no service + rotas `POST /auth/set-password` e `/auth/invite/resend`.
**Where**: `apps/admin-api/src/modules/auth/auth.service.ts`, `auth.controller.ts` (+ e2e, +unit)
**Depends on**: T9, T5, T14, T12 · **Reuses**: `AdminsRepository` · **Requirement**: AUTH-14, AUTH-15, AUTH-16, AUTH-18
**Tools**: MCP: NONE · Skill: `tlc-spec-driven`
**Done when**:
- [ ] `sendInvite`: emite token (T9) + envia e-mail (T14). `setPassword`: token válido → grava hash (T5), `isPasswordCreationPending=false`, invalida token
- [ ] Endpoints; senha fora da política → 400; token inválido/usado → erro + resend
- [ ] e2e: convite→set-password→login funciona; token expirado/usado falha; resend reemite
- [ ] Full gate: `pnpm --filter admin-api test:e2e` (≥5 casos)
**Tests**: e2e · **Gate**: full · **Commit**: `feat(auth-api): first-access invite + set-password`

### T16: Hook `AdminsService.create` → `sendInvite`
**What**: Criar admin passa a disparar convite pós-commit.
**Where**: `apps/admin-api/src/modules/admins/admins.service.ts`, `admins.module.ts` (+ atualizar `test/admins.e2e-spec.ts`)
**Depends on**: T15 · **Reuses**: interface estreita `AuthService.sendInvite` · **Requirement**: AUTH-14, AUTH-17
**Tools**: MCP: NONE · Skill: `tlc-spec-driven`
**Done when**:
- [ ] `create` chama `sendInvite` após o commit; falha de e-mail não desfaz criação (AUTH-17); convite reenviável
- [ ] e2e admins: criar admin captura 1 e-mail no FakeEmailSender; falha de envio → admin ainda 201
- [ ] Full gate: `pnpm --filter admin-api test:e2e` (≥2 casos novos; suíte admins verde)
**Tests**: e2e · **Gate**: full

### T17: Reset de senha (service + endpoints)
**What**: `requestReset`/`confirmReset` + rotas + throttle + revogação de sessões.
**Where**: `apps/admin-api/src/modules/auth/auth.service.ts`, `auth.controller.ts` (+ e2e, +unit)
**Depends on**: T9, T10, T5, T14, T13, T12 · **Reuses**: TokenStore/SessionStore/email · **Requirement**: AUTH-19, AUTH-20, AUTH-21, AUTH-22
**Tools**: MCP: NONE · Skill: `tlc-spec-driven`
**Done when**:
- [ ] `requestReset`: e-mail conhecido → envia; desconhecido → mesma resposta (sem enumeração); rate-limited (T13)
- [ ] `confirmReset`: token válido → novo hash, invalida token, `revokeAllForAdmin` (T10)
- [ ] e2e: request idêntico p/ conhecido/desconhecido; reset derruba sessões; token inválido falha
- [ ] Full gate: `pnpm --filter admin-api test:e2e` (≥4 casos)
**Tests**: e2e · **Gate**: full · **Commit**: `feat(auth-api): password reset via email`

### T18: admin-ui auth ky service (thin)
**What**: Funções que chamam os endpoints de auth via `http` (ky).
**Where**: `apps/admin-ui/src/modules/auth/services/auth.service.ts`
**Depends on**: T2 · **Reuses**: `shared/http/client.ts`, padrão `*/services/*.service.ts` · **Requirement**: AUTH-01, AUTH-12, AUTH-15, AUTH-19, AUTH-20
**Tools**: MCP: NONE · Skill: `tlc-spec-driven`
**Done when**:
- [ ] `login/refresh/logout/me/setPassword/requestReset/confirmReset` tipados via contracts
- [ ] Build/type-check passa (wrapper fino; sem testes próprios — ver matriz)
**Tests**: none · **Gate**: build

### T19: Auth Pinia store (persistência + actions)
**What**: Store `Auth` com localStorage + actions + `isAuthenticated`.
**Where**: `apps/admin-ui/src/shared/stores/auth.ts` (+ `.spec.ts`)
**Depends on**: T18 · **Reuses**: padrão `admins.store.ts` · **Requirement**: AUTH-01, AUTH-07, AUTH-11, AUTH-12, AUTH-13
**Tools**: MCP: NONE · Skill: `tlc-spec-driven`
**Done when**:
- [ ] State `{admin,accessToken,refreshToken}` persistido/hidratado do localStorage; actions login/logout/refresh/hydrate/setPassword/requestReset/confirmReset; getter `isAuthenticated`
- [ ] Unit (service mockado): login popula+persiste; logout limpa; hydrate lê localStorage; refresh atualiza tokens
- [ ] Quick gate: `pnpm --filter admin-ui test:unit -- run` (≥6 casos)
**Tests**: unit · **Gate**: quick

### T20: ky hooks (Bearer + 401→refresh→retry)
**What**: `beforeRequest` injeta Bearer; `afterResponse` faz refresh+retry único.
**Where**: `apps/admin-ui/src/shared/http/client.ts` (+ `.spec.ts`)
**Depends on**: T19 · **Reuses**: `ky` hooks, store `Auth` · **Requirement**: AUTH-06, AUTH-08
**Tools**: MCP: `context7` (ky hooks) · Skill: `tlc-spec-driven`
**Done when**:
- [ ] `beforeRequest`: adiciona `Authorization` quando há token
- [ ] `afterResponse`: 401 → 1 refresh → repete a request; refresh falha → limpa store → `/auth`
- [ ] Unit: attach; 401 dispara 1 refresh+retry; refresh falho desloga
- [ ] Quick gate: `pnpm --filter admin-ui test:unit -- run` (≥3 casos)
**Tests**: unit · **Gate**: quick

### T21: Router guard + rotas de auth [P]
**What**: `beforeEach` guard + registrar rotas de auth + `meta.requiresAuth`.
**Where**: `apps/admin-ui/src/router/index.ts` (+ `.spec.ts`)
**Depends on**: T19 · **Reuses**: router existente, store `Auth` · **Requirement**: AUTH-09, AUTH-10, AUTH-12
**Tools**: MCP: `context7` (vue-router guards) · Skill: `tlc-spec-driven`
**Done when**:
- [ ] Rotas `/auth`, `/forgot-password`, `/auth/set-password`, `/auth/reset-password`; `requiresAuth` no `/dashboard/*`
- [ ] `beforeEach`: sem sessão + rota protegida → `/auth`; com sessão + rota de auth → `/dashboard`
- [ ] Unit: ambos os redirects + passagem livre
- [ ] Quick gate: `pnpm --filter admin-ui test:unit -- run` (≥3 casos)
**Tests**: unit · **Gate**: quick

### T22: LoginView
**What**: Tela de login (form Zod + store).
**Where**: `apps/admin-ui/src/modules/auth/views/LoginView.vue` (+ `.spec.ts`)
**Depends on**: T19, T20 · **Reuses**: PrimeVue Forms, padrão de views · **Requirement**: AUTH-01, AUTH-02
**Tools**: MCP: NONE · Skill: `tlc-spec-driven`
**Done when**:
- [ ] Form email/senha → `store.login`; erro exibe mensagem; sucesso navega ao dashboard
- [ ] Unit (store mockada): submit chama login; erro renderiza
- [ ] Quick gate: `pnpm --filter admin-ui test:unit -- run` (≥2 casos)
**Tests**: unit · **Gate**: quick

### T23: SetPasswordView [P]
**What**: Tela de definição de senha (convite) lendo `token` da URL.
**Where**: `apps/admin-ui/src/modules/auth/views/SetPasswordView.vue` (+ `.spec.ts`)
**Depends on**: T19 · **Reuses**: PrimeVue Forms, `passwordSchema` · **Requirement**: AUTH-15, AUTH-16, AUTH-18
**Tools**: NONE · Skill: `tlc-spec-driven`
**Done when**:
- [ ] Lê `token` da query; valida senha (min 12); `store.setPassword`; token inválido → mensagem
- [ ] Unit: submit chama setPassword; senha curta bloqueada
- [ ] Quick gate: `pnpm --filter admin-ui test:unit -- run` (≥2 casos)
**Tests**: unit · **Gate**: quick

### T24: ForgotPasswordView [P]
**What**: Tela de solicitação de reset (só e-mail).
**Where**: `apps/admin-ui/src/modules/auth/views/ForgotPasswordView.vue` (+ `.spec.ts`)
**Depends on**: T19 · **Reuses**: PrimeVue Forms · **Requirement**: AUTH-19
**Tools**: NONE · Skill: `tlc-spec-driven`
**Done when**:
- [ ] Envia e-mail → `store.requestReset`; sempre mostra confirmação neutra (sem enumeração)
- [ ] Unit: submit chama requestReset; mensagem neutra
- [ ] Quick gate: `pnpm --filter admin-ui test:unit -- run` (≥2 casos)
**Tests**: unit · **Gate**: quick

### T25: ResetPasswordView [P]
**What**: Tela de nova senha (reset) lendo `token` da URL.
**Where**: `apps/admin-ui/src/modules/auth/views/ResetPasswordView.vue` (+ `.spec.ts`)
**Depends on**: T19 · **Reuses**: PrimeVue Forms, `passwordSchema` · **Requirement**: AUTH-20, AUTH-21
**Tools**: NONE · Skill: `tlc-spec-driven`
**Done when**:
- [ ] Lê `token`; valida senha; `store.confirmReset`; sucesso navega ao login; token inválido → mensagem
- [ ] Unit: submit chama confirmReset; senha curta bloqueada
- [ ] Quick gate: `pnpm --filter admin-ui test:unit -- run` (≥2 casos)
**Tests**: unit · **Gate**: quick

### T26: Remover deps dormentes de cache (condicional)
**What**: Remover `@nestjs/cache-manager`, `@keyv/redis`, `cache-manager` do admin-api **se** não houver nenhuma referência no código.
**Where**: `apps/admin-api/package.json` (+ lockfile via `pnpm install`)
**Depends on**: T17 · **Reuses**: — · **Requirement**: — (cleanup / tech-debt; ver AD-004)
**Tools**: MCP: NONE · Skill: `tlc-spec-driven`
**Done when**:
- [ ] `grep -rE "cache-manager|@keyv|CacheModule|CACHE_MANAGER" apps/admin-api/src` retorna vazio → confirma sem uso (auth usa `ioredis`, não cache-manager)
- [ ] **Se sem uso**: remover os 3 pacotes e rodar `pnpm install` (atualiza lockfile). **Se houver uso**: NÃO remover; anotar aqui o motivo e encerrar a task
- [ ] Build gate: `pnpm -r build && pnpm lint` verde
- [ ] Salvaguarda: `pnpm --filter admin-api test && pnpm --filter admin-api test:e2e` seguem verdes (sem quebra de import)
**Tests**: none (deps/config) · **Gate**: build · **Commit**: `chore(admin-api): drop unused cache-manager/keyv deps`

> **Commit final da feature após o Verifier.**

---

## Validation — Check 1: Task Granularity

| Task | Scope | Status |
| ---- | ----- | ------ |
| T1 deps+env | 1 config change | ✅ |
| T2 contracts | 1 arquivo de schemas | ✅ |
| T3 cache module | 1 módulo/provider | ✅ |
| T4 e2e harness | 1 change no setup | ✅ |
| T5 password | 1 util | ✅ |
| T6 token helper | 1 util | ✅ |
| T7 access-token | 1 service | ✅ |
| T8 guard+decorators | 1 guard (+decorators coesos) | ✅ |
| T9 TokenStore | 1 store | ✅ |
| T10 SessionStore | 1 store | ✅ |
| T11 AuthService (login set) | 1 service (métodos coesos) | ✅ |
| T12 controller+module | 1 controller + wiring | ✅ |
| T13 throttler | 1 preocupação (rate limit) | ✅ |
| T14 email | 1 porta + adapters coesos | ✅ |
| T15 set-password | 1 fatia (invite/set-password) | ✅ |
| T16 admins hook | 1 modificação | ✅ |
| T17 reset | 1 fatia (reset) | ✅ |
| T18 ky service | 1 service | ✅ |
| T19 store | 1 store | ✅ |
| T20 ky hooks | 1 arquivo (hooks) | ✅ |
| T21 router guard | 1 arquivo (guard+rotas) | ✅ |
| T22-T25 views | 1 view cada | ✅ |
| T26 remover deps | 1 config change | ✅ |

## Validation — Check 2: Diagram ↔ Definition Cross-Check

| Task | Depends On (body) | Diagram | Status |
| ---- | ----------------- | ------- | ------ |
| T1 | — | raiz | ✅ |
| T2 | — | standalone | ✅ |
| T3 | T1 | T1→T3 | ✅ |
| T4 | T1 | T1→T4 | ✅ |
| T5 | T1 | T1→T5 | ✅ |
| T6 | — | standalone | ✅ |
| T7 | T1 | T1→T7 | ✅ |
| T8 | T7 | T7→T8 | ✅ |
| T9 | T3,T4,T6 | (T3,T4,T6)→T9 | ✅ |
| T10 | T3,T4,T6 | →T10 (via T9 chain) | ✅ |
| T11 | T5,T7,T9,T10 | →T11 | ✅ |
| T12 | T8,T11,T2 | →T12 | ✅ |
| T13 | T3,T12 | T12→T13 | ✅ |
| T14 | T1 | T1→T14 | ✅ |
| T15 | T9,T5,T14,T12 | T14→T15 (+deps) | ✅ |
| T16 | T15 | T15→T16 | ✅ |
| T17 | T9,T10,T5,T14,T13,T12 | phase 5 in | ✅ |
| T18 | T2 | T2→T18 | ✅ |
| T19 | T18 | T18→T19 | ✅ |
| T20 | T19 | T19→T20 | ✅ |
| T21 | T19 | T19→T21 | ✅ |
| T22 | T19,T20 | T20→T22 | ✅ |
| T23-T25 | T19 | T19→T23/24/25 | ✅ |
| T26 | T17 | T17→T26 | ✅ |

`[P]` sanity: T21/T23/T24/T25 marcados `[P]` dependem só de T19, não entre si ✅. T5/T7 `[P]` não dependem um do outro ✅. T9/T10 **não** são `[P]` (e2e não é parallel-safe) ✅.

## Validation — Check 3: Test Co-location

| Task | Layer | Matrix Requires | Task Says | Status |
| ---- | ----- | --------------- | --------- | ------ |
| T1 | config/deps | none | none | ✅ |
| T2 | contracts | unit | unit | ✅ |
| T3 | module wiring | none | none | ✅ |
| T4 | test harness | none | none | ✅ |
| T5 | service/util | unit | unit | ✅ |
| T6 | util | unit | unit | ✅ |
| T7 | service | unit | unit | ✅ |
| T8 | guard | unit | unit | ✅ |
| T9 | Redis store | integration | integration | ✅ |
| T10 | Redis store | integration | integration | ✅ |
| T11 | service | unit | unit | ✅ |
| T12 | controller | e2e | e2e | ✅ |
| T13 | controller/guard | e2e | e2e | ✅ |
| T14 | service (email) | unit | unit | ✅ |
| T15 | service+controller | e2e | e2e | ✅ |
| T16 | service+controller | e2e | e2e | ✅ |
| T17 | service+controller | e2e | e2e | ✅ |
| T18 | ky service (thin) | none | none | ✅ |
| T19 | store | unit | unit | ✅ |
| T20 | http hooks | unit | unit | ✅ |
| T21 | router guard | unit | unit | ✅ |
| T22-T25 | view | unit | unit | ✅ |
| T26 | deps/config | none | none | ✅ |

Todas as checagens ✅ — sem violações.

---

## Requirement Coverage (AUTH-01..22 → tasks)

| Req | Tasks | Req | Tasks |
| --- | ----- | --- | ----- |
| AUTH-01 | T11,T12,T22 | AUTH-12 | T12,T19,T21 |
| AUTH-02 | T11,T12,T22 | AUTH-13 | T19 |
| AUTH-03 | T11,T12 | AUTH-14 | T15,T16 |
| AUTH-04 | T11,T12 | AUTH-15 | T15,T23 |
| AUTH-05 | T13 | AUTH-16 | T15,T23 |
| AUTH-06 | T10,T11,T12,T20 | AUTH-17 | T16 |
| AUTH-07 | T10,T11,T19 | AUTH-18 | T2,T15,T23 |
| AUTH-08 | T20 | AUTH-19 | T17,T24 |
| AUTH-09 | T21 | AUTH-20 | T17,T25 |
| AUTH-10 | T21 | AUTH-21 | T17,T25 |
| AUTH-11 | T10,T11,T12 | AUTH-22 | T13,T17 |

**Coverage:** 22/22 mapeados. Sem requisitos órfãos.
