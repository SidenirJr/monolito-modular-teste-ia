# Carga do Finance com k6

Execute na raiz com Node 24, npm, Bash 4+ e Docker Compose. Cada cenário sobe um projeto temporário e remove containers, imagens locais do projeto e volumes ao sair. O fluxo é **k6 → Gateway → HAProxy → Finance → PostgreSQL**. Os cenários exclusivos de Finance usam o Gateway real com apenas a rota financeira configurada. A simulação de loja ativa também Inventory e Orders. Não altera os dados do ambiente escalado.

## Simulação de loja por cinco minutos

Execute `npm run load:simulate` e abra o link do Grafana impresso no terminal. O comando inicia o monitoramento, prepara 12 produtos e 32 contas fictícias e mantém duas réplicas de Finance por padrão. Use `REPLICAS=3 npm run load:simulate` para mudar a quantidade. Os cinco minutos começam após a inicialização dos containers e dos dados.

O k6 começa com 10 ações por segundo. A cada minuto, a taxa varia gradualmente até atingir 30, 55, 20, 65 e 10 ações por segundo, respectivamente. O perfil é sintético. Cada ação sorteia uma consulta de catálogo (20%), produto (25%), saldo (25%), extrato (10%), um depósito (8%) ou uma compra (12%). Cada compra inclui uma segunda requisição para verificar o pedido confirmado. A taxa de requisições pode exceder a de ações.

No final, a simulação compara os saldos das 32 contas com os respectivos extratos, salva os relatórios e remove o ambiente temporário. O Grafana e o histórico do k6 continuam disponíveis. Para uma verificação rápida, use `SIM_STAGE=3s npm run load:simulate` (cinco fases de três segundos).

## Acesso pelo navegador

Abra [http://localhost:5665](http://localhost:5665) após iniciar o painel com `npm run load:dashboard`. Os comandos de carga já iniciam esse serviço automaticamente. Durante a carga, o Caddy encaminha a conexão para o painel web do k6. Fora da execução, o mesmo endereço lista os relatórios locais. O [histórico](http://localhost:5665/reports/) também pode ser acessado durante a carga. Não é necessário instalar o Grafana.

O painel local continua ativo no Docker após a remoção dos containers de teste. Para desligá-lo, execute `npm run load:dashboard:stop` após o término do teste. Os relatórios permanecem em disco.

## CPU e memória durante a carga

Execute `npm run monitor:up` antes de iniciar o k6. O script imprime o link do Grafana filtrado pelo projeto de cada rodada. Selecione o serviço `finance` para ver as réplicas individualmente ou deixe todos os serviços para observar também Gateway, HAProxy, PostgreSQL e o gerador de carga. Depois da execução, ajuste o intervalo de tempo para incluir o período do teste. Os gráficos mantêm o histórico mesmo quando os containers temporários já foram removidos.

## Como ler os painéis do Grafana

O terminal imprime links filtrados pelo projeto temporário. Se a rodada já terminou, abra o link de histórico e troque de painel pelos atalhos no topo. O Grafana atualiza a cada 5 s. As taxas usam janelas de 10 s com amostras a cada 2 s. Aguarde pelo menos duas coletas. Testes muito curtos podem terminar antes disso.

- [Tráfego HTTP](http://localhost:3030/d/erp-http/http) mostra requisições por segundo, latência e percentual de respostas 4xx/5xx nas rotas registradas de cada módulo. IDs são agrupados pelo padrão da rota. O tempo vai da entrada no módulo até o envio da resposta. Inclui sondas do laboratório que consultam a API. Falhas antes de chegar ao módulo e a latência do gateway aparecem na visão do cliente no k6.
- [Comunicação entre módulos](http://localhost:3030/d/erp-rpc/rpc) mede chamadas HTTP RPC feitas por Orders, incluindo rede, timeouts e erros. A distribuição por réplica soma as requisições públicas e internas recebidas, exceto eventos. As chamadas em memória do monólito não geram RPC.
- [Indicadores de negócio](http://localhost:3030/d/erp-business/business) mostra taxas de criação, confirmação e cancelamento, pagamentos, reservas, compensações e estornos. Uma recusa pode retornar HTTP 200. Conta-se a compensação quando Orders termina de liberar a reserva por falha ou recusa financeira. Eventos contam na origem, sem duplicação nos assinantes.
- [Recursos](http://localhost:3030/d/erp-containers/containers) permite comparar os picos de latência com CPU e memória no mesmo intervalo.

O p95 estima o tempo abaixo do qual terminaram 95% das operações. As estimativas usam histogramas. Sem chamadas não há percentil. Os gráficos de taxa não são totais contábeis e podem perder operações anteriores à primeira coleta ou posteriores à última.

O script `scripts/monitor-targets.sh` registra cada container deste checkout com o rótulo `erp.metrics.port` na rede interna `erp-metrics`. O Prometheus lê os alvos em `data/monitoring/targets/`. Confira o job `erp` em [Targets](http://localhost:9090/targets). O endpoint `GET /metrics` está nos processos de domínio e no monólito, sem proxy no gateway. No monólito, ele usa a mesma porta da aplicação.

## Comparar uma e várias réplicas

```bash
npm run load:compare
# Para comparar uma e cinco réplicas com fases de 30 segundos
REPLICAS=5 STAGE=30s npm run load:compare
```

O comparativo roda em série. Primeiro repete a rampa de consultas com uma e três réplicas (pico de 1.000 req/s, 10s por fase). Depois repete 5.000 depósitos com 32 usuários virtuais nas duas topologias. Ajuste `REPLICAS`, `PEAK_RPS`, `STAGE`, `DEPOSITS` e `VUS` para mudar esses valores. As duas topologias recebem a mesma configuração e começam com bancos novos. A saída inclui uma tabela no terminal e o caminho do comparativo HTML com links para cada execução.

- [k6](http://localhost:5665) mostra vazão, erros e latência. A porta pode ser alterada com `DASHBOARD_PORT`.
- [HAProxy do laboratório](http://localhost:8405/) mostra a distribuição entre servidores, filas e estado de saúde. Veja a seção **finance**, linhas **UP**, coluna **Sessions → Total**. Os slots sem réplica ficam em **MAINT (resolution)**. Altere a porta com `LOAD_STATS_PORT`.
- O endereço do k6 permanece disponível entre os cenários e mostra os relatórios salvos. Recarregue a página ao começar cada rodada. O HAProxy da porta 8405 só existe durante o teste. Os relatórios HTML e JSON ficam em `load-results/`. Para rodadas inferiores a quatro segundos o k6 pode gerar apenas JSON. Use `docker stats` para observar CPU e memória.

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
