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

## Provedores

Cada provedor de otimização de rotas é uma implementação de `VendorClient`, em `apps/broker/internal/infra/vendor_router/`. O pacote concentra as duas responsabilidades de falar com um provedor: a **conexão** (gRPC/HTTP) e a **tradução** entre as estruturas internas do RouteBastion e as do provedor. As duas ficam separadas dentro de cada implementação — `OptimizeSync` disca e chama; as funções `build*Request`/`map*Response` são puras e testáveis sem rede.

Os provedores têm **capacidades deliberadamente assimétricas**, e é essa assimetria que dá sentido a existir um corretor:

| Provedor | O que resolve | Limites |
| --- | --- | --- |
| **Google Fleet Routing** (Route Optimization API) | PRV completo: múltiplos veículos, shipments com coleta e entrega distintas, respeitando a precedência entre elas | — |
| **Google Routes** (Maps Routes API) | Caixeiro viajante de um veículo só, com reordenação de waypoints | 1 veículo; no máximo 25 paradas; **não conhece precedência** entre paradas |
| **Fake** (interno) | Vizinho mais próximo com distância de haversine, respeitando coleta antes de entrega | Sem chamada externa; para desenvolvimento e testes |

Um provedor **recusa explicitamente** o que não sabe modelar, com erro tipado, em vez de devolver um resultado degradado. O caso concreto: a Routes API reordena os waypoints livremente e não tem noção de "visite X antes de Y", então um shipment com coleta e entrega em lugares diferentes não pode ser expresso — o otimizador estaria livre para devolver uma rota que entrega antes de coletar. Em vez de produzir isso silenciosamente, o provedor recusa a operação (`.specs/STATE.md`, AD-019).

É essa declaração de capacidade que a Engine usa para filtrar candidatos antes de pontuar.

## Diagrama Entidade-Relacionamento

![Diagrama Entidade-Relacionamento](images/erd/2026-08-17.png)

- Link para documentação no dbdiagram: https://dbdocs.io/pietro.developer/RouteBastionDB
- Senha: Consultar com membro do projeto

### Quanto a alterações na estrutura dos dados

Alterações na estrutura dos dados devem ser feitas através de _migrations_ na `admin-api`.
