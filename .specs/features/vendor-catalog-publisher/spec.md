# Vendor Catalogue Publisher Specification

**Status:** Awaiting confirmation
**Date:** 2026-08-25
**Scope tier:** Large (multi-component, two services, two languages, net-new wire contract)

## Problem Statement

The broker chooses a vendor from `vendorcatalog.StaticSource` — a hand-written catalogue whose own
header declares it a stand-in for "the catalogue the Admin API will publish through Redis", and whose
numbers its comment admits are *"plausible stand-ins, not measurements"*. Meanwhile the Admin API
already owns the real data: since AD-037 the Provider aggregate covers **every** field of
`engine.VendorConfig`, and AD-040 made the connection 1:1 to match it exactly.

So an administrator can register a provider, price it, set its SLA and its waypoint ceilings — and
none of it reaches the component that actually routes. Every optimization the broker dispatches today
is decided on invented numbers. This feature closes that gap: the Admin API becomes the publisher of
the catalogue, and the broker's engine selects on administered data.

## Goals

- [ ] The broker's vendor pool is sourced from the Admin API's providers, not from a hand-written Go
      literal. `StaticSource` is deleted.
- [ ] A provider created, edited or deleted in the Admin UI is reflected in the broker's selection
      **without restarting the broker**, within a bounded and configurable interval.
- [ ] The telemetry the broker observed itself (`VendorRuntime` — latency EWMA, offline flag)
      **survives** every catalogue refresh (AD-013).
- [ ] A textual wire contract exists, is versioned, and is pinned by a fixture that both languages
      read — so a field rename on either side turns a test red on the other.
- [ ] No enum value is ever produced by falling through to a Go zero value.

## Out of Scope

| Feature | Reason |
| --- | --- |
| Any Admin UI change | Nothing here is visible to the administrator; the provider form already captures every field. |
| Redis Pub/Sub or keyspace notifications | Settled with the user: polling. Instant propagation is not worth a second connection and blocking-read surface. |
| Publish retry queue / outbox | A failed publish is documented and observable (VCAT-16); a durable outbox is infrastructure this project has no other use for. |
| Catalogue freshness on `/health` | The staleness warning (VCAT-17) covers diagnosis; a health indicator would make a stale catalogue fail a container probe, which is the wrong lever. |
| `warmUp` via a new gRPC RPC | Floated in the handoff; the bootstrap publish plus a bounded boot retry (VCAT-13) covers the cold-start case without new proto surface. |
| OTel spans on the refresh path | One `GET` every 30s is not a span worth having. Logs carry it. |
| Broker-owned optimization tables / `sqlc` | AD-031 — unrelated. |
| Rewriting `.specs/features/cloud-providers-crud/` | Historical record; supersession goes to STATE.md, per the AD-037/AD-040 precedent. |

---

## Assumptions & Open Questions

| Assumption / decision | Chosen default | Rationale | Confirmed? |
| --- | --- | --- | --- |
| Boot: Redis unreachable vs. key absent | Unreachable → fatal; key absent/empty → loud warning + empty catalogue | Two different failures: one needs a human, the other heals when the Admin API publishes. | **y** (user) |
| Propagation mechanism | Periodic polling | Cost accepted: an edit takes up to one interval to take effect. | **y** (user) |
| Polling runs in | A worker goroutine with `Start()`/`Stop(ctx)` | Mirrors `auth.UsageRecorder`, the existing background-worker precedent. | **y** (user) |
| Feature documentation depth | Full five-document feature folder | Matches `cloud-providers-crud`. | **y** (user) |
| Redis key | `vendorcatalog:v1`, single key, full-snapshot rewrite | Deletion needs no tombstone and no orphan key can exist; version in the key lets two broker versions coexist during a rollout. | n |
| Expiry | **No TTL** | A TTL turns "the Admin API has been down for an hour" from *stale catalogue* into *no catalogue* — strictly worse. | n |
| A vendor whose entry fails to decode | Dropped, logged with its id; the rest of the catalogue is served | `security_certificates` is a DB table on one side and a compile-time `iota` on the other; one new seeded row must not freeze the whole catalogue. | n |
| An unknown **certificate** key | Certificate dropped, **vendor kept** | Fewer certificates ⇒ filtered out more often ⇒ fail-closed. Dropping the vendor would be less available for identical safety. | n |
| An empty catalogue (`vendors: []`) | Served as empty, logged distinctly from "everyone was filtered out" | Follows the user's boot decision; the distinct log is what stops it reading as a business outcome. | n |
| Orphan `VendorRuntime` of a deleted vendor | Left in place, not pruned | `snapshotCandidates` iterates `configs`, so a dropped config is unreachable immediately; the orphan is inert and bounded by providers-ever-deleted. | n |
| Publish trigger points | Every successful mutation + once on application bootstrap | Bootstrap is what guarantees the key exists on a fresh or flushed Redis, including with zero providers. | n |
| Publish failure | Never fails the HTTP response | The database already committed; failing the response would be a lie. | n |
| Refresh interval (VCAT-22) | **30s** default, env-configurable, with a code-side floor | Bounded staleness that is still demoable live. The floor matters: this repo has no `viper.SetDefault` and a gitignored `app.env`, so an unset value arrives as `0` and would busy-loop. | n |
| Boot retry budget (VCAT-13) | **5 attempts, 2s apart**, on key-absent only — never on a transport error | ~10s absorbs the race with the Admin API's bootstrap publish; a transport error is the case the user chose to make fatal. | n |
| Staleness threshold (VCAT-17) | **10× the refresh interval** | Ties the warning to the configured cadence instead of a second unrelated constant. Advisory only. | n |

**Open questions:** none — all resolved or logged above.

---

## Implicit-Requirement Dimensions Sweep

| Dimension | Resolution |
| --- | --- |
| Input validation & bounds | VCAT-08, VCAT-09, VCAT-10 — required fields, unknown keys, unknown enum keys. |
| Failure / partial-failure states | VCAT-11, VCAT-12, VCAT-16 — refresh failure keeps last good; per-vendor drop; publish failure is best-effort. |
| Idempotency / retry / duplicate handling | VCAT-05, VCAT-13 — full-snapshot publish is idempotent; bounded boot retry on key-absent only. |
| Auth boundaries & rate limits | **N/A** — `broker-cache` is internal to the compose network and channel authZ is deferred to network level (AD-010). Password is supported via env but empty in dev. No rate limit applies to one `GET` per interval. |
| Concurrency / ordering | VCAT-06, VCAT-14, VCAT-15 — concurrent publishes serialize; the config swap is atomic; an in-flight selection is unaffected. |
| Data lifecycle / expiry | VCAT-04, VCAT-07 — no TTL; a deleted provider disappears via the full snapshot. |
| Observability | VCAT-12, VCAT-16, VCAT-17, VCAT-18 — dropped entries, publish failures, staleness, and the empty catalogue are each logged distinctly. |
| External-dependency failure | VCAT-11, VCAT-13, VCAT-19 — Redis down at refresh, at boot, and the dev fallback. |
| State-transition integrity | VCAT-03 — runtimes survive every config transition (AD-013). |

---

## User Stories

### P1: The broker selects on administered data ⭐ MVP

**User Story**: As an administrator, I want the providers I register in the Admin UI to be the ones
the broker actually chooses between, so that routing decisions reflect real contracted terms instead
of hand-written placeholders.

**Why P1**: This is the whole point. Without it the broker's Engine — every filter and the entire
weighted sum model — runs on invented numbers.

**Acceptance Criteria**:

1. **VCAT-01** — WHEN the Admin API starts THEN it SHALL write the full provider catalogue to the
   broker's Redis under a single key, including when there are zero providers (an empty vendor list).
2. **VCAT-02** — WHEN a provider is successfully created, updated or soft-deleted THEN the Admin API
   SHALL rewrite that key with the complete current catalogue.
3. **VCAT-04** — WHEN the catalogue is written THEN it SHALL carry **no expiry**, and the value SHALL
   be byte-stable for unchanged data (vendors in a deterministic order).
4. **VCAT-05** — WHEN the same catalogue is published twice THEN the resulting value SHALL be
   identical (publishing is idempotent).
5. **VCAT-20** — WHEN the Admin API encodes a provider THEN every lookup SHALL be written as its
   textual `key` (AD-038), never as its integer id.
6. **VCAT-21** — WHEN the broker starts THEN it SHALL read that key and seed its engine pool from it,
   and `StaticSource` SHALL no longer exist.

**Independent Test**: With the stack up, `GET vendorcatalog:v1` returns a catalogue matching the
`providers` table; create a provider through the API, restart the broker, and an optimization's
`SelectionTrace` lists it as a candidate.

---

### P2: Changes reach the broker without a restart

**User Story**: As an administrator, I want a price or SLA I just edited to take effect in routing on
its own, so that operating the broker does not require a deploy.

**Why P2**: P1 is demonstrable with a restart; this is what makes the feature operable. It is
separable because it adds only the refresh path on the broker side.

**Acceptance Criteria**:

1. **VCAT-22** — WHEN the broker is running THEN a worker goroutine SHALL re-read the catalogue at a
   configurable interval, and SHALL stop cleanly on shutdown, bounded by the shutdown context.
2. **VCAT-06** — WHEN a refresh reads a changed catalogue THEN the engine's config pool SHALL be
   replaced **wholesale and atomically** — no reader observes a half-applied catalogue.
3. **VCAT-07** — WHEN a provider has been soft-deleted THEN after the next refresh it SHALL no longer
   appear as a selection candidate.
4. **VCAT-03** — WHEN the catalogue is refreshed THEN the `VendorRuntime` observed for every vendor
   that still exists SHALL be preserved unchanged (AD-013).
5. **VCAT-14** — WHEN a refresh lands during an in-flight selection THEN that selection SHALL complete
   against the snapshot it already took, without error.
6. **VCAT-15** — WHEN two provider mutations are handled concurrently THEN the published catalogue
   SHALL reflect **both**; no publish may overwrite a newer one with a staler snapshot.

**Independent Test**: Edit a provider's price through the API; without touching the broker, a
subsequent optimization's trace shows the new price within one refresh interval, and the latency EWMA
observed before the edit is still there.

---

### P3: Degradation and diagnosis

**User Story**: As an operator, I want the broker to keep working on the last good catalogue when
Redis misbehaves, and to say clearly what happened, so that a cache blip is not an outage and a stale
pool is not a mystery.

**Why P3**: The system is useful without this — it just fails less gracefully.

**Acceptance Criteria**:

1. **VCAT-11** — WHEN a refresh fails (transport error, unreadable payload) THEN the broker SHALL keep
   serving the previous catalogue and log the failure; it SHALL NOT empty the pool.
2. **VCAT-13** — WHEN the broker boots and Redis is reachable but the key is absent THEN it SHALL
   retry a bounded number of times before giving up, to absorb the race with the Admin API's
   bootstrap publish.
3. **VCAT-17** — WHEN the catalogue read carries a publication timestamp older than a threshold THEN
   the broker SHALL log a staleness warning. This value SHALL NOT affect selection.
4. **VCAT-19** — WHEN `ENABLE_FAKE_VENDOR` is on and the catalogue cannot be read THEN the broker
   SHALL log loudly and continue with the fake vendor alone, so local development needs no infra.

**Independent Test**: With the broker running, stop `broker-cache`; optimizations keep succeeding on
the last catalogue and the log names the failure. Start it again and updates resume.

---

## Edge Cases

- **VCAT-08** — WHEN a vendor entry is missing a field whose zero value would *favour* it — `price`
  (0 = free, wins the price weight), `priceType` (zero = `PerRequest`, under-prices a per-waypoint
  vendor), `id`, or `adapter` — THEN that vendor SHALL be rejected, never defaulted.
- **VCAT-09** — WHEN the payload carries a field the broker does not know THEN the decode SHALL fail
  rather than ignore it.
- **VCAT-10** — WHEN an enum-valued field carries a key the broker does not know THEN the decoder
  SHALL NOT fall through to the Go zero value. `SecurityCertificate` and `PriceType` are `iota` from
  **0**, so a fall-through silently grants ISO/IEC 27001 and rewrites the pricing model.
- **VCAT-12** — WHEN one vendor entry cannot be decoded THEN it SHALL be dropped with its id logged
  and the remaining vendors SHALL still be served; WHEN a **certificate** key is unknown THEN only
  that certificate SHALL be dropped and the vendor SHALL be kept (fail-closed).
- **VCAT-18** — WHEN the catalogue is present but empty THEN the broker SHALL serve an empty pool and
  log that fact **distinctly** from "every vendor was filtered out", so an empty pool is never
  mistaken for a business outcome.
- **VCAT-16** — WHEN publishing fails THEN the provider mutation SHALL still succeed for the caller
  and the failure SHALL be logged at error level. The catalogue stays stale until the next mutation
  or Admin API restart — an accepted, documented window.
- **VCAT-23** — WHEN a provider names an adapter the broker has no client for THEN it SHALL still be
  published and the broker SHALL skip it at dispatch with a recorded cause (existing behaviour).

---

## Requirement Traceability

| Requirement ID | Story | Phase | Status |
| --- | --- | --- | --- |
| VCAT-01 | P1 | Design | Pending |
| VCAT-02 | P1 | Design | Pending |
| VCAT-03 | P2 | Design | Pending |
| VCAT-04 | P1 | Design | Pending |
| VCAT-05 | P1 | Design | Pending |
| VCAT-06 | P2 | Design | Pending |
| VCAT-07 | P2 | Design | Pending |
| VCAT-08 | Edge | Design | Pending |
| VCAT-09 | Edge | Design | Pending |
| VCAT-10 | Edge | Design | Pending |
| VCAT-11 | P3 | Design | Pending |
| VCAT-12 | Edge | Design | Pending |
| VCAT-13 | P3 | Design | Pending |
| VCAT-14 | P2 | Design | Pending |
| VCAT-15 | P2 | Design | Pending |
| VCAT-16 | Edge | Design | Pending |
| VCAT-17 | P3 | Design | Pending |
| VCAT-18 | Edge | Design | Pending |
| VCAT-19 | P3 | Design | Pending |
| VCAT-20 | P1 | Design | Pending |
| VCAT-21 | P1 | Design | Pending |
| VCAT-22 | P2 | Design | Pending |
| VCAT-23 | Edge | Design | Pending |

**Coverage:** 23 total, 0 mapped to tasks, 23 unmapped ⚠️ (expected before Tasks)

---

## Success Criteria

- [ ] `to_regclass`-equivalent check on the broker side: `vendorcatalog.StaticSource` no longer exists
      in the codebase, and the pool is sourced from Redis.
- [ ] A provider created in the Admin UI is a selection candidate in the broker **within one refresh
      interval**, with no restart.
- [ ] A latency EWMA observed before a catalogue edit is still present after it — proving AD-013 holds
      on the refresh path, which no test proves today.
- [ ] Stopping `broker-cache` for the duration of several refresh intervals produces zero failed
      optimizations.
- [ ] `cd apps/broker && go build ./... && go test ./... -race` and
      `cd apps/admin-api && pnpm test && pnpm test:e2e` are green.
