# MODULE.md — Módulo `orders` (Domínio de Pedidos / Orquestrador)

> **Contexto local para Agentes de IA e Desenvolvedores.**
> `orders` consome `inventory` e `finance` **exclusivamente** via contratos públicos (`public/contract.ts`).

## 1. Responsabilidade (Bounded Context)

Orquestrar o ciclo de vida de pedidos comerciais usando o padrão **Saga com Compensação**:

1. Cria pedido `PENDING` em `orders_db`.
2. Reserva estoque via `InventoryContract.reserveStock`.
3. Cobra pagamento via `FinanceContract.chargeOrder`.
4. Se aprovado → confirma baixa no estoque (`confirmReservation`), marca pedido `CONFIRMED`.
5. Se recusado ou falhar → executa compensação liberando reserva (`releaseReservation`), marca pedido `CANCELLED`.

## 2. Propriedade de Dados

- **Banco exclusivo**: PostgreSQL `orders_db` (`ORDERS_DATABASE_URL`, criado em `index.ts`).
- **Tabela**:
  - `orders_records` (`order_id`, `customer_id`, `status`, `items_json`, `total_amount_cents`, `reservation_id`, `payment_id`, `failure_reason`)

## 3. Dependências Permitidas

- `src/shared/*`
- `src/platform/*`
- `src/modules/inventory/public/contract.ts` _(SOMENTE `public/`!)_
- `src/modules/finance/public/contract.ts` _(SOMENTE `public/`!)_

## 4. Contrato Público (`public/contract.ts`)

Interface `OrdersContract`:

- `placeOrder`
- `getOrder`
- `listOrders`
- `cancelOrder` _(estorna pagamento no financeiro e devolve itens ao estoque)_

## 5. Eventos Publicados e Assinados

- **Publica**: `orders.order_confirmed`, `orders.order_cancelled`, `orders.order_refunded`
- **Assina**: `inventory.low_stock_alert` _(armazenado para consulta em `GET /api/orders/alerts/low-stock`)_

## 6. Rotas HTTP

- **Públicas**:
  - `GET /api/orders`
  - `POST /api/orders`
  - `GET /api/orders/:orderId`
  - `POST /api/orders/:orderId/cancel`
  - `GET /api/orders/alerts/low-stock`
- **Internas (RPC para modo escalado)**:
  - `POST /_internal/orders/*`

## 7. Invariantes de Domínio (`domain/order.ts`)

- Máquina de estados:
  - `PENDING` → `CONFIRMED` | `CANCELLED`
  - `CONFIRMED` → `REFUNDED`
  - `CANCELLED` e `REFUNDED` são estados terminais.
- O preço unitário oficial é sempre obtido da reserva retornada pelo módulo `inventory`.
