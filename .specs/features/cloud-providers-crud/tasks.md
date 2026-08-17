# Cloud Providers CRUD Tasks

## Execution Protocol (MANDATORY -- do not skip)

Implement these tasks with the `tlc-spec-driven` skill: **activate it by name and follow its Execute flow and Critical Rules.** Do not search for skill files by filesystem path. The skill is the source of truth for the full flow (per-task cycle, sub-agent delegation, adequacy review, Verifier, discrimination sensor).

**If the skill cannot be activated, STOP and tell the user — do not proceed without it.**

---

**Spec**: `.specs/features/cloud-providers-crud/spec.md`
**Design**: `.specs/features/cloud-providers-crud/design.md`
**Status**: Approved (2026-08-17) — Execute not started

## Tooling Decisions (user, 2026-08-17)

| Tool | When | Why |
| ---- | ---- | --- |
| `context7` MCP | Before writing code against Drizzle transactions (T6, T8), zod 4 (T3, T11), `@primevue/forms` (T13), NestJS hybrid/DI (T5) | Step 3 of the Knowledge Verification Chain — never write these APIs from memory |
| `chrome-devtools` MCP | Phase 3, after T15/T16 land | Drive the real providers page in a browser to confirm the create→edit→delete loop, on top of the component tests |
| `coding-guidelines` skill | Load before every implementation task (T1–T16) | Reduce common LLM coding mistakes; complements `apps/admin-api/docs/CODING-STANDARDS.md` |

**Execution mode**: not yet chosen. 4 phases exceeds the sub-agent threshold, so the offer (inline vs. one worker per phase) is re-presented at the start of Execute.

---

## Verified Baselines

All four suites confirmed green on 2026-08-17, **before any task**. Docker daemon `29.7.2` is up, so Testcontainers-backed e2e runs normally.

| Suite | Command | Baseline |
| ----- | ------- | -------- |
| contracts unit | `pnpm --filter @route-bastion/contracts test` | 4 files · **58 tests** ✅ |
| admin-api unit | `pnpm --filter admin-api test` | 14 files · **91 tests** ✅ |
| admin-ui unit | `pnpm --filter admin-ui exec vitest run` | 30 files · **101 tests** ✅ |
| admin-api e2e | `pnpm --filter admin-api test:e2e` | 9 files · **65 tests** ✅ (~30 s wall clock) |

Every "Test count" line below counts **up from these numbers**. A gate that reports fewer tests than its baseline means a test was deleted or silently skipped — treat it as a failure, not a pass.

---

## Test Coverage Matrix

> Generated from codebase, project guidelines, and spec — confirm before Execute.
> **Guidelines found:** `AGENTS.md` (points at `/docs`, `/.specs`, `/apps/<project>/docs`), `apps/admin-api/docs/CODING-STANDARDS.md` (snake-case filenames, role suffixes, errors-as-`Result`-values, `ApiTags` + explicit Swagger decorators, optional chaining, strict equality), `apps/admin-api/docs/ARCHITECTURE.md` (modular monolith; module = `@types` / `inputs` / `outputs` / controller / module / repository / service). `apps/admin-ui/docs/coding-standards.md` exists but is **empty (0 B)**.
> **No coverage thresholds exist anywhere** — no `--coverage` gate in `vitest.config.ts` / `vitest.e2e.config.ts`, no `.github/` CI, husky runs only `biome check --write` via lint-staged. → **strong defaults apply.**

| Code Layer | Required Test Type | Coverage Expectation | Location Pattern | Run Command |
| ---------- | ------------------ | -------------------- | ---------------- | ----------- |
| Drizzle schema + generated migration SQL | e2e (integration) | Every structural claim in PROV-21/22 asserted against a freshly migrated DB: table exists, exactly 2 seeded rows, `communication_method` type absent from `pg_type`, FK column is `integer`; re-running the seed is a no-op. Index behavior asserted, not just existence. | `apps/admin-api/test/*.e2e-spec.ts` | `pnpm --filter admin-api test:e2e` |
| Contracts (zod schemas) | unit | All branches; 1:1 to spec ACs; **every** listed edge case (`host:50051` accepted, `http://` rejected, duplicate `(methodId, url)` rejected, same method + different URLs accepted, `communicationMethodId` zero/negative/fractional rejected, whitespace-only `name` rejected, `maxWaypointsPerRequest` 0/negative/fractional rejected) | `apps/packages/contracts/src/*.spec.ts` | `pnpm --filter @route-bastion/contracts test` |
| admin-api service (domain / business logic) | unit (fake repo) | All branches; 1:1 to spec ACs; every listed edge case. Fake-repo pattern per `customers.service.spec.ts` | `apps/admin-api/src/modules/**/*.spec.ts` | `pnpm --filter admin-api test` |
| admin-api pure helper (`cursor.ts`) | unit | Round-trip + corrupt/garbage input → `null` | `apps/admin-api/src/modules/**/*.spec.ts` | `pnpm --filter admin-api test` |
| admin-api repository (Drizzle impl) | e2e | Key query paths + error paths, exercised through the route; **atomicity/rollback asserted directly against the DB** (zero rows in all 4 tables after a forced failure) | `apps/admin-api/test/*.e2e-spec.ts` | `pnpm --filter admin-api test:e2e` |
| admin-api controller / route | e2e | Every route in scope: happy path + every listed edge case + error paths (201 / 200 / 204 / 400 / 401 / 404 / 409) | `apps/admin-api/test/*.e2e-spec.ts` | `pnpm --filter admin-api test:e2e` |
| admin-api abstract port · input/output DTO · NestJS module wiring | none | build gate only — declaration-only code (precedent: `customers.repository.ts`, `inputs/*.ts`, `outputs/*.ts`, `customers.module.ts` all have no spec) | — | build gate only |
| admin-ui service (ky client) | unit | All methods + error propagation; precedent `customers.service.spec.ts` (82 lines) | `apps/admin-ui/src/modules/**/*.spec.ts` | `pnpm --filter admin-ui exec vitest run` |
| admin-ui form schema + mapping helpers | unit | All validation rules + every mapping/issue-grouping helper; precedent `customers/form.spec.ts` | `apps/admin-ui/src/modules/**/*.spec.ts` | `pnpm --filter admin-ui exec vitest run` |
| admin-ui store (Pinia) | unit | Pagination (`hasPrev`/`hasNext`/`fetchNext`/`fetchPrev`), search, refetch-after-write, lookup caching, error path; precedent `customers.store.spec.ts` (120 lines) | `apps/admin-ui/src/modules/**/*.spec.ts` | `pnpm --filter admin-ui exec vitest run` |
| admin-ui component (`.vue`) | unit (component) | Render + interaction per PROV-19 / PROV-20 / PROV-25; precedent `CustomerFormDialog.spec.ts`, `DeleteCustomerDialog.spec.ts`, `CustomersView.spec.ts` | `apps/admin-ui/src/modules/**/*.spec.ts` | `pnpm --filter admin-ui exec vitest run` |
| Docs / notebook / ERD | none | — | — | — |

## Parallelism Assessment

> Generated from codebase — confirm before Execute.

| Test Type | Parallel-Safe? | Isolation Model | Evidence |
| --------- | -------------- | --------------- | -------- |
| admin-api e2e | **No** | One shared Postgres + Redis Testcontainer for the whole run; specs wipe global tables between tests | `vitest.e2e.config.ts:9` `fileParallelism: false`; `test/e2e/global-setup.ts` starts a single container and `project.provide("databaseUrl", …)`; `test/customers.e2e-spec.ts:78` `TRUNCATE customers RESTART IDENTITY CASCADE` in `beforeEach` |
| admin-api unit | **Yes** | Pure functions + fake repositories; no DB, no shared mutable module state | `src/modules/customers/customers.service.spec.ts` builds an in-memory fake repo per test; `vitest.config.ts` sets no `fileParallelism` override |
| contracts unit | **Yes** | Pure zod schema evaluation, zero I/O | `apps/packages/contracts/src/customers.spec.ts`; no setup files in the package's vitest run |
| admin-ui unit / component | **Yes** | jsdom per file; Pinia re-activated per test; HTTP client mocked | `vitest.config.ts` sets only `environment: "jsdom"` + `setupFiles`, no parallelism override; `customers.store.spec.ts` mocks `CustomersService` |

⚠️ **Providers e2e cleanup rule** (consequence of the TRUNCATE pattern above): the providers e2e `beforeEach` must truncate `providers` **CASCADE** (which reaches `provider_access_methods` / `provider_features` / `provider_constraints`) and must **never** truncate `communication_methods` — those two rows come from the migration and nothing re-seeds them mid-run.

## Gate Check Commands

> Generated from codebase — confirm before Execute.

| Gate Level | When to Use | Command |
| ---------- | ----------- | ------- |
| Quick | After tasks with unit tests only | Contracts: `pnpm --filter @route-bastion/contracts test` · admin-api: `pnpm --filter admin-api test` · admin-ui: `pnpm --filter admin-ui exec vitest run` |
| Full | After tasks with e2e tests | `pnpm --filter admin-api test && pnpm --filter admin-api test:e2e` |
| Build | After phase completion, or on wiring/docs-only tasks | `pnpm --filter @route-bastion/contracts build && pnpm --filter admin-api build && pnpm --filter admin-ui type-check && ./node_modules/.bin/biome check .` |

**Command notes (verified, do not substitute):**

- `admin-ui` has **no `test` script** — only `test:unit`, which is bare `vitest` (watch mode). The gate uses `pnpm --filter admin-ui exec vitest run`.
- Use `./node_modules/.bin/biome`, **not** `pnpm exec biome` (crashes in this workspace).
- `@route-bastion/contracts` resolves through `main: ./dist/index.js`. **Any contracts change must be followed by `pnpm --filter @route-bastion/contracts build`** or admin-api/admin-ui will compile against stale types.
- `drizzle-kit generate` reads `env.DATABASE_URL` via `drizzle.config.ts`; migrations are **generated, never hand-written**, except the seed `INSERT` explicitly appended in T2 (R-09).

---

## Execution Plan

### Phase 1: Schema, migrations & contracts (T1 → T2, T3 order-free)

Everything downstream types against these.

```
T1 ──→ T2
T3  (independent, order-free)
```

### Phase 2: admin-api backend (Sequential)

T5 is the walking skeleton — it makes every later route e2e-testable.

```
T4 ──→ T5 ──→ T6 ──→ T7 ──→ T8 ──→ T9
```

### Phase 3: admin-ui (Partially parallel)

```
  ┌→ T10 [P] ─┐
  │           ├──→ T12 ──┬──→ T13 [P] ─┐
  └→ T11 [P] ─┘          │             ├──→ T15 ──→ T16
                         └──→ T14 [P] ─┘
```

### Phase 4: Docs & traceability (Sequential)

```
T17
```

---

## Task Breakdown

### T1: Migration A — partial unique index on `providers.name`

**What**: Add the `providers_name_unique` partial unique index (active rows only) to the `providers` Drizzle table and generate the migration.
**Where**: `apps/admin-api/src/modules/infra/database/drizzle/tables/providers.ts` (modify) → generated `apps/admin-api/drizzle/0003_*.sql` + `meta/_journal.json` + snapshot; new `apps/admin-api/test/providers-schema.e2e-spec.ts`
**Depends on**: None
**Reuses**: `customers_business_identifier_unique` precedent in `drizzle/tables/customers.ts`
**Requirement**: PROV-02, PROV-13, PROV-18

**Tools**:

- MCP: NONE
- Skill: NONE

**Done when**:

- [ ] `uniqueIndex("providers_name_unique").on(table.name).where(sql`${table.deletedAt} IS NULL`)` added to `providers.ts`
- [ ] Migration generated with `drizzle-kit generate` (never hand-written); `meta/_journal.json` gains a 4th entry and the snapshot is consistent
- [ ] `test/providers-schema.e2e-spec.ts` created, asserting **behavior not existence**, via direct `pg` `Pool` inserts: two active rows with the same `name` → insert rejected; the same `name` re-inserted after the first row gets `deleted_at` set → accepted (PROV-18); two soft-deleted rows may share a `name`
- [ ] Gate check passes: `pnpm --filter admin-api test && pnpm --filter admin-api test:e2e`
- [ ] Test count: admin-api e2e ≥ baseline + 3 new tests; no pre-existing test deleted or weakened

**Tests**: e2e
**Gate**: full

**Commit**: `feat(providers): add partial unique index on active provider names`

---

### T2: Migration B — `communication_methods` lookup table

**What**: Replace the `communication_method` PG enum with a seeded `communication_methods` lookup table and convert `provider_access_methods.communication_method` into an integer FK.
**Where**: new `.../drizzle/tables/communication-methods.ts`; modify `.../drizzle/enums/enums.ts` (delete `communicationMethodEnum`), `.../drizzle/tables/provider-access-methods.ts`, `.../drizzle/schema.ts`; generated `apps/admin-api/drizzle/0004_*.sql`; extend `test/providers-schema.e2e-spec.ts`
**Depends on**: T1
**Reuses**: Existing table-module style in `drizzle/tables/*`; statement order fixed by design.md Component 8
**Requirement**: PROV-21, PROV-22

**Tools**:

- MCP: NONE
- Skill: NONE

**Done when**:

- [ ] `communicationMethods` table defined with a **non-incremental** `integer("id").primaryKey()` (no `serial`/`identity`) + `text("label").notNull()`, registered in `schema.ts`
- [ ] `communicationMethodEnum` deleted from `enums.ts`; the other three enums untouched
- [ ] `provider_access_methods` column is `integer("communication_method_id").notNull().references(() => communicationMethods.id)` plus an index on it
- [ ] Migration generated with `drizzle-kit generate`, then the idempotent seed **hand-appended in the exact order from design.md Component 8**: `CREATE TABLE` → `INSERT … ON CONFLICT ("id") DO NOTHING` (`1, 'HTTP'`; `2, 'Protocol Buffers'`) → `DROP COLUMN` → `ADD COLUMN` → `ADD CONSTRAINT` FK → `CREATE INDEX` → `DROP TYPE "public"."communication_method"`
- [ ] e2e asserts on the freshly migrated DB: `communication_methods` holds **exactly** `[{1,'HTTP'},{2,'Protocol Buffers'}]`; `SELECT 1 FROM pg_type WHERE typname = 'communication_method'` returns **zero rows**; `provider_access_methods.communication_method_id` has `data_type = 'integer'` and a FK constraint to `communication_methods(id)`
- [ ] e2e asserts idempotency (PROV-22): re-executing the seed `INSERT` statement leaves the row count at exactly 2 and raises no error
- [ ] Gate check passes: `pnpm --filter admin-api test && pnpm --filter admin-api test:e2e`
- [ ] Test count: admin-api e2e ≥ T1 total + 5 new tests; no pre-existing test deleted or weakened

**Tests**: e2e
**Gate**: full

**Commit**: `feat(providers): replace communication_method enum with lookup table`

---

### T3: Contracts — provider schemas [P]

**What**: Add the provider request/response zod schemas to the shared contracts package and export them from the barrel.
**Where**: new `apps/packages/contracts/src/providers.ts` + `providers.spec.ts`; modify `apps/packages/contracts/src/index.ts`
**Depends on**: None
**Reuses**: `contracts/src/customers.ts` structure (input/output/query/list quartet + spec); barrel already carries the `biome-ignore` comments
**Requirement**: PROV-03, PROV-04, PROV-05, PROV-12, PROV-24 (shape half)

**Tools**:

- MCP: `context7` (only if a zod 4 API needs confirming)
- Skill: NONE

**Done when**:

- [ ] Exports `communicationMethodIdSchema` (`z.int().positive()` — **no `z.enum`**), `communicationMethodOutputSchema`, `listCommunicationMethodsOutputSchema`, `accessMethodInputSchema`, `accessMethodsInputSchema`, `createProviderInputSchema`, `updateProviderInputSchema`, `providerOutputSchema`, `listProvidersQuerySchema`, `listProvidersOutputSchema` + all inferred types from design.md §1
- [ ] `url` validated as trim → non-empty → `≤ 2048` → `URL.canParse` (**not** `z.url()`)
- [ ] `accessMethodsInputSchema` is `.min(1)` + a `superRefine` rejecting duplicate `(communicationMethodId, url)` pairs
- [ ] Re-exported from `index.ts` following the existing `biome-ignore` comment pattern
- [ ] `providers.spec.ts` covers every row of the design's validation-rules table **and every spec edge case**: `host:50051` accepted · `routes.googleapis.com:443` accepted · `https://…` accepted · `""` rejected · `not a url` rejected · `http://` rejected · 2049-char url rejected · duplicate `(methodId,url)` rejected · same methodId + different urls accepted · `communicationMethodId` of `0`/`-1`/`1.5`/missing rejected · zero access methods rejected · whitespace-only `name` rejected · `maxWaypointsPerRequest` of `0`/`-1`/`1.5`/missing rejected · `2147483647` accepted · non-boolean/missing `supportsAsyncOperations` rejected
- [ ] `pnpm --filter @route-bastion/contracts build` run so downstream packages see the new types
- [ ] Gate check passes: `pnpm --filter @route-bastion/contracts test`
- [ ] Test count: contracts ≥ 58 baseline + 18 new tests; no pre-existing test deleted or weakened

**Tests**: unit
**Gate**: quick

**Commit**: `feat(contracts): add cloud provider schemas`

---

### T4: Providers module scaffolding — types + cursor helper

**What**: Create the providers module's internal type index and the cursor encode/decode helper with its unit spec.
**Where**: new `apps/admin-api/src/modules/providers/@types/index.ts`, `apps/admin-api/src/modules/providers/cursor.ts`, `apps/admin-api/src/modules/providers/cursor.spec.ts`
**Depends on**: T3
**Reuses**: **Copy** `modules/customers/cursor.ts` + `cursor.spec.ts` (deliberate duplication — R-05); `modules/customers/@types/index.ts` shape
**Requirement**: PROV-07 (pagination substrate)

**Tools**:

- MCP: NONE
- Skill: NONE

**Done when**:

- [ ] `@types/index.ts` declares `ProviderAggregate`, `CreateProviderData`, `UpdateProviderData`, `ProvidersCursor`, `ListProvidersParams`, `ListProvidersResult` exactly as in design.md "Internal" data models
- [ ] `cursor.ts` exports `encodeCursor` / `decodeCursor` over `{ createdAt, id }` base64url, matching the customers implementation
- [ ] `cursor.spec.ts` covers round-trip fidelity and corrupt input (`"garbage"`, malformed base64, valid base64 with wrong JSON shape) → `null`
- [ ] Gate check passes: `pnpm --filter admin-api test`
- [ ] Test count: admin-api unit ≥ 91 baseline + 4 new tests; no pre-existing test deleted or weakened

**Tests**: unit
**Gate**: quick

**Commit**: `feat(providers): add module types and cursor helper`

---

### T5: Walking skeleton + `GET /providers/communication-methods`

**What**: Stand up the whole providers wiring (port, Drizzle repo, service, controller, module, DI bindings) with exactly one working route — the communication-methods lookup.
**Where**: new `modules/providers/providers.repository.ts`, `modules/providers/providers.service.ts`, `modules/providers/providers.controller.ts`, `modules/providers/providers.module.ts`, `modules/providers/outputs/communication-methods.ts`, `modules/infra/database/drizzle/repositories/drizzle-providers.repository.ts`, `test/providers.e2e-spec.ts`; modify `modules/infra/database/database.module.ts`, `src/app.module.ts`
**Depends on**: T4
**Reuses**: `CustomersRepository` abstract-class-as-DI-token pattern; `DrizzleCustomersRepository` constructor shape; `CustomersController`/`CustomersModule` verbatim; `test/helpers/auth.ts` `seedAdminAndLogin`
**Requirement**: PROV-23

**Tools**:

- MCP: NONE
- Skill: NONE

**Done when**:

- [ ] `ProvidersRepository` abstract class declares the full port surface from design.md §2 (`getByID`, `getByName`, `list`, `createAggregate`, `updateAggregate`, `softDelete`, `listCommunicationMethods`); only `listCommunicationMethods` is implemented in this task, the rest throw `not implemented` and are filled in by T6–T9
- [ ] `DrizzleProvidersRepository.listCommunicationMethods()` returns every lookup row ordered by `id`
- [ ] `ProvidersService.listCommunicationMethods()` passthrough; `ProvidersController` is `@Controller("providers")` + `@ApiTags("providers")` with **no `@Public()`** (AD-005/AD-008), and `@Get("communication-methods")` is declared **before** any future `:id` GET route
- [ ] `DatabaseModule` binds and exports `{ provide: ProvidersRepository, useClass: DrizzleProvidersRepository }`; `ProvidersModule` registered in `AppModule`
- [ ] `test/providers.e2e-spec.ts` created with the `beforeEach` cleanup rule from the Parallelism Assessment (`TRUNCATE providers … CASCADE`, **never** `communication_methods`)
- [ ] e2e asserts: authenticated `GET /providers/communication-methods` → **200** with `{ items: [{id:1,label:'HTTP'},{id:2,label:'Protocol Buffers'}] }`; no JWT → **401** (PROV-23)
- [ ] Gate check passes: `pnpm --filter admin-api test && pnpm --filter admin-api test:e2e`
- [ ] Test count: admin-api e2e ≥ T2 total + 2 new tests; no pre-existing test deleted or weakened

**Tests**: e2e
**Gate**: full

**Commit**: `feat(providers): scaffold module and expose communication methods`

---

### T6: `POST /providers` — transactional aggregate create

**What**: Implement the create path end to end: atomic `createAggregate`, service rules (method-id existence check + name pre-check + race mapping), and the controller route.
**Where**: modify `drizzle-providers.repository.ts`, `providers.service.ts`, `providers.controller.ts`; new `modules/providers/inputs/create.ts`, `modules/providers/outputs/provider.ts`, `src/shared/exceptions/validation.exception.ts`, `modules/providers/providers.service.spec.ts`; extend `test/providers.e2e-spec.ts`
**Depends on**: T5
**Reuses**: `AlreadyExistsException` shape for the new `ValidationException`; `CustomersService.create` + `customers.service.spec.ts` fake-repo pattern; `createZodDto` + `ZodResponse` DTO pattern
**Requirement**: PROV-01, PROV-02, PROV-03, PROV-04, PROV-05, PROV-06, PROV-24

**Tools**:

- MCP: `context7` (`/drizzle-team/drizzle-orm-docs` — confirm `db.transaction` rollback semantics before writing the first transaction in this codebase)
- Skill: `coding-guidelines`

**Done when**:

- [ ] `createAggregate` runs **one** `db.transaction`: insert `providers` → N `provider_access_methods` → `provider_features` → `provider_constraints`. **Every statement inside the callback uses `tx`, never `this.drizzle.db`** (R-04)
- [ ] PG error `23505` on `providers_name_unique` is caught and rethrown as `AlreadyExistsException` (race-safe 409, R-03)
- [ ] `ValidationException` added to `src/shared/exceptions/` mirroring `already-exists.exception.ts`
- [ ] `ProvidersService.create` validates every `communicationMethodId` against `listCommunicationMethods()` → `ValidationException`; pre-checks the name via `getByName`; returns the `Result` tuple (errors-as-values per CODING-STANDARDS.md)
- [ ] Controller `POST` maps `ValidationException → BadRequestException`, `AlreadyExistsException → ConflictException`, and carries explicit `@ZodResponse` / `@ApiBadRequestResponse` / `@ApiConflictResponse` decorators
- [ ] **Unit** (`providers.service.spec.ts`, fake repo): unknown method id → `ValidationException`; duplicate name found by pre-check → `AlreadyExistsException`; repo throws `AlreadyExistsException` (lost race) → surfaced as the error arm, not a crash; happy path → `toOutput` maps dates to ISO strings and `modifiedAt: null`
- [ ] **e2e**: valid create → **201** with the full aggregate incl. access-method ids (PROV-01) · duplicate active name → **409**, `SELECT count(*) FROM providers` unchanged (PROV-02) · zero access methods → **400** (PROV-03) · invalid url / non-positive / fractional method id → **400** (PROV-04) · blank name, `maxWaypointsPerRequest` 0, non-boolean async → **400** (PROV-05) · unknown-but-well-formed `communicationMethodId` → **400** with zero rows written (PROV-24) · two methods sharing a `communicationMethodId` with different urls → **201** · duplicate `(methodId,url)` pair → **400**
- [ ] **e2e atomicity (the discriminating test for PROV-06)**: force a mid-aggregate failure and assert **zero rows in all four tables** — `providers`, `provider_access_methods`, `provider_features`, `provider_constraints`
- [ ] Gate check passes: `pnpm --filter admin-api test && pnpm --filter admin-api test:e2e`
- [ ] Test count: admin-api unit ≥ T4 total + 5 new tests; admin-api e2e ≥ T5 total + 10 new tests; no pre-existing test deleted or weakened

**Tests**: unit + e2e
**Gate**: full

**Commit**: `feat(providers): create provider aggregate transactionally`

---

### T7: `GET /providers` — cursor-paginated aggregate list

**What**: Implement the list path: batch-loaded aggregate assembly, cursor pagination, name search, and the controller route.
**Where**: modify `drizzle-providers.repository.ts`, `providers.service.ts`, `providers.controller.ts`, `providers.service.spec.ts`; new `modules/providers/inputs/list-query.ts`, `modules/providers/outputs/list.ts`; extend `test/providers.e2e-spec.ts`
**Depends on**: T6
**Reuses**: `DrizzleCustomersRepository.list` cursor predicate verbatim; `CustomersService.list` (`limit: 10`, encode `nextCursor`)
**Requirement**: PROV-07, PROV-08, PROV-09

**Tools**:

- MCP: NONE
- Skill: NONE

**Done when**:

- [ ] `list` pages `providers` with `limit + 1`, `ORDER BY created_at DESC, id DESC`, filtered to `deleted_at IS NULL`
- [ ] Sub-rows **batch-loaded** with `inArray(providerId, pageIds)` — constant 4 queries per page, **not** N+1 (R-02); access-method rows filtered to `deleted_at IS NULL`
- [ ] Search applies `ilike(providers.name, %search%)` and still respects the active-only filter
- [ ] **Unit**: service encodes/decodes the cursor, requests `limit + 1` and trims, returns `nextCursor: null` on the last page; a corrupt cursor is treated as the first page rather than erroring
- [ ] **e2e**: list returns only non-deleted providers, each with its full aggregate (PROV-07) · search filters by name and excludes soft-deleted matches (PROV-08) · no matches and empty table → `{ items: [], nextCursor: null }` (PROV-09) · paging across ≥ 3 pages yields stable, non-overlapping, complete ordering · a provider with 2 access methods and one with 0 active methods both render correctly
- [ ] Gate check passes: `pnpm --filter admin-api test && pnpm --filter admin-api test:e2e`
- [ ] Test count: admin-api unit ≥ T6 total + 3 new tests; admin-api e2e ≥ T6 total + 5 new tests; no pre-existing test deleted or weakened

**Tests**: unit + e2e
**Gate**: full

**Commit**: `feat(providers): list providers with cursor pagination and search`

---

### T8: `PUT /providers/:id` — transactional update with access-method diff

**What**: Implement the update path: atomic `updateAggregate` with the three-branch access-method diff, service rules, and the controller route.
**Where**: modify `drizzle-providers.repository.ts`, `providers.service.ts`, `providers.controller.ts`, `providers.service.spec.ts`; new `modules/providers/inputs/update.ts`; extend `test/providers.e2e-spec.ts`
**Depends on**: T7
**Reuses**: `CustomersService.update` structure; `createAggregate` transaction pattern from T6
**Requirement**: PROV-10, PROV-11, PROV-12, PROV-13, PROV-14, PROV-15

**Tools**:

- MCP: NONE
- Skill: NONE

**Done when**:

- [ ] `updateAggregate` runs **one** `db.transaction` (all statements on `tx`): update `providers` (`name`, `modifiedAt: new Date()`) → upsert features/constraints → diff access methods — payload entry **with** a matching active `id` → `UPDATE`; **without** `id` → `INSERT`; active row absent from the payload → `UPDATE … SET deleted_at = now()` (**soft-delete, never hard-delete**, PROV-11)
- [ ] Every access-method `UPDATE` is scoped by `AND provider_id = :id` so a foreign id matches zero rows (R-08)
- [ ] `23505` mapped to `AlreadyExistsException` on this path too
- [ ] `ProvidersService.update`: `getByID` → `NotFoundException` when absent or soft-deleted; method-id existence check → `ValidationException`; name-changed pre-check where the owner must be the same id → `AlreadyExistsException`
- [ ] Controller `PUT` uses `ParseUUIDPipe` and the three-arm error mapping, with explicit Swagger decorators for 400/404/409
- [ ] **Unit**: 404 when `getByID` returns `null`; 409 when the name belongs to a **different** active provider; **no** 409 when the name belongs to the same provider (self-rename is legal); unknown method id → `ValidationException`; repo race `AlreadyExistsException` surfaced as the error arm
- [ ] **e2e**: valid update → **200** with a non-null `modifiedAt` and the changes applied (PROV-10) · removing a method soft-deletes that row (`deleted_at IS NOT NULL`, row still present) while the provider keeps ≥ 1 active method (PROV-11) · payload with zero access methods → **400**, nothing changed (PROV-12) · rename onto another active provider's name → **409**, nothing changed (PROV-13) · unknown id and soft-deleted id → **404** (PROV-14) · forced mid-update failure → **every one of the four tables is byte-identical to its pre-update state** (PROV-15) · an access-method `id` belonging to **another** provider leaves that other provider untouched and does not adopt the row (R-08)
- [ ] Gate check passes: `pnpm --filter admin-api test && pnpm --filter admin-api test:e2e`
- [ ] Test count: admin-api unit ≥ T7 total + 5 new tests; admin-api e2e ≥ T7 total + 8 new tests; no pre-existing test deleted or weakened

**Tests**: unit + e2e
**Gate**: full

**Commit**: `feat(providers): update provider aggregate transactionally`

---

### T9: `DELETE /providers/:id` — soft delete

**What**: Implement the soft-delete path and the controller route.
**Where**: modify `drizzle-providers.repository.ts`, `providers.service.ts`, `providers.controller.ts`, `providers.service.spec.ts`; extend `test/providers.e2e-spec.ts`
**Depends on**: T8
**Reuses**: `DrizzleCustomersRepository.softDelete`; `CustomersController.delete` (204 + `@HttpCode`)
**Requirement**: PROV-16, PROV-17, PROV-18

**Tools**:

- MCP: NONE
- Skill: NONE

**Done when**:

- [ ] `softDelete` sets `providers.deleted_at` only; sub-rows deliberately untouched (R-06)
- [ ] `ProvidersService.delete` returns `NotFoundException` for an absent or already soft-deleted provider, otherwise `[null, null]`
- [ ] Controller `DELETE` returns **204** with no body, `ParseUUIDPipe` on `:id`, explicit `@ApiNoContentResponse` / `@ApiNotFoundResponse`
- [ ] **Unit**: 404 when `getByID` returns `null`; success path calls `softDelete` exactly once with the right id
- [ ] **e2e**: delete → **204** and the provider disappears from `GET /providers` (PROV-16) · unknown id → **404** · deleting the same id twice → second call **404** (PROV-17) · after deleting, **creating a new provider that reuses the freed name succeeds with 201** (PROV-18) · sub-rows of the deleted provider still exist in the DB but are unreachable through the API (R-06)
- [ ] Gate check passes: `pnpm --filter admin-api test && pnpm --filter admin-api test:e2e`
- [ ] Test count: admin-api unit ≥ T8 total + 2 new tests; admin-api e2e ≥ T8 total + 5 new tests; no pre-existing test deleted or weakened

**Tests**: unit + e2e
**Gate**: full

**Commit**: `feat(providers): soft delete providers`

---

### T10: admin-ui providers HTTP service [P]

**What**: Create the `ky`-based providers API client with static `list` / `create` / `update` / `remove` / `listCommunicationMethods` methods.
**Where**: new `apps/admin-ui/src/modules/providers/services/providers.service.ts` + `providers.service.spec.ts`
**Depends on**: T3
**Reuses**: `modules/customers/services/customers.service.ts` (42 lines) + its spec (82 lines) verbatim in style; `shared/http/client`
**Requirement**: PROV-19, PROV-23 (client half)

**Tools**:

- MCP: NONE
- Skill: NONE

**Done when**:

- [ ] Static methods `list(query)`, `create(input)`, `update(id, input)`, `remove(id)`, `listCommunicationMethods()` calling the matching admin-api routes through the shared `http` client
- [ ] Spec asserts each method hits the expected URL/verb, forwards `cursor`/`search` query params, returns the parsed body, and lets HTTP errors propagate to the caller
- [ ] Gate check passes: `pnpm --filter admin-ui exec vitest run`
- [ ] Test count: admin-ui ≥ 101 baseline + 6 new tests; no pre-existing test deleted or weakened

**Tests**: unit
**Gate**: quick

**Commit**: `feat(admin-ui): add providers http service`

---

### T11: admin-ui providers form schema & helpers [P]

**What**: Create the front-end form schema, the access-methods schema, and the payload/error mapping helpers.
**Where**: new `apps/admin-ui/src/modules/providers/form.ts` + `form.spec.ts`
**Depends on**: T3
**Reuses**: `modules/customers/form.ts` (21 lines) + `form.spec.ts` (41 lines)
**Requirement**: PROV-20

**Tools**:

- MCP: NONE
- Skill: NONE

**Done when**:

- [ ] Exports `providerFormSchema` (name / `supportsAsyncOperations` / `maxWaypointsPerRequest`), `accessMethodsSchema`, `toProviderInput()`, and `mapIssuesByIndex()` for per-row errors
- [ ] Schemas are **derived from the contracts schemas**, not re-typed by hand, so the two validation sites cannot drift
- [ ] Spec covers: valid form → parsed input; blank name rejected; `maxWaypointsPerRequest` 0/negative/fractional rejected; a row with `communicationMethodId: null` rejected; invalid url rejected; `host:50051` accepted; duplicate `(methodId,url)` rejected; `toProviderInput` drops the client-only `key` field and preserves `id` for existing rows / omits it for new ones; `mapIssuesByIndex` groups zod issues under the right row index
- [ ] Gate check passes: `pnpm --filter admin-ui exec vitest run`
- [ ] Test count: admin-ui ≥ T10 total + 9 new tests; no pre-existing test deleted or weakened

**Tests**: unit
**Gate**: quick

**Commit**: `feat(admin-ui): add providers form schema and helpers`

---

### T12: admin-ui providers Pinia store

**What**: Create the providers store with cursor pagination, search, refetch-after-write, and the cached communication-methods lookup.
**Where**: new `apps/admin-ui/src/modules/providers/stores/providers.store.ts` + `providers.store.spec.ts`
**Depends on**: T10
**Reuses**: `modules/customers/stores/customers.store.ts` (104 lines) + its spec (120 lines) — mirror `cursorStack` / `hasPrev` / `hasNext` / `setSearch` / `refetch` verbatim
**Requirement**: PROV-07, PROV-09, PROV-25 (state half)

**Tools**:

- MCP: NONE
- Skill: NONE

**Done when**:

- [ ] Mirrors the customers store surface, **plus** `communicationMethods` state, `loadCommunicationMethods()` (fetched once and cached for the session), and a `methodLabel(id)` getter
- [ ] Every write (`create` / `update` / `remove`) calls `refetch()`
- [ ] Spec (with `ProvidersService` mocked): `fetchNext`/`fetchPrev` push/pop `cursorStack` and reload the right cursor; `hasNext` follows `nextCursor`; `hasPrev` follows stack depth; `setSearch` trims and resets to page 1; a failed `list` sets `error`, clears `items` and `nextCursor`; **`loadCommunicationMethods()` calls the service only once across repeated invocations (caching)**; `methodLabel` returns the label for a known id and a safe fallback for an unknown one
- [ ] Gate check passes: `pnpm --filter admin-ui exec vitest run`
- [ ] Test count: admin-ui ≥ T11 total + 10 new tests; no pre-existing test deleted or weakened

**Tests**: unit
**Gate**: quick

**Commit**: `feat(admin-ui): add providers store`

---

### T13: `ProviderFormDialog.vue` [P]

**What**: Build the create/edit modal with the access-method repeater held **outside** `<Form>`, plus its component spec.
**Where**: new `apps/admin-ui/src/modules/providers/components/ProviderFormDialog.vue` + `ProviderFormDialog.spec.ts`
**Depends on**: T11, T12
**Reuses**: `CustomerFormDialog.vue` (167 lines) + its spec (51 lines); existing `data-testid` conventions
**Requirement**: PROV-19, PROV-20, PROV-25

**Tools**:

- MCP: `context7` (`@primevue/forms` / PrimeVue `Select` API — do not write these from memory)
- Skill: `coding-guidelines`

**Done when**:

- [ ] Scalar fields use `<Form>` + `zodResolver(providerFormSchema)`; the repeater lives in a local `rows` ref typed `{ key: number; id: string | null; communicationMethodId: number | null; url: string }[]` and is validated with `accessMethodsSchema.safeParse()` on submit (R-01)
- [ ] Each row renders a PrimeVue `Select` bound to `store.communicationMethods` with `optionLabel="label"` / `optionValue="id"` — **no hardcoded option array anywhere in the front-end**
- [ ] Removing a row splices `rows` **and** drops its `rowErrors` entry; invalid submit sets `rowErrors` and keeps the dialog open
- [ ] Spec asserts: **the rendered select options come from the mocked lookup response, not a hardcoded array** (PROV-25) — the test must fail if options are hardcoded · adding a row renders another repeater entry · **removing a row excludes it from the submitted payload** (the discriminating test for R-01) · an invalid submit shows field-level errors and does **not** close the dialog (PROV-20) · a valid submit emits the payload with `id` preserved on existing rows and absent on new ones · edit mode prefills from the passed provider
- [ ] Gate check passes: `pnpm --filter admin-ui exec vitest run`
- [ ] Test count: admin-ui ≥ T12 total + 7 new tests; no pre-existing test deleted or weakened

**Tests**: unit (component)
**Gate**: quick

**Commit**: `feat(admin-ui): add provider form dialog`

---

### T14: `DeleteProviderDialog.vue` [P]

**What**: Build the delete confirmation dialog plus its component spec.
**Where**: new `apps/admin-ui/src/modules/providers/components/DeleteProviderDialog.vue` + `DeleteProviderDialog.spec.ts`
**Depends on**: T12
**Reuses**: `DeleteCustomerDialog.vue` (76 lines) + its spec (68 lines)
**Requirement**: PROV-19, PROV-20

**Tools**:

- MCP: NONE
- Skill: NONE

**Done when**:

- [ ] Renders the target provider's name in the confirmation copy; confirm calls `store.remove(id)`; cancel closes without calling the store
- [ ] Spec asserts: confirm triggers removal exactly once and closes the dialog · cancel closes without any store call · a rejected removal keeps the dialog open and surfaces the error
- [ ] Gate check passes: `pnpm --filter admin-ui exec vitest run`
- [ ] Test count: admin-ui ≥ T13 total + 3 new tests; no pre-existing test deleted or weakened

**Tests**: unit (component)
**Gate**: quick

**Commit**: `feat(admin-ui): add delete provider dialog`

---

### T15: `ProvidersView.vue`

**What**: Build the providers page — DataTable, debounced search, prev/next pagination, empty state, and the create/edit/delete actions wiring both dialogs.
**Where**: new `apps/admin-ui/src/modules/providers/views/ProvidersView.vue` + `ProvidersView.spec.ts`
**Depends on**: T12, T13, T14
**Reuses**: `CustomersView.vue` (188 lines) + its spec (112 lines); `shared/format/date` `formatDateBR`; `@vueuse/core` `useDebounceFn`
**Requirement**: PROV-19, PROV-20, PROV-09

**Tools**:

- MCP: `chrome-devtools` (after the gate passes, drive the real page: create → edit → delete loop, per the user's tooling decision)
- Skill: `coding-guidelines`

**Done when**:

- [ ] Columns: Nome · Métodos de acesso (labels resolved via `store.methodLabel`) · Async · Máx. waypoints · Criado em · ações
- [ ] Calls `store.fetchFirstPage()` and `store.loadCommunicationMethods()` on mount; debounced search calls `store.setSearch`; prev/next buttons are disabled per `hasPrev`/`hasNext`
- [ ] Spec asserts: rows render from store state with method **labels** (not raw ids) · empty store renders the empty state (PROV-09) · typing in search calls `setSearch` after the debounce · next/prev call the store and respect the disabled state · the create action opens `ProviderFormDialog` · a row's edit action opens the dialog prefilled · a row's delete action opens `DeleteProviderDialog` · a successful write closes the dialog and the list reflects the refetch (PROV-20)
- [ ] Gate check passes: `pnpm --filter admin-ui exec vitest run`
- [ ] Test count: admin-ui ≥ T14 total + 8 new tests; no pre-existing test deleted or weakened

**Tests**: unit (component)
**Gate**: quick

**Commit**: `feat(admin-ui): add providers view`

---

### T16: Router route + sidebar navigation

**What**: Register the providers route and add its sidebar entry.
**Where**: modify `apps/admin-ui/src/router/index.ts`, `apps/admin-ui/src/router/index.spec.ts`, `apps/admin-ui/src/shared/layouts/DashboardLayout.vue`
**Depends on**: T15
**Reuses**: The existing `routes` const + `children` array pattern; the `Customers` sidebar `RouterLink`
**Requirement**: PROV-19

**Tools**:

- MCP: NONE
- Skill: NONE

**Done when**:

- [ ] `routes.Providers = "/dashboard/providers"` added and a child route under `DashboardLayout` lazily importing `ProvidersView.vue`
- [ ] Sidebar `RouterLink` to Providers added in `DashboardLayout.vue`
- [ ] The route inherits `meta.requiresAuth` from its parent; `index.spec.ts` asserts an unauthenticated visit to the providers path resolves to the login route
- [ ] Gate check passes: `pnpm --filter admin-ui exec vitest run`
- [ ] Test count: admin-ui ≥ T15 total + 1 new test; no pre-existing test deleted or weakened

**Tests**: unit
**Gate**: quick

**Commit**: `feat(admin-ui): add providers route and sidebar entry`

---

### T17: Schema documentation & requirement traceability

**What**: Record the enum → lookup-table schema change in the project's own docs and close out the spec's traceability table.
**Where**: modify `.notebook/domain-model.md`, `docs/ARCHITECTURE.md`, `.specs/features/cloud-providers-crud/spec.md`
**Depends on**: T16
**Reuses**: Existing doc structure
**Requirement**: R-11 mitigation; spec traceability closeout

**Tools**:

- MCP: NONE
- Skill: NONE

**Done when**:

- [ ] `.notebook/domain-model.md` records that admin-api replaced the `communication_method` PG enum with the `communication_methods` lookup table (ids 1/2 stable and deliberately referenceable), and that the **broker still holds its own enum in a separate database** — flagged as a hard prerequisite of the deferred Redis-cache feature (R-10)
- [ ] `docs/ARCHITECTURE.md` notes, next to the ERD image/dbdocs link, that the rendered ERD is **stale** with respect to this change
- [ ] `spec.md` traceability table statuses moved to `Verified` and the coverage line updated from `0 mapped to tasks`
- [ ] **Flagged to the user as an external manual action** (not doable from this repo): update the authoritative DBDiagram at `https://dbdocs.io/pietro.developer/RouteBastionDB` and re-export `docs/images/ERD.png`
- [ ] Gate check passes: `./node_modules/.bin/biome check .`
- [ ] Test count: unchanged (docs-only task)

**Tests**: none
**Gate**: build

**Commit**: `docs(providers): record communication methods lookup table`

---

## Parallel Execution Map

```
Phase 1 (schema, migrations, contracts):
  T1 ──→ T2
  T3 [P]  (independent — contracts unit tests, no schema dependency)

Phase 2 (admin-api backend, strictly sequential — e2e is not parallel-safe):
  T3, T2 complete, then:
    T4 ──→ T5 ──→ T6 ──→ T7 ──→ T8 ──→ T9

Phase 3 (admin-ui):
    ├── T10 [P] ─┐
    └── T11 [P] ─┤
                 └─ T10 ──→ T12 ──┬── T13 [P] ─┐
                                  └── T14 [P] ─┴──→ T15 ──→ T16

Phase 4 (docs):
  T16 complete, then:
    T17
```

**Parallelism constraint:** A task marked `[P]` must have ALL of these — no unfinished dependencies, a parallel-safe required test type, and no shared mutable state with other `[P]` tasks in the same phase.

Phase 2 carries **no** `[P]` flags: every task in it gates on admin-api e2e, which the Parallelism Assessment marks **not parallel-safe** (`fileParallelism: false` + shared Testcontainer + `TRUNCATE` in `beforeEach`).

---

## Task Granularity Check

| Task | Scope | Status |
| ---- | ----- | ------ |
| T1: Migration A | 1 schema edit + 1 generated migration | ✅ Granular |
| T2: Migration B | 1 cohesive schema change (enum→table) across 4 schema files that must move together or the build breaks | ✅ Granular (cohesive; splitting leaves the repo non-compiling) |
| T3: Contracts | 1 module + barrel line | ✅ Granular |
| T4: Types + cursor | 2 cohesive scaffolding files | ✅ Granular |
| T5: Skeleton + lookup route | 1 endpoint + the wiring that makes it reachable (merge-backward per test co-location rules) | ⚠️ Largest task — accepted: the walking skeleton cannot be split without producing untestable code |
| T6: `POST /providers` | 1 endpoint | ✅ Granular |
| T7: `GET /providers` | 1 endpoint | ✅ Granular |
| T8: `PUT /providers/:id` | 1 endpoint | ✅ Granular |
| T9: `DELETE /providers/:id` | 1 endpoint | ✅ Granular |
| T10: UI service | 1 file | ✅ Granular |
| T11: UI form schema | 1 file | ✅ Granular |
| T12: UI store | 1 file | ✅ Granular |
| T13: FormDialog | 1 component | ✅ Granular |
| T14: DeleteDialog | 1 component | ✅ Granular |
| T15: View | 1 component | ✅ Granular |
| T16: Router + sidebar | 2 small edits, one concern (navigation) | ✅ Granular |
| T17: Docs | docs only | ✅ Granular |

---

## Diagram-Definition Cross-Check

| Task | Depends On (task body) | Diagram Shows | Status |
| ---- | ---------------------- | ------------- | ------ |
| T1 | None | root of Phase 1 | ✅ Match |
| T2 | T1 | `T1 ──→ T2` | ✅ Match |
| T3 | None | standalone `[P]` in Phase 1 | ✅ Match |
| T4 | T3 | Phase 2 entry after Phase 1 (`T3, T2 complete, then: T4`) | ✅ Match |
| T5 | T4 | `T4 ──→ T5` | ✅ Match |
| T6 | T5 | `T5 ──→ T6` | ✅ Match |
| T7 | T6 | `T6 ──→ T7` | ✅ Match |
| T8 | T7 | `T7 ──→ T8` | ✅ Match |
| T9 | T8 | `T8 ──→ T9` | ✅ Match |
| T10 | T3 | Phase 3 entry `[P]` (Phase 1 complete) | ✅ Match |
| T11 | T3 | Phase 3 entry `[P]` (Phase 1 complete) | ✅ Match |
| T12 | T10 | `T10 ──→ T12` | ✅ Match |
| T13 | T11, T12 | `T12 ──→ T13`; T11 satisfied earlier in the phase | ✅ Match |
| T14 | T12 | `T12 ──→ T14` | ✅ Match |
| T15 | T12, T13, T14 | `T13, T14 ──→ T15` (T12 transitively) | ✅ Match |
| T16 | T15 | `T15 ──→ T16` | ✅ Match |
| T17 | T16 | `T16 complete, then: T17` | ✅ Match |

T13 and T14 are both `[P]` and **do not depend on each other** — both depend only on T12 (and T13 additionally on T11, completed earlier in the phase). ✅ No intra-parallel dependency.

---

## Test Co-location Validation

| Task | Code Layer Created/Modified | Matrix Requires | Task Says | Status |
| ---- | --------------------------- | --------------- | --------- | ------ |
| T1 | Drizzle schema + migration SQL | e2e | e2e | ✅ OK |
| T2 | Drizzle schema + migration SQL | e2e | e2e | ✅ OK |
| T3 | Contracts (zod schemas) | unit | unit | ✅ OK |
| T4 | Internal types (none) + pure helper `cursor.ts` (unit) → highest wins | unit | unit | ✅ OK |
| T5 | Port (none) + DTO (none) + module wiring (none) + Drizzle repo (e2e) + service (unit) + controller (e2e) → highest wins | e2e | e2e | ✅ OK |
| T6 | Drizzle repo (e2e) + service (unit) + controller (e2e) + DTOs (none) | e2e (+unit) | unit + e2e | ✅ OK |
| T7 | Drizzle repo (e2e) + service (unit) + controller (e2e) | e2e (+unit) | unit + e2e | ✅ OK |
| T8 | Drizzle repo (e2e) + service (unit) + controller (e2e) | e2e (+unit) | unit + e2e | ✅ OK |
| T9 | Drizzle repo (e2e) + service (unit) + controller (e2e) | e2e (+unit) | unit + e2e | ✅ OK |
| T10 | admin-ui service | unit | unit | ✅ OK |
| T11 | admin-ui form schema + helpers | unit | unit | ✅ OK |
| T12 | admin-ui store | unit | unit | ✅ OK |
| T13 | admin-ui component | unit (component) | unit (component) | ✅ OK |
| T14 | admin-ui component | unit (component) | unit (component) | ✅ OK |
| T15 | admin-ui component | unit (component) | unit (component) | ✅ OK |
| T16 | Router config + layout | unit (router spec exists as precedent) | unit | ✅ OK |
| T17 | Docs / notebook | none | none | ✅ OK |

**No task defers its tests to a later task.** The two compilation dependencies were resolved by restructuring, per the reference's merge rules:

1. **T5 (merge-backward)** — the Drizzle repository and controller cannot be e2e-tested until the module is registered in `AppModule` and the repository is bound in `DatabaseModule`. Rather than shipping a wiring-only task with `Tests: none`, T5 absorbs the wiring *and* the first real route, so it is verifiable the moment it lands.
2. **T6–T9 (vertical slices)** — each remaining backend task carries repo + service + controller for exactly **one endpoint**, so no layer is ever left unverified waiting on a later task.

---

## Requirement Coverage

| Requirement | Task(s) |
| ----------- | ------- |
| PROV-01 | T6 |
| PROV-02 | T1, T6 |
| PROV-03 | T3, T6 |
| PROV-04 | T3, T6 |
| PROV-05 | T3, T6 |
| PROV-06 | T6 |
| PROV-07 | T4, T7 |
| PROV-08 | T7 |
| PROV-09 | T7, T15 |
| PROV-10 | T8 |
| PROV-11 | T8 |
| PROV-12 | T3, T8 |
| PROV-13 | T1, T8 |
| PROV-14 | T8 |
| PROV-15 | T8 |
| PROV-16 | T9 |
| PROV-17 | T9 |
| PROV-18 | T1, T9 |
| PROV-19 | T13, T14, T15, T16 |
| PROV-20 | T11, T13, T14, T15 |
| PROV-21 | T2 |
| PROV-22 | T2 |
| PROV-23 | T5, T10 |
| PROV-24 | T3, T6 |
| PROV-25 | T12, T13 |

**Coverage: 25 / 25 requirements mapped · 0 unmapped ✅**

Design risks with a mandated discriminating test: R-01 → T13 · R-02 → T7 · R-03 → T1, T6 · R-04 → T6, T8 · R-08 → T8 · R-09 → T2 · R-10/R-11 → T17.
