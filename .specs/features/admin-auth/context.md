# Admin Auth Context

**Gathered:** 2026-07-12
**Spec:** `.specs/features/admin-auth/spec.md`
**Status:** Ready for design

---

## Feature Boundary

Autenticação **full-stack** do painel administrativo do RouteBastion: um admin obtém acesso ao `admin-ui` (`/dashboard/*`) mediante credenciais validadas pelo `admin-api`. Inclui login com JWT (access + refresh), criação de senha no primeiro acesso (convite por e-mail) e recuperação de senha (reset por e-mail). NÃO inclui SSO/MFA nem gestão de admins (já existe o módulo `admins`).

---

## Implementation Decisions

### Escopo / vertical slice
- Full-stack: endpoint(s) de auth no `admin-api` (módulo `auth`, hoje só scaffold vazio) **+** UI (login, guards, logout, interceptor) no `admin-ui`.
- A UI não autentica sem backend, então o slice demonstrável inclui os dois lados.

### Mecanismo de sessão
- **JWT bearer.** Login retorna access token + refresh token. Access token vai no header `Authorization: Bearer <token>` via hook `beforeRequest` do `ky` (`shared/http/client.ts`).
- **Refresh token** para renovação silenciosa em background enquanto o admin está ativo; a sessão só cai após inatividade longa ou expiração absoluta.
- Refresh tokens são **rotacionados** e passíveis de **revogação** server-side (logout, reset de senha). O armazenamento (Redis vs Postgres) é decisão de Design — ver nota abaixo.

> ⚠️ Correção factual (Design): o Redis está **provisionado** (docker-compose `admin-cache` + env `REDIS_HOST/PORT/PASSWORD`), mas o módulo `infra/cache` está **vazio** (só o diretório existe). Usar Redis para tokens/rate-limit implica **implementar o módulo de cache**. Alternativa: guardar em Postgres via Drizzle (já 100% conectado).

### Persistência da sessão no cliente
- Tokens em **localStorage** → admin continua logado após reload e ao reabrir o navegador, até expirar.
- Tradeoff de XSS aceito, mitigado por CSP + escaping padrão do Vue. (Registrado como assumption na spec.)

### Primeiro acesso (criação de senha)
- Admins são criados **sem senha** (`passwordHash` null, `isPasswordCreationPending = true`).
- Ao criar um admin, o backend gera um **token de convite single-use com TTL** e **envia um e-mail** com o link de definição de senha.
- Ao definir a senha: grava `passwordHash`, seta `isPasswordCreationPending = false`, invalida o token.

### Recuperação de senha (reset)
- Admin solicita reset por e-mail → backend envia link com token single-use de TTL curto.
- Ao redefinir: atualiza `passwordHash`, invalida o token de reset e **revoga refresh tokens ativos** (força relogin nos outros dispositivos).
- Prioridade P2.

### Entrega de e-mail (nova infra)
- **E-mail real.** Necessária integração de envio de e-mail (convite + reset) — nova dependência no `admin-api`.
- Provedor concreto = **Resend** (SDK `resend`), atrás da porta `EmailSender`. Dev/e2e usam `FakeEmailSender` (sem envio real); prod usa `RESEND_API_KEY` + domínio verificado.

### Anti-abuso
- **Rate limit** no login por IP+email → `429` ao exceder. Sem lockout de conta (evita DoS de conta).
- Requests de reset também são rate-limited.

### Regras de status/estado (do schema existente)
- Admin `BLOCKED` não autentica (nem login nem refresh).
- Admin com `isPasswordCreationPending = true` não loga por senha (deve usar o convite).

### Agent's Discretion
- Algoritmo de hash de senha (default proposto: **argon2id**).
- TTLs concretos (access ~15min; refresh sliding com cap; convite ~72h; reset ~1h) — defaults propostos, ajustáveis na confirmação.
- Formato/claims do JWT e algoritmo de assinatura (default: HS256, segredo em env).
- Estrutura de templates de e-mail e escolha do adaptador/provedor concreto (Design).
- Endpoint de hidratação de sessão (`GET /auth/me`) vs decodificar claims no cliente.

### Declined / Undiscussed Gray Areas → Assumptions
- Nenhuma área foi recusada; todas as decididas estão acima. Sub-decisões não perguntadas (hash, TTLs, provedor, política de senha) foram registradas como **Assumptions** na spec com defaults + justificativa.

---

## Specific References

- Padrão **reveal-once** já usado nas API keys (`api-keys` UI/API) é referência para exibir segredos uma única vez, caso algum link precise ser mostrado na UI como fallback.
- `shared/http/client.ts` (`ky.create({ prefix: VITE_API_URL })`) é o ponto de injeção do header de auth e do handler de 401.
- Módulo `admins` (controller/service/repository + Result tuples + nestjs-zod) é o padrão a espelhar no novo módulo `auth`.
- `infra/cache` (Redis) — **diretório vazio** hoje; candidato a refresh tokens/rate-limit se a decisão de Design for Redis.
- `config/env/index.ts` — schema Zod de env (já com `REDIS_*`); ponto para adicionar `JWT_*`, TTLs e `SMTP_*`.
- `api-keys/api-key-token.ts` — padrão de token opaco (`randomBytes(32).base64url` + `sha256` no armazenamento) a reusar em convite/reset.

---

## Deferred Ideas

- SSO / OAuth / login social.
- MFA / 2FA.
- Verificação de senha vazada (HIBP) e políticas de complexidade avançadas.
- Lockout de conta / CAPTCHA.
- Tela de auditoria de eventos de auth.
- "Remember me" como toggle (a sessão sempre persiste enquanto válida).
