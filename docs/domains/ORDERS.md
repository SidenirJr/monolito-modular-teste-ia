# Especificação de Domínio — Orders (Pedidos / Orquestrador)

## Linguagem Ubíqua

- **Order (Pedido)**: Solicitação comercial de um `customerId` contendo uma lista de itens (`sku`, `quantity`).
- **Checkout Saga**: Coordenação sequencial entre `inventory` e `finance` para garantir consistência sem transações SQL distribuídas.
- **Compensação**: Ação reversa (estorno de reserva de estoque) disparada automaticamente quando o pagamento falha ou é recusado.

## Máquina de Estados do Pedido

```mermaid
stateDiagram-v2
    [*] --> PENDING: placeOrder() iniciado
    PENDING --> CONFIRMED: Estoque reservado + Pagamento aprovado + Baixa confirmada
    PENDING --> CANCELLED: Falha no estoque OU Pagamento recusado (com liberação de reserva)
    CONFIRMED --> REFUNDED: cancelOrder() (estorno financeiro + devolução ao estoque)
    CANCELLED --> [*]
    REFUNDED --> [*]
```

## Regras de Negócio e Invariantes

1. O preço unitário nunca é confiado ao payload do cliente; é sempre calculado pelo domínio `inventory` durante `reserveStock`.
2. Se `finance.chargeOrder` retornar `DECLINED` ou falhar tecnicamente, `orders` **obrigatoriamente** chama `inventory.releaseReservation` antes de concluir o cancelamento.
3. Cancelar um pedido já `CONFIRMED` executa estorno financeiro (`finance.refundPayment`) e reposição de estoque (`inventory.adjustStock`), transicionando o pedido para `REFUNDED`.
4. O módulo assina eventos `inventory.low_stock_alert` e os disponibiliza em `/api/orders/alerts/low-stock`.

## API REST Pública

| Método | Rota                           | Descrição                                           |
| :----- | :----------------------------- | :-------------------------------------------------- |
| `GET`  | `/api/orders`                  | Lista todos os pedidos                              |
| `POST` | `/api/orders`                  | Cria e processa pedido via Saga de Checkout         |
| `GET`  | `/api/orders/:orderId`         | Consulta detalhes e status de um pedido             |
| `POST` | `/api/orders/:orderId/cancel`  | Cancela pedido confirmado (estorno + reposição)     |
| `GET`  | `/api/orders/alerts/low-stock` | Lista alertas de estoque baixo recebidos via evento |
