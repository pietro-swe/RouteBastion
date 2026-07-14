# .notebook
> Project intelligence — read before every mission

Last updated: 2026-07-14

- [auth-flow](auth-flow.md) — JWT bearer: access + rotating refresh (Redis reuse-detect), global guard, throttler, email invite/reset | flow | auth, security, redis, jwt
- [admin-api-patterns](admin-api-patterns.md) — NestJS: abstract-repo DI, Result tuples, nestjs-zod, global guards, ioredis cache | pattern | nestjs, drizzle, conventions
- [admin-ui-skeleton](admin-ui-skeleton.md) — Vue3+PrimeVue; dashboard CRUD + auth flow both wired | pattern | vue, primevue
- [architecture-overview](architecture-overview.md) — Monorepo: mgmt plane consolidated into admin-api/-ui; broker routes sunset | flow | monorepo, structure
- [domain-model](domain-model.md) — VRP domain shared across broker (sqlc) + admin-api (drizzle) | domain | vrp, postgres, schema
- [broker-architecture](broker-architecture.md) — Go/Gin, sqlc, layered; back-office routes SUNSET, runtime-only now | pattern | go, gin, sqlc, layered
- [drizzle-schema-not-wired](drizzle-schema-not-wired.md) — db.query.* fails: drizzle() called without schema | gotcha | drizzle, admin-api, bug
