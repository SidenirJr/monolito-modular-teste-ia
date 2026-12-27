# Carga do Finance com k6

Execute na raiz com Node 24, npm, Bash 4+ e Docker Compose. Cada cenário sobe um projeto temporário e remove containers, imagens locais do projeto e volumes ao sair. O fluxo é **k6 → Gateway → HAProxy → Finance → PostgreSQL**. O laboratório usa o Gateway real com apenas a rota financeira configurada. Não altera os dados do ambiente escalado.

## Comparar uma e várias réplicas

```bash
npm run load:compare
# Para comparar uma e cinco réplicas com fases de 30 segundos
REPLICAS=5 STAGE=30s npm run load:compare
```

O comparativo roda em série. Primeiro repete a rampa de consultas com uma e três réplicas (pico de 1.000 req/s, 10s por fase). Depois repete 5.000 depósitos com 32 usuários virtuais nas duas topologias. Ajuste `REPLICAS`, `PEAK_RPS`, `STAGE`, `DEPOSITS` e `VUS` para mudar esses valores. As duas topologias recebem a mesma configuração e começam com bancos novos. A saída inclui uma tabela no terminal e o caminho do comparativo HTML com links para cada execução.

- [k6](http://localhost:5665) mostra vazão, erros e latência. A porta pode ser alterada com `DASHBOARD_PORT`.
- [HAProxy do laboratório](http://localhost:8405/) mostra a distribuição entre servidores, filas e estado de saúde. Veja a seção **finance**, linhas **UP**, coluna **Sessions → Total**. Os slots sem réplica ficam em **MAINT (resolution)**. Altere a porta com `LOAD_STATS_PORT`.
- Os painéis reiniciam entre cenários. Recarregue a página ao começar cada rodada. Os relatórios HTML e JSON ficam em `load-results/`. Para rodadas inferiores a quatro segundos o k6 pode gerar apenas JSON. Use `docker stats` para observar CPU e memória.

O HAProxy usa round-robin e descoberta pelo DNS do Docker para até 16 réplicas. O k6 valida os cabeçalhos do Gateway e identifica a réplica real via `x-upstream-instance-id`. A contagem do k6 por réplica inclui somente operações do cenário. O painel do HAProxy inclui também tráfego de preparação e verificação.

## Executar um cenário isolado

```bash
# 200 depósitos de um centavo, 8 usuários virtuais, 2 réplicas
npm run load:finance

# Aumentar a concorrência sobre a mesma conta
REPLICAS=3 VUS=32 DEPOSITS=5000 npm run load:finance

# Leituras com subida, patamar e descida de 15 segundos cada
npm run load:stress
```

O cenário de escrita inicia com saldo zero e confere o saldo em todas as réplicas, a quantidade de créditos e cada saldo intermediário. Defina `DEPOSITS` pelo menos igual a `VUS` e a `REPLICAS`. A verificação final lê todo o extrato, então o consumo de memória cresce com o número de depósitos.

O cenário de leitura sobe de 1 até `PEAK_RPS` (padrão 500), mantém a taxa e volta a 1. Cada fase dura `STAGE` (padrão 15s). Compare o patamar no gráfico, pois a média global inclui subida e descida. Aumente o pico gradualmente e repita para confirmar o último patamar sustentável. Se houver iterações descartadas, verifique também CPU do gerador e a quantidade de usuários virtuais.

Os limites iniciais são p95 abaixo de 200 ms e p99 abaixo de 500 ms nas requisições do cenário, zero falhas HTTP, zero iterações descartadas, todas as verificações válidas e tráfego em cada réplica. Uma violação retorna código de saída diferente de zero. A contagem global de HTTP inclui criação da conta e conferências finais.

## Interpretar a comparação

Com uma taxa de chegada fixa, o mesmo número de leituras é esperado enquanto o sistema acompanha a carga. Compare latências e descartes. Já os depósitos usam concorrência fixa e disputam a mesma linha do banco, o que limita o ganho de vazão. Repita a comparação antes de concluir que há diferença de capacidade. Os resultados dependem dos recursos do Docker compartilhados pelo gerador, Gateway e banco.

No ambiente de `docker-compose.scaled.yml`, o Gateway e as chamadas RPC de Orders usam o serviço `finance-lb`. O painel desse ambiente é separado e usa [localhost:8404](http://localhost:8404/) por padrão (`FINANCE_STATS_PORT`).
