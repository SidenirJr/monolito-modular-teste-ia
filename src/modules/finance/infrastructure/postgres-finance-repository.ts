import type { ModuleDatabase } from '../../../platform/database.ts';
import type { FinanceRepository } from '../application/repository.ts';
import { Account } from '../domain/account.ts';
import type { LedgerEntryDto, PaymentDto } from '../public/contract.ts';

interface AccountRow {
  account_id: string;
  customer_id: string;
  holder_name: string;
  balance_cents: string | number;
  credit_limit_cents: string | number;
  created_at: string;
  updated_at: string;
}

interface PaymentRow {
  payment_id: string;
  order_id: string;
  customer_id: string;
  amount_cents: string | number;
  status: PaymentDto['status'];
  failure_reason: string | null;
  created_at: string;
}

interface LedgerRow {
  entry_id: string;
  account_id: string;
  customer_id: string;
  type: LedgerEntryDto['type'];
  amount_cents: string | number;
  balance_after_cents: string | number;
  reference_id: string | null;
  description: string;
  created_at: string;
}

export class PostgresFinanceRepository implements FinanceRepository {
  private readonly db: ModuleDatabase;

  constructor(db: ModuleDatabase) {
    this.db = db;
  }

  async migrate(): Promise<void> {
    // Evita DDL concorrente no primeiro boot das réplicas.
    await this.db.runInTransaction(async () => {
      await this.db.query("SELECT pg_advisory_xact_lock(hashtext('finance.migrate'), 0)");
      await this.db.exec(`
      CREATE TABLE IF NOT EXISTS finance_accounts (
        account_id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL UNIQUE,
        holder_name TEXT NOT NULL,
        balance_cents BIGINT NOT NULL,
        credit_limit_cents BIGINT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS finance_payments (
        payment_id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL UNIQUE,
        customer_id TEXT NOT NULL,
        amount_cents BIGINT NOT NULL,
        status TEXT NOT NULL,
        failure_reason TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS finance_ledger_entries (
        seq BIGSERIAL NOT NULL,
        entry_id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        customer_id TEXT NOT NULL,
        type TEXT NOT NULL,
        amount_cents BIGINT NOT NULL,
        balance_after_cents BIGINT NOT NULL,
        reference_id TEXT,
        description TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_finance_ledger_customer
        ON finance_ledger_entries (customer_id, created_at, seq);
    `);
    });
  }

  // FOR UPDATE não protege uma linha que ainda não existe.
  async lockCreation(resource: 'account' | 'payment', key: string): Promise<void> {
    await this.db.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
      resource,
      key,
    ]);
  }

  runInTransaction<T>(fn: () => Promise<T>): Promise<T> {
    return this.db.runInTransaction(fn);
  }

  async saveAccount(account: Account): Promise<void> {
    const props = account.toProps();
    await this.db.query(
      `
        INSERT INTO finance_accounts (
          account_id, customer_id, holder_name, balance_cents,
          credit_limit_cents, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT (account_id) DO UPDATE SET
          holder_name = EXCLUDED.holder_name,
          balance_cents = EXCLUDED.balance_cents,
          credit_limit_cents = EXCLUDED.credit_limit_cents,
          updated_at = EXCLUDED.updated_at
      `,
      [
        props.accountId,
        props.customerId,
        props.holderName,
        props.balanceCents,
        props.creditLimitCents,
        props.createdAt,
        props.updatedAt,
      ],
    );
  }

  async findAccountByCustomerId(customerId: string): Promise<Account | null> {
    const lockClause = this.db.isInTransaction() ? ' FOR UPDATE' : '';
    const result = await this.db.query<AccountRow>(
      `SELECT * FROM finance_accounts WHERE customer_id = $1${lockClause}`,
      [customerId],
    );
    const row = result.rows[0];
    return row ? mapAccountRow(row) : null;
  }

  async listAccounts(): Promise<Account[]> {
    const result = await this.db.query<AccountRow>(
      'SELECT * FROM finance_accounts ORDER BY customer_id ASC',
    );
    return result.rows.map(mapAccountRow);
  }

  async savePayment(payment: PaymentDto): Promise<void> {
    await this.db.query(
      `
        INSERT INTO finance_payments (
          payment_id, order_id, customer_id, amount_cents, status, failure_reason, created_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
      `,
      [
        payment.paymentId,
        payment.orderId,
        payment.customerId,
        payment.amountCents,
        payment.status,
        payment.failureReason,
        payment.createdAt,
      ],
    );
  }

  async findPaymentById(paymentId: string): Promise<PaymentDto | null> {
    const lockClause = this.db.isInTransaction() ? ' FOR UPDATE' : '';
    const result = await this.db.query<PaymentRow>(
      `SELECT * FROM finance_payments WHERE payment_id = $1${lockClause}`,
      [paymentId],
    );
    const row = result.rows[0];
    return row ? mapPaymentRow(row) : null;
  }

  async findPaymentByOrderId(orderId: string): Promise<PaymentDto | null> {
    const result = await this.db.query<PaymentRow>(
      'SELECT * FROM finance_payments WHERE order_id = $1',
      [orderId],
    );
    const row = result.rows[0];
    return row ? mapPaymentRow(row) : null;
  }

  async updatePaymentStatus(paymentId: string, status: PaymentDto['status']): Promise<void> {
    await this.db.query('UPDATE finance_payments SET status = $1 WHERE payment_id = $2', [
      status,
      paymentId,
    ]);
  }

  async recordLedgerEntry(entry: LedgerEntryDto): Promise<void> {
    await this.db.query(
      `
        INSERT INTO finance_ledger_entries (
          entry_id, account_id, customer_id, type, amount_cents,
          balance_after_cents, reference_id, description, created_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      `,
      [
        entry.entryId,
        entry.accountId,
        entry.customerId,
        entry.type,
        entry.amountCents,
        entry.balanceAfterCents,
        entry.referenceId,
        entry.description,
        entry.createdAt,
      ],
    );
  }

  async listLedgerEntriesByCustomerId(customerId: string): Promise<LedgerEntryDto[]> {
    const result = await this.db.query<LedgerRow>(
      'SELECT * FROM finance_ledger_entries WHERE customer_id = $1 ORDER BY seq ASC',
      [customerId],
    );

    return result.rows.map((row) => ({
      entryId: row.entry_id,
      accountId: row.account_id,
      customerId: row.customer_id,
      type: row.type,
      amountCents: Number(row.amount_cents),
      balanceAfterCents: Number(row.balance_after_cents),
      referenceId: row.reference_id,
      description: row.description,
      createdAt: row.created_at,
    }));
  }

  async countAccounts(): Promise<number> {
    const result = await this.db.query<{ total: string }>(
      'SELECT COUNT(*) AS total FROM finance_accounts',
    );
    return Number(result.rows[0]?.total ?? 0);
  }
}

function mapAccountRow(row: AccountRow): Account {
  return new Account({
    accountId: row.account_id,
    customerId: row.customer_id,
    holderName: row.holder_name,
    balanceCents: Number(row.balance_cents),
    creditLimitCents: Number(row.credit_limit_cents),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function mapPaymentRow(row: PaymentRow): PaymentDto {
  return {
    paymentId: row.payment_id,
    orderId: row.order_id,
    customerId: row.customer_id,
    amountCents: Number(row.amount_cents),
    status: row.status,
    failureReason: row.failure_reason,
    createdAt: row.created_at,
  };
}
