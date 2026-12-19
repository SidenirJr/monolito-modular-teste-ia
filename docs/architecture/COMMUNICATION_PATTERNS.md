# Padrões de Comunicação entre Módulos

Este documento explica como os módulos se comunicam de forma síncrona (Contratos), assíncrona (Eventos de Domínio) e como a consistência distribuída é mantida sem transações 2PC usando o padrão **Saga com Compensação**.

---

## 1. Comunicação Síncrona (Command / Query via Public Contract)

Quando o módulo `orders` precisa reservar estoque ou cobrar um pagamento, ele invoca métodos das interfaces `InventoryContract` e `FinanceContract`.

- **No Modo Monólito**: a chamada vai direto para `InventoryService.reserveStock()` / `FinanceService.chargeOrder()` na mesma pilha de execução (sem serialização JSON, sem latência de rede).
- **No Modo Escalado**: o Composition Root injeta `HttpInventoryClient` / `HttpFinanceClient`, que chama `POST /_internal/<modulo>/<operacao>` propagando `x-correlation-id`.
- **Propagação Transparente de Erros**: `src/platform/transport/rpc-client.ts` reconstrói erros de domínio (`NotFoundError`, `DomainRuleError`, `ConflictError`, `ValidationError`) no processo chamador com o mesmo tipo e código de erro do modo _In-Process_.
- **Idempotência**: operações críticas (`reserveStock` e `chargeOrder`) são idempotentes por `orderId`, garantindo segurança contra _retries_ de rede.

---

## 2. Fluxo da Saga de Checkout (Sucesso e Compensação)

Como `orders.db`, `inventory.db` e `finance.db` são bancos isolados, **não existe transação SQL única** entre os três módulos. A consistência é garantida pela **Saga Orquestrada** em `OrdersService.placeOrder`:

```mermaid
sequenceDiagram
    autonumber
    actor Client as Cliente
    participant Orders as Módulo Orders
    participant Inv as Módulo Inventory
    participant Fin as Módulo Finance
    participant Bus as HybridEventBus

    Client->>Orders: POST /api/orders { customerId, items }
    Orders->>Orders: Salva Pedido (PENDING)
    Orders->>Inv: reserveStock(orderId, items)
    Inv->>Inv: available -= qty, reserved += qty
    Inv-->>Orders: StockReservation (reservationId, totalAmountCents)
    Inv-)Bus: publish(inventory.stock_reserved)

    Orders->>Fin: chargeOrder(orderId, customerId, totalAmountCents)

    alt Pagamento APPROVED
        Fin->>Fin: Debita conta + registra Ledger
        Fin-->>Orders: Payment (APPROVED)
        Fin-)Bus: publish(finance.payment_approved)
        Orders->>Inv: confirmReservation(reservationId)
        Inv->>Inv: reserved -= qty (baixa definitiva)
        Orders->>Orders: Atualiza Pedido (CONFIRMED)
        Orders-)Bus: publish(orders.order_confirmed)
        Orders-->>Client: 201 Created (CONFIRMED)
    else Pagamento DECLINED (Saldo/Limite Insuficiente)
        Fin-->>Orders: Payment (DECLINED)
        Fin-)Bus: publish(finance.payment_declined)
        Note over Orders,Inv: Transação Compensatória (Rollback de Negócio)
        Orders->>Inv: releaseReservation(reservationId)
        Inv->>Inv: reserved -= qty, available += qty
        Inv-)Bus: publish(inventory.stock_released)
        Orders->>Orders: Atualiza Pedido (CANCELLED)
        Orders-)Bus: publish(orders.order_cancelled)
        Orders-->>Client: 200 OK (CANCELLED + failureReason)
    end
```

---

## 3. Comunicação Assíncrona (Eventos de Domínio)

O `HybridEventBus` (`src/platform/events/event-bus.ts`) desacopla notificações que não fazem parte do caminho crítico síncrono:

- **Exemplo implementado**: quando o estoque de um produto atinge `availableQuantity <= lowStockThreshold`, `inventory` publica `inventory.low_stock_alert`.
- O módulo `orders` assina esse evento no seu `registerEventHandlers`.
- **No Modo Monólito**: o handler de `orders` é executado localmente em memória.
- **No Modo Escalado**: quando `EVENT_PEER_URLS` do nó `inventory` aponta para o nó `orders`, o `HybridEventBus` envia um `POST /_internal/events` com o envelope `DomainEvent` (incluindo `eventId` e `correlationId`), e o nó `orders` despacha o evento para seus handlers locais!

---

## 4. Observabilidade e Rastreabilidade (`x-correlation-id`)

Toda requisição HTTP recebe ou propaga o header `x-correlation-id`:

- É injetado no `ExecutionContext` passado a todos os contratos.
- É enviado em todas as chamadas HTTP RPC (`/_internal/*`), proxy do Gateway e eventos (`DomainEvent.correlationId`).
- Aparece em todos os logs JSON estruturados, permitindo rastrear uma única compra através de múltiplos processos/containers.
