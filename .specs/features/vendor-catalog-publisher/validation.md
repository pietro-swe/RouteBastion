# Vendor Catalogue Publisher — Validation

**Date**: 2026-08-26
**Spec**: `.specs/features/vendor-catalog-publisher/spec.md`
**Diff range**: `b7bc23f..HEAD` (branch `feat/vendor-catalog-publisher`, 17 commits — 11 implementation tasks + 6 doc/build follow-ups)
**Verifier**: independent sub-agent (author ≠ verifier), evidence-or-zero
**Verdict**: ❌ **FAIL** — 2 surviving mutants. Both are narrow (observability text and a swap-ordering invariant); the feature's core behaviour is exceptionally well pinned.

---

## Task Completion

All 11 tasks (T1–T11) are marked done in `tasks.md` and each maps to a commit in the range. No task is partial or blocked.

---

## Gate Check

| Suite | Command | Expected | Actual | Result |
| --- | --- | --- | --- | --- |
| Broker | `cd apps/broker && go build ./... && go test ./... -race` | 231 / 21 pkgs | **231 passed, 21 packages**, build clean | ✅ |
| Contracts | `cd apps/packages/contracts && pnpm test` | 131 | **131 passed** (6 files) | ✅ |
| Admin API (unit) | `cd apps/admin-api && pnpm test` | 157 | **157 passed** (19 files) | ✅ |
| Admin API (e2e) | `cd apps/admin-api && pnpm test:e2e` | 162 | **162 passed** (14 files), 41.9s | ✅ |

All four exited 0. Reported numbers were independently reproduced, not trusted.

`pnpm build` in `apps/admin-api` was not run — known `EACCES` on a root-owned `dist/` from the dev container, out of scope.

### Test Integrity

- **Only one test file was deleted in the range**: `apps/broker/internal/infra/vendorcatalog/static_test.go`. Its three tests (`TestStaticSourceAlwaysServesBothGoogleVendors`, `TestStaticSourceGatesTheFakeVendorBehindTheFlag`, `TestStaticSourceGivesTheRoutesVendorTighterLimits`) each construct `NewStaticSource(...)`, the type deleted alongside them by VCAT-21. **Sanctioned removal confirmed** — verified against `git show b7bc23f:...static_test.go` and `git diff --diff-filter=D`.
- **No assertion was weakened.** The three pre-existing test files touched by the range (`engine_test.go`, `dispatcher_test.go`, `providers.service.spec.ts`) have **zero deleted lines** in the diff — purely additive (+215, +131, +130).
- `fakeVendorConfig` was reported as a linter false positive. **Confirmed genuinely reachable on the production path**: called at `apps/broker/internal/infra/vendorcatalog/redis_source.go:134` (fake-alone degradation) and `:143` (injected on every read). Not dead code.
- `StaticSource` no longer exists: `grep -rn "StaticSource" apps/` returns a single hit, a prose reference in a comment at `apps/broker/internal/infra/vendorcatalog/fake.go:14`.

---

## Spec-Anchored Acceptance Criteria

| # | Criterion (abbrev.) | Spec-defined outcome | `file:line` + assertion | Result |
| --- | --- | --- | --- | --- |
| **VCAT-01** | Admin API startup writes the full catalogue, incl. zero providers | Key exists at boot; `vendors: []` when no providers | `vendor-catalog.publisher.spec.ts:294` — `expect(redis.set).toHaveBeenCalledTimes(1)`; `:303` empty-array case; `vendor-catalog.e2e-spec.ts:219-221` — `expect(await redis.exists(CATALOGUE_KEY)).toBe(1)`, `expect(payload.version).toBe(1)`, `expect(payload.vendors).toEqual([])`; `:242` boot with existing providers | ✅ PASS |
| **VCAT-02** | Create/update/delete rewrites the key, after the response, non-blocking | Republish on every success arm, never on an error arm; caller not blocked | `providers.service.spec.ts:454/464/473` — `expect(publisher.publishInBackground).toHaveBeenCalledTimes(1)` for create/update/delete; `:486,495,506,515,527,539,548` — `.not.toHaveBeenCalled()` across all 7 error arms; non-blocking at `vendor-catalog.publisher.spec.ts:238`; end-to-end key contents at `vendor-catalog.e2e-spec.ts:129`, `:161`, `:177` | ✅ PASS (⚠️ see precision note 1) |
| **VCAT-03** | Observed `VendorRuntime` survives a refresh unchanged (AD-013) | EWMA/hops/offline preserved by value | `engine_test.go:342` — `after.LatencyMs.Value() != 250`; `:345` — `NetworkHops.Value() != 7`; `:348` — `!after.IsOffline`; `:353` — `config.Price != 42` proves the config really was replaced | ✅ PASS |
| **VCAT-04** | No expiry; single envelope `{version, publishedAt, vendors}`; deterministic order | Arity-2 `set`; exactly 3 keys; ordered vendors | `vendor-catalog.publisher.spec.ts:99` — `expect(redis.set.mock.calls[0]).toEqual([CATALOGUE_KEY, expect.any(String)])`; `vendor-catalog.e2e-spec.ts:189` — `expect(await redis.ttl(CATALOGUE_KEY)).toBe(-1)`; `vendor-catalog.spec.ts:96` — `Object.keys(...)` `toEqual(["version","publishedAt","vendors"])`; ordering `:115`, `:125`, `:144` and `publisher.spec.ts:143` | ✅ PASS |
| **VCAT-05** | Two publishes of the same content ⇒ byte-identical `vendors`; only `publishedAt` differs | Serialized arrays equal, timestamps differ | `vendor-catalog.spec.ts:98` — `expect(JSON.stringify(second.vendors)).toBe(JSON.stringify(first.vendors))`; `:99-100` — `publishedAt` is the new instant and `.not.toBe(first.publishedAt)`; non-mutation at `:108-118` | ✅ PASS |
| **VCAT-06** | Config pool replaced wholesale and atomically | Add + remove land together; no half-applied pool | `engine_test.go:314` — `candidateIDs` `DeepEqual []string{"new-a","new-b"}` (both old ids gone); `:435` — under `-race`, every winner belongs to a published generation | ✅ PASS |
| **VCAT-07** | Soft-deleted provider stops being a candidate after the next refresh | Absent from candidates, config lookup, and pool size | `engine_test.go:290` — only `"kept"` remains; `:293` — `VendorConfig("dropped")` not found; `:301` — `trace.PoolSize != 1`; repo side `vendor-catalog-repository.e2e-spec.ts:146`; API side `vendor-catalog.e2e-spec.ts:177` | ✅ PASS |
| **VCAT-08** | Missing favourable field ⇒ reject, never default | `id`/`adapter`/`price`/`priceType` each reject that vendor; `price: 0` still valid | `decode_test.go:116` — table over all four fields, `DeepEqual []string{goodVendorID}`; `:139` — `got.Vendors[0].Price != 0` keeps a legitimately free vendor; zero-enum sensor `:224-240` | ✅ PASS |
| **VCAT-09** | Unknown field: envelope ⇒ whole read fails; entry ⇒ drop that entry only | Two-stage strictness | `decode_test.go:87` — `if err == nil { t.Fatalf(...) }` on an envelope carrying `checksum`/`unknownToThis`; `:100` — an entry with `carbonNeutral` is dropped, the good one survives | ✅ PASS |
| **VCAT-10** | Unknown enum key ⇒ decode failure, never the Go zero value | `ok`-gated lookup decides | `decode_test.go:157` — `connectionMethod: "SMOKE_SIGNALS"` and `priceType: "PER_MOON_PHASE"` both rejected; `:224/:227/:234` — no `PriceType(0)`, `ConnectionMethod(0)` or `SecurityCertificate(0)` ever reaches a `VendorConfig` | ✅ PASS |
| **VCAT-11** | Failed refresh keeps the previous catalogue and logs; never empties the pool | Previous generation intact + log names the cause | `engine_test.go:457` — pool still `[]string{"incumbent"}` after a source error; `refresher_test.go:223` — `mustBeInThePool(alpha, 1)`/`(beta, 2)` after an unreadable read; `:227/:230/:233` — log contains `"refresh failed"`, `"still serving the previous catalogue"`, `"connection refused"`; recovery `:256` | ✅ PASS |
| **VCAT-12** | Undecodable entry dropped **with its id logged**, rest served; unknown certificate dropped, vendor kept | Both the drop *and* the log line carrying the id | Functional half ✅: `decode_test.go:100` (entry dropped, rest served), `:183` — `DeepEqual []engine.SecurityCertificate{ISO_IEC_27001, SOC2}` (unknown cert dropped, vendor kept). Observability half ❌: **no evidence** — `decode_test.go` never captures logs (`grep captureLogs` → 0 matches), so nothing asserts the dropped vendor's id or the certificate key appears in any log line | ❌ **GAP** |
| **VCAT-13** | Absent **or undecodable** payload at boot ⇒ 5 attempts, 2s apart, then empty pool + warning; transport error never retried | Exact budget, exact spacing, exact non-retry | `redis_source_test.go:102/105` — `bootAttempts != 5`, `bootRetryDelay != 2*time.Second`; `:124` — `reader.calls != 5` on an absent key with an empty pool and no error; `:146` — same 5 attempts on an undecodable payload; `:164` — retry stops at 3 once the catalogue appears; `:180/:183/:186` — transport error keeps its cause, is never labelled `errCatalogueUnavailable`, and takes exactly 1 attempt | ✅ PASS |
| **VCAT-14** | In-flight selection completes against the snapshot it took | Snapshot untouched by a concurrent refresh | `engine_test.go:391` — `inFlight[0].config.ID != "in-flight"` after republishing a different generation; `:394` — the refresh did land for the *next* selection; `:430-437` under `-race` | ✅ PASS |
| **VCAT-15** | Concurrent mutations both reflected; snapshot read **inside** the write's critical section | Read order = write order; last reader is last writer | `vendor-catalog.publisher.spec.ts:208` — `expect(events).toEqual(["read:start:1","read:end:1","write:snapshot-1","read:start:2","read:end:2","write:snapshot-2"])`; `:232` — `payloads.at(-1)?.vendors[0].name` is `"snapshot-2"` despite read 1 being the slow one | ✅ PASS |
| **VCAT-16** | Publish failure never fails the mutation, logged at error level, no unhandled rejection; in-flight publish awaited on shutdown, bounded | Errors as values; drain with a timeout | `vendor-catalog.publisher.spec.ts:162-164` / `:172` — repository and redis failures returned as `Error` values with exact messages, `value` null; `:252`/`:265` — swallowed and logged at error level; `:279` — caller carries on; `:311` — startup publish failure logged and continues; drain `:321` and bounded give-up `:342` | ✅ PASS |
| **VCAT-17** | Log a *changed* catalogue with `publishedAt` and its age; **no** threshold, **no** staleness warning; must not affect selection | One line per real change only | `redis_source_test.go:274` — log contains `"the vendor catalogue changed"`; `:277` — contains the payload's `publishedAt` (`2026-08-26T14:03:11Z`); `:280` — contains the age (`"ago"`); `:283` — **asserts the absence** of any `"stale"` text; `:299` — an unchanged catalogue logs the empty string | ✅ PASS |
| **VCAT-18** | Empty catalogue logged **distinctly** from "everyone filtered out"; reports the catalogue, not the pool | Fires even when the fake leaves the pool non-empty | `redis_source_test.go:312` — pool is `[FakeVendorID]`, i.e. non-empty; `:317` — log contains `"the published vendor catalogue is EMPTY"`; `:320` — contains `"0 vendors"`, the catalogue's own count | ✅ PASS |
| **VCAT-19** | `ENABLE_FAKE_VENDOR` appends the fake with fixed id `fake` to **every** read; any read failure at boot degrades to the fake alone instead of exiting | Boot *and* refresh; flag off ⇒ absent; transport error ⇒ fake alone | `redis_source_test.go:221/:224` — fake present on boot **and** after the refresh; `:234` — absent with the flag off; `:250` — transport error yields exactly the fake, no error; `:253` — the injected fake names an adapter so it is dispatchable; `fake.go:11` fixes the id | ✅ PASS |
| **VCAT-20** | Every lookup written as its textual `key`, never an integer id | Keys on the wire; integers rejected | `vendor-catalog.spec.ts:133-151` — every `adapter`/`connectionMethod`/`priceType`/certificate asserted as its exact key string; `:157-168` — `vendorEntrySchema.parse` throws for `adapter: 2`, `connectionMethod: 2`, `priceType: 2`, `securityCertificates: [1, 5]`; repo side `vendor-catalog-repository.e2e-spec.ts:203` and `:227` (no integer id on the row) | ✅ PASS |
| **VCAT-21** | Broker seeds its pool from the key at boot; `StaticSource` no longer exists | Reads `vendorcatalog:v1`; the type is gone | `redis_source_test.go:127` — `reader.keys[0] != DefaultKey`; `refresher_test.go:198-199` — a real `engine.Engine` holds the read catalogue; `StaticSource` absent from the tree (grep → one comment only), `static.go` deleted, `go build ./...` clean | ✅ PASS |
| **VCAT-22** | Worker re-reads at a configurable interval (default 30s, code-side floor), stops cleanly bounded by the shutdown ctx | Default/floor/honoured; Stop waits and is ctx-bounded | `refresher_test.go:348` table — default, `"an interval below the floor is clamped to it"` (`ticker period ... want 5s`), and an honoured value; `:198-199` — the tick's catalogue reaches the pool (`alpha` price 7, `beta` price 2); `:261` — Stop waits for the goroutine to exit; `:299` — Stop bounded by the shutdown context | ✅ PASS |
| **VCAT-23** | Unservable adapter still published; skipped at dispatch with vendor id + adapter logged **and** a span event at the moment of the skip | Event recorded even when a later vendor succeeds | `dispatcher_test.go:511` — `eventNamed(..., "dispatch.vendor_unservable")`; `:512` — `vendor.id == "orphan"`; `:515` — `vendor.adapter == "google-fleet-routing"`; `:520`/`:523` — both strings in the log; the whole test runs on a request the runner-up **successfully served** (`:505`) | ✅ PASS |
| **VCAT-24** | Golden fixture under `apps/packages/contracts/`, read by both languages, generated by neither | Both sides read the committed file; a rename reddens the other side | Fixture: `apps/packages/contracts/vendorcatalog/v1.example.json`. TS reads it via `readFileSync` (`vendor-catalog.spec.ts:20`) and asserts `expect(encodeVendorCatalogue(catalogueRows(), publishedAt)).toEqual(goldenFixture)` at `:83`, plus schema acceptance at `:89`. Go reads it via `os.ReadFile` (`decode_test.go:248`) and asserts `reflect.DeepEqual` over all three fully-specified `VendorConfig` values at `:319`. Neither side writes it | ✅ PASS |
| **VCAT-25** | A refresh that introduces a vendor seeds an empty `VendorRuntime`, so its first latency is recorded not discarded | Runtime exists; first sample lands | `engine_test.go:369` — runtime exists for the newcomer; `:373` — `HasSample()`; `:376` — `LatencyMs.Value() != 120`. Existence and value are pinned; the seed-**before**-swap ordering is not | ⚠️ **Partial** — see sensor mutation 1 |

**Status**: 24/25 fully covered against the spec-defined outcome. VCAT-12's observability half has no evidence; VCAT-25's ordering invariant is unpinned.

### Payload / conjunction rule

Every field of the emitted wire payload has its **value** asserted, on four independent surfaces — not merely that an encode/set call occurred:

| Surface | Assertion |
| --- | --- |
| `vendor-catalog.spec.ts:83` | `toEqual(goldenFixture)` — full deep equality over the envelope and all 3 vendors |
| `vendor-catalog.publisher.spec.ts:115-131` | `expect(payload.vendors).toEqual([{ …all 13 fields… }])` |
| `vendor-catalog.e2e-spec.ts:129-143` | `expect(findVendor(payload, id)).toEqual({ …all 13 fields… })` against live Redis |
| `decode_test.go:263-320` | `reflect.DeepEqual` over three fully-specified `engine.VendorConfig` values |

Envelope fields are covered too: `version` (`toBe(1)`, plus `version: 2` rejected at `vendor-catalog.spec.ts:103`) and `publishedAt` (`toBe("2026-08-26T14:03:11.482Z")` at `:108`; `PublishedAt.Equal(...)` at `decode_test.go:259`). No field is asserted only by shape.

### Spec-precision notes

1. **VCAT-02 wording** — the AC says the rewrite happens "**after** the response has been sent". The implementation calls `publishInBackground()` on the success branch *before* `return`, i.e. it *starts* before the response is serialized and is simply never awaited. The tested and intended property ("without blocking it") holds and is asserted; the literal "after the response has been sent" is not what the code does. `context.md` phrases it as "fire-and-forget after the response", so this is AC wording lagging the confirmed decision, not a defect. Low severity.
2. **VCAT-25 ordering** — the spec requires the runtime to be created, but never says *relative to the pool swap*. `engine.go:112` asserts "Seeded BEFORE the swap" in a comment; the spec does not, and no test does either. This is what let sensor mutation 1 survive.

---

## Discrimination Sensor

Depth: **P0-full** (11 manual behaviour-level mutations — this is the data-integrity path for every routing decision). Every mutation was applied to the real file, exercised, then reverted with `git checkout --`; the tree hash was re-checked against the baseline after each round.

| # | File:line | Mutation | Targets | Killed? |
| --- | --- | --- | --- | --- |
| 1 | `pkg/engine/engine.go:108-123` | Move runtime seeding to **after** `e.configs.Store(&generation)` | VCAT-25 | ❌ **Survived** |
| 2 | `pkg/engine/engine.go:118-120` | Drop the runtime seeding entirely | VCAT-25 | ✅ Killed — `engine_test.go:331`, `:371` |
| 3 | `pkg/engine/engine.go:108` | Merge into the loaded generation instead of building a fresh map | VCAT-06/07/14 | ✅ Killed — `engine_test.go:291`, `:294`, `:302`, `:315`, `:395` |
| 4 | `vendor-catalog.publisher.ts:66-72` | Hoist `repository.listCatalogue()` outside the critical section | VCAT-15 | ✅ Killed — `publisher.spec.ts:208` (event ordering) |
| 5 | `vendor-catalog.publisher.ts:113` | Add a TTL: `set(key, value, "EX", 3600)` | VCAT-04 | ✅ Killed — `publisher.spec.ts:99` (and e2e `ttl === -1` as a second net) |
| 6 | `decode.go:152-160` | Drop both `ok` guards so an unknown enum key falls through to the Go zero value | VCAT-10/08 | ✅ Killed — 4 independent failures at `decode_test.go:117`, `:158` ×2, `:225`, `:228` |
| 7 | `decode.go:97` | Remove `DisallowUnknownFields()` from the envelope decoder | VCAT-09 | ✅ Killed — `decode_test.go:88` |
| 8 | `vendor-catalog.ts:109-111` | Drop the `sort` on vendor id, leaving row order | VCAT-04/05 | ✅ Killed — `vendor-catalog.spec.ts:125` |
| 9 | `dispatcher.go:141` | Span event carries `config.ID` as `vendor.adapter` | VCAT-23 | ✅ Killed — `dispatcher_test.go:516` |
| 10 | `refresher.go:72-74` | Remove the `MinRefreshInterval` clamp | VCAT-22 | ✅ Killed — `refresher_test.go:357` |
| 11 | `decode.go:113,169` | Drop-log messages lose the vendor id and the certificate key | VCAT-12 | ❌ **Survived** — 231/231 still pass |

**Result**: 11 injected, **9 killed, 2 survived**.

Mutations that failed to compile were not counted as kills: mutation 9's first form (deleting the `AddEvent` call) broke the build on unused imports and was replaced with the compiling wrong-value form above.

**Tree integrity**: after the final revert, `git status --porcelain` is clean and `git write-tree` returns `bbfe6dcffecdebfbbecceed7306bd9c178a7a3d2`, byte-identical to the baseline taken at `HEAD` (`b273b77`) before any mutation. The pre-existing unrelated `stash@{0}` was never touched.

---

## Code Quality

| Principle | Status |
| --- | --- |
| Minimum code — no features beyond the spec | ✅ |
| No abstractions for single-use code | ✅ — `CatalogueReader` and `CatalogueRefresher` are one-method seams that each buy a test without a Redis server |
| No unnecessary flexibility | ✅ |
| Only touched files required for the tasks | ✅ |
| Didn't "improve" unrelated code | ✅ — the `iota + 1` change is required by VCAT-08/10, not incidental |
| Matches existing patterns/style | ✅ — `Refresher` mirrors `auth.UsageRecorder`; errors-as-values per `docs/CODING-STANDARDS.md` |
| Tests map to acceptance criteria and are non-shallow | ✅ — every test file names its VCAT ids in comments; spot-checked VCAT-03 and VCAT-15, both assert values and orderings rather than call counts |
| Spec-anchored outcome check | ⚠️ — 24/25; VCAT-12's log half unasserted |
| Per-layer Coverage Expectation | ✅ — domain logic 1:1 with ACs; the e2e specs cover happy, edge (zero providers, delete) and error (no-expiry, boot with a flushed key) paths |
| Every test maps to a spec AC / edge case / Done-when | ✅ — no unclaimed tests found in the diff surface |
| Documented guidelines followed | ✅ — `docs/CODING-STANDARDS.md` (errors as values) observed throughout the publisher |

Noted, out of scope per the orchestrator: `concurrency.SafeMap.Snapshot()` is now an orphan with no caller outside its own test.

---

## Edge Cases

- [x] **VCAT-08** missing favourable field — rejected, not defaulted (`decode_test.go:108`)
- [x] **VCAT-09** unknown field, two-stage — envelope fatal, entry dropped (`decode_test.go:77`, `:94`)
- [x] **VCAT-10** unknown enum key — decode failure, never zero (`decode_test.go:146`, `:194`)
- [~] **VCAT-12** entry dropped / certificate dropped — behaviour covered (`decode_test.go:94`, `:170`); **the "with its id logged" half is not asserted anywhere**
- [x] **VCAT-16** publish failure and shutdown drain (`publisher.spec.ts:252`, `:321`, `:342`)
- [x] **VCAT-18** empty catalogue logged distinctly (`redis_source_test.go:307`)
- [x] **VCAT-23** unservable adapter — log + span event at the skip (`dispatcher_test.go:492`)

---

## Fix Plans

### Fix 1: VCAT-12's drop logs are unasserted (surviving mutant 11)

- **Root cause**: `decode_test.go` never captures stdlib log output, so `decode.go:113` (dropped vendor id) and `decode.go:169` (dropped certificate key) can be silently gutted. VCAT-12 makes the id in the line a requirement — a drop nobody can attribute to a provider is a drop nobody can act on — and `redis_source_test.go`/`refresher_test.go`/`dispatcher_test.go` all already assert log content, so this is an inconsistency rather than a deliberate policy.
- **Fix task**: reuse the existing `captureLogs(t)` helper in two new `decode_test.go` cases — assert the dropped entry's id and its decode cause appear in the log, and that the unknown certificate key plus the owning vendor id appear in theirs.
- **Verify**: re-run mutation 11 (blank the two `log.Printf` messages); it must fail.
- **Priority**: **Minor** — observability only; no routing behaviour is wrong.

### Fix 2: VCAT-25's seed-before-swap ordering is unpinned (surviving mutant 1)

- **Root cause**: `TestRefreshSeedsARuntimeForANewlyPublishedVendor` calls `ObserveLatency` only after `Refresh` has fully returned, so it cannot distinguish seeding before the `Store` from seeding after it. With seeding after the swap there is a window in which a new vendor is already selectable but has no runtime, and `ObserveLatency` (`engine.go:132-135`) returns early — the first sample of a brand-new provider is discarded, which is precisely the silent-forever failure VCAT-25 exists to prevent.
- **Fix task**: pin the ordering rather than only the end state — e.g. a source whose `FetchVendorConfigs` returns configs while a concurrent goroutine selects and observes, asserting under `-race` that any vendor visible in a loaded generation already has a runtime; or assert directly that `runtimes.Get(newID)` succeeds for every id in `*e.configs.Load()` at any observation point.
- **Also**: add the ordering to VCAT-25's wording in `spec.md` ("seeded **before** the generation is published"), so the invariant is spec-defined rather than only a code comment.
- **Priority**: **Minor** — a narrow race, only on the refresh that first introduces a provider, and only if the implementation is later reordered. Nothing is wrong in the code as it stands today.

### Fix 3 (documentation only): VCAT-02 wording

- Reword VCAT-02 from "after the response has been sent" to match `context.md`'s confirmed decision and the implementation: dispatched on the success branch and never awaited, so the response never waits on Redis. No code change.
- **Priority**: **Cosmetic**.

---

## Requirement Traceability Update

| Requirement | Previous | New |
| --- | --- | --- |
| VCAT-01, 03–11, 13–24 | ✅ Done | ✅ **Verified** |
| VCAT-02 | ✅ Done | ✅ **Verified** (AC wording to be corrected — Fix 3) |
| VCAT-12 | ✅ Done | ⚠️ **Partially verified** — behaviour verified, drop-log unasserted (Fix 1) |
| VCAT-25 | ✅ Done | ⚠️ **Partially verified** — outcome verified, ordering unpinned (Fix 2) |

`spec.md` was **not** modified by this verification pass — the Verifier is read-only over the implementation and the spec.

---

## Summary

**Overall**: ⚠️ **Issues** — ship-blocking? No. Sensor-clean? Not yet.

**Spec-anchored check**: 24/25 ACs matched the spec-defined outcome; 1 partial (VCAT-12), 2 spec-precision gaps flagged (VCAT-02 wording, VCAT-25 ordering).
**Sensor**: 9/11 mutations killed.
**Gate**: 231 + 131 + 157 + 162 = **681 tests passed, 0 failed, 0 skipped**.

**What works** — and works because a test would notice if it stopped:
- The catalogue really is administered end to end: a provider created through the HTTP API appears in live Redis with all 13 fields at their persisted values, and a soft-deleted one disappears.
- The wire contract is genuinely two-sided. One hand-written fixture, read by `readFileSync` on one side and `os.ReadFile` on the other, generated by neither; both sides assert every field. A rename really does turn the other language red.
- AD-013 holds on the refresh path for the first time: the latency EWMA, the hop count and the offline flag survive a generation swap that demonstrably replaced the config.
- The pool swap is one `atomic.Pointer` store, exercised under `-race` with 20 generations against 10 concurrent selections.
- VCAT-15's critical section is proven by event *ordering*, not by a call count — the sharpest assertion in the feature.
- The decoder's two-stage strictness, the `iota + 1` sensor, the boot-retry budget, the interval floor, and the VCAT-17 no-staleness-warning rule are each pinned by assertions on exact values, including two assertions on the *absence* of text.

**Issues found**: two surviving mutants, both narrow and both listed above with fix tasks — the VCAT-12 drop logs (observability) and the VCAT-25 seed-before-swap ordering (a latent race, correct as written today).

**Next steps**: apply Fix 1 and Fix 2 (both are test-only additions; neither requires touching production code), correct VCAT-02's wording per Fix 3, then re-run the sensor on mutations 1 and 11 to confirm they die. Iteration 1 of a maximum of 3.
