# Broker API Key Validation Specification

## Problem Statement

The broker's optimization runtime (`/v1/optimizations/*`) is currently unauthenticated — its API-key middleware (`pkg/middlewares/with_api_key.go`) is commented out and, worse, queries the broker's *own* Postgres for keys that no longer live there. Since the 2026-07-09 sunset, `admin-api` is the single owner of API keys (separate DB, `sha256`-hashed `rb_`-prefixed tokens). We need the broker to authenticate every optimization request against that authoritative owner, rejecting malformed, non-existent, and revoked tokens, so only paying/authorized customers (ESSs) consume the runtime.

## Goals

- [ ] Every request to a protected optimization route is authenticated against `admin-api` before the handler runs; no request proceeds without an **active** key.
- [ ] Malformed tokens are rejected locally (no network call); revoked and non-existent tokens are rejected as `401`; the two are indistinguishable to the caller.
- [ ] When the authority cannot be reached, the broker **fails closed** (`503`) — it never admits unverified traffic.
- [ ] Successful validation attaches the caller's `customerId`/`apiKeyId` to the request context and records usage (`lastUsedAt`) **without** adding synchronous latency to the request.
- [ ] E2E tests cover the happy path and every failure path.

## Out of Scope

Explicitly excluded. Documented to prevent scope creep.

| Feature | Reason |
| ------- | ------ |
| Redis caching of validation results | Deferred by decision (this discuss round). Validate per request now; caching is a separate perf feature. |
| Rate limiting / throttling of optimization requests | Handled at the gateway (Kong) or a separate feature; not part of key validation. |
| Redesigning the broker's customer/optimization schema or how optimizations are scoped to a customer | Retiring *dead* key artifacts is in scope (KEYVAL-17–19); reworking the data model / customer identity source is a separate concern. |
| Reworking the optimization engine (still a `OptimizeSync` stub) | Independent runtime concern. |
| Per-key scopes/permissions, key rotation | Keys are all-or-nothing today; scoping is a future capability. |
| Alternative key transports (query param, other header names) | Only the `RouteBastion-API-Key` header is supported. |

---

## Assumptions & Open Questions

Every ambiguity is resolved or recorded here — nothing is left silently unclear.

| Assumption / decision | Chosen default | Rationale | Confirmed? |
| --------------------- | -------------- | --------- | ---------- |
| A1 — Validate wire payload | Broker sends the **plaintext token**; admin-api computes `sha256` and looks up by `key_hash` | Keeps the hash scheme encapsulated in the owner (single source of truth); internal channel, no duplicate hashing in Go | y |
| A2 — Token format regex | `^rb_[A-Za-z0-9_-]{43}$` (46 chars total) | Derived from `ApiKeyTokenService`: `rb_` + `base64url(randomBytes(32))` = 43 url-safe chars; verified empirically | y (derived) |
| A3 — Header handling | Token used **as-is**, no trimming; surrounding whitespace fails the regex → `401` | Simplest; exact-match avoids ambiguity about what a "valid" token string is | y |
| A4 — Stale local artifacts | Old `WithValidAPIKey` middleware + `GetCustomerByApiKey` are **replaced**; dead artifacts are **removed** (`pkg/crypto` — already zero importers; now-orphaned queries); local `customers`/`api_keys` tables removed **iff** no remaining refs, else **retained + documented** (an FK from the optimization tables may force retention) | User asked to clear what ends up unused; cleanup is now in scope (KEYVAL-17–19) | y |
| A5 — Usage-update transport | A **dedicated** lightweight gRPC RPC (e.g. `RecordUsage`) rather than a side-effect of `Validate` | Keeps `Validate` side-effect-free and makes the async path independently testable; design finalizes | y |
| A6 — Validate timeout bound | Broker applies a **bounded per-call timeout**; exceeding it is treated as unreachable → `503`. Exact value chosen in design (~200–500ms) | Fail-closed requires a definite deadline; precise value is a tuning detail | n |
| A7 — Observability level | Validation outcomes emitted as **structured logs** (allow/deny + reason code); OTel metrics/spans deferred | Most broker OTel is currently commented-out scaffolding; logs are the minimum bar | n |
| A8 — gRPC channel security | Design decides (in-cluster plaintext or mesh/mTLS) | Deployment-topology dependent; out of behavioral scope | n |

**Open questions:** none — all resolved or logged above. A1, A3, A4, A5 confirmed by the user (2026-07-14); A4 was upgraded to an in-scope conditional cleanup (KEYVAL-17–19).

---

## User Stories

### P1: Gate optimization requests on a valid API key ⭐ MVP

**User Story**: As the platform, I want the broker to reject any optimization request that doesn't carry a valid, active RouteBastion API key, so that only authorized customers (ESSs) consume the optimization runtime.

**Why P1**: This is the entire point of the feature — an authenticated runtime. Without it, the optimization API is open.

**Acceptance Criteria**:

1. WHEN a request to a protected optimization route arrives with no `RouteBastion-API-Key` header or an empty value THEN the broker SHALL respond `401` and SHALL NOT call admin-api. *(KEYVAL-01)*
2. WHEN the header value does not match `^rb_[A-Za-z0-9_-]{43}$` THEN the broker SHALL respond `401` locally and SHALL NOT call admin-api. *(KEYVAL-02)*
3. WHEN a well-formed token is presented that admin-api reports as **active** THEN the broker SHALL allow the request to proceed to the handler. *(KEYVAL-03)*
4. WHEN a well-formed token is presented that admin-api reports as **revoked** THEN the broker SHALL respond `401`. *(KEYVAL-04)*
5. WHEN a well-formed token is presented that admin-api reports as **not found** THEN the broker SHALL respond `401`. *(KEYVAL-05)*
6. WHEN a token is invalid for either reason (revoked or not found) THEN the broker SHALL return an **identical** `401` body (no distinction leaked between the two). *(KEYVAL-06)*
7. WHEN the broker cannot obtain a validation result (admin-api unreachable, RPC error, or the call exceeds its timeout) THEN the broker SHALL **fail closed** and respond `503`. *(KEYVAL-07)*

**Independent Test**: Hit `/v1/optimizations/sync` once per token category (missing, malformed, active, revoked, not-found, authority-down) and assert `401`/`200`/`503` accordingly.

---

### P1: Expose the identity of the validated caller

**User Story**: As a downstream optimization handler, I want the validated customer identity on the request context, so that optimizations are scoped to the calling customer.

**Why P1**: Downstream handlers must know *who* is calling; a bare allow/deny gate leaves the runtime unable to attribute work.

**Acceptance Criteria**:

1. WHEN validation succeeds THEN the broker SHALL place the resolved `customerId` and `apiKeyId` into the Gin request context, accessible to downstream handlers. *(KEYVAL-08)*
2. WHEN validation fails (any failure path) THEN no identity SHALL be attached and the protected handler SHALL NOT execute. *(KEYVAL-09)*

**Independent Test**: With a valid key, a probe handler reads `customerId`/`apiKeyId` from context and echoes them; assert they match the seeded key's owner. With an invalid key, assert the probe handler never runs.

---

### P1: `Validate` gRPC contract on admin-api (hybrid server)

**User Story**: As the broker, I want admin-api to expose a gRPC `Validate` RPC over its existing service, so I can verify keys against the single owner.

**Why P1**: No validation surface exists on admin-api today. The broker cannot authenticate without it; it is the other half of the vertical slice.

**Acceptance Criteria**:

1. WHEN admin-api's `Validate` RPC receives a token THEN it SHALL compute `sha256(token)`, look up the `api_keys` row by `key_hash`, and return one of `ACTIVE` (with `customerId` + `apiKeyId`), `REVOKED`, or `NOT_FOUND`. *(KEYVAL-10)*
2. WHEN the matched row has a non-null `revokedAt` THEN the RPC SHALL return `REVOKED` (never `ACTIVE`). *(KEYVAL-10)*
3. WHEN no row matches the hash THEN the RPC SHALL return `NOT_FOUND`. *(KEYVAL-10)*
4. WHEN admin-api starts THEN it SHALL run as a hybrid server exposing **both** the existing HTTP API and the new gRPC service. *(KEYVAL-11)*

**Independent Test**: Call the `Validate` RPC directly (gRPC client / test harness) with an active, a revoked, and an unknown token; assert the returned status enum and identity fields.

---

### P1: Apply the guard to optimization routes only

**User Story**: As an operator, I want validation enforced on the optimization runtime but not on health/introspection, so the platform stays observable while being secured.

**Why P1**: Enforcement scope is part of "the runtime is authenticated" — over-scoping would break health checks.

**Acceptance Criteria**:

1. WHEN a request hits a protected optimization route (`/v1/optimizations/*`) THEN the validation middleware SHALL run before the handler. *(KEYVAL-12)*
2. WHEN a request hits `GET /health` THEN it SHALL remain public (no validation, no key required). *(KEYVAL-12)*
3. WHEN the feature ships THEN an E2E suite SHALL cover the happy path and every failure path (missing, malformed, revoked, not-found, authority-down). *(KEYVAL-13)*

**Independent Test**: `GET /health` returns `200` with no key; `/v1/optimizations/sync` requires one. The E2E suite runs green.

---

### P2: Best-effort usage tracking (`lastUsedAt`)

**User Story**: As a platform operator, I want each successful validation to update the key's `lastUsedAt`, so I can see when keys are actively used — without slowing the request.

**Why P2**: Valuable for operations, but the allow/deny decision (P1) is correct and demoable without it. It is separable and independently testable.

**Acceptance Criteria**:

1. WHEN validation succeeds THEN the broker SHALL dispatch a **non-blocking background job** to record usage, and SHALL NOT block the request/response on its completion. *(KEYVAL-14)*
2. WHEN the usage-update job fails THEN the broker SHALL log the failure and SHALL NOT alter the request outcome (best-effort). *(KEYVAL-15)*
3. WHEN admin-api receives a usage record for a key THEN it SHALL set that key's `lastUsedAt` to the current time. *(KEYVAL-16)*

**Independent Test**: After a successful request, poll admin-api and assert the key's `lastUsedAt` advanced; separately, assert request latency is not gated on the usage call (e.g. usage endpoint stalled → request still returns promptly).

---

### P2: Retire dead local key-validation artifacts

**User Story**: As a maintainer, I want the now-dead local key-validation code and schema removed once the gRPC path is live, so the broker doesn't carry orphaned, misleading auth code.

**Why P2**: Cleanup that depends on P1 being wired first ("if not used in the end"). Reduces confusion and attack surface, but the feature is functional without it.

**Acceptance Criteria**:

1. WHEN the new gRPC validation path is in place THEN the old `WithValidAPIKey` middleware and the `GetCustomerByApiKey` query SHALL be removed. *(KEYVAL-17)*
2. WHEN `pkg/crypto` (AES `APIKeyComparer`/`APIKeyGenerator`) has no remaining references THEN it SHALL be removed (confirmed today: zero importers). *(KEYVAL-18)*
3. WHEN the broker's local `customers`/`api_keys` tables and their queries have no remaining references after the change THEN they SHALL be removed via a paired down/up migration; IF a reference remains (e.g. an FK from the optimization tables) THEN the table SHALL be retained and the retained reference documented in the design. *(KEYVAL-19)*

**Independent Test**: `grep`/build shows no references to the removed symbols; `go build` + `go vet` pass; any migration applies cleanly on a fresh DB.

---

## Edge Cases

- WHEN the header value is present but extremely long / clearly non-conforming THEN the regex pre-check SHALL reject it `401` with no gRPC call. *(KEYVAL-02)*
- WHEN the token has leading/trailing whitespace THEN it fails the regex → `401` (tokens are matched as-is per A3). *(KEYVAL-02)*
- WHEN the gRPC call is slow but completes under the timeout THEN the request SHALL proceed on the returned status (no premature `503`). *(KEYVAL-07)*
- WHEN many concurrent requests present the same key THEN each SHALL be validated independently with no shared mutable state (no interference). *(KEYVAL-03)*
- WHEN a key is revoked in admin-api THEN the very next broker request with that key SHALL be rejected `401` (no caching → immediate). *(KEYVAL-04)*

---

## Requirement Traceability

| Requirement ID | Story | Phase | Status |
| -------------- | ----- | ----- | ------ |
| KEYVAL-01 | P1: Gate requests | Execute | ✅ Verified |
| KEYVAL-02 | P1: Gate requests | Execute | ✅ Verified |
| KEYVAL-03 | P1: Gate requests | Execute | ✅ Verified |
| KEYVAL-04 | P1: Gate requests | Execute | ✅ Verified |
| KEYVAL-05 | P1: Gate requests | Execute | ✅ Verified |
| KEYVAL-06 | P1: Gate requests | Execute | ✅ Verified |
| KEYVAL-07 | P1: Gate requests | Execute | ✅ Verified |
| KEYVAL-08 | P1: Expose identity | Execute | ✅ Verified |
| KEYVAL-09 | P1: Expose identity | Execute | ✅ Verified |
| KEYVAL-10 | P1: Validate contract | Execute | ✅ Verified |
| KEYVAL-11 | P1: Validate contract | Execute | ✅ Verified |
| KEYVAL-12 | P1: Guard scope | Execute | ✅ Verified |
| KEYVAL-13 | P1: Guard scope | Execute | ✅ Verified |
| KEYVAL-14 | P2: Usage tracking | Execute | ✅ Verified |
| KEYVAL-15 | P2: Usage tracking | Execute | ⚠️ Verified (spec-precision gap — see validation.md) |
| KEYVAL-16 | P2: Usage tracking | Execute | ✅ Verified |
| KEYVAL-17 | P2: Retire dead artifacts | Execute | ✅ Verified |
| KEYVAL-18 | P2: Retire dead artifacts | Execute | ✅ Verified |
| KEYVAL-19 | P2: Retire dead artifacts | Execute | ✅ Verified |

**ID format:** `KEYVAL-[NUMBER]`

**Status values:** Pending → In Design → In Tasks → Implementing → Verified

**Coverage:** 19 total, 19 mapped to tasks, 0 unmapped. Verified by independent Verifier 2026-07-16 — see `.specs/features/broker-api-key-validation/validation.md` (18/19 fully matched spec-defined outcomes; 1 spec-precision gap on KEYVAL-15's logging sub-clause).

---

## Success Criteria

How we know the feature is successful:

- [ ] No optimization request proceeds without an active key (all P1 failure paths return `401`/`503`).
- [ ] E2E suite covers happy + 5 failure categories and runs green.
- [ ] A revoked key is rejected on its next use (immediate, no cache).
- [ ] Request latency is dominated by a single `Validate` round-trip; usage tracking adds ~0 to request latency (async, best-effort).
- [ ] When admin-api is down, the broker returns `503` and never admits unverified traffic.
