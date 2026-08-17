# Cloud Providers CRUD Design

**Spec**: `.specs/features/cloud-providers-crud/spec.md`
**Context**: `.specs/features/cloud-providers-crud/context.md`
**Status**: Draft

---

## Active Decisions Honored (`.specs/STATE.md`)

| AD | Constraint | How this design conforms |
| -- | ---------- | ------------------------ |
| AD-003 | Rate limiting via `@nestjs/throttler` + Redis storage | Providers routes inherit the global throttler. No per-route override. |
| AD-005 | `JwtAuthGuard` global via `APP_GUARD`, `@Public()` opts out | `ProvidersController` carries **no** `@Public()` — every route requires a JWT. |
| AD-008 | All back-office routes require JWT; only `/auth/*`, health, docs are public | `/providers` is back-office → guarded. e2e uses the `seedAdminAndLogin` helper, like `customers.e2e-spec.ts`. |
| AD-009 / AD-010 | gRPC for broker↔admin-api; internal RPC endpoints are `@Public()` | Not applicable — this feature adds **REST only**. Broker consumption is explicitly out of scope. |

No active decision conflicts with this feature. **No supersede needed.** One new project-level decision is proposed below (AD-011, transactional aggregate writes).

**Confirmed lessons loaded:** none (`lessons.py list --status confirmed` → empty; L-001/L-002/L-003 are candidates only and were not applied as guidance).

---

## Architecture Overview

A vertical slice mirroring the `customers` module end-to-end, with one new capability: **transactional aggregate writes**. The Cloud Provider aggregate spans four tables, so create/update must be atomic (PROV-01, PROV-06, PROV-10, PROV-15).

The service layer stays persistence-agnostic: **the repository port exposes aggregate-level methods**, and only the Drizzle implementation knows about `db.transaction`. This keeps `providers.service.spec.ts` able to unit-test against a fake repository exactly like `customers.service.spec.ts` does.

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {
  'primaryColor': '#eef2ff', 'primaryTextColor': '#1e293b',
  'primaryBorderColor': '#6366f1', 'lineColor': '#94a3b8',
  'secondaryColor': '#ecfdf5', 'tertiaryColor': '#fffbeb',
  'background': '#ffffff', 'mainBkg': '#eef2ff',
  'nodeBorder': '#6366f1', 'clusterBkg': '#f8fafc',
  'clusterBorder': '#cbd5e1', 'titleColor': '#1e293b',
  'edgeLabelBackground': '#ffffff', 'textColor': '#334155'
}}}%%
graph TD
    Contracts["route-bastion/contracts<br/>schemas zod compartilhados"]

    subgraph ui["admin-ui"]
        View["ProvidersView.vue<br/>DataTable · busca · paginação"]
        FormDialog["ProviderFormDialog.vue<br/>Form + repeater local"]
        DelDialog["DeleteProviderDialog.vue<br/>confirmação"]
        Store["providers.store.ts<br/>Pinia: cursorStack, refetch"]
        HttpSvc["providers.service.ts<br/>cliente ky"]
    end

    subgraph api["admin-api"]
        Ctrl["ProvidersController<br/>POST · GET · PUT · DELETE"]
        Service["ProvidersService<br/>Result tuple · sem tx"]
        Port["ProvidersRepository<br/>porta abstrata de agregado"]
        Repo["DrizzleProvidersRepository<br/>db.transaction: 4 tabelas, 1 commit"]
    end

    subgraph pg["PostgreSQL"]
        T1[("providers")]
        T2[("provider_access_methods")]
        T3[("provider_features")]
        T4[("provider_constraints")]
        T5[("communication_methods<br/>lookup semeado")]
    end

    View --> Store
    FormDialog --> Store
    DelDialog --> Store
    Store --> HttpSvc
    HttpSvc -->|"REST + JWT"| Ctrl
    Ctrl --> Service
    Service --> Port
    Port -.->|"implementado por"| Repo
    Repo --> T1
    Repo --> T2
    Repo --> T3
    Repo --> T4
    Repo -->|"valida id + lista opções"| T5
    T2 -.->|"FK integer"| T5

    Contracts -.->|"tipa DTOs e formulário"| ui
    Contracts -.->|"tipa DTOs e validação"| api

    classDef shared fill:#ecfdf5,stroke:#10b981,color:#065f46
    class Contracts shared
```

### Chosen approaches (confirmed with the user)

| Fork | Chosen | Rejected alternative | Why |
| ---- | ------ | -------------------- | --- |
| `communication_method` representation | **`communication_methods` lookup table** keyed by a non-incremental integer `id` + `label`; PG enum type dropped | Keep the PG enum | User decision. A table can be read over an endpoint to populate the UI select; adding a method becomes an `INSERT` instead of a migration + rebuild of both apps. |
| Access-method wire shape | `communicationMethodId: number` | `communicationMethod: "http"` (code string) | **Forced consequence** of the table having no `code` column — `label` is display text and unstable, so the integer `id` is the only stable identifier the API can expose. |
| Method validation | `z.int().positive()` (shape, 422 via the pipe) + server-side existence check against the table (400 via service `ValidationException`) | `z.enum([...])` in contracts | User decision. Hardcoding the enum in contracts would defeat the point of making the values data. |
| Lookup endpoint | `GET /providers/communication-methods` (nested) | Top-level `/communication-methods` | User decision. Declared before any `:id` GET route. |
| Atomicity | **Aggregate-level repository methods**; `db.transaction` lives inside `DrizzleProvidersRepository` | `TransactionManager` port (Unit of Work) passing `tx` into the service | Keeps the ORM transaction type out of the service layer; preserves the fake-repo unit-test pattern; no new infra abstraction for a single-module aggregate. |
| UI repeater | **Local reactive array + manual zod validation on submit** | Indexed field names (`accessMethods[0].url`) inside `<Form>` | Avoids the orphaned-state defect in `@primevue/forms@4.5.5` (see Risks R-01). Deterministic and directly assertable in component tests. |
| List payload | **Full aggregate per item**, no `GET /:id` | Summary list + `GET /providers/:id` | Low provider volume (back-office); the edit dialog prefills straight from the row, mirroring customers. One output schema, one fewer endpoint. Repo batch-loads sub-rows to avoid N+1. |

---

## Research Findings

Following the Knowledge Verification Chain. Everything below was verified against the codebase or installed source — nothing assumed.

### 1. Drizzle transactions (Context7 `/drizzle-team/drizzle-orm-docs`)

`db.transaction(async (tx) => { … })` returns the callback's value; **any thrown error rolls back**. `tx` exposes the same query builder as `db`. No transaction exists anywhere in `admin-api` today (`grep -rn "transaction" apps/admin-api/src` → only an unrelated comment in `resend-email-sender.ts`), so this is net-new but well-documented territory.

### 2. `@primevue/forms@4.5.5` array field support — **verified by reading installed source**

`node_modules/.pnpm/@primevue+forms@4.5.5_*/node_modules/@primevue/forms/useform/index.mjs`:

- `groupKeys()` splits field names on `/[\.\[\]]+/` and builds an **array** when the next path segment is numeric (`isNaN(arr[idx + 1]) ? … : []`). So `accessMethods[0].url` **does** produce a real nested array in the values passed to the resolver, and errors are regrouped the same way.
- **However**: `defineField()` only stops the previous watcher and reuses/creates `_states[field]` — entries are **never deleted**, and `reset()` re-initializes keys without removing them. Removing a repeater row therefore leaves a phantom array entry carrying stale values.

→ This is why the design keeps the repeater outside `<Form>` (R-01).

### 3. URL validation semantics — verified with Node

`URL.canParse()` matches the spec's scheme-permissive rule exactly:

| Input | `URL.canParse` | Spec expectation |
| ----- | -------------- | ---------------- |
| `https://routes.googleapis.com/x` | `true` | accept |
| `host:50051` | `true` | accept (PROV-04 edge case) |
| `routes.googleapis.com:443` | `true` | accept |
| `""` | `false` | reject 422 |
| `not a url` | `false` | reject 422 |
| `http://` | `false` | reject 422 |

### 4. Migration workflow — verified in repo

`drizzle.config.ts` reads schema from `src/modules/infra/database/drizzle/{enums,tables}` and emits to `./drizzle`. Migrations are generated with `drizzle-kit generate` (existing: `0000_init.sql`, `0001_flaky_jazinda.sql`, `0002_great_skin.sql` + `meta/_journal.json` + snapshots). e2e applies them via `migrate(db, { migrationsFolder: "./drizzle" })` in `test/e2e/global-setup.ts` against a Testcontainers `postgres:18` — so **the new migration is exercised automatically by every e2e run**.

Existing partial-unique-index precedent (`customers.ts`):

```ts
uniqueIndex("customers_business_identifier_unique")
  .on(table.businessIdentifier)
  .where(sql`${table.deletedAt} IS NULL`)
```

---

## Code Reuse Analysis

### Existing components to leverage

| Component | Location | How to use |
| --------- | -------- | ---------- |
| Cursor encode/decode | `apps/admin-api/src/modules/customers/cursor.ts` | **Copy** into `modules/providers/cursor.ts` (same `{createdAt, id}` base64url shape). Not extracted to shared — customers' version stays untouched to avoid touching a verified module. |
| `Result<TError, T>` tuple | `apps/admin-api/src/@types/result.ts` | Import as-is for every service method. |
| `AlreadyExistsException` / `NotFoundException` | `apps/admin-api/src/shared/exceptions/` | Plain domain `Error`s — reuse unchanged for 409 / 404 mapping. |
| `ErrorOutput` | `apps/admin-api/src/shared/http/outputs/error` | Swagger response typing on 404/409. |
| `createZodDto` + `ZodResponse` | `nestjs-zod` | Same input/output DTO pattern as `customers/inputs/*` and `customers/outputs/*`. |
| `DrizzleService` | `.../infra/database/drizzle/drizzle.service.ts` | Injected into the new repository; exposes `db` with `transaction()`. |
| `DatabaseModule` binding pattern | `.../infra/database/database.module.ts` | Add `{ provide: ProvidersRepository, useClass: DrizzleProvidersRepository }` + export. |
| Provider tables + `communicationMethodEnum` | `.../drizzle/tables/provider*.ts`, `.../drizzle/enums/enums.ts` | Already defined — only `providers.ts` gains the partial unique index. |
| `seedAdminAndLogin` | `apps/admin-api/test/helpers/auth.ts` | Auth for every providers e2e request. |
| Pinia store shape | `apps/admin-ui/src/modules/customers/stores/customers.store.ts` | Mirror `cursorStack`/`hasPrev`/`hasNext`/`refetch` verbatim. |
| `http` ky client | `apps/admin-ui/src/shared/http/client` | Same call style as `customers.service.ts`. |
| `formatDateBR` | `apps/admin-ui/src/shared/format/date` | "Criado em" column. |
| View / FormDialog / DeleteDialog trio | `apps/admin-ui/src/modules/customers/**` | Structural template for the three new components + their specs. |

### Integration points

| System | Integration method |
| ------ | ------------------ |
| `AppModule` | Register `ProvidersModule` alongside `CustomersModule`. |
| `DatabaseModule` | Bind + export `ProvidersRepository`. |
| `@route-bastion/contracts` | New `src/providers.ts`; re-export from `src/index.ts` (barrel already has biome-ignore comments for it). |
| admin-ui router | New `routes.Providers = "/dashboard/providers"` + child route under `DashboardLayout`. |
| `DashboardLayout.vue` | New sidebar `RouterLink` to Providers. |
| Drizzle migrations | New `000N_*.sql` from `drizzle-kit generate` adding the partial unique index; auto-applied in e2e global setup. |

---

## Components

### 1. Contracts — `@route-bastion/contracts`

- **Purpose**: Single source of truth for provider request/response shapes, shared by admin-api and admin-ui.
- **Location**: `apps/packages/contracts/src/providers.ts` (+ barrel export in `index.ts`, + `providers.spec.ts`).
- **Interfaces**:
  - `communicationMethodIdSchema = z.int().positive()` — **no `z.enum`**; the set of valid ids is data, checked server-side
  - `communicationMethodOutputSchema` — `{ id: number, label: string }`
  - `listCommunicationMethodsOutputSchema` — `{ items: CommunicationMethod[] }`
  - `accessMethodInputSchema` — `{ id?: uuid, communicationMethodId, url }` with the trimmed / non-empty / ≤2048 / `URL.canParse` refine
  - `accessMethodsInputSchema` — `z.array(accessMethodInputSchema).min(1)` + `superRefine` rejecting duplicate `(communicationMethodId, url)` pairs
  - `createProviderInputSchema`, `updateProviderInputSchema` — `{ name, accessMethods, supportsAsyncOperations, maxWaypointsPerRequest }`
  - `providerOutputSchema`, `listProvidersQuerySchema`, `listProvidersOutputSchema`
  - Inferred types: `CreateProviderInput`, `UpdateProviderInput`, `Provider`, `ProviderAccessMethod`, `CommunicationMethod`, `ListCommunicationMethodsOutput`, `ListProvidersQuery`, `ListProvidersOutput`
- **Dependencies**: `zod@4`.
- **Reuses**: Exact structural pattern of `contracts/src/customers.ts` (input/output/query/list quartet + spec file).

> `zod` must stay in lockstep between `contracts` and both apps (all three are on `^4.4.3`) — bumping one alone breaks type identity.

### 2. `ProvidersRepository` (port)

- **Purpose**: Persistence contract expressed in aggregate terms, so the service never sees a transaction.
- **Location**: `apps/admin-api/src/modules/providers/providers.repository.ts`
- **Interfaces**:
  - `getByID(id: string): Promise<ProviderAggregate | null>` — active only (`deleted_at IS NULL`)
  - `getByName(name: string): Promise<ProviderAggregate | null>` — active only
  - `list(params: ListProvidersParams): Promise<ListProvidersResult>`
  - `createAggregate(data: CreateProviderData): Promise<ProviderAggregate>` — **atomic**; throws `AlreadyExistsException` on active-name collision
  - `updateAggregate(id: string, data: UpdateProviderData): Promise<ProviderAggregate>` — **atomic**; throws `AlreadyExistsException` on active-name collision
  - `softDelete(id: string): Promise<void>`
  - `listCommunicationMethods(): Promise<CommunicationMethod[]>` — every lookup row, ordered by `id`; serves both `GET /providers/communication-methods` (PROV-23) and the id-existence check (PROV-24)

> **Why the lookup lives on this port** rather than in its own module: the endpoint is nested under `/providers` (user decision) and the aggregate service needs the same rows to validate `communicationMethodId`. One port, one Drizzle implementation, no second module for a two-row table. Revisit if a second aggregate ever needs it.
- **Dependencies**: none (abstract class used as a DI token, like `CustomersRepository`).
- **Reuses**: `CustomersRepository` abstract-class-as-token pattern.

> **Contract note (ORM-agnostic):** `createAggregate`/`updateAggregate` MUST be atomic and MUST throw `AlreadyExistsException` when the name collides with a different active provider. This is part of the port contract, not a Drizzle detail — the DB partial unique index is the enforcement mechanism that closes the check-then-write race (PROV-02, PROV-13).

### 3. `DrizzleProvidersRepository`

- **Purpose**: Drizzle implementation; owns the transaction and the access-method diff.
- **Location**: `apps/admin-api/src/modules/infra/database/drizzle/repositories/drizzle-providers.repository.ts`
- **Interfaces**: implements the port above.
- **Key behaviors**:
  - `createAggregate` — one `db.transaction`: insert `providers` → insert N `provider_access_methods` → insert `provider_features` → insert `provider_constraints` → return the assembled aggregate. Any throw rolls the whole thing back (PROV-06).
  - `updateAggregate` — one `db.transaction`: update `providers` (`name`, `modifiedAt: new Date()`) → upsert features/constraints → **diff** access methods:
    - payload entry **with** `id` matching an active row → `UPDATE` (`communicationMethod`, `url`, `modifiedAt`)
    - payload entry **without** `id` → `INSERT`
    - active row whose `id` is absent from the payload → `UPDATE … SET deleted_at = now()` (PROV-11, soft-delete, never hard-delete)
  - Both write paths wrap Postgres error `23505` on the providers-name unique index into `AlreadyExistsException` (race-safe 409).
  - `list` — page `providers` with `limit + 1`, `ORDER BY created_at DESC, id DESC`, cursor predicate identical to customers; then **batch-load** sub-rows with `inArray(providerId, pageIds)` (3 extra queries total, **not** N+1) and assemble in memory. Access-method rows are filtered to `deleted_at IS NULL`.
  - `softDelete` — `providers.deleted_at` only; sub-rows untouched (they are unreachable through an inactive provider).
- **Dependencies**: `DrizzleService`, the four provider tables, `drizzle-orm` operators (`and`, `desc`, `eq`, `ilike`, `inArray`, `isNull`, `lt`, `or`).
- **Reuses**: `DrizzleCustomersRepository` structure verbatim for `list`/`softDelete`/cursor predicate.

### 4. `ProvidersService`

- **Purpose**: Business rules + `Result` mapping. No knowledge of transactions.
- **Location**: `apps/admin-api/src/modules/providers/providers.service.ts`
- **Interfaces**:
  - `listCommunicationMethods(): Promise<ListCommunicationMethodsOutput>` — passthrough to the repo (PROV-23).
  - `create(input): Promise<Result<AlreadyExistsException | ValidationException, Provider>>` — validate every `communicationMethodId` against `listCommunicationMethods()` → `ValidationException` → 400 (PROV-24); pre-check via `getByName`; delegates to `createAggregate`; catches the repo's `AlreadyExistsException` (race) and returns it as the error arm.
  - `list(query): Promise<ListProvidersOutput>` — decode cursor, `limit: 10`, encode `nextCursor`.
  - `update(id, input): Promise<Result<AlreadyExistsException | NotFoundException | ValidationException, Provider>>` — `getByID` → 404 if absent; `communicationMethodId` existence check → 400; name-changed pre-check (owner must be the same id) → 409; delegates to `updateAggregate`; catches the race `AlreadyExistsException`.
  - `delete(id): Promise<Result<NotFoundException, null>>` — `getByID` → 404; `softDelete`.
- **Dependencies**: `ProvidersRepository`.
- **Reuses**: `CustomersService` shape 1:1, including the private `toOutput()` mapper (dates → ISO strings, `modifiedAt` nullable).

> **New shared exception**: `ValidationException` (plain `Error`, same shape as `AlreadyExistsException`) in `src/shared/exceptions/validation.exception.ts`, mapped by the controller to `BadRequestException`. Needed because an unknown `communicationMethodId` is a **400 originating in the service**, not in the zod pipe — the existing two exceptions only cover 409 and 404.

### 5. `ProvidersController`

- **Purpose**: REST surface + status-code mapping.
- **Location**: `apps/admin-api/src/modules/providers/providers.controller.ts` (`@Controller("providers")`, `@ApiTags("providers")`)
- **Interfaces**:

| Route | Success | Errors |
| ----- | ------- | ------ |
| `GET /providers/communication-methods` | `200` `ListCommunicationMethodsOutput` | `401` |
| `POST /providers` | `201` `ProviderOutput` | `422` (zod shape) · `400` (unknown `communicationMethodId`) · `409` |
| `GET /providers?cursor=&search=` | `200` `ListProvidersOutput` | — |
| `PUT /providers/:id` | `200` `ProviderOutput` | `422` (zod shape) · `400` (unknown `communicationMethodId`) · `404` · `409` |
| `DELETE /providers/:id` | `204` (no body) | `404` |

> **Corrected 2026-08-17**: the global `ZodValidationPipe` + this codebase's `ZodExceptionFilter` map every schema-shape violation (`ZodValidationException`) to **422**, not 400 — confirmed precedent across `customers`/`admins`/`api-keys`/`set-password` e2e suites. `400` is reserved for the service-thrown `ValidationException` (an id that passes shape validation but doesn't exist in `communication_methods`). The original draft above conflated the two; `spec.md` PROV-03/04/05/12 carries the full note.

- **Route ordering**: `@Get("communication-methods")` MUST be declared **before** any `@Get(":id")`. Today no such route exists (only `PUT`/`DELETE` use `:id`, different verbs), so there is no live conflict — the ordering is a guard rail against a future `GET /providers/:id` silently swallowing the literal path.
- **Dependencies**: `ProvidersService`; `ParseUUIDPipe` on `:id`; global `ZodValidationPipe` handles schema-level 422 (see correction above).
- **Reuses**: `CustomersController` verbatim, extending the error branch to three arms: `ValidationException → BadRequest`, `AlreadyExistsException → Conflict`, else `NotFound`.

### 6. `ProvidersModule` + `DatabaseModule` wiring

- **Location**: `apps/admin-api/src/modules/providers/providers.module.ts`; edits to `database.module.ts` and `app.module.ts`.
- **Interfaces**: `imports: [DatabaseModule]`, `providers: [ProvidersService]`, `controllers: [ProvidersController]`.
- **Reuses**: `CustomersModule` verbatim.

### 7. Migration A — partial unique index on `providers.name`

- **Purpose**: Enforce PROV-02 / PROV-13 / PROV-18 at the database level, closing the check-then-write race.
- **Location**: `apps/admin-api/src/modules/infra/database/drizzle/tables/providers.ts` (schema) → generated `apps/admin-api/drizzle/000N_*.sql`.
- **Change**:

```ts
uniqueIndex("providers_name_unique")
  .on(table.name)
  .where(sql`${table.deletedAt} IS NULL`)
```

- **Reuses**: The `customers_business_identifier_unique` precedent exactly.

> Generated via `drizzle-kit generate` (never hand-written), so `meta/_journal.json` + snapshot stay consistent. e2e picks it up automatically through `global-setup.ts`.

### 8. Migration B — `communication_methods` lookup table (PROV-21, PROV-22)

- **Purpose**: Replace the `communication_method` PG enum with queryable data.
- **Schema changes**:
  - **New** `drizzle/tables/communication-methods.ts`
  - `drizzle/enums/enums.ts` — **delete** `communicationMethodEnum` (the other three enums stay)
  - `drizzle/tables/provider-access-methods.ts` — enum column → `integer("communication_method_id").notNull().references(() => communicationMethods.id)` + an index on the FK column
  - `drizzle/schema.ts` — register `communicationMethods`

```ts
export const communicationMethods = pgTable("communication_methods", {
  // Non-incremental: ids are assigned explicitly by the seed, never by a sequence,
  // so they stay stable across environments and re-seeds.
  id: integer("id").primaryKey(),
  label: text("label").notNull(),
})
```

- **Generated SQL + hand-appended seed** (order matters — the seed must land between the table creation and the FK):

```sql
CREATE TABLE "communication_methods" (
  "id"    integer PRIMARY KEY NOT NULL,
  "label" text NOT NULL
);
--> statement-breakpoint
-- Hand-appended: idempotent seed of the two values that exist today (PROV-22).
INSERT INTO "communication_methods" ("id", "label") VALUES
  (1, 'HTTP'),
  (2, 'Protocol Buffers')
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
ALTER TABLE "provider_access_methods" DROP COLUMN "communication_method";
--> statement-breakpoint
ALTER TABLE "provider_access_methods"
  ADD COLUMN "communication_method_id" integer NOT NULL;
--> statement-breakpoint
ALTER TABLE "provider_access_methods"
  ADD CONSTRAINT "provider_access_methods_communication_method_id_fk"
  FOREIGN KEY ("communication_method_id")
  REFERENCES "public"."communication_methods"("id")
  ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "idx_provider_access_methods_communication_method_id"
  ON "provider_access_methods" USING btree ("communication_method_id");
--> statement-breakpoint
DROP TYPE "public"."communication_method";
```

- **Why `DROP COLUMN` + `ADD COLUMN` is safe here**: `provider_access_methods` is empty, so a `NOT NULL` column can be added with no default and no backfill (PROV-21 edge case). If the table were populated this would need an `ALTER … USING` conversion instead.
- **Seed lives in the migration, not a seed script** — forced: `test/e2e/global-setup.ts` only runs `migrate()`, so a separate seeding step would leave every e2e run with an empty lookup table and a failing FK.

> `drizzle-kit generate` emits the DDL; the `INSERT` is appended by hand and the statement order verified. See R-09.

### 9. admin-ui — `providers` module

- **Location**: `apps/admin-ui/src/modules/providers/`
  - `form.ts` — `providerFormSchema` (name / async / maxWaypoints), `accessMethodsSchema`, `toProviderInput()`, and `mapIssuesByIndex()` for per-row errors
  - `services/providers.service.ts` — static `list` / `create` / `update` / `remove` over `ky`
  - `stores/providers.store.ts` — Pinia, mirrors the customers store (`cursorStack`, `hasPrev/hasNext`, `setSearch`, `refetch` after every write), **plus `communicationMethods` state + `loadCommunicationMethods()`** fetched once and cached for the session; `methodLabel(id)` getter used by both the table and the select (PROV-25)
  - `components/ProviderFormDialog.vue` — `<Form>` + `zodResolver(providerFormSchema)` for the scalar fields; **access-method repeater held in a local `rows` ref**, validated with `accessMethodsSchema.safeParse()` on submit; invalid → set `rowErrors`, keep dialog open (PROV-20)
  - `components/DeleteProviderDialog.vue` — confirmation dialog
  - `views/ProvidersView.vue` — DataTable (Nome · Métodos de acesso · Async · Máx. waypoints · Criado em · ações), debounced search, prev/next, empty state
- **Dependencies**: `primevue` (`DataTable`, `Column`, `Dialog`, `InputText`, `InputNumber`, `Select`, `ToggleSwitch`, `Button`, `Message`, `useToast`), `@primevue/forms`, `@vueuse/core` `useDebounceFn`, contracts.
- **Reuses**: The customers view/dialog/store/service quartet as the structural template, including `data-testid` conventions used by the existing specs.

**Repeater contract (why it sits outside `<Form>`):** `rows` is `ref<{ key: number; id: string | null; communicationMethodId: number | null; url: string }[]>`. `key` is a client-side monotonic counter used only for `v-for :key`; `id` is the server id (`null` for new rows) and drives the backend diff. Removing a row splices `rows` and drops its `rowErrors` entry — no framework state survives, which is precisely the defect avoided in R-01.

**Method select (PROV-25):** each row renders a PrimeVue `Select` bound to `store.communicationMethods` with `optionLabel="label"` / `optionValue="id"`. **No hardcoded option array anywhere in the front-end** — a component test MUST assert the rendered options come from the mocked service response, so hardcoding would fail the suite. `communicationMethodId` starts `null` and is caught by `z.int().positive()` on submit.

---

## Data Models

### Wire (contracts)

```typescript
// Lookup row — the set of valid values is DATA, not a TypeScript union.
interface CommunicationMethod {
  id: number   // non-incremental, assigned by the seed migration (1, 2, …)
  label: string
}

interface ListCommunicationMethodsOutput { items: CommunicationMethod[] }

// input — id present ⇒ existing row to update; absent ⇒ new row to insert
interface AccessMethodInput {
  id?: string
  communicationMethodId: number
  url: string
}

interface CreateProviderInput {
  name: string
  accessMethods: AccessMethodInput[] // min 1, no duplicate (method, url) pairs
  supportsAsyncOperations: boolean
  maxWaypointsPerRequest: number // int >= 1
}

type UpdateProviderInput = CreateProviderInput

// Lean on purpose: no `label` join. The UI caches the lookup list and maps
// id → label client-side, keeping list reads free of an extra join.
interface ProviderAccessMethod {
  id: string
  communicationMethodId: number
  url: string
}

interface Provider {
  id: string
  name: string
  accessMethods: ProviderAccessMethod[] // active only
  supportsAsyncOperations: boolean
  maxWaypointsPerRequest: number
  createdAt: string  // ISO
  modifiedAt: string | null
}

interface ListProvidersQuery { cursor?: string; search?: string }
interface ListProvidersOutput { items: Provider[]; nextCursor: string | null }
```

### Internal (`modules/providers/@types/index.ts`)

```typescript
type ProviderAggregate = {
  id: string
  name: string
  accessMethods: { id: string; communicationMethodId: number; url: string }[]
  supportsAsyncOperations: boolean
  maxWaypointsPerRequest: number
  createdAt: Date
  modifiedAt: Date | null
  deletedAt: Date | null
}

type CreateProviderData = {
  name: string
  accessMethods: { communicationMethodId: number; url: string }[]
  supportsAsyncOperations: boolean
  maxWaypointsPerRequest: number
}

type UpdateProviderData = {
  name: string
  accessMethods: { id?: string; communicationMethodId: number; url: string }[]
  supportsAsyncOperations: boolean
  maxWaypointsPerRequest: number
}

type ProvidersCursor = { createdAt: Date; id: string }
type ListProvidersParams = { limit: number; search?: string; cursor?: ProvidersCursor }
type ListProvidersResult = { items: ProviderAggregate[]; nextCursor: ProvidersCursor | null }
```

**Relationships**: `ProviderAggregate` is assembled from `providers` (1) + `provider_access_methods` (0..N active) + `provider_features` (1) + `provider_constraints` (1). No relation to the customer-domain `constraints` / `vehicles` tables.

### Validation rules (contracts layer)

| Field | Rule | AC |
| ----- | ---- | -- |
| `name` | `z.string().trim().min(1)` | PROV-05, edge case whitespace-only |
| `accessMethods` | `.min(1)` | PROV-03, PROV-12 |
| `accessMethods[].url` | trim → non-empty → `≤ 2048` → `URL.canParse` | PROV-04 (incl. `host:50051` accepted) |
| `accessMethods[].communicationMethodId` | `z.int().positive()` (shape) **+ service check that the id exists in `communication_methods`** (existence) | PROV-04, PROV-24 |
| `accessMethods` uniqueness | `superRefine` rejecting duplicate `(communicationMethodId, url)`; same method + different URLs allowed | PROV-04 edge cases |
| `supportsAsyncOperations` | `z.boolean()` (required) | PROV-05 |
| `maxWaypointsPerRequest` | `z.int().min(1).max(2147483647)` (PG `integer` range) | PROV-05 |

---

## Error Handling Strategy

| Error scenario | Handling | User impact |
| -------------- | -------- | ----------- |
| Invalid body (blank name, 0 access methods, bad URL, non-positive/non-integer method id, waypoints < 1 / fractional, duplicate access methods) | Global `ZodValidationPipe` → `ZodExceptionFilter` → **422** (established codebase convention, see correction under Component 5); nothing persisted | Dialog stays open with field-level / per-row errors (PROV-20) |
| `communicationMethodId` well-formed but not in the lookup table | Service returns `ValidationException` → `BadRequestException` → **400**; nothing persisted (PROV-24) | Per-row error on the method select |
| Unknown method id slips past the service check (race with a row deletion) | FK violation `23503` inside the transaction → whole write rolls back → mapped to **400** | Nothing persisted |
| Lookup endpoint fails while the dialog opens | UI keeps the dialog usable but the select is empty and submit is blocked with an explanatory message | User retries instead of submitting an id the server would reject |
| Duplicate active name — detected by pre-check | Service returns `AlreadyExistsException` → controller `ConflictException` → **409** | Toast "erro"; dialog stays open |
| Duplicate active name — lost race | Repo catches PG `23505` → throws `AlreadyExistsException` → same **409** path | Same as above; nothing persisted |
| Provider not found / already soft-deleted on `PUT`/`DELETE` | Service returns `NotFoundException` → **404** | Toast "erro"; list refetch shows current truth |
| Malformed `:id` (not a UUID) | `ParseUUIDPipe` → **400** | Toast "erro" |
| Any failure mid-aggregate-write | `db.transaction` rolls back everything; error propagates | Nothing partially persisted (PROV-06, PROV-15) |
| Invalid/absent JWT | Global `JwtAuthGuard` → **401** | Router guard bounces to login |
| Network/5xx in the UI | `try/catch` around store calls → error toast; list state preserved | User can retry; dialog stays open on write failures |
| Corrupt `cursor` param | `decodeCursor` returns `null` → treated as first page | List renders from the top instead of erroring |

---

## Risks & Concerns

| Concern | Location | Impact | Mitigation |
| ------- | -------- | ------ | ---------- |
| **R-01 · `@primevue/forms` orphaned field state** — `_states` entries are never removed (`defineField` only stops the old watcher; `reset()` re-initializes without deleting). Removing a repeater row leaves a phantom array entry with stale values. | `node_modules/@primevue/forms/useform/index.mjs` (`defineField`, `reset`) | A removed access method could silently be re-submitted, corrupting the aggregate | **Design decision**: repeater lives in local `rows` state outside `<Form>`, validated manually with zod. A component test MUST assert that removing a row excludes it from the submitted payload. |
| **R-02 · N+1 on list** — a naive aggregate assembly issues 3 queries per provider | new `DrizzleProvidersRepository.list` | Latency grows linearly with page size | Batch-load all three sub-tables with `inArray(providerId, pageIds)` → constant 4 queries per page. Existing `idx_provider_*_provider_id` indexes cover it. |
| **R-03 · Check-then-write race on `name`** — service pre-check is not atomic with the insert | `providers.service.ts` create/update | Two concurrent creates could both pass the pre-check | Partial unique index `providers_name_unique … WHERE deleted_at IS NULL` is the real guard; repo maps PG `23505` → `AlreadyExistsException` → 409. Both layers are needed: pre-check for the friendly path, index for correctness. |
| **R-04 · No transaction precedent in `admin-api`** — first use of `db.transaction`; easy to accidentally use `this.drizzle.db` instead of `tx` inside the callback and silently escape atomicity | new `DrizzleProvidersRepository` | A stray `db` call commits outside the transaction → partial writes survive a rollback | Every statement inside the callback uses `tx`. A **failure-injection e2e/integration test** (force the constraints insert to fail) MUST assert zero rows in all four tables — this is the discriminating test for PROV-06/PROV-15. |
| **R-05 · Cursor helper duplicated** — `cursor.ts` copied from customers instead of shared | `modules/providers/cursor.ts` | Two copies can drift | Accepted deliberately: extracting a shared helper would touch the verified `customers` module. Copy carries its own `cursor.spec.ts`. Flagged as a future refactor, not a task here. |
| **R-06 · Provider soft-delete leaves sub-rows active** — `provider_features`/`provider_constraints` have no `deleted_at`; access-method rows keep `deleted_at IS NULL` | `softDelete` | Orphan-looking rows accumulate | Intentional and spec'd: all reads filter on `providers.deleted_at`, so sub-rows are unreachable. Recreating a provider with a freed name creates fresh sub-rows — no collision (no unique constraint on `provider_id`). |
| **R-07 · No FK `ON DELETE` cascade** — FKs are `ON DELETE no action` (`0000_init.sql:92-94`) | migration `0000_init.sql` | A future hard-delete of a provider would fail | Not an issue in this scope (soft-delete only). Noted for the future restore/purge feature. |
| **R-08 · `updateAggregate` diff trusts client-supplied access-method `id`s** | new `DrizzleProvidersRepository.updateAggregate` | A caller could pass an `id` belonging to another provider | The `UPDATE` is scoped by `AND provider_id = :id`, so a foreign id matches zero rows. An e2e test MUST assert a foreign access-method id does not mutate the other provider. |
| **R-09 · Hand-appended seed in a generated migration** — `drizzle-kit generate` emits only DDL and controls statement order; the `INSERT` is added by hand and could land after the FK constraint, or be lost on a regeneration | `apps/admin-api/drizzle/000N_*.sql` | Migration fails on a fresh DB, or the lookup table ends up empty and every provider write fails the FK | Statement order is fixed and documented in Component 8 (table → seed → FK). A test MUST apply migrations to a clean database and assert exactly two rows plus the absence of the enum type (PROV-21). e2e already runs `migrate()` on a fresh Testcontainer, so a bad order fails the whole suite loudly rather than silently. |
| **R-10 · Enum divergence with the broker** — admin-api moves to a lookup table while the broker keeps its own `communication_method` PG enum in a separate database (`apps/broker/sql/schema.sql:17`, plus generated Go) | broker schema vs admin-api schema | The deferred "admin-api → Redis → broker reads providers" feature would carry integer ids the broker cannot interpret; adding a third method in admin-api would silently be unusable downstream | Out of scope here (broker consumption is explicitly excluded), but recorded as a **hard prerequisite of the deferred cache feature**: that feature must either migrate the broker to the same lookup table or define an explicit id ↔ enum mapping. Seed ids are kept stable precisely so such a mapping stays possible. |
| **R-11 · `communication_methods` is not in the authoritative ERD** — the DBDiagram ERD is the source of truth for this schema, and this table plus the `provider_access_methods` column change are not in it | project ERD (external) | Schema and ERD drift; the next feature designed from the ERD reintroduces the enum | The ERD must be updated as part of this feature's delivery. Called out as an explicit task in the Tasks phase, not left implicit. |
| **R-12 · Existence check is read-then-write** — the service validates ids against the lookup table before the transaction | `providers.service.ts` | A row deleted between check and write would pass validation | Accepted: the lookup table is administrative, effectively static, and has no delete path in this scope. The FK is the real guard (see the 400 mapping for `23503`). |

---

## Tech Decisions (non-obvious only)

| Decision | Choice | Rationale |
| -------- | ------ | --------- |
| Transaction boundary | Inside the Drizzle repository, behind aggregate-level port methods | Keeps `ProvidersService` ORM-agnostic and unit-testable with a fake repo, exactly like `CustomersService`. No `TransactionManager` abstraction introduced for a single-module aggregate. |
| Access-method identity on update | Client sends `id` for existing rows, omits it for new ones | Simplest diff that supports "edit URL of an existing method" without a natural key; the `provider_id` scope makes foreign ids harmless (R-08). |
| URL validation | `URL.canParse()` + length cap, not `z.url()` | `z.url()` demands an http(s)-style scheme; the spec requires accepting `host:50051` for `protocol_buffers`. Verified behavior table above. |
| Duplicate access methods | `superRefine` on the array, not a DB constraint | No unique index exists on `(provider_id, communication_method, url)`, and adding one would conflict with retained soft-deleted rows. |
| List shape | Full aggregate per item; no `GET /:id` | Confirmed with the user. Low back-office volume; edit dialog prefills from the row. |
| UI repeater state | Local `rows` ref + manual zod, outside `<Form>` | Confirmed with the user; avoids R-01. Cost: validation lives in two places, accepted. |
| Cursor helper | Copy, not extract | See R-05. |
| 409 detection | Pre-check **and** PG `23505` mapping | Friendly path + race correctness (R-03). |

### Proposed project-level decision (append to `.specs/STATE.md` on approval)

> **AD-011** | active | 2026-08-11 | Escritas de agregado multi-tabela no `admin-api` são **atômicas via `db.transaction` dentro da implementação Drizzle do repositório**, exposta por métodos de nível de agregado (`createAggregate`/`updateAggregate`). O service permanece agnóstico de transação — nenhum `tx` cruza a porta do repositório. | Definido na feature `cloud-providers-crud`; mantém services testáveis com repositório fake (padrão `customers`) e evita introduzir uma abstração de Unit of Work antes de haver um caso multi-módulo.

---

## Test Strategy (inputs for the Tasks phase)

| Layer | Location | Covers |
| ----- | -------- | ------ |
| Contracts unit | `apps/packages/contracts/src/providers.spec.ts` | Every validation rule in the table above, incl. `host:50051` accepted, `http://` rejected, duplicate pairs rejected, same method + different URLs accepted, non-integer/zero/negative `communicationMethodId` rejected |
| Migration | `test/providers.e2e-spec.ts` (fresh Testcontainer) | PROV-21: `communication_methods` exists with exactly the 2 seeded rows; `communication_method` **type no longer exists** (`pg_type` lookup); `provider_access_methods.communication_method_id` is an integer FK. PROV-22: re-running the seed produces no duplicates |
| admin-api unit | `modules/providers/providers.service.spec.ts` (fake repo) | 409 pre-check, 409 race (repo throws), 404 on update/delete, cursor encode/decode, `toOutput` mapping |
| admin-api unit | `modules/providers/cursor.spec.ts` | Round-trip + corrupt-cursor → `null` |
| admin-api e2e | `test/providers.e2e-spec.ts` | 201/200/204/400/404/409 · atomicity (zero rows in all 4 tables after a forced failure, R-04) · name reuse after soft-delete (PROV-18) · access-method soft-delete on removal (PROV-11) · foreign access-method id is inert (R-08) · pagination stability · `GET /providers/communication-methods` 200 + 401 without JWT (PROV-23) · unknown `communicationMethodId` → 400 with nothing persisted (PROV-24) |
| admin-ui component | `modules/providers/**/*.spec.ts` | List render + empty state · repeater add/remove (removed row absent from payload, R-01) · field-level errors keep the dialog open · delete confirmation · store pagination · **select options come from the mocked lookup response, not a hardcoded array (PROV-25)** |

---

## Traceability (spec → design)

| Requirement | Where it is satisfied |
| ----------- | --------------------- |
| PROV-01, PROV-06 | `createAggregate` (single `db.transaction`), `providerOutputSchema` |
| PROV-02 | Service pre-check + `providers_name_unique` partial index + `23505` mapping |
| PROV-03, PROV-04, PROV-05 | Contracts validation rules → `ZodValidationPipe` → 422 |
| PROV-07, PROV-09 | `list` (active only, cursor, batch-loaded aggregates, `nextCursor`) + `ProvidersView` empty state |
| PROV-08 | `ilike(providers.name, %search%)` |
| PROV-10, PROV-15 | `updateAggregate` (single transaction, in-place scalars, access-method diff) |
| PROV-11 | Diff branch: absent active row → `SET deleted_at` |
| PROV-12 | `accessMethods.min(1)` → 422 before any write |
| PROV-13 | Update pre-check (owner ≠ id) + index + `23505` |
| PROV-14, PROV-17 | `getByID` filtered by `deleted_at IS NULL` → `NotFoundException` |
| PROV-16 | `softDelete` + 204 |
| PROV-18 | Partial unique index scoped to `deleted_at IS NULL` |
| PROV-19, PROV-20 | `ProvidersView` + `ProviderFormDialog` (repeater/toggle/number) + `DeleteProviderDialog`; local-rows validation keeps the dialog open |
| PROV-21 | Migration B: create table + seed + column→FK conversion + `DROP TYPE communication_method` |
| PROV-22 | `INSERT … ON CONFLICT ("id") DO NOTHING` |
| PROV-23 | `GET /providers/communication-methods` → `listCommunicationMethods()`; guarded by the global `JwtAuthGuard` (401 without a token) |
| PROV-24 | Service existence check → `ValidationException` → 400; FK `23503` as the backstop |
| PROV-25 | `Select` bound to `store.communicationMethods` loaded from the endpoint; no hardcoded options |
