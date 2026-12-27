# MODULE.md — Módulo `finance` (Domínio Financeiro)

> **Contexto local para Agentes de IA e Desenvolvedores.**
> Se sua tarefa é exclusivamente sobre Financeiro, você não precisa ler o código interno de `inventory` ou `orders`.

## 1. Responsabilidade (Bounded Context)

Gerenciar contas financeiras de clientes, depósitos, limites de crédito, autorização/cobrança de pagamentos, estornos e livro-razão (ledger) auditável.

## 2. Propriedade de Dados

- **Banco exclusivo**: PostgreSQL `finance_db` (`FINANCE_DATABASE_URL`, criado em `index.ts`).
- **Tabelas**:
  - `finance_accounts` (`account_id`, `customer_id` UNIQUE, `holder_name`, `balance_cents`, `credit_limit_cents`)
  - `finance_payments` (`payment_id`, `order_id` UNIQUE para idempotência, `status`: `APPROVED` | `DECLINED` | `REFUNDED`)
  - `finance_ledger_entries` (histórico imutável de `CREDIT`, `DEBIT`, `REFUND` com `balance_after_cents`)

## 3. Dependências Permitidas

- `src/shared/*`
- `src/platform/*`
- **Nenhuma** dependência de `inventory` ou `orders`.

## 4. Contrato Público (`public/contract.ts`)

Interface `FinanceContract`:

- `createAccount`, `getAccountByCustomer`, `listAccounts`, `deposit`
- `chargeOrder` _(idempotente por `orderId`; retorna `APPROVED` ou `DECLINED` sem lançar erro técnico em recusa comercial)_
- `refundPayment` _(idempotente se já `REFUNDED`)_
- `listLedgerEntries`

## 5. Eventos Publicados

- `finance.account_credited`
- `finance.payment_approved`
- `finance.payment_declined`
- `finance.payment_refunded`

## 6. Rotas HTTP

- **Públicas**:
  - `GET /api/finance/accounts`
  - `POST /api/finance/accounts`
  - `GET /api/finance/accounts/:customerId`
  - `POST /api/finance/accounts/:customerId/deposit`
  - `GET /api/finance/accounts/:customerId/ledger`
  - `POST /api/finance/payments/:paymentId/refund`
- **Internas (RPC para modo escalado)**:
  - `POST /_internal/finance/*` (espelha 1:1 `public/http-client.ts`)

## 7. Invariantes de Domínio (`domain/account.ts`)

- Todos os valores monetários são **inteiros em centavos** (`*Cents`).
- Poder de compra disponível: `balanceCents + creditLimitCents`.
- Débito só é permitido se `availableFundsCents >= amountCents`.
- Apenas pagamentos `APPROVED` podem sofrer estorno (`REFUNDED`).

## 8. Concorrência entre réplicas

- Cada alteração de saldo lê a conta com `FOR UPDATE` dentro da transação que persiste o saldo e o lançamento. O estorno bloqueia primeiro o pagamento e verifica o status antes de creditar a conta.
- Para criar uma conta ou cobrar um pedido, `lockCreation` serializa a consulta e a criação por cliente ou pedido. O bloqueio transacional protege também chaves ainda ausentes. A restrição de unicidade permanece no banco.
- O extrato segue a sequência de gravação (`seq`). Relógios de containers diferentes podem divergir.
- Execute `npm run load:finance` para verificar depósitos concorrentes e `npm run load:stress` para leituras em rampa. Veja o [guia do k6](../../../tests/load/README.md).
