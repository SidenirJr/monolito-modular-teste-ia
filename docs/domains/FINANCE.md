# Especificação de Domínio — Finance (Financeiro)

## Linguagem Ubíqua

- **Account (Conta Financeira)**: Conta vinculada a um `customerId`, composta por saldo (`balanceCents`) e limite de crédito (`creditLimitCents`).
- **Available Funds (Poder de Compra)**: `balanceCents + creditLimitCents`.
- **Payment (Pagamento)**: Registro de tentativa de cobrança vinculado a um `orderId`, nos estados `APPROVED`, `DECLINED` ou `REFUNDED`.
- **Ledger Entry (Lançamento no Livro-Razão)**: Registro contábil imutável (`CREDIT`, `DEBIT`, `REFUND`) contendo o saldo resultante (`balanceAfterCents`).

## Regras de Negócio e Invariantes

1. Todos os valores monetários são manipulados exclusivamente em **centavos inteiros** (`*Cents`).
2. `chargeOrder(orderId, customerId, amountCents)` é **idempotente por `orderId`**.
3. Saldo insuficiente **não** gera erro HTTP 500; gera um pagamento persistido com status `DECLINED` e `failureReason`, permitindo que a Saga de `orders` compense o estoque de forma determinística.
4. Estorno (`refundPayment`) só é permitido para pagamentos `APPROVED`, e é idempotente caso já esteja `REFUNDED`.

## Ciclo de Vida de um Pagamento

```mermaid
stateDiagram-v2
    [*] --> APPROVED: chargeOrder() com saldo/limite suficiente
    [*] --> DECLINED: chargeOrder() sem saldo/limite
    APPROVED --> REFUNDED: refundPayment()
    DECLINED --> [*]
    REFUNDED --> [*]
```

## API REST Pública

| Método | Rota                                        | Descrição                               |
| :----- | :------------------------------------------ | :-------------------------------------- |
| `GET`  | `/api/finance/accounts`                     | Lista contas financeiras                |
| `POST` | `/api/finance/accounts`                     | Abre conta para um `customerId`         |
| `GET`  | `/api/finance/accounts/:customerId`         | Consulta saldo e limite da conta        |
| `POST` | `/api/finance/accounts/:customerId/deposit` | Credita valor na conta                  |
| `GET`  | `/api/finance/accounts/:customerId/ledger`  | Consulta extrato completo (livro-razão) |
| `POST` | `/api/finance/payments/:paymentId/refund`   | Estorna pagamento aprovado              |
