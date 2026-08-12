# Cloud Providers CRUD — Context

**Gathered:** 2026-07-16
**Spec:** `.specs/features/cloud-providers-crud/spec.md`
**Status:** Ready for design

---

## Feature Boundary

Deliver **admin-api CRUD (REST) + admin-ui + tests** for the **Cloud Provider aggregate**, so administrators can register and manage the providers RouteBastion brokers to. A Cloud Provider is the `providers` row plus its **access methods** (1:N), **features** (async-support flag), and **constraints** (max waypoints/request) — all four `provider*` tables that already exist in the schema from the authoritative ERD.

**In scope:** admin-api provider CRUD over its own database; admin-ui to drive it; unit + e2e (API) + component (UI) tests for happy and non-happy paths.

**Out of scope (motivation only, separate later features):**
- admin-api → Redis cache population (the broker reads providers from Redis directly).
- Broker-side reads and **ESS transparency** exposure — per the broker's README **FR09**, the *broker* exposes the available-providers list to ESS ("External Software System"), not admin-api.

---

## Implementation Decisions

### Aggregate scope

- A Cloud Provider is the **full aggregate**: `providers` (name) + `provider_access_methods` (1:N) + `provider_features` (`supportsAsyncOperations`) + `provider_constraints` (`maxWaypointsPerRequest`).
- The top-level `constraints` and `vehicles` tables are **customer-domain** (they FK to `customers`) and are **not** part of this aggregate.

### Access methods (cardinality + form)

- **≥ 1 required** per provider. A provider can never have zero active access methods (enforced on create and update).
- Managed as an **inline add/remove repeater inside the provider create/edit modal** — saved atomically with the rest of the aggregate.
- On edit, **removing an access method soft-deletes** that row (it has its own `deleted_at`); it is retained, not hard-deleted.

### Features & constraints

- **Required, embedded.** Every provider has exactly **one** features row (`supportsAsyncOperations`, boolean) and exactly **one** constraints row (`maxWaypointsPerRequest`, integer), edited as required fields in the same modal. Matches the `notNull` columns.

### Create / update behavior

- **Single atomic DB transaction** across all four tables. Any validation/persistence failure **rolls back the entire operation** — no partial provider.
- On update: provider name + features + constraints are **updated in place**; access methods are **diffed** — new ones inserted, existing ones updated, removed ones soft-deleted.
- Delete = **soft delete** (`providers.deleted_at`). Soft-deleted providers are excluded from lists; their name becomes reusable (partial unique index on `name WHERE deleted_at IS NULL`, mirroring the customers/CNPJ convention).

### Admin-UI shape

- Reuse the **customers module pattern**: a `ProvidersView` with a **PrimeVue DataTable**, cursor pagination, and **search by name**; a **modal form dialog** for create/edit (with the access-method repeater + async toggle + max-waypoints field inside it); a **delete confirmation dialog**.
- Form validation surfaces **field-level errors** and keeps the dialog open on failure; successful writes reflect in the list.

### REST surface (mirrors customers exactly)

- `POST /providers` → 201 (full aggregate) · duplicate name → 409 · invalid body → 400
- `GET /providers` → 200 cursor-paginated list; query `cursor`, `search`
- `PUT /providers/:id` → 200 (full aggregate) · not found → 404 · duplicate name → 409 · invalid body → 400
- `DELETE /providers/:id` → 204 · not found / already-deleted → 404
- Service uses the existing `Result<Error, Value>` tuple pattern with shared `AlreadyExistsException` / `NotFoundException`; contracts in `@route-bastion/contracts`; `nestjs-zod` `ZodResponse`.

### Agent's Discretion

- **List returns full aggregates** (each item carries its access methods + flags), so the edit dialog can prefill from the row exactly like the customers dialog does — one output schema, no separate `GET /:id`. Justified by low provider volume (back-office) and the chosen "customers pattern". *Logged as a confirmable assumption in the spec — flag at confirmation if a lighter summary list + `GET /:id` is preferred.*
- Exact DataTable columns, empty-state copy, and dialog layout details left to Design/implementation within the customers-pattern envelope.

### Declined / Undiscussed Gray Areas → Assumptions

Recorded in the spec's **Assumptions & Open Questions** table with agent defaults (name/url/waypoints validation bounds, duplicate-access-method rule, concurrency = last-write-wins, sub-row handling on provider soft-delete). None were declined outright; these are lower-stakes details defaulted to convention and surfaced for sign-off.

---

## Specific References

- **Mirror the `customers` module** end-to-end (admin-api `modules/customers`, admin-ui `modules/customers`, `packages/contracts/src/customers.ts`) — same layering, cursor helper, `Result` tuple, `ZodResponse`, FormDialog + DeleteDialog + View + store + service structure.
- Soft-delete + **partial unique index** convention from `customers` table (`unique(name) WHERE deleted_at IS NULL`).
- Schema already present: `apps/admin-api/src/modules/infra/database/drizzle/tables/providers.ts` (+ `provider-access-methods`, `provider-features`, `provider-constraints`), enum `communication_method` = `http | protocol_buffers`.

---

## Deferred Ideas

- admin-api → Redis cache population so the broker can read providers directly (separate feature, analogous to `broker-api-key-validation`).
- Broker-side consumption + **ESS-facing available-providers endpoint** (broker's FR09).
- Provider un-delete / restore, provider enable/disable flag distinct from soft-delete, audit history, per-provider rate limits.
