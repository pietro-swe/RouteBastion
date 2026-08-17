# Project State

Memória do projeto para spec-driven development. Decisões ativas são restrições que features futuras devem respeitar.

---

## Decisions

Formato: `AD-NNN | status | data | decisão | motivo`. Status: `active` | `superseded by AD-NNN`.

| ID | Status | Data | Decisão | Motivo |
| -- | ------ | ---- | ------- | ------ |
| AD-001 | active | 2026-07-12 | Autenticação do painel = **JWT bearer** (access curto + refresh rotativo). O `admin-api` emite e valida; access token stateless, refresh stateful. | Definido na feature `admin-auth`; padrão para qualquer auth de admin. |
| AD-002 | active | 2026-07-12 | Hash de senha = **argon2id** via `node-argon2` (defaults da lib). | Recomendação OWASP; hash PHC self-describing. |
| AD-003 | active | 2026-07-12 | Rate limiting = **`@nestjs/throttler` + `@nest-lab/throttler-storage-redis`**. Não usar `@fastify/rate-limit`. | Preferência por solução nativa NestJS + storage compartilhado (decisão do usuário). |
| AD-004 | active | 2026-07-12 | Acesso a Redis via módulo **`infra/cache`** com **`ioredis`** (conexão compartilhada do env). Estado efêmero (sessions de refresh, tokens de convite/reset, storage do throttler) vive no Redis. `@nestjs/cache-manager`/`@keyv/redis` (instalados, sem uso) ficam **dormentes** — não usados por auth (candidatos ao read-through cache da Spec 2). | Throttler-storage-redis exige `ioredis`; um só client lib; ioredis dá ops atômicas (Lua/MULTI/SET) p/ rotação/reuse-detection. |
| AD-005 | active | 2026-07-12 | Proteção de rotas = **`JwtAuthGuard` global (`APP_GUARD`)** com decorator **`@Public()`** para opt-out. | Seguro por padrão; casa com o estilo enxuto do admin-api (guard próprio, sem Passport). |
| AD-006 | active | 2026-07-12 | E-mail transacional via porta **`EmailSender`**; adaptador **Resend** (SDK `resend`) em prod, **`FakeEmailSender`** (sem envio real) em dev/e2e. | DX simples, baixo volume, provedor trocável pela porta; testável sem envio real. |
| AD-007 | active | 2026-07-12 | Tokens de segredo opaco (convite/reset/refresh) seguem o padrão de `api-keys/api-key-token.ts`: `randomBytes(32).base64url` + `sha256` no armazenamento. | Reuso de padrão existente e comprovado. |
| AD-008 | active | 2026-07-12 | Todas as rotas de back-office do admin-api (`/admins`, `/customers`, `/api-keys`, futuras) exigem JWT via guard global; **só** `/auth/*`, health e docs são `@Public`. e2e existentes autenticam via login helper. | O guard global é o ponto da auth; deixar back-office aberto contradiz o objetivo. Decisão do usuário na Phase 3. |
| AD-009 | active | 2026-07-16 | Validação de API key broker↔admin-api = **gRPC**. admin-api roda servidor **híbrido HTTP+gRPC** (`connectMicroservice` + `startAllMicroservices`); proto compartilhado em `apps/packages/proto/`; **buf** gera stubs Go, NestJS carrega o `.proto` em runtime via **`@grpc/proto-loader`** (sem codegen TS). | Feature `broker-api-key-validation`; honra a intenção de arquitetura gRPC; casa com o doc oficial NestJS gRPC. |
| AD-010 | active | 2026-07-16 | Endpoints gRPC internos (service-to-service) são **`@Public()`** (isentos do `JwtAuthGuard` global, AD-005); authZ do chamador é no nível de **rede/mesh** (network policy / mTLS), não app-layer, salvo se a feature disser o contrário. | A8 defere segurança de canal para deployment; mantém a feature focada; guard de shared-secret é add futuro fácil. |
| AD-011 | active | 2026-08-11 | Escritas de agregado multi-tabela no `admin-api` são **atômicas via `db.transaction` dentro da implementação Drizzle do repositório**, exposta por métodos de nível de agregado (`createAggregate`/`updateAggregate`). O service permanece agnóstico de transação — nenhum `tx` cruza a porta do repositório. | Definido na feature `cloud-providers-crud`; mantém services testáveis com repositório fake (padrão `customers`) e evita introduzir uma abstração de Unit of Work antes de haver um caso multi-módulo. |

---

## Handoff

**Última atualização:** 2026-08-17

**Feature anterior:** `broker-api-key-validation` — concluída, verificada (Verifier PASS, 0e49d65) e **já mergeada em `main` e pushada** (`feat/api-key-grpc-validation` confirmado ancestor de `main`; `main` em sync com `origin/main`). Nada pendente aqui.

**Feature atual:** `cloud-providers-crud` (`.specs/features/cloud-providers-crud/`). Trabalho de spec/design feito direto em `main` (commits `5b2db7c`, `4f2e4eb`), sem branch de feature dedicada ainda.

**Fase concluída:** Specify (✅) → Design (✅ Approved — AD-011 registrada acima) → **Tasks (✅ Approved, 17 tasks / 4 fases)**.

**Breakdown:** Phase 1 (T1–T3: migration A do índice parcial → migration B do lookup `communication_methods`; contracts `[P]`) · Phase 2 (T4–T9: backend admin-api, **1 endpoint por task**, T5 é o walking skeleton) · Phase 3 (T10–T16: admin-ui) · Phase 4 (T17: docs/ERD). Coverage: 25/25 requisitos mapeados, 0 unmapped.

**Decisões de tooling (usuário):** `context7` MCP para Drizzle/zod/PrimeVue/NestJS; `chrome-devtools` MCP na Phase 3; skill `coding-guidelines` antes de cada task de implementação. **Modo de execução (inline vs. 1 worker por fase) ainda NÃO escolhido** — a oferta de sub-agents (4 fases > 3) deve ser reapresentada ao iniciar o Execute.

**Próximo passo:** iniciar o Execute a partir de T1. **Sem bloqueios** — Docker foi religado e verificado (daemon `29.7.2`).

**Baselines verificados (2026-08-17, antes de qualquer task):** contracts 4 files/58 tests ✅ · admin-api unit 14 files/91 tests ✅ · admin-ui 30 files/101 tests ✅ (`pnpm --filter admin-ui exec vitest run` — não existe script `test`) · admin-api e2e 9 files/65 tests ✅ (~30s).

**Arquivos não commitados:** `.specs/STATE.md` (AD-011 + este handoff) e `.specs/features/cloud-providers-crud/tasks.md` (novo).

**Branch:** `main`.

**Notas técnicas para reaproveitar:**
- `apps/packages/proto/` é a área compartilhada de protos; `buf generate` (BSR remote plugins, sem protoc local) gera para um `gen/go` scratch, depois os `.pb.go` são movidos manualmente para `apps/broker/internal/infra/grpc/gen/keyvalidationv1/` (scratch é gitignored).
- admin-api roda híbrido HTTP+gRPC (`connectMicroservice`+`startAllMicroservices` antes de `listen`); gRPC controller é `@Public()` (AD-010) — sem isso o `JwtAuthGuard` global quebraria em contexto RPC.
- `sqlc.yml` tem `database.uri` hardcoded para `localhost:5432`, mas o container `broker-database` mapeia para a porta host `5433` — editar temporariamente antes de `sqlc generate` e reverter depois (nunca commitar a porta trocada).
- Migrações do broker rodam via `docker run migrate/migrate -path migrations -database "postgresql://docker:docker@broker-database:5432/route_bastion?..."` na network `routebastion_development_default` (não há serviço de migração no compose; é invocação manual/one-off).
