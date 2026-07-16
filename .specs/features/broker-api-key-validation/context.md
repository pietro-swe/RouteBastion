# Broker API Key Validation Context

**Gathered:** 2026-07-14
**Spec:** `.specs/features/broker-api-key-validation/spec.md`
**Status:** Ready for design

---

## Feature Boundary

The broker authenticates every request to its optimization runtime (`/v1/optimizations/*`) by validating the `RouteBastion-API-Key` header against `admin-api` (the single owner of API keys) over **gRPC**. It rejects malformed, non-existent, and revoked tokens, attaches the caller's identity on success, and records usage without adding synchronous latency. Health/introspection stays public. E2E tests cover happy + failure paths.

---

## Implementation Decisions

### Transport — how the broker reaches the authority

- **gRPC `Validate` RPC** to admin-api (chosen over REST and over local DB replication).
- This is net-new infra: a shared `.proto`, codegen for **Go** (broker client) and **TypeScript** (admin-api server), admin-api becomes a **hybrid HTTP + gRPC** server, broker gets a gRPC client.
- Sits behind a broker-side validator interface, so the transport is swappable later without touching the middleware.

### Caching

- **Deferred.** The broker validates against admin-api on **every** request. No Redis caching in this feature. Consequence (desirable): revocation is effective immediately, with no staleness window. Caching is explicitly a later perf feature.

### On successful validation

- **Attach identity:** `customerId` + `apiKeyId` go into the Gin request context for downstream handlers.
- **Record usage (`lastUsedAt`):** best-effort and **asynchronous** — dispatch a background job (goroutine / non-blocking dispatch). The request must **not** wait on a synchronous write. Failures are logged only and never affect the request outcome.

### Failure mode when the authority is unreachable

- **Fail closed → `503`.** If admin-api is unreachable, errors, or the call exceeds its timeout, reject with `503` (Service Unavailable, retryable). Never admit unverified traffic. `503` (not `401`) is used specifically so the caller can distinguish "validator temporarily down" from "bad key."

### Local pre-check (stated requirement, not a gray area)

- Before any gRPC call, the middleware rejects tokens that don't match `^rb_[A-Za-z0-9_-]{43}$` (the exact format produced by admin-api's `ApiKeyTokenService`). Cheap, avoids network calls on obvious garbage.

### Agent's Discretion

- Exact gRPC timeout value (A6, ~200–500ms) and channel security (A8, in-cluster plaintext vs mesh/mTLS) — design/deployment call.
- Whether usage recording is a dedicated `RecordUsage` RPC or another mechanism (A5) — leaning dedicated RPC to keep `Validate` side-effect-free.
- Observability depth (A7) — structured logs of validation outcomes at minimum; metrics/spans optional.

### Resolved gray areas → confirmed (2026-07-14)

- **A1** — send plaintext token; admin-api hashes. ✅ confirmed.
- **A3** — token used as-is, no trim. ✅ confirmed.
- **A4** — replace old middleware AND **clear dead artifacts if unused in the end**. ✅ confirmed + upgraded to in-scope cleanup (KEYVAL-17–19). Grounding done: `pkg/crypto` has zero importers (dead); `GetCustomerByApiKey` is used only by the old middleware (dead once replaced); local `customers`/`api_keys` **tables** are removed only if no remaining refs — an FK from the optimization tables may force retention (design decides).
- **A5** — dedicated `RecordUsage` RPC (not a `Validate` side-effect). ✅ confirmed.

---

## Specific References

- Token generator (source of truth for format): `apps/admin-api/src/modules/api-keys/api-key-token.ts` — `rb_` + `base64url(randomBytes(32))`, stored as `sha256` hex.
- Key table: `apps/admin-api/src/modules/infra/database/drizzle/tables/api-keys.ts` — `key_hash` (unique), `revoked_at` (nullable = revocation), `last_used_at`, `customer_id`.
- Broker middleware to replace: `apps/broker/pkg/middlewares/with_api_key.go` (header `RouteBastion-API-Key`).
- Shared contracts / TS gRPC home: `apps/packages/contracts` (`@route-bastion/contracts`).
- Broker Go module: `github.com/pietro-swe/RouteBastion/apps/broker`.
- gRPC server reference for admin-api (NestJS): memory `[[nestjs-grpc-docs]]`.

---

## Deferred Ideas

- Redis caching of validation results (perf) — see Out of Scope.
- Redesigning how the broker scopes optimizations to a customer / the local customer-record model (only *dead* key artifacts are cleaned up here — see KEYVAL-17–19).
- Per-key scopes/permissions and key rotation.
