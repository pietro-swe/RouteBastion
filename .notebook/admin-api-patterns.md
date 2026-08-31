# admin-api Patterns
> NestJS (Fastify) conventions — control plane API

Entry: `src/main.ts:bootstrap()` — Fastify adapter, listens 0.0.0.0:PORT. Swagger only in `development` via `modules/config/docs:init()`.
Root wiring: `src/app.module.ts` — ConfigModule (global, `skipProcessEnv`, loads env fn), DatabaseModule, AdminsModule.
Env: `modules/config/env/index.ts` — Zod-validated `process.env`, `process.exit(1)` on invalid. Exports typed `Env`.

Module pattern (canonical example = `modules/admins/`):
- **Abstract class as repository DI token**: `admins.repository.ts` declares `abstract class AdminsRepository`. Bound to impl in `infra/database/database.module.ts` via `{ provide: AdminsRepository, useClass: DrizzleAdminsRepository }`. Domain module imports DatabaseModule, depends on the abstract.
- Folders: `inputs/` (request DTOs), `outputs/` (response DTOs), `@types/` (domain types), `exceptions/`.
- **DTOs = schema compilado + type alias sob um nome só**: `inputs/create.ts` exporta `export const CreateAdminInput = z.compile(createAdminInputSchema)` e `export type CreateAdminInput = z.infer<...>`. Controllers usam o valor em `@Body({ schema: CreateAdminInput })` e o tipo na anotação. Schemas vêm de `@route-bastion/contracts`; `z.compile` (Zod 4.5) só é aplicado aqui, não no contracts, para não levar o compilador ao bundle do admin-ui.
- **Result tuples, not throws**: services return `Result<Err, T>` = `[error, null] | [null, value]` (`src/@types/result.ts`). Controller destructures `[error, output]` and maps domain exceptions → Nest HTTP exceptions. See `admins.service.ts` + `admins.controller.ts`.
- **Domain exceptions**: `src/shared/exceptions/` (AlreadyExistsException, NotFoundException) — plain Errors, translated to HTTP at controller (ConflictException, NotFoundException).

Global providers (app.module.ts): APP_PIPE=`StandardSchemaValidationPipe` (com `errorHttpStatusCode: 422` + `exceptionFactory` → `SchemaValidationException`), APP_INTERCEPTOR=`SchemaSerializerInterceptor` (`infra/http/interceptors/`, subclasse do `StandardSchemaSerializerInterceptor` que troca o `Error` puro por HttpException — precisa restatear o construtor, decorador de parâmetro não é herdado), APP_FILTER=`SchemaExceptionFilter` (`infra/http/filters/`). Respostas usam `@SchemaResponse` (`shared/http/decorators/`), que aplica `HttpCode` + `ApiResponse({ standardSchema })` + `SerializeOptions({ schema })` de uma vez. OpenAPI sai do `standardSchemaConverter` com `zod-openapi` (`modules/config/docs/`).

⚠ `@nestjs/throttler` e `@nest-lab/throttler-storage-redis` ainda travam o peer em Nest 11 — liberados por `peerDependencyRules` no `pnpm-workspace.yaml`. E o throttler tipa `imports` via `Pick<ModuleMetadata,'imports'>` importando de `@nestjs/common/interfaces`, subpath que o exports map do v12 não resolve: por isso `ThrottlerModule.forRootAsync` precisa declarar `imports: [CacheModule]`.
Two global `APP_GUARD`s live in `modules/auth/auth.module.ts` (not app.module): `JwtAuthGuard` (bearer, secure-by-default, `@Public()` opt-out) + `LoginThrottlerGuard`. So every route is authed unless `@Public()`. See [[auth-flow]].

DB layer: Drizzle + node-postgres `Pool`. `infra/database/drizzle/drizzle.service.ts` opens pool from `DATABASE_URL` on `onModuleInit`. Tables in `drizzle/tables/*`, aggregated in `drizzle/schema.ts`. Migrations dir `drizzle/`, drizzle-kit config `drizzle.config.ts` (snake_case casing). ⚠ schema not passed to drizzle() — see [[drizzle-schema-not-wired]]

Redis layer: `infra/cache/cache.module.ts` — `@Global`, exports the `REDIS` ioredis provider (quit on destroy). Auth (sessions/tokens) + the throttler storage share this one client. AD-004.
Email layer: `infra/email/` — `EmailSender` port, Resend adapter (prod) / Fake (dev+e2e) by NODE_ENV.

Path aliases (`tsconfig.json`): `@Types`, `@Shared`, `@Modules`, `@Infra`, `@DB`, `@HTTP`.
Tests: Vitest (`vitest.config.ts`); e2e via `vitest.e2e.config.ts` (supertest, `*.e2e-spec.ts`).

Current state: admins CRUD live; **`auth/` module now fully built** (JWT login/refresh/logout, invite+set-password, password reset) — see [[auth-flow]]. Feature delivered on `feat/admin-auth` (PR #5), spec in `.specs/features/admin-auth/`.

Updated: 2026-08-31
