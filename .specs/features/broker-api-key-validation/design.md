# Broker API Key Validation Design

**Spec**: `.specs/features/broker-api-key-validation/spec.md`
**Context**: `.specs/features/broker-api-key-validation/context.md`
**Status**: Draft

---

## Architecture Overview

The broker gates its optimization routes with a Gin middleware that validates the `RouteBastion-API-Key` header against admin-api (the single key owner) over **gRPC**. admin-api gains a **hybrid HTTP + gRPC** server exposing a `KeyValidationService` (`Validate`, `RecordUsage`). The proto is shared; Go stubs are generated with **buf**, NestJS loads the `.proto` at runtime (`@grpc/proto-loader`, no TS codegen). Caching is deferred — every request does one `Validate` round-trip. Usage tracking (`last_used_at`) runs **asynchronously** off the hot path.

```mermaid
sequenceDiagram
    participant ESS
    participant MW as Broker Middleware
    participant V as KeyValidator (gRPC client)
    participant API as admin-api gRPC (KeyValidationService)
    participant DB as admin DB (api_keys)
    participant U as Usage dispatcher (async)

    ESS->>MW: GET /v1/optimizations/sync + RouteBastion-API-Key
    alt header missing/empty
        MW-->>ESS: 401 (no RPC)
    else fails ^rb_[A-Za-z0-9_-]{43}$
        MW-->>ESS: 401 (no RPC)
    else well-formed
        MW->>V: Validate(token)  [bounded timeout]
        V->>API: Validate(token)
        API->>DB: SELECT by key_hash = sha256(token)
        DB-->>API: row | none
        API-->>V: {status, customerId, apiKeyId}
        alt RPC error / timeout / unreachable
            MW-->>ESS: 503 (fail closed)
        else REVOKED or NOT_FOUND
            MW-->>ESS: 401 (identical body)
        else ACTIVE
            MW->>MW: inject customerId + apiKeyId into ctx
            MW-)U: enqueue RecordUsage(apiKeyId)  [non-blocking]
            MW->>ESS: 200 (handler runs)
            U->>API: RecordUsage(apiKeyId)  [best-effort]
            API->>DB: UPDATE last_used_at = now()
        end
    end
```

---

## Approach (confirmed with user)

Transport was fixed in Specify (gRPC). Two design forks were confirmed:

- **Codegen** → **buf + dynamic NestJS loading**. `buf` generates Go stubs; NestJS runtime-loads the `.proto` (matches the official NestJS gRPC doc). Alternatives (raw protoc; ts-proto static both sides) rejected for more manual/heavier build machinery.
- **gRPC endpoint auth** → **`@Public()` + network trust**. The gRPC controller is exempt from the admin JWT; who-can-call is a deployment-layer concern (network policy / mesh mTLS, per A8). Shared-secret metadata guard and enforced app-layer mTLS are documented as easy future adds.

---

## Code Reuse Analysis

### Existing Components to Leverage

| Component | Location | How to Use |
| --------- | -------- | ---------- |
| `ApiKeyTokenService.hash()` | `apps/admin-api/src/modules/api-keys/api-key-token.ts` | Reuse for `sha256(token)` in the Validate handler — single source of the hash scheme (AD-007) |
| `ApiKeysRepository` (abstract) + Drizzle impl | `apps/admin-api/src/modules/api-keys/api-keys.repository.ts`, `.../infra/database/drizzle/repositories/drizzle-api-keys.repository.ts` | Add `getByKeyHash()` + `touchLastUsed()` following the existing method pattern |
| `apiKeys` table | `apps/admin-api/.../drizzle/tables/api-keys.ts` | `key_hash` (unique), `revoked_at` (null = active), `last_used_at` — already exactly what Validate/RecordUsage need; no migration |
| `@Public()` decorator + `JwtAuthGuard` | `apps/admin-api/src/modules/auth/{decorators/public.decorator.ts,guards/jwt-auth.guard.ts}` | Mark the gRPC controller `@Public()` to opt out of the global guard (AD-005) |
| Fastify bootstrap | `apps/admin-api/src/main.ts` | Add `connectMicroservice` + `startAllMicroservices` before `listen` |
| Broker store "interface + Impl" pattern | notebook `broker-architecture.md`; e.g. sqlc stores | Model `KeyValidator`/`UsageRecorder` as interface + Impl (consistent with broker layering) |
| Gin route group | `apps/broker/pkg/server/http.go:88-98` | Apply the new middleware to the `optimizations` group; health stays outside |
| viper `AppEnvConfig` | `apps/broker/pkg/env/env_config.go` | Add `ADMIN_API_GRPC_ADDR`, `VALIDATE_TIMEOUT_MS` with `mapstructure` tags |
| grpc/protobuf Go libs | `apps/broker/go.mod` (already present, indirect) | Promote to direct deps once stubs import them |

### Integration Points

| System | Integration Method |
| ------ | ------------------ |
| admin-api HTTP app | Same process gains a gRPC listener via hybrid `connectMicroservice` (separate port) |
| admin DB `api_keys` | Read by hash (Validate), timestamp write (RecordUsage) — reuses existing table |
| Broker optimization routes | Gin middleware on the `/v1/optimizations` group |
| Broker ↔ admin-api | New gRPC channel; broker dials `ADMIN_API_GRPC_ADDR` |

---

## Components

### 1. Shared proto (`apps/packages/proto/`)

- **Purpose**: Language-neutral contract for key validation.
- **Location**: `apps/packages/proto/` — `buf.yaml`, `buf.gen.yaml`, `routebastion/keyvalidation/v1/keyvalidation.proto`.
- **Interface** (`package routebastion.keyvalidation.v1`):
  ```proto
  service KeyValidationService {
    rpc Validate(ValidateRequest) returns (ValidateResponse);
    rpc RecordUsage(RecordUsageRequest) returns (RecordUsageResponse);
  }
  enum KeyStatus {
    KEY_STATUS_UNSPECIFIED = 0;
    KEY_STATUS_ACTIVE = 1;
    KEY_STATUS_REVOKED = 2;
    KEY_STATUS_NOT_FOUND = 3;
  }
  message ValidateRequest { string token = 1; }
  message ValidateResponse { KeyStatus status = 1; string customer_id = 2; string api_key_id = 3; }
  message RecordUsageRequest { string api_key_id = 1; }
  message RecordUsageResponse {}
  ```
  `option go_package = "github.com/pietro-swe/RouteBastion/apps/broker/internal/infra/grpc/gen/keyvalidationv1;keyvalidationv1";`
- **Dependencies**: buf toolchain (dev). **Reuses**: nothing (net-new).
- **Note**: status is carried in the response body (not gRPC error codes) so transport errors map cleanly to `503` while REVOKED/NOT_FOUND map to `401`.

### 2. admin-api — `KeyValidationController` (gRPC)

- **Purpose**: Serve `Validate` / `RecordUsage` over gRPC.
- **Location**: `apps/admin-api/src/modules/api-keys/grpc/api-key-validation.controller.ts`
- **Interfaces**:
  - `@GrpcMethod('KeyValidationService', 'Validate') validate(req): ValidateResponse`
  - `@GrpcMethod('KeyValidationService', 'RecordUsage') recordUsage(req): RecordUsageResponse`
- **Dependencies**: `ApiKeyValidationService`. Class-level `@Public()` (AD-005 opt-out) + `@Controller()`.
- **Reuses**: `@Public()`, `@GrpcMethod`.

### 3. admin-api — `ApiKeyValidationService`

- **Purpose**: Business logic for validation and usage recording, kept separate from the customer-scoped CRUD `ApiKeysService`.
- **Location**: `apps/admin-api/src/modules/api-keys/api-key-validation.service.ts`
- **Interfaces**:
  - `validate(token: string): Promise<{ status: KeyStatus; customerId?: string; apiKeyId?: string }>` — `hash = apiKeyToken.hash(token)`; `row = repo.getByKeyHash(hash)`; none → NOT_FOUND; `row.revokedAt` → REVOKED; else ACTIVE + ids.
  - `recordUsage(apiKeyId: string): Promise<void>` — `repo.touchLastUsed(apiKeyId)`.
- **Dependencies**: `ApiKeyTokenService`, `ApiKeysRepository`.

### 4. admin-api — `ApiKeysRepository` additions

- **Location**: `api-keys.repository.ts` (abstract) + `drizzle-api-keys.repository.ts` (impl)
- **Interfaces**:
  - `getByKeyHash(keyHash: string): Promise<{ id: string; customerId: string; revokedAt: Date | null } | null>` — lookup by unique `key_hash`, **not** customer-scoped (validation is global).
  - `touchLastUsed(id: string): Promise<void>` — `UPDATE ... SET last_used_at = now() WHERE id = $1`.
- **Reuses**: existing Drizzle query patterns / `apiKeys` table.

### 5. admin-api — hybrid bootstrap + env

- **Location**: `src/main.ts`, `src/modules/config/env`, `nest-cli.json`, `api-keys.module.ts`
- **Changes**:
  - `main.ts`: `app.connectMicroservice<MicroserviceOptions>({ transport: Transport.GRPC, options: { package: 'routebastion.keyvalidation.v1', protoPath, url: GRPC_URL } })` then `await app.startAllMicroservices()` before `app.listen()`.
  - `env`: add `GRPC_URL` (e.g. `0.0.0.0:5000`) to the Zod/Env schema.
  - `nest-cli.json`: `assets` copies the `.proto` into `dist` so `protoPath = join(__dirname, ...)` resolves after build.
  - `api-keys.module.ts`: register `KeyValidationController` + `ApiKeyValidationService`.
  - deps: `@nestjs/microservices`, `@grpc/grpc-js`, `@grpc/proto-loader`.

### 6. broker — gRPC client (`internal/infra/grpc/`)

- **Purpose**: Dial admin-api, expose the generated client + Close.
- **Location**: `internal/infra/grpc/client.go`; generated stubs `internal/infra/grpc/gen/keyvalidationv1/`
- **Interfaces**: `NewClient(addr string) (keyvalidationv1.KeyValidationServiceClient, io.Closer, error)` using `grpc.NewClient(addr, grpc.WithTransportCredentials(insecure.NewCredentials()))` (network trust).
- **Dependencies**: `google.golang.org/grpc` (promote to direct).

### 7. broker — auth module (`internal/modules/auth/`)

- **`token.go`** — `var apiKeyPattern = regexp.MustCompile("^rb_[A-Za-z0-9_-]{43}$")`; `func IsWellFormed(token string) bool`.
- **`validator.go`** — `type KeyValidator interface { Validate(ctx, token string) (Result, error) }`; `Result{ Status; CustomerID; APIKeyID }`; `Status` enum (Active/Revoked/NotFound). gRPC-backed `Impl` wraps the client and maps `ValidateResponse` → `Result`; RPC/timeout errors are returned as `error` (→ 503). Interface keeps transport swappable (context.md).
- **`usage.go`** — `type UsageRecorder interface { Record(apiKeyID string) }`. Impl = bounded dispatcher: buffered channel (default cap 256) + small worker pool (default 2) calling `client.RecordUsage` with its own short timeout; **drop-on-full** and log-on-error (best-effort, never blocks). `Start()`/`Stop(ctx)` for lifecycle.
- **`context.go`** — typed ctx keys + `SetIdentity` / `CustomerID(ctx)` / `APIKeyID(ctx)` helpers.

### 8. broker — middleware (rewrite `pkg/middlewares/with_api_key.go`)

- **Interface**: `func WithValidAPIKey(v auth.KeyValidator, u auth.UsageRecorder) gin.HandlerFunc`
- **Logic**: read `RouteBastion-API-Key` → empty → 401; `!IsWellFormed` → 401 (no RPC); `ctx, cancel = context.WithTimeout(req, VALIDATE_TIMEOUT)`, `v.Validate` → err → 503; `Revoked|NotFound` → 401 (identical body); `Active` → `auth.SetIdentity(c, customerID, apiKeyID)`, `u.Record(apiKeyID)`, `c.Next()`.

### 9. broker — server + main wiring

- **`pkg/server/http.go`**: `Server` gains `Validator auth.KeyValidator`, `Usage auth.UsageRecorder`; `NewHTTPServer` builds the gRPC client + validator + usage dispatcher from config; `registerRoutes` applies `optimizations.Use(middlewares.WithValidAPIKey(s.Validator, s.Usage))`.
- **`cmd/main.go`**: construct gRPC conn + dispatcher; `Start()` the dispatcher; on graceful shutdown, `Stop` the dispatcher and `Close` the conn.
- **`pkg/env/env_config.go`**: add `ADMIN_API_GRPC_ADDR`, `VALIDATE_TIMEOUT_MS` (+ `.env.example`, `app.env`).

### 10. Cleanup (KEYVAL-17–19)

- **KEYVAL-17**: delete the old `WithValidAPIKey` body (superseded) + remove `GetCustomerByApiKey` from `sql/queries.sql`, regenerate sqlc.
- **KEYVAL-18**: delete `pkg/crypto/` (zero importers) **and its now-dead wiring**: `Server.EncryptionKey`, `config.LoadEncryptionKeyBytes()`, `ENCRYPTION_KEY`/`EncryptionKey(Bytes)` in env (all verified dead once crypto is gone).
- **KEYVAL-19**: **drop the broker-local `api_keys` table** (orphaned — nothing FKs it) via a paired up/down migration + remove its sqlc queries/models. **Retain `customers`** — it is FK'd by `optimizations`, `constraints`, `vehicles`; document the retention.

---

## Data Models

**`ValidationResult` (broker Go)**
```go
type Status int // Active, Revoked, NotFound
type Result struct { Status Status; CustomerID string; APIKeyID string }
```

**admin-api lookup projection**
```typescript
type KeyByHash = { id: string; customerId: string; revokedAt: Date | null } | null
```

`api_keys` (existing, unchanged): `key_hash` unique, `revoked_at` null⇒active, `last_used_at`, `customer_id`.

---

## Error Handling Strategy

| Error Scenario | Handling | Caller sees |
| -------------- | -------- | ----------- |
| Missing/empty header | middleware short-circuits, no RPC | `401` |
| Malformed token (regex fail) | local reject, no RPC | `401` |
| Active token | allow + inject identity + async usage | `200` (handler) |
| Revoked token | RPC returns `REVOKED` | `401` (identical body) |
| Not-found token | RPC returns `NOT_FOUND` | `401` (identical body) |
| admin-api unreachable / RPC error / timeout | fail closed | `503` |
| admin-api DB error during Validate | RPC returns gRPC error → broker treats as unreachable | `503` |
| RecordUsage fails / queue full | logged / dropped, request already returned | no effect |

---

## Risks & Concerns

| Concern | Location (file:line) | Impact | Mitigation |
| ------- | -------------------- | ------ | ---------- |
| `JwtAuthGuard` calls `switchToHttp()` unconditionally | `apps/admin-api/src/modules/auth/guards/jwt-auth.guard.ts:34` | Any non-`@Public` RPC handler would crash (undefined request) | Design marks the gRPC controller `@Public()` (guard returns before line 34). Follow-up: harden guard with `context.getType() !== 'http' → return true`. |
| Proto path resolution after `nest build` | `apps/admin-api` build | gRPC server fails to boot if `.proto` missing from `dist` | nest-cli `assets` copies `.proto` into `dist`; a boot/e2e smoke test asserts the gRPC server starts. |
| No app-layer auth on gRPC endpoint | `KeyValidationController` (new) | Any network-reachable peer can call Validate/RecordUsage | Network policy / mesh mTLS at deploy (A8). Blast radius low: RecordUsage only sets a timestamp; Validate needs a real token to return ACTIVE (tests, can't extract). Shared-secret guard is an easy future add. |
| Per-request round-trip, no cache | broker middleware | Added latency + admin-api load per request; validation outage blocks all traffic (fail-closed) | Bounded timeout; caching is the planned follow-up (deferred by decision); coupling documented. |
| Plaintext token on the wire (A1) | broker→admin-api | Token exposed in transit if channel unencrypted | Internal channel + deployment TLS/mTLS (A8); token is sha256-at-rest; acceptable for internal svc-to-svc. |
| Broker auth path has zero test coverage today | `pkg/middlewares/with_api_key.go` (commented out) | Regressions invisible | Feature adds unit tests (regex, validator mapping, middleware branch table, usage best-effort) + e2e (KEYVAL-13). |

---

## Tech Decisions (only non-obvious ones)

| Decision | Choice | Rationale |
| -------- | ------ | --------- |
| Validation transport | gRPC (hybrid admin-api server) | Confirmed in Specify; honors prior architecture intent |
| Codegen | buf → Go stubs; NestJS dynamic proto-loader (no TS codegen) | Matches official NestJS gRPC doc; buf gives lint/breaking checks; least TS build machinery |
| Proto home | `apps/packages/proto/` | Language-neutral shared area; Go stubs land inside the broker module via `go_package` |
| gRPC endpoint auth | `@Public()` + network/mesh trust | A8 defers channel security to deployment; keeps feature focused |
| RPC result encoding | status enum in response body (not gRPC error codes) | Clean split: REVOKED/NOT_FOUND → 401, transport errors → 503 (fail closed) |
| Usage recording | dedicated `RecordUsage` RPC + bounded async worker (buffered channel, drop-on-full) | A5; keeps `Validate` side-effect-free; guarantees no hot-path latency |
| KEYVAL-19 resolution | drop broker-local `api_keys` (orphaned); retain `customers` (FK'd by optimization tables) | Grounded in `sql/schema.sql` FK audit |

> **Project-level decisions to log to `.specs/STATE.md` on approval:**
> - **AD-009** — broker↔admin-api service-to-service validation is **gRPC**; admin-api runs hybrid HTTP+gRPC; shared proto in `apps/packages/proto/`, **buf** codegen for Go + **dynamic proto-loader** for NestJS.
> - **AD-010** — internal/service-to-service gRPC endpoints are `@Public()` (exempt from the admin JWT guard); caller authZ is enforced at the network/mesh layer, not app-layer, unless a feature states otherwise.
