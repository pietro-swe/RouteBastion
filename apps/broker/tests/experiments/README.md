# Experimento: motor de seleção de provedores

Este diretório reproduz a avaliação do motor de seleção do broker (`pkg/engine`). O aparato
executa o motor de produção no próprio processo, sobre uma carga sintética calibrada com o
LoggiBUD. Ele não chama nenhum provedor e não usa rede, então qualquer máquina com Go regenera
os resultados.

## Onde está cada parte

| Caminho (a partir de `apps/broker`) | Conteúdo |
| --- | --- |
| `cmd/experiment` | CLI fina: lê flags e chama um runner. |
| `internal/experiment/*` | Geração da carga, políticas de linha de base, runners, registros, manifests e a análise que calcula cada número reportado. Tudo coberto por testes. |
| `tests/experiments/snapshots` | Entradas: o catálogo e a telemetria do pool real, a distribuição de paradas do LoggiBUD e os três pools hipotéticos. A proveniência de cada valor está no `README.md` dessa pasta. |
| `tests/experiments/results-*` | Saídas: manifests, CSVs e registros brutos (`*.jsonl.xz`). |
| `tests/experiments/plots` | Scripts Python (matplotlib) que só desenham os CSVs. |
| `tests/experiments/reproduce.sh` | Regenera todos os `results-*`. |

## Reproduzir

Requer o Go do `go.mod` (1.27). A partir de `apps/broker`:

```bash
# Regenera ao lado, sem tocar nos resultados versionados:
tests/experiments/reproduce.sh /tmp/rb-results

# Compara com os versionados (descomprime os registros brutos antes):
for f in tests/experiments/results-*/*.jsonl.xz; do xz -dk "$f"; done
for f in tests/experiments/results-*/{coverage,sweep}.{csv,jsonl}; do
  [ -e "$f" ] || continue
  cmp "$f" "/tmp/rb-results/${f#tests/experiments/}" && echo "ok $f"
done
```

As execuções de cobertura e de varredura de pesos são determinísticas: com as sementes do
manifest (carga 42, linha de base aleatória 99), elas reproduzem os CSVs e os JSONL byte a byte.
A medição de latência (`timing`) depende da máquina, então só a ordem de grandeza se reproduz.

Sem argumento, `reproduce.sh` sobrescreve os resultados versionados.

## Resultados

| Diretório | Execuções | Pergunta |
| --- | --- | --- |
| `results-loggibud` | cobertura, varredura de pesos, latência | RQ1, RQ2 e RQ4 sobre o pool real (dois produtos Google) |
| `results-addr-{0.0,0.1,0.3,0.5,0.7}` | cobertura | sensibilidade à fração de requisições com endereço textual |
| `results-plus-{coordinate,textual,selfhosted}` | cobertura, varredura de pesos | RQ3: o pool real mais um provedor **inventado** |

Cada execução grava um manifest com a configuração completa da carga, as sementes e o SHA-256
do catálogo e da telemetria usados. Esses SHA-256 conferem com os arquivos de `snapshots/`
(`sha256sum`). O campo `commit` aponta para o histórico da branch em que o experimento foi
desenvolvido, que foi arquivado fora deste repositório; o código que regenera os resultados é
o deste diretório.

Os registros brutos vão comprimidos com xz, porque os `.jsonl` somam cerca de 570 MB e alguns
passam do limite de arquivo do GitHub. `xz -dk <arquivo>` recupera o original.

## Figuras

```bash
python3 tests/experiments/plots/coverage.py  tests/experiments/results-loggibud
python3 tests/experiments/plots/sweep.py     tests/experiments/results-loggibud google-fleet-routing
python3 tests/experiments/plots/pools.py     /tmp/pools.pdf
python3 tests/experiments/plots/waypoints.py tests/experiments/snapshots/loggibud.waypoints.json /tmp/waypoints.pdf
```
