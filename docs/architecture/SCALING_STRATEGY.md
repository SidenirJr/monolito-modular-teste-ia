# Estratégia de Escalabilidade Independente por Domínio

O maior mito sobre monólitos é que "um monólito nunca pode escalar partes individuais". Um **Monólito Modular** bem projetado permite escalar cada domínio independentemente **sem reescrever o código e sem quebrar o repositório único**, usando **Implantação Seletiva de Módulos** (_Selective Module Boot_).

---

## 1. Evolução Gradual (4 Estágios de Escala)

### Estágio 1 — Monólito Unificado (Custo Operacional Mínimo)

Todos os módulos rodam no mesmo processo e comunicam-se em memória:

```bash
ENABLED_MODULES=all PORT=3000 node src/main.ts
```

```mermaid
flowchart LR
    Client --> Node["Processo Único (ENABLED_MODULES=all)<br/>[Gateway + Orders + Inventory + Finance]<br/>Comunicação: In-Process (~0ms)"]
    Node --> DB1[(inventory.db)]
    Node --> DB2[(finance.db)]
    Node --> DB3[(orders.db)]
```

### Estágio 2 — Modo Híbrido (Escala Cirúrgica de 1 Domínio Gargalo)

Suponha que o domínio **Financeiro** precise de isolamento de compliance/CPU dedicado ou que **Estoque** sofra picos de leitura na Black Friday. Você extrai **apenas esse domínio** mantendo o restante junto:

```bash
# Nó A: Financeiro dedicado (:3002)
ENABLED_MODULES=finance PORT=3002 node src/main.ts

# Nó B: Inventory + Orders juntos (:3000) chamando Finance via HTTP RPC
ENABLED_MODULES=inventory,orders PORT=3000 FINANCE_SERVICE_URL=http://127.0.0.1:3002 node src/main.ts
```

```mermaid
flowchart LR
    Client --> Core["Nó Core (ENABLED_MODULES=inventory,orders)<br/>inventory ↔ orders: In-Process"]
    Core -- "HTTP RPC (/_internal/finance/*)<br/>+ Proxy (/api/finance/*)" --> Fin["Nó Finance Dedicado (ENABLED_MODULES=finance)<br/>Escala independente!"]
    Core --> DB1[(inventory.db)]
    Core --> DB3[(orders.db)]
    Fin --> DB2[(finance.db)]
```

### Estágio 3 — Totalmente Escalado por Domínio (Réplicas Independentes)

Cada domínio roda em seu próprio grupo de containers/réplicas atrás de um Load Balancer / API Gateway — ainda a partir da **mesma imagem Docker (`Dockerfile`)**:

```bash
docker compose -f docker-compose.scaled.yml up --build --scale inventory=3 --scale finance=2
```

```mermaid
flowchart TB
    Client --> GW["API Gateway<br/>ENABLED_MODULES=gateway"]

    GW -- "/api/orders/*" --> ORD["Orders (1..N réplicas)<br/>ENABLED_MODULES=orders"]
    GW -- "/api/inventory/*" --> LB_INV["Load Balancer Inventory"]
    GW -- "/api/finance/*" --> LB_FIN["Load Balancer Finance"]

    ORD -- "HTTP RPC" --> LB_INV
    ORD -- "HTTP RPC" --> LB_FIN

    LB_INV --> INV1["Inventory #1"]
    LB_INV --> INV2["Inventory #2"]
    LB_INV --> INV3["Inventory #3"]

    LB_FIN --> FIN1["Finance #1"]
    LB_FIN --> FIN2["Finance #2"]

    INV1 & INV2 & INV3 --> DB_INV[(Banco Exclusivo<br/>Inventory)]
    FIN1 & FIN2 --> DB_FIN[(Banco Exclusivo<br/>Finance)]
    ORD --> DB_ORD[(Banco Exclusivo<br/>Orders)]
```

### Estágio 4 — Extração para Microsserviço Independente (Se e Quando Necessário)

Como cada módulo já possui:

- pasta isolada (`src/modules/<modulo>/`),
- contrato público explícito (`public/contract.ts`),
- banco de dados próprio,
- rotas REST e RPC próprias,

mover um módulo para um repositório separado no futuro é uma operação mecânica de cópia, sem refatoração de banco de dados nem desacoplamento doloroso!

---

## 2. Variáveis de Ambiente de Topologia

| Variável                | Exemplo                                           | Função                                                                 |
| :---------------------- | :------------------------------------------------ | :--------------------------------------------------------------------- |
| `ENABLED_MODULES`       | `all`, `gateway`, `inventory`, `inventory,orders` | Define quais módulos sobem neste processo                              |
| `PORT` / `HOST`         | `3001` / `0.0.0.0`                                | Porta e host do servidor HTTP                                          |
| `DATA_DIR`              | `./data` ou `:memory:`                            | Diretório dos bancos isolados `<modulo>.db`                            |
| `INSTANCE_ID`           | `inventory-replica-2`                             | Identificador da réplica (retornado em `x-instance-id` e `/health`)    |
| `INVENTORY_SERVICE_URL` | `http://inventory:3001`                           | Endpoint remoto do domínio `inventory`                                 |
| `FINANCE_SERVICE_URL`   | `http://finance:3002`                             | Endpoint remoto do domínio `finance`                                   |
| `ORDERS_SERVICE_URL`    | `http://orders:3003`                              | Endpoint remoto do domínio `orders`                                    |
| `EVENT_PEER_URLS`       | `http://orders:3003`                              | Peers remotos que receberão eventos de domínio via `/_internal/events` |

---

## 3. Evolução de Infraestrutura em Produção

Este repositório usa `node:sqlite` (WAL) e HTTP direto para manter **zero dependências externas** e rodar instantaneamente em qualquer máquina. Em um ambiente produtivo de larga escala, apenas a camada `infrastructure/` e `platform/` evoluem — sem tocar em `domain/` ou `application/`:

1. **Banco de Dados**: trocar `Sqlite*Repository` por PostgreSQL (1 schema ou instância dedicada por módulo: `inventory_db`, `finance_db`, `orders_db`), permitindo múltiplas réplicas stateless com pool de conexões e réplicas de leitura.
2. **EventBus**: trocar o push HTTP de `HybridEventBus` por um broker persistente (Kafka, RabbitMQ, NATS ou SQS/SNS) combinado com o padrão **Transactional Outbox**.
3. **Service Discovery / Gateway**: usar Kubernetes Services + Envoy/NGINX/Kong à frente de cada Deployment por domínio.
