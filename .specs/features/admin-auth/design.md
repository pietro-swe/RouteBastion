# Admin Auth Design

**Spec**: `.specs/features/admin-auth/spec.md`
**Status**: Approved (2026-07-12 — TTLs aprovados; provedor de e-mail = Resend)

---

## Research Notes (Knowledge Verification Chain)

Verificado via Context7/fonte oficial (não fabricado):
- **`@nestjs/jwt`**: `JwtService.signAsync(payload, { expiresIn, secret })`, `verifyAsync<T>(token, { secret })`. Guard `CanActivate` lê `Authorization: Bearer`, `verifyAsync`, anexa `request.user`. Segredos distintos para access/refresh via `options.secret`.
- **`node-argon2`** (`/ranisalt/node-argon2`): `argon2.hash(pwd, { memoryCost, timeCost, parallelism })` → default **argon2id**, hash PHC self-describing (salt embutido). `argon2.verify(hash, pwd)` timing-safe → boolean. `argon2.needsRehash(hash, params)` para upgrade progressivo.
- **`@nestjs/throttler`**: `ThrottlerModule.forRootAsync({ throttlers, storage, getTracker })`, decorators `@Throttle({default:{limit,ttl:seconds(n)}})` / `@SkipThrottle()`. Guard custom pode sobrescrever `getTracker` (IP+email). 429 automático.
- **`@nest-lab/throttler-storage-redis`**: classe `ThrottlerStorageRedisService`, aceita instância `ioredis`; peer dep `ioredis`. Compartilha a conexão do `infra/cache`.
- **`resend`** (SDK Node): `new Resend(RESEND_API_KEY)` + `resend.emails.send({ from, to, subject, html })` → `{ data, error }` (checar `error`); `from` exige domínio verificado em produção (`onboarding@resend.dev` em dev).
- **Reuso**: `api-keys/api-key-token.ts` → `randomBytes(32).toString("base64url")` + `createHash("sha256")` no armazenamento. Padrão a reusar para tokens de convite/reset/refresh.

---

## Architecture Overview

Módulo `auth` no `admin-api` (espelha o padrão `admins`: controller → service → repository, Result tuples, nestjs-zod) emite **JWT access** (curto, stateless) + **refresh token opaco** (rotativo, stateful no Redis). Um `JwtAuthGuard` global (`APP_GUARD`) protege tudo; `@Public()` libera as rotas de auth. Redis (novo módulo `infra/cache`) guarda sessões de refresh, tokens de convite/reset e o storage do throttler. E-mails (convite/reset) saem por uma porta `EmailSender` (adaptador **Resend** via SDK `resend` em prod; `FakeEmailSender` que captura/loga em dev/e2e). No `admin-ui`, uma store Pinia `Auth` (persistida em localStorage) é a fonte única; hooks do `ky` injetam o Bearer e fazem 401→refresh→retry; um guard global do Vue Router protege `/dashboard/*`.

```mermaid
graph TD
    subgraph admin-ui [Vue]
        LV[LoginView / SetPassword / ResetPassword] --> AS[Pinia Auth store]
        AS --> KY[ky client: beforeRequest Bearer / afterResponse 401→refresh]
        RG[router.beforeEach guard] --> AS
    end
    KY -->|HTTPS JSON| AC[AuthController]
    subgraph admin-api [NestJS/Fastify]
        AC --> ASVC[AuthService]
        GUARD[JwtAuthGuard APP_GUARD + @Public] --> AC
        THR[ThrottlerGuard + Redis storage] --> AC
        ASVC --> JWT[JwtService]
        ASVC --> ARGON[argon2id hash/verify]
        ASVC --> SESS[SessionStore Redis]
        ASVC --> TOKS[TokenStore Redis invite/reset]
        ASVC --> ADMREPO[(admins table Drizzle)]
        ASVC --> MAIL[EmailSender port]
        SESS --> REDIS[(Redis infra/cache)]
        TOKS --> REDIS
        THR --> REDIS
    end
    ADMIN_CREATE[AdminsService.create] -->|sendInvite adminId| ASVC
    MAIL -.->|prod| RS[(Resend API)]
    MAIL -.->|dev/e2e| FK[FakeEmailSender]
```

---

## Code Reuse Analysis

### Existing Components to Leverage

| Component | Location | How to Use |
| --------- | -------- | ---------- |
| Padrão de módulo (controller/service/repository, Result tuples, nestjs-zod, ZodResponse) | `src/modules/admins/*` | Espelhar no módulo `auth`. |
| Token opaco + hash sha256 | `src/modules/api-keys/api-key-token.ts` | Reusar/generalizar para tokens de convite/reset/refresh. |
| Admins repo + tabela (colunas `passwordHash`, `status`, `isPasswordCreationPending`, `statusChangedAt`) | `src/modules/admins/admins.repository.ts`, `.../drizzle/tables/*` | Ler/atualizar credenciais e estado do admin. |
| Env schema Zod | `src/modules/config/env/index.ts` | Adicionar `JWT_*`, TTLs, `RESEND_API_KEY`, `EMAIL_FROM`, `ADMIN_UI_URL` (Redis já presente). |
| Global pipes/filters (ZodValidationPipe, ZodSerializer, ZodExceptionFilter) | `src/app.module.ts` | Reaproveitar; adicionar `AuthModule` + `APP_GUARD`. |
| Exceptions compartilhadas (`AlreadyExistsException` etc.) | `src/shared/exceptions/*` | Novas: `InvalidCredentials`, `TokenInvalidOrExpired`. |
| Contracts Zod compartilhados | `apps/packages/contracts/src/*` | Novo `auth.ts` (login, tokens, set-password, reset, me). |
| ky client | `admin-ui/src/shared/http/client.ts` | Adicionar hooks `beforeRequest`/`afterResponse`. |
| Router + constantes `Login/ForgotPassword` | `admin-ui/src/router/index.ts` | Registrar rotas de auth + guard `beforeEach`. |
| Padrão store/view por módulo | `admin-ui/src/modules/*` | Novo módulo `auth` (views) + store em `shared/stores/auth.ts`. |

### Integration Points

| System | Integration Method |
| ------ | ------------------ |
| Módulo `admins` | `AdminsService.create` chama `AuthService.sendInvite(adminId)` pós-commit (gera token + e-mail). |
| Redis (`infra/cache`) | Novo `CacheModule` provê instância `ioredis` (do env); injetada em SessionStore, TokenStore e no `ThrottlerStorageRedisService`. |
| admin-ui ↔ admin-api | REST JSON; access token no header `Authorization: Bearer`. |
| Resend (prod) | `EmailSender` → adaptador `ResendEmailSender` (SDK `resend`, `RESEND_API_KEY`); dev/e2e usam `FakeEmailSender` (sem envio real). |

---

## Components

### CacheModule (infra)
- **Purpose**: Prover uma conexão `ioredis` compartilhada a partir do env.
- **Location**: `src/modules/infra/cache/` (hoje vazio)
- **Interfaces**: exporta o provider `REDIS` (instância `ioredis`) e um `CacheModule` global.
- **Dependencies**: `ioredis`, `ConfigService<Env>`.
- **Reuses**: env `REDIS_HOST/PORT/PASSWORD`.

### AuthModule / AuthController
- **Purpose**: Endpoints de autenticação.
- **Location**: `src/modules/auth/`
- **Interfaces (REST)** — todas `@Public()` exceto onde indicado, com `@Throttle` onde marcado:
  - `POST /auth/login` (throttled IP+email) → `{ accessToken, refreshToken }`
  - `POST /auth/refresh` → rotaciona → `{ accessToken, refreshToken }`
  - `POST /auth/logout` (auth) → revoga a sessão de refresh
  - `GET /auth/me` (auth) → admin atual (do DB)
  - `POST /auth/set-password` `{ token, password }` → define senha (convite)
  - `POST /auth/invite/resend` (auth) `{ adminId }` → reenvia convite
  - `POST /auth/password-reset/request` (throttled email+IP) `{ email }` → sempre 200
  - `POST /auth/password-reset/confirm` `{ token, password }` → redefine + revoga sessões
- **Dependencies**: `AuthService`, `JwtAuthGuard`, `ThrottlerGuard`.
- **Reuses**: padrão `AdminsController` (ZodResponse, Result tuples → exceptions Nest).

### AuthService
- **Purpose**: Regras de auth (login, refresh/rotação, senha, convite, reset).
- **Location**: `src/modules/auth/auth.service.ts`
- **Interfaces** (Result tuples `[error, output]`):
  - `login(email, password): [Err, TokenPair]`
  - `refresh(refreshToken): [Err, TokenPair]`
  - `logout(refreshToken): [Err, void]`
  - `me(adminId): [Err, Admin]`
  - `setPassword(token, password): [Err, void]`
  - `sendInvite(adminId): [Err, void]`
  - `requestReset(email): [Err, void]` (sempre sucesso externo)
  - `confirmReset(token, password): [Err, void]`
- **Dependencies**: `JwtService`, `argon2`, `SessionStore`, `TokenStore`, `AdminsRepository`, `EmailSender`.

### JwtAuthGuard + @Public + @CurrentAdmin
- **Purpose**: Guard global; valida access token e injeta admin no request; `@Public()` libera; `@CurrentAdmin()` extrai.
- **Location**: `src/modules/auth/guards/`, `.../decorators/`
- **Interfaces**: `canActivate` via `Reflector` (checa `IS_PUBLIC`) + `jwtService.verifyAsync(token, { secret: ACCESS_SECRET })`.
- **Reuses**: registrado como `APP_GUARD` no `AuthModule`.

### SessionStore (Redis) — refresh + rotação + reuse detection
- **Purpose**: Persistir sessões de refresh com rotação e revogação.
- **Location**: `src/modules/auth/services/session.store.ts`
- **Interfaces**:
  - `create(adminId): { refreshToken, familyId }`
  - `rotate(refreshToken): [Err, { refreshToken, adminId }]` (reuse → revoga família)
  - `revoke(refreshToken)` · `revokeAllForAdmin(adminId)`
- **Reuses**: `CacheModule` (ioredis), padrão de token opaco.

### TokenStore (Redis) — convite/reset
- **Purpose**: Tokens single-use de convite/reset, hash no armazenamento, TTL nativo.
- **Location**: `src/modules/auth/services/token.store.ts`
- **Interfaces**: `issue(kind, adminId, ttl): rawToken` · `consume(kind, rawToken): [Err, adminId]` (single-use).
- **Reuses**: `api-key-token.ts` (generalizado).

### EmailSender (port) + adapters
- **Purpose**: Enviar e-mails de convite/reset.
- **Location**: `src/modules/infra/email/`
- **Interfaces**: `send({ to, subject, html }): Promise<void>`; templates `inviteEmail(url)`, `resetEmail(url)`.
- **Adapters**: `ResendEmailSender` (SDK `resend` → `resend.emails.send({from,to,subject,html})`, trata `{ data, error }`) em prod; `FakeEmailSender` (captura em memória/log) em dev/e2e — selecionado por env.
- **Dependencies**: `resend`, env `RESEND_API_KEY`, `EMAIL_FROM`, `ADMIN_UI_URL`.

### Frontend: Auth store / ky hooks / router guard / views
- **Auth store** `admin-ui/src/shared/stores/auth.ts`: state `{ admin, accessToken, refreshToken }` persistido em localStorage; actions `login/logout/refresh/hydrate/setPassword/requestReset/confirmReset`; getter `isAuthenticated`.
- **ky hooks** `admin-ui/src/shared/http/client.ts`: `beforeRequest` injeta `Authorization: Bearer`; `afterResponse` em 401 → tenta `refresh` 1x → repete a request; se falhar → limpa store → `/auth`.
- **Router guard** `router/index.ts`: `beforeEach` — rota `meta.requiresAuth` sem sessão → `/auth`; rota de auth com sessão → `/dashboard`. Registrar `/auth` (Login), `/forgot-password`, `/auth/set-password`, `/auth/reset-password`.
- **Views** `admin-ui/src/modules/auth/views/`: `LoginView`, `ForgotPasswordView`, `SetPasswordView`, `ResetPasswordView` (PrimeVue Forms + Zod).

### Contracts
- **Location**: `apps/packages/contracts/src/auth.ts`
- Schemas: `loginInput {email,password}`, `tokenPair {accessToken,refreshToken}`, `setPasswordInput {token,password}`, `requestResetInput {email}`, `confirmResetInput {token,password}`, `meOutput` (subset de admin). `passwordSchema` (min 12) reusado por set-password/reset.

---

## Data Models

### JWT access payload
```typescript
interface AccessTokenClaims {
  sub: string;      // adminId
  email: string;
  iat: number;
  exp: number;      // ~15m
}
```

### Redis — sessão de refresh (rotação + reuse detection)
```
authrt:<sha256(refreshToken)>   -> familyId            EX=idleTTL
authsess:<familyId>             -> { adminId, currentHash, absoluteExpiresAt }  EX=idleTTL
authadmin:<adminId>             -> SET<familyId>        (para revoke-all no reset)
```
- **rotate**: hash do token → `authrt:` → familyId → sessão. Se `hash != currentHash` → **reuse** → deleta família (revoga). Senão emite novo token, atualiza `currentHash`/índices, estende `EX` (sliding) até `absoluteExpiresAt`.

### Redis — tokens de convite/reset
```
authtok:invite:<sha256(token)> -> adminId   EX=inviteTTL   (single-use: DEL no consume)
authtok:reset:<sha256(token)>  -> adminId   EX=resetTTL
```

### Admins (existente — sem migration de schema)
Reusa `passwordHash`, `status` (`ACTIVE`/`BLOCKED`), `isPasswordCreationPending`, `statusChangedAt`. Set-password: grava `passwordHash` (argon2id), `isPasswordCreationPending=false`.

---

## Error Handling Strategy

| Cenário | Tratamento | Impacto no usuário |
| ------- | ---------- | ------------------ |
| Credenciais inválidas | `InvalidCredentials` → 401 genérico | "E-mail ou senha inválidos" (sem enumeração) |
| Admin `BLOCKED` | 403 (login e refresh reavaliam status) | "Conta bloqueada" |
| Admin com senha pendente loga | 401 direcionando ao convite | "Use o link de convite para definir sua senha" |
| Rate limit excedido | Throttler → 429 | "Muitas tentativas, tente mais tarde" |
| Access token expirado | 401 → ky faz refresh transparente | Nenhum (renovação silenciosa) |
| Refresh inválido/expirado/reuse | 401 + revogação da família | Redirect para `/auth` |
| Token convite/reset inválido/usado | `TokenInvalidOrExpired` → 400/410 | Mensagem clara + opção de reenvio |
| Senha fora da política | ZodValidationPipe → 400 | Erro de validação com a regra |
| Falha de envio de e-mail | Admin/reset persistem; erro logado; reenvio disponível | Admin criado; convite reenviável |
| Redis indisponível | 503 em login/refresh; access tokens vigentes seguem válidos ~15m | Degradação controlada |

---

## Risks & Concerns

| Concern | Location | Impact | Mitigation |
| ------- | -------- | ------ | ---------- |
| `AdminsService.create` hoje não emite convite (código testado muda) | `src/modules/admins/admins.service.ts` | Onboarding quebra se create não disparar convite | `create` chama `AuthService.sendInvite` pós-commit via interface estreita; atualizar e2e de admins |
| Tokens em **localStorage** (escolha do usuário) expostos a XSS | `admin-ui` | Roubo de token via XSS | Access TTL curto (~15m) + rotação/reuse-detection do refresh + header CSP + escaping Vue |
| `infra/cache` é **net-new**; Redis vira dependência de login/refresh | `src/modules/infra/cache/` | Redis fora → login/refresh indisponíveis | Health check; 503 explícito; access tokens vigentes seguem ~15m |
| Admin `BLOCKED` mantém acesso até o access token expirar (sem checagem por request) | guard | Janela ≤15m pós-bloqueio | Documentado; refresh reavalia status; denylist futura se necessário |
| Nenhum teste de auth existe (greenfield) | — | Regressões silenciosas | TDD por task, ancorado nos AC da spec |
| Segredos (`JWT_SECRET`, `SMTP_*`) no env | `config/env` | Vazamento se logado | Validação no schema; nunca logar segredos/tokens |
| Reuse-detection de refresh tem corrida (rotação concorrente) | SessionStore | Falso positivo revoga sessão legítima | Operações Redis atômicas (Lua/`MULTI`); janela de tolerância mínima; documentado como aceitável |

---

## Tech Decisions

| Decision | Choice | Rationale |
| -------- | ------ | --------- |
| Stack JWT | `@nestjs/jwt` + guard próprio (sem Passport) | Enxuto; casa com o estilo do admin-api (escolha do usuário) |
| Hash de senha | `argon2id` (`node-argon2`) | Recomendação OWASP; PHC self-describing |
| Rate limiting | `@nestjs/throttler` + `@nest-lab/throttler-storage-redis` | Nativo NestJS + storage compartilhado (escolha do usuário) — **não** `@fastify/rate-limit` |
| Storage efêmero de auth | Redis (`infra/cache` novo, ioredis) | Sessions/tokens/throttler com TTL/revogação nativos; conexão compartilhada |
| Tokens opacos (convite/reset/refresh) | `randomBytes(32).base64url` + `sha256` no armazenamento | Reusa `api-key-token.ts` |
| E-mail | Porta `EmailSender`; adaptador **Resend** (SDK) em prod, `FakeEmailSender` em dev/e2e | DX simples, baixo volume (convites/resets) cabe no free tier; provedor trocável pela porta |
| Storage do cliente | localStorage | Persistência entre reloads (escolha do usuário) |

> **Project-level decisions:** promovidas a `AD-NNN` em `.specs/STATE.md`.

---

## Open Design Questions

- Valores default de TTL (access 15m; refresh idle ~7d, absoluto ~30d; convite 72h; reset 1h) — **aprovados**. Vão para env-config, ajustáveis sem recompilar.
- Provedor de e-mail: **Resend** (decidido). Domínio de envio precisa ser verificado no Resend antes de produção; em dev usa-se `FakeEmailSender`.
