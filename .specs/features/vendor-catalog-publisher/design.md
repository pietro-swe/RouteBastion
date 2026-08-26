# Vendor Catalogue Publisher Design

**Spec**: `.specs/features/vendor-catalog-publisher/spec.md`
**Context**: `.specs/features/vendor-catalog-publisher/context.md`
**Status**: Approved

---

## Architecture Overview

Two services, one key, one direction. The Admin API owns the data and writes a full snapshot; the
broker reads it on a timer and swaps its engine pool in one store. Nothing reads back.

```mermaid
graph LR
    subgraph admin["Admin API (NestJS)"]
        SVC[ProvidersService] -->|after commit| PUB[VendorCatalogPublisher]
        BOOT[onApplicationBootstrap] --> PUB
        PUB -->|read snapshot| REPO[(Postgres<br/>providers + lookups)]
        PUB -->|SET| K
    end
    K[["broker-cache<br/>vendorcatalog:v1"]]
    subgraph broker["Broker (Go)"]
        K -->|GET, every 30s| SRC[RedisSource]
        SRC -->|decode 2-stage| REF[Refresher worker]
        REF -->|Refresh ctx| ENG[Engine<br/>atomic.Pointer configs]
        ENG --> DIS[Dispatcher]
    end
```

The publish critical section holds a mutex around **both** the Postgres read and the Redis write, so
read order is write order (VCAT-15). The Redis write is fire-and-forget relative to the HTTP
response, but the promise is tracked so shutdown can drain it (VCAT-16).

---

## Code Reuse Analysis

### Existing Components to Leverage

| Component | Location | How to Use |
| --- | --- | --- |
| `engine.VendorConfigSource` | `apps/broker/pkg/engine/engine.go:16-21` | Already the exact seam. `RedisSource` implements it; `StaticSource` is deleted. Its doc comment already says "the production implementation reads the pool published by the Admin API into Redis". |
| `BROKER_REDIS` ioredis client | `apps/admin-api/src/modules/infra/cache/cache.module.ts` | Already wired, already `@Global`, already write-only by contract (AD-029). Inject it; add nothing to the module. |
| `auth.UsageRecorder` | `apps/broker/internal/modules/auth/usage.go` | The `Start()` / `Stop(ctx)` + `sync.WaitGroup` shape the `Refresher` copies. |
| `batchAssembleAggregates` pattern | `drizzle-providers.repository.ts:149-190` | "N queries for the whole set, never one per provider." The catalogue read follows it: 1 joined query for providers + 1 for certificates. |
| `ProvidersRepository` abstract class | `providers.repository.ts:9-19` | Same port/adapter shape for `VendorCatalogRepository`, so the publisher is testable against a fake. |
| `@route-bastion/contracts` | `apps/packages/contracts` | Holds the zod schema, the golden fixture and its Vitest — alongside `providers.ts`, which already defines the provider shape. |
| `concurrency.SafeMap` | `apps/broker/pkg/concurrency/safe_map.go` | Stays for `runtimes` (copy-on-write by value, AD-013). `configs` leaves it. |
| `TracedVendorClient` / span pattern | `apps/broker/internal/infra/vendor_router` | VCAT-23's span event is added on the existing selection span, per AD-020's "observability is not inside a provider". |

### Integration Points

| System | Integration Method |
| --- | --- |
| `broker-cache` | Already `service_healthy` for both services in `docker-compose.yaml`. **New**: the broker gains a Redis client and `REDIS_*` env vars; it connects to `broker-cache` today only in the compose graph, not in code. |
| Postgres | Read-only, via a new repository method. No migration, no schema change — AD-037/AD-040 already delivered every field. |
| Lookup tables | `key text NOT NULL UNIQUE` on all four (AD-038). Keys verified in `drizzle/0005`: adapters `google-fleet-routing`/`google-routes`/`fake`; price types `PER_REQUEST`/`PER_WAYPOINT`; communication methods `HTTP`/`PROTOCOL_BUFFERS`; 11 certificates `ISO_IEC_27001`…`HITRUST_CSF`. |

---

## Components

### VendorCatalogRepository (port) + DrizzleVendorCatalogRepository

- **Purpose**: Return every live provider as catalogue rows, with lookup **keys** already resolved.
- **Location**: `apps/admin-api/src/modules/vendor-catalog/vendor-catalog.repository.ts` and
  `apps/admin-api/src/modules/infra/database/drizzle/repositories/drizzle-vendor-catalog.repository.ts`
- **Interfaces**:
  - `listCatalogue(): Promise<CatalogueRow[]>` — providers where `deletedAt IS NULL`, ordered by
    `id` ascending, joined to `adapters`, `communication_methods`, `price_types`,
    `provider_features`, `provider_constraints`, `provider_pricing`; a second query joins
    `provider_security_certificates` → `security_certificates` for the key list.
- **Dependencies**: `DrizzleService`
- **Reuses**: the two-query shape of `batchAssembleAggregates`; the tables from AD-037.
- **Note**: joins the lookups instead of returning ids, which is what keeps the publisher free of any
  id→key mapping (the alternative was rejected: the memoized `listReferenceData()` would become a
  correctness dependency).

### VendorCatalogPublisher

- **Purpose**: Serialize the catalogue and write it to the broker's Redis, serialized and best-effort.
- **Location**: `apps/admin-api/src/modules/vendor-catalog/vendor-catalog.publisher.ts`
- **Interfaces**:
  - `publish(): Promise<Result<Error, null>>` — takes the mutex, reads the snapshot, encodes via
    `encodeVendorCatalogue` (contracts), `SET vendorcatalog:v1` with **no TTL**. Returns the error as
    a value, per `apps/admin-api/docs/CODING-STANDARDS.md` ("erros como valor").
  - `publishInBackground(): void` — calls `publish()`, tracks the promise, catches and logs at error
    level. Never rejects, never blocks the caller (VCAT-16).
  - `onApplicationBootstrap(): Promise<void>` — one awaited `publish()` at startup (VCAT-01).
  - `onModuleDestroy(): Promise<void>` — awaits the in-flight publish, bounded by a timeout.
- **Dependencies**: `VendorCatalogRepository`, `BROKER_REDIS` (ioredis). No `ConfigService`: the
  key and the drain timeout are module constants, so injecting it would be unused surface.
- **Reuses**: `CacheModule`'s existing client; `providerOutputSchema`'s numeric conventions.
- **Note**: the mutex is a plain promise chain — one process, one key, no need for a lock library.

### VendorCatalogModule

- **Purpose**: Wire publisher + repository; export the publisher for `ProvidersModule`.
- **Location**: `apps/admin-api/src/modules/vendor-catalog/vendor-catalog.module.ts`

### ProvidersService (modified)

- **Change**: after a successful `createAggregate` / `updateAggregate` / `softDelete`, call
  `publisher.publishInBackground()`. Three call sites, no `await`, no change to any return type.
- **Location**: `apps/admin-api/src/modules/providers/providers.service.ts:49,82,129`

### vendorCatalogSchema + golden fixture (contracts)

- **Purpose**: One textual contract, pinned so a rename on either side turns a test red (VCAT-24).
- **Location**: `apps/packages/contracts/src/vendor-catalog.ts`,
  `apps/packages/contracts/vendorcatalog/v1.example.json`,
  `apps/packages/contracts/src/vendor-catalog.spec.ts`
- **Interfaces**: `vendorCatalogSchema`, `vendorEntrySchema`, `type VendorCatalogPayload`,
  `type CatalogueRow`, and the pure `encodeVendorCatalogue(rows, publishedAt): VendorCatalogPayload`
  — deterministic ordering lives here, so the fixture test exercises the real encoder rather than a
  hand-built object.
- **Note**: the fixture is **hand-written and committed**, generated by neither side. The Vitest
  encodes a known catalogue and compares to the file; a Go test decodes the same file and asserts
  the values.

### vendorcatalog.RedisSource (broker)

- **Purpose**: Implement `engine.VendorConfigSource` against the published key.
- **Location**: `apps/broker/internal/infra/vendorcatalog/redis_source.go` (+ `decode.go`,
  `fake.go`); `static.go` and `static_test.go` are deleted.
- **Interfaces**:
  - `NewRedisSource(client *redis.Client, key string, enableFake bool) *RedisSource`
  - `FetchVendorConfigs(ctx) ([]*engine.VendorConfig, error)` — GET, two-stage decode, drop bad
    entries, append the fake when the flag is on, log a changed catalogue with its `publishedAt` age.
- **Dependencies**: `github.com/redis/go-redis/v9` (**new dependency**; `redis.Nil` is what separates
  "key absent" from a transport error — the whole of VCAT-13 vs. the fatal)
- **Reuses**: `vendorrouter.AdapterGoogleRoutes` etc. as the adapter key constants (AD-022/AD-038).

### vendorcatalog.Refresher (broker)

- **Purpose**: Re-read the catalogue on a timer and hand it to the engine.
- **Location**: `apps/broker/internal/infra/vendorcatalog/refresher.go`
- **Interfaces**: `Start()`, `Stop(ctx)` — a ticker goroutine calling `engine.Refresh(ctx)`, logging
  failures and never emptying the pool (VCAT-11).
- **Reuses**: the `UsageRecorder` worker shape; stopped in `gracefulShutdown` right beside it.

### engine.Engine (modified)

- **Change**: `configs` stops being a `SafeMap` and becomes `atomic.Pointer[map[string]*VendorConfig]`.
  `Refresh(ctx)` fetches, builds the new map off to the side, seeds missing runtimes, then one
  `Store`. `Initialize` becomes `Refresh` (or a thin alias) — `snapshotCandidates` loads the pointer
  once per selection, which is VCAT-14 by construction.
- **Location**: `apps/broker/pkg/engine/engine.go:33-135`
- **Note**: `runtimes` stays a `SafeMap` — AD-013 is explicit that it is by value and copy-on-write.

### optimization.Dispatcher (modified)

- **Change**: log + span event where the adapter has no registered client (VCAT-23), instead of only
  assigning `lastRefusal`.
- **Location**: `apps/broker/internal/modules/optimization/dispatcher.go:71-79`

---

## Data Models

### Wire payload — `vendorcatalog:v1`

```json
{
  "version": 1,
  "publishedAt": "2026-08-26T14:03:11.482Z",
  "vendors": [
    {
      "id": "0198f3c1-6f5e-7a10-9b22-4c1d8e2f0a77",
      "name": "Google Maps Routes",
      "adapter": "google-routes",
      "connectionMethod": "PROTOCOL_BUFFERS",
      "connectionUrl": "routes.googleapis.com",
      "supportsAsync": false,
      "supportsTextualAddress": true,
      "maxSyncWaypoints": 25,
      "maxAsyncWaypoints": 0,
      "priceType": "PER_WAYPOINT",
      "price": 0.005,
      "sla": 99.9,
      "securityCertificates": ["ISO_IEC_27001", "SOC2"]
    }
  ]
}
```

- **Determinism (VCAT-04/05)**: `vendors` ordered by `id` ascending (uuidv7 ⇒ creation order),
  `securityCertificates` sorted by key. Only `publishedAt` varies between two publishes of identical
  data — which is what makes the broker's change detection a byte comparison of the `vendors` array.
- **Every lookup is a key, never an id** (AD-038, VCAT-20).

### Key → Go enum maps (broker)

| JSON | Go | Note |
| --- | --- | --- |
| `"HTTP"` / `"PROTOCOL_BUFFERS"` | `engine.Http` (1) / `engine.ProtocolBuffers` (2) | Unchanged — already 1-indexed |
| `"PER_REQUEST"` / `"PER_WAYPOINT"` | `engine.PerRequest` (1) / `engine.PerWaypoint` (2) | `map[string]T` + `ok`, never a default (VCAT-10) |
| `"ISO_IEC_27001"`…`"HITRUST_CSF"` | `engine.ISO_IEC_27001` (1)…`engine.HITRUST_CSF` (11) | Same |

All three enumerations start at **1** (`pkg/engine/models.go:20-42`): the zero value is a member of
none of them, so a missing or unmapped enum decodes to an obviously invalid `0` rather than to
ISO/IEC 27001 or `PerRequest`. That makes VCAT-08 and VCAT-10 testable instead of review-dependent.

> ⚠️ The Go values now **coincide** with the Admin API's lookup ids (certificates 1..11,
> `PER_REQUEST`=1, `PER_WAYPOINT`=2). This is a coincidence and must not be used: those ids are
> hand-written in a seed migration with `ON CONFLICT DO NOTHING`, not a contract, and `adapter` is
> textual by construction anyway (`map[adapter]VendorClient`, AD-022). Match on the key (AD-038).

### CatalogueRow (admin-api, internal)

```typescript
type CatalogueRow = {
  id: string
  name: string
  adapterKey: string
  communicationMethodKey: string
  connectionUrl: string
  supportsAsyncOperations: boolean
  supportsTextualAddress: boolean
  maxSyncWaypoints: number
  maxAsyncWaypoints: number
  sla: number
  priceTypeKey: string
  price: number
  securityCertificateKeys: string[]
}
```

---

## Error Handling Strategy

| Error scenario | Handling | Impact |
| --- | --- | --- |
| Publish fails (Redis down, timeout) | Caught in `publishInBackground`, logged at error level; never an unhandled rejection | Mutation succeeds (2xx); catalogue stale until the next mutation or restart (VCAT-16) |
| Shutdown mid-publish | `onModuleDestroy` awaits the in-flight promise with a timeout | No silently dropped update |
| Broker boot, Redis unreachable | `log.Fatalf` — unless `ENABLE_FAKE_VENDOR`, which logs loudly and continues with the fake alone | Container restarts, or dev keeps working with no infra (VCAT-19) |
| Broker boot, key absent **or undecodable** | 5 retries, 2s apart, then loud warning + empty pool; the app starts | Heals on the next valid publish (VCAT-13) |
| Refresh fails (transport / envelope) | Log, keep the previous generation | Pool never empties (VCAT-11) |
| Unknown field on the **envelope** | Whole read fails → previous generation kept | A publisher-side envelope change costs the refresh, not the pool (VCAT-09) |
| One vendor entry fails to decode | Dropped with its id logged; the rest is served | That vendor is not a candidate (VCAT-12) |
| Unknown certificate key | Certificate dropped, vendor kept | Vendor is filtered out more often, never less — fail-closed (VCAT-12) |
| Catalogue present but empty | Distinct warning naming the catalogue (not the pool) + empty pool | Never confused with "every vendor was filtered out" (VCAT-18) |
| Adapter with no registered client | Logged + span event at the skip; still ranked, still skipped | Existing behaviour, now observable (VCAT-23) |

---

## Risks & Concerns

| Concern | Location | Impact | Mitigation |
| --- | --- | --- | --- |
| `Initialize` only `Set`s key by key and never deletes | `pkg/engine/engine.go:60-78` | A soft-deleted provider would survive every refresh — VCAT-07 fails silently | Replaced by `Refresh` with a whole-map `atomic.Pointer` swap |
| `ObserveLatency`/`ObserveNetworkHops`/`SetOfflineStatus` return early on a missing runtime | `pkg/engine/engine.go:83-110` | A provider registered after boot never records telemetry, forever, with no error | VCAT-25: seed an empty runtime inside `Refresh`, before the swap. A test asserts a sample lands for a vendor introduced by a refresh |
| Unregistered-adapter cause is a local variable | `internal/modules/optimization/dispatcher.go:71-79` | A misconfigured pool is invisible whenever another vendor succeeds | VCAT-23: log + span event at the skip |
| Broker has no Redis client, no `REDIS_*` env, and `app.env` is gitignored | `pkg/env/env_config.go`, `apps/broker/.env.example` | An unset interval unmarshals to `0` → busy-loop; an unset host → dial `""` | Code-side floor of 5s on the interval; `.env.example` updated; the source fails loudly at boot if the host is empty |
| `listCatalogue()` has no `LIMIT` | new repository method | An unbounded provider table would produce an unbounded payload | Accepted at this scale (a handful of contracted vendors); noted, not solved |
| `SafeMap` has both `Snapshot` and `Values` doing the same thing | `pkg/concurrency/safe_map.go:29-51` | Dead weight once `configs` leaves the map | Check remaining callers when `configs` migrates; delete the unused one if it becomes orphaned |
| `providers.service.spec.ts` fakes the repository | `providers.service.spec.ts` | Adding a publisher dependency touches every existing service test | Inject the publisher as a port with a no-op fake in the existing spec's setup |
| No test proves AD-013 on a refresh path today | — | The feature's central invariant is unverified | Explicit AC (VCAT-03) with a test that observes latency, refreshes, and asserts the EWMA survived |

---

## Tech Decisions

| Decision | Choice | Rationale |
| --- | --- | --- |
| Go Redis client | `github.com/redis/go-redis/v9` | Official client; `redis.Nil` is exactly the "key absent vs. transport error" split VCAT-13 needs. Verified via Context7 |
| Publisher concurrency | Promise-chain mutex around read+write | One process, one key. A lock library would be ceremony (VCAT-15) |
| Catalogue read | Lookups joined in SQL, keys returned | Keeps id→key translation out of the publisher and off the memoized reference data |
| `configs` storage | `atomic.Pointer[map[...]]`, not `SafeMap` | One store instruction satisfies VCAT-06; a pointer loaded once per selection satisfies VCAT-14 |
| Fixture ownership | Hand-written, generated by neither side | A generated fixture launders a rename into an "update fixture" commit |
| Change detection | Byte comparison of the serialized `vendors` array | Free, given VCAT-05's byte-stability. No deep diff |

> **Project-level candidates for `.specs/STATE.md`** (to append on approval):
> **AD-041** — the vendor-catalogue wire contract: single key `vendorcatalog:v1`, envelope
> `{version, publishedAt, vendors}`, every lookup as a textual key, pinned by a golden fixture that
> neither side generates.
> **AD-042** — amends AD-013: `Engine.configs` is an immutable generation behind an `atomic.Pointer`,
> swapped wholesale by `Refresh`; `runtimes` stays a by-value `SafeMap` and is seeded for vendors a
> refresh introduces.
