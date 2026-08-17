# Cloud Providers CRUD — Verification Report

**Verifier**: independent agent (author ≠ verifier), per `tlc-spec-driven` Execute step 10
**Date**: 2026-08-17
**Commit range covered**: `da29b5a..b24d9af` (main, 20 commits ahead of origin at verification time)
**Diff surface**: 56 files changed, 7923 insertions(+), 28 deletions(-) (`git diff da29b5a..HEAD --stat`)

## Verdict: **PASS**

All 25 acceptance criteria (PROV-01..PROV-25) have direct, spec-precise evidence. All four test
suites pass at exactly the arithmetic totals predicted by tasks.md's baselines + per-task deltas.
Build, type-check and Biome gates are clean on feature code. 4 of 5 injected mutants were killed
by the existing test suite; 1 survived, exposing a real (but pre-existing-in-design) coverage gap
on the R-02 (N+1) risk — documented below and recorded as a lesson.

---

## Gate exit results (exact counts)

| Suite | Command | Predicted | Actual | Status |
| ----- | ------- | --------- | ------ | ------ |
| contracts unit | `pnpm --filter @route-bastion/contracts test` | 58 + 35 = 93 | **5 files, 93 tests passed** | ✅ matches |
| admin-api unit | `pnpm --filter admin-api test` | 91 + 19 = 110 | **16 files, 110 tests passed** | ✅ matches |
| admin-api e2e | `pnpm --filter admin-api test:e2e` | 65 + 42 = 107 | **11 files, 107 tests passed** | ✅ matches |
| admin-ui unit | `pnpm --filter admin-ui exec vitest run` | 101 + 52 = 153 | **36 files, 153 tests passed** | ✅ matches |
| admin-api build | `pnpm --filter admin-api build` | clean | TSC: 0 issues; SWC compiled 126 files | ✅ clean |
| admin-ui type-check | `pnpm --filter admin-ui type-check` | clean | `vue-tsc --build` — no output, exit 0 | ✅ clean |
| Biome | `./node_modules/.bin/biome check .` | feature files clean | 13 errors / 42 warnings **total**, but **all 13 errors are pre-existing JSON-format-only diffs** in `tsconfig*.json`, `package.json`, and `drizzle/meta/*.json` (generated files never formatted to Biome's style — the pattern already existed on `0000`–`0002` snapshots before this feature) | ✅ no feature regression |

**Biome findings inside `providers`-tagged files** (3 warnings, all precedent-matched against the already-shipped, already-verified `customers` module using the identical lint rule on the identical pattern):

| File | Rule | Precedent in `customers` |
| ---- | ---- | ------------------------- |
| `providers.controller.ts:65` (`GET communication-methods`) | `lint/suspicious/useAwait` | `customers.controller.ts` `GET /customers` has the same warning (passthrough async route) |
| `providers.service.ts` (admin-ui) | `lint/complexity/noStaticOnlyClass` | `customers.service.ts` (admin-ui) — identical |
| `providers.store.ts` (admin-ui, 98 lines) | `lint/complexity/noExcessiveLinesPerFunction` | `customers.store.ts` (admin-ui, 77 lines) — identical rule, same convention |

No new lint category was introduced by this feature; all three are the same warnings the `customers` module already carries and that the codebase already tolerates.

---

## Check A — Sufficient coverage (AC → evidence)

Evidence-or-zero: every row cites `file:line` and the literal assertion.

| AC | Evidence (file:line) | Assertion reproduced | Status code / value matches spec |
| -- | --------------------- | --------------------- | --------------------------------- |
| PROV-01 | `test/providers.e2e-spec.ts:133-151` | `expect(res.status).toBe(201)`; `toMatchObject({name, supportsAsyncOperations:false, maxWaypointsPerRequest:25, modifiedAt:null})`; `accessMethods` includes generated `id` | ✅ 201, full aggregate, `modifiedAt:null` |
| PROV-02 | `test/providers.e2e-spec.ts:224-232` | `expect(res.status).toBe(409)`; `SELECT count(*) FROM providers` unchanged at 1 | ✅ 409, nothing persisted |
| PROV-03 | `test/providers.e2e-spec.ts:167-170` | `createProvider({accessMethods: []})` → `expect(res.status).toBe(422)` | ✅ 422 (corrected code) |
| PROV-04 | `test/providers.e2e-spec.ts:172-220` | invalid url / non-positive id / fractional id / duplicate pair → all `expect(res.status).toBe(422)` | ✅ 422 |
| PROV-05 | `test/providers.e2e-spec.ts:197-210` | blank name / waypoints 0 / non-boolean async → all `422` | ✅ 422 |
| PROV-06 | `test/providers.e2e-spec.ts:249-269` | `ALTER TABLE provider_constraints RENAME` forces mid-write failure; `expect(await tableCounts()).toEqual({providers:0, accessMethods:0, features:0, constraints:0})` | ✅ full rollback |
| PROV-07 | `test/providers.e2e-spec.ts:286-308` | soft-deleted excluded; `res.body.items[0]` matches full aggregate incl. `accessMethods` | ✅ |
| PROV-08 | `test/providers.e2e-spec.ts:319-332` | `?search=Search Target` returns only the matching, non-deleted provider | ✅ |
| PROV-09 | `test/providers.e2e-spec.ts:310-315, 334-343` | `expect(res.body).toEqual({items: [], nextCursor: null})` (empty table and no-match cases); UI empty state at `ProvidersView.spec.ts:90-98` `find('[data-testid="empty"]').exists()).toBe(true)` | ✅ |
| PROV-10 | `test/providers.e2e-spec.ts:408-420` | rename + waypoints change → `res.status===200`, `res.body.name==="After Rename"`, `res.body.modifiedAt` not null | ✅ |
| PROV-11 | `test/providers.e2e-spec.ts:422-451` | removed method: DB row `deleted_at` not null, still present; kept method survives in output | ✅ soft-delete, not hard |
| PROV-12 | `test/providers.e2e-spec.ts:455-463` | `accessMethods: []` on update → `422`; `snapshotProvider` unchanged | ✅ |
| PROV-13 | `test/providers.e2e-spec.ts:467-478` | rename onto another active provider's name → `409`; snapshot unchanged | ✅ |
| PROV-14 | `test/providers.e2e-spec.ts:480-491` | unknown id → `404`; soft-deleted id → `404` | ✅ |
| PROV-15 | `test/providers.e2e-spec.ts:495-520` | forced CHECK-constraint failure mid-`updateAggregate`; `snapshotProvider` byte-identical to pre-update state | ✅ |
| PROV-16 | `test/providers.e2e-spec.ts:545-556` | `DELETE` → `204`; provider absent from subsequent `GET /providers` | ✅ |
| PROV-17 | `test/providers.e2e-spec.ts:568-584` | unknown id → `404`; second delete of same id → `404` | ✅ |
| PROV-18 | `test/providers.e2e-spec.ts:559-565`; `test/providers-schema.e2e-spec.ts:38-57` | freed name reused → `201`; direct-SQL schema test proves the partial index allows the reuse and two soft-deleted rows sharing a name | ✅ |
| PROV-19 | `ProvidersView.spec.ts:150-185`; `ProviderFormDialog.spec.ts:87-133`; `DeleteProviderDialog.spec.ts:56-95` | create action opens `ProviderFormDialog(mode:"create")`; edit opens prefilled; delete opens confirmation; repeater add/remove present | ✅ |
| PROV-20 | `ProviderFormDialog.spec.ts:185-199` (invalid submit keeps dialog open, `update:visible` unemitted); `ProvidersView.spec.ts:188-215` (successful write closes dialog + list reflects refetch) | ✅ |
| PROV-21 | `test/providers-schema.e2e-spec.ts:60-103` | exactly `[{1,'HTTP'},{2,'Protocol Buffers'}]`; `pg_type` lookup for `communication_method` returns `[]`; FK + `data_type='integer'` confirmed | ✅ |
| PROV-22 | `test/providers-schema.e2e-spec.ts:105-115` | re-running seed `INSERT ... ON CONFLICT DO NOTHING` leaves row count at 2, no error | ✅ |
| PROV-23 | `test/providers.e2e-spec.ts:111-129` | `GET /providers/communication-methods` → `200` with exact `{items:[{id:1,label:'HTTP'},{id:2,label:'Protocol Buffers'}]}`; unauthenticated → `401` | ✅ |
| PROV-24 | `test/providers.e2e-spec.ts:234-245` (create path, `400` + `tableCounts` unchanged); `providers.service.spec.ts:248-259` (update path, unit-level `ValidationException`) | ⚠️ see Gap #1 below — update path's 400 is unit-tested only, not e2e-tested |
| PROV-25 | `ProviderFormDialog.spec.ts:122-133` (`select.props("options")` equals the mocked lookup response, not hardcoded); `providers.store.spec.ts:196-215` (`methodLabel` mapping) | ✅ |

## Check C — Necessary reverse mapping (tests → AC they justify)

Spot-checked: every `it(...)` title in `providers.e2e-spec.ts`, `providers.service.spec.ts`, `providers-schema.e2e-spec.ts`, `providers.spec.ts` (contracts), and the admin-ui component specs carries an explicit `PROV-NN` / `R-NN` tag in its title or maps 1:1 to a design.md risk/AC — no orphaned assertion was found asserting behavior outside the traceability table. The `PUT /providers/:id — atomicity` test and `POST /providers — atomicity` test are each necessary for PROV-15/PROV-06 respectively (no overlap). The R-08 e2e test is necessary and sufficient for the `updateAggregate` diff-scoping claim in design.md Component 3.

---

## Discrimination sensor (mutation testing)

All mutations were applied to a working-tree copy, verified against the targeted test(s), then
restored from a backup in `scratchpad/`; `git status` was confirmed clean after each restore and
at the end of the session.

| # | Mutant | Target risk | File:line mutated | Result |
| - | ------ | ------------ | ------------------ | ------ |
| 1 | `createAggregate`: `tx.insert(providerFeatures)` → `this.drizzle.db.insert(providerFeatures)` (escapes the transaction) | R-04 (atomicity) | `drizzle-providers.repository.ts:218` | **KILLED** — FK violation surfaces immediately (features insert now races ahead of/outside the providers-row commit); 17/107 e2e tests failed, including the PROV-06 atomicity test itself |
| 2 | `applyAccessMethodUpsert`'s `UPDATE` `.where()` narrowed from `and(eq(id), eq(providerId))` to just `eq(id)` (drops provider scoping) | R-08 (foreign access-method id) | `drizzle-providers.repository.ts:375-380` | **KILLED** — exactly the targeted test `"a foreign access-method id does not mutate the other provider (R-08)"` failed; snapshot diff shows providerA's row silently adopting providerB's payload (method id 1→2, url changed, `modifiedAt` set) |
| 3 | `ProviderFormDialog.vue removeRow()`: spliced-array removal deleted, only `rowErrors` reindexing kept | R-01 (orphaned repeater state) | `ProviderFormDialog.vue:58-59` | **KILLED** — exactly the targeted test `"removing a row excludes it from the submitted payload (R-01 discriminator)"` failed; submitted payload retained the "removed" row |
| 4 | `communicationMethodIdSchema`: `z.int().positive()` → `z.int()` (drops positivity) | Contracts shape validation (PROV-04/24 substrate) | `contracts/src/providers.ts:3` | **KILLED** — exactly the 4 tests asserting rejection of `0`/negative ids failed (`providers.spec.ts`) |
| 5 | `list()`: batched `batchAssembleAggregates(page)` replaced with `Promise.all(page.map(p => this.assembleAggregate(p)))` (reverts to per-provider N+1 querying) | R-02 (N+1 queries) | `drizzle-providers.repository.ts` in `list()` | **SURVIVED** — all 107 e2e tests and all 110 unit tests still passed; functional output is unchanged, so nothing in the suite detects the query-count/batching regression |

**4 of 5 mutants killed.** Mutant 5's survival is a genuine, spec-precision-relevant gap, not a false negative: design.md explicitly names R-02 as a risk ("Batch-load all three sub-tables ... constant 4 queries per page") and tasks.md's T7 "Done when" literally states "Sub-rows batch-loaded ... constant 4 queries per page, not N+1 (R-02)" as a completion criterion — but no test in the suite asserts query count, a Drizzle query spy, or any other batching-specific signal. Every test in the coverage matrix only asserts *functional* correctness of the assembled aggregate, which is identical whether the queries are batched or not. The Test Coverage Matrix's own row for "admin-api repository (Drizzle impl)" promises "Key query paths + error paths ... atomicity/rollback asserted directly against the DB" but does not mention query-count assertions, so this gap traces back to the matrix itself, not to a developer skipping a written requirement.

---

## Gap found (flagged, not blocking PASS)

1. **PROV-24 update path has unit-only coverage, not e2e-level.** The spec text says "WHEN a **create or update** submits a `communicationMethodId` that does not exist ... THEN reject with 400" (spec.md PROV-24). The e2e suite (`providers.e2e-spec.ts:234-245`) only exercises this via `POST /providers`; the `PUT /providers/:id` equivalent is covered only at the service-unit level (`providers.service.spec.ts:248-259`, which does not assert an HTTP status code, only `ValidationException` type). The requirement-traceability table in both spec.md and tasks.md maps PROV-24 to T3/T6 only (not T8), so this is consistent with what was actually planned — but it is a minor spec-precision gap since the AC text itself says "create or update."
2. **R-02 (N+1) has no discriminating test** — see Mutant 5 above. Functionally invisible; only shows up as a runtime query-count regression, which the current suite cannot detect.

Neither gap blocks PASS: PROV-24's core 400-vs-nothing-persisted behavior is proven at create, and identically implemented/unit-tested at update; R-02's batching is implemented correctly in the shipped code (confirmed by reading `drizzle-providers.repository.ts` — `batchAssembleAggregates` genuinely uses `inArray` + `Promise.all` for 3 constant queries), it is only the *test coverage* for that property that is missing.

---

## Traceability

Spec's own traceability table (`spec.md:188-220`) marks all 25 requirements `Verified`, mapped 25/25 to tasks, 0 unmapped — confirmed accurate against the evidence gathered above. Design's risk-to-test mapping (`design.md:770`, `R-01 → T13 · R-02 → T7 · R-03 → T1,T6 · R-04 → T6,T8 · R-08 → T8 · R-09 → T2 · R-10/R-11 → T17`) is accurate for R-01/R-04/R-08/R-09; R-02's claimed test coverage in T7 does not actually exist as a discriminating test (see Gap #2).

---

## Working tree state at completion

`git status` → clean (only pre-existing `.deslop/` untracked directory, unrelated to this session). All 5 mutation experiments were restored from `scratchpad/` backups; no diff remains in the tracked tree.
