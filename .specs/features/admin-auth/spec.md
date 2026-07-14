# Admin Auth Specification

## Problem Statement

O painel administrativo (`admin-ui`) tem telas de CRUD (`admins`, `customers`, `api-keys`) totalmente abertas: não há login, guards de rota nem sessão, e o `admin-api` não expõe autenticação (módulo `auth` é só scaffold vazio, sem libs de auth). Além disso, todo admin é criado sem senha (`isPasswordCreationPending = true`), então hoje não existe caminho para um admin obter acesso. Precisamos de um fluxo de autenticação full-stack para proteger o back-office e permitir onboarding real de admins.

## Goals

- [ ] Um admin com senha definida consegue logar no `admin-ui` e acessar `/dashboard/*`; sem sessão válida, é barrado e redirecionado para `/auth`.
- [ ] Sessão via JWT (access + refresh) que renova em background e persiste entre reloads, com logout que encerra a sessão server-side.
- [ ] Onboarding: admin recém-criado recebe e-mail de convite e define a própria senha no primeiro acesso.
- [ ] Recuperação: admin consegue redefinir a senha por e-mail (P2).
- [ ] Login protegido por rate limit; admins `BLOCKED` ou com senha pendente não autenticam.

## Out of Scope

Explicitly excluded. Documented to prevent scope creep.

| Feature | Reason |
| ------- | ------ |
| SSO / OAuth / login social | Não requerido; aumenta muito a superfície. Deferred. |
| MFA / 2FA | Fora do MVP de auth; feature futura. |
| Lockout de conta / CAPTCHA | Decisão explícita: apenas rate limit (evita DoS de conta). |
| Verificação de senha vazada (HIBP) / políticas de complexidade avançadas | Política de senha fica em length-first simples. |
| Seleção definitiva do provedor de e-mail | Decisão de Design; a spec assume porta `EmailSender` + adaptador. |
| Gestão de admins (CRUD) | Já existe no módulo `admins`. |
| "Remember me" como toggle | Sessão sempre persiste enquanto o token for válido. |
| Tela de auditoria de eventos de auth | Só logging estruturado nesta spec. |

---

## Assumptions & Open Questions

Every ambiguity is resolved or recorded here — nothing is left silently unclear.

| Assumption / decision | Chosen default | Rationale | Confirmed? |
| --------------------- | -------------- | --------- | ---------- |
| Algoritmo de hash de senha | **argon2id** (nova dep) | Recomendação atual OWASP; supera bcrypt em resistência a GPU. | n |
| Assinatura do JWT | HS256, segredo em env | Serviço único valida seus próprios tokens; sem necessidade de par de chaves. | n |
| TTL do access token | ~15 min | Curto para limitar janela de roubo; renovado por refresh. | n |
| TTL / política do refresh token | Sliding; cap absoluto ~7 dias; rotação a cada uso + detecção de reuso | "Renova enquanto ativo, cai após inatividade longa" (escolha do usuário). | n |
| Armazenamento de refresh token / revogação | **Redis** via **novo** módulo `infra/cache` (hoje vazio) | Permite revogar (logout/reset), rotacionar e TTL nativo; ver Design AD-004. | y |
| TTL do token de convite | ~72 h, single-use, guardado com hash | Janela razoável para 1º acesso. | n |
| TTL do token de reset | ~1 h, single-use, guardado com hash | Curto para reset. | n |
| Entrega de e-mail | Porta `EmailSender`; **Resend** (SDK) em prod, `FakeEmailSender` em dev/teste | DX simples; baixo volume; provedor trocável. | y |
| Hidratação de sessão no boot | `GET /auth/me` com o access token | Fonte de verdade do admin atual; UI não confia só no claim. | n |
| Política de senha | mínimo 12 caracteres, não-vazia; sem classes de complexidade obrigatórias | Length-first (NIST); simples e testável. | n |
| Storage dos tokens no cliente | localStorage | Escolha do usuário (persistência entre reloads/reabrir navegador). Tradeoff XSS mitigado por CSP + escaping Vue. | n |
| Transporte do access token | header `Authorization: Bearer` via hook `beforeRequest` do `ky` | Padrão bearer; ponto único em `shared/http/client.ts`. | n |
| Mensagens de erro de login/reset | genéricas, sem enumeração de usuário | Evita descoberta de e-mails válidos. | n |

**Open questions:** none — all resolved or logged above.

---

## User Stories

### P1: Login e sessão do admin ⭐ MVP

**User Story**: Como admin com senha definida, quero logar no painel e permanecer autenticado enquanto uso o sistema, para acessar as telas de administração com segurança.

**Why P1**: Sem isso, o back-office fica totalmente aberto e ninguém tem acesso controlado.

**Acceptance Criteria**:

1. WHEN um admin envia email + senha válidos THEN o sistema SHALL autenticar e responder com um access token e um refresh token.
2. WHEN um admin envia credenciais inválidas THEN o sistema SHALL responder `401` com mensagem genérica (sem revelar se o e-mail existe).
3. WHEN um admin com status `BLOCKED` tenta logar THEN o sistema SHALL recusar (`403`) independentemente da senha estar correta.
4. WHEN um admin com `isPasswordCreationPending = true` tenta logar por senha THEN o sistema SHALL recusar e indicar o uso do link de convite.
5. WHEN as tentativas de login do mesmo IP+email excedem o limite THEN o sistema SHALL responder `429`.
6. WHEN o access token expira e há refresh token válido THEN o sistema SHALL emitir novo access token (rotacionando o refresh) sem forçar novo login.
7. WHEN o refresh token está expirado, inválido ou revogado THEN o sistema SHALL recusar o refresh e a UI SHALL redirecionar para `/auth`.
8. WHEN uma requisição autenticada recebe `401` THEN a UI SHALL tentar UM refresh e repetir a chamada; se o refresh falhar, SHALL limpar a sessão e ir para `/auth`.
9. WHEN um usuário não autenticado navega para qualquer rota `/dashboard/*` THEN a UI SHALL redirecioná-lo para `/auth`.
10. WHEN um usuário autenticado navega para `/auth` THEN a UI SHALL redirecioná-lo para `/dashboard`.
11. WHEN o admin faz logout THEN o sistema SHALL revogar o refresh token server-side e a UI SHALL limpar os tokens e ir para `/auth`.
12. WHEN o app carrega com token armazenado THEN a UI SHALL hidratar o admin atual via `GET /auth/me` e, se inválido, cair para `/auth`.
13. WHEN o admin recarrega a página ou reabre o navegador com sessão válida THEN a UI SHALL mantê-lo logado (tokens em localStorage) até a expiração.

**Independent Test**: Com um admin semeado com senha, logar via UI, ver o dashboard, recarregar (continua logado), esperar o access token expirar (refresh transparente), fazer logout (volta a `/auth` e o refresh token deixa de funcionar).

---

### P1: Primeiro acesso — definição de senha por convite ⭐ MVP

**User Story**: Como admin recém-criado, quero receber um e-mail de convite e definir minha senha, para conseguir acessar o painel pela primeira vez.

**Why P1**: Sem isso nenhum admin real consegue obter senha, então o login não é utilizável ponta-a-ponta.

**Acceptance Criteria**:

1. WHEN um novo admin é criado THEN o sistema SHALL gerar um token de convite single-use com TTL e enviar um e-mail com o link de definição de senha.
2. WHEN o admin abre um link de convite válido e envia uma senha conforme a política THEN o sistema SHALL gravar `passwordHash`, setar `isPasswordCreationPending = false` e invalidar o token.
3. WHEN o token de convite está expirado, já usado ou inválido THEN o sistema SHALL recusar com mensagem clara e permitir reenvio do convite.
4. WHEN a senha enviada viola a política (ex.: < 12 caracteres) THEN o sistema SHALL recusar com erro de validação descrevendo a regra.
5. WHEN o envio do e-mail de convite falha THEN a criação do admin SHALL persistir mesmo assim e o convite SHALL ser reenviável (a falha de e-mail não perde o admin).

**Independent Test**: Criar um admin, capturar o e-mail (fake/Mailhog), abrir o link, definir senha válida, confirmar `isPasswordCreationPending = false`, e então logar com a nova senha.

---

### P2: Recuperação de senha (reset por e-mail)

**User Story**: Como admin que esqueceu a senha, quero solicitar um link de redefinição por e-mail e criar uma nova senha, para recuperar o acesso.

**Why P2**: Importante para operação contínua, mas não bloqueia o MVP de login/onboarding.

**Acceptance Criteria**:

1. WHEN um admin solicita reset para um e-mail conhecido THEN o sistema SHALL enviar um e-mail com token single-use de TTL curto; WHEN o e-mail é desconhecido THEN o sistema SHALL responder de forma idêntica (sem enumeração).
2. WHEN o admin abre um link de reset válido e envia senha conforme a política THEN o sistema SHALL atualizar `passwordHash`, invalidar o token de reset e revogar os refresh tokens ativos (força relogin).
3. WHEN o token de reset está expirado, usado ou inválido THEN o sistema SHALL recusar com mensagem clara.
4. WHEN pedidos de reset do mesmo email+IP excedem o limite THEN o sistema SHALL responder `429`.

**Independent Test**: Pedir reset para um admin existente, capturar o e-mail, abrir o link, definir nova senha, confirmar que a senha antiga não loga mais e que sessões ativas foram revogadas.

---

## Edge Cases

- WHEN dois refreshes concorrentes usam o mesmo refresh token THEN o sistema SHALL rotacionar e detectar reuso — o segundo uso do token já rotacionado SHALL falhar e revogar a cadeia (proteção contra roubo).
- WHEN o admin redefine a senha THEN todas as sessões/refresh tokens anteriores SHALL ser invalidados.
- WHEN o provedor de e-mail está indisponível THEN o token SHALL ser persistido e a entrega SHALL ser reportada como falha reenviável (não trava a operação principal).
- WHEN um token (convite/reset) aparece na URL THEN ele SHALL ser single-use, transmitido só via HTTPS e NÃO logado.
- WHEN o access token está malformado/expirado sem refresh válido THEN a API SHALL responder `401` e a UI SHALL cair para `/auth`.
- WHEN um admin `BLOCKED` possui refresh token ativo THEN o refresh SHALL ser recusado (status reavaliado a cada refresh).

---

## Requirement Traceability

| Requirement ID | Story | Phase | Status |
| -------------- | ----- | ----- | ------ |
| AUTH-01 | P1 Login | Design | Pending |
| AUTH-02 | P1 Login | Design | Pending |
| AUTH-03 | P1 Login | Design | Pending |
| AUTH-04 | P1 Login | Design | Pending |
| AUTH-05 | P1 Login | Design | Pending |
| AUTH-06 | P1 Login | Design | Pending |
| AUTH-07 | P1 Login | Design | Pending |
| AUTH-08 | P1 Login | Design | Pending |
| AUTH-09 | P1 Login | Design | Pending |
| AUTH-10 | P1 Login | Design | Pending |
| AUTH-11 | P1 Login | Design | Pending |
| AUTH-12 | P1 Login | Design | Pending |
| AUTH-13 | P1 Login | Design | Pending |
| AUTH-14 | P1 Invite | Design | Pending |
| AUTH-15 | P1 Invite | Design | Pending |
| AUTH-16 | P1 Invite | Design | Pending |
| AUTH-17 | P1 Invite | Design | Pending |
| AUTH-18 | P1 Invite | Design | Pending |
| AUTH-19 | P2 Reset | - | Pending |
| AUTH-20 | P2 Reset | - | Pending |
| AUTH-21 | P2 Reset | - | Pending |
| AUTH-22 | P2 Reset | - | Pending |

**ID format:** `AUTH-[NUMBER]`
**Status values:** Pending → In Design → In Tasks → Implementing → Verified
**Coverage:** 22 total, 0 mapped to tasks, 22 unmapped ⚠️ (mapeamento ocorre em Tasks)

---

## Implicit-Requirement Dimensions Sweep

| Dimension | Resolução |
| --------- | --------- |
| Input validation & bounds | Formato de e-mail; política de senha (min 12); formato/tamanho de tokens (AUTH-18). |
| Failure / partial-failure | Falha de envio de e-mail não perde admin/token e é reenviável (AUTH-17, edge cases). |
| Idempotency / retry / dedup | Tokens single-use (convite/reset); refresh rotacionado com detecção de reuso (edge cases). |
| Auth boundaries & rate limits | Rate limit login e reset → 429 (AUTH-05, AUTH-22); `BLOCKED`/pendente barrados (AUTH-03, AUTH-04). |
| Concurrency / ordering | Refresh concorrente → rotação + reuse detection (edge cases). |
| Data lifecycle / expiry | TTLs de access/refresh/convite/reset; revogação em logout e reset (AUTH-11, AUTH-20). |
| Observability | Logging estruturado de eventos de auth (login ok/falha, emissão/rotação de token, set/reset de senha) sem vazar segredos. |
| External-dependency failure | Provedor de e-mail indisponível → token persiste, entrega reportada/reenviável (edge cases). |
| State-transition integrity | `isPasswordCreationPending` true→false no set-password; `ACTIVE`/`BLOCKED` reavaliado no refresh; estados do token issued→used/expired/revoked. |

---

## Success Criteria

How we know the feature is successful:

- [ ] Um admim consegue: receber convite → definir senha → logar → navegar `/dashboard/*` → permanecer logado após reload → logout, ponta-a-ponta.
- [ ] Rotas `/dashboard/*` inacessíveis sem sessão válida (redirect para `/auth`); `/auth` inacessível logado (redirect para `/dashboard`).
- [ ] Access token expira e é renovado transparentemente; logout e reset revogam refresh tokens (sessões antigas param de funcionar).
- [ ] Login e reset resistem a brute-force via rate limit (`429`); nenhuma mensagem permite enumeração de e-mails.
- [ ] Senhas nunca trafegam/armazenam em texto claro; tokens em URL são single-use e não logados.
