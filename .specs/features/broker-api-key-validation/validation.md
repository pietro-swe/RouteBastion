# Broker API Key Validation Validation

**Date**: 2026-07-16
**Spec**: `.specs/features/broker-api-key-validation/spec.md`
**Diff range**: `main...feat/api-key-grpc-validation` (16 commits; `8694e36` is an unrelated pre-existing build-break fix, out of scope for AC verification but present in the diff to unblock builds)
**Verifier**: independent fresh sub-agent (author ≠ verifier)

---

## Task Completion

| Task | Status  | Notes |
| ---- | ------- | ----- |
| T1   | ✅ Done | proto + buf config — `buf lint`/`buf build` clean |
| T2   | ✅ Done | generated Go stubs present, `grpc`/`protobuf` direct deps |
| T3   | ✅ Done | `ApiKeyValidationService` + repo methods, +4 unit tests |
| T4   | ✅ Done | gRPC controller + hybrid bootstrap, +4 e2e (incl. 1 bonus hybrid-HTTP check beyond the promised 3) |
| T5   | ✅ Done | `token.go` + table-driven tests (11 cases) |
| T6   | ✅ Done | `validator.go` + `context.go` + 6 test cases |
| T7   | ✅ Done | middleware rewrite + 5 e2e (httptest) cases |
| T8   | ✅ Done | server/client/env wiring + 3 route-level tests |
| T9   | ✅ Done | `RecordUsage` service+controller+e2e, +1 unit / +1 e2e |
| T10  | ✅ Done | async usage dispatcher + 3 unit tests |
| T11  | ✅ Done | usage wired into middleware/server/main lifecycle |
| T12  | ✅ Done | `GetCustomerByApiKey` removed, zero refs (grep-confirmed) |
| T13  | ✅ Done | `pkg/crypto/` deleted, zero refs to Encryption*/APIKey{Comparer,Generator} |
| T14  | ✅ Done | paired migration drops `api_keys`, retains + documents `customers` |

All 14 tasks done. No blocked/partial tasks found.

---

## Spec-Anchored Acceptance Criteria

### P1: Gate optimization requests on a valid API key

| Criterion (WHEN X THEN Y) | Spec-defined outcome | `file:line` + assertion expression | Result |
| -------------------------- | --------------------- | ------------------------------------ | ------ |
| KEYVAL-01: missing/empty header | `401`, no admin-api call | `apps/broker/pkg/middlewares/with_api_key_test.go:75-80` — `rec.Code != 401` fails; `validator.calls != 0` fails | ✅ PASS |
| KEYVAL-02: malformed header | `401` locally, no admin-api call | `apps/broker/pkg/middlewares/with_api_key_test.go:97-102` — `rec.Code`==401, `validator.calls`==0; regex table `apps/broker/internal/modules/auth/token_test.go:8-37` | ✅ PASS |
| KEYVAL-03: active token | request proceeds to handler | `apps/broker/pkg/middlewares/with_api_key_test.go:122-127` — `rec.Code`==200, `ran`==true | ✅ PASS |
| KEYVAL-04: revoked token | `401` | `apps/broker/pkg/middlewares/with_api_key_test.go:149-151` — `revokedRec.Code`==401 | ✅ PASS |
| KEYVAL-05: not-found token | `401` | `apps/broker/pkg/middlewares/with_api_key_test.go:152-154` — `notFoundRec.Code`==401 | ✅ PASS |
| KEYVAL-06: revoked/not-found bodies identical | identical `401` body, no distinction leaked | `apps/broker/pkg/middlewares/with_api_key_test.go:155-157` — `revokedRec.Body.String() != notFoundRec.Body.String()` fails the test | ✅ PASS |
| KEYVAL-07: admin-api unreachable/error/timeout | fail closed `503` | `apps/broker/pkg/middlewares/with_api_key_test.go:174-176` — `rec.Code`==503; timeout composition: `apps/broker/internal/modules/auth/timeout_test.go:23-32` (exceeds deadline → error) and `:34-47` (completes under deadline → no premature failure); wired at `apps/broker/pkg/server/http.go:58-61` | ✅ PASS |

**Status**: ✅ All ACs covered

### P1: Expose the identity of the validated caller

| Criterion | Spec-defined outcome | `file:line` + assertion | Result |
| --------- | --------------------- | ------------------------- | ------ |
| KEYVAL-08: success attaches identity | `customerId`/`apiKeyId` readable via Gin context | `apps/broker/pkg/middlewares/with_api_key_test.go:128-130` — `gotCustomerID`=="customer-1", `gotAPIKeyID`=="key-1" (read via `auth.CustomerID/APIKeyID(ctx)` inside the probe handler) | ✅ PASS |
| KEYVAL-09: failure attaches no identity, handler never runs | handler SHALL NOT execute | `apps/broker/pkg/middlewares/with_api_key_test.go:81-83,103-105,158-160,177-179` — `ran` asserted false on every failure path | ✅ PASS |

**Status**: ✅ All ACs covered

### P1: `Validate` gRPC contract on admin-api (hybrid server)

| Criterion | Spec-defined outcome | `file:line` + assertion | Result |
| --------- | --------------------- | ------------------------- | ------ |
| KEYVAL-10: Validate computes sha256, looks up by hash, returns ACTIVE(+ids)/REVOKED/NOT_FOUND | precise status enum + identity fields | `apps/admin-api/src/modules/api-keys/api-key-validation.service.spec.ts:43-52` (NOT_FOUND), `:54-65` (REVOKED, `expect(result.status).not.toBe(KeyStatus.Active)`), `:67-79` (ACTIVE + `customerId`/`apiKeyId` `toEqual`); sha256 impl at `apps/admin-api/src/modules/api-keys/api-key-token.ts:28` (`createHash("sha256")`); real-DB e2e at `apps/admin-api/test/key-validation.e2e-spec.ts:160-184` | ✅ PASS |
| KEYVAL-10 (revokedAt non-null never ACTIVE) | REVOKED, never ACTIVE | same spec.ts:54-65 — explicit `.not.toBe(KeyStatus.Active)` | ✅ PASS |
| KEYVAL-10 (no row → NOT_FOUND) | NOT_FOUND | same spec.ts:43-52 | ✅ PASS |
| KEYVAL-11: hybrid HTTP+gRPC server | both transports live simultaneously | `apps/admin-api/test/key-validation.e2e-spec.ts:186-190` — `agent.get("/customers")` → 200, in the same suite as passing gRPC `Validate`/`RecordUsage` calls | ✅ PASS |

**Status**: ✅ All ACs covered

### P1: Apply the guard to optimization routes only

| Criterion | Spec-defined outcome | `file:line` + assertion | Result |
| --------- | --------------------- | ------------------------- | ------ |
| KEYVAL-12: guard on `/v1/optimizations/*`, `/health` public | health 200 no key; optimizations gated | `apps/broker/pkg/server/http_test.go:47-58` (health→200 no key), `:60-71` (optimizations no key→401), `:73-85` (optimizations active key→200); wiring at `apps/broker/pkg/server/http.go:104-114` (`.Use` scoped to the `optimizations` group only) | ✅ PASS |
| KEYVAL-13: E2E suite covers happy + every failure path | missing/malformed/revoked/not-found/authority-down all covered | `apps/broker/pkg/middlewares/with_api_key_test.go` (all 5 branches, httptest-based e2e per the project's documented pragmatic-split strategy) + `apps/broker/pkg/server/http_test.go` (route-level) + `apps/admin-api/test/key-validation.e2e-spec.ts` (admin-api half) | ✅ PASS |

**Status**: ✅ All ACs covered

### P2: Best-effort usage tracking (`lastUsedAt`)

| Criterion | Spec-defined outcome | `file:line` + assertion | Result |
| --------- | --------------------- | ------------------------- | ------ |
| KEYVAL-14: non-blocking background dispatch, no request block | `Record` never blocks the caller | `apps/broker/internal/modules/auth/usage_test.go:54-72` (`TestUsageRecorder_RecordNeverBlocksWhenQueueIsFull` — 3 `Record` calls against a full, unworked queue complete inside 1s); `Record(apiKeyID string)` (no return value, `usage.go:22`) is called synchronously but fire-and-forget by construction — middleware cannot be blocked/affected by it; invocation confirmed at `apps/broker/pkg/middlewares/with_api_key_test.go:131-133` | ✅ PASS |
| KEYVAL-15: usage-job failure logged, request outcome unaffected | log the failure; no effect on outcome | **Outcome unaffected**: `apps/broker/internal/modules/auth/usage_test.go:74-99` (`TestUsageRecorder_RPCErrorIsLoggedAndWorkerKeepsRunning` — worker keeps draining after an RPC error) + `Record`'s void signature structurally guarantees the middleware can't observe a usage failure. **"SHALL log"**: implemented at `apps/broker/internal/modules/auth/usage.go:86-88` (`log.Printf("...failed to record usage...")`) but no test captures/asserts the log output — the logging sub-clause is unverified by any test, only by code inspection | ⚠️ Spec-precision gap (logging sub-clause untested) |
| KEYVAL-16: RecordUsage sets `lastUsedAt` to now | timestamp advances | `apps/admin-api/test/key-validation.e2e-spec.ts:193-212` — `before.rows[0].last_used_at` is `null`, `after.rows[0].last_used_at` is not null (real DB, real gRPC call) | ✅ PASS |

**Status**: ⚠️ 1 spec-precision gap flagged (KEYVAL-15 logging sub-clause)

### P2: Retire dead local key-validation artifacts

| Criterion | Spec-defined outcome | `file:line` + assertion | Result |
| --------- | --------------------- | ------------------------- | ------ |
| KEYVAL-17: old middleware + `GetCustomerByApiKey` removed | zero references | `grep -rn "GetCustomerByApiKey" apps/broker` → no matches; `apps/broker/pkg/middlewares/with_api_key.go` fully rewritten, no local DB use | ✅ PASS |
| KEYVAL-18: `pkg/crypto` removed | zero references, dir gone | `apps/broker/pkg/crypto/` confirmed absent (`ls` → "No such file or directory"); `grep -rn "EncryptionKey\|APIKeyComparer\|APIKeyGenerator" apps/broker` → no matches | ✅ PASS |
| KEYVAL-19: drop orphaned `api_keys`, retain+document `customers` | paired migration; retention documented | `apps/broker/sql/migrations/000002_drop_broker_api_keys.up.sql` (drops table+indexes) / `.down.sql` (paired recreate); migration header comment documents `customers` retention (FK'd by `optimizations`/`constraints`/`vehicles`, confirmed at `apps/broker/sql/schema.sql:162,164,166`) | ✅ PASS |

**Status**: ✅ All ACs covered

**Overall AC status**: 18/19 criteria (sub-clauses) fully matched the spec-defined outcome; 1 spec-precision gap (KEYVAL-15's logging sub-clause has no test-level assertion, only code-level evidence).

---

## Discrimination Sensor

All mutations were injected on a clean tree, run against their targeted package(s), confirmed failing, then reverted via `git checkout --` (working tree confirmed clean via `git status --short` after each revert; final `git diff --stat` empty).

| Mutation | File:line | Description | Killed? |
| -------- | --------- | ----------- | ------- |
| 1 | `apps/admin-api/src/modules/api-keys/api-key-validation.service.ts:37` | Flipped `if (row.revokedAt)` → `if (!row.revokedAt)` (inverted revocation check) | ✅ Killed — 2 tests failed (`returns REVOKED (never ACTIVE)...`, `returns ACTIVE with customerId/apiKeyId...`) |
| 2 | `apps/broker/pkg/middlewares/with_api_key.go:37` | Flipped `if result.Status != auth.Active` → `if result.Status == auth.Active` (inverted the allow/deny gate) | ✅ Killed — `TestWithValidAPIKey_Active` and `TestWithValidAPIKey_RevokedAndNotFoundShareIdenticalBody` both failed (active→401, revoked/not-found→200) |
| 3 | `apps/broker/pkg/middlewares/with_api_key.go:37-40` | Split the single deny branch into separate Revoked/NotFound branches with distinct error bodies (broke the identical-body guarantee, KEYVAL-06) | ✅ Killed — `TestWithValidAPIKey_RevokedAndNotFoundShareIdenticalBody` failed on the body-equality assertion |

**Sensor depth**: lightweight (standard feature, 3 targeted mutations across both services' highest-risk branch logic)
**Result**: 3/3 killed — ✅ PASS

---

## Interactive UAT Results

Not performed — this is a backend/infrastructure-only feature (service-to-service gRPC auth), no UI or interaction-pattern surface requiring human judgment. Per validate.md: "For backend-only or infrastructure work, automated checks are sufficient."

---

## Code Quality

| Principle | Status |
| --------- | ------ |
| No features beyond what was asked | ✅ (one extra e2e assertion — hybrid-HTTP-still-works — strengthens KEYVAL-11 coverage, not scope creep) |
| No abstractions for single-use code | ✅ (interface+Impl matches existing broker store pattern, per design's Code Reuse Analysis) |
| No unnecessary "flexibility" added | ✅ (`NewUsageRecorder(capacity, workers)` defaults are design-specified, not speculative) |
| Only touched files required for task | ✅ (diff matches design's Component list; `8694e36` is a documented, necessary, unrelated build-unblock — noted separately, not part of this feature's AC surface) |
| Didn't "improve" unrelated code | ✅ |
| Matches existing patterns/style | ✅ (Gin middleware, viper env config, NestJS Controller/Service/Repository, Drizzle query style) |
| Would senior engineer approve? | ✅ |
| Tests map to acceptance criteria and are non-shallow (spot-check one story) | ✅ — spot-checked P1 "Gate requests": every assertion targets a precise status code, body equality, or call-count, not mere "no throw" |
| Spec-anchored outcome check: each test's asserted value matches the spec-defined outcome (or gap flagged) | ✅ (1 gap flagged: KEYVAL-15 logging sub-clause) |
| Per-layer Coverage Expectation met: domain logic has 1:1 AC mapping; routes/e2e cover happy + edge + error paths for every route in scope | ✅ (`ApiKeyValidationService` unit tests are 1:1 to KEYVAL-10/16; `/health` + `/v1/optimizations/*` both covered happy+error) |
| Every test in scope maps to a spec AC, listed edge case, or Done-when criterion (no unclaimed tests) | ✅ |
| Documented project quality/testing guidelines followed (cite guideline file, or "none — strong defaults applied") | ✅ — none dedicated; tasks.md's Test Coverage Matrix documents sampling existing patterns (`vitest.config.ts`/`vitest.e2e.config.ts`, `api-keys.service.spec.ts`, `test/api-keys.e2e-spec.ts`) and Go stdlib table-driven convention for the broker (zero prior Go tests) |

---

## Edge Cases

- [x] Extremely long / non-conforming header → local `401`, no gRPC call: covered by the anchored regex (`^rb_[A-Za-z0-9_-]{43}$}`) and its test table (`token_test.go` too-short/too-long/illegal-char cases); any non-46-char string necessarily fails the anchored match.
- [x] Leading/trailing whitespace → `401` (matched as-is, no trim): `apps/broker/internal/modules/auth/token_test.go:25-26`.
- [x] gRPC call slow but completes under timeout → proceeds, no premature `503`: `apps/broker/internal/modules/auth/timeout_test.go:34-47`.
- [ ] Many concurrent requests with the same key validated independently, no shared mutable state: **not explicitly tested** (no concurrency/goroutine test exercises the validator or middleware under concurrent load). Architecturally sound — `grpcKeyValidator`/`timeoutValidator` hold no per-call mutable state, and the only shared state (`grpcUsageRecorder`'s buffered channel) is designed for concurrent producers — but this is a code-read conclusion, not a test-proven one.
- [x] Revoked key rejected on the very next request (no cache, immediate): satisfied by construction — no caching layer exists anywhere in the diff (confirmed: no Redis/cache code touches key validation), so every request re-validates against admin-api; combined with the REVOKED-path tests, this is adequately covered without a dedicated revoke-then-retry transition test.

---

## Gate Check

- **Gate command(s)**:
  - admin-api unit: `pnpm --filter admin-api test`
  - admin-api e2e: `pnpm --filter admin-api test:e2e` (real Postgres+Redis via testcontainers)
  - admin-api build: `pnpm --filter admin-api build`
  - broker: `cd apps/broker && go build ./... && go vet ./... && go test ./...`
  - proto: `cd apps/packages/proto && buf lint && buf build`
- **Result**: all green, 0 failed
  - admin-api unit: 91 passed (14 files)
  - admin-api e2e: 65 passed (9 files)
  - admin-api build: clean (`nest build`, 0 TSC issues)
  - broker: `go build` success, `go vet` no issues, `go test`: 32 passed (19 packages)
  - proto: `buf lint` / `buf build` clean
- **Test count before feature** (baseline `main`, via a disposable `git worktree`): admin-api unit 87 (13 files), admin-api e2e 60 (8 files), broker Go tests 0 (build itself was broken on `main` pre-feature — `pkg/httputils/custom_validators.go` imported a deleted package, fixed by the unrelated `8694e36`).
- **Test count after feature**: admin-api unit 91 (+4), admin-api e2e 65 (+5), broker 32 (+32, net-new — broker had zero tests and a broken build before this feature).
- **Delta**: +4 admin-api unit (T3, exactly as promised), +5 admin-api e2e (T4 promised +3 but delivered +4 including the bonus hybrid-HTTP check; T9 +1), +32 broker (net-new, matches tasks.md's per-task "expect +N" counts summed across T5/T6/T7/T8/T9(admin)/T10/T11/timeout-tests).
- **Skipped tests**: none found.
- **Failures**: none.

---

## Requirement Traceability Update

| Requirement | Previous Status | New Status |
| ----------- | ---------------- | ----------- |
| KEYVAL-01 | Pending | ✅ Verified |
| KEYVAL-02 | Pending | ✅ Verified |
| KEYVAL-03 | Pending | ✅ Verified |
| KEYVAL-04 | Pending | ✅ Verified |
| KEYVAL-05 | Pending | ✅ Verified |
| KEYVAL-06 | Pending | ✅ Verified |
| KEYVAL-07 | Pending | ✅ Verified |
| KEYVAL-08 | Pending | ✅ Verified |
| KEYVAL-09 | Pending | ✅ Verified |
| KEYVAL-10 | Pending | ✅ Verified |
| KEYVAL-11 | Pending | ✅ Verified |
| KEYVAL-12 | Pending | ✅ Verified |
| KEYVAL-13 | Pending | ✅ Verified |
| KEYVAL-14 | Pending | ✅ Verified |
| KEYVAL-15 | Pending | ⚠️ Verified (spec-precision gap: logging sub-clause untested) |
| KEYVAL-16 | Pending | ✅ Verified |
| KEYVAL-17 | Pending | ✅ Verified |
| KEYVAL-18 | Pending | ✅ Verified |
| KEYVAL-19 | Pending | ✅ Verified |

---

## Summary

**Overall**: ✅ Ready

**Spec-anchored check**: 18/19 fully matched; 1 spec-precision gap (KEYVAL-15 logging sub-clause has no test-level evidence, only code-read evidence)
**Sensor**: 3/3 mutations killed
**Gate**: 5 gate commands run, all passed, 0 failed

**What works**: The full vertical slice is implemented and independently verified — malformed/missing tokens rejected locally with zero admin-api calls; active/revoked/not-found tokens correctly routed through a real gRPC round-trip to admin-api with an indistinguishable 401 body for revoked/not-found; transport failures and timeouts fail closed with 503; validated identity is exposed on the Gin request context and unavailable on any failure path; admin-api serves `Validate`/`RecordUsage` over a genuine hybrid HTTP+gRPC server backed by the real `api_keys` table; usage recording is asynchronous, bounded, drop-on-full, and structurally incapable of affecting the request outcome; dead local artifacts (`GetCustomerByApiKey`, `pkg/crypto`, the orphaned local `api_keys` table) are fully retired with a paired migration, while `customers` is correctly retained and the retention documented. All build/test gates are green, and all three fault-injection mutations targeting the highest-risk branch logic (revocation check, allow/deny gate, identical-body guarantee) were killed by the existing test suite.

**Issues found**:
1. KEYVAL-15's "SHALL log the failure" sub-clause is implemented (`apps/broker/internal/modules/auth/usage.go:86-88`) but has no test capturing/asserting the log output — only the "does not alter the request outcome" half is test-proven. Low severity (the behavior that matters for correctness — outcome isolation — is proven both by test and by the `Record` method's void signature); recommend a follow-up test that redirects Go's `log` output (e.g. via `log.SetOutput` + a buffer) to assert the message, if/when the team wants full closure on this AC.
2. The "concurrent requests, no shared mutable state" edge case has no dedicated concurrency test (e.g. `t.Parallel` / goroutine fan-out hitting the same validator). Low severity — the implicated types hold no per-call mutable state — but the edge case itself remains formally unverified by test.

Neither issue blocks the feature; both are documented gaps, not defects. No fix task is required to ship P1/P2 as verified; they are optional follow-up hardening.

**Next steps**: Optional: add a log-capture test for KEYVAL-15 and a concurrency smoke test for the validator/middleware, if the team wants zero spec-precision gaps. Otherwise, feature is ready to merge as-is.
