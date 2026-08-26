# Arquitetura do monorepo RouteBastion

O projeto RouteBastion está arquitetado como um monorepo monolítico, contendo todas as aplicações necessárias para rodar o projeto inteiro.

As aplicações ficam na pasta `/apps`, sendo elas:
- `admin-api`: API administrativa do RouteBastion
- `admin-ui`: Interface Web que é usada para simplificar o uso das funcionalidades da `admin-api`
- `broker`: Motor de corretagem de provedores de APIs para otimização de rotas (que solucionam o Problema de Roteamento de Veículos (PRV))
- `packages`: Pacotes compartilhados entre os diferentes projetos (tipos TypeScript, definições Proto...)

## Tech Stack
Em cada um dos projetos está descrita tech stack, porém, algumas tecnolgias mais gerais incluem:
- `admin-ui`: TypeScript, Vue 3 + Pinia + Vue Router, PrimeVue (incl. Themes, Forms, Icons), TailwindCSS, ky, Zod, VueUse, Vitest
- `broker`: Go v1.26, Gin Gonic, sqlc
- Linters/Formatadores: Biome.js (TS), gofmt (Go)
- Gerenciador de Versões: Mise
- Outros: Docker + Docker Compose, Python v3.13

### Quanto a versões de ferramental

Tentamos manter sempre o nosso ferramental na versão mais recente _stable_ (no caso do Node.js, _LTS_), tanto pacotes quanto versões de linguagens e infraestrutura.

## Infraestrutura

O RouteBastion se utiliza de um banco de dados central PostgreSQL, que é utilizado por todas as aplicações back-end como fonte de dados.
A escolha de um só BD se deu como forma de evitar round-trips de rede desnecessários em uma eventual comunicação entre serviços.

Caso comunicação síncrona entre serviços seja necessária, gRPC deve ser utilizado.

Utilizamos Redis como forma de cachear dados críticos necessários para que o motor de corretagem possa realizar suas operações.

Essa utilização fora do padrão da indústria se dá pela peculiaridade da operação do RouteBastion:
- Broker precisa de dados para calcular melhor API disponível
- Admin API popula o cache e o mantém atualizado
- Broker consulta dados do cache ao invés do BD para realizar sua operação

## Motor de seleção de provedores (Engine)

O núcleo do `broker` é a Engine (`apps/broker/pkg/engine/`), responsável por escolher qual provedor de otimização de rotas atende cada requisição. A decisão é tomada em duas etapas.

**1. Narrowing — restrições rígidas.** Filtros que eliminam provedores incompatíveis, sem pontuar nada: status online, suporte a endereço textual, número de waypoints (cabe em modo síncrono, ou assíncrono quando o provedor suporta), certificações de segurança exigidas e SLA mínimo. Cada filtro é uma função pura que recebe candidatos e devolve candidatos — nunca mutam o pool compartilhado, de modo que requisições concorrentes não interferem umas nas outras.

**2. Pontuação — Weighted Sum Model.** Os sobreviventes são pontuados por soma ponderada sobre três critérios (preço, latência e network hops), cada um normalizado por min-max **entre os candidatos daquela requisição**:

```
score(vendor) = Σ  peso_c × normalizar_c(valor_c)
                c

normalizar_custo(v)     = (max - v) / (max - min)     # menor é melhor
normalizar_beneficio(v) = (v - min) / (max - min)     # maior é melhor
```

Critérios de custo e de benefício usam fórmulas distintas: aplicar a de custo num critério de benefício inverte o ranking. Os pesos são validados como não-negativos e somando 1, o que mantém o score em `[0, 1]` e comparável entre requisições. Vence o maior score; empates são desfeitos pelo menor ID do provedor, para que a seleção seja determinística.

Detalhes e justificativas em `.specs/STATE.md`, AD-013 a AD-017 — em especial o preço efetivo por modelo de cobrança (AD-017), o tratamento de provedor sem telemetria (AD-016) e a guarda contra divisão por zero quando todos os candidatos empatam num critério (AD-014).

### Origem dos dados da Engine

O pool de provedores é dividido por dono do dado:

- **Configuração** (`VendorConfig`): preço, SLA, certificações, limites de waypoints, URLs de acesso. Administrada na `admin-ui`, persistida pela `admin-api` e entregue ao broker via Redis. Imutável depois de publicada.
- **Telemetria** (`VendorRuntime`): status online, latência e network hops observados. Produzida pelos workers do próprio broker, nunca pela `admin-api`.

Um refresh de configuração precisa **preservar** a telemetria — caso contrário uma edição de preço no painel apagaria as métricas observadas e a Engine voltaria a pontuar sem dados até os workers reamostrarem (AD-013).

### O formato de uma requisição

Uma otimização é **uma rota**: um ponto de partida fixo, um conjunto de paradas cuja ordem é o que está sendo decidido, e um destino opcional (ausente, a rota volta ao início).

```json
{
  "start": { "id": "deposito", "latitude": -23.54, "longitude": -46.62 },
  "intermediaries": [
    { "id": "cliente-a", "address": "Av. Paulista, 1000, São Paulo" },
    { "latitude": -23.57, "longitude": -46.64 }
  ],
  "end": { "latitude": -23.60, "longitude": -46.70 },
  "weights": { "price": 0.5, "latency": 0.3, "networkHops": 0.2 },
  "minimumSLA": 99.0
}
```

Cada ponto é **exatamente uma** de duas formas: coordenada ou endereço textual. Nunca as duas, nunca nenhuma. O `id` é opcional e serve para o chamador reconhecer suas próprias paradas na ordem devolvida; quem não mandar recebe o índice de origem.

Se **qualquer** ponto vier como endereço, o broker deduz sozinho que a rota precisa de um provedor que fale endereços — não depende de o chamador ter sinalizado isso (AD-026).

### Do escolhido ao despacho

Escolher não basta: o provedor eleito ainda pode recusar a operação. O `Dispatcher` (`apps/broker/internal/modules/optimization/`) fecha esse laço.

```
POST /v1/optimizations/sync
  → autenticação por API key
  → Engine seleciona e explica (SelectionTrace)
  → ranking dos sobreviventes, melhor primeiro
  → chama o provedor; se ele RECUSAR, desce para o próximo
  → mede a duração e realimenta a Engine
```

Duas regras governam o laço, e a distinção entre elas é deliberada:

- **Recusa desce o ranking.** Uma recusa é determinística para aquele par provedor+operação — o segundo colocado tem chance real de aceitar, e o ranking já foi calculado. Aproveitá-lo é o que dá sentido a existir um corretor.
- **Falha de rede não desce.** A chamada pode já ter sido cobrada; retentar em outro provedor sem idempotência é arriscado. O erro sobe.

A latência medida em cada chamada **bem-sucedida** volta para a Engine e entra na média móvel do provedor — é o que faz o broker aprender. Chamadas que falharam ficam de fora de propósito: uma conexão recusada volta em cerca de um milissegundo, e deixar isso entrar na média faria um provedor quebrado parecer o mais rápido do pool e atrair todo o tráfego (`.specs/STATE.md`, AD-023 e AD-024).

### De onde vem o catálogo hoje

O pool ainda não vem do Redis: `internal/infra/vendorcatalog` serve um catálogo escrito à mão, com o mesmo formato que a Admin API vai publicar. Trocá-lo pelo adaptador Redis é uma mudança de construtor no ponto de fiação.

A variável `ENABLE_FAKE_VENDOR` acrescenta ao pool um otimizador em processo, que devolve rotas inventadas. Serve para exercitar o fluxo completo sem credenciais Google — e não para mais nada.

## Provedores

Cada provedor de otimização de rotas é uma implementação de `VendorClient`, em `apps/broker/internal/infra/vendor_router/`. O pacote concentra as duas responsabilidades de falar com um provedor: a **conexão** (gRPC/HTTP) e a **tradução** entre as estruturas internas do RouteBastion e as do provedor. As duas ficam separadas dentro de cada implementação — `OptimizeSync` disca e chama; as funções `build*Request`/`map*Response` são puras e testáveis sem rede.

Os provedores têm **capacidades deliberadamente assimétricas**, e é essa assimetria que dá sentido a existir um corretor. Cada um recusa exatamente o que o outro aceita:

| Provedor | Aceita | Recusa |
| --- | --- | --- |
| **Google Routes** (Maps API) | endereço textual, `placeId`, coordenada | rotas com mais de 25 paradas |
| **Google Fleet Routing** (Route Optimization API) | rotas grandes, `placeId`, coordenada | **endereço textual** — o SDK não tem essa forma |
| **Fake** (interno) | coordenada | endereço textual; serve rotas inventadas, para desenvolvimento |

Um provedor **recusa explicitamente** o que não sabe modelar, com erro tipado, em vez de devolver um resultado degradado. O caso mais claro: o Fleet Routing só aceita coordenadas e `placeId`, então um pedido com endereço textual é impossível para ele — descartar o endereço e rotear para o lugar errado seria pior que recusar (`.specs/STATE.md`, AD-019 e AD-025).

É essa declaração de capacidade que a Engine usa para filtrar candidatos antes de pontuar — e por isso um pedido com endereço nem chega a ser tentado no Fleet Routing.

## Observabilidade

O broker é instrumentado com **OpenTelemetry**. Uma requisição produz uma árvore de três níveis:

```
optimization.OptimizeSync              (span raiz, por requisição)
├── engine.SelectMostSuitableVendor    (a decisão, com o funil em eventos)
└── vendor.<nome>.OptimizeSync         (a chamada ao provedor escolhido)
```

Quando um provedor recusa e o despacho desce o ranking, aparece um span `vendor.*` por tentativa — o de quem recusou traz `vendor.outcome=unsupported` e **não** está marcado como erro.

**Onde os spans saem** depende de `OTEL_ENDPOINT`:

| `OTEL_ENDPOINT` | Destino |
| --- | --- |
| vazio (padrão) | Impressos no terminal em JSON. Sem infraestrutura nenhuma — rodar local nunca é silencioso. |
| `localhost:4318` | Exportados via OTLP para o serviço `jaeger` do compose. UI em http://localhost:16686, serviço `Broker-API`. |

Subir o coletor: `docker compose up jaeger`.

### O funil da decisão

Perguntar "por que a Engine escolheu esse provedor?" — ou pior, "por que ela não escolheu nenhum?" — exige mais do que uma linha de log. `SelectMostSuitableVendor` devolve um **`SelectionTrace`** junto do vendor: quantos candidatos entraram, o que cada filtro de narrowing fez (inclusive os que não eliminaram ninguém), os valores brutos e normalizados de cada critério para cada sobrevivente, e o vencedor.

O trace é devolvido **mesmo quando a seleção falha** — que é exatamente quando ele importa, porque não sobrou vendor nenhum para inspecionar. `EliminatedBy(vendorID)` responde diretamente à pergunta feita na prática: "o provedor X deveria estar disponível, cadê ele?".

O mesmo funil aparece no span como um evento por filtro, legível numa UI de tracing.

### Instrumentação dos provedores

Cada chamada a um provedor é envolvida por `TracedVendorClient`, um decorator — os provedores em si não têm código de observabilidade. O span registra nome do provedor, tamanho da requisição, duração e desfecho.

O desfecho distingue três casos, e a distinção é deliberada: uma **recusa** (`unsupported`) é o provedor funcionando corretamente e declinando algo que ele não sabe modelar, então o span **não** é marcado como erro — marcá-lo geraria alarme falso em qualquer painel. Só uma **falha** real recebe status de erro.

## Diagrama Entidade-Relacionamento

![Diagrama Entidade-Relacionamento](images/erd/2026-08-25.png)

- Link para documentação no dbdiagram: https://dbdocs.io/pietro.developer/RouteBastionDB
- Senha: Consultar com membro do projeto

### Quanto a alterações na estrutura dos dados

Alterações na estrutura dos dados devem ser feitas através de _migrations_ na `admin-api`.
