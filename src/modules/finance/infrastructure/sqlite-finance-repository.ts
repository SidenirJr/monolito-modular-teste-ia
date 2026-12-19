import type { DatabaseSync } from 'node:sqlite';
import type { FinanceRepository } from '../application/repository.ts';
import { Account } from '../domain/account.ts';
import type { LedgerEntryDto, PaymentDto } from '../public/contract.ts';

interface AccountRow {
  account_id: string;
  customer_id: string;
  holder_name: string;
  balance_cents: number;
  credit_limit_cents: number;
  created_at: string;
  updated_at: string;
}

interface PaymentRow {
  payment_id: string;
  order_id: string;
  customer_id: string;
  amount_cents: number;
  status: PaymentDto['status'];
  failure_reason: string | null;
  created_at: string;
}

interface LedgerRow {
  entry_id: string;
  account_id: string;
  customer_id: string;
  type: LedgerEntryDto['type'];
  amount_cents: number;
  balance_after_cents: number;
  reference_id: string | null;
  description: string;
  created_at: string;
}

export class SqliteFinanceRepository implements FinanceRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS finance_accounts (
        account_id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL UNIQUE,
        holder_name TEXT NOT NULL,
        balance_cents INTEGER NOT NULL,
        credit_limit_cents INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS finance_payments (
        payment_id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL UNIQUE,
        customer_id TEXT NOT NULL,
        amount_cents INTEGER NOT NULL,
        status TEXT NOT NULL,
        failure_reason TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS finance_ledger_entries (
        entry_id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        customer_id TEXT NOT NULL,
        type TEXT NOT NULL,
        amount_cents INTEGER NOT NULL,
        balance_after_cents INTEGER NOT NULL,
        reference_id TEXT,
        description TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_finance_ledger_customer
        ON finance_ledger_entries (customer_id, created_at);
    `);
  }

  runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  saveAccount(account: Account): void {
    const props = account.toProps();
    this.db
      .prepare(`
        INSERT INTO finance_accounts (
          account_id, customer_id, holder_name, balance_cents,
          credit_limit_cents, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(account_id) DO UPDATE SET
          holder_name = excluded.holder_name,
          balance_cents = excluded.balance_cents,
          credit_limit_cents = excluded.credit_limit_cents,
          updated_at = excluded.updated_at
      `)
      .run(
        props.accountId,
        props.customerId,
        props.holderName,
        props.balanceCents,
        props.creditLimitCents,
        props.createdAt,
        props.updatedAt,
      );
  }

  findAccountByCustomerId(customerId: string): Account | null {
    const row = this.db
      .prepare('SELECT * FROM finance_accounts WHERE customer_id = ?')
      .get(customerId) as AccountRow | undefined;

    return row ? mapAccountRow(row) : null;
  }

  listAccounts(): Account[] {
    const rows = this.db
      .prepare('SELECT * FROM finance_accounts ORDER BY customer_id ASC')
      .all() as unknown as AccountRow[];

    return rows.map(mapAccountRow);
  }

  savePayment(payment: PaymentDto): void {
    this.db
      .prepare(`
        INSERT INTO finance_payments (
          payment_id, order_id, customer_id, amount_cents, status, failure_reason, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        payment.paymentId,
        payment.orderId,
        payment.customerId,
        payment.amountCents,
        payment.status,
        payment.failureReason,
        payment.createdAt,
      );
  }

  findPaymentById(paymentId: string): PaymentDto | null {
    const row = this.db
      .prepare('SELECT * FROM finance_payments WHERE payment_id = ?')
      .get(paymentId) as PaymentRow | undefined;

    return row ? mapPaymentRow(row) : null;
  }

  findPaymentByOrderId(orderId: string): PaymentDto | null {
    const row = this.db.prepare('SELECT * FROM finance_payments WHERE order_id = ?').get(orderId) as
      | PaymentRow
      | undefined;

    return row ? mapPaymentRow(row) : null;
  }

  updatePaymentStatus(paymentId: string, status: PaymentDto['status']): void {
    this.db
      .prepare('UPDATE finance_payments SET status = ? WHERE payment_id = ?')
      .run(status, paymentId);
  }

  recordLedgerEntry(entry: LedgerEntryDto): void {
    this.db
      .prepare(`
        INSERT INTO finance_ledger_entries (
          entry_id, account_id, customer_id, type, amount_cents,
          balance_after_cents, reference_id, description, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        entry.entryId,
        entry.accountId,
        entry.customerId,
        entry.type,
        entry.amountCents,
        entry.balanceAfterCents,
        entry.referenceId,
        entry.description,
        entry.createdAt,
      );
  }

  listLedgerEntriesByCustomerId(customerId: string): LedgerEntryDto[] {
    const rows = this.db
      .prepare('SELECT * FROM finance_ledger_entries WHERE customer_id = ? ORDER BY created_at ASC')
      .all(customerId) as unknown as LedgerRow[];

    return rows.map((row) => ({
      entryId: row.entry_id,
      accountId: row.account_id,
      customerId: row.customer_id,
      type: row.type,
      amountCents: row.amount_cents,
      balanceAfterCents: row.balance_after_cents,
      referenceId: row.reference_id,
      description: row.description,
      createdAt: row.created_at,
    }));
  }

  countAccounts(): number {
    const row = this.db.prepare('SELECT COUNT(*) as total FROM finance_accounts').get() as {
      total: number;
    };
    return row.total;
  }
}

function mapAccountRow(row: AccountRow): Account {
  return new Account({
    accountId: row.account_id,
    customerId: row.customer_id,
    holderName: row.holder_name,
    balanceCents: row.balance_cents,
    creditLimitCents: row.credit_limit_cents,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function mapPaymentRow(row: PaymentRow): PaymentDto {
  return {
    paymentId: row.payment_id,
    orderId: row.order_id,
    customerId: row.customer_id,
    amountCents: row.amount_cents,
    status: row.status,
    failureReason: row.failure_reason,
    createdAt: row.created_at,
  };
}
