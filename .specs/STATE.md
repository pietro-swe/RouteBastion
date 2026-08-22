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
| AD-013 | active | 2026-08-22 | O pool de vendors da Engine do broker é **dividido por dono do dado**: `VendorConfig` (administrado — preço, SLA, certificados, limites de waypoints, URLs; vem da Admin API via Redis, **imutável depois de publicado**, compartilhado por ponteiro) e `VendorRuntime` (observado pelos workers do próprio broker — `IsOffline`, latência, network hops; guardado **por valor** no `SafeMap`, atualizado por copy-on-write). Um refresh de config **deve preservar** os runtimes. | Definido na Engine de seleção. Se as duas classes vivessem na mesma struct, uma edição de preço na Admin UI apagaria toda a telemetria observada e a Engine voltaria a pontuar às cegas até os workers reamostrarem. Valor + copy-on-write elimina aliasing sem mutex por vendor. |
| AD-014 | active | 2026-08-22 | Função de decisão da Engine = **Weighted Sum Model** com normalização **min-max sobre os candidatos da requisição**. Critérios de **custo** e **benefício** têm fórmulas distintas (`normalizeCost` / `normalizeBenefit`) — aplicar a de custo num critério de benefício inverte o ranking. Pesos são validados: não-negativos e somando 1 (tolerância `1e-6`), o que mantém o score em [0, 1] e comparável entre requisições. O denominador é protegido por epsilon (`1e-9`): quando todos empatam num critério — **inclusive o caso comum de um único sobrevivente do narrowing** — ele não discrimina ninguém e todos recebem 1. Empate no score final é desfeito pelo **menor ID** do vendor. | Sem a guarda, `max == min` produz `NaN`, que envenena a comparação de scores silenciosamente. Sem o desempate determinístico a seleção herdaria a ordem de iteração de mapa do Go, que é aleatória — mesma requisição rotearia para vendors diferentes a cada chamada. |
| AD-015 | active | 2026-08-22 | Métricas de rede da Engine (latência, network hops) são resumidas numa **estimativa pontual via EWMA com α = 0.2**, não numa faixa min/max por vendor. A primeira amostra semeia o acumulador verbatim. | A normalização min-max precisa de **um escalar por vendor** (o min/max é calculado *entre* candidatos); uma faixa por vendor não alimenta a fórmula. EWMA mantém ~5 observações relevantes, custa um float por métrica (sem buffer) e reflete degradação recente em poucas sondagens. |
| AD-016 | active | 2026-08-22 | Vendor **sem amostra** de um critério de runtime é **excluído do cálculo de min/max** daquele critério e recebe `neutralScore = 0.5`. | Incluí-lo como zero distorceria a escala de todos os outros (o vendor genuinamente mais rápido deixaria de pontuar 1). Dar-lhe 1 inundaria um vendor recém-cadastrado de tráfego; dar-lhe 0 o mataria de fome permanentemente, já que ele nunca receberia requisição para gerar amostra. |
| AD-017 | active | 2026-08-22 | O preço usado na pontuação é o **preço efetivo da operação**, derivado do `PriceType`: `PerRequest` → `Price`; `PerWaypoint` → `Price × WaypointsCount`. Como depende do nº de waypoints da requisição, o preço normalizado **não pode ser pré-computado nem cacheado** por vendor. | `Price` bruto não é comparável entre modelos de cobrança — R$0,01/waypoint e R$0,05/requisição não vivem no mesmo eixo. Corrige uma suposição inicial de que preço seria estático e cacheável; o `PriceType` derruba essa premissa. O cálculo é O(n) sobre uma lista já filtrada, então o custo é irrelevante. |

---

## Handoff

**Última atualização:** 2026-08-22

**Feature anterior:** `cloud-providers-crud` — 100% completa, Verifier PASS (`.specs/features/cloud-providers-crud/validation.md`, range `da29b5a..b24d9af`). 1 mutante sobreviveu (R-02, batch-loading anti-N+1 sem teste discriminante) — registrado como lição candidata **L-004** em `.specs/LESSONS.md`, gap de *cobertura*, não de código. Nada pendente.

**Trabalho atual:** **Fundação da Engine de seleção de vendors** (`apps/broker/pkg/engine/`) — **completa e verificada**. Decisões: AD-013 a AD-017.

> ⚠️ **Não seguiu o fluxo tlc-spec-driven.** Foi planejada em plan mode a partir de uma revisão de design conversacional, não via Specify → Design → Tasks → Execute → Verify. Por isso **não existe** `.specs/features/engine-vendor-selection/` com `spec.md`/`validation.md`, e não houve Verifier independente. O plano executado está em `~/.claude/plans/ok-vamos-seguir-com-splendid-crane.md` (fora do repo). Se essa rastreabilidade for necessária para a dissertação, o caminho é retro-especificar a feature.

**O que foi entregue:** pipeline de seleção ponta a ponta — snapshot privado do pool → 5 filtros de narrowing puros (online, endereço textual, waypoints, certificados, SLA) → preço efetivo → 3 passes de pontuação WSM (preço, latência, hops) → vencedor com desempate determinístico. `fetchAvailableVendors` virou a porta `VendorConfigSource` (interface), fakeável nos testes.

**Commits (7, um por task):** `ac33e21..09326dd` em `main`.

**Suites:** broker 83/83 com `-race` em 21 pacotes · `gofmt` limpo · `go build` OK · `go vet` sem issues. Os 6 critérios de aceite do plano verificados individualmente, incluindo `TestConcurrentSelectionsDoNotDrainThePool` sob `-race -count=3` (é o teste que prova que o bug original — narrowing mutando estado compartilhado — está morto).

**Escolhas com dívida consciente:**
- `normalizeBenefit` está implementada e testada mas **sem chamador em produção** — existe para quando entrar um critério de benefício (throughput, uptime). É intencional, não código morto por descuido.
- Stubs removidos de `engine.go` por pertencerem a outra camada, a voltar nos planos seguintes: `routeOperationToFinalVendor`, `checkIfVendorIsRateLimited`, `queueOperation`, `dispatchVendorPoolObserverWorker`, `dispatchAsyncOperationObserverWorker`, `dispatchVendorNetworkMetricsObserverWorker`, `Destroy`, `warmUp`.
- O TODO sobre narrowing por *features* de provedor continua comentado em `engine.go` (decisão do usuário: provavelmente não entra a tempo).

**Próximo passo natural — distribuição de config Admin API → Redis → Engine.** Desenho já validado, ainda não implementado:
1. **Redis ainda não é dependência do broker** — está no `docker-compose.yaml` mas não no `go.mod`; a única menção no código Go era um comentário. É trabalho net-new: client, config em `pkg/env/env_config.go`, wiring.
2. Admin API grava **payload antes da chave de versão** (`SET vendors:pool` → `SET vendors:version`). A ordem importa: versão nova + payload velho deixaria a Engine com dado velho para sempre; o inverso é inofensivo.
3. Broker faz **polling da chave de versão**, não Pub/Sub — Pub/Sub do Redis é fire-and-forget e a mensagem some se o broker estiver reconectando.
4. **Refresh completo periódico** (~5 min) independente da versão, como rede de segurança contra divergência do dual-write (DB grava, Redis falha). Consistência eventual com limite superior conhecido; outbox transacional julgado fora de escopo.
5. **Cold start:** Redis vazio (deploy novo/flush) deixa a Engine sem vendors. Precisa de `warmUp` buscando da Admin API via gRPC — reusar o canal já montado em `internal/infra/grpc/` para key validation.
6. O refresh **deve preservar `runtimes`** (AD-013).

**Campos que faltam na Admin API** para alimentar a Engine (comparação de `apps/packages/contracts/src/providers.ts` com o que `VendorConfig` consome). Já existe: `accessMethods` (→ `ConnectionMethod`/`ConnectionURL`), `supportsAsyncOperations`. Falta:
- `maxWaypointsPerRequest` é **um só** — a Engine precisa de `MaxSyncWaypoints` **e** `MaxAsyncWaypoints` separados
- `supportsTextualAddress`
- `securityCertificates` (relação N:N, provavelmente tabela própria)
- `priceType` + `price`
- `sla`

Trabalho: migração Drizzle + contracts + service/repository + formulário na Admin UI. Mecânico, espelha o CRUD de `providers` já feito.

**Ação externa pendente (fora deste repo, não bloqueia nada):** atualizar o ERD autoritativo no DBDiagram (https://dbdocs.io/pietro.developer/RouteBastionDB) — substituir o enum `communication_method` pela tabela `communication_methods`, adicionar `providers_name_unique` — e re-exportar `docs/images/ERD.png`. Sinalizado inline em `docs/ARCHITECTURE.md`. Os campos novos acima entram no mesmo passe.

**Estado atual:** `main` local, **7 commits à frente de `origin/main`** (que está em `1742d23`), não pushada. Perguntar ao usuário antes de qualquer `git push`.

**Branch:** `main`.

**Notas técnicas para reaproveitar:**
- `apps/packages/proto/` é a área compartilhada de protos; `buf generate` (BSR remote plugins, sem protoc local) gera para um `gen/go` scratch, depois os `.pb.go` são movidos manualmente para `apps/broker/internal/infra/grpc/gen/keyvalidationv1/` (scratch é gitignored).
- admin-api roda híbrido HTTP+gRPC (`connectMicroservice`+`startAllMicroservices` antes de `listen`); gRPC controller é `@Public()` (AD-010) — sem isso o `JwtAuthGuard` global quebraria em contexto RPC.
- `sqlc.yml` tem `database.uri` hardcoded para `localhost:5432`, mas o container `broker-database` mapeia para a porta host `5433` — editar temporariamente antes de `sqlc generate` e reverter depois (nunca commitar a porta trocada).
- Migrações do broker rodam via `docker run migrate/migrate -path migrations -database "postgresql://docker:docker@broker-database:5432/route_bastion?..."` na network `routebastion_development_default` (não há serviço de migração no compose; é invocação manual/one-off).
- **Drift conhecido (2026-08-17):** `docker-compose.yaml` na raiz não bate mais com os containers `admin-database`/`broker-database`/`admin-cache`/`broker-cache` realmente em uso (containers antigos, criados por uma versão anterior do compose com nomes de serviço diferentes dos atuais `database`/`cache`); `apps/admin-api/.env` referencia hostname `admin-database`, que o compose atual não define. `docker ps -a` mostra `admin-api`/`broker`/`api-gateway`/`migrations` parados há 3 meses. Rodar o app localmente via `pnpm dev` exige reconciliar isso primeiro — não é um problema desta feature, mas bloqueia qualquer verificação end-to-end em navegador até ser corrigido.
- **Testes Go do broker:** stdlib `testing` puro, table-driven, com fakes escritos à mão — **sem testify** (não está no `go.mod`). Padrão de fake: ver `internal/modules/auth/validator_test.go` e `pkg/engine/engine_test.go` (`fakeVendorConfigSource`). Rodar sempre com `-race`: `cd apps/broker && go test ./... -race`.
- **`concurrency.SafeMap` guarda apenas o mapa, não o apontado.** `Get`/`Set`/`Values` são seguros, mas mutar através de um `*V` recuperado do mapa **não** é protegido. Para valores mutáveis, guarde por valor e faça copy-on-write (`Get` → mutar a cópia → `Set`), como `Engine.ObserveLatency` faz com `VendorRuntime`. `Values()` devolve um snapshot cuja slice é do chamador.
- **`NewSafeMap` é obrigatório.** Um `SafeMap` de valor zero tem o mapa interno `nil` e entra em panic no primeiro `Set`; guardar o campo como `*SafeMap` inicializado pelo construtor (o `Engine` já fazia isso errado e foi corrigido em `ac33e21`).
