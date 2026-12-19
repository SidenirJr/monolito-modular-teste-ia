# Especificação de Domínio — Inventory (Estoque)

## Linguagem Ubíqua

- **SKU**: Código único identificador de um produto no catálogo de estoque (normalizado em maiúsculas).
- **Available Quantity (Disponível)**: Quantidade livre para novas reservas ou ajustes.
- **Reserved Quantity (Reservado)**: Quantidade temporariamente bloqueada para pedidos em andamento (`PENDING`).
- **Stock Reservation (Reserva)**: Compromisso atômico vinculado a um `orderId`, que pode evoluir para `CONFIRMED` (baixa definitiva) ou `RELEASED` (estorno para disponível).
- **Low Stock Threshold**: Limite mínimo de estoque disponível que dispara o evento `inventory.low_stock_alert`.

## Regras de Negócio e Invariantes

1. Nunca pode haver estoque disponível ou reservado negativo.
2. Preço unitário (`unitPriceCents`) é sempre inteiro positivo em centavos.
3. `reserveStock(orderId, items)` é **atômico** (se qualquer SKU da lista não tiver saldo, nenhum item é reservado) e **idempotente por `orderId`**.
4. Toda alteração de saldo gera um registro imutável em `inventory_movements`.

## Ciclo de Vida de uma Reserva

```mermaid
stateDiagram-v2
    [*] --> RESERVED: reserveStock()
    RESERVED --> CONFIRMED: confirmReservation() [baixa definitiva]
    RESERVED --> RELEASED: releaseReservation() [compensação/estorno]
    CONFIRMED --> [*]
    RELEASED --> [*]
```

## API REST Pública

| Método | Rota                                     | Descrição                                     |
| :----- | :--------------------------------------- | :-------------------------------------------- |
| `GET`  | `/api/inventory/products`                | Lista todos os produtos                       |
| `POST` | `/api/inventory/products`                | Cadastra novo SKU                             |
| `GET`  | `/api/inventory/products/:sku`           | Consulta saldo e detalhes de um SKU           |
| `POST` | `/api/inventory/products/:sku/adjust`    | Aplica ajuste positivo/negativo de inventário |
| `GET`  | `/api/inventory/products/:sku/movements` | Consulta trilha de movimentações do SKU       |
