# Project State

Memória do projeto para spec-driven development. Decisões ativas são restrições que features futuras devem respeitar.

---

## Decisions

Formato: `AD-NNN | status | data | decisão | motivo`. Status: `active` | `superseded by AD-NNN`.

| ID | Status | Data | Decisão | Motivo |
| -- | ------ | ---- | ------- | ------ |
| AD-001 | active | 2026-07-12 | Autenticação do painel = **JWT bearer** (access curto + refresh rotativo). O `admin-api` emite e valida; access token stateless, refresh stateful. | Definido na feature `admin-auth`; padrão para qualquer auth de admin. |
| AD-002 | active | 2026-07-12 | Hash de senha = **argon2id** via `node-argon2` (defaults da lib). | Recomendação OWASP; hash PHC self-describing. |
| AD-003 | active | 2026-07-12 | Rate limiting = **`@nestjs/throttler` + `@nest-lab/throttler-storage-redis`**. Não usar `@fastify/rate-limit`. | Preferência por solução nativa NestJS + storage compartilhado (decisão do usuário). |
| AD-004 | active | 2026-07-12 | Acesso a Redis via módulo **`infra/cache`** com **`ioredis`** (conexão compartilhada do env). Estado efêmero (sessions de refresh, tokens de convite/reset, storage do throttler) vive no Redis. `@nestjs/cache-manager`/`@keyv/redis` (instalados, sem uso) ficam **dormentes** — não usados por auth (candidatos ao read-through cache da Spec 2). | Throttler-storage-redis exige `ioredis`; um só client lib; ioredis dá ops atômicas (Lua/MULTI/SET) p/ rotação/reuse-detection. |
| AD-005 | active | 2026-07-12 | Proteção de rotas = **`JwtAuthGuard` global (`APP_GUARD`)** com decorator **`@Public()`** para opt-out. | Seguro por padrão; casa com o estilo enxuto do admin-api (guard próprio, sem Passport). |
| AD-006 | active | 2026-07-12 | E-mail transacional via porta **`EmailSender`**; adaptador **Resend** (SDK `resend`) em prod, **`FakeEmailSender`** (sem envio real) em dev/e2e. | DX simples, baixo volume, provedor trocável pela porta; testável sem envio real. |
| AD-007 | active | 2026-07-12 | Tokens de segredo opaco (convite/reset/refresh) seguem o padrão de `api-keys/api-key-token.ts`: `randomBytes(32).base64url` + `sha256` no armazenamento. | Reuso de padrão existente e comprovado. |
| AD-008 | active | 2026-07-12 | Todas as rotas de back-office do admin-api (`/admins`, `/customers`, `/api-keys`, futuras) exigem JWT via guard global; **só** `/auth/*`, health e docs são `@Public`. e2e existentes autenticam via login helper. | O guard global é o ponto da auth; deixar back-office aberto contradiz o objetivo. Decisão do usuário na Phase 3. |
| AD-009 | active | 2026-07-16 | Validação de API key broker↔admin-api = **gRPC**. admin-api roda servidor **híbrido HTTP+gRPC** (`connectMicroservice` + `startAllMicroservices`); proto compartilhado em `apps/packages/proto/`; **buf** gera stubs Go, NestJS carrega o `.proto` em runtime via **`@grpc/proto-loader`** (sem codegen TS). | Feature `broker-api-key-validation`; honra a intenção de arquitetura gRPC; casa com o doc oficial NestJS gRPC. |
| AD-010 | active | 2026-07-16 | Endpoints gRPC internos (service-to-service) são **`@Public()`** (isentos do `JwtAuthGuard` global, AD-005); authZ do chamador é no nível de **rede/mesh** (network policy / mTLS), não app-layer, salvo se a feature disser o contrário. | A8 defere segurança de canal para deployment; mantém a feature focada; guard de shared-secret é add futuro fácil. |

---

## Handoff

**Última atualização:** 2026-07-12

**Feature em andamento:** `admin-auth` (`.specs/features/admin-auth/`)

**Fase concluída:** Specify (✅) → Design (✅ Approved) → Tasks (✅ Approved) → **Execute EM ANDAMENTO** (sub-agents, 1 worker/fase). Branch: `feat/admin-auth`.

**Progresso do Execute:**
- ✅ **Phase 1** (T1–T4): af116c7, 1478610, ab58010, 669cdeb.
- ✅ **Phase 2** (T5–T8): dd6c8cd (argon2), acfdea0 (token), 57c29fe (access-token), f77b0f5 (guard+decorators). 61 tests ✅.
- ✅ **Infra fix** ed81d3f: vitest unit exclui `dist`/`.tmp` (footgun de coleta resolvido; provado com build→test verde).
- ✅ **Phase 3** (T9–T13) inline: 78a9686 (TokenStore), d665961 (SessionStore rotação/reuse Lua), 795752c (AuthService), d12281c (controller+guard global+AD-008 e2e), 2759bf1 (throttler Redis 429). Estado: unit 72 · e2e 48 · tsc 0.
- ✅ **Phase 4** (T14–T16) inline: 2ae9dbe, 095b57c, 1c946b2.
- ✅ **Phase 5** (T17 reset): e4f94ab. **Backend de auth COMPLETO (AUTH-01..22)**: unit 87 · e2e 60 · tsc 0.

**Execute COMPLETO** (todas as 26 tasks). Draft PR #5 aberto.

- ✅ **Phase 6** (frontend, retomada inline): c46f6cc (tokens+ky hooks), 57e73b4 (auth service), 71f23b7 (Auth store), 5dbdbc3/a6adab2/69a2983/c169159 (4 views), 019103a (router guard+hydrate). admin-ui: 30 files / 101 testes.
- ✅ **Phase 7** (T26): 7802a5d (drop cache-manager/keyv).
- ✅ **Verifier PASS**: 22/22 ACs, 306 testes, 7/7 mutantes mortos (`validation.md`). Único gap L-001 (AUTH-04 msg) fechado em 034c739. **Feature 100% completa e verificada.**

**✅ CONCLUÍDO:** branch pushada; **PR #5 marcada ready for review** (2026-07-13). Feature `admin-auth` entregue e verificada — aguardando review/merge.

**Fixes de infra do frontend:** polyfill de localStorage no `src/test/setup.ts` (Node 26 tem localStorage nativo quebrado que sombreia o jsdom); ky 2.0.2 usa hooks com objeto `state` (`{request}`/`{response}`) e opção `prefix` (não prefixUrl); seletor de teste do Password via `[data-testid="pwd-field"] input` (evita "password" no seletor, que dispara noSecrets).

**Notas frontend (Phase 6) — padrões já reconhecidos:**
- Gate: `pnpm --filter admin-ui test:unit -- run` (Vitest+jsdom). Test setup: `src/test/setup.ts` (polyfills matchMedia/ResizeObserver).
- **Service** (T18): classe com métodos `static`, `http.get/post(...).json<T>()`, tipos de `@route-bastion/contracts`. Ex.: `src/modules/api-keys/services/api-keys.service.ts`.
- **Store** (T19): setup-style `defineStore("Auth", () => { refs; computed; async fns; return {...} })`. Ex.: `src/modules/admins/stores/admins.store.ts`. Persistir tokens em localStorage (keys sugeridas `rb.accessToken`/`rb.refreshToken`); `hydrate()` lê localStorage + chama `me()`.
- **View spec**: `mount(View, { global: { plugins: [PrimeVue, ToastService], stubs: {...} } })` + `vi.mock` do service. Ex.: `AdminsView.spec.ts`.
- **⚠️ Cuidado com import circular** (T20): `shared/http/client.ts` NÃO deve importar a store/service no topo (ciclo client→store→service→client). Os hooks do ky leem o access token do **localStorage direto**; `beforeRequest` injeta Bearer; `afterResponse` em 401 → refresh via um `authHttp` **sem hooks** (`ky.create({prefix})`) chamando `auth/refresh` → atualiza localStorage → retry 1x (guard via header marcador `x-rb-retry`); se refresh falhar → limpa localStorage + `window.location` p/ `/auth`.
- **Service (T18) usa dois clients**: `authHttp` (bare, sem hooks) para login/logout/set-password/reset (públicos, evitam loop de refresh) e `http` (com hooks) para `/auth/me`. → client.ts deve exportar `http` **e** `authHttp` (fazer isso junto do T20, antes do T18 no código).
- Router (T21): registrar `/auth`, `/forgot-password`, `/auth/set-password`, `/auth/reset-password`; `meta.requiresAuth` em `/dashboard/*`; `beforeEach` guard.
- Env: `VITE_API_URL` (prefixo do ky).

**Notas p/ Phase 4+ (inline):**
- Padrão de commit por task: gate verde → biome --write nos arquivos → `biome-ignore lint/security/noSecrets` nos `this.name`/strings falso-positivas → commit com trailer `Co-Authored-By: Claude Opus 4.8`.
- e2e existentes autenticam via `test/helpers/auth.ts` (`seedAdminAndLogin` → agent com header). AuthModule exporta `AuthService`/`TokenStore`/`SessionStore` (T15/T16 usam).
- T16: `AdminsService.create` deve chamar `AuthService.sendInvite` pós-commit → AdminsModule precisará importar AuthModule (ou expor sendInvite) e o e2e de admins capturar 1 e-mail no FakeEmailSender.
- Env de teste (`setup-env.ts`): já tem JWT/RESEND/REDIS; THROTTLE usa defaults do schema (login limit 5).

**Notas de execução (carregar ao retomar):**
- **Build gate efetivo** = `pnpm -r build` (tsc) verde + biome limpo nos arquivos alterados. Os 12 erros/26 warns do `biome check .` são dívida pré-existente em JSON (fora de escopo) — ignorar.
- vitest unit já exclui `dist`/`.tmp` (ed81d3f) — não precisa mais `rm -rf dist`.
- `CacheModule` é `@Global` mas ainda **não registrado** no graph — T12 deve importá-lo (AppModule/AuthModule) p/ o provider `REDIS` ficar injetável.
- Naming: T5–T7 em `services/{password,token,access-token}.ts` (sem sufixo `.service`), conforme paths do plano.

**Escopo (prioridades):**
- P1: Login + sessão (JWT access+refresh, guards, logout, refresh transparente, 429, `GET /me`) — AUTH-01..13
- P1: Primeiro acesso via convite por e-mail (set-password) — AUTH-14..18
- P2: Recuperação de senha (reset por e-mail) — AUTH-19..22

**Dependências novas a instalar (admin-api):** `@nestjs/jwt`, `argon2`, `@nestjs/throttler`, `@nest-lab/throttler-storage-redis`, `ioredis`, `resend`. Dev/e2e usam `FakeEmailSender` (sem serviço externo). Prod: `RESEND_API_KEY` + domínio verificado no Resend.

**Sem migration de schema:** a tabela `admins` já tem `passwordHash`/`status`/`isPasswordCreationPending`.

**Pendências conhecidas:** `AdminsService.create` precisará disparar `AuthService.sendInvite` (atualizar e2e de admins).
