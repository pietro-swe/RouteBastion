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
| AD-012 | active | 2026-08-17 | Status code de violação de shape (zod) no `admin-api` = **422 Unprocessable Entity**, sempre — é o que `ZodExceptionFilter` já mapeia `ZodValidationException` para, confirmado em `customers`/`admins`/`api-keys`/`set-password`/`providers`. **400 Bad Request é reservado para erros de negócio lançados pelo service** (ex.: `ValidationException` de um id bem-formado mas inexistente). Specs futuras não devem assumir 400 para erro de shape sem checar este padrão primeiro. | Corrigido durante `cloud-providers-crud` (spec/design originalmente assumiam 400 para PROV-03/04/05/12 sem checar o filtro existente); documentado para não repetir o erro em features futuras. |

---

## Handoff

**Última atualização:** 2026-08-17

**Feature anterior:** `broker-api-key-validation` — concluída, verificada (Verifier PASS, 0e49d65) e já mergeada/pushada em `main`. Nada pendente.

**Feature atual:** `cloud-providers-crud` (`.specs/features/cloud-providers-crud/`) — **100% completa e verificada**. Specify → Design (AD-011, AD-012) → Tasks (17 tasks/4 fases) → **Execute completo (17/17 tasks, inline, 1 commit por task)** → **Verifier PASS** (`.specs/features/cloud-providers-crud/validation.md`, commit range `da29b5a..b24d9af`).

**Resultado do Verifier:** 25/25 acceptance criteria com evidência spec-anchored; 4/5 mutantes do discrimination sensor mortos (R-04 atomicidade, R-08 scoping de id estrangeiro, R-01 estado órfão do repeater, validação de shape dos contracts). **1 mutante sobreviveu**: R-02 (batch-loading anti-N+1) não tem teste que discrimine contagem/shape de queries — implementação está correta (`batchAssembleAggregates` usa `inArray`+`Promise.all`, 4 queries constantes por página), mas nenhum teste quebraria se alguém regredisse para N+1. Registrado como lição candidata **L-004** em `.specs/LESSONS.md` (não bloqueante, não implementada — é um gap de *cobertura*, não de código).

**Suites finais:** contracts 93/93 · admin-api unit 110/110 · admin-api e2e 107/107 · admin-ui 153/153 · build/type-check/lint limpos (únicos avisos do Biome em arquivos `providers` espelham avisos pré-existentes já tolerados no módulo `customers`).

**Ação externa pendente (fora deste repo, não bloqueia o merge):** atualizar o ERD autoritativo no DBDiagram (https://dbdocs.io/pietro.developer/RouteBastionDB) — substituir o enum `communication_method` pela tabela `communication_methods`, adicionar `providers_name_unique` — e re-exportar `docs/images/ERD.png`. Sinalizado inline em `docs/ARCHITECTURE.md`.

**Verificação em navegador (chrome-devtools) pulada por decisão do usuário:** o stack de dev local (docker-compose.yaml vs. `.env` do admin-api) está com drift pré-existente não relacionado a esta feature (hostname `admin-database` no `.env` não bate com o serviço `database` do compose atual); usuário optou por confiar na suíte de testes (152 testes de componente/unit cobrindo o loop create→edit→delete exaustivamente) em vez de gastar tempo consertando o ambiente.

**Estado atual:** feature 100% completa, verificada, **branch `main` local, 20 commits à frente de `origin/main`, não pushada**. Próximo passo natural: decidir push (perguntar ao usuário antes de qualquer `git push`).

**Branch:** `main`.

**Notas técnicas para reaproveitar:**
- `apps/packages/proto/` é a área compartilhada de protos; `buf generate` (BSR remote plugins, sem protoc local) gera para um `gen/go` scratch, depois os `.pb.go` são movidos manualmente para `apps/broker/internal/infra/grpc/gen/keyvalidationv1/` (scratch é gitignored).
- admin-api roda híbrido HTTP+gRPC (`connectMicroservice`+`startAllMicroservices` antes de `listen`); gRPC controller é `@Public()` (AD-010) — sem isso o `JwtAuthGuard` global quebraria em contexto RPC.
- `sqlc.yml` tem `database.uri` hardcoded para `localhost:5432`, mas o container `broker-database` mapeia para a porta host `5433` — editar temporariamente antes de `sqlc generate` e reverter depois (nunca commitar a porta trocada).
- Migrações do broker rodam via `docker run migrate/migrate -path migrations -database "postgresql://docker:docker@broker-database:5432/route_bastion?..."` na network `routebastion_development_default` (não há serviço de migração no compose; é invocação manual/one-off).
- **Drift conhecido (2026-08-17):** `docker-compose.yaml` na raiz não bate mais com os containers `admin-database`/`broker-database`/`admin-cache`/`broker-cache` realmente em uso (containers antigos, criados por uma versão anterior do compose com nomes de serviço diferentes dos atuais `database`/`cache`); `apps/admin-api/.env` referencia hostname `admin-database`, que o compose atual não define. `docker ps -a` mostra `admin-api`/`broker`/`api-gateway`/`migrations` parados há 3 meses. Rodar o app localmente via `pnpm dev` exige reconciliar isso primeiro — não é um problema desta feature, mas bloqueia qualquer verificação end-to-end em navegador até ser corrigido.
