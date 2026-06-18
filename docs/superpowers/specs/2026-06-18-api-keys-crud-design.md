# API Keys CRUD — Admin API + Admin UI (Spec 1)

Status: approved (2026-06-18)

## Context

RouteBastion already has complete **Admins** and **Customers** CRUDs (NestJS API + Vue UI) that
established the monorepo's conventions. The `api_keys` table already exists in the Drizzle schema
(`apps/admin-api/.../drizzle/tables/api-keys.ts`) and in migration `0000_init.sql`, but no
application layer exists for it.

Goal: ship an **API Keys** CRUD nested under each customer, so an admin can create (revealing the
secret once), list, rename and revoke a customer's API keys.

API keys are **secret credentials**, not ordinary records. That drives every decision below:
the plaintext token is shown once at creation and never stored; the database holds only a one-way
hash; "delete" means revoke; and listing shows non-secret metadata only.

### Scope split (why this is Spec 1)

The Admin API becomes the **single owner** of API keys. The broker keeps a **validation-only**
responsibility, but the broker (`route_bastion` DB) and the Admin API (`route_bastion_admin` DB)
run on **physically separate Postgres instances**, so the broker cannot read keys the Admin API
writes. The chosen bridge is the broker calling the Admin API over **gRPC** (single source of truth,
broker caches results in its existing Redis). That gRPC integration is **net-new infrastructure**
(no `.proto`, no gRPC code in the repo today) and is **out of scope here** — it is **Spec 2**.

This spec (Spec 1) delivers the CRUD on Admin API + UI, designed **gRPC-aware**: the stored
`key_hash` is exactly the value Spec 2's `Validate` RPC will look up.

**Spec 2 (future, not built here):** shared `.proto`, codegen for Go + TS, Admin API as a hybrid
HTTP+gRPC server exposing `Validate`, broker as gRPC client with Redis caching, and the broker
middleware swap. Reference for the NestJS gRPC server: https://docs.nestjs.com/microservices/grpc.

### Decisions

- **Token + SHA-256** — the Admin API generates an opaque high-entropy token, returns it **once**,
  and stores only `sha256(token)`. A DB compromise does not expose usable keys. This replaces the
  legacy broker scheme, where `key_hash` stored a reversible AES-GCM ciphertext that equalled the
  bearer credential.
- **Nested under customer** — keys always belong to a customer (FK `customer_id`, active-keys index
  `(customer_id, created_at desc)`). Routes are nested; listing is always customer-scoped.
- **Editable name + last4** — a `name` label makes keys distinguishable (and provides the "U" in
  CRUD); `last4` is a non-secret display hint so the list can render `rb_…UZ2`. **No** expiration.
- **Revoke (soft), revoked stay visible** — `DELETE` sets `revoked_at`; the key stops validating but
  remains in the list with a "Revogada" badge for audit. No physical delete.

### Out of scope

gRPC/broker changes (Spec 2), key expiration, rotate (create+revoke shortcut), per-key search,
and environment prefixes (live/test).

## Conventions reused (do not reinvent)

- API: `Controller → Service (returns Result<Err, T>, no throw) → abstract Repository + Drizzle impl`.
- Cursor keyset pagination (10/page, `createdAt DESC, id DESC`), as in `customers/cursor.ts`.
- DTOs via `createZodDto(<schema from @route-bastion/contracts>)`; global Zod pipe/interceptor/filter.
- Exceptions `NotFoundException` → 404, Zod → 422.
- UI: per-feature module (`views/`, `components/`, `services/`, `stores/`, `form.ts`), `ky` client,
  PrimeVue + Zod, hardcoded PT-BR strings, Pinia store with `cursorStack` + `refetch()` after mutations.

## Token + hashing scheme

A small isolated, tested helper (`api-key-token.ts`, Node `crypto`):

- `generate()` → `{ token, keyHash, last4 }`.
- `token` = `"rb_"` + `base64url(randomBytes(32))` (~43 chars). Fixed prefix `rb_`, no environment segment.
- `keyHash` = `sha256(token)` as 64-char hex. The plaintext token is **never** persisted.
- `last4` = last 4 chars of `token` (non-secret), stored for list display.
- Test `api-key-token.spec.ts`: prefix shape, hash is deterministic for a token, hash ≠ token,
  `last4` matches the token tail, two `generate()` calls differ.

## Part 0 — Shared contracts (`apps/packages/contracts`)

New `src/api-keys.ts` + `export * from "./api-keys.js"` in `src/index.ts`.

- `createApiKeyInputSchema` `{ name: string.min(1) }`.
- `updateApiKeyInputSchema` `{ name: string.min(1) }`.
- `apiKeyOutputSchema` (list item) `{ id, name, last4, status: "active" | "revoked", lastUsedAt,
  revokedAt, createdAt }`.
- `createApiKeyOutputSchema` (reveal-once) `{ id, name, last4, secret, createdAt }`.
- `listApiKeysQuerySchema` `{ cursor? }`.
- `listApiKeysOutputSchema` `{ customer: { id, name }, items, nextCursor }` — the `customer` mini-object
  lets the UI show the customer name on the keys page (and on a hard refresh) without adding a
  `GET /customers/:id` endpoint.
- Test `api-keys.spec.ts`: valid input, empty name rejected, `status` enum, output shapes.

## Part 1 — Migration: api_keys columns

In `…/drizzle/tables/api-keys.ts` add:

- `name: text("name").notNull()`.
- `last4: text("last4").notNull()`.
- `modifiedAt: timestamp("modified_at", { mode: "date" }).default(sql\`NULL\`).$type<Date | null>()`
  (consistency with `customers`/`admins`; set on rename).

Keep `keyHash` as `.notNull().unique()` — it now stores the `sha256` hex (a sha256 collision is
negligible). Keep `revokedAt`, `lastUsedAt`, `createdAt`, the FK to `customers`, and both existing
indexes (`idx_api_keys_customer_id` and the partial active index on
`(customer_id, created_at desc) WHERE revoked_at IS NULL`).

Generate the migration with `pnpm drizzle-kit generate`.

## Part 2 — API Keys module (Admin API)

New `apps/admin-api/src/modules/api-keys/` mirroring `modules/customers/`:

- `@types/index.ts` — `ApiKey`, `CreateApiKeyData`, `UpdateApiKeyData`, `ApiKeysCursor`,
  `ListApiKeysParams/Result`.
- `cursor.ts` + `cursor.spec.ts` — base64url codec for `{ createdAt, id }` (direct copy).
- `api-key-token.ts` + `api-key-token.spec.ts` — the token/hash helper described above.
- `inputs/{create,update,list-query}.ts`, `outputs/{api-key,create,list}.ts` —
  `class … extends createZodDto(<schema>)`.
- `api-keys.repository.ts` (abstract) — `getByID`, `list`, `create`, `updateName`, `revoke`
  (api-key data only). Customer existence/name comes from the injected `CustomersRepository`.
- `api-keys.service.ts` (injects `ApiKeysRepository` + `CustomersRepository`):
  - `create(customerId, { name })` — `CustomersRepository.getByID` → 404 if missing/soft-deleted;
    generate token, persist `{ customerId, name, keyHash, last4 }`, return `createApiKeyOutput`
    **with the plaintext secret (only here)**.
  - `update(customerId, id, { name })` — 404 if customer or key missing; set `name`, `modifiedAt = now()`.
    A revoked key's name **can** be edited (metadata only).
  - `revoke(customerId, id)` — 404 if customer/key missing **or already revoked**; set `revokedAt = now()`.
  - `list(customerId, { cursor })` — `CustomersRepository.getByID` → 404 if missing (also supplies the
    `customer { id, name }` envelope); cursor keyset, **includes revoked keys**, `status` derived
    (`revokedAt ? "revoked" : "active"`).
- `api-keys.controller.ts` (`@Controller("customers/:customerId/api-keys")`, `@ApiTags("api-keys")`):
  `POST` 201/404/422, `GET` 200/404, `PUT :id` 200/404, `DELETE :id` 204/404.
- `api-keys.module.ts` — imports `DatabaseModule`, provides `ApiKeysService`, controller
  `ApiKeysController`.
- `api-keys.service.spec.ts` — unit with mocked repo (secret returned once, derived status, 404 paths).

Infra:

- `…/drizzle/repositories/drizzle-api-keys.repository.ts` — keyset `(desc createdAt, desc id)` filtered
  by `customer_id` with `limit+1`; `getByID` scoped by `customerId`; `revoke` sets `revoked_at = now()`.
  No customers join — existence and name come from `CustomersRepository`.
- Register `{ provide: ApiKeysRepository, useClass: DrizzleApiKeysRepository }` in `DatabaseModule`
  (and export it). `DatabaseModule` already provides/exports `CustomersRepository`, which
  `ApiKeysModule` consumes via `imports: [DatabaseModule]`.
- `app.module.ts` — add `ApiKeysModule`.
- `test/api-keys.e2e-spec.ts` — create 201 (secret present, hash not), invalid name 422, customer
  missing 404, list includes active+revoked with derived status and `customer` envelope, cursor (10),
  rename 200/404, revoke 204 + key shows as revoked in list + revoke-again 404, and a created key's
  `keyHash` is the sha256 of the returned secret.

## Part 3 — API Keys module (Admin UI)

New `apps/admin-ui/src/modules/api-keys/` mirroring `modules/customers/`. Entry point: a **"Chaves de
API"** action per row in `CustomersView.vue` → router `ApiKeys: "/dashboard/customers/:customerId/api-keys"`
(lazy route).

- `services/api-keys.service.ts` — `list/create/update/revoke`, all scoped by `customerId`.
- `stores/api-keys.store.ts` — copy of the customers store; holds the active `customerId`,
  `cursorStack`, `refetch()` after mutations.
- `form.ts` — `apiKeyFormSchema` from `createApiKeyInputSchema` (just `name`).
- `views/ApiKeysView.vue` — header with the customer name; DataTable columns: **Nome**,
  **Chave** (`rb_…{last4}`), **Status** (badge "ativo"/"Revogada"), **Último uso**, **Criada em**,
  **Ações** (Editar nome, Revogar); "Criar chave" button; empty state; prev/next pagination.
- `components/ApiKeyFormDialog.vue` — create/edit name (`InputText`).
- `components/RevealApiKeyDialog.vue` — **new pattern**: after a successful create, show the full
  `secret` once with a copy button and a warning ("não será exibida novamente"); on close, `refetch()`.
- `components/RevokeApiKeyDialog.vue` — confirmation showing the key `name` + `…{last4}`.
- `shared/format/api-key.ts` — `formatApiKey(last4)` → `rb_…{last4}`.
- Sidebar/nav: reached from the customers list (no standalone sidebar item).
- Specs mirroring customers (form, service, store, view, components), including a test that the reveal
  dialog shows the secret and the list never does.

## Verification

- `pnpm install`; build contracts before API/UI.
- API: `pnpm --filter admin-api test` (unit) and `pnpm --filter admin-api test:e2e` (Docker +
  `DATABASE_URL`); apply the migration.
- UI: `pnpm --filter admin-ui test`; run API + UI and exercise create → reveal → list → rename →
  revoke; confirm the secret is shown **only once**, a revoked key shows the "Revogada" badge and
  is excluded from the active set, and the list renders `rb_…{last4}` only (never the secret).
- Biome lint/format in both apps.
