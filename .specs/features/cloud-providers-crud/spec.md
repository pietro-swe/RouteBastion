# Cloud Providers CRUD Specification

## Problem Statement

RouteBastion brokers vehicle-routing requests across multiple external VRP ("Cloud") providers, but administrators have no way to register or manage those providers or the data the broker needs about them (how to reach each provider, whether it supports async operation, and its request limits). Today that data only exists as empty tables from the ERD. This feature gives administrators a UI + API to manage Cloud Providers as the source of truth in `admin-api`.

## Goals

- [ ] Administrators can create, list/search, edit, and soft-delete a **Cloud Provider aggregate** (core + access methods + features + constraints) through the Admin UI, backed by `admin-api` REST endpoints.
- [ ] The `communication_method` PG enum is replaced by a **`communication_methods` lookup table**, queryable over an endpoint so the UI select is populated from data instead of hardcoded values.
- [ ] Every aggregate write is **atomic** — a provider is never persisted in a partial state.
- [ ] Provider names are **unique among active providers**, and a name freed by soft-delete becomes reusable.
- [ ] Happy-path **and** non-happy-path behavior is covered by tests: `admin-api` unit + e2e, `admin-ui` component.

## Existing State (givens)

- The four `provider*` tables already exist (migration `0000_init.sql`) with FKs + `provider_id` indexes: `providers`, `provider_access_methods`, `provider_features`, `provider_constraints`. The PG enum `communication_method` = `http | protocol_buffers` — **this feature replaces it with a lookup table** (see below).
- All four `provider*` tables are **empty**, so schema changes need no data backfill.
- The PG enum is referenced in exactly two admin-api files (`drizzle/enums/enums.ts`, `drizzle/tables/provider-access-methods.ts`) — nothing in contracts or admin-ui consumes it yet.
- The **broker keeps its own separate `communication_method` PG enum** in its own database (`apps/broker/sql/schema.sql`). Different databases, so nothing breaks — but the two representations must stay value-compatible.
- There is **no** `providers` module, contract, or UI yet, and **no unique index on `providers.name`** — this feature adds the module, contract, UI, and migrations for (a) the partial unique index (`name WHERE deleted_at IS NULL`) and (b) the `communication_methods` lookup table.
- The `customers` module is the reference pattern to mirror end-to-end (layering, cursor helper, `Result` tuple, `nestjs-zod` `ZodResponse`, FormDialog + DeleteDialog + View + store + service).

## Out of Scope

Explicitly excluded. Documented to prevent scope creep.

| Feature | Reason |
| ------- | ------ |
| admin-api → Redis cache population | Separate later feature; the broker reads providers from Redis directly (ARCHITECTURE.md). |
| Broker-side reads / ESS available-providers endpoint | The **broker** exposes providers to ESS (broker README **FR09**), not admin-api. |
| Provider restore / un-delete | Not requested; soft-delete is terminal within this scope. |
| Enable/disable flag distinct from soft-delete | No such column in the ERD; "available" = not soft-deleted. |
| Audit history / change log | Not requested. |
| Per-provider rate limits | Global `@nestjs/throttler` (AD-003) already applies. |

---

## Assumptions & Open Questions

Every ambiguity is resolved or recorded here — nothing is left silently unclear.

| Assumption / decision | Chosen default | Rationale | Confirmed? |
| --------------------- | -------------- | --------- | ---------- |
| Provider name validation | Required, trimmed, min length 1, no explicit max | Mirrors customers `z.string().min(1)` | n |
| Access-method `url` validation | Required, trimmed, non-empty, must parse as a URL; scheme-**permissive** (accepts non-http targets for `protocol_buffers`); max 2048 chars | A real endpoint is needed; protobuf targets aren't http(s) | n |
| `maxWaypointsPerRequest` validation | Integer ≥ 1; upper bound = PG `integer` range, not app-capped | Must be a usable positive limit | n |
| Duplicate access methods within one provider | Reject identical `(communicationMethodId, url)` pairs; allow same `communicationMethodId` with different URLs | Redundant identical endpoints add nothing; multiple endpoints per method is legitimate | n |
| `communication_methods` key | `id` is a **non-incremental integer** assigned explicitly by the seed migration (no `serial`/`identity`); no `code` column; `label` holds the display text | Decisão do usuário. Stable ids survive re-seeding and are safe to reference from the broker later. | y (decisão do usuário) |
| Wire shape for access-method method | `communicationMethodId: number` replaces `communicationMethod: "http"` | **Consequence** of dropping the `code` column: `label` is display text and unstable, so the integer `id` is the only stable identifier available to the API. | y (derivado da decisão acima) |
| `communicationMethodId` validation | `z.int().positive()` in contracts + server-side check that the id exists in `communication_methods` → **400** for unknown ids. No `z.enum()` hardcoded anywhere. | Decisão do usuário: adicionar um método novo deve ser um `INSERT`, sem republicar contracts nem rebuildar os apps. | y (decisão do usuário) |
| Lookup endpoint placement | Nested: `GET /providers/communication-methods` | Decisão do usuário. Declared before any `:id` GET route to avoid future capture. | y (decisão do usuário) |
| Lookup output shape | `{ id, label }` only; provider outputs carry `communicationMethodId` (no join for the label) | UI caches the lookup list and maps id → label client-side; keeps list reads free of an extra join | n |
| Seeding the lookup table | Rows are inserted **by the migration itself** (`INSERT … ON CONFLICT DO NOTHING`), not by a seed script | Forced: `test/e2e/global-setup.ts` only runs `migrate()` — a separate seed step would leave every e2e run with an empty lookup table | y (restrição técnica) |
| Provider soft-delete & sub-rows | Sets `providers.deleted_at` only; access-method/feature/constraint rows left as-is | All reads filter by `providers.deleted_at`; features/constraints have no `deleted_at` and are unreachable via an inactive provider | n |
| Concurrency | Last-write-wins; no optimistic locking. DB partial-unique index guards duplicate active names under races | Mirrors customers; low-contention back-office | n |
| List payload shape | List returns **full provider aggregates** per item (no separate `GET /:id`); edit dialog prefills from the row | Mirrors customers UX; low provider volume | y (confirmado na Design) |
| `modified_at` | Set on update; `null` until first update | Mirrors customers | n |
| Auth | Providers routes require JWT via the global guard (AD-005/008); **not** `@Public`; throttled by the global throttler (AD-003) | Back-office resource | y (per AD) |

**Open questions:** none — all resolved or logged above.

---

## User Stories

### P1: Register a Cloud Provider ⭐ MVP

**User Story**: As an administrator, I want to register a Cloud Provider with its access methods, async-support flag, and max-waypoints limit, so that RouteBastion has the data it needs to broker to that provider.

**Why P1**: Without create there is no data; it is the foundation of the aggregate and the whole feature.

**Acceptance Criteria**:

1. **(PROV-01)** WHEN an admin submits a valid provider — `name`, ≥1 access method each with a `communicationMethodId` that exists in `communication_methods` and a valid `url`, `supportsAsyncOperations`, and `maxWaypointsPerRequest` — THEN the system SHALL persist the provider row plus all sub-entities in a **single transaction** and return **201** with the full aggregate (`id`, `name`, `accessMethods[]` with ids, `supportsAsyncOperations`, `maxWaypointsPerRequest`, `createdAt`, `modifiedAt: null`).
2. **(PROV-02)** WHEN the submitted `name` matches an existing **non-deleted** provider THEN the system SHALL reject with **409** and persist nothing.
3. **(PROV-03)** WHEN the submission has **zero** access methods THEN the system SHALL reject with **422** (≥1 required) and persist nothing.
4. **(PROV-04)** WHEN an access method has an empty/invalid `url`, or a `communicationMethodId` that is missing/non-integer/non-positive, THEN the system SHALL reject with **422** and persist nothing.
5. **(PROV-05)** WHEN `maxWaypointsPerRequest` is missing, `< 1`, or non-integer, or `supportsAsyncOperations` is missing/non-boolean, or `name` is blank THEN the system SHALL reject with **422** and persist nothing.

> **Status code note (corrected 2026-08-17):** PROV-03/04/05/12 are schema-shape violations caught by the global `ZodValidationPipe` before the request reaches the service. This codebase's `ZodExceptionFilter` (`zod-exception.filter.ts`) has always mapped `ZodValidationException` to **422 Unprocessable Entity** — confirmed by existing precedent in `customers`, `admins`, `api-keys`, and `set-password` e2e suites, all asserting 422. The original spec/design draft assumed 400 without checking this. **400 is reserved for the service-thrown `ValidationException`** (PROV-24 — a well-formed but nonexistent `communicationMethodId`, discovered only after the pipe passes), which the controller maps to `BadRequestException` explicitly. Changing the global filter to 400 everywhere was considered and rejected: it would touch 4 already-shipped, already-tested modules outside this feature's scope for no functional gain.
6. **(PROV-06)** WHEN any part of the aggregate write fails THEN the system SHALL **roll back the entire create** — no provider, access-method, feature, or constraint row is left behind.

**Independent Test**: In the UI, open "New provider", add a name + two access methods + async toggle + waypoints, save, and see it appear in the list; repeat with a duplicate name / zero methods / waypoints 0 and see field errors + no row created.

---

### P1: Browse & search Cloud Providers ⭐ MVP

**User Story**: As an administrator, I want to see all active Cloud Providers with their attributes and search by name, so that I can review and find providers.

**Why P1**: Admins must be able to see what exists; it is the read half of the vertical slice.

**Acceptance Criteria**:

1. **(PROV-07)** WHEN an admin lists providers THEN the system SHALL return **only non-deleted** providers, **cursor-paginated**, each item carrying its full aggregate (`accessMethods[]`, `supportsAsyncOperations`, `maxWaypointsPerRequest`, `createdAt`), with a `nextCursor` (or `null`).
2. **(PROV-08)** WHEN an admin searches by name THEN the system SHALL return only non-deleted providers whose `name` matches the search term.
3. **(PROV-09)** WHEN no providers match (or none exist) THEN the system SHALL return an empty `items` list with `nextCursor: null`, and the UI SHALL show an empty state.

**Independent Test**: Create three providers, load the list, confirm all three show with their attributes; type part of one name and confirm filtering; soft-delete one and confirm it disappears.

---

### P1: Edit a Cloud Provider ⭐ MVP

**User Story**: As an administrator, I want to edit a provider's name, access methods, async flag, and max-waypoints, so that I can keep provider data current.

**Why P1**: Provider data changes over time; editing (incl. adding/removing access methods) is core CRUD.

**Acceptance Criteria**:

1. **(PROV-10)** WHEN an admin submits a valid update THEN the system SHALL apply all changes in a **single transaction**: `name`, features, and constraints updated in place; access methods **diffed** (new inserted, existing updated, removed **soft-deleted**); and return **200** with the updated aggregate and a non-null `modifiedAt`.
2. **(PROV-11)** WHEN an admin removes an access method in the edit form THEN the system SHALL **soft-delete** that access-method row (retained, not hard-deleted) while the provider retains ≥1 active method.
3. **(PROV-12)** WHEN an update would leave the provider with **zero active** access methods THEN the system SHALL reject with **422** and change nothing (see status code note under PROV-03/04/05).
4. **(PROV-13)** WHEN the updated `name` collides with a **different** non-deleted provider THEN the system SHALL reject with **409** and change nothing.
5. **(PROV-14)** WHEN the target provider does not exist or is soft-deleted THEN the system SHALL return **404**.
6. **(PROV-15)** WHEN any part of the update fails THEN the system SHALL **roll back the entire update** (no partial change).

**Independent Test**: Open a provider, rename it, add one access method and remove another, save; reload and confirm the changes persisted and the removed method is gone; try renaming to another provider's name and confirm 409 + no change.

---

### P1: Remove a Cloud Provider ⭐ MVP

**User Story**: As an administrator, I want to delete a Cloud Provider, so that it is no longer listed or used.

**Why P1**: Completes CRUD; soft-delete keeps history while freeing the name.

**Acceptance Criteria**:

1. **(PROV-16)** WHEN an admin deletes a provider THEN the system SHALL set `providers.deleted_at` (soft delete), exclude it from lists, and return **204**.
2. **(PROV-17)** WHEN an admin deletes a non-existent or already soft-deleted provider THEN the system SHALL return **404**.
3. **(PROV-18)** WHEN a provider has been soft-deleted THEN its `name` SHALL be reusable to create a new provider (partial unique index on active rows only).

**Independent Test**: Delete a provider via the confirmation dialog, confirm it leaves the list; create a new provider reusing the deleted name and confirm success; call delete again on the same id and confirm 404.

---

### P1: Manage Cloud Providers from the Admin UI ⭐ MVP

**User Story**: As an administrator, I want a Providers page with list, create/edit dialog, and delete confirmation, so that I can manage providers without API tooling.

**Why P1**: The stated deliverable is a *functional UI*; this story captures the cross-cutting UI behavior that the operation stories demo through.

**Acceptance Criteria**:

1. **(PROV-19)** WHEN an admin opens the Providers page THEN the UI SHALL render a DataTable of active providers with cursor pagination and name search, plus a create action and per-row edit/delete actions; create/edit open a **modal dialog** containing the access-method **repeater** (add/remove), the async toggle, and the max-waypoints field; delete opens a **confirmation dialog**.
2. **(PROV-20)** WHEN a create/edit submission is invalid THEN the UI SHALL show **field-level errors** and keep the dialog open; WHEN a create/edit/delete succeeds THEN the UI SHALL close the dialog and reflect the change in the list.

**Independent Test**: Drive the full loop through the UI (create → appears; edit → updates; invalid submit → inline errors, dialog stays open; delete → confirmation → row gone).

---

### P1: Communication methods as queryable data ⭐ MVP

**User Story**: As an administrator, I want the communication-method options to come from a database table exposed by an endpoint, so that the provider form's select reflects the values the system actually supports without a code change.

**Why P1**: The access-method repeater cannot be built without knowing which methods exist; hardcoding them in the front-end is exactly what this replaces. It is a prerequisite of PROV-01/PROV-10.

**Acceptance Criteria**:

1. **(PROV-21)** WHEN the migration runs THEN the system SHALL create a `communication_methods` table keyed by a **non-incremental integer `id`** with a `label` column, seed it with the two values that exist today (`HTTP`, `Protocol Buffers`) using explicitly assigned ids, convert `provider_access_methods.communication_method` into an integer FK referencing it, and **drop the `communication_method` PG enum type**.
2. **(PROV-22)** WHEN the migration is re-applied against a database that already holds the seeded rows THEN the seed SHALL be **idempotent** — no duplicate rows and no error.
3. **(PROV-23)** WHEN an authenticated admin calls `GET /providers/communication-methods` THEN the system SHALL return **200** with every row as `{ id, label }`; WHEN the caller has no valid JWT THEN it SHALL return **401**.
4. **(PROV-24)** WHEN a create or update submits a `communicationMethodId` that does **not** exist in `communication_methods` THEN the system SHALL reject with **400** and persist nothing.
5. **(PROV-25)** WHEN an admin opens the provider create/edit dialog THEN the method select SHALL be populated from `GET /providers/communication-methods` — **no hardcoded option list in the front-end** — displaying `label` and submitting `id`.

**Independent Test**: Apply the migration to a fresh database and confirm the table exists with exactly two seeded rows and that the enum type is gone; re-run the migration and confirm no duplicates; call the endpoint and see both rows; open the provider dialog and confirm the select options came from the response; submit a bogus id via the API and get 400.

---

## Edge Cases

- **(PROV-04/05)** WHEN `name` is whitespace-only THEN system SHALL trim and reject as blank (**422**).
- **(PROV-01)** WHEN a provider has two access methods with the **same** `communicationMethodId` but **different** URLs THEN system SHALL accept both.
- **(PROV-04)** WHEN a submission contains two **identical** `(communicationMethodId, url)` access methods THEN system SHALL reject (**422**) as a duplicate.
- **(PROV-04)** WHEN the access method is the Protocol Buffers one with a non-http(s) `url` (e.g. `host:50051`) THEN system SHALL accept it (scheme-permissive URL validation).
- **(PROV-24)** WHEN `communicationMethodId` references a row that exists THEN system SHALL accept it regardless of how many rows the table holds — adding a third method is an `INSERT`, never a code change.
- **(PROV-21)** WHEN the migration runs against the empty `provider_access_methods` table THEN the column conversion SHALL need **no data backfill**; the FK SHALL be added only after the lookup rows are seeded.
- **(PROV-05)** WHEN `maxWaypointsPerRequest` is `0`, negative, or fractional THEN system SHALL reject (**422**); a large positive integer within PG `integer` range SHALL be accepted.
- **(PROV-02/13)** WHEN two creates race on the same active `name` THEN the DB partial-unique index SHALL reject the second (**409**).
- **(PROV-07)** WHEN the list is paginated THEN ordering SHALL be stable across pages (cursor-based, mirroring customers).

---

## Requirement Traceability

| Requirement ID | Story | Phase | Status |
| -------------- | ----- | ----- | ------ |
| PROV-01 | P1: Register | Design | In Design |
| PROV-02 | P1: Register | Design | In Design |
| PROV-03 | P1: Register | Design | In Design |
| PROV-04 | P1: Register | Design | In Design |
| PROV-05 | P1: Register | Design | In Design |
| PROV-06 | P1: Register | Design | In Design |
| PROV-07 | P1: Browse & search | Design | In Design |
| PROV-08 | P1: Browse & search | Design | In Design |
| PROV-09 | P1: Browse & search | Design | In Design |
| PROV-10 | P1: Edit | Design | In Design |
| PROV-11 | P1: Edit | Design | In Design |
| PROV-12 | P1: Edit | Design | In Design |
| PROV-13 | P1: Edit | Design | In Design |
| PROV-14 | P1: Edit | Design | In Design |
| PROV-15 | P1: Edit | Design | In Design |
| PROV-16 | P1: Remove | Design | In Design |
| PROV-17 | P1: Remove | Design | In Design |
| PROV-18 | P1: Remove | Design | In Design |
| PROV-19 | P1: Admin UI | Design | In Design |
| PROV-20 | P1: Admin UI | Design | In Design |
| PROV-21 | P1: Communication methods | Design | In Design |
| PROV-22 | P1: Communication methods | Design | In Design |
| PROV-23 | P1: Communication methods | Design | In Design |
| PROV-24 | P1: Communication methods | Design | In Design |
| PROV-25 | P1: Communication methods | Design | In Design |

**ID format:** `PROV-[NUMBER]`

**Status values:** Pending → In Design → In Tasks → Implementing → Verified

**Coverage:** 25 total, 0 mapped to tasks yet, 0 unmapped ⚠️ (mapping happens in Tasks)

---

## Success Criteria

How we know the feature is successful:

- [ ] An admin can create, list, search, edit, and soft-delete a full Cloud Provider aggregate end-to-end through the Admin UI.
- [ ] The `communication_method` PG enum no longer exists; the values live in a seeded lookup table and reach the UI select through `GET /providers/communication-methods`.
- [ ] No partial provider is ever observable — every failed write leaves the database unchanged.
- [ ] Duplicate active names are rejected (409); a name freed by soft-delete can be reused.
- [ ] Tests pass covering happy + non-happy paths: `admin-api` unit (service/repo), `admin-api` e2e (all status codes: 201/200/204/400/404/409/422), `admin-ui` component (list render, form validation errors, delete confirmation).
