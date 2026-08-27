# LESSONS — auto-maintained by scripts/lessons.py

> Machine-owned. Do NOT hand-edit. Changes are overwritten on the next `lessons.py` write.
> Canonical state lives in `.specs/lessons.json`. Edit lessons only via the script.
> promote_threshold=2 distinct features · window_days=45 · quarantine_threshold=2

## Confirmed (load these at Specify/Design)

Corroborated across multiple features. Safe to apply as guidance.

_none_

## Candidates (under observation — do NOT load as guidance yet)

Seen once or not yet corroborated. Tracked, not trusted.

### L-001 — When a spec requires a distinct user-facing signal (e.g. 'reject AND indicate the invite link'), assert the differentiating response body/message, not only the shared HTTP status — two error paths that both return 401 are indistinguishable at the status level.
- signal: `spec_precision_gap` · recurrence: 1 feature(s) · scope: `admin-api/e2e;auth;error-responses` · harmful: 0
- features: admin-auth
- evidence: test/auth.e2e-spec.ts:96-102 (AUTH-04) (admin-api/e2e;auth;error-responses)
- last seen: 2026-07-13T18:59:31Z

### L-002 — When a spec requires logging a failure, assert the log output was actually produced (capture/redirect the logger), not just that the failure didn't propagate.
- signal: `spec_precision_gap` · recurrence: 1 feature(s) · scope: `broker/auth` · harmful: 0
- features: broker-api-key-validation
- evidence: KEYVAL-15 — apps/broker/internal/modules/auth/usage_test.go:74-99 (broker/auth)
- last seen: 2026-07-16T18:08:43Z

### L-003 — When a spec lists a concurrency/no-shared-mutable-state edge case, add an explicit concurrent-goroutine (or t.Parallel) test rather than relying on a code-read argument that the type holds no per-call state.
- signal: `ac_gap` · recurrence: 1 feature(s) · scope: `broker/auth` · harmful: 0
- features: broker-api-key-validation
- evidence: spec.md Edge Cases — concurrent requests with the same key (KEYVAL-03) (broker/auth)
- last seen: 2026-07-16T18:08:47Z

### L-004 — When a design risk calls for a specific query-count/batching property (e.g. R-02 N+1 avoidance), add a discriminating test (query spy or count assertion) — functional-output-only tests cannot catch a regression to per-row querying since the result is unchanged.
- signal: `surviving_mutant` · recurrence: 1 feature(s) · scope: `admin-api/repository-layer` · harmful: 0
- features: cloud-providers-crud
- evidence: drizzle-providers.repository.ts:list() batchAssembleAggregates (admin-api/repository-layer)
- last seen: 2026-08-17T14:44:31Z

### L-005 — When a requirement names what a log line must carry, assert the log's content in a test, not only the behaviour it accompanies
- signal: `surviving_mutant` · recurrence: 1 feature(s) · scope: `broker,observability` · harmful: 0
- features: vendor-catalog-publisher
- evidence: sensor mutation 11 — decode.go:113,169 (VCAT-12) (broker,observability)
- last seen: 2026-08-26T15:26:06Z

### L-006 — When correctness depends on the order of two side effects, assert the ordering itself rather than only the end state both orders produce
- signal: `surviving_mutant` · recurrence: 1 feature(s) · scope: `concurrency` · harmful: 0
- features: vendor-catalog-publisher
- evidence: sensor mutation 1 — engine.go:108-123 (VCAT-25) (concurrency)
- last seen: 2026-08-26T15:26:06Z

### L-007 — Promote an invariant asserted only in a code comment into the spec's acceptance criterion, so a test has something to anchor to
- signal: `spec_precision_gap` · recurrence: 1 feature(s) · scope: `spec` · harmful: 0
- features: vendor-catalog-publisher
- evidence: VCAT-25 — ordering only in a code comment (spec)
- last seen: 2026-08-26T15:26:06Z

### L-008 — Word an acceptance criterion as the property a test can observe, not as an implementation sequence the code does not follow
- signal: `spec_precision_gap` · recurrence: 1 feature(s) · scope: `spec` · harmful: 0
- features: vendor-catalog-publisher
- evidence: VCAT-02 — 'after the response has been sent' (spec)
- last seen: 2026-08-26T15:26:06Z

## Quarantined (failed when applied — ignore)

A confirmed lesson that recurred alongside failure. Kept for the maintainer to review.

_none_
