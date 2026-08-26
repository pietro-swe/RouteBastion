# Vendor Catalogue Publisher Specification

**Status:** Confirmed — ready for Design
**Date:** 2026-08-25 (decisions confirmed 2026-08-26)
**Scope tier:** Large (multi-component, two services, two languages, net-new wire contract)
**Context:** `.specs/features/vendor-catalog-publisher/context.md`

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
      literal. `StaticSource` is deleted; the only vendor literal that survives it is the
      development fake, gated by `ENABLE_FAKE_VENDOR`.
- [ ] A provider created, edited or deleted in the Admin UI is reflected in the broker's selection
      **without restarting the broker**, within a bounded and configurable interval.
- [ ] The telemetry the broker observed itself (`VendorRuntime` — latency EWMA, offline flag)
      **survives** every catalogue refresh (AD-013), and a vendor that appears for the first time
      starts observing immediately.
- [ ] A textual wire contract exists, is versioned, and is pinned by a fixture that both languages
      read — so a field rename on either side turns a test red on the other.
- [ ] No enum value is ever produced by falling through to a Go zero value — and the zero value is
      not a member of any of the broker's enumerations to begin with.

## Out of Scope

| Feature | Reason |
| --- | --- |
| Any Admin UI change | Nothing here is visible to the administrator; the provider form already captures every field. A `catalogPublished` flag on the provider response was considered and deferred (context.md). |
| Redis Pub/Sub or keyspace notifications | Settled with the user: polling. Instant propagation is not worth a second connection and blocking-read surface. |
| Publish retry queue / outbox | A failed publish is documented and observable (VCAT-16); a durable outbox is infrastructure this project has no other use for. |
| Catalogue freshness on `/health` | The staleness warning (VCAT-17) covers diagnosis; a health indicator would make a stale catalogue fail a container probe, which is the wrong lever. |
| `warmUp` via a new gRPC RPC | Floated in the handoff; the bootstrap publish plus a bounded boot retry (VCAT-13) covers the cold-start case without new proto surface. |
| OTel spans on the refresh path | One `GET` every 30s is not a span worth having. Logs carry it. (VCAT-23 does add a span *event* on the existing selection span — that is dispatch, not refresh.) |
| Periodic republish from the Admin API | Considered and dropped: it would heal a flushed key unattended and keep `publishedAt` fresh, but it costs a second worker, a second interval to tune and a third writer racing for the key (VCAT-15). Bootstrap covers the flushed-key case on restart. |
| Broker-owned optimization tables / `sqlc` | AD-031 — unrelated. |
| Rewriting `.specs/features/cloud-providers-crud/` | Historical record; supersession goes to STATE.md, per the AD-037/AD-040 precedent. |

---

## Assumptions & Open Questions

| Assumption / decision | Chosen default | Rationale | Confirmed? |
| --- | --- | --- | --- |
| Boot: Redis unreachable vs. key absent | Unreachable → fatal; key absent/empty → loud warning + empty catalogue | Two different failures: one needs a human, the other heals when the Admin API publishes. | **y** (user) |
| Boot: key present, payload undecodable | Treated as **key absent** — same bounded retry, then warning + empty catalogue | An invalid payload is usually a publisher on the wrong version; the next valid publish heals it with no human. Fatal would let one publisher bug take down every broker that restarts. | **y** (user) |
| `ENABLE_FAKE_VENDOR` vs. the fatal | **The flag wins**: with it on, *any* read failure — transport included — degrades to the fake alone, loudly | Running locally with no infrastructure is the flag's whole purpose. In production the flag is off and the fatal stands. | **y** (user) |
| Where the fake vendor's config comes from | **The broker injects it** — a hard-coded `VendorConfig` appended to whatever was read | Preserves today's invariant (`http.go:83-92`): catalogue and client registry read the same flag, so every vendor in the pool has an implementation. | **y** (user) |
| Propagation mechanism | Periodic polling | Cost accepted: an edit takes up to one interval to take effect. | **y** (user) |
| Polling runs in | A worker goroutine with `Start()`/`Stop(ctx)` | Mirrors `auth.UsageRecorder`, the existing background-worker precedent. | **y** (user) |
| Feature documentation depth | Full five-document feature folder | Matches `cloud-providers-crud`. | **y** (user) |
| Redis key | `vendorcatalog:v1`, single key, full-snapshot rewrite | Deletion needs no tombstone and no orphan key can exist; version in the key lets two broker versions coexist during a rollout. | **y** (user) |
| Expiry | **No TTL** | A TTL turns "the Admin API has been down for an hour" from *stale catalogue* into *no catalogue* — strictly worse. | **y** (user) |
| Envelope vs. idempotency | Envelope is `{version, publishedAt, vendors}`; **byte-stability is asserted over the serialized `vendors` array**, not the whole value | `publishedAt` changes on every publish, so the original VCAT-05 ("the same value twice") contradicted VCAT-17. It also pays off twice: a byte-stable `vendors` array makes the broker's change detection (VCAT-17) a byte comparison rather than a deep diff. | **y** (user) |
| Decode strictness | **Two stages**: unknown field on the **envelope** fails the whole read (VCAT-11 applies); unknown field inside a **vendor entry** drops that entry only | A new field on one vendor costs that vendor; a new field on the envelope costs the refresh, not the pool. Strict-everywhere would make VCAT-12 dead code; tolerant-everywhere would let a rename pass silently. | **y** (user) |
| A vendor whose entry fails to decode | Dropped, logged with its id; the rest of the catalogue is served | `security_certificates` is a DB table on one side and a compile-time `iota` on the other; one new seeded row must not freeze the whole catalogue. | **y** (user) |
| An unknown **certificate** key | Certificate dropped, **vendor kept** | Fewer certificates ⇒ filtered out more often ⇒ fail-closed. Dropping the vendor would be less available for identical safety. | **y** (user) |
| An empty catalogue (`vendors: []`) | Served as empty, logged distinctly from "everyone was filtered out" | Follows the user's boot decision; the distinct log is what stops it reading as a business outcome, and it keeps a zero-provider bootstrap publish distinguishable from never having published. | **y** (user) |
| Orphan `VendorRuntime` of a deleted vendor | Left in place, not pruned | `snapshotCandidates` iterates `configs`, so a dropped config is unreachable immediately; the orphan is inert, bounded by providers-ever-deleted, and useful again if the provider returns under the same id. | **y** (user) |
| Runtime of a **newly published** vendor | Seeded empty on the refresh that introduces it | `ObserveLatency` returns early when the runtime key is missing (`engine.go:83-90`) — without seeding, a new provider would never record a latency sample, silently and permanently. | **y** (user) |
| Publish trigger points | Every successful mutation + once on application bootstrap | Bootstrap is what guarantees the key exists on a fresh or flushed Redis, including with zero providers. A periodic republish was considered and dropped for scope. | **y** (user) |
| Publish failure | Never fails the HTTP response | The database already committed; failing the response would be a lie, and a retry would create a duplicate. | **y** (user) |
| When the publish runs | **Fire-and-forget after the response**, with the in-flight promise awaited on shutdown | The response pays nothing for Redis. The drain is what stops a `SIGTERM` mid-publish from silently dropping an update; e2e asserts the key through a bounded `waitFor` helper. | **y** (user) |
| Publish ordering (VCAT-15) | **Serialized in the publisher**: the catalogue snapshot is read from Postgres *inside* the same critical section that writes to Redis | Read order then equals write order, so the last writer is always the one that read last. Holds per process — a second Admin API instance would need a monotonic version plus a CAS, which this deployment does not have. | **y** (user) |
| Refresh interval (VCAT-22) | **30s** default, env-configurable, with a code-side floor of **5s** | Bounded staleness that is still demoable live. The floor matters: this repo has no `viper.SetDefault` and a gitignored `app.env`, so an unset value arrives as `0` and would busy-loop. | **y** (user) |
| Boot retry budget (VCAT-13) | **5 attempts, 2s apart**, on key-absent **or undecodable payload** — never on a transport error | ~10s absorbs the race with the Admin API's bootstrap publish without holding `service_healthy` (AD-030) hostage; a transport error is the case the user chose to make fatal. | **y** (user) |
| Staleness (VCAT-17) | **No threshold and no warning.** The broker logs `publishedAt` and its age on the refresh where the catalogue actually *changed* | Reopened when the periodic republish was dropped: with mutation-only publishing, `publishedAt` means "time of the last provider edit", so any age threshold fires on a healthy but quiet system. Without a heartbeat a dead publisher is undetectable anyway; a line per real change costs nothing and answers "how old is this pool?". | **y** (user) |
| Wire-contract fixture (VCAT-24) | A **golden file committed under `apps/packages/contracts/`**, read by both languages and generated by neither | If either side generated it, a rename would be laundered into a "update fixture" commit instead of a red test. | **y** (user) |
| Lookups on the wire | **Textual keys**, for every lookup, with the Go enumerations `iota` from **1** | Integer ids were weighed and rejected: they are hand-assigned in a seed migration (`ON CONFLICT DO NOTHING`, no sequence), so their stability is convention rather than constraint, `adapter` must stay textual for `map[adapter]VendorClient` (AD-022) — which would make the payload mixed — and `[1, 5]` defeats the golden fixture's purpose. The 1-indexing was adopted anyway: it makes the Go zero value a member of no enumeration, so VCAT-08/VCAT-10 gain a sensor. | **y** (user) |
| VCAT-23 "recorded cause" | Logged **and** recorded as a span event at the moment of the skip | Today it is a local `lastRefusal` (`dispatcher.go:71-79`) that vanishes whenever the next ranked vendor succeeds — the AC promised observability the code did not have. | **y** (user) |
| Where the atomic pool swap lives | **`Engine.Refresh(ctx)`**, building the new config map off to the side, seeding missing runtimes, then swapping an `atomic.Pointer`. `configs` stops being a `SafeMap` | One store instruction is the whole of VCAT-06, and a reader that loads the pointer once per selection gets VCAT-14 for free. AD-013 already describes `configs` as an immutable generation — this makes the type say so. | **y** (user) |
| A registered provider on the `fake` adapter | Coexists with the injected fake; injection runs on **every** read, boot and refresh | The injected fake has the fixed id `fake` and a registered one has a UUID, so they are two vendors sharing a client — nothing collides. Injecting on every read is required: injecting only at boot would make the fake vanish at the first refresh. | **y** (user) |

**Open questions:** none — every row above is confirmed by the user.

---

## Implicit-Requirement Dimensions Sweep

| Dimension | Resolution |
| --- | --- |
| Input validation & bounds | VCAT-08, VCAT-09, VCAT-10 — required fields, unknown keys (two-stage), unknown enum keys. |
| Failure / partial-failure states | VCAT-11, VCAT-12, VCAT-16 — refresh failure keeps last good; per-vendor drop; publish failure is best-effort. |
| Idempotency / retry / duplicate handling | VCAT-05, VCAT-13 — full-snapshot publish is idempotent over `vendors`; bounded boot retry on key-absent or undecodable payload only. |
| Auth boundaries & rate limits | **N/A** — `broker-cache` is internal to the compose network and channel authZ is deferred to network level (AD-010). Password is supported via env but empty in dev. No rate limit applies to one `GET` per interval. |
| Concurrency / ordering | VCAT-06, VCAT-14, VCAT-15 — concurrent publishes serialize around a critical section that also reads the snapshot; the config swap is one atomic store; an in-flight selection is unaffected. |
| Data lifecycle / expiry | VCAT-04, VCAT-07 — no TTL; a deleted provider disappears via the full snapshot. |
| Observability | VCAT-12, VCAT-16, VCAT-17, VCAT-18, VCAT-23 — dropped entries, publish failures, catalogue changes with their publication age, the empty catalogue and unservable adapters are each logged distinctly. |
| External-dependency failure | VCAT-11, VCAT-13, VCAT-19 — Redis down at refresh, at boot, and the dev fallback. |
| State-transition integrity | VCAT-03, VCAT-25 — runtimes survive every config transition (AD-013), and a new vendor gets one. |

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
   SHALL rewrite that key with the complete current catalogue **without blocking the response**: the
   publish is dispatched and never awaited, so the caller's result never depends on it. (Corrected
   after verification: the original wording said "after the response has been sent", which the
   implementation does not and need not guarantee — it dispatches before returning and simply never
   waits.)
3. **VCAT-04** — WHEN the catalogue is written THEN it SHALL carry **no expiry** and SHALL be a
   single envelope carrying `version`, `publishedAt` and `vendors`, with the vendors in a
   deterministic order.
4. **VCAT-05** — WHEN the same catalogue content is published twice THEN the serialized `vendors`
   array SHALL be byte-identical; only `publishedAt` may differ. Publishing is a write, not a
   read-compare-write.
5. **VCAT-20** — WHEN the Admin API encodes a provider THEN every lookup SHALL be written as its
   textual `key` (AD-038), never as its integer id.
6. **VCAT-21** — WHEN the broker starts THEN it SHALL read that key and seed its engine pool from it,
   and `StaticSource` SHALL no longer exist. The development fake (VCAT-19) is the only vendor
   literal that remains in Go.
7. **VCAT-24** — WHEN either side's encoding of the catalogue changes THEN a test SHALL fail on the
   other side: a golden fixture committed under `apps/packages/contracts/` is decoded and asserted
   by a Go test and compared against an encoded catalogue by an admin-api test, and is **generated
   by neither**.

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
   configurable interval (default 30s, with a code-side floor so an unset env value cannot busy-loop),
   and SHALL stop cleanly on shutdown, bounded by the shutdown context.
2. **VCAT-06** — WHEN a refresh reads a changed catalogue THEN the engine's config pool SHALL be
   replaced **wholesale and atomically** — no reader observes a half-applied catalogue.
3. **VCAT-07** — WHEN a provider has been soft-deleted THEN after the next refresh it SHALL no longer
   appear as a selection candidate.
4. **VCAT-03** — WHEN the catalogue is refreshed THEN the `VendorRuntime` observed for every vendor
   that still exists SHALL be preserved unchanged (AD-013).
5. **VCAT-25** — WHEN a refresh introduces a vendor that was not in the previous catalogue THEN an
   empty `VendorRuntime` SHALL be created for it **before the new generation becomes visible**, so
   that its first observed latency is recorded rather than discarded. Seeding after the swap leaves
   a window in which the vendor is already selectable and `ObserveLatency` still finds no runtime
   key — the sample is dropped with no error anywhere.
6. **VCAT-14** — WHEN a refresh lands during an in-flight selection THEN that selection SHALL complete
   against the snapshot it already took, without error.
7. **VCAT-15** — WHEN two provider mutations are handled concurrently THEN the published catalogue
   SHALL reflect **both**; no publish may overwrite a newer one with a staler snapshot. The snapshot
   SHALL be read inside the same critical section that writes it, so that read order is write order.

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

1. **VCAT-11** — WHEN a refresh fails (transport error, unreadable envelope) THEN the broker SHALL keep
   serving the previous catalogue and log the failure; it SHALL NOT empty the pool.
2. **VCAT-13** — WHEN the broker boots and Redis is reachable but the key is absent **or its payload
   does not decode** THEN it SHALL retry a bounded number of times (5 attempts, 2s apart) before
   giving up with a loud warning and an empty pool, to absorb the race with the Admin API's
   bootstrap publish. A transport error is never retried — it is fatal (unless VCAT-19 applies).
3. **VCAT-17** — WHEN a refresh reads a catalogue whose `vendors` differ from the one in use THEN
   the broker SHALL log the change together with the payload's `publishedAt` and its age. There
   SHALL be no age threshold and no staleness warning — with mutation-only publishing, age means
   "time since the last provider edit", not "time since the publisher was last alive". This value
   SHALL NOT affect selection.
4. **VCAT-19** — WHEN `ENABLE_FAKE_VENDOR` is on THEN the broker SHALL append a development fake
   vendor, with the fixed id `fake`, to **every** catalogue it reads — at boot and at each refresh —
   coexisting with any provider registered against the `fake` adapter; and WHEN the catalogue cannot
   be read at all — transport error included — it SHALL log loudly and continue with the fake vendor
   alone instead of exiting, so local development needs no infrastructure.

**Independent Test**: With the broker running, stop `broker-cache`; optimizations keep succeeding on
the last catalogue and the log names the failure. Start it again and updates resume.

---

## Edge Cases

- **VCAT-08** — WHEN a vendor entry is missing a field whose zero value would *favour* it — `price`
  (0 = free, wins the price weight), `priceType`, `id`, or `adapter` — THEN that vendor SHALL be
  rejected, never defaulted. `PriceType` and `SecurityCertificate` are `iota` from **1**, so a
  missing enum decodes to `0`, which is a member of neither: the rejection has a sensor, not just a
  review.
- **VCAT-09** — WHEN the **envelope** carries a field the broker does not know THEN the read SHALL
  fail rather than ignore it, and VCAT-11 applies. WHEN a **vendor entry** carries an unknown field
  THEN only that entry SHALL be dropped, per VCAT-12. The decode is therefore two-stage: strict on
  the envelope, entry-by-entry on `vendors`.
- **VCAT-10** — WHEN an enum-valued field carries a key the broker does not know THEN the decoder
  SHALL NOT fall through to the Go zero value: the lookup is a `map[string]T` whose `ok` decides, and
  a miss is a decode failure. Defence in depth, because every enumeration starts at **1**: even a
  decoder that forgot the `ok` would produce `0`, which is not ISO/IEC 27001 and not `PerRequest` —
  an obviously invalid value instead of a silently granted certificate or a rewritten pricing model.
- **VCAT-12** — WHEN one vendor entry cannot be decoded THEN it SHALL be dropped with its id logged
  and the remaining vendors SHALL still be served; WHEN a **certificate** key is unknown THEN only
  that certificate SHALL be dropped and the vendor SHALL be kept (fail-closed).
- **VCAT-18** — WHEN the catalogue is present but empty THEN the broker SHALL log that fact
  **distinctly** from "every vendor was filtered out", so an empty pool is never mistaken for a
  business outcome. The log reports the **catalogue**, not the resulting pool: it fires even when
  `ENABLE_FAKE_VENDOR` leaves the pool non-empty, so dev and production say the same thing about the
  same data.
- **VCAT-16** — WHEN publishing fails THEN the provider mutation SHALL still succeed for the caller
  and the failure SHALL be logged at error level, never as an unhandled rejection. The catalogue
  stays stale until the next mutation or an Admin API restart — an accepted, documented window.
  WHEN the application shuts down mid-publish THEN the in-flight publish SHALL be awaited, bounded
  by a timeout.
- **VCAT-23** — WHEN a provider names an adapter the broker has no client for THEN it SHALL still be
  published, and the broker SHALL skip it at dispatch, logging the vendor id and adapter **and**
  recording a span event at the moment of the skip — not only when every ranked vendor fails.

---

## Requirement Traceability

| Requirement ID | Story | Phase | Status |
| --- | --- | --- | --- |
| VCAT-01 | P1 | Execute | ✅ Done (T3, T4) |
| VCAT-02 | P1 | Execute | ✅ Done (T4) |
| VCAT-03 | P2 | Execute | ✅ Done (T8) |
| VCAT-04 | P1 | Execute | ✅ Done (T1, T3, T4) |
| VCAT-05 | P1 | Execute | ✅ Done (T1) |
| VCAT-06 | P2 | Execute | ✅ Done (T8) |
| VCAT-07 | P2 | Execute | ✅ Done (T2, T8) |
| VCAT-08 | Edge | Execute | ✅ Done (T5, T6) |
| VCAT-09 | Edge | Execute | ✅ Done (T6) |
| VCAT-10 | Edge | Execute | ✅ Done (T5, T6) |
| VCAT-11 | P3 | Execute | ✅ Done (T9) |
| VCAT-12 | Edge | Execute | ✅ Done (T6) |
| VCAT-13 | P3 | Execute | ✅ Done (T7) |
| VCAT-14 | P2 | Execute | ✅ Done (T8) |
| VCAT-15 | P2 | Execute | ✅ Done (T3) |
| VCAT-16 | Edge | Execute | ✅ Done (T3) |
| VCAT-17 | P3 | Execute | ✅ Done (T7) |
| VCAT-18 | Edge | Execute | ✅ Done (T7) |
| VCAT-19 | P3 | Execute | ✅ Done (T7, T10) |
| VCAT-20 | P1 | Execute | ✅ Done (T1, T2, T6) |
| VCAT-21 | P1 | Execute | ✅ Done (T7, T10) |
| VCAT-22 | P2 | Execute | ✅ Done (T9, T10) |
| VCAT-23 | Edge | Execute | ✅ Done (T11) |
| VCAT-24 | P1 | Execute | ✅ Done (T1, T6) |
| VCAT-25 | P2 | Execute | ✅ Done (T8) |

**Coverage:** 25 total, **25 mapped to tasks, 0 unmapped** ✅ — see `tasks.md` § Requirement Coverage

---

## Success Criteria

- [ ] `to_regclass`-equivalent check on the broker side: `vendorcatalog.StaticSource` no longer exists
      in the codebase, and the pool is sourced from Redis.
- [ ] A provider created in the Admin UI is a selection candidate in the broker **within one refresh
      interval**, with no restart.
- [ ] A latency EWMA observed before a catalogue edit is still present after it — proving AD-013 holds
      on the refresh path, which no test proves today.
- [ ] A provider registered *after* the broker booted records a latency sample on its first
      successful dispatch — proving VCAT-25, which the current `ObserveLatency` would silently drop.
- [ ] Renaming a field on either side of the wire turns a test red on the other side, via the golden
      fixture.
- [ ] Stopping `broker-cache` for the duration of several refresh intervals produces zero failed
      optimizations.
- [ ] `cd apps/broker && go build ./... && go test ./... -race` and
      `cd apps/admin-api && pnpm test && pnpm test:e2e` are green.
