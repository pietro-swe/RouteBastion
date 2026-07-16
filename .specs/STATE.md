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

---

## Handoff

**Última atualização:** 2026-07-16

**Feature concluída:** `broker-api-key-validation` (`.specs/features/broker-api-key-validation/`). Branch: `feat/api-key-grpc-validation` (base: `main`, ainda não pushada/PR aberto).

**Fase concluída:** Specify (✅) → Design (✅ Approved, AD-009/AD-010) → Tasks (✅ Approved, 14 tasks / 5 fases) → **Execute COMPLETO** (inline, sem sub-agents por diretiva do usuário) → **Verifier PASS**.

**Progresso do Execute (14/14 tasks, 1 commit por task):**
- ✅ **Phase 1** (contrato+codegen): ac3ac38 (T1 proto+buf), 651ce1a (T2 stubs Go).
- 🔧 **Fix pré-existente** 8694e36: `pkg/httputils/custom_validators.go` importava `internal/modules/vehicle` (pacote inexistente, quebrava `go build ./...` já em `main` antes desta feature) → repontado para `internal/infra/db/generated` (mesmo `CargoKind`).
- ✅ **Phase 2** (admin-api Validate, P1): 54ee076 (T3 service+repo), d4d772e (T4 controller+hybrid bootstrap+e2e — proto symlinkado em `src/proto/` pois nest-cli assets só alcança `src`).
- ✅ **Phase 3** (broker gate, P1 — checkpoint demoable): 979f4d8 (T5 regex), acaa73e (T6 validator+ctx), e44abe7 (T7 middleware), 78a31e6 (T8 wiring+timeout decorator).
- ✅ **Phase 4** (usage tracking, P2): b50fc60 (T9 RecordUsage e2e), a662da6 (T10 dispatcher), bc01ed1 (T11 wiring).
- ✅ **Phase 5** (cleanup, P2): b121cae (T12 drop query), f033183 (T13 drop `pkg/crypto`), 60005e8 (T14 drop `api_keys` table — migração 000002, testada up→down→up contra `broker-database` ao vivo; `customers` retido).
- ✅ **Verifier PASS** (0e49d65): 18/19 ACs bateram o outcome exato do spec (1 spec-precision gap: KEYVAL-15 log não testado), 3/3 mutantes mortos. admin-api unit 91 · e2e 65 · broker 32 testes · tudo verde. Gaps viraram lições L-002/L-003 (não fix tasks — não bloqueantes).

**Estado atual:** feature 100% completa e verificada, **branch local, não pushada, sem PR**. Próximo passo natural: decidir push + PR (perguntar ao usuário antes de qualquer `git push`).

**Notas técnicas para reaproveitar:**
- `apps/packages/proto/` é a área compartilhada de protos; `buf generate` (BSR remote plugins, sem protoc local) gera para um `gen/go` scratch, depois os `.pb.go` são movidos manualmente para `apps/broker/internal/infra/grpc/gen/keyvalidationv1/` (scratch é gitignored).
- admin-api roda híbrido HTTP+gRPC (`connectMicroservice`+`startAllMicroservices` antes de `listen`); gRPC controller é `@Public()` (AD-010) — sem isso o `JwtAuthGuard` global quebraria em contexto RPC.
- `sqlc.yml` tem `database.uri` hardcoded para `localhost:5432`, mas o container `broker-database` mapeia para a porta host `5433` — editar temporariamente antes de `sqlc generate` e reverter depois (nunca commitar a porta trocada).
- Migrações do broker rodam via `docker run migrate/migrate -path migrations -database "postgresql://docker:docker@broker-database:5432/route_bastion?..."` na network `routebastion_development_default` (não há serviço de migração no compose; é invocação manual/one-off).
