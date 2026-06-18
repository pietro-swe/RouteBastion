# API Keys CRUD Implementation Plan (Spec 1)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a customer-nested API Keys CRUD (create-with-one-time-secret, list, rename, revoke) on the Admin API + Admin UI, mirroring the Customers module.

**Architecture:** Opaque token `rb_<random>` returned once; only `sha256(token)` (hex) is persisted as `key_hash`. Keys are children of a customer (nested routes). "Delete" is a soft revoke; revoked keys stay listed. Designed gRPC-aware: the stored `key_hash` is exactly what Spec 2's broker `Validate` RPC will look up. The whole stack follows the existing `Controller → Service (Result<Err,T>) → abstract Repository + Drizzle impl` and Vue per-feature-module conventions.

**Tech Stack:** NestJS + Fastify, Drizzle ORM, Zod + nestjs-zod, Vitest, supertest (API); Vue 3 + Pinia + PrimeVue + ky, Vitest + Vue Test Utils (UI); `@route-bastion/contracts` shared package.

## Global Constraints

- **Spec 1 only.** gRPC, broker changes, key expiration, rotate, per-key search, and live/test prefixes are OUT OF SCOPE (Spec 2 / future).
- **Token scheme:** token = `"rb_"` + `randomBytes(32).toString("base64url")`; `key_hash = sha256(token)` as 64-char hex; `last4` = last 4 chars of the token. The plaintext token is returned ONLY by `POST` create and never persisted.
- **Soft revoke:** `DELETE` sets `revoked_at = now()`; list returns active AND revoked keys; status is derived (`revoked_at ? "revoked" : "active"`).
- **Mirror Customers conventions exactly:** cursor keyset pagination (10/page, `created_at DESC, id DESC`), `createZodDto` DTOs, `Result<Err,T>` services (no throw), `NotFoundException` → 404, Zod → 422.
- **Customer existence/name comes from `CustomersRepository`** (injected into `ApiKeysService`), not from a customers join in the api-keys repo.
- **UI copy is hardcoded PT-BR.**
- **Formatting:** Biome enforces tab indentation and double-quoted strings. Code in this plan uses spaces for readability — run `pnpm exec biome check --write <files>` before committing so it is normalized.
- **Contracts must be rebuilt** (`pnpm --filter @route-bastion/contracts build`) after editing, or the API/UI will not see the new schemas/types.

---

### Task 1: Shared contracts (`@route-bastion/contracts`)

**Files:**
- Create: `apps/packages/contracts/src/api-keys.ts`
- Create: `apps/packages/contracts/src/api-keys.spec.ts`
- Modify: `apps/packages/contracts/src/index.ts`

**Interfaces:**
- Produces (schemas): `createApiKeyInputSchema`, `updateApiKeyInputSchema`, `apiKeyStatusSchema`, `apiKeyOutputSchema`, `createApiKeyOutputSchema`, `listApiKeysQuerySchema`, `listApiKeysOutputSchema`.
- Produces (types): `CreateApiKeyInput`, `UpdateApiKeyInput`, `ApiKeyStatus`, `ApiKey` (list item), `CreatedApiKey` (reveal-once), `ListApiKeysQuery`, `ListApiKeysOutput`.

- [ ] **Step 1: Write the failing test**

Create `apps/packages/contracts/src/api-keys.spec.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  apiKeyOutputSchema,
  createApiKeyInputSchema,
  createApiKeyOutputSchema,
  listApiKeysOutputSchema,
} from "./api-keys.js";

describe("createApiKeyInputSchema", () => {
  it("accepts a non-empty name", () => {
    expect(createApiKeyInputSchema.parse({ name: "Produção" })).toEqual({
      name: "Produção",
    });
  });

  it("rejects an empty name", () => {
    expect(createApiKeyInputSchema.safeParse({ name: "" }).success).toBe(false);
  });
});

describe("apiKeyOutputSchema", () => {
  it("accepts a revoked key with nullable timestamps", () => {
    const parsed = apiKeyOutputSchema.parse({
      id: "018f8c2a-0000-7000-8000-000000000000",
      name: "CI",
      last4: "aZ2x",
      status: "revoked",
      lastUsedAt: null,
      revokedAt: "2026-06-18T10:00:00.000Z",
      createdAt: "2026-06-18T09:00:00.000Z",
    });
    expect(parsed.status).toBe("revoked");
  });

  it("rejects an unknown status", () => {
    const result = apiKeyOutputSchema.safeParse({
      id: "018f8c2a-0000-7000-8000-000000000000",
      name: "CI",
      last4: "aZ2x",
      status: "expired",
      lastUsedAt: null,
      revokedAt: null,
      createdAt: "2026-06-18T09:00:00.000Z",
    });
    expect(result.success).toBe(false);
  });
});

describe("createApiKeyOutputSchema", () => {
  it("includes the one-time secret", () => {
    const parsed = createApiKeyOutputSchema.parse({
      id: "018f8c2a-0000-7000-8000-000000000000",
      name: "CI",
      last4: "aZ2x",
      secret: "rb_abc",
      createdAt: "2026-06-18T09:00:00.000Z",
    });
    expect(parsed.secret).toBe("rb_abc");
  });
});

describe("listApiKeysOutputSchema", () => {
  it("wraps items with the customer mini-object", () => {
    const parsed = listApiKeysOutputSchema.parse({
      customer: { id: "018f8c2a-0000-7000-8000-000000000000", name: "Acme" },
      items: [],
      nextCursor: null,
    });
    expect(parsed.customer.name).toBe("Acme");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @route-bastion/contracts test`
Expected: FAIL — cannot resolve `./api-keys.js`.

- [ ] **Step 3: Write the schemas**

Create `apps/packages/contracts/src/api-keys.ts`:

```ts
import { z } from "zod";

export const createApiKeyInputSchema = z.object({
  name: z.string().min(1),
});
export type CreateApiKeyInput = z.infer<typeof createApiKeyInputSchema>;

export const updateApiKeyInputSchema = z.object({
  name: z.string().min(1),
});
export type UpdateApiKeyInput = z.infer<typeof updateApiKeyInputSchema>;

export const apiKeyStatusSchema = z.enum(["active", "revoked"]);
export type ApiKeyStatus = z.infer<typeof apiKeyStatusSchema>;

export const apiKeyOutputSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  last4: z.string(),
  status: apiKeyStatusSchema,
  lastUsedAt: z.iso.datetime().nullable(),
  revokedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type ApiKey = z.infer<typeof apiKeyOutputSchema>;

export const createApiKeyOutputSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  last4: z.string(),
  secret: z.string(),
  createdAt: z.iso.datetime(),
});
export type CreatedApiKey = z.infer<typeof createApiKeyOutputSchema>;

export const listApiKeysQuerySchema = z.object({
  cursor: z.string().optional(),
});
export type ListApiKeysQuery = z.infer<typeof listApiKeysQuerySchema>;

export const listApiKeysOutputSchema = z.object({
  customer: z.object({ id: z.uuid(), name: z.string() }),
  items: z.array(apiKeyOutputSchema),
  nextCursor: z.string().nullable(),
});
export type ListApiKeysOutput = z.infer<typeof listApiKeysOutputSchema>;
```

Add to `apps/packages/contracts/src/index.ts` (after the customers re-export):

```ts
// biome-ignore lint/performance/noReExportAll: contracts package intentionally re-exports all schemas
export * from "./api-keys.js";
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @route-bastion/contracts test`
Expected: PASS.

- [ ] **Step 5: Build the contracts package**

Run: `pnpm --filter @route-bastion/contracts build`
Expected: succeeds; `dist/api-keys.js` and `dist/api-keys.d.ts` emitted.

- [ ] **Step 6: Commit**

```bash
pnpm exec biome check --write apps/packages/contracts/src/api-keys.ts apps/packages/contracts/src/api-keys.spec.ts apps/packages/contracts/src/index.ts
git add apps/packages/contracts/src/api-keys.ts apps/packages/contracts/src/api-keys.spec.ts apps/packages/contracts/src/index.ts
git commit -m "feat(api-keys-contracts): schemas for API Keys CRUD"
```

---

### Task 2: Migration — `api_keys` columns

**Files:**
- Modify: `apps/admin-api/src/modules/infra/database/drizzle/tables/api-keys.ts`
- Create (generated): `apps/admin-api/drizzle/0002_*.sql` + `apps/admin-api/drizzle/meta/*`

**Interfaces:**
- Produces: the `api_keys` table now has `name` (NOT NULL), `last4` (NOT NULL), `modified_at` (nullable), and `key_hash` semantically holding the sha256 hex.

- [ ] **Step 1: Add the columns to the Drizzle table**

In `apps/admin-api/src/modules/infra/database/drizzle/tables/api-keys.ts`, add `name` and `last4` right after `keyHash`, and `modifiedAt` after `createdAt`:

```ts
		keyHash: text("key_hash").notNull().unique(),
		name: text("name").notNull(),
		last4: text("last4").notNull(),

		revokedAt: timestamp("revoked_at", {
			mode: "date",
		})
			.default(sql`NULL`)
			.$type<Date | null>(),
		lastUsedAt: timestamp("last_used_at", {
			mode: "date",
		})
			.default(sql`NULL`)
			.$type<Date | null>(),
		createdAt: timestamp("created_at", {
			mode: "date",
		})
			.defaultNow()
			.notNull(),
		modifiedAt: timestamp("modified_at", {
			mode: "date",
		})
			.default(sql`NULL`)
			.$type<Date | null>(),
```

Leave the existing indexes block unchanged.

- [ ] **Step 2: Generate the migration**

Run: `pnpm --filter admin-api exec drizzle-kit generate`
(`drizzle.config.ts` imports `@Modules/config/env`, which validates env — ensure `DATABASE_URL` is set in the shell, e.g. from the dev `.env`, before running.)
Expected: a new `apps/admin-api/drizzle/0002_<name>.sql` containing roughly:

```sql
ALTER TABLE "api_keys" ADD COLUMN "name" text NOT NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "last4" text NOT NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "modified_at" timestamp;
```

> Note: the NOT NULL `name`/`last4` additions are safe because `api_keys` is empty in dev. If there were existing rows, the migration would need a backfill default first.

- [ ] **Step 3: Apply and sanity-check the migration**

Apply the migration the same way the project applies admin migrations (run the API against the dev `admin-database`, or `drizzle-kit migrate`). Then verify the columns exist:

Run: `psql "$DATABASE_URL" -c "\d api_keys"`
Expected: `name`, `last4`, `modified_at` columns present.

- [ ] **Step 4: Commit**

```bash
pnpm exec biome check --write apps/admin-api/src/modules/infra/database/drizzle/tables/api-keys.ts
git add apps/admin-api/src/modules/infra/database/drizzle/tables/api-keys.ts apps/admin-api/drizzle
git commit -m "feat(api-keys-db): add name, last4, modified_at to api_keys"
```

---

### Task 3: Token helper

**Files:**
- Create: `apps/admin-api/src/modules/api-keys/api-key-token.ts`
- Test: `apps/admin-api/src/modules/api-keys/api-key-token.spec.ts`

**Interfaces:**
- Produces: `generateApiKey(): { token: string; keyHash: string; last4: string }` and `hashToken(token: string): string` (sha256 hex). Consumed by the service (Task 5) and asserted in the e2e (Task 6).

- [ ] **Step 1: Write the failing test**

Create `apps/admin-api/src/modules/api-keys/api-key-token.spec.ts`:

```ts
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { generateApiKey, hashToken } from "./api-key-token";

describe("hashToken", () => {
  it("returns the sha256 hex of the token", () => {
    const token = "rb_example";
    expect(hashToken(token)).toBe(
      createHash("sha256").update(token).digest("hex"),
    );
  });
});

describe("generateApiKey", () => {
  it("produces an rb_-prefixed token whose hash and last4 match", () => {
    const { token, keyHash, last4 } = generateApiKey();

    expect(token.startsWith("rb_")).toBe(true);
    expect(keyHash).toBe(hashToken(token));
    expect(last4).toBe(token.slice(-4));
    expect(keyHash).not.toBe(token);
  });

  it("produces a different token on each call", () => {
    expect(generateApiKey().token).not.toBe(generateApiKey().token);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter admin-api test api-key-token`
Expected: FAIL — `./api-key-token` not found.

- [ ] **Step 3: Write the implementation**

Create `apps/admin-api/src/modules/api-keys/api-key-token.ts`:

```ts
import { createHash, randomBytes } from "node:crypto";

const PREFIX = "rb_";

export type GeneratedApiKey = {
  token: string;
  keyHash: string;
  last4: string;
};

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function generateApiKey(): GeneratedApiKey {
  const token = PREFIX + randomBytes(32).toString("base64url");

  return {
    token,
    keyHash: hashToken(token),
    last4: token.slice(-4),
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter admin-api test api-key-token`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
pnpm exec biome check --write apps/admin-api/src/modules/api-keys/api-key-token.ts apps/admin-api/src/modules/api-keys/api-key-token.spec.ts
git add apps/admin-api/src/modules/api-keys/api-key-token.ts apps/admin-api/src/modules/api-keys/api-key-token.spec.ts
git commit -m "feat(api-keys-api): opaque token + sha256 hash helper"
```

---

### Task 4: API module scaffolding — types, cursor, DTOs, abstract repository

**Files:**
- Create: `apps/admin-api/src/modules/api-keys/@types/index.ts`
- Create: `apps/admin-api/src/modules/api-keys/cursor.ts`
- Test: `apps/admin-api/src/modules/api-keys/cursor.spec.ts`
- Create: `apps/admin-api/src/modules/api-keys/inputs/create.ts`
- Create: `apps/admin-api/src/modules/api-keys/inputs/update.ts`
- Create: `apps/admin-api/src/modules/api-keys/inputs/list-query.ts`
- Create: `apps/admin-api/src/modules/api-keys/outputs/api-key.ts`
- Create: `apps/admin-api/src/modules/api-keys/outputs/create.ts`
- Create: `apps/admin-api/src/modules/api-keys/outputs/list.ts`
- Create: `apps/admin-api/src/modules/api-keys/api-keys.repository.ts`

**Interfaces:**
- Produces (types): `ApiKey`, `CreateApiKeyData`, `UpdateApiKeyData`, `ApiKeysCursor`, `ListApiKeysParams`, `ListApiKeysResult`.
- Produces (cursor): `encodeCursor(c: ApiKeysCursor): string`, `decodeCursor(raw?: string): ApiKeysCursor | null`.
- Produces (DTOs): `CreateApiKeyInput`, `UpdateApiKeyInput`, `ListApiKeysQuery`, `ApiKeyOutput`, `CreatedApiKeyOutput`, `ListApiKeysOutput`.
- Produces (abstract): `ApiKeysRepository` with `getByID`, `list`, `create`, `updateName`, `revoke`.
- Consumes: contracts schemas from Task 1.

- [ ] **Step 1: Write the failing test (cursor)**

Create `apps/admin-api/src/modules/api-keys/cursor.spec.ts`:

```ts
import { describe, expect, it } from "vitest";
import { decodeCursor, encodeCursor } from "./cursor";

describe("api-keys cursor", () => {
  it("round-trips a cursor", () => {
    const cursor = {
      createdAt: new Date("2026-06-18T12:00:00.000Z"),
      id: "018f8c2a-0000-7000-8000-000000000000",
    };

    expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
  });

  it("returns null for undefined input", () => {
    expect(decodeCursor(undefined)).toBeNull();
  });

  it("returns null for malformed input", () => {
    expect(decodeCursor("not-valid-base64-json")).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter admin-api test api-keys/cursor`
Expected: FAIL — `./cursor` not found.

- [ ] **Step 3: Write the types**

Create `apps/admin-api/src/modules/api-keys/@types/index.ts`:

```ts
export type ApiKey = {
  id: string;
  customerId: string;
  name: string;
  last4: string;
  keyHash: string;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  createdAt: Date;
  modifiedAt: Date | null;
};

export type CreateApiKeyData = {
  customerId: string;
  name: string;
  keyHash: string;
  last4: string;
};

export type UpdateApiKeyData = {
  name: string;
};

export type ApiKeysCursor = {
  createdAt: Date;
  id: string;
};

export type ListApiKeysParams = {
  customerId: string;
  limit: number;
  cursor?: ApiKeysCursor;
};

export type ListApiKeysResult = {
  items: ApiKey[];
  nextCursor: ApiKeysCursor | null;
};
```

- [ ] **Step 4: Write the cursor codec**

Create `apps/admin-api/src/modules/api-keys/cursor.ts`:

```ts
import type { ApiKeysCursor } from "./@types";

export function encodeCursor(cursor: ApiKeysCursor): string {
  const payload = JSON.stringify({
    createdAt: cursor.createdAt.toISOString(),
    id: cursor.id,
  });

  return Buffer.from(payload, "utf8").toString("base64url");
}

export function decodeCursor(raw: string | undefined): ApiKeysCursor | null {
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf8"),
    ) as { createdAt: string; id: string };

    const createdAt = new Date(parsed.createdAt);

    if (Number.isNaN(createdAt.getTime()) || typeof parsed.id !== "string") {
      return null;
    }

    return { createdAt, id: parsed.id };
  } catch {
    return null;
  }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm --filter admin-api test api-keys/cursor`
Expected: PASS.

- [ ] **Step 6: Write the DTOs**

Create `apps/admin-api/src/modules/api-keys/inputs/create.ts`:

```ts
import { createApiKeyInputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class CreateApiKeyInput extends createZodDto(createApiKeyInputSchema) {}
```

Create `apps/admin-api/src/modules/api-keys/inputs/update.ts`:

```ts
import { updateApiKeyInputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class UpdateApiKeyInput extends createZodDto(updateApiKeyInputSchema) {}
```

Create `apps/admin-api/src/modules/api-keys/inputs/list-query.ts`:

```ts
import { listApiKeysQuerySchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class ListApiKeysQuery extends createZodDto(listApiKeysQuerySchema) {}
```

Create `apps/admin-api/src/modules/api-keys/outputs/api-key.ts`:

```ts
import { apiKeyOutputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class ApiKeyOutput extends createZodDto(apiKeyOutputSchema) {}
```

Create `apps/admin-api/src/modules/api-keys/outputs/create.ts`:

```ts
import { createApiKeyOutputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class CreatedApiKeyOutput extends createZodDto(
  createApiKeyOutputSchema,
) {}
```

Create `apps/admin-api/src/modules/api-keys/outputs/list.ts`:

```ts
import { listApiKeysOutputSchema } from "@route-bastion/contracts";
import { createZodDto } from "nestjs-zod";

export class ListApiKeysOutput extends createZodDto(listApiKeysOutputSchema) {}
```

- [ ] **Step 7: Write the abstract repository**

Create `apps/admin-api/src/modules/api-keys/api-keys.repository.ts`:

```ts
import type {
  ApiKey,
  CreateApiKeyData,
  ListApiKeysParams,
  ListApiKeysResult,
} from "./@types";

export abstract class ApiKeysRepository {
  abstract getByID(customerId: string, id: string): Promise<ApiKey | null>;
  abstract list(params: ListApiKeysParams): Promise<ListApiKeysResult>;
  abstract create(data: CreateApiKeyData): Promise<ApiKey>;
  abstract updateName(
    customerId: string,
    id: string,
    name: string,
  ): Promise<ApiKey>;
  abstract revoke(customerId: string, id: string): Promise<void>;
}
```

- [ ] **Step 8: Type-check and commit**

Run: `pnpm --filter admin-api test api-keys/cursor` (still PASS)

```bash
pnpm exec biome check --write apps/admin-api/src/modules/api-keys
git add apps/admin-api/src/modules/api-keys
git commit -m "feat(api-keys-api): module types, cursor, DTOs and repository contract"
```

---

### Task 5: API service

**Files:**
- Create: `apps/admin-api/src/modules/api-keys/api-keys.service.ts`
- Test: `apps/admin-api/src/modules/api-keys/api-keys.service.spec.ts`

**Interfaces:**
- Consumes: `ApiKeysRepository` (Task 4), `CustomersRepository` (`@Modules/customers/customers.repository`, has `getByID(id): Promise<Customer | null>`), `generateApiKey` (Task 3), cursor codec (Task 4), `Result` (`@Types/result`), `NotFoundException` (`@Shared/exceptions/not-found.exception`).
- Produces: `ApiKeysService` with
  - `create(customerId, CreateApiKeyInput): Promise<Result<NotFoundException, CreatedApiKey>>`
  - `list(customerId, ListApiKeysQuery): Promise<Result<NotFoundException, ListApiKeysOutput>>`
  - `update(customerId, id, UpdateApiKeyInput): Promise<Result<NotFoundException, ApiKey>>`
  - `revoke(customerId, id): Promise<Result<NotFoundException, null>>`

- [ ] **Step 1: Write the failing test**

Create `apps/admin-api/src/modules/api-keys/api-keys.service.spec.ts`:

```ts
import { CustomersRepository } from "@Modules/customers/customers.repository";
import { NotFoundException } from "@Shared/exceptions/not-found.exception";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiKey } from "./@types";
import { ApiKeysRepository } from "./api-keys.repository";
import { ApiKeysService } from "./api-keys.service";

vi.mock("./api-key-token", () => ({
  generateApiKey: () => ({
    token: "rb_secret-token",
    keyHash: "sha256hash",
    last4: "oken",
  }),
}));

const CUSTOMER_ID = "018f8c2a-0000-7000-8000-0000000000c0";
const KEY_ID = "018f8c2a-0000-7000-8000-0000000000a0";

function makeApiKey(overrides: Partial<ApiKey> = {}): ApiKey {
  return {
    id: KEY_ID,
    customerId: CUSTOMER_ID,
    name: "Produção",
    last4: "oken",
    keyHash: "sha256hash",
    revokedAt: null,
    lastUsedAt: null,
    createdAt: new Date("2026-06-18T12:00:00.000Z"),
    modifiedAt: null,
    ...overrides,
  };
}

function makeRepo(): ApiKeysRepository {
  return {
    getByID: vi.fn(),
    list: vi.fn(),
    create: vi.fn(),
    updateName: vi.fn(),
    revoke: vi.fn(),
  } as unknown as ApiKeysRepository;
}

function makeCustomers(exists = true): CustomersRepository {
  return {
    getByID: vi
      .fn()
      .mockResolvedValue(exists ? { id: CUSTOMER_ID, name: "Acme Ltda" } : null),
  } as unknown as CustomersRepository;
}

describe("ApiKeysService.create", () => {
  let repo: ApiKeysRepository;

  beforeEach(() => {
    repo = makeRepo();
  });

  it("returns NotFoundException when the customer does not exist", async () => {
    const service = new ApiKeysService(repo, makeCustomers(false));

    const [error, output] = await service.create(CUSTOMER_ID, { name: "CI" });

    expect(output).toBeNull();
    expect(error).toBeInstanceOf(NotFoundException);
    expect(repo.create).not.toHaveBeenCalled();
  });

  it("generates a key and returns the one-time secret", async () => {
    vi.mocked(repo.create).mockResolvedValue(makeApiKey({ name: "CI" }));
    const service = new ApiKeysService(repo, makeCustomers());

    const [error, output] = await service.create(CUSTOMER_ID, { name: "CI" });

    expect(error).toBeNull();
    expect(repo.create).toHaveBeenCalledWith({
      customerId: CUSTOMER_ID,
      name: "CI",
      keyHash: "sha256hash",
      last4: "oken",
    });
    expect(output).toEqual({
      id: KEY_ID,
      name: "CI",
      last4: "oken",
      secret: "rb_secret-token",
      createdAt: "2026-06-18T12:00:00.000Z",
    });
  });
});

describe("ApiKeysService.list", () => {
  it("returns NotFoundException when the customer is missing", async () => {
    const service = new ApiKeysService(makeRepo(), makeCustomers(false));

    const [error] = await service.list(CUSTOMER_ID, {});

    expect(error).toBeInstanceOf(NotFoundException);
  });

  it("returns the customer envelope and derives status", async () => {
    const repo = makeRepo();
    vi.mocked(repo.list).mockResolvedValue({
      items: [makeApiKey({ revokedAt: new Date("2026-06-18T13:00:00.000Z") })],
      nextCursor: null,
    });
    const service = new ApiKeysService(repo, makeCustomers());

    const [error, output] = await service.list(CUSTOMER_ID, {});

    expect(error).toBeNull();
    expect(output?.customer).toEqual({ id: CUSTOMER_ID, name: "Acme Ltda" });
    expect(output?.items[0].status).toBe("revoked");
    expect(output?.items[0].revokedAt).toBe("2026-06-18T13:00:00.000Z");
  });
});

describe("ApiKeysService.update", () => {
  it("returns NotFoundException when the key does not exist", async () => {
    const repo = makeRepo();
    vi.mocked(repo.getByID).mockResolvedValue(null);
    const service = new ApiKeysService(repo, makeCustomers());

    const [error] = await service.update(CUSTOMER_ID, KEY_ID, { name: "Novo" });

    expect(error).toBeInstanceOf(NotFoundException);
    expect(repo.updateName).not.toHaveBeenCalled();
  });

  it("renames an existing key", async () => {
    const repo = makeRepo();
    vi.mocked(repo.getByID).mockResolvedValue(makeApiKey());
    vi.mocked(repo.updateName).mockResolvedValue(
      makeApiKey({
        name: "Novo",
        modifiedAt: new Date("2026-06-18T14:00:00.000Z"),
      }),
    );
    const service = new ApiKeysService(repo, makeCustomers());

    const [error, output] = await service.update(CUSTOMER_ID, KEY_ID, {
      name: "Novo",
    });

    expect(error).toBeNull();
    expect(repo.updateName).toHaveBeenCalledWith(CUSTOMER_ID, KEY_ID, "Novo");
    expect(output?.name).toBe("Novo");
  });
});

describe("ApiKeysService.revoke", () => {
  it("returns NotFoundException when the key is already revoked", async () => {
    const repo = makeRepo();
    vi.mocked(repo.getByID).mockResolvedValue(
      makeApiKey({ revokedAt: new Date("2026-06-18T13:00:00.000Z") }),
    );
    const service = new ApiKeysService(repo, makeCustomers());

    const [error] = await service.revoke(CUSTOMER_ID, KEY_ID);

    expect(error).toBeInstanceOf(NotFoundException);
    expect(repo.revoke).not.toHaveBeenCalled();
  });

  it("revokes an active key", async () => {
    const repo = makeRepo();
    vi.mocked(repo.getByID).mockResolvedValue(makeApiKey());
    const service = new ApiKeysService(repo, makeCustomers());

    const [error, value] = await service.revoke(CUSTOMER_ID, KEY_ID);

    expect(error).toBeNull();
    expect(value).toBeNull();
    expect(repo.revoke).toHaveBeenCalledWith(CUSTOMER_ID, KEY_ID);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter admin-api test api-keys.service`
Expected: FAIL — `./api-keys.service` not found.

- [ ] **Step 3: Write the service**

Create `apps/admin-api/src/modules/api-keys/api-keys.service.ts`:

```ts
import { CustomersRepository } from "@Modules/customers/customers.repository";
import { NotFoundException } from "@Shared/exceptions/not-found.exception";
import { Result } from "@Types/result";
import { Injectable } from "@nestjs/common";
import type {
  ApiKey as ApiKeyOutputDto,
  CreatedApiKey,
  ListApiKeysOutput,
  ListApiKeysQuery,
} from "@route-bastion/contracts";
import type { ApiKey } from "./@types";
import { generateApiKey } from "./api-key-token";
import { ApiKeysRepository } from "./api-keys.repository";
import { decodeCursor, encodeCursor } from "./cursor";
import { CreateApiKeyInput } from "./inputs/create";
import { UpdateApiKeyInput } from "./inputs/update";

@Injectable()
export class ApiKeysService {
  constructor(
    private readonly repository: ApiKeysRepository,
    private readonly customers: CustomersRepository,
  ) {}

  async create(
    customerId: string,
    input: CreateApiKeyInput,
  ): Promise<Result<NotFoundException, CreatedApiKey>> {
    const customer = await this.customers.getByID(customerId);

    if (!customer) {
      return [new NotFoundException("Customer not found"), null];
    }

    const { token, keyHash, last4 } = generateApiKey();

    const created = await this.repository.create({
      customerId,
      name: input.name,
      keyHash,
      last4,
    });

    return [
      null,
      {
        id: created.id,
        name: created.name,
        last4: created.last4,
        secret: token,
        createdAt: created.createdAt.toISOString(),
      },
    ];
  }

  async list(
    customerId: string,
    query: ListApiKeysQuery,
  ): Promise<Result<NotFoundException, ListApiKeysOutput>> {
    const customer = await this.customers.getByID(customerId);

    if (!customer) {
      return [new NotFoundException("Customer not found"), null];
    }

    const cursor = query.cursor ? decodeCursor(query.cursor) : null;

    const result = await this.repository.list({
      customerId,
      limit: 10,
      cursor: cursor ?? undefined,
    });

    return [
      null,
      {
        customer: { id: customer.id, name: customer.name },
        items: result.items.map(toOutput),
        nextCursor: result.nextCursor ? encodeCursor(result.nextCursor) : null,
      },
    ];
  }

  async update(
    customerId: string,
    id: string,
    input: UpdateApiKeyInput,
  ): Promise<Result<NotFoundException, ApiKeyOutputDto>> {
    const customer = await this.customers.getByID(customerId);

    if (!customer) {
      return [new NotFoundException("Customer not found"), null];
    }

    const existing = await this.repository.getByID(customerId, id);

    if (!existing) {
      return [new NotFoundException("API key not found"), null];
    }

    const updated = await this.repository.updateName(customerId, id, input.name);

    return [null, toOutput(updated)];
  }

  async revoke(
    customerId: string,
    id: string,
  ): Promise<Result<NotFoundException, null>> {
    const customer = await this.customers.getByID(customerId);

    if (!customer) {
      return [new NotFoundException("Customer not found"), null];
    }

    const existing = await this.repository.getByID(customerId, id);

    if (!existing || existing.revokedAt) {
      return [new NotFoundException("API key not found"), null];
    }

    await this.repository.revoke(customerId, id);

    return [null, null];
  }
}

function toOutput(apiKey: ApiKey): ApiKeyOutputDto {
  return {
    id: apiKey.id,
    name: apiKey.name,
    last4: apiKey.last4,
    status: apiKey.revokedAt ? "revoked" : "active",
    lastUsedAt: apiKey.lastUsedAt?.toISOString() ?? null,
    revokedAt: apiKey.revokedAt?.toISOString() ?? null,
    createdAt: apiKey.createdAt.toISOString(),
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter admin-api test api-keys.service`
Expected: PASS (all 8 cases).

- [ ] **Step 5: Commit**

```bash
pnpm exec biome check --write apps/admin-api/src/modules/api-keys/api-keys.service.ts apps/admin-api/src/modules/api-keys/api-keys.service.spec.ts
git add apps/admin-api/src/modules/api-keys/api-keys.service.ts apps/admin-api/src/modules/api-keys/api-keys.service.spec.ts
git commit -m "feat(api-keys-api): service with reveal-once create, list, rename, revoke"
```

---

### Task 6: API integration — Drizzle repo, controller, module wiring, e2e

**Files:**
- Create: `apps/admin-api/src/modules/infra/database/drizzle/repositories/drizzle-api-keys.repository.ts`
- Create: `apps/admin-api/src/modules/api-keys/api-keys.controller.ts`
- Create: `apps/admin-api/src/modules/api-keys/api-keys.module.ts`
- Modify: `apps/admin-api/src/modules/infra/database/database.module.ts`
- Modify: `apps/admin-api/src/app.module.ts`
- Test: `apps/admin-api/test/api-keys.e2e-spec.ts`

**Interfaces:**
- Consumes: `ApiKeysRepository`, `ApiKeysService`, DTOs, `DrizzleService`, `apiKeys` table.
- Produces: `DrizzleApiKeysRepository`, `ApiKeysController` (`customers/:customerId/api-keys`), `ApiKeysModule`; `ApiKeysRepository` provided+exported by `DatabaseModule`; `ApiKeysModule` registered in `AppModule`.

- [ ] **Step 1: Write the Drizzle repository**

Create `apps/admin-api/src/modules/infra/database/drizzle/repositories/drizzle-api-keys.repository.ts`:

```ts
import type {
  ApiKey,
  CreateApiKeyData,
  ListApiKeysParams,
  ListApiKeysResult,
} from "@Modules/api-keys/@types";
import { ApiKeysRepository } from "@Modules/api-keys/api-keys.repository";
import { Injectable } from "@nestjs/common";
import { and, desc, eq, lt, or, type SQL } from "drizzle-orm";
import { DrizzleService } from "../drizzle.service";
import { apiKeys } from "../tables/api-keys";

@Injectable()
export class DrizzleApiKeysRepository extends ApiKeysRepository {
  constructor(private readonly drizzle: DrizzleService) {
    super();
  }

  async getByID(customerId: string, id: string): Promise<ApiKey | null> {
    const [row] = await this.drizzle.db
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.id, id), eq(apiKeys.customerId, customerId)))
      .limit(1);

    return row ?? null;
  }

  async list(params: ListApiKeysParams): Promise<ListApiKeysResult> {
    const conditions: (SQL | undefined)[] = [
      eq(apiKeys.customerId, params.customerId),
    ];

    if (params.cursor) {
      conditions.push(
        or(
          lt(apiKeys.createdAt, params.cursor.createdAt),
          and(
            eq(apiKeys.createdAt, params.cursor.createdAt),
            lt(apiKeys.id, params.cursor.id),
          ),
        ),
      );
    }

    const rows = await this.drizzle.db
      .select()
      .from(apiKeys)
      .where(and(...conditions))
      .orderBy(desc(apiKeys.createdAt), desc(apiKeys.id))
      .limit(params.limit + 1);

    const hasMore = rows.length > params.limit;
    const items = hasMore ? rows.slice(0, params.limit) : rows;
    const last = items.at(-1);

    const nextCursor =
      hasMore && last ? { createdAt: last.createdAt, id: last.id } : null;

    return { items, nextCursor };
  }

  async create(data: CreateApiKeyData): Promise<ApiKey> {
    const [created] = await this.drizzle.db
      .insert(apiKeys)
      .values({
        customerId: data.customerId,
        name: data.name,
        keyHash: data.keyHash,
        last4: data.last4,
      })
      .returning();

    return created;
  }

  async updateName(
    customerId: string,
    id: string,
    name: string,
  ): Promise<ApiKey> {
    const [updated] = await this.drizzle.db
      .update(apiKeys)
      .set({ name, modifiedAt: new Date() })
      .where(and(eq(apiKeys.id, id), eq(apiKeys.customerId, customerId)))
      .returning();

    return updated;
  }

  async revoke(customerId: string, id: string): Promise<void> {
    await this.drizzle.db
      .update(apiKeys)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiKeys.id, id), eq(apiKeys.customerId, customerId)));
  }
}
```

- [ ] **Step 2: Write the controller**

Create `apps/admin-api/src/modules/api-keys/api-keys.controller.ts`:

```ts
import { ErrorOutput } from "@Shared/http/outputs/error";
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import {
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiTags,
} from "@nestjs/swagger";
import { ZodResponse } from "nestjs-zod";
import { ApiKeysService } from "./api-keys.service";
import { CreateApiKeyInput } from "./inputs/create";
import { ListApiKeysQuery } from "./inputs/list-query";
import { UpdateApiKeyInput } from "./inputs/update";
import { ApiKeyOutput } from "./outputs/api-key";
import { CreatedApiKeyOutput } from "./outputs/create";
import { ListApiKeysOutput } from "./outputs/list";

@Controller("customers/:customerId/api-keys")
@ApiTags("api-keys")
export class ApiKeysController {
  constructor(private readonly service: ApiKeysService) {}

  @Post()
  @ZodResponse({
    status: HttpStatus.CREATED,
    type: CreatedApiKeyOutput,
    description: "Created an API key; the plaintext secret is returned once",
  })
  @ApiNotFoundResponse({
    type: ErrorOutput.Output,
    description: "No customer found with the provided ID",
  })
  async create(
    @Param("customerId", ParseUUIDPipe) customerId: string,
    @Body() input: CreateApiKeyInput,
  ): Promise<CreatedApiKeyOutput> {
    const [error, output] = await this.service.create(customerId, input);

    if (error) {
      throw new NotFoundException({ error: error.message });
    }

    return output;
  }

  @Get()
  @ZodResponse({
    status: HttpStatus.OK,
    type: ListApiKeysOutput,
    description: "Paginated list of the customer's API keys",
  })
  @ApiNotFoundResponse({
    type: ErrorOutput.Output,
    description: "No customer found with the provided ID",
  })
  async list(
    @Param("customerId", ParseUUIDPipe) customerId: string,
    @Query() query: ListApiKeysQuery,
  ): Promise<ListApiKeysOutput> {
    const [error, output] = await this.service.list(customerId, query);

    if (error) {
      throw new NotFoundException({ error: error.message });
    }

    return output;
  }

  @Put(":id")
  @ZodResponse({
    status: HttpStatus.OK,
    type: ApiKeyOutput,
    description: "Renamed the API key",
  })
  @ApiNotFoundResponse({
    type: ErrorOutput.Output,
    description: "No customer or API key found with the provided IDs",
  })
  async update(
    @Param("customerId", ParseUUIDPipe) customerId: string,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() input: UpdateApiKeyInput,
  ): Promise<ApiKeyOutput> {
    const [error, output] = await this.service.update(customerId, id, input);

    if (error) {
      throw new NotFoundException({ error: error.message });
    }

    return output;
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: "Revoked the API key" })
  @ApiNotFoundResponse({
    type: ErrorOutput.Output,
    description: "No active API key found with the provided IDs",
  })
  async revoke(
    @Param("customerId", ParseUUIDPipe) customerId: string,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    const [error] = await this.service.revoke(customerId, id);

    if (error) {
      throw new NotFoundException({ error: error.message });
    }
  }
}
```

- [ ] **Step 3: Write the module and wire DI**

Create `apps/admin-api/src/modules/api-keys/api-keys.module.ts`:

```ts
import { DatabaseModule } from "@Modules/infra/database/database.module";
import { Module } from "@nestjs/common";
import { ApiKeysController } from "./api-keys.controller";
import { ApiKeysService } from "./api-keys.service";

@Module({
  imports: [DatabaseModule],
  providers: [ApiKeysService],
  controllers: [ApiKeysController],
})
export class ApiKeysModule {}
```

In `apps/admin-api/src/modules/infra/database/database.module.ts`, import the new repo and register/export `ApiKeysRepository`:

```ts
import { ApiKeysRepository } from "@Modules/api-keys/api-keys.repository";
import { AdminsRepository } from "@Modules/admins/admins.repository";
import { CustomersRepository } from "@Modules/customers/customers.repository";
import { Module } from "@nestjs/common";
import { DrizzleService } from "./drizzle/drizzle.service";
import { DrizzleAdminsRepository } from "./drizzle/repositories/drizzle-admins.repository";
import { DrizzleApiKeysRepository } from "./drizzle/repositories/drizzle-api-keys.repository";
import { DrizzleCustomersRepository } from "./drizzle/repositories/drizzle-customers.repository";

@Module({
  providers: [
    DrizzleService,
    {
      provide: AdminsRepository,
      useClass: DrizzleAdminsRepository,
    },
    {
      provide: CustomersRepository,
      useClass: DrizzleCustomersRepository,
    },
    {
      provide: ApiKeysRepository,
      useClass: DrizzleApiKeysRepository,
    },
  ],
  exports: [
    DrizzleService,
    AdminsRepository,
    CustomersRepository,
    ApiKeysRepository,
  ],
})
export class DatabaseModule {}
```

In `apps/admin-api/src/app.module.ts`, register `ApiKeysModule` (add the import and the entry in `imports`):

```ts
import { ApiKeysModule } from "@Modules/api-keys/api-keys.module";
```
```ts
    DatabaseModule,
    AdminsModule,
    CustomersModule,
    ApiKeysModule,
```

- [ ] **Step 4: Write the e2e test**

Create `apps/admin-api/test/api-keys.e2e-spec.ts`:

```ts
import { createHash } from "node:crypto";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { Pool } from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module";

let app: NestFastifyApplication;
let pool: Pool;

const VALID_CNPJ = "11222333000181";
const MISSING_ID = "018f8c2a-0000-7000-8000-0000000000ff";

async function createCustomer(): Promise<string> {
  const res = await request(app.getHttpServer())
    .post("/customers")
    .send({ name: "Acme Ltda", businessIdentifier: VALID_CNPJ });

  return res.body.id;
}

function createKey(customerId: string, name = "Produção") {
  return request(app.getHttpServer())
    .post(`/customers/${customerId}/api-keys`)
    .send({ name });
}

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  app = moduleRef.createNestApplication<NestFastifyApplication>(
    new FastifyAdapter(),
  );
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  pool = new Pool({ connectionString: process.env.DATABASE_URL });
});

afterAll(async () => {
  await pool.end();
  await app.close();
});

beforeEach(async () => {
  await pool.query("TRUNCATE customers RESTART IDENTITY CASCADE");
});

describe("api-keys e2e", () => {
  it("creates a key and returns the one-time secret (201)", async () => {
    const customerId = await createCustomer();
    const res = await createKey(customerId, "CI");

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: "CI" });
    expect(typeof res.body.secret).toBe("string");
    expect(res.body.secret.startsWith("rb_")).toBe(true);
    expect(res.body.last4).toBe(res.body.secret.slice(-4));
    expect(res.body.keyHash).toBeUndefined();

    const { rows } = await pool.query(
      "SELECT key_hash FROM api_keys WHERE id = $1",
      [res.body.id],
    );
    const expectedHash = createHash("sha256")
      .update(res.body.secret)
      .digest("hex");
    expect(rows[0].key_hash).toBe(expectedHash);
  });

  it("rejects an empty name with 422", async () => {
    const customerId = await createCustomer();
    const res = await createKey(customerId, "");

    expect(res.status).toBe(422);
  });

  it("returns 404 when the customer does not exist", async () => {
    const res = await createKey(MISSING_ID, "CI");

    expect(res.status).toBe(404);
  });

  it("lists active and revoked keys with derived status and customer envelope", async () => {
    const customerId = await createCustomer();
    const active = await createKey(customerId, "Active");
    const revoked = await createKey(customerId, "Revoked");
    await request(app.getHttpServer()).delete(
      `/customers/${customerId}/api-keys/${revoked.body.id}`,
    );

    const list = await request(app.getHttpServer()).get(
      `/customers/${customerId}/api-keys`,
    );

    expect(list.status).toBe(200);
    expect(list.body.customer).toMatchObject({
      id: customerId,
      name: "Acme Ltda",
    });
    expect(list.body.items).toHaveLength(2);
    const statuses: Record<string, string> = Object.fromEntries(
      list.body.items.map((k: { id: string; status: string }) => [
        k.id,
        k.status,
      ]),
    );
    expect(statuses[active.body.id]).toBe("active");
    expect(statuses[revoked.body.id]).toBe("revoked");
  });

  it("paginates with a cursor of 10", async () => {
    const customerId = await createCustomer();
    for (let i = 0; i < 12; i++) {
      // biome-ignore lint/performance/noAwaitInLoops: sequential creation gives deterministic created_at ordering
      await createKey(customerId, `Key ${i}`);
    }

    const first = await request(app.getHttpServer()).get(
      `/customers/${customerId}/api-keys`,
    );
    expect(first.body.items).toHaveLength(10);
    expect(first.body.nextCursor).not.toBeNull();

    const second = await request(app.getHttpServer())
      .get(`/customers/${customerId}/api-keys`)
      .query({ cursor: first.body.nextCursor });
    expect(second.body.items).toHaveLength(2);
    expect(second.body.nextCursor).toBeNull();
  });

  it("renames a key (200) and 404s for a missing key", async () => {
    const customerId = await createCustomer();
    const created = await createKey(customerId, "Old");

    const res = await request(app.getHttpServer())
      .put(`/customers/${customerId}/api-keys/${created.body.id}`)
      .send({ name: "New" });
    expect(res.status).toBe(200);
    expect(res.body.name).toBe("New");

    const missing = await request(app.getHttpServer())
      .put(`/customers/${customerId}/api-keys/${MISSING_ID}`)
      .send({ name: "X" });
    expect(missing.status).toBe(404);
  });

  it("revokes a key (204) and 404s on re-revoke", async () => {
    const customerId = await createCustomer();
    const created = await createKey(customerId, "Temp");

    const del = await request(app.getHttpServer()).delete(
      `/customers/${customerId}/api-keys/${created.body.id}`,
    );
    expect(del.status).toBe(204);

    const { rows } = await pool.query(
      "SELECT revoked_at FROM api_keys WHERE id = $1",
      [created.body.id],
    );
    expect(rows[0].revoked_at).not.toBeNull();

    const again = await request(app.getHttpServer()).delete(
      `/customers/${customerId}/api-keys/${created.body.id}`,
    );
    expect(again.status).toBe(404);
  });
});
```

- [ ] **Step 5: Run unit + e2e**

Run: `pnpm --filter admin-api test`
Expected: PASS (all unit suites including api-keys).

Start the dev database and ensure migrations (incl. `0002`) are applied, then:
Run: `pnpm --filter admin-api test:e2e`
Expected: PASS (customers + api-keys e2e).

- [ ] **Step 6: Commit**

```bash
pnpm exec biome check --write apps/admin-api/src apps/admin-api/test/api-keys.e2e-spec.ts
git add apps/admin-api/src apps/admin-api/test/api-keys.e2e-spec.ts
git commit -m "feat(api-keys-api): Drizzle repo, nested controller, module wiring + e2e"
```

---

### Task 7: UI units — format, service, form

**Files:**
- Create: `apps/admin-ui/src/shared/format/api-key.ts`
- Test: `apps/admin-ui/src/shared/format/api-key.spec.ts`
- Create: `apps/admin-ui/src/modules/api-keys/services/api-keys.service.ts`
- Test: `apps/admin-ui/src/modules/api-keys/services/api-keys.service.spec.ts`
- Create: `apps/admin-ui/src/modules/api-keys/form.ts`
- Test: `apps/admin-ui/src/modules/api-keys/form.spec.ts`

**Interfaces:**
- Produces: `formatApiKey(last4: string): string`; `ApiKeysService.{list,create,update,remove}` (all take `customerId` first); `apiKeyFormSchema`, `ApiKeyFormValues`, `toApiKeyInput`.
- Consumes: `http` (`@/shared/http/client`), contracts types.

- [ ] **Step 1: Write the failing tests**

Create `apps/admin-ui/src/shared/format/api-key.spec.ts`:

```ts
import { describe, expect, it } from "vitest";
import { formatApiKey } from "./api-key";

describe("formatApiKey", () => {
  it("renders the prefix with the last 4 characters", () => {
    expect(formatApiKey("aZ2x")).toBe("rb_…aZ2x");
  });
});
```

Create `apps/admin-ui/src/modules/api-keys/services/api-keys.service.spec.ts`:

```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiKeysService } from "./api-keys.service";

const CUSTOMER_ID = "018f8c2a-0000-7000-8000-0000000000c0";

function mockFetch(body: unknown, status = 200) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const req = input as Request;
    if (req.body) {
      (req as unknown as Record<string, unknown>)._capturedBody =
        await req.json();
    }
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ApiKeysService", () => {
  it("list() builds the nested URL with cursor", async () => {
    const fetchSpy = mockFetch({
      customer: { id: CUSTOMER_ID, name: "Acme" },
      items: [],
      nextCursor: null,
    });

    await ApiKeysService.list(CUSTOMER_ID, { cursor: "abc" });

    const request = fetchSpy.mock.calls[0]![0] as Request;
    expect(request.method).toBe("GET");
    expect(request.url).toBe(
      `http://localhost:3000/api/customers/${CUSTOMER_ID}/api-keys?cursor=abc`,
    );
  });

  it("create() POSTs the json body to the nested URL", async () => {
    const fetchSpy = mockFetch({ id: "1", secret: "rb_x" }, 201);

    await ApiKeysService.create(CUSTOMER_ID, { name: "CI" });

    const request = fetchSpy.mock.calls[0]![0] as Request;
    expect(request.method).toBe("POST");
    expect(request.url).toBe(
      `http://localhost:3000/api/customers/${CUSTOMER_ID}/api-keys`,
    );
    expect(
      (request as unknown as Record<string, unknown>)._capturedBody,
    ).toEqual({ name: "CI" });
  });

  it("update() PUTs to the nested key URL", async () => {
    const fetchSpy = mockFetch({ id: "1" });

    await ApiKeysService.update(CUSTOMER_ID, "1", { name: "New" });

    const request = fetchSpy.mock.calls[0]![0] as Request;
    expect(request.method).toBe("PUT");
    expect(request.url).toBe(
      `http://localhost:3000/api/customers/${CUSTOMER_ID}/api-keys/1`,
    );
  });

  it("remove() DELETEs the nested key URL", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(null, { status: 204 }),
    );

    await ApiKeysService.remove(CUSTOMER_ID, "1");

    const request = vi.mocked(globalThis.fetch).mock.calls[0]![0] as Request;
    expect(request.method).toBe("DELETE");
    expect(request.url).toBe(
      `http://localhost:3000/api/customers/${CUSTOMER_ID}/api-keys/1`,
    );
  });
});
```

Create `apps/admin-ui/src/modules/api-keys/form.spec.ts`:

```ts
import { describe, expect, it } from "vitest";
import { apiKeyFormSchema, toApiKeyInput } from "./form";

describe("apiKeyFormSchema", () => {
  it("rejects an empty name", () => {
    expect(apiKeyFormSchema.safeParse({ name: "" }).success).toBe(false);
  });

  it("accepts a name", () => {
    expect(apiKeyFormSchema.safeParse({ name: "CI" }).success).toBe(true);
  });
});

describe("toApiKeyInput", () => {
  it("maps the name", () => {
    expect(toApiKeyInput({ name: "CI" })).toEqual({ name: "CI" });
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter admin-ui exec vitest run src/shared/format/api-key.spec.ts src/modules/api-keys`
Expected: FAIL — modules not found.

- [ ] **Step 3: Write the implementations**

Create `apps/admin-ui/src/shared/format/api-key.ts`:

```ts
export function formatApiKey(last4: string): string {
  return `rb_…${last4}`;
}
```

Create `apps/admin-ui/src/modules/api-keys/services/api-keys.service.ts`:

```ts
import type {
  ApiKey,
  CreateApiKeyInput,
  CreatedApiKey,
  ListApiKeysOutput,
  ListApiKeysQuery,
  UpdateApiKeyInput,
} from "@route-bastion/contracts";
import { http } from "@/shared/http/client";

function listParams(query: ListApiKeysQuery): Record<string, string> {
  const params: Record<string, string> = {};

  if (query.cursor) {
    params.cursor = query.cursor;
  }

  return params;
}

export class ApiKeysService {
  static list(
    customerId: string,
    query: ListApiKeysQuery,
  ): Promise<ListApiKeysOutput> {
    return http
      .get(`customers/${customerId}/api-keys`, {
        searchParams: listParams(query),
      })
      .json<ListApiKeysOutput>();
  }

  static create(
    customerId: string,
    input: CreateApiKeyInput,
  ): Promise<CreatedApiKey> {
    return http
      .post(`customers/${customerId}/api-keys`, { json: input })
      .json<CreatedApiKey>();
  }

  static update(
    customerId: string,
    id: string,
    input: UpdateApiKeyInput,
  ): Promise<ApiKey> {
    return http
      .put(`customers/${customerId}/api-keys/${id}`, { json: input })
      .json<ApiKey>();
  }

  static async remove(customerId: string, id: string): Promise<void> {
    await http.delete(`customers/${customerId}/api-keys/${id}`);
  }
}
```

Create `apps/admin-ui/src/modules/api-keys/form.ts`:

```ts
import type { CreateApiKeyInput } from "@route-bastion/contracts";
import { z } from "zod";

export const apiKeyFormSchema = z.object({
  name: z.string().min(1, "Informe o nome"),
});

export type ApiKeyFormValues = z.infer<typeof apiKeyFormSchema>;

export function toApiKeyInput(values: { name: string }): CreateApiKeyInput {
  return { name: values.name };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter admin-ui exec vitest run src/shared/format/api-key.spec.ts src/modules/api-keys`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
pnpm exec biome check --write apps/admin-ui/src/shared/format/api-key.ts apps/admin-ui/src/shared/format/api-key.spec.ts apps/admin-ui/src/modules/api-keys/services apps/admin-ui/src/modules/api-keys/form.ts apps/admin-ui/src/modules/api-keys/form.spec.ts
git add apps/admin-ui/src/shared/format/api-key.ts apps/admin-ui/src/shared/format/api-key.spec.ts apps/admin-ui/src/modules/api-keys/services apps/admin-ui/src/modules/api-keys/form.ts apps/admin-ui/src/modules/api-keys/form.spec.ts
git commit -m "feat(api-keys-ui): format helper, ky service and form schema"
```

---

### Task 8: UI store

**Files:**
- Create: `apps/admin-ui/src/modules/api-keys/stores/api-keys.store.ts`
- Test: `apps/admin-ui/src/modules/api-keys/stores/api-keys.store.spec.ts`

**Interfaces:**
- Consumes: `ApiKeysService` (Task 7), contracts types.
- Produces: `useApiKeysStore` exposing `customerId`, `customerName`, `items`, `loading`, `error`, `hasPrev`, `hasNext`, `setCustomer(id)`, `fetchFirstPage()`, `fetchNext()`, `fetchPrev()`, `create(input): Promise<CreatedApiKey | null>`, `update(id, input)`, `remove(id)`. `create` returns the reveal-once payload and refetches.

- [ ] **Step 1: Write the failing test**

Create `apps/admin-ui/src/modules/api-keys/stores/api-keys.store.spec.ts`:

```ts
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiKeysService } from "@/modules/api-keys/services/api-keys.service";
import { useApiKeysStore } from "@/modules/api-keys/stores/api-keys.store";

const CUSTOMER_ID = "018f8c2a-0000-7000-8000-0000000000c0";

vi.mock("@/modules/api-keys/services/api-keys.service", () => ({
  ApiKeysService: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  },
}));

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
});

describe("useApiKeysStore", () => {
  it("loads keys and the customer name for the active customer", async () => {
    vi.mocked(ApiKeysService.list).mockResolvedValue({
      customer: { id: CUSTOMER_ID, name: "Acme Ltda" },
      items: [],
      nextCursor: null,
    });
    const store = useApiKeysStore();
    store.setCustomer(CUSTOMER_ID);

    await store.fetchFirstPage();

    expect(ApiKeysService.list).toHaveBeenCalledWith(CUSTOMER_ID, {
      cursor: undefined,
    });
    expect(store.customerName).toBe("Acme Ltda");
  });

  it("create() returns the one-time secret and refetches", async () => {
    vi.mocked(ApiKeysService.create).mockResolvedValue({
      id: "1",
      name: "CI",
      last4: "aZ2x",
      secret: "rb_secret",
      createdAt: "2026-06-18T12:00:00.000Z",
    });
    vi.mocked(ApiKeysService.list).mockResolvedValue({
      customer: { id: CUSTOMER_ID, name: "Acme Ltda" },
      items: [],
      nextCursor: null,
    });
    const store = useApiKeysStore();
    store.setCustomer(CUSTOMER_ID);

    const created = await store.create({ name: "CI" });

    expect(created?.secret).toBe("rb_secret");
    expect(ApiKeysService.list).toHaveBeenCalled();
  });

  it("does nothing when no customer is set", async () => {
    const store = useApiKeysStore();

    await store.fetchFirstPage();

    expect(ApiKeysService.list).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter admin-ui exec vitest run src/modules/api-keys/stores`
Expected: FAIL — store not found.

- [ ] **Step 3: Write the store**

Create `apps/admin-ui/src/modules/api-keys/stores/api-keys.store.ts`:

```ts
import type {
  ApiKey,
  CreateApiKeyInput,
  CreatedApiKey,
  UpdateApiKeyInput,
} from "@route-bastion/contracts";
import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { ApiKeysService } from "@/modules/api-keys/services/api-keys.service";

export const useApiKeysStore = defineStore("ApiKeys", () => {
  const customerId = ref<string | null>(null);
  const customerName = ref("");
  const items = ref<ApiKey[]>([]);
  const loading = ref(false);
  const error = ref<string | null>(null);

  const cursorStack = ref<(string | undefined)[]>([undefined]);
  const nextCursor = ref<string | null>(null);

  const hasPrev = computed(() => cursorStack.value.length > 1);
  const hasNext = computed(() => nextCursor.value !== null);

  async function load(cursor: string | undefined) {
    if (!customerId.value) {
      return;
    }

    loading.value = true;
    error.value = null;

    try {
      const result = await ApiKeysService.list(customerId.value, { cursor });
      items.value = result.items;
      customerName.value = result.customer.name;
      nextCursor.value = result.nextCursor;
    } catch {
      error.value = "Falha ao carregar chaves de API";
      items.value = [];
      nextCursor.value = null;
    } finally {
      loading.value = false;
    }
  }

  async function refetch() {
    cursorStack.value = [undefined];
    await load(undefined);
  }

  function setCustomer(id: string) {
    customerId.value = id;
    customerName.value = "";
    items.value = [];
    cursorStack.value = [undefined];
    nextCursor.value = null;
  }

  async function fetchFirstPage() {
    await refetch();
  }

  async function fetchNext() {
    if (!nextCursor.value) {
      return;
    }

    cursorStack.value.push(nextCursor.value);
    await load(nextCursor.value);
  }

  async function fetchPrev() {
    if (cursorStack.value.length <= 1) {
      return;
    }

    cursorStack.value.pop();
    await load(cursorStack.value[cursorStack.value.length - 1]);
  }

  async function create(
    input: CreateApiKeyInput,
  ): Promise<CreatedApiKey | null> {
    if (!customerId.value) {
      return null;
    }

    const created = await ApiKeysService.create(customerId.value, input);
    await refetch();

    return created;
  }

  async function update(id: string, input: UpdateApiKeyInput) {
    if (!customerId.value) {
      return;
    }

    await ApiKeysService.update(customerId.value, id, input);
    await refetch();
  }

  async function remove(id: string) {
    if (!customerId.value) {
      return;
    }

    await ApiKeysService.remove(customerId.value, id);
    await refetch();
  }

  return {
    customerId,
    customerName,
    items,
    loading,
    error,
    hasPrev,
    hasNext,
    setCustomer,
    fetchFirstPage,
    fetchNext,
    fetchPrev,
    create,
    update,
    remove,
  };
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter admin-ui exec vitest run src/modules/api-keys/stores`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
pnpm exec biome check --write apps/admin-ui/src/modules/api-keys/stores
git add apps/admin-ui/src/modules/api-keys/stores
git commit -m "feat(api-keys-ui): pinia store with reveal-once create and refetch"
```

---

### Task 9: UI dialogs — form, reveal, revoke

**Files:**
- Create: `apps/admin-ui/src/modules/api-keys/components/ApiKeyFormDialog.vue`
- Test: `apps/admin-ui/src/modules/api-keys/components/ApiKeyFormDialog.spec.ts`
- Create: `apps/admin-ui/src/modules/api-keys/components/RevealApiKeyDialog.vue`
- Test: `apps/admin-ui/src/modules/api-keys/components/RevealApiKeyDialog.spec.ts`
- Create: `apps/admin-ui/src/modules/api-keys/components/RevokeApiKeyDialog.vue`
- Test: `apps/admin-ui/src/modules/api-keys/components/RevokeApiKeyDialog.spec.ts`

**Interfaces:**
- `ApiKeyFormDialog` props `{ visible, mode: "create" | "edit", apiKey: ApiKey | null }`; emits `update:visible`, `created: [CreatedApiKey]`. On create it calls `store.create`, closes, then emits `created` with the secret payload.
- `RevealApiKeyDialog` props `{ visible, apiKey: CreatedApiKey | null }`; emits `update:visible`; shows the secret + copy button.
- `RevokeApiKeyDialog` props `{ visible, apiKey: ApiKey | null }`; emits `update:visible`; calls `store.remove`.

- [ ] **Step 1: Write the failing tests**

Create `apps/admin-ui/src/modules/api-keys/components/ApiKeyFormDialog.spec.ts`:

```ts
import type { ApiKey } from "@route-bastion/contracts";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import PrimeVue from "primevue/config";
import ToastService from "primevue/toastservice";
import { beforeEach, describe, expect, it } from "vitest";
import ApiKeyFormDialog from "./ApiKeyFormDialog.vue";

const DialogStub = {
  props: ["visible"],
  template: `<div><slot /></div>`,
};

function mountDialog(props: {
  visible: boolean;
  mode: "create" | "edit";
  apiKey: ApiKey | null;
}) {
  return mount(ApiKeyFormDialog, {
    props,
    global: {
      plugins: [PrimeVue, ToastService],
      stubs: { Dialog: DialogStub },
    },
  });
}

beforeEach(() => {
  setActivePinia(createPinia());
});

describe("ApiKeyFormDialog", () => {
  it("renders the form in create mode", () => {
    const wrapper = mountDialog({ visible: true, mode: "create", apiKey: null });
    expect(wrapper.find('[data-testid="api-key-form"]').exists()).toBe(true);
  });

  it("cancel emits update:visible false", async () => {
    const wrapper = mountDialog({ visible: true, mode: "create", apiKey: null });
    await wrapper.find('[data-testid="cancel"]').trigger("click");
    expect(wrapper.emitted("update:visible")?.at(-1)).toEqual([false]);
  });
});
```

Create `apps/admin-ui/src/modules/api-keys/components/RevealApiKeyDialog.spec.ts`:

```ts
import type { CreatedApiKey } from "@route-bastion/contracts";
import { mount } from "@vue/test-utils";
import PrimeVue from "primevue/config";
import ToastService from "primevue/toastservice";
import { describe, expect, it } from "vitest";
import RevealApiKeyDialog from "./RevealApiKeyDialog.vue";

const DialogStub = {
  props: ["visible"],
  template: `<div><slot /></div>`,
};

const apiKey: CreatedApiKey = {
  id: "1",
  name: "CI",
  last4: "aZ2x",
  secret: "rb_super-secret",
  createdAt: "2026-06-18T12:00:00.000Z",
};

function mountDialog(visible: boolean) {
  return mount(RevealApiKeyDialog, {
    props: { visible, apiKey },
    global: {
      plugins: [PrimeVue, ToastService],
      stubs: { Dialog: DialogStub },
    },
  });
}

describe("RevealApiKeyDialog", () => {
  it("shows the full secret once", () => {
    const wrapper = mountDialog(true);
    expect(wrapper.find('[data-testid="reveal-secret"]').text()).toBe(
      "rb_super-secret",
    );
  });

  it("done emits update:visible false", async () => {
    const wrapper = mountDialog(true);
    await wrapper.find('[data-testid="reveal-done"]').trigger("click");
    expect(wrapper.emitted("update:visible")?.at(-1)).toEqual([false]);
  });
});
```

Create `apps/admin-ui/src/modules/api-keys/components/RevokeApiKeyDialog.spec.ts`:

```ts
import type { ApiKey } from "@route-bastion/contracts";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import PrimeVue from "primevue/config";
import ToastService from "primevue/toastservice";
import { beforeEach, describe, expect, it } from "vitest";
import RevokeApiKeyDialog from "./RevokeApiKeyDialog.vue";

const DialogStub = {
  props: ["visible"],
  template: `<div><slot /></div>`,
};

const apiKey: ApiKey = {
  id: "1",
  name: "CI",
  last4: "aZ2x",
  status: "active",
  lastUsedAt: null,
  revokedAt: null,
  createdAt: "2026-06-18T12:00:00.000Z",
};

function mountDialog() {
  return mount(RevokeApiKeyDialog, {
    props: { visible: true, apiKey },
    global: {
      plugins: [PrimeVue, ToastService],
      stubs: { Dialog: DialogStub },
    },
  });
}

beforeEach(() => {
  setActivePinia(createPinia());
});

describe("RevokeApiKeyDialog", () => {
  it("names the key and shows its masked value", () => {
    const wrapper = mountDialog();
    const message = wrapper.find('[data-testid="revoke-message"]').text();
    expect(message).toContain("CI");
    expect(message).toContain("rb_…aZ2x");
  });

  it("cancel emits update:visible false", async () => {
    const wrapper = mountDialog();
    await wrapper.find('[data-testid="revoke-cancel"]').trigger("click");
    expect(wrapper.emitted("update:visible")?.at(-1)).toEqual([false]);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter admin-ui exec vitest run src/modules/api-keys/components`
Expected: FAIL — components not found.

- [ ] **Step 3: Write `ApiKeyFormDialog.vue`**

Create `apps/admin-ui/src/modules/api-keys/components/ApiKeyFormDialog.vue`:

```vue
<script setup lang="ts">
import { Form } from "@primevue/forms";
import { zodResolver } from "@primevue/forms/resolvers/zod";
import type { ApiKey, CreatedApiKey } from "@route-bastion/contracts";
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import InputText from "primevue/inputtext";
import Message from "primevue/message";
import { useToast } from "primevue/usetoast";
import { computed, reactive, ref, watch } from "vue";
import { apiKeyFormSchema, toApiKeyInput } from "@/modules/api-keys/form";
import { useApiKeysStore } from "@/modules/api-keys/stores/api-keys.store";

const props = defineProps<{
  visible: boolean;
  mode: "create" | "edit";
  apiKey: ApiKey | null;
}>();

const emit = defineEmits<{
  "update:visible": [value: boolean];
  created: [value: CreatedApiKey];
}>();

const store = useApiKeysStore();
const toast = useToast();
const resolver = zodResolver(apiKeyFormSchema);
const submitting = ref(false);

const initialValues = reactive({ name: "" });

watch(
  () => props.visible,
  (open) => {
    if (!open) {
      return;
    }

    initialValues.name = props.apiKey?.name ?? "";
  },
  { immediate: true },
);

const title = computed(() =>
  props.mode === "create" ? "Nova chave de API" : "Editar chave",
);

async function onSubmit(event: {
  valid: boolean;
  values: Record<string, unknown>;
}) {
  if (!event.valid || submitting.value) {
    return;
  }

  const input = toApiKeyInput({ name: event.values.name as string });
  submitting.value = true;

  try {
    if (props.mode === "create") {
      const created = await store.create(input);
      emit("update:visible", false);

      if (created) {
        emit("created", created);
      }
    } else if (props.apiKey) {
      await store.update(props.apiKey.id, input);
      toast.add({
        severity: "success",
        summary: "Sucesso",
        detail: "Chave atualizada",
        life: 3000,
      });
      emit("update:visible", false);
    }
  } catch {
    toast.add({
      severity: "error",
      summary: "Erro",
      detail: "Não foi possível salvar a chave",
      life: 4000,
    });
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :header="title"
    :style="{ width: '28rem' }"
    @update:visible="emit('update:visible', $event)"
  >
    <Form
      :initial-values="initialValues"
      :resolver="resolver"
      data-testid="api-key-form"
      @submit="onSubmit"
    >
      <template #default="$form">
        <div class="flex flex-col gap-4">
          <div class="flex flex-col gap-1">
            <label for="name">Nome</label>
            <InputText id="name" name="name" data-testid="field-name" />
            <Message
              v-if="$form.name?.invalid"
              severity="error"
              size="small"
              variant="simple"
            >
              {{ $form.name.error?.message }}
            </Message>
          </div>
        </div>

        <div class="mt-6 flex justify-end gap-2">
          <Button
            label="Cancelar"
            severity="secondary"
            type="button"
            data-testid="cancel"
            @click="emit('update:visible', false)"
          />
          <Button
            label="Salvar"
            type="submit"
            :loading="submitting"
            data-testid="save"
          />
        </div>
      </template>
    </Form>
  </Dialog>
</template>
```

- [ ] **Step 4: Write `RevealApiKeyDialog.vue`**

Create `apps/admin-ui/src/modules/api-keys/components/RevealApiKeyDialog.vue`:

```vue
<script setup lang="ts">
import type { CreatedApiKey } from "@route-bastion/contracts";
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import Message from "primevue/message";
import { useToast } from "primevue/usetoast";

const props = defineProps<{ visible: boolean; apiKey: CreatedApiKey | null }>();
const emit = defineEmits<{ "update:visible": [value: boolean] }>();

const toast = useToast();

async function copyKey() {
  if (!props.apiKey) {
    return;
  }

  await navigator.clipboard.writeText(props.apiKey.secret);
  toast.add({
    severity: "success",
    summary: "Copiado",
    detail: "Chave copiada para a área de transferência",
    life: 2000,
  });
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    header="Chave de API criada"
    :style="{ width: '32rem' }"
    @update:visible="emit('update:visible', $event)"
  >
    <Message severity="warn" :closable="false" class="mb-4">
      Copie a chave agora. Por segurança, ela não será exibida novamente.
    </Message>

    <div class="flex items-center gap-2">
      <code
        class="flex-1 break-all rounded bg-surface-100 p-3 text-sm"
        data-testid="reveal-secret"
      >{{ apiKey?.secret }}</code>
      <Button
        icon="pi pi-copy"
        aria-label="Copiar"
        data-testid="copy"
        @click="copyKey"
      />
    </div>

    <div class="mt-6 flex justify-end">
      <Button
        label="Concluir"
        data-testid="reveal-done"
        @click="emit('update:visible', false)"
      />
    </div>
  </Dialog>
</template>
```

- [ ] **Step 5: Write `RevokeApiKeyDialog.vue`**

Create `apps/admin-ui/src/modules/api-keys/components/RevokeApiKeyDialog.vue`:

```vue
<script setup lang="ts">
import type { ApiKey } from "@route-bastion/contracts";
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import { useToast } from "primevue/usetoast";
import { ref } from "vue";
import { useApiKeysStore } from "@/modules/api-keys/stores/api-keys.store";
import { formatApiKey } from "@/shared/format/api-key";

const props = defineProps<{ visible: boolean; apiKey: ApiKey | null }>();
const emit = defineEmits<{ "update:visible": [value: boolean] }>();

const store = useApiKeysStore();
const toast = useToast();
const revoking = ref(false);

async function confirm() {
  if (!props.apiKey || revoking.value) {
    return;
  }

  revoking.value = true;

  try {
    await store.remove(props.apiKey.id);
    toast.add({
      severity: "success",
      summary: "Sucesso",
      detail: "Chave revogada",
      life: 3000,
    });
    emit("update:visible", false);
  } catch {
    toast.add({
      severity: "error",
      summary: "Erro",
      detail: "Não foi possível revogar a chave",
      life: 4000,
    });
  } finally {
    revoking.value = false;
  }
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    header="Revogar chave de API"
    :style="{ width: '24rem' }"
    @update:visible="emit('update:visible', $event)"
  >
    <p data-testid="revoke-message">
      Tem certeza que deseja revogar <b>{{ apiKey?.name }}</b> ({{
        apiKey ? formatApiKey(apiKey.last4) : ""
      }})? Esta ação não pode ser desfeita.
    </p>
    <div class="mt-6 flex justify-end gap-2">
      <Button
        label="Cancelar"
        severity="secondary"
        type="button"
        data-testid="revoke-cancel"
        @click="emit('update:visible', false)"
      />
      <Button
        label="Revogar"
        severity="danger"
        :loading="revoking"
        data-testid="revoke-confirm"
        @click="confirm"
      />
    </div>
  </Dialog>
</template>
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `pnpm --filter admin-ui exec vitest run src/modules/api-keys/components`
Expected: PASS (6 cases).

- [ ] **Step 7: Commit**

```bash
pnpm exec biome check --write apps/admin-ui/src/modules/api-keys/components
git add apps/admin-ui/src/modules/api-keys/components
git commit -m "feat(api-keys-ui): form, reveal-once and revoke dialogs"
```

---

### Task 10: UI view, router and Customers entry point

**Files:**
- Create: `apps/admin-ui/src/modules/api-keys/views/ApiKeysView.vue`
- Test: `apps/admin-ui/src/modules/api-keys/views/ApiKeysView.spec.ts`
- Modify: `apps/admin-ui/src/router/index.ts`
- Modify: `apps/admin-ui/src/modules/customers/views/CustomersView.vue`

**Interfaces:**
- Consumes: `useApiKeysStore`, the three dialogs (Task 9), `formatApiKey`, `formatDateBR`, `useRoute`/`useRouter`.
- Produces: `ApiKeysView` at `/dashboard/customers/:customerId/api-keys` (route name `ApiKeys`); a "Chaves de API" action on each Customers row that navigates there.

- [ ] **Step 1: Write the failing test**

Create `apps/admin-ui/src/modules/api-keys/views/ApiKeysView.spec.ts`:

```ts
import { mount } from "@vue/test-utils";
import PrimeVue from "primevue/config";
import ToastService from "primevue/toastservice";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import ApiKeysView from "./ApiKeysView.vue";

const CUSTOMER_ID = "018f8c2a-0000-7000-8000-0000000000c0";

const storeState = {
  customerName: "Acme Ltda",
  items: [
    {
      id: "1",
      name: "Produção",
      last4: "aZ2x",
      status: "active",
      lastUsedAt: null,
      revokedAt: null,
      createdAt: "2026-06-18T12:00:00.000Z",
    },
    {
      id: "2",
      name: "Antiga",
      last4: "9kPq",
      status: "revoked",
      lastUsedAt: null,
      revokedAt: "2026-06-18T13:00:00.000Z",
      createdAt: "2026-06-17T12:00:00.000Z",
    },
  ],
  loading: false,
  hasPrev: false,
  hasNext: false,
  setCustomer: vi.fn(),
  fetchFirstPage: vi.fn(),
  fetchNext: vi.fn(),
  fetchPrev: vi.fn(),
};

vi.mock("@/modules/api-keys/stores/api-keys.store", () => ({
  useApiKeysStore: () => storeState,
}));

vi.mock("vue-router", () => ({
  useRoute: () => ({ params: { customerId: CUSTOMER_ID } }),
}));

function mountView() {
  return mount(ApiKeysView, {
    global: {
      plugins: [PrimeVue, ToastService],
      stubs: {
        ApiKeyFormDialog: true,
        RevealApiKeyDialog: true,
        RevokeApiKeyDialog: true,
      },
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ApiKeysView", () => {
  it("sets the active customer and loads the first page on mount", () => {
    mountView();
    expect(storeState.setCustomer).toHaveBeenCalledWith(CUSTOMER_ID);
    expect(storeState.fetchFirstPage).toHaveBeenCalled();
  });

  it("renders the customer name and both active and revoked rows", () => {
    const wrapper = mountView();
    expect(wrapper.find('[data-testid="customer-name"]').text()).toBe(
      "Acme Ltda",
    );
    expect(wrapper.text()).toContain("Produção");
    expect(wrapper.text()).toContain("Revogada");
    expect(wrapper.text()).toContain("rb_…aZ2x");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter admin-ui exec vitest run src/modules/api-keys/views`
Expected: FAIL — view not found.

- [ ] **Step 3: Write `ApiKeysView.vue`**

Create `apps/admin-ui/src/modules/api-keys/views/ApiKeysView.vue`:

```vue
<script setup lang="ts">
import type { ApiKey, CreatedApiKey } from "@route-bastion/contracts";
import Button from "primevue/button";
import Column from "primevue/column";
import DataTable from "primevue/datatable";
import Tag from "primevue/tag";
import { onMounted, ref } from "vue";
import { useRoute } from "vue-router";
import ApiKeyFormDialog from "@/modules/api-keys/components/ApiKeyFormDialog.vue";
import RevealApiKeyDialog from "@/modules/api-keys/components/RevealApiKeyDialog.vue";
import RevokeApiKeyDialog from "@/modules/api-keys/components/RevokeApiKeyDialog.vue";
import { useApiKeysStore } from "@/modules/api-keys/stores/api-keys.store";
import { formatApiKey } from "@/shared/format/api-key";
import { formatDateBR } from "@/shared/format/date";

const route = useRoute();
const store = useApiKeysStore();

const formVisible = ref(false);
const formMode = ref<"create" | "edit">("create");
const selectedKey = ref<ApiKey | null>(null);
const revokeVisible = ref(false);
const revealVisible = ref(false);
const createdKey = ref<CreatedApiKey | null>(null);

onMounted(() => {
  store.setCustomer(route.params.customerId as string);
  store.fetchFirstPage();
});

function openCreate() {
  formMode.value = "create";
  selectedKey.value = null;
  formVisible.value = true;
}

function openEdit(apiKey: ApiKey) {
  formMode.value = "edit";
  selectedKey.value = apiKey;
  formVisible.value = true;
}

function openRevoke(apiKey: ApiKey) {
  selectedKey.value = apiKey;
  revokeVisible.value = true;
}

function onCreated(apiKey: CreatedApiKey) {
  createdKey.value = apiKey;
  revealVisible.value = true;
}
</script>

<template>
  <section>
    <div class="mb-6 flex items-center justify-between">
      <div>
        <h2 class="text-xl font-bold">Chaves de API</h2>
        <p class="text-surface-500" data-testid="customer-name">
          {{ store.customerName }}
        </p>
      </div>
      <Button
        label="Criar chave"
        icon="pi pi-plus"
        data-testid="new-api-key"
        @click="openCreate"
      />
    </div>

    <DataTable
      :value="store.items"
      :loading="store.loading"
      data-testid="api-key-table"
      data-key="id"
    >
      <template #empty>
        <p class="p-8 text-center text-surface-500" data-testid="empty">
          Nenhuma chave de API encontrada.
        </p>
      </template>

      <Column header="Nome">
        <template #body="{ data }">
          <span class="font-semibold">{{ data.name }}</span>
        </template>
      </Column>

      <Column header="Chave">
        <template #body="{ data }">
          <code>{{ formatApiKey(data.last4) }}</code>
        </template>
      </Column>

      <Column header="Status">
        <template #body="{ data }">
          <Tag
            v-if="data.status === 'active'"
            value="Ativa"
            severity="success"
          />
          <Tag v-else value="Revogada" severity="danger" />
        </template>
      </Column>

      <Column header="Último uso">
        <template #body="{ data }">
          {{ data.lastUsedAt ? formatDateBR(data.lastUsedAt) : "—" }}
        </template>
      </Column>

      <Column header="Criada em">
        <template #body="{ data }">
          {{ formatDateBR(data.createdAt) }}
        </template>
      </Column>

      <Column header="">
        <template #body="{ data }">
          <div class="flex justify-end gap-2">
            <Button
              icon="pi pi-pencil"
              severity="secondary"
              text
              rounded
              aria-label="Editar"
              data-testid="edit"
              @click="openEdit(data)"
            />
            <Button
              icon="pi pi-ban"
              severity="danger"
              text
              rounded
              aria-label="Revogar"
              data-testid="revoke"
              :disabled="data.status === 'revoked'"
              @click="openRevoke(data)"
            />
          </div>
        </template>
      </Column>
    </DataTable>

    <div class="mt-4 flex justify-end gap-2">
      <Button
        label="Anterior"
        icon="pi pi-chevron-left"
        severity="secondary"
        :disabled="!store.hasPrev"
        data-testid="prev"
        @click="store.fetchPrev()"
      />
      <Button
        label="Próxima"
        icon="pi pi-chevron-right"
        icon-pos="right"
        severity="secondary"
        :disabled="!store.hasNext"
        data-testid="next"
        @click="store.fetchNext()"
      />
    </div>

    <ApiKeyFormDialog
      v-model:visible="formVisible"
      :mode="formMode"
      :api-key="selectedKey"
      @created="onCreated"
    />
    <RevealApiKeyDialog v-model:visible="revealVisible" :api-key="createdKey" />
    <RevokeApiKeyDialog v-model:visible="revokeVisible" :api-key="selectedKey" />
  </section>
</template>
```

- [ ] **Step 4: Register the route**

In `apps/admin-ui/src/router/index.ts`, add the route constant and the child record:

```ts
export const routes = {
  Login: "/auth",
  ForgotPassword: "/forgot-password",
  Dashboard: "/dashboard",
  Admins: "/dashboard/admins",
  Customers: "/dashboard/customers",
  ApiKeys: "/dashboard/customers/:customerId/api-keys",
} as const;
```
```ts
        {
          path: "customers/:customerId/api-keys",
          name: "ApiKeys",
          component: () =>
            import("@/modules/api-keys/views/ApiKeysView.vue"),
        },
```

- [ ] **Step 5: Add the Customers entry point**

In `apps/admin-ui/src/modules/customers/views/CustomersView.vue`, import the router and add a navigation handler in `<script setup>`:

```ts
import { useRouter } from "vue-router";
```
```ts
const router = useRouter();

function openApiKeys(customer: Customer) {
  router.push(`/dashboard/customers/${customer.id}/api-keys`);
}
```

Add a "Chaves de API" button as the first action in the actions column (before the edit button):

```vue
						<Button
							icon="pi pi-key"
							severity="secondary"
							text
							rounded
							aria-label="Chaves de API"
							data-testid="api-keys"
							@click="openApiKeys(data)"
						/>
```

- [ ] **Step 6: Run the view test plus the full UI suite**

Run: `pnpm --filter admin-ui exec vitest run src/modules/api-keys/views`
Expected: PASS.

Run: `pnpm --filter admin-ui exec vitest run`
Expected: PASS (whole admin-ui suite, including unchanged customers/admins).

- [ ] **Step 7: Type-check and commit**

Run: `pnpm --filter admin-ui type-check`
Expected: no errors.

```bash
pnpm exec biome check --write apps/admin-ui/src/modules/api-keys/views apps/admin-ui/src/router/index.ts apps/admin-ui/src/modules/customers/views/CustomersView.vue
git add apps/admin-ui/src/modules/api-keys/views apps/admin-ui/src/router/index.ts apps/admin-ui/src/modules/customers/views/CustomersView.vue
git commit -m "feat(api-keys-ui): keys view, nested route and Customers entry point"
```

---

## Final verification

- [ ] `pnpm install` (if dependencies drifted) and `pnpm --filter @route-bastion/contracts build`.
- [ ] `pnpm --filter admin-api test` (all unit) — PASS.
- [ ] `pnpm --filter admin-api test:e2e` (dev DB up, migration `0002` applied, `DATABASE_URL` set) — PASS.
- [ ] `pnpm --filter admin-ui exec vitest run` (all UI) — PASS; `pnpm --filter admin-ui type-check` — clean.
- [ ] Run API + UI together and walk the flow: open a customer → "Chaves de API" → create (the secret appears once in the reveal dialog and is copyable) → reload the list (the new key shows `rb_…<last4>`, never the secret) → rename → revoke (row flips to the "Revogada" badge and stays listed; re-revoke is impossible). Confirm an unknown `customerId` 404s.
- [ ] `pnpm lint` (Biome) clean across both apps.

## Spec → task coverage map

- Token + SHA-256 scheme → Tasks 3, 5, 6 (e2e hash assertion).
- Migration (name/last4/modifiedAt) → Task 2.
- Contracts (Part 0) → Task 1.
- API module: types/cursor/DTOs/repository → Task 4; service → Task 5; drizzle repo/controller/module/wiring/e2e → Task 6.
- Customer existence via `CustomersRepository` → Task 5 (+ Task 6 DI export).
- UI module: format/service/form → Task 7; store (reveal-once) → Task 8; dialogs → Task 9; view/router/entry point → Task 10.
- Revoke-soft + revoked visible → Tasks 5, 6, 10.
