# Pools hipotéticos — análise de composição

⚠️ **Nada aqui é medição.** Preço, latência, teto de paradas e SLA destes provedores extras foram
**inventados** para responder uma pergunta de "o que seria preciso", não para descrever produtos
reais. O paper tem que rotular assim toda vez que citar estes números.

Os dois vendors da Google em cada arquivo são os mesmos de `../paper-pool.catalogue.json`, com
proveniência verificada. O terceiro é o hipotético.

| Pool | Terceiro provedor | Para responder |
| --- | --- | --- |
| `plus-coordinate` | só coordenadas, teto 150, US$ 0,008/req, SLA 99,9, 260 ms | adicionar provedor **do mesmo formato** muda alguma coisa? |
| `plus-textual` | aceita endereço textual, teto 150, US$ 0,012/req, SLA 99,9, 300 ms | e um que **preencha a lacuna**? |
| `plus-selfhosted` | aceita endereço textual (geocodificador na frente), teto 1000, US$ 0,001/req, SLA 99,0, 3000 ms | e um **não-dominado** (barato e lento)? |

## Resultado (workload LoggiBUD, `-address-share 0.3`)

| Pool | Cobertura do broker | Melhor fixo | Vantagem | Varredura de pesos |
| --- | ---: | ---: | ---: | --- |
| `paper-pool` (hoje) | 72,94% | 71,00% | +1,94 pp | plana |
| `plus-coordinate` | 72,94% | 71,00% | +1,94 pp | plana |
| `plus-textual` | 100,00% | 100,00% | 0,00 pp | plana (230/231 no novo) |
| `plus-selfhosted` | 100,00% | 100,00% | 0,00 pp | **121/110 entre dois vendors** |

Duas leituras, e as duas vão para o paper:

1. **Cobertura é união.** Se existe um provedor que atende tudo, escolher ele é sempre certo e o
   broker não tem o que decidir. Cobertura só discrimina na faixa estreita em que ninguém domina.
2. **O trade-off precisa de provedores não-dominados.** O `plus-selfhosted` é barato e lento contra
   uma API cara e rápida; nenhum domina o outro, e aí o vetor de pesos passa a decidir. Dois
   produtos da Google, tabelados na mesma lista, não produzem essa tensão.

O `plus-selfhosted` modela o plano da dissertação (VROOM/OR-Tools auto-hospedado com
geocodificador). SLA 99,0 reflete não haver contrato; os 3000 ms e o US$ 0,001 são ordem de
grandeza plausível, **não medidos**.
