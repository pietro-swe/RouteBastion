# Vendor Catalogue Publisher Tasks

## Execution Protocol (MANDATORY -- do not skip)

Implement these tasks with the `tlc-spec-driven` skill: **activate it by name and follow its Execute
flow and Critical Rules.** Do not search for skill files by filesystem path. The skill is the source
of truth for the full flow (per-task cycle, sub-agent delegation, adequacy review, Verifier,
discrimination sensor).

**If the skill cannot be activated, STOP and tell the user — do not proceed without it.**

---

**Spec**: `.specs/features/vendor-catalog-publisher/spec.md`
**Design**: `.specs/features/vendor-catalog-publisher/design.md`
**Context**: `.specs/features/vendor-catalog-publisher/context.md`
**Status**: Done — 11 tasks committed; verifier PASS after one fix iteration (13/13 mutations killed)

---

## Test Coverage Matrix

> Generated from codebase, project guidelines, and spec — confirm before Execute. Guidelines found:
> `AGENTS.md` (points to per-project docs), `apps/admin-api/docs/CODING-STANDARDS.md` (style and
> "erros como valor"; **no coverage thresholds**), `apps/admin-api/vitest.config.ts`,
> `apps/admin-api/vitest.e2e.config.ts` (no coverage gate), no CI workflows present.
> **No coverage guideline exists → strong defaults apply.**

| Code Layer | Required Test Type | Coverage Expectation | Location Pattern | Run Command |
| --- | --- | --- | --- | --- |
| Contracts schema / encoder (TS) | unit | All branches; every spec AC it carries (VCAT-04, VCAT-05, VCAT-20, VCAT-24); golden fixture asserted | `apps/packages/contracts/src/*.spec.ts` | `cd apps/packages/contracts && pnpm test` |
| Admin API service / publisher | unit | All branches; 1:1 to spec ACs; every listed edge case (VCAT-15, VCAT-16) | `apps/admin-api/src/modules/**/*.spec.ts` | `cd apps/admin-api && pnpm test` |
| Admin API repository / data-access | integration (e2e harness) | Key query paths + error paths; soft-delete exclusion; key resolution | `apps/admin-api/test/*.e2e-spec.ts` | `cd apps/admin-api && pnpm test:e2e` |
| Admin API controller / wiring | e2e | Every mutation route in scope: happy + failure-to-publish + bootstrap | `apps/admin-api/test/*.e2e-spec.ts` | `cd apps/admin-api && pnpm test:e2e` |
| Broker domain (engine, decoder, worker) | unit | All branches; 1:1 to spec ACs; every listed edge case | `apps/broker/**/*_test.go` (co-located) | `cd apps/broker && go test ./... -race` |
| Broker wiring / env / compose | none | — (build gate only) | — | build gate only |

## Parallelism Assessment

> Generated from codebase — confirm before Execute.

| Test Type | Parallel-Safe? | Isolation Model | Evidence |
| --- | --- | --- | --- |
| Go unit (`go test ./... -race`) | **Yes** | Per-package processes, no shared store; the whole suite runs offline by design (AD-018) | 189 tests across 21 packages pass with `-race`; no DB/Redis in any `_test.go` |
| Contracts unit (vitest) | **Yes** | Pure functions and zod schemas, no I/O | `apps/packages/contracts/src/providers.spec.ts` |
| Admin API unit (vitest) | **Yes** | Services tested against fake repositories, no connections | `providers.service.spec.ts` uses an in-memory fake |
| Admin API e2e (vitest) | **No** | One shared Postgres + two shared Redis testcontainers for the whole run; file parallelism explicitly disabled | `vitest.e2e.config.ts:9` → `fileParallelism: false`; `test/e2e/global-setup.ts` starts one container set per project |

## Gate Check Commands

> Generated from codebase — confirm before Execute.

| Gate Level | When to Use | Command |
| --- | --- | --- |
| Quick (Go) | Broker tasks with unit tests | `cd apps/broker && go build ./... && go test ./... -race` |
| Quick (TS) | Contracts or Admin API unit-only tasks | `cd apps/packages/contracts && pnpm test` / `cd apps/admin-api && pnpm test` |
| Full | Tasks touching repository, wiring or routes | `cd apps/admin-api && pnpm test && pnpm test:e2e` |
| Build | Phase completion / config-only tasks | `./node_modules/.bin/biome check .` (repo root) + `cd apps/admin-api && pnpm build` + `cd apps/broker && go build ./...` |

> `./node_modules/.bin/biome`, not `pnpm exec biome` — the latter crashes in this workspace.

---

## Execution Plan

### Phase 1: Shared contract (Sequential) — ✅ complete

Both services encode/decode against this. Nothing else can start.

```
T1
```

### Phase 2: Publisher — Admin API (Sequential) — ✅ complete

```
T1 ──→ T2 ──→ T3 ──→ T4
```

### Phase 3: Broker — decode and engine (Mixed) — ✅ complete

```
T5 ──→ T6 ─┐
           ├──→ T8
T7 ────────┘
```

T5 → T6 (the decoder needs the 1-indexed enums). T7 depends on T6 (the source calls the decoder).
T8 is independent of the decoder and only needs T5 to be settled, but is sequenced after T7 so the
engine's new `Refresh` lands with a real source to feed it.

### Phase 4: Broker — wiring and dispatch (Sequential) — ✅ complete

```
T8 ──→ T9 ──→ T10 ──→ T11
```

---

## Task Breakdown

### T1: Catalogue schema, encoder and golden fixture

**What**: The wire contract as a zod schema plus a pure deterministic encoder, and the golden file
both languages read.
**Where**: `apps/packages/contracts/src/vendor-catalog.ts`,
`apps/packages/contracts/vendorcatalog/v1.example.json`,
`apps/packages/contracts/src/vendor-catalog.spec.ts`, export from `src/index.ts`
**Depends on**: None
**Reuses**: `apps/packages/contracts/src/providers.ts` (schema style, numeric conventions),
`providers.spec.ts` (test style)
**Requirement**: VCAT-04, VCAT-05, VCAT-20, VCAT-24

**Tools**: MCP: NONE · Skill: NONE

**Done when**:
- [x] `vendorCatalogSchema` defines `{version, publishedAt, vendors[]}`; every lookup is a textual
      key (`adapter`, `connectionMethod`, `priceType`, `securityCertificates[]`)
- [x] `encodeVendorCatalogue(rows, publishedAt)` is pure and orders `vendors` by `id` ascending and
      `securityCertificates` by key
- [x] `vendorcatalog/v1.example.json` is committed, hand-written, and generated by no test
- [x] Test: encoding a known row set equals the fixture (VCAT-24, TS side)
- [x] Test: encoding the same rows twice yields an identical `vendors` array, and differs only in
      `publishedAt` (VCAT-05)
- [x] Test: row order in the input does not change the output order (VCAT-04)
- [x] Gate passes: `cd apps/packages/contracts && pnpm test`
- [x] Test count recorded (no silent deletions)

**Tests**: unit
**Gate**: quick (TS)
**Commit**: `feat(contracts): add the vendor catalogue wire schema and its golden fixture`
**Status**: ✅ Done — `0691de9` · 131 tests pass (119 pre-existing + 12 new), 0 deleted

---

### T2: Catalogue repository — live providers with lookup keys

**What**: One read method returning every non-deleted provider with its lookup **keys** resolved in
SQL.
**Where**: `apps/admin-api/src/modules/vendor-catalog/vendor-catalog.repository.ts` (abstract),
`apps/admin-api/src/modules/infra/database/drizzle/repositories/drizzle-vendor-catalog.repository.ts`
**Depends on**: T1
**Reuses**: `drizzle-providers.repository.ts:149-190` (`batchAssembleAggregates` — N queries for the
whole set, never one per provider), the tables from AD-037
**Requirement**: VCAT-07, VCAT-20

**Tools**: MCP: NONE · Skill: NONE

**Done when**:
- [x] `listCatalogue(): Promise<CatalogueRow[]>` joins `adapters`, `communication_methods`,
      `price_types`, `provider_features`, `provider_constraints`, `provider_pricing`, plus one
      grouped query for certificate keys
- [x] `deletedAt IS NULL` filter; ordered by `id` ascending
- [x] Test: a soft-deleted provider is absent from the result (VCAT-07)
- [x] Test: every returned lookup is the textual key, never the integer id (VCAT-20)
- [x] Test: a provider with zero certificates returns an empty array, not null
- [x] Gate passes: `cd apps/admin-api && pnpm test:e2e`
- [x] Test count recorded

**Tests**: integration
**Gate**: full
**Commit**: `feat(admin-api): read the live provider catalogue with lookup keys resolved`
**Status**: ✅ Done — `a9b230a` · 9 integration tests

---

### T3: VendorCatalogPublisher and its module

**What**: Serialize the catalogue and write it to the broker's Redis — serialized, best-effort,
drained on shutdown.
**Where**: `apps/admin-api/src/modules/vendor-catalog/vendor-catalog.publisher.ts`,
`vendor-catalog.module.ts`, `vendor-catalog.publisher.spec.ts`
**Depends on**: T2
**Reuses**: `BROKER_REDIS` from `infra/cache/cache.module.ts`, `Result` from
`src/@types/result.ts`, `encodeVendorCatalogue` from T1
**Requirement**: VCAT-01, VCAT-04, VCAT-15, VCAT-16

**Tools**: MCP: NONE · Skill: NONE

**Done when**:
- [x] `publish()` holds a mutex across **both** the repository read and the `SET`, and returns the
      error as a value per `CODING-STANDARDS.md`
- [x] `SET` carries no TTL (VCAT-04)
- [x] `publishInBackground()` never rejects and never blocks; failures log at error level (VCAT-16)
- [x] `onApplicationBootstrap` publishes once (VCAT-01)
- [x] `onModuleDestroy` awaits the in-flight publish, bounded by a timeout (VCAT-16)
- [x] Test: two concurrent `publish()` calls serialize, and the later snapshot wins — no publish
      overwrites a newer one with a staler read (VCAT-15)
- [x] Test: a repository failure and a Redis failure are both swallowed and logged by
      `publishInBackground`, and neither rejects (VCAT-16)
- [x] Test: `SET` is called without an expiry argument (VCAT-04)
- [x] Gate passes: `cd apps/admin-api && pnpm test`
- [x] Test count recorded

**Tests**: unit
**Gate**: quick (TS)
**Commit**: `feat(admin-api): publish the vendor catalogue to the broker cache`
**Status**: ✅ Done — `a56f471` · 17 unit tests

---

### T4: Publish on every provider mutation

**What**: Call the publisher after each successful mutation, and prove it end to end.
**Where**: `apps/admin-api/src/modules/providers/providers.service.ts` (3 call sites),
`providers.module.ts`, `providers.service.spec.ts` (fake), `apps/admin-api/test/vendor-catalog.e2e-spec.ts`
**Depends on**: T3
**Reuses**: `test/e2e/global-setup.ts` — the broker Redis testcontainer and `brokerRedisHost/Port`
already provided; `test/providers.e2e-spec.ts` bootstrap style; `test/helpers/auth.ts`
**Requirement**: VCAT-01, VCAT-02

**Tools**: MCP: NONE · Skill: NONE

**Done when**:
- [x] `create`, `update` and `delete` call `publishInBackground()` after success only — never on the
      error branches
- [x] Existing `providers.service.spec.ts` passes with a no-op publisher fake (no test deleted)
- [x] E2E: after `POST /providers`, `vendorcatalog:v1` contains the new provider (VCAT-02)
- [x] E2E: after `PUT`, the changed field is reflected; after `DELETE`, the provider is gone (VCAT-02)
- [x] E2E: the key exists right after app bootstrap, including with zero providers — an empty
      `vendors` array, not an absent key (VCAT-01)
- [x] E2E: the key carries no TTL (`TTL` returns -1) (VCAT-04)
- [x] Gate passes: `cd apps/admin-api && pnpm test && pnpm test:e2e`
- [x] Test count recorded

**Tests**: e2e
**Gate**: full
**Commit**: `feat(admin-api): republish the catalogue on every provider mutation`
**Status**: ✅ Done — `644926f` · 10 unit + 6 e2e tests

---

### T5: 1-indexed engine enumerations

**What**: Make the Go zero value a member of no enumeration, so a missing or unmapped enum is
detectable rather than silently favourable.
**Where**: `apps/broker/pkg/engine/models.go`
**Depends on**: None
**Reuses**: —
**Requirement**: VCAT-08, VCAT-10 (enabling)

**Tools**: MCP: NONE · Skill: NONE

> **Status: already implemented in the working tree, not yet committed.** Done under the approved
> plan `~/.claude/plans/sobre-securitycertificates-o-que-serialized-cook.md`, together with the
> spec/design/context/STATE wording that depended on the old premise. Verified: `go build ./...` and
> `go test ./... -race` green, **189 tests, zero test edits**. This task exists so the change lands
> as its own atomic commit.

**Done when**:
- [x] `SecurityCertificate` and `PriceType` are `iota + 1`; `ConnectionMethod` unchanged
- [x] A comment states the zero value is reserved and that the coincidence with the Admin API's
      lookup ids must not be relied on
- [x] Gate passes: `cd apps/broker && go build ./... && go test ./... -race`
- [x] 189 tests pass, no test edited

**Tests**: none (build gate — no behaviour added; existing suite is the regression proof)
**Gate**: quick (Go)
**Commit**: `refactor(engine): start every enumeration at 1 so the zero value is invalid`
**Status**: ✅ Done — `274f725` · 189 tests, none edited

---

### T6: Catalogue decoder

**What**: Two-stage JSON decode with key→enum maps, per-entry drops and certificate-level
tolerance.
**Where**: `apps/broker/internal/infra/vendorcatalog/decode.go`, `decode_test.go`
**Depends on**: T5, T1 (the fixture it decodes)
**Reuses**: `vendorrouter.AdapterGoogleRoutes` / `AdapterGoogleFleetRouting` / `AdapterFake`
constants; `engine.VendorConfig`
**Requirement**: VCAT-08, VCAT-09, VCAT-10, VCAT-12, VCAT-20, VCAT-24

**Tools**: MCP: NONE · Skill: NONE

**Done when**:
- [x] Envelope decoded with `DisallowUnknownFields`; `vendors` held as `[]json.RawMessage` and
      decoded entry by entry (VCAT-09)
- [x] `map[string]T` + `ok` for every enum; a miss is an error, never a default (VCAT-10)
- [x] Test: an unknown field on the **envelope** fails the whole decode (VCAT-09)
- [x] Test: an unknown field on **one entry** drops that entry and keeps the others (VCAT-09/12)
- [x] Test: a missing `price`, `priceType`, `id` or `adapter` rejects that vendor (VCAT-08)
- [x] Test: no decoded `VendorConfig` ever carries `PriceType(0)` or a `SecurityCertificate(0)`
- [x] Test: an unknown **certificate** key drops the certificate and keeps the vendor (VCAT-12)
- [x] Test: the shared golden fixture at
      `../../../../packages/contracts/vendorcatalog/v1.example.json` decodes, and its values are
      asserted field by field (VCAT-24, Go side)
- [x] Gate passes: `cd apps/broker && go build ./... && go test ./... -race`
- [x] Test count recorded

**Tests**: unit
**Gate**: quick (Go)
**Commit**: `feat(broker): decode the published vendor catalogue`
**Status**: ✅ Done — `5f5bc9d` · 203 tests total

---

### T7: RedisSource replaces StaticSource

**What**: Read the key, apply boot semantics, inject the dev fake, and delete the hand-written
catalogue.
**Where**: `apps/broker/internal/infra/vendorcatalog/redis_source.go`, `fake.go`,
`redis_source_test.go`; **delete** `static.go` and `static_test.go`
**Depends on**: T6
**Reuses**: `engine.VendorConfigSource` (`pkg/engine/engine.go:16-21`), the fake vendor figures
currently in `static.go:83-105`
**Requirement**: VCAT-13, VCAT-17, VCAT-18, VCAT-19, VCAT-21

**Tools**: MCP: `context7` (go-redis API) · Skill: NONE

**Done when**:
- [x] Depends on a narrow reader interface (`Get(ctx, key) (string, error)`) with a thin go-redis
      adapter, so tests need no Redis and no new test dependency
- [x] `redis.Nil` ⇒ "key absent"; any other error ⇒ transport failure — the two are never conflated
- [x] Boot: 5 retries 2s apart on key-absent **or undecodable payload**; never on a transport error
      (VCAT-13)
- [x] `ENABLE_FAKE_VENDOR` on ⇒ the fake is appended to **every** read; when the catalogue cannot be
      read at all, the fake alone is served instead of exiting (VCAT-19)
- [x] A catalogue whose `vendors` changed is logged with `publishedAt` and its age; no age threshold
      and no staleness warning (VCAT-17)
- [x] `vendors: []` logs distinctly, reporting the **catalogue** and not the resulting pool (VCAT-18)
- [x] `StaticSource` no longer exists anywhere in the codebase (VCAT-21)
- [x] Tests for each of the five behaviours above, plus: unchanged content logs nothing
- [x] Gate passes: `cd apps/broker && go build ./... && go test ./... -race`
- [x] Test count recorded

**Tests**: unit
**Gate**: quick (Go)
**Commit**: `feat(broker): source the vendor catalogue from redis and delete StaticSource`
**Status**: ✅ Done — `ee5780f` · 212 tests total

---

### T8: Engine.Refresh with an atomic generation swap

**What**: Replace the config pool wholesale in one store, preserving observed runtimes and seeding
new ones.
**Where**: `apps/broker/pkg/engine/engine.go`, `engine_test.go`
**Depends on**: T7
**Reuses**: `concurrency.SafeMap` stays for `runtimes` (AD-013); `snapshotCandidates` becomes a
single pointer load
**Requirement**: VCAT-03, VCAT-06, VCAT-07, VCAT-14, VCAT-25

**Tools**: MCP: NONE · Skill: NONE

**Done when**:
- [x] `configs` is `atomic.Pointer[map[string]*VendorConfig]`; `Refresh(ctx)` builds the new map off
      to the side and swaps once (VCAT-06)
- [x] `Initialize` is `Refresh` (or a thin alias) — one code path, no divergence
- [x] Test: a vendor absent from the new catalogue stops being a candidate (VCAT-07)
- [x] Test: an EWMA observed before a refresh survives it unchanged (VCAT-03) — the invariant AD-013
      asserts and that no test proves today
- [x] Test: a vendor introduced by a refresh gets a runtime, and its first `ObserveLatency` is
      **recorded** (VCAT-25) — the early return at `engine.go:83-90` is the failure this catches
- [x] Test: a selection holding a snapshot completes against it while a refresh lands (VCAT-14)
- [x] Gate passes: `cd apps/broker && go build ./... && go test ./... -race`
- [x] Test count recorded

**Tests**: unit
**Gate**: quick (Go)
**Commit**: `feat(engine): swap the vendor pool atomically and preserve observed runtimes`
**Status**: ✅ Done — `7c3d547` · 219 tests total

---

### T9: Refresher worker

**What**: Re-read the catalogue on a timer, keep the last good pool on failure, stop cleanly.
**Where**: `apps/broker/internal/infra/vendorcatalog/refresher.go`, `refresher_test.go`
**Depends on**: T8
**Reuses**: `internal/modules/auth/usage.go` — the `Start()` / `Stop(ctx)` + `sync.WaitGroup` shape
**Requirement**: VCAT-11, VCAT-22

**Tools**: MCP: NONE · Skill: NONE

**Done when**:
- [x] `Start()` launches one ticker goroutine; `Stop(ctx)` returns when it has exited, bounded by ctx
      (VCAT-22)
- [x] The interval has a code-side floor so an unset env value cannot busy-loop (VCAT-22)
- [x] Test: a failing refresh leaves the previous pool intact and logs (VCAT-11)
- [x] Test: `Stop` returns promptly and the goroutine does not leak (assert with `-race`)
- [x] Test: an interval below the floor is clamped, not honoured
- [x] Gate passes: `cd apps/broker && go build ./... && go test ./... -race`
- [x] Test count recorded

**Tests**: unit
**Gate**: quick (Go)
**Commit**: `feat(broker): refresh the vendor catalogue on a bounded interval`
**Status**: ✅ Done — `0e7dde9` · 230 tests total

---

### T10: Wire the source, the worker and the config

**What**: Connect everything at the composition root and add the env the broker never had.
**Where**: `apps/broker/pkg/env/env_config.go`, `pkg/server/http.go`, `cmd/main.go`,
`apps/broker/.env.example`, `go.mod`
**Depends on**: T9
**Reuses**: `gracefulShutdown` in `cmd/main.go:20-43` (stop the refresher next to `usage.Stop`)
**Requirement**: VCAT-19, VCAT-21, VCAT-22

**Tools**: MCP: NONE · Skill: NONE

**Done when**:
- [x] `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD` and `CATALOG_REFRESH_INTERVAL_S` added to
      `AppEnvConfig` and to `.env.example` with comments
- [x] `github.com/redis/go-redis/v9` added to `go.mod`
- [x] `NewHTTPServer` builds the `RedisSource` and the `Refresher`; `main.go` starts it and stops it
      in `gracefulShutdown`
- [x] Boot without `ENABLE_FAKE_VENDOR` and an unreachable Redis is fatal; with the flag it warns and
      continues (VCAT-19)
- [x] `pkg/server/http_test.go` still passes (it constructs the server)
- [x] Gate passes: `cd apps/broker && go build ./... && go test ./... -race`

**Tests**: none (wiring/config layer — build gate per the matrix; behaviour is covered by T7/T9)
**Gate**: build
**Commit**: `feat(broker): wire the redis catalogue source and its refresh worker`
**Status**: ✅ Done — `308796c` · build gate green

---

### T11: Record the unservable-adapter cause at the skip

**What**: Make a vendor with no registered client visible when it is skipped, not only when
everything fails.
**Where**: `apps/broker/internal/modules/optimization/dispatcher.go`, `dispatcher_test.go`
**Depends on**: T10
**Reuses**: the existing selection span; AD-020's decorator discipline (no observability inside a
provider)
**Requirement**: VCAT-23

**Tools**: MCP: NONE · Skill: NONE

**Done when**:
- [x] The skip logs the vendor id and adapter and records a span event, at the moment it happens
- [x] Test: when a later vendor succeeds, the skip is **still** recorded — the case the current
      `lastRefusal` local silently loses (`dispatcher.go:71-79`)
- [x] Test: when every vendor is unservable, the caller still receives the last cause
- [x] Gate passes: `cd apps/broker && go build ./... && go test ./... -race`
- [x] Test count recorded

**Tests**: unit
**Gate**: quick (Go)
**Commit**: `feat(broker): record the cause when a vendor has no registered adapter client`
**Status**: ✅ Done — `e58f5f2` · 231 tests total

---

## Parallel Execution Map

```
Phase 1 (Sequential):
  T1

Phase 2 (Sequential):
  T1 ──→ T2 ──→ T3 ──→ T4

Phase 3 (Mixed):
  T5 ──→ T6 ──→ T7 ──→ T8

Phase 4 (Sequential):
  T8 ──→ T9 ──→ T10 ──→ T11
```

No task carries `[P]`. Phase 2 is a strict chain (repository → publisher → wiring), Phase 3 is a
strict chain (enums → decoder → source → engine), and the Admin API e2e suite is not parallel-safe
anyway (`fileParallelism: false`). Marking anything `[P]` here would be decoration, not information.

---

## Task Granularity Check

| Task | Scope | Status |
| --- | --- | --- |
| T1: schema + encoder + fixture | 1 contract module (3 cohesive files) | ✅ Granular |
| T2: catalogue repository | 1 port + 1 implementation | ✅ Granular |
| T3: publisher + module | 1 service (+ its module) | ✅ Granular |
| T4: mutation call sites | 3 call sites in 1 file + its e2e | ✅ Granular |
| T5: 1-indexed enums | 1 file, 2 const blocks | ✅ Granular |
| T6: decoder | 1 file | ✅ Granular |
| T7: redis source | 1 component (+ deletes the one it replaces) | ✅ Granular |
| T8: Engine.Refresh | 1 file, 1 concept | ✅ Granular |
| T9: refresher worker | 1 component | ✅ Granular |
| T10: wiring | config + composition root | ⚠️ 4 files, but a single cohesive change; splitting would leave code that does not compile |
| T11: dispatcher cause | 1 function | ✅ Granular |

---

## Diagram-Definition Cross-Check

| Task | Depends On (task body) | Diagram Shows | Status |
| --- | --- | --- | --- |
| T1 | None | (root) | ✅ Match |
| T2 | T1 | T1 → T2 | ✅ Match |
| T3 | T2 | T2 → T3 | ✅ Match |
| T4 | T3 | T3 → T4 | ✅ Match |
| T5 | None | (root of Phase 3) | ✅ Match |
| T6 | T5, T1 | T5 → T6; T1 is a cross-phase input (the fixture) | ✅ Match |
| T7 | T6 | T6 → T7 | ✅ Match |
| T8 | T7 | T7 → T8 | ✅ Match |
| T9 | T8 | T8 → T9 | ✅ Match |
| T10 | T9 | T9 → T10 | ✅ Match |
| T11 | T10 | T10 → T11 | ✅ Match |

---

## Test Co-location Validation

| Task | Code Layer Created/Modified | Matrix Requires | Task Says | Status |
| --- | --- | --- | --- | --- |
| T1 | Contracts schema / encoder | unit | unit | ✅ OK |
| T2 | Admin API repository | integration | integration | ✅ OK |
| T3 | Admin API service / publisher | unit | unit | ✅ OK |
| T4 | Admin API service + controller path | e2e (highest) | e2e | ✅ OK |
| T5 | Broker domain (enum constants only) | unit → **none** | none | ✅ OK — no behaviour added; the existing 189-test suite is the regression proof, and it passed unedited |
| T6 | Broker domain (decoder) | unit | unit | ✅ OK |
| T7 | Broker domain (source) | unit | unit | ✅ OK |
| T8 | Broker domain (engine) | unit | unit | ✅ OK |
| T9 | Broker domain (worker) | unit | unit | ✅ OK |
| T10 | Broker wiring / env | none | none | ✅ OK |
| T11 | Broker domain (dispatcher) | unit | unit | ✅ OK |

---

## Requirement Coverage

| Requirement | Task(s) | Requirement | Task(s) |
| --- | --- | --- | --- |
| VCAT-01 | T3, T4 | VCAT-14 | T8 |
| VCAT-02 | T4 | VCAT-15 | T3 |
| VCAT-03 | T8 | VCAT-16 | T3 |
| VCAT-04 | T1, T3, T4 | VCAT-17 | T7 |
| VCAT-05 | T1 | VCAT-18 | T7 |
| VCAT-06 | T8 | VCAT-19 | T7, T10 |
| VCAT-07 | T2, T8 | VCAT-20 | T1, T2, T6 |
| VCAT-08 | T5, T6 | VCAT-21 | T7, T10 |
| VCAT-09 | T6 | VCAT-22 | T9, T10 |
| VCAT-10 | T5, T6 | VCAT-23 | T11 |
| VCAT-11 | T9 | VCAT-24 | T1, T6 |
| VCAT-12 | T6 | VCAT-25 | T8 |
| VCAT-13 | T7 | | |

**Coverage:** 25 total, **25 mapped to tasks, 0 unmapped** ✅
