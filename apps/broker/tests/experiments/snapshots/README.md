# Pool do paper — proveniência de cada número

O envelope do catálogo é decodificado com `DisallowUnknownFields`, então nenhum comentário cabe
dentro dos JSON. Toda justificativa vive aqui. **Este arquivo é a fonte das citações do paper.**

Acesso às fontes: **2026-08-31**. Preços em **USD**.

## Verificado em fonte oficial do Google

| Campo | Valor | Fonte |
| --- | --- | --- |
| `sla` (ambos) | `99.9` | [Google Maps Platform SLA](https://cloud.google.com/maps-platform/terms/sla) — "Monthly Uptime Percentage" de 99,9% para os Covered Services |
| `maxSyncWaypoints` (Routes) | `25` | [Set intermediate waypoints](https://developers.google.com/maps/documentation/routes/intermed_waypoints) — `computeRoutes` aceita no máximo 25 waypoints intermediários |
| `price` (Routes) | `0.01` por requisição | [Core services pricing list](https://developers.google.com/maps/billing-and-pricing/pricing) — Compute Routes, SKU **Pro** (`02F7-1B55-DC90`), primeira faixa paga: US$ 10,00 por 1.000 |
| `priceType` (Routes) | `PER_REQUEST` | [Routes API Usage and Billing](https://developers.google.com/maps/documentation/routes/usage-and-billing) — Compute Routes é faturada por requisição |
| `price` (Fleet) | `0.01` por shipment | [Core services pricing list](https://developers.google.com/maps/billing-and-pricing/pricing) — Route Optimization, SKU **Single Vehicle Routing** (`2020-AA6E-7D49`), primeira faixa paga: US$ 10,00 por 1.000 |
| `priceType` (Fleet) | `PER_WAYPOINT` | [Cost model](https://developers.google.com/maps/documentation/route-optimization/concepts/costs) — a cobrança é por número de shipments da requisição |
| `supportsTextualAddress` | `true` / `false` | AD-026 — verificado nos SDKs: a Routes API aceita endereço textual livre; o Route Optimization aceita apenas coordenada e `placeId` |

`WaypointsCount` do broker é `len(Intermediaries)` (`dispatcher.go:53`), a mesma unidade que a Routes
API limita em 25 e que o Route Optimization fatura como shipment. Preço e limite usam a mesma
unidade, sem conversão.

## Decisões de modelagem — declarar no paper

- **SKU da Routes: Pro, não Essentials.** Essentials cobre até 10 waypoints intermediários; acima
  disso a requisição já é faturada em faixa mais cara. O workload dos experimentos vai até 40
  paradas, então Pro é a faixa honesta. A Engine modela **um** preço por vendor e não expressa o
  degrau Essentials→Pro; isso é simplificação declarada.
- **SKU do Route Optimization: Single Vehicle Routing, não Fleet Routing.** Uma otimização do
  RouteBastion é **uma rota, um veículo** (AD-025), e o SKU Fleet Routing só se aplica a requisições
  com 2+ veículos. O nome do adapter (`google-fleet-routing`) nomeia a API, não o SKU.
- **Faixa gratuita ignorada.** As duas APIs têm cota mensal grátis. Modelá-la distorceria a
  comparação de preço nos primeiros milhares de pedidos, e é detalhe comercial, não arquitetural.
- **Primeira faixa paga de volume.** Ambos os preços vêm da faixa "Cap – 100.000". Volumes maiores
  têm desconto progressivo em ambos, e as curvas não são paralelas.

## ⚠️ Provisório — precisa de verificação

| Campo | Valor | O que falta |
| --- | --- | --- |
| `securityCertificates` | `ISO_IEC_27001`, `SOC2` | Não verificado na página de compliance do Google Cloud. **Inerte nos experimentos**: idêntico nos dois vendors e o workload não exige certificado, então o filtro nunca elimina ninguém. |

## O limite do Route Optimization não é uma contagem

Verificado em 2026-08-31: **o Google não documenta um número máximo de shipments por requisição**
para o Route Optimization. Os limites publicados são de outra natureza:

| Limite | Valor | Aplica-se a |
| --- | --- | --- |
| Consultas por minuto | 60 QPM | `optimizeTours` e a variante long-running |
| Tamanho da requisição | 100 MB por `OptimizeToursRequest` | ambos |
| Deadline padrão (REST) | 60 s | `optimizeTours` |
| `timeout` configurável | 1 s a 1800 s; até 3600 s com `allowLargeDeadlineDespiteInterruptionRisk` | ambos |

Fontes: [Configure timeouts and deadlines](https://developers.google.com/maps/documentation/route-optimization/timeouts),
[projects.optimizeTours](https://developers.google.com/maps/documentation/route-optimization/reference/rest/v1/projects/optimizeTours),
[projects.optimizeToursLongRunning](https://developers.google.com/maps/documentation/route-optimization/reference/rest/v1/projects/optimizeToursLongRunning).

Isso é **assimetria qualitativa, não só numérica**, e é um ponto forte para o paper: a Routes é
limitada por um teto estrutural rígido (25 waypoints intermediários), enquanto o Route Optimization
é limitado por **tamanho de payload e tempo de solver**. São restrições de tipos diferentes, e a
Engine só sabe expressar a primeira.

`maxSyncWaypoints: 1000` no fixture é, portanto, um **stand-in para a ausência de teto documentado**
— não um limite publicado pelo Google. Qualquer valor acima da faixa do workload (5–40) produz os
mesmos resultados. O paper deve dizer que o provedor não publica limite de contagem, não afirmar
1000 como se fosse dele.

## Por que `supportsAsync` é `false` nos dois

Não é omissão. A interface `VendorClient` (`internal/infra/vendor_router/router.go:28`) declara
**apenas `OptimizeSync`**, e nenhuma implementação — `routes.go`, `fleet_routing.go`, `fake.go` —
tem caminho assíncrono. O Route Optimization *oferece* `optimizeToursLongRunning`, mas o
RouteBastion não o chama.

O fixture descreve **o que o broker consegue fazer**, não o que a API poderia. Marcar
`supportsAsync: true` faria o narrowing admitir rotas que o dispatcher depois não conseguiria
atender — a Engine escolheria um vendor para uma rota grande e a chamada falharia.

Consequência a registrar: o ramo `fitsAsync` de `narrowDownByWaypointsNumber` está hoje **sem uso em
produção**, porque nenhum vendor declara `supportsAsync`. Vale uma frase na seção de limitações.

## Telemetria — sintética, nunca medida

`paper-pool.telemetry.json` **não contém medição**. São parâmetros de uma análise de sensibilidade:
sem eles, nenhum candidato teria amostra, todos cairiam no `neutralScore` de AD-016 em latência, e a
varredura de pesos degeneraria. Os valores (Routes 180 ms, Fleet 850 ms) refletem apenas a
expectativa qualitativa de que resolver uma otimização custa mais que traçar uma rota ponto a ponto.

**Nenhum valor de `networkHops` é semeado, de propósito.** Nada em produção alimenta
`ObserveNetworkHops`, então qualquer número de hops seria invenção pura. Deixá-lo ausente mantém o
critério visivelmente sem amostra e exercita o caminho neutro de AD-016.

Medir latência de verdade é o experimento C, que depende de créditos de nuvem e fica para a
dissertação.

---

# Distribuição de paradas por rota — `loggibud.waypoints.json`

Substitui o sorteio uniforme em `[min-waypoints, max-waypoints]`, que era uma **suposição minha
sem fonte**. Passe com `-waypoint-dist`; quando presente, ele ignora `-min-waypoints`/`-max-waypoints`.

## Fonte

**LoggiBUD** — *Loggi Benchmark for Urban Deliveries*, conjunto `cvrp-instances-1.0`: 1.320
instâncias CVRP, regiões `rj-*`, `df-*`, `pa-*` (Rio de Janeiro, Distrito Federal, Belém),
5.179.472 entregas. Capacidade de veículo 180 em todas as 1.320 instâncias; `size` de entrega
entre 1 e 10, média **5,501**, desvio padrão **2,87** e mediana **5**: praticamente uniforme,
com 514.353 a 521.670 entregas em cada um dos dez tamanhos (calculado em 2026-09-23 sobre as
5.179.472 entregas do snapshot abaixo, pedido na revisão de 17/09).

⚠️ **O repositório original (`github.com/loggi/loggibud`) saiu do ar, e o S3
(`loggibud.s3.amazonaws.com/dataset.zip`) devolve 404.** O arquivo foi obtido do Internet Archive:

- snapshot `20240724032534`, 414.192.212 bytes
- `http://web.archive.org/web/20240724032534id_/https://loggibud.s3.amazonaws.com/dataset.zip`
- forks do código sobrevivem em `github.com/thnery/loggibud` e `github.com/AlexiaScheffer/loggibud`

O paper precisa citar isso como benchmark arquivado, não como recurso vivo.

## Derivação

O LoggiBUD publica **instâncias**, não soluções, então o número de paradas por rota não vem pronto.
O que as instâncias dão é a capacidade do veículo e o tamanho de cada entrega — e numa instância
urbana densa a restrição que decide quantas paradas cabem numa rota é a capacidade.

Rotas são formadas por empacotamento *next-fit* sobre a distribuição empírica de tamanhos, com um
**limiar de 166 unidades** (semente 20260906).

### O limiar não é ajustado ao que se quer prever

Esse é o ponto que sustenta a metodologia. Farias et al. (2024), ICEIS, pp. 305–312, Tabela 1,
coluna `Loggi`, tabula para a **solução-base do próprio LoggiBUD**: frota, demanda total atendida e
número de pontos de entrega, por região. Duas grandezas independentes saem daí por aritmética:

| | RJ | DF | PA | **agregado** |
| --- | --- | --- | --- | --- |
| caminhões | 145 | 32 | 10 | **187** |
| demanda | 23.531 | 5.353 | 1.634 | **30.518** |
| pontos de entrega | 4.273 | 986 | 297 | **5.556** |
| **carga/rota** (demanda ÷ frota) | 162,28 | 167,28 | 163,40 | **163,20** |
| **paradas/rota** (pontos ÷ frota) | 29,47 | 30,81 | 29,70 | **29,71** |
| utilização (carga ÷ 180) | 90,2% | 92,9% | 90,8% | **90,7%** |

O limiar é fixado **só pela carga/rota**. As paradas/rota são lidas como **teste**:

| | publicado | derivado | erro |
| --- | --- | --- | --- |
| carga média por rota | 163,20 | 163,00 | 0,1% |
| **paradas médias por rota** | **29,71** | **29,63** | **0,3%** |

Um botão, dois alvos, o segundo acerta sem ajuste. É uma **verificação de consistência independente**,
não uma calibração; mas também não é uma validação completa da distribuição (ver limitações abaixo).

O déficit de 9,3% contra a capacidade nominal de 180 é a **penalidade geográfica**: a rota real
fecha antes de encher, porque a próxima entrega que caberia nem sempre está perto.

### Dois cuidados na aritmética

- **O Farias não reporta paradas por rota.** Ele reporta frota, demanda e pontos de entrega. As
  paradas/rota são conta nossa em cima dos números dele. O paper precisa dizer isso.
- **O agregado é ponderado pela frota, não média das médias.** O RJ tem 145 dos 187 caminhões. A
  média simples das três regiões dá 29,99 — foi esse o erro da primeira versão, que levou ao limiar
  de 168 e a uma distribuição deslocada meia parada para cima.

## O que saiu

| | |
| --- | --- |
| rotas derivadas | 174.796 |
| média | 29,63 |
| desvio-padrão | 2,88 |
| mínimo / máximo | 9 / 44 |
| p05 / mediana / p95 | 25 / 29 / 35 |
| **P(paradas ≤ 25)** | **0,0654** |

A última linha é a que decide tudo: o teto de 25 waypoints intermediários da Routes API exclui
**93,5% das rotas reais de última milha brasileira**.

## Limitações a declarar

- **É uma derivação, não uma leitura.** As paradas vêm de empacotamento por capacidade, não de
  resolver o VRP. A verificação agora cobre **dois momentos publicados** em vez de um, mas os dois são
  primeiros momentos: a **forma** da distribuição continua sendo consequência do empacotamento.
  Por isso o paper fala em *consistency check*, não em *validation*.
- **O viés tem direção conhecida.** Uma solução real deixa uma cauda de rotas curtas — o último
  veículo leva o que sobrou — enquanto o next-fit enche toda rota até o limiar. A distribuição
  derivada é portanto **mais estreita na ponta baixa** que a real. Os **93,5% devem ser lidos como
  teto**, não como estimativa pontual.
- **A correção existe e é alcançável.** O repositório do LoggiBUD traz os baselines (OR-Tools, LKH)
  e o avaliador `loggibud/v1/eval/task1.py`. Rodá-los produz soluções reais, e soluções reais dão o
  histograma medido. Fica para a dissertação.
- **LoggiBUD é última milha urbana de encomendas.** **Não** vale para distribuição regional: Mendes
  & Iori (2020) e Cavecchia et al. (2023), na distribuição farmacêutica italiana, têm 3–4 paradas
  por rota, com teto contratual de 6 a 8 (`MCR`, Tabela 2 do Mendes). São regimes diferentes e o
  paper deve dizer qual está modelando.
- **A fração de endereço textual (`-address-share`) continua sem fonte.** Com as rotas quase sempre
  acima de 25, ela é o parâmetro dominante da cobertura, então vai como varredura de sensibilidade
  e não como valor único.
