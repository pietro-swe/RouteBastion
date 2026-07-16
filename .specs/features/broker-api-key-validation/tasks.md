# Broker API Key Validation Tasks

## Execution Protocol (MANDATORY -- do not skip)

Implement these tasks with the `tlc-spec-driven` skill: **activate it by name and follow its Execute flow and Critical Rules.** Do not search for skill files by filesystem path. The skill is the source of truth for the full flow (per-task cycle, sub-agent delegation, adequacy review, Verifier, discrimination sensor).

**If the skill cannot be activated, STOP and tell the user — do not proceed without it.**

---

**Design**: `.specs/features/broker-api-key-validation/design.md`
**Status**: Approved — Execute in progress (inline, no sub-agents; user directive 2026-07-16)

---

## Test Coverage Matrix

> Generated from codebase, project guidelines, and spec — confirm before Execute. Guidelines found: **none dedicated** — sampled `apps/admin-api/vitest.config.ts` (unit) + `vitest.e2e.config.ts` (e2e, `fileParallelism:false`, testcontainers via `test/e2e/global-setup.ts`), existing unit specs (`api-keys.service.spec.ts` — mocked repos) and e2e (`test/api-keys.e2e-spec.ts` — real DB). **Broker has zero Go tests today** → Go stdlib `go test` convention applied (strong defaults). E2E strategy = **pragmatic split** (user-confirmed 2026-07-16): each boundary exercised over its real transport, no cross-process harness.

| Code Layer | Required Test Type | Coverage Expectation | Location Pattern | Run Command |
| ---------- | ------------------ | -------------------- | ---------------- | ----------- |
| admin-api validation service (domain logic) | unit | All branches; 1:1 to KEYVAL-10/16; NOT_FOUND / REVOKED / ACTIVE+ids / recordUsage-delegates | `apps/admin-api/src/modules/api-keys/*.spec.ts` | `pnpm --filter admin-api test` |
| admin-api gRPC controller + hybrid bootstrap | e2e | Real `@grpc/grpc-js` client vs. booted microservice: Validate ACTIVE/REVOKED/NOT_FOUND + identity fields; RecordUsage advances `last_used_at`; server boots hybrid | `apps/admin-api/test/*.e2e-spec.ts` | `pnpm --filter admin-api test:e2e` |
| admin-api repository (Drizzle) | e2e | `getByKeyHash` / `touchLastUsed` query paths proven via the gRPC e2e (repo layer has no standalone tests in this repo — `drizzle-*.repository.ts` covered by e2e) | `apps/admin-api/test/*.e2e-spec.ts` | `pnpm --filter admin-api test:e2e` |
| broker auth logic (`token`, `validator`, `usage`) | unit | All branches; 1:1 to ACs; regex accept/reject table (KEYVAL-01/02), status mapping ACTIVE/REVOKED/NOT_FOUND/transport-error (KEYVAL-03..07), dispatcher drop-on-full + non-block + best-effort (KEYVAL-14/15) | `apps/broker/internal/modules/auth/*_test.go` | `cd apps/broker && go test ./...` |
| broker middleware (`with_api_key.go`) | e2e (Go `httptest`) | Full branch table via in-process fake validator/recorder: missing/malformed→401 (no RPC), active→200 + identity in ctx + next runs, revoked/not-found→401 identical, validator error→503, failure→next never runs (KEYVAL-01..09,13) | `apps/broker/pkg/middlewares/*_test.go` | `cd apps/broker && go test ./...` |
| broker server routing (`http.go` `registerRoutes`) | e2e (Go `httptest`) | Real router w/ injected fake validator: `/health` public (no key), `/v1/optimizations/*` gated; suite green (KEYVAL-12/13) | `apps/broker/pkg/server/*_test.go` | `cd apps/broker && go test ./...` |
| proto + buf config | none | build gate — `buf lint` + `buf build` clean | `apps/packages/proto/**` | `cd apps/packages/proto && buf lint && buf build` |
| generated Go stubs | none | build gate — `go build ./...` compiles | `apps/broker/internal/infra/grpc/gen/**` | `cd apps/broker && go build ./...` |
| broker main/env/gRPC-client wiring | none | build gate — `go build ./... && go vet ./...` (real dial deferred to deploy/`verify` per pragmatic split) | `apps/broker/{cmd,pkg/env,internal/infra/grpc/client.go}` | `cd apps/broker && go build ./... && go vet ./...` |
| admin-api env/main bootstrap config | none | behavior proven by the gRPC e2e; `pnpm --filter admin-api build` clean | `apps/admin-api/src/main.ts`, env schema, `nest-cli.json` | `pnpm --filter admin-api build` |
| cleanup (migration / dead-code removal) | none | build gate — no refs (`grep`/build), `go build ./... && go vet ./...`, migration applies on fresh DB | `apps/broker/{pkg/crypto,sql,pkg/env,pkg/server,cmd}` | `cd apps/broker && go build ./... && go vet ./...` |

## Parallelism Assessment

> Generated from codebase — confirm before Execute.

| Test Type | Parallel-Safe? | Isolation Model | Evidence |
| --------- | -------------- | --------------- | -------- |
| admin-api unit (vitest) | Yes | Mocked repositories, no shared backing store | `api-keys.service.spec.ts` mocks the repo; `vitest.config.ts` has no serialization |
| admin-api e2e (vitest) | No | Shared Postgres/Redis testcontainers; `TRUNCATE` in `beforeEach` | `vitest.e2e.config.ts` `fileParallelism:false`; `test/api-keys.e2e-spec.ts:55` truncates; `test/e2e/global-setup.ts` shares one container |
| broker unit (`go test`) | Yes | Pure functions + fakes, no shared state | Net-new; no DB, no globals |
| broker `httptest` e2e | Yes | In-process `httptest` + fake validator/recorder; no DB, no admin-api | Net-new; no external deps |

> `[P]` within a phase means **order-free relative to other tasks in that phase**. The admin-api e2e's non-parallel-safety only forbids two admin-api e2e runs executing concurrently — which never happens here (≤1 admin-api e2e task per phase). Cross-app `[P]` pairs (e.g. a Go task alongside an admin-api task) share no runner or state.

## Gate Check Commands

> Generated from codebase — confirm before Execute. Run the gate(s) for the app(s) the task touches.

| Gate Level | When to Use | Command |
| ---------- | ----------- | ------- |
| Quick | After tasks with unit tests only | admin-api: `pnpm --filter admin-api test` · broker: `cd apps/broker && go test ./...` |
| Full | After tasks with e2e tests | admin-api: `pnpm --filter admin-api test && pnpm --filter admin-api test:e2e` · broker: `cd apps/broker && go test ./... && go vet ./...` |
| Build | After phase completion or config/generated/cleanup-only tasks | proto: `cd apps/packages/proto && buf lint && buf build` · broker: `cd apps/broker && go build ./... && go vet ./...` · admin-api: `pnpm --filter admin-api build && ./node_modules/.bin/biome check apps/admin-api/src` · root: `pnpm -r build` |

> **Biome note** (project gotcha): use `./node_modules/.bin/biome` from the repo root — `pnpm exec biome` crashes. Go formatting via `gofmt`/`go vet`.

---

## Execution Plan

### Phase 1: Shared contract & codegen (Sequential)

```
T1 → T2
```

### Phase 2: admin-api Validate over gRPC — P1 (Sequential)

```
T1 ─┐
    ├→ T4
T3 ─┘
```

### Phase 3: Broker validation middleware — P1

```
T5 [P] ─┐
        ├→ T7 → T8
T6 [P] ─┘        ↑
T2 ─────────────┘
```

### Phase 4: Best-effort usage tracking — P2

```
T4 → T9 [P] ─┐
             ├→ T11
T2 → T10 [P]─┘
T7, T8 ──────┘
```

### Phase 5: Retire dead artifacts — P2

```
T12 [P] → T14
T13 [P]
```

---

## Task Breakdown

### T1: Create shared proto + buf config ✅ Done (ac3ac38)

**What**: Author the language-neutral key-validation contract and buf toolchain config.
**Where**: `apps/packages/proto/buf.yaml`, `apps/packages/proto/buf.gen.yaml`, `apps/packages/proto/routebastion/keyvalidation/v1/keyvalidation.proto`
**Depends on**: None
**Reuses**: nothing (net-new); `go_package` targets the broker module path
**Requirement**: KEYVAL-10, KEYVAL-11 (contract shape); enables all

**Tools**:
- MCP: `context7` (buf `buf.yaml`/`buf.gen.yaml` v2 schema, remote plugins)
- Skill: `tlc-spec-driven`

**Done when**:
- [ ] `keyvalidation.proto` defines `package routebastion.keyvalidation.v1`, `KeyValidationService{Validate, RecordUsage}`, `KeyStatus` enum (UNSPECIFIED/ACTIVE/REVOKED/NOT_FOUND), request/response messages, and `option go_package = ".../internal/infra/grpc/gen/keyvalidationv1;keyvalidationv1"` exactly as design §1
- [ ] `buf.gen.yaml` uses **remote** plugins (`buf.build/protocolbuffers/go`, `buf.build/grpc/go`) so no local `protoc-gen-*` install is needed
- [ ] Gate passes: `cd apps/packages/proto && buf lint && buf build`

**Tests**: none
**Gate**: build

**Commit**: `feat(proto): add key-validation gRPC contract + buf config`

---

### T2: Generate Go stubs into broker + promote gRPC deps ✅ Done

**What**: Run buf codegen into the broker and make gRPC/protobuf direct dependencies.
**Where**: `apps/broker/internal/infra/grpc/gen/keyvalidationv1/` (generated), `apps/broker/go.mod`/`go.sum`
**Depends on**: T1
**Reuses**: existing indirect `google.golang.org/grpc@v1.80.0`, `google.golang.org/protobuf@v1.36.11` in `go.mod`
**Requirement**: KEYVAL-10 (enables broker↔admin-api client)

**Tools**:
- MCP: `context7` (buf generate, grpc-go module usage)
- Skill: `tlc-spec-driven`

**Done when**:
- [ ] `buf generate` (run from `apps/packages/proto`) emits `*.pb.go` + `*_grpc.pb.go` under `internal/infra/grpc/gen/keyvalidationv1/`
- [ ] `grpc` + `protobuf` promoted from `// indirect` to direct in `go.mod` (via `go mod tidy` after a real import); generated files committed
- [ ] Gate passes: `cd apps/broker && go build ./... && go vet ./...`

**Tests**: none
**Gate**: build

**Commit**: `feat(broker): generate key-validation gRPC stubs`

---

### T3: admin-api `ApiKeyValidationService` + repository lookups ✅ Done

**What**: Domain logic that maps a token to `{status, customerId, apiKeyId}`, plus the two repository methods it needs.
**Where**: `apps/admin-api/src/modules/api-keys/api-key-validation.service.ts` (new), `apps/admin-api/src/modules/api-keys/api-keys.repository.ts` (abstract, add methods), `apps/admin-api/src/modules/infra/database/drizzle/repositories/drizzle-api-keys.repository.ts` (impl), `api-key-validation.service.spec.ts` (new)
**Depends on**: None (pure TS over the existing `api_keys` table)
**Reuses**: `ApiKeyTokenService.hash()` (`api-key-token.ts`, AD-007); existing Drizzle query patterns; `apiKeys` table (no migration)
**Requirement**: KEYVAL-10

**Tools**:
- MCP: NONE
- Skill: `tlc-spec-driven`

**Done when**:
- [ ] `validate(token)` = `hash → getByKeyHash`; no row → `NOT_FOUND`; `revokedAt != null` → `REVOKED`; else `ACTIVE` + `{customerId, apiKeyId}`
- [ ] `recordUsage(apiKeyId)` delegates to `touchLastUsed(id)`
- [ ] `getByKeyHash(keyHash)` (global, **not** customer-scoped) + `touchLastUsed(id)` added to abstract repo + Drizzle impl
- [ ] Unit tests: NOT_FOUND, REVOKED (revoked row never returns ACTIVE), ACTIVE+ids, recordUsage-delegates — mocked repo, 1:1 to KEYVAL-10
- [ ] Gate passes: `pnpm --filter admin-api test` (expect +4 tests)

**Tests**: unit
**Gate**: quick

**Commit**: `feat(api-keys): add key-validation service + hash lookup repo methods`

---

### T4: admin-api gRPC controller + hybrid bootstrap + gRPC e2e ✅ Done

**What**: Expose `Validate` over gRPC and boot admin-api as a hybrid HTTP+gRPC server; prove it end-to-end with a real gRPC client.
**Where**: `apps/admin-api/src/modules/api-keys/grpc/api-key-validation.controller.ts` (new), `api-keys.module.ts` (register), `src/main.ts` (hybrid), env schema (`GRPC_URL`), `nest-cli.json` (copy `.proto` into `dist`), `apps/admin-api/test/key-validation.e2e-spec.ts` (new)
**Depends on**: T1 (proto path), T3 (service)
**Reuses**: `@Public()` + `JwtAuthGuard` (AD-005/AD-010); Fastify bootstrap in `main.ts`; e2e harness `test/e2e/global-setup.ts` + `seedAdminAndLogin`/direct DB seed
**Requirement**: KEYVAL-10, KEYVAL-11, KEYVAL-13 (admin-api half)

**Tools**:
- MCP: `context7` (NestJS `connectMicroservice`/`startAllMicroservices`, `Transport.GRPC`, `@grpc/proto-loader`, `nest-cli` assets)
- Skill: `tlc-spec-driven`

**Done when**:
- [ ] `@Controller()` + class-level `@Public()`; `@GrpcMethod('KeyValidationService','Validate')` delegating to `ApiKeyValidationService`
- [ ] `main.ts` calls `connectMicroservice({transport:GRPC, options:{package, protoPath, url:GRPC_URL}})` + `await app.startAllMicroservices()` before `listen`; `GRPC_URL` added to the env schema; `nest-cli.json` `assets` copies the `.proto` into `dist` (verified `protoPath` resolves post-build)
- [ ] e2e boots the app + microservice, dials with a real `@grpc/grpc-js` client, and asserts: ACTIVE (+ correct `customerId`/`apiKeyId`), REVOKED, NOT_FOUND against seeded keys; hybrid server exposes HTTP too
- [ ] Gate passes: `pnpm --filter admin-api test && pnpm --filter admin-api test:e2e` (expect +3 e2e); `pnpm --filter admin-api build` clean
- [ ] Test count: prior admin-api suite still green (no silent deletions)

**Tests**: e2e
**Gate**: full

**Commit**: `feat(api-keys): expose Validate over hybrid gRPC server`

---

### T5: broker token format check (`token.go`) [P] ✅ Done

**What**: Local, network-free well-formedness check for `rb_`-prefixed tokens.
**Where**: `apps/broker/internal/modules/auth/token.go` (new), `token_test.go` (new)
**Depends on**: None
**Reuses**: regex derived in spec A2
**Requirement**: KEYVAL-01, KEYVAL-02

**Tools**:
- MCP: NONE
- Skill: `tlc-spec-driven`

**Done when**:
- [ ] `var apiKeyPattern = regexp.MustCompile("^rb_[A-Za-z0-9_-]{43}$")`; `func IsWellFormed(token string) bool`
- [ ] Table-driven unit tests: valid token; empty; wrong prefix; too short/long; illegal chars (`+`,`/`,`=`,space); leading/trailing whitespace rejected (as-is, per A3)
- [ ] Gate passes: `cd apps/broker && go test ./...` (expect +1 test func, ≥7 cases)

**Tests**: unit
**Gate**: quick

**Commit**: `feat(broker): add api-key format check`

---

### T6: broker `KeyValidator` + identity context (`validator.go`, `context.go`) [P] ✅ Done

**What**: gRPC-backed validator that maps `ValidateResponse` → typed `Result`, and typed request-context helpers for identity.
**Where**: `apps/broker/internal/modules/auth/validator.go` (new), `apps/broker/internal/modules/auth/context.go` (new), `validator_test.go` (new)
**Depends on**: T2 (generated `KeyValidationServiceClient` type)
**Reuses**: broker "interface + Impl" store pattern (notebook `broker-architecture.md`)
**Requirement**: KEYVAL-03, KEYVAL-04, KEYVAL-05, KEYVAL-06, KEYVAL-07, KEYVAL-08

**Tools**:
- MCP: `context7` (grpc-go client call + error/`status` handling)
- Skill: `tlc-spec-driven`

**Done when**:
- [ ] `type KeyValidator interface { Validate(ctx, token string) (Result, error) }`; `Result{Status; CustomerID; APIKeyID}`; `Status` enum (Active/Revoked/NotFound)
- [ ] gRPC `Impl` wraps the client: ACTIVE→`{Active,ids}`, REVOKED→`{Revoked}`, NOT_FOUND→`{NotFound}`, UNSPECIFIED→**error**, transport error/timeout→**error** (surfaces to 503)
- [ ] `context.go`: typed keys + `SetIdentity(c, customerID, apiKeyID)` / `CustomerID(ctx)` / `APIKeyID(ctx)`
- [ ] Unit tests with a fake `KeyValidationServiceClient`: each status mapping + transport-error→error + UNSPECIFIED→error; context set/get round-trip
- [ ] Gate passes: `cd apps/broker && go test ./...` (expect +6 cases)

**Tests**: unit
**Gate**: quick

**Commit**: `feat(broker): add gRPC key validator + identity context`

---

### T7: broker middleware rewrite (`with_api_key.go`) ✅ Done

**What**: Replace the dead middleware with the validation branch table over `KeyValidator`.
**Where**: `apps/broker/pkg/middlewares/with_api_key.go` (rewrite), `with_api_key_test.go` (new)
**Depends on**: T5, T6
**Reuses**: `auth.IsWellFormed`, `auth.KeyValidator`, `auth.SetIdentity`; Gin `HandlerFunc`
**Requirement**: KEYVAL-01, KEYVAL-02, KEYVAL-03, KEYVAL-04, KEYVAL-05, KEYVAL-06, KEYVAL-07, KEYVAL-08, KEYVAL-09, KEYVAL-13

**Tools**:
- MCP: NONE
- Skill: `tlc-spec-driven`

**Done when**:
- [ ] `func WithValidAPIKey(v auth.KeyValidator) gin.HandlerFunc`: read `RouteBastion-API-Key` → empty→`401`; `!IsWellFormed`→`401` (assert validator **not** called); `ctx,cancel = WithTimeout(req, VALIDATE_TIMEOUT)`; `v.Validate` err→`503`; Revoked|NotFound→`401` (identical body); Active→`SetIdentity` + `c.Next()`
- [ ] `httptest` e2e with a fake validator + probe next-handler: missing→401, malformed→401 (no RPC), active→200 + identity readable + next ran, revoked→401, not-found→401 (identical body asserted), error→503, every failure → next never ran
- [ ] Gate passes: `cd apps/broker && go test ./... && go vet ./...` (expect +7 cases)

**Tests**: e2e
**Gate**: full

**Commit**: `feat(broker): validate api keys via gRPC in optimization middleware`

---

### T8: broker server + main wiring + env ✅ Done

**What**: Inject the validator into the server, apply the middleware to the optimization group only, dial admin-api, and add config.
**Where**: `apps/broker/pkg/server/http.go` (Server fields + `NewHTTPServer` + `registerRoutes`), `apps/broker/internal/infra/grpc/client.go` (new `NewClient`), `apps/broker/cmd/main.go` (build client, graceful `Close`), `apps/broker/pkg/env/env_config.go` (+`ADMIN_API_GRPC_ADDR`, `VALIDATE_TIMEOUT_MS`), `apps/broker/app.env` + `.env.example`, `apps/broker/pkg/server/http_test.go` (new)
**Depends on**: T2, T6, T7
**Reuses**: existing `registerRoutes` group at `http.go:88`; viper `AppEnvConfig`; `grpc.NewClient(addr, insecure)`
**Requirement**: KEYVAL-07 (timeout), KEYVAL-12, KEYVAL-13

**Tools**:
- MCP: `context7` (grpc-go `grpc.NewClient` + `insecure` credentials)
- Skill: `tlc-spec-driven`

**Done when**:
- [ ] `Server` gains `Validator auth.KeyValidator`; `NewHTTPServer` builds the gRPC client + validator from config; `registerRoutes` applies `optimizations.Use(middlewares.WithValidAPIKey(s.Validator))`; `/health` stays outside the group
- [ ] `internal/infra/grpc/client.go` `NewClient(addr) (keyvalidationv1.KeyValidationServiceClient, io.Closer, error)`; `main.go` constructs it and `Close`s on graceful shutdown
- [ ] `ADMIN_API_GRPC_ADDR`, `VALIDATE_TIMEOUT_MS` added with `mapstructure` tags + `.env.example`/`app.env`
- [ ] `httptest` e2e against the **real** `registerRoutes()` with an injected fake validator: `GET /health`→200 with no key (public); `/v1/optimizations/sync` without a valid key→401; with an active fake→200
- [ ] Gate passes: `cd apps/broker && go test ./... && go vet ./... && go build ./...` (expect +2 cases)

**Tests**: e2e
**Gate**: full

**Commit**: `feat(broker): wire gRPC validator into server + optimization routes`

---

### T9: admin-api `RecordUsage` (service + controller + e2e) [P] ✅ Done

**What**: Add the usage-recording RPC end and prove it advances `last_used_at`.
**Where**: `api-key-validation.service.ts` (`recordUsage` already stubbed in T3 — ensure impl), `api-key-validation.controller.ts` (add `@GrpcMethod('KeyValidationService','RecordUsage')`), `test/key-validation.e2e-spec.ts` (extend), `api-key-validation.service.spec.ts` (extend)
**Depends on**: T4
**Reuses**: `touchLastUsed` (T3); the gRPC e2e harness (T4)
**Requirement**: KEYVAL-16

**Tools**:
- MCP: NONE
- Skill: `tlc-spec-driven`

**Done when**:
- [ ] `RecordUsage` `@GrpcMethod` delegates to `service.recordUsage(apiKeyId)` → `touchLastUsed`
- [ ] Unit: `recordUsage` delegates to `touchLastUsed` with the given id
- [ ] e2e: after `RecordUsage`, the seeded key's `last_used_at` advanced from null/prior value
- [ ] Gate passes: `pnpm --filter admin-api test && pnpm --filter admin-api test:e2e` (expect +1 unit, +1 e2e)

**Tests**: e2e
**Gate**: full

**Commit**: `feat(api-keys): record key usage over gRPC`

---

### T10: broker async usage dispatcher (`usage.go`) [P] ✅ Done

**What**: Bounded, non-blocking, best-effort usage recorder.
**Where**: `apps/broker/internal/modules/auth/usage.go` (new), `usage_test.go` (new)
**Depends on**: T2 (generated client)
**Reuses**: broker interface+Impl pattern
**Requirement**: KEYVAL-14, KEYVAL-15

**Tools**:
- MCP: NONE
- Skill: `tlc-spec-driven`

**Done when**:
- [ ] `type UsageRecorder interface { Record(apiKeyID string) }`; Impl = buffered channel (default cap 256) + worker pool (default 2) calling `client.RecordUsage` with its own short timeout; `Start()` / `Stop(ctx)`
- [ ] `Record` never blocks: drop-on-full (channel full → drop + log); RPC error → log, no panic, no effect on caller
- [ ] Unit: Record enqueues + worker calls fake client; full-buffer drops without blocking; RPC error logged, best-effort (no propagation)
- [ ] Gate passes: `cd apps/broker && go test ./...` (expect +3 cases)

**Tests**: unit
**Gate**: quick

**Commit**: `feat(broker): add best-effort async usage recorder`

---

### T11: wire usage into middleware + server/main ✅ Done

**What**: Fire the async usage record on successful validation and manage the dispatcher lifecycle.
**Where**: `pkg/middlewares/with_api_key.go` (accept `UsageRecorder`, call on Active), `with_api_key_test.go` (extend), `pkg/server/http.go` (build + hold dispatcher), `cmd/main.go` (`Start`/`Stop` lifecycle)
**Depends on**: T7, T8, T9, T10
**Reuses**: `auth.UsageRecorder` (T10); middleware (T7); server wiring (T8)
**Requirement**: KEYVAL-14

**Tools**:
- MCP: NONE
- Skill: `tlc-spec-driven`

**Done when**:
- [ ] `WithValidAPIKey(v auth.KeyValidator, u auth.UsageRecorder)`: on Active, `u.Record(apiKeyID)` then `c.Next()`; never blocks the request
- [ ] `http.go` builds the dispatcher from config + client; `main.go` `Start()`s it and `Stop`s on graceful shutdown before closing the conn
- [ ] Middleware e2e extended: active → fake recorder's `Record` invoked with the resolved `apiKeyId`; failure paths → never invoked
- [ ] Gate passes: `cd apps/broker && go test ./... && go vet ./... && go build ./...` (expect +2 cases)

**Tests**: e2e
**Gate**: full

**Commit**: `feat(broker): dispatch async usage on successful validation`

---

### T12: remove old middleware remnants + `GetCustomerByApiKey` [P] ✅ Done

**What**: Retire the superseded local key-check query and regenerate sqlc.
**Where**: `apps/broker/sql/queries.sql` (remove `GetCustomerByApiKey`), sqlc-generated files (regenerate), any leftover dead references
**Depends on**: T8 (middleware no longer uses local DB lookup)
**Reuses**: existing `sqlc.yml`
**Requirement**: KEYVAL-17

**Tools**:
- MCP: NONE
- Skill: `tlc-spec-driven`

**Done when**:
- [ ] `GetCustomerByApiKey` removed from `queries.sql`; `sqlc generate` re-run; generated method gone
- [ ] `grep` shows zero references to the removed symbol
- [ ] Gate passes: `cd apps/broker && go build ./... && go vet ./...`

**Tests**: none
**Gate**: build

**Commit**: `refactor(broker): drop dead local api-key lookup query`

---

### T13: delete `pkg/crypto` + dead encryption-key wiring [P] ✅ Done

**What**: Remove the unused AES crypto package and its now-orphaned config/plumbing.
**Where**: `apps/broker/pkg/crypto/` (delete), `pkg/env/env_config.go` (`EncryptionKey`/`EncryptionKeyBytes`/`LoadEncryptionKeyBytes`), `cmd/main.go` (`LoadEncryptionKeyBytes()` call), `pkg/server/http.go` (`Server.EncryptionKey`, `config.EncryptionKeyBytes` use), `app.env`/`.env.example` (`ENCRYPTION_KEY`)
**Depends on**: T8 (server struct finalized)
**Reuses**: n/a (deletion)
**Requirement**: KEYVAL-18

**Tools**:
- MCP: NONE
- Skill: `tlc-spec-driven`

**Done when**:
- [ ] `pkg/crypto/` deleted; `grep` confirms zero importers
- [ ] `EncryptionKey`/`EncryptionKeyBytes`/`LoadEncryptionKeyBytes` + `Server.EncryptionKey` + `ENCRYPTION_KEY` env removed; `main.go` no longer decodes it
- [ ] Gate passes: `cd apps/broker && go build ./... && go vet ./...`

**Tests**: none
**Gate**: build

**Commit**: `refactor(broker): remove dead crypto package + encryption-key config`

---

### T14: drop orphaned local `api_keys` table (migration) → retain `customers` ✅ Done

**What**: Remove the broker-local `api_keys` table + its sqlc artifacts via a paired migration; keep `customers` (FK'd by optimization tables) and document the retention.
**Where**: `apps/broker/sql/` (paired up/down migration + remove `api_keys` queries/models), `sql/schema.sql`, regenerated sqlc
**Depends on**: T12 (the `api_keys`-referencing query is already gone)
**Reuses**: FK audit in design §10 (KEYVAL-19): `api_keys` FK'd by nothing; `customers` FK'd by `optimizations`/`constraints`/`vehicles`
**Requirement**: KEYVAL-19

**Tools**:
- MCP: NONE
- Skill: `tlc-spec-driven`

**Done when**:
- [ ] Paired up/down migration drops `api_keys`; `customers` **retained** (retention documented in the migration/comment)
- [ ] `api_keys` queries/models removed; `sqlc generate` clean; `grep` shows no references
- [ ] Gate passes: `cd apps/broker && go build ./... && go vet ./...`; migration applies cleanly on a fresh DB
- [ ] `pnpm -r build` + broker build green (final phase build gate)

**Tests**: none
**Gate**: build

**Commit**: `refactor(broker): drop orphaned local api_keys table`

---

## Parallel Execution Map

```
Phase 1 (Sequential):
  T1 ──→ T2

Phase 2 (Sequential):
  T1, T3 ──→ T4

Phase 3:
  T5 [P], T6 [P] ──→ T7 ──→ T8      (T6 also needs T2; T8 also needs T2)

Phase 4:
  T9 [P] (needs T4), T10 [P] (needs T2) ──→ T11   (T11 also needs T7, T8)

Phase 5:
  T12 [P] ──→ T14
  T13 [P]
```

**Parallelism constraint:** `[P]` tasks in a phase share no unfinished dependency, no runner, and no mutable state. T5/T6 are pure Go units (parallel-safe). T9 (admin-api e2e) ∥ T10 (Go unit) share nothing. T12/T13 touch disjoint broker files.

---

## Pre-Approval Validation

### Check 1 — Task Granularity

| Task | Scope | Status |
| ---- | ----- | ------ |
| T1: proto + buf config | 1 contract + 2 config files (cohesive) | ✅ Granular |
| T2: generate Go stubs + deps | 1 codegen output + go.mod | ✅ Granular |
| T3: validation service + repo methods | 1 service + 2 repo methods (cohesive slice) | ✅ Granular |
| T4: gRPC controller + hybrid bootstrap + e2e | 1 endpoint stood up + proven (merge-forward for testability) | ✅ Cohesive |
| T5: token format check | 1 function | ✅ Granular |
| T6: validator + context | 1 validator + ctx helpers (1 module) | ✅ Granular |
| T7: middleware rewrite | 1 middleware | ✅ Granular |
| T8: server/main wiring + env | 1 wiring slice (server+client+env) | ✅ Cohesive |
| T9: RecordUsage service+controller+e2e | 1 RPC end | ✅ Granular |
| T10: async usage dispatcher | 1 component | ✅ Granular |
| T11: wire usage into middleware/server | 1 integration slice | ✅ Cohesive |
| T12: drop dead query | 1 removal | ✅ Granular |
| T13: delete crypto + wiring | 1 removal slice | ✅ Granular |
| T14: drop table migration | 1 migration | ✅ Granular |

### Check 2 — Diagram-Definition Cross-Check

| Task | Depends On (body) | Diagram Shows | Status |
| ---- | ----------------- | ------------- | ------ |
| T1 | None | (root) | ✅ Match |
| T2 | T1 | T1→T2 | ✅ Match |
| T3 | None | (root of Phase 2) | ✅ Match |
| T4 | T1, T3 | T1→T4, T3→T4 | ✅ Match |
| T5 | None | (root of Phase 3) | ✅ Match |
| T6 | T2 | T2→T6 | ✅ Match |
| T7 | T5, T6 | T5→T7, T6→T7 | ✅ Match |
| T8 | T2, T6, T7 | T2→T8, T7→T8 (T6 via T7) | ✅ Match |
| T9 | T4 | T4→T9 | ✅ Match |
| T10 | T2 | T2→T10 | ✅ Match |
| T11 | T7, T8, T9, T10 | T9→T11, T10→T11, T7/T8→T11 | ✅ Match |
| T12 | T8 | (Phase 5, after Phase 3) | ✅ Match |
| T13 | T8 | T13 [P] | ✅ Match |
| T14 | T12 | T12→T14 | ✅ Match |

### Check 3 — Test Co-location Validation

| Task | Code Layer Created/Modified | Matrix Requires | Task Says | Status |
| ---- | --------------------------- | --------------- | --------- | ------ |
| T1 | proto/buf config | none | none | ✅ OK |
| T2 | generated stubs | none | none | ✅ OK |
| T3 | admin-api validation service (+repo) | unit | unit | ✅ OK |
| T4 | admin-api gRPC controller + bootstrap | e2e | e2e | ✅ OK |
| T5 | broker auth logic (token) | unit | unit | ✅ OK |
| T6 | broker auth logic (validator/context) | unit | unit | ✅ OK |
| T7 | broker middleware | e2e | e2e | ✅ OK |
| T8 | broker server routing + wiring | e2e (routing) + none (wiring) → highest | e2e | ✅ OK |
| T9 | admin-api service + controller + repo | e2e (highest) | e2e | ✅ OK |
| T10 | broker auth logic (usage) | unit | unit | ✅ OK |
| T11 | broker middleware + wiring | e2e (highest) | e2e | ✅ OK |
| T12 | cleanup (query removal) | none | none | ✅ OK |
| T13 | cleanup (dead-code removal) | none | none | ✅ OK |
| T14 | cleanup (migration) | none | none | ✅ OK |

All three checks pass — no ❌.

---

## Requirement → Task Coverage

| Requirement | Task(s) | | Requirement | Task(s) |
| ----------- | ------- |-| ----------- | ------- |
| KEYVAL-01 | T5, T7, T8 | | KEYVAL-11 | T4 |
| KEYVAL-02 | T5, T7 | | KEYVAL-12 | T8 |
| KEYVAL-03 | T6, T7 | | KEYVAL-13 | T4, T7, T8 |
| KEYVAL-04 | T6, T7 | | KEYVAL-14 | T10, T11 |
| KEYVAL-05 | T6, T7 | | KEYVAL-15 | T10 |
| KEYVAL-06 | T7 | | KEYVAL-16 | T9 |
| KEYVAL-07 | T6, T7, T8 | | KEYVAL-17 | T12 |
| KEYVAL-08 | T6, T7 | | KEYVAL-18 | T13 |
| KEYVAL-09 | T7 | | KEYVAL-19 | T14 |
| KEYVAL-10 | T3, T4 | | | |

All 19 requirements mapped; 0 unmapped.

---

## Execution Notes

- **Phase count = 5 (>3)** → at Execute, the skill's **sub-agent offer** fires (one worker per phase, sequential, offer-then-confirm). The always-on **Verifier** runs after T14 regardless.
- **P1 checkpoint**: end of Phase 3 (T8) the runtime is authenticated + fails closed + attaches identity — demoable without P2 (usage/cleanup).
- **Tools**: `context7` on T1/T2/T4/T6/T8 (buf, grpc-go, NestJS microservices); `tlc-spec-driven` drives every task. No other MCPs (user-confirmed 2026-07-16).
- **buf prerequisite**: T1/T2 need the `buf` CLI; `buf.gen.yaml` uses BSR remote plugins so no local `protoc-gen-go`/`protoc-gen-go-grpc` install is required.
