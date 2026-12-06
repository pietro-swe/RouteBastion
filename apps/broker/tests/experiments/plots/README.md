# Figuras

Estes scripts **não calculam nada**. Todo número que o paper reporta sai do pacote Go
`internal/experiment/analysis`, que é coberto por testes; aqui só se desenha o CSV que ele emitiu.

```
go run ./cmd/experiment -mode analyse -out tests/experiments/results
python3 tests/experiments/plots/coverage.py tests/experiments/results
python3 tests/experiments/plots/sweep.py    tests/experiments/results google-fleet-routing
```

## Por que não existe `timing.py`

O `timing.csv` tem **três números** — mediana, p95 e p99. Três valores não são um gráfico: uma
barra para cada um ocupa meia página e comunica menos que a frase "a decisão custa 1,3 µs na
mediana, 12,2 µs no p99". Vão no texto ou numa tabela pequena.

Se em algum momento a distribuição inteira virar argumento (por exemplo, mostrar que a cauda não
cresce com o tamanho do pool), o gráfico certo é uma ECDF sobre `timing.jsonl`, não barras sobre o
resumo.

## Escolhas de cor

Um acento só, contra neutros, e uma rampa sequencial de tom único onde a mensagem é magnitude.
Nenhuma figura usa **cor como único portador de identidade**: a de cobertura tem rótulo direto em
cada barra, e os pontos degenerados da varredura são marcados por **hachura**, não por cor. Isso
mantém tudo legível em impressão preto e branco, que é o destino provável.
