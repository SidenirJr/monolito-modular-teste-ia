# Monólito Modular com Escalabilidade Independente por Domínio

Repositório de referência prática e laboratório de arquitetura demonstrando como projetar, implementar, testar e operar um **Monólito Modular** capaz de **escalar cada domínio de negócio de forma independente** — com documentação completa orientada tanto para engenheiros humanos quanto para **agentes de IA** (`AGENTS.md` + `MODULE.md` + ADRs).

---

## Por que este projeto existe?

Muitas equipes caem no dilema:

- **Monólito tradicional ("Big Ball of Mud")**: fácil de começar, mas com alto acoplamento e impossível de escalar ou separar partes sob carga.
- **Microsserviços prematuros**: complexidade operacional enorme desde o dia 1 (rede, observabilidade, deploy distribuído, versionamento) antes mesmo do domínio estabilizar.

O **Monólito Modular** resolve esse dilema:

1. **Desenvolvimento e operação simples** no dia 1: um único repositório, um único processo (`ENABLED_MODULES=all`), comunicação em memória (_In-Process_) com latência próxima de zero.
2. **Fronteiras rígidas desde o início**: cada domínio é isolado por contratos públicos (`public/contract.ts`), possui banco de dados próprio (`<modulo>.db`) e tem suas fronteiras garantidas por **testes arquiteturais automatizados**.
3. **Escala independente sob demanda**: quando um domínio vira gargalo (ex.: `inventory` na Black Friday ou `finance` por isolamento/compliance), **a mesma base de código e imagem Docker** sobem aquele domínio em um processo/container separado com múltiplas réplicas — sem reescrever regras de negócio!

---

## Arquitetura em 1 Minuto

```mermaid
flowchart TB
    Client["Cliente / API Consumer"] --> Edge["HTTP Router / Gateway"]

    subgraph Modulos["Mesma Base de Código (Monólito Modular)"]
        direction LR
        ORD["Módulo Orders<br/>(Saga de Checkout)<br/>DB: orders.db"]
        INV["Módulo Inventory<br/>(Estoque e Reservas)<br/>DB: inventory.db"]
        FIN["Módulo Finance<br/>(Contas, Pagamentos, Ledger)<br/>DB: finance.db"]
    end

    Edge --> ORD
    Edge --> INV
    Edge --> FIN

    ORD -- "InventoryContract<br/>(In-Process OU HTTP RPC)" --> INV
    ORD -- "FinanceContract<br/>(In-Process OU HTTP RPC)" --> FIN
    INV -. "Eventos (low_stock_alert)<br/>(Local OU HTTP Peer Push)" .-> ORD
```

### Modos de Implantação Suportados (Zero Alteração de Código)

| Modo                          | Configuração (`ENABLED_MODULES`)             | Transporte entre Módulos                                | Quando usar                                                                  |
| :---------------------------- | :------------------------------------------- | :------------------------------------------------------ | :--------------------------------------------------------------------------- |
| **Monólito Unificado**        | `all` (padrão)                               | 100% _In-Process_ (memória)                             | Desenvolvimento local, MVP, tráfego uniforme                                 |
| **Híbrido (Escala Seletiva)** | Nó A: `inventory,orders`<br/>Nó B: `finance` | Local entre `inventory↔orders`, HTTP RPC para `finance` | Isolar ou escalar apenas o domínio gargalo                                   |
| **Totalmente Escalado**       | `inventory`, `finance`, `orders`, `gateway`  | HTTP RPC interno + Eventos remotos                      | Escala horizontal independente por domínio (ex.: `inventory` com 3 réplicas) |

---

## Pré-requisitos

- **Node.js 24+** e npm para executar o TypeScript e instalar as dependências.
- **PostgreSQL 17** com um banco por módulo para os testes de integração, escala e E2E. O Docker Compose do projeto prepara os três bancos.
- **Chromium** para os testes de navegador do Playwright.

---

## Execução Rápida (Quickstart)

### 1. Quality Gate Completo (Linter + Formatador + Typecheck + Todos os Testes + Playwright E2E)

```bash
npm ci
npx playwright install chromium
# Se os bancos ainda não estiverem disponíveis na porta 5432
docker compose -f docker-compose.monolith.yml up --build --wait postgres
npm run quality
```

### Verificações antes do commit

O `npm ci` local instala o hook de pré-commit do Husky. Ele executa `npm run check` em todo o projeto, inclusive nas alterações fora da área de stage, sem editar arquivos. Essa etapa dispensa banco e navegador.

- O Biome verifica formatação e ordem dos imports. Avisos de lint, `any` explícito e imports, variáveis ou parâmetros sem uso bloqueiam o commit.
- O TypeScript em modo estrito rejeita `any` implícito e verifica locais e parâmetros sem uso. Use o prefixo `_` em parâmetros obrigatórios que a implementação precisa ignorar.
- Um valor recebido de uma API já tipada como `any` pode passar por essas regras. Ao receber dados externos, prefira `unknown` e valide o tipo antes de usá-los.

O [GitHub Actions](./.github/workflows/ci.yml) repete a verificação em pull requests e pushes para `main` e executa a suíte completa. Para impedir merges com falhas, configure o check `quality` como obrigatório na proteção da branch.

Para executar as etapas separadamente, use os comandos abaixo.

```bash
# Qualidade de código
npm run lint               # Biome linter
npm run format:check       # Verificação de formatação (use `npm run format` para formatar)
npm run typecheck          # Verificação estrita TypeScript (tsc --noEmit)

# Pirâmide de testes
npm run test:arch          # Fitness functions: valida isolamento de módulos e bancos
npm run test:unit          # Testes unitários (domínio puro, money, config, event-bus)
npm run test:integration   # Testes de integração (Inventory, Finance, Orders Saga + PostgreSQL)
npm run test:scaling       # Testes de escalabilidade (4 nós isolados, híbrido, multi-réplica)
npm run test:e2e           # Testes End-to-End com Playwright (Browser Chromium + API + Escalado)
```

> O repositório também inclui um painel Web operacional em `http://127.0.0.1:3000/` (servido pelo Monólito ou Gateway) e um pipeline CI pronto em [.github/workflows/ci.yml](./.github/workflows/ci.yml).

### 2. Rodar as Demonstrações Prontas (lado a lado!)

```bash
# Executa o fluxo completo de negócio em 1 processo (In-Process)
npm run demo:monolith

# Executa o MESMO fluxo com 4 instâncias isoladas (Gateway + Inventory + Finance + Orders)
npm run demo:scaled
```

### 3. Subir manualmente no Modo Monólito Unificado

```bash
npm run start:monolith
```

Em outro terminal, teste o fluxo completo via `curl`:

```bash
# 1. Inspecione a topologia ativa (verá transportMap 100% "in-process")
curl -s http://127.0.0.1:3000/topology | jq

# 2. Cadastre um produto no Estoque
curl -s -X POST http://127.0.0.1:3000/api/inventory/products \
  -H "content-type: application/json" \
  -d '{"sku":"NOTEBOOK-PRO","name":"Notebook Pro 16","unitPriceCents":850000,"initialQuantity":5,"lowStockThreshold":3}' | jq

# 3. Abra uma conta no Financeiro (R$ 10.000,00 de saldo inicial)
curl -s -X POST http://127.0.0.1:3000/api/finance/accounts \
  -H "content-type: application/json" \
  -d '{"customerId":"cust_maria","holderName":"Maria Silva","initialBalanceCents":1000000,"creditLimitCents":0}' | jq

# 4. Faça um pedido (Saga: reserva estoque -> cobra financeiro -> confirma baixa)
curl -s -X POST http://127.0.0.1:3000/api/orders \
  -H "content-type: application/json" \
  -d '{"customerId":"cust_maria","items":[{"sku":"NOTEBOOK-PRO","quantity":1}]}' | jq

# 5. Repita o pedido (agora sem saldo -> pagamento RECUSADO -> Saga compensa e libera estoque!)
curl -s -X POST http://127.0.0.1:3000/api/orders \
  -H "content-type: application/json" \
  -d '{"customerId":"cust_maria","items":[{"sku":"NOTEBOOK-PRO","quantity":1}]}' | jq

# 6. Confira o estoque (4 disponíveis, 0 reservados) e o extrato financeiro
curl -s http://127.0.0.1:3000/api/inventory/products/NOTEBOOK-PRO | jq
curl -s http://127.0.0.1:3000/api/finance/accounts/cust_maria/ledger | jq
```

### 4. Subir manualmente no Modo Escalado por Domínio (4 processos locais)

Abra 4 terminais separados (usando a **mesma** base de código):

```bash
# Terminal 1 — Domínio de Estoque isolado (:3001)
npm run start:inventory

# Terminal 2 — Domínio Financeiro isolado (:3002)
npm run start:finance

# Terminal 3 — Domínio de Pedidos isolado (:3003) chamando Estoque e Financeiro via HTTP RPC
npm run start:orders

# Terminal 4 — API Gateway (:3000) roteando /api/inventory, /api/finance e /api/orders
npm run start:gateway
```

Ou com **Docker Compose** (escalando, por exemplo, apenas o domínio de estoque para 3 réplicas):

```bash
# Modo Monólito (1 container)
docker compose -f docker-compose.monolith.yml up --build

# Modo Escalado por Domínio (3 réplicas de inventory + 1 finance + 1 orders + 1 gateway)
docker compose -f docker-compose.scaled.yml up --build --scale inventory=3
```

---

## Carga pelo Gateway e balanceamento do Finance

Para observar o ERP funcionando, execute `npm run load:simulate` e abra o link do Grafana mostrado no terminal. Durante cinco minutos, o k6 alterna consultas, depósitos e compras em um ambiente isolado com dados fictícios. O comando inicia o monitoramento automaticamente.

Execute `npm run load:compare` para comparar uma e três réplicas com consultas e depósitos. O laboratório cria bancos temporários e salva o comparativo em `load-results/compare-*.html`. Acompanhe [a carga no k6](http://localhost:5665) e [as réplicas no HAProxy](http://localhost:8405/) enquanto cada cenário roda. Entre os testes, a porta 5665 mostra o histórico. Use `npm run load:dashboard` para abrir o serviço sem iniciar carga e `npm run load:dashboard:stop` para encerrá-lo.

No Compose escalado, Gateway e Orders usam o HAProxy para acessar Finance. Para iniciar com três réplicas, execute `docker compose -f docker-compose.scaled.yml up -d --build --scale finance=3`. O [painel do HAProxy do ambiente escalado](http://localhost:8404/) fica disponível enquanto o serviço estiver ativo. Consulte o [guia de carga](tests/load/README.md) para ajustar os parâmetros e interpretar as métricas.

## Monitoramento da aplicação e dos containers

Com Docker Compose, Bash e OpenSSL, execute `npm run monitor:up`. Abra o [Grafana](http://localhost:3030/) para consultar CPU e memória por container e serviço. O acesso local de leitura dispensa login. O [Prometheus](http://localhost:9090/targets) coleta métricas do cAdvisor e dos módulos a cada dois segundos e guarda sete dias de histórico em um volume Docker.

Os links no topo do Grafana preservam o projeto e o intervalo ao alternar entre [tráfego HTTP](http://localhost:3030/d/erp-http/http), [comunicação entre módulos](http://localhost:3030/d/erp-rpc/rpc), [indicadores de negócio](http://localhost:3030/d/erp-business/business) e recursos dos containers. Consulte o [guia dos gráficos](tests/load/README.md#como-ler-os-painéis-do-grafana).

- Para monitorar o Compose escalado ou monolítico, suba os módulos com `--build` e execute `npm run monitor:up` após iniciar, recriar ou escalar os containers. A simulação faz o registro automaticamente.
- Em **Projeto**, selecione o projeto do ERP ou o laboratório `finance-load-…`. Em **Serviço**, selecione `finance` para comparar réplicas. O painel atualiza a cada cinco segundos. Atualize a página se o projeto acabou de surgir.
- Na CPU, 100% corresponde a um núcleo lógico. O gráfico usa a taxa média em dez segundos. A memória mostra o conjunto de trabalho (_working set_), que exclui o cache inativo de arquivos.
- Execute `npm run monitor:status` para conferir os serviços. Use `npm run monitor:down` para parar a coleta preservando os volumes. A primeira inicialização gera a senha de `admin` em `data/monitoring/grafana.env`, ignorado pelo Git. Preserve esse arquivo junto com o volume do Grafana.
- A configuração foi validada com Docker Desktop Linux e cgroups v2. O cAdvisor acessa os sockets locais do Docker e do containerd para identificar os containers. Esses sockets dão acesso privilegiado ao daemon mesmo com a montagem em modo de leitura. O coletor fica em uma rede interna, sem porta publicada. Grafana e Prometheus escutam somente no loopback do host.

## Mapa Completo da Documentação

### Para Agentes de IA (Compatível com Claude Code, Codex, Gemini/Antigravity, Cursor, Copilot e Windsurf)

- **[AGENTS.md](./AGENTS.md)** _(com symlinks `CLAUDE.md`, `GEMINI.md`, `.github/copilot-instructions.md` e regra `.cursor/rules/project-architecture.mdc`)_ — Guia mestre com invariantes arquiteturais, mapa do repositório, playbooks de alteração, anti-padrões e lista das 10 skills instaladas.
- **[.agents/skills/ATTRIBUTION.md](./.agents/skills/ATTRIBUTION.md)** — Catálogo e atribuição CC-BY-4.0 das 10 skills instaladas do [Tech Leads Club — Agent Skills](https://github.com/tech-leads-club/agent-skills) (`tlc-spec-driven`, `tlc-spec-lean`, `coding-guidelines`, `evolutionary-modular-architecture`, `modular-design-principles`, `tactical-ddd`, `coupling-analysis`, `create-adr`, `the-judge`, `playwright-skill`), expostas via fonte única `.agents/skills/` + symlinks em `.claude/skills`, `.cursor/skills`, `.codex/skills`, `.gemini/skills`, `.github/skills`, `.windsurf/skills` e `.agent/skills`.
- **[docs/architecture/AGENT_WORKFLOW.md](./docs/architecture/AGENT_WORKFLOW.md)** — Como agentes de IA devem navegar e modificar módulos com contexto mínimo e validação determinística.
- Contexto isolado por módulo:
  - **[src/modules/inventory/MODULE.md](./src/modules/inventory/MODULE.md)**
  - **[src/modules/finance/MODULE.md](./src/modules/finance/MODULE.md)**
  - **[src/modules/orders/MODULE.md](./src/modules/orders/MODULE.md)**

### Arquitetura e Decisões (ADRs)

- **[docs/architecture/OVERVIEW.md](./docs/architecture/OVERVIEW.md)** — Visão arquitetural completa, camadas internas (Clean/Hexagonal) e diagramas.
- **[docs/architecture/SCALING_STRATEGY.md](./docs/architecture/SCALING_STRATEGY.md)** — Estratégia de escalabilidade independente por domínio (Monólito → Híbrido → Escalado → Microsserviços).
- **[docs/architecture/MODULE_BOUNDARIES.md](./docs/architecture/MODULE_BOUNDARIES.md)** — Regras de isolamento de código/dados e _Fitness Functions_.
- **[docs/architecture/COMMUNICATION_PATTERNS.md](./docs/architecture/COMMUNICATION_PATTERNS.md)** — Comunicação síncrona transparente, eventos assíncronos e Saga de compensação.
- **ADRs (Architecture Decision Records)**:
  - [ADR 0001 — Adoção do Monólito Modular](./docs/adr/0001-modular-monolith-architecture.md)
  - [ADR 0002 — Banco de Dados Isolado por Módulo](./docs/adr/0002-isolated-database-per-module.md)
  - [ADR 0003 — Comunicação Transparente de Localização](./docs/adr/0003-location-transparent-module-communication.md)
  - [ADR 0004 — Implantação Seletiva de Módulos para Escala Independente](./docs/adr/0004-selective-module-deployment-for-scaling.md)

### Documentação de Domínios (Bounded Contexts)

- **[docs/domains/INVENTORY.md](./docs/domains/INVENTORY.md)** — Linguagem ubíqua, regras de reserva/baixa, endpoints e eventos de Estoque.
- **[docs/domains/FINANCE.md](./docs/domains/FINANCE.md)** — Contas, limite de crédito, pagamentos, estornos e livro-razão Financeiro.
- **[docs/domains/ORDERS.md](./docs/domains/ORDERS.md)** — Máquina de estados de Pedidos, Saga de Checkout e compensação.
