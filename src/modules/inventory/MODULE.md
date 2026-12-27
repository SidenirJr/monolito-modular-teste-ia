# MODULE.md — Módulo `inventory` (Domínio de Estoque)

> **Contexto local para Agentes de IA e Desenvolvedores.**
> Se sua tarefa é exclusivamente sobre Estoque, você não precisa ler o código interno de `finance` ou `orders`.

## 1. Responsabilidade (Bounded Context)

Gerenciar produtos (SKUs), preços unitários de referência, saldo disponível, saldo reservado, confirmação/estorno de reservas e histórico auditável de movimentações de estoque.

## 2. Propriedade de Dados

- **Banco exclusivo**: PostgreSQL `inventory_db` (`INVENTORY_DATABASE_URL`, criado em `index.ts`).
- **Tabelas**:
  - `inventory_products` (`sku`, `name`, `unit_price_cents`, `available_quantity`, `reserved_quantity`, `low_stock_threshold`)
  - `inventory_reservations` (`reservation_id`, `order_id` UNIQUE para idempotência, `status`, `items_json`, `total_amount_cents`)
  - `inventory_movements` (trilha imutável de auditoria: `INITIAL`, `ADJUSTMENT`, `RESERVE`, `RELEASE`, `DEDUCT`)

## 3. Dependências Permitidas

- `src/shared/*`
- `src/platform/*`
- **Nenhuma** dependência de `finance` ou `orders`.

## 4. Contrato Público (`public/contract.ts`)

Interface `InventoryContract`:

- `createProduct`, `getProduct`, `listProducts`, `adjustStock`
- `reserveStock` _(idempotente por `orderId`)_
- `confirmReservation` _(idempotente se já `CONFIRMED`)_
- `releaseReservation` _(idempotente se já `RELEASED`)_
- `listMovements`

## 5. Eventos Publicados

- `inventory.stock_reserved`
- `inventory.stock_deducted`
- `inventory.stock_released`
- `inventory.low_stock_alert` _(disparado quando `availableQuantity <= lowStockThreshold`)_

## 6. Rotas HTTP

- **Públicas**:
  - `GET /api/inventory/products`
  - `POST /api/inventory/products`
  - `GET /api/inventory/products/:sku`
  - `POST /api/inventory/products/:sku/adjust`
  - `GET /api/inventory/products/:sku/movements`
- **Internas (RPC para modo escalado)**:
  - `POST /_internal/inventory/*` (espelha 1:1 `public/http-client.ts`)

## 7. Invariantes de Domínio (`domain/product.ts`)

- `availableQuantity >= 0` e `reservedQuantity >= 0` sempre.
- `unitPriceCents` deve ser inteiro positivo (em centavos).
- Reservar move unidades de `availableQuantity` → `reservedQuantity`.
- Confirmar deduz de `reservedQuantity`.
- Estornar devolve de `reservedQuantity` → `availableQuantity`.
