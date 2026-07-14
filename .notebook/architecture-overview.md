# Architecture Overview
> RouteBastion — VRP brokering middleware as a pnpm monorepo

pnpm workspaces. Globs in `pnpm-workspace.yaml`: `apps/*`, `packages/*`.
Note: shared contracts actually live at `apps/packages/contracts` (matched by `apps/*`); root `packages/` is empty.

Three apps (`apps/`):
- **admin-api** — NestJS (Fastify) + Drizzle. Admin/back-office control plane. Modules built: admins, customers, api-keys, **auth** (JWT — see [[auth-flow]]), config, infra (cache/db/email/http). ⚠ gRPC is documented in `apps/admin-api/docs/ARCHITECTURE.md` but NOT on `main` — it lives on branch `feat/grpc-key-validation` (Spec 2). See [[admin-api-patterns]]
- **admin-ui** — Vue 3 + PrimeVue admin panel. Dashboard CRUD screens now wired (admins/customers/api-keys). See [[admin-ui-skeleton]]
- **broker** — Go (Gin) + sqlc. Runtime VRP broker engine. Back-office routes SUNSET (2026-07-09). See [[broker-architecture]]
- **packages/contracts** — Zod schemas/types shared admin-ui ↔ admin-api. Built: admins, customers, api-keys.

Relationship (post-sunset consolidation):
- admin-api + admin-ui = the ENTIRE management plane. All customer/provider/api-key/admin CRUD moved here.
- broker = runtime engine only (health + optimization/sync, still a stub). No longer owns back-office CRUD.
- Both model the SAME Postgres domain — broker via sqlc (`sql/schema.sql`), admin-api via Drizzle tables. See [[domain-model]]

Infra: Docker + Docker Compose, `k8s/`, Kong gateway (broker `config/kong/`).
Tooling: Biome (root `lint`/`format`), Husky + lint-staged. Root `package.json` runs everything via `pnpm -r`.
Docs: `docs/ARCHITECTURE.md` (root) + `apps/admin-api/docs/{ARCHITECTURE,CODING-STANDARDS}.md` + `docs/images/ERD.png` are the FRESH, authoritative refs (added in "harness" commit, 2026-07-12, in Portuguese). ⚠ Root `.context.md` predates the api-keys/customers work — treat as stale.
Feature specs: **this branch uses `.specs/features/<name>/`** (tlc-spec-driven skill — spec/design/tasks/validation + decision log `.specs/STATE.md`, AD-001..008). The grpc branch used the older `specs/<date>-<name>-design.md` convention — both exist in history.

Updated: 2026-07-14
