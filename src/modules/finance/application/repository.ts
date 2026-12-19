import type { Account } from '../domain/account.ts';
import type { LedgerEntryDto, PaymentDto } from '../public/contract.ts';

export interface FinanceRepository {
  runInTransaction<T>(fn: () => T): T;
  saveAccount(account: Account): void;
  findAccountByCustomerId(customerId: string): Account | null;
  listAccounts(): Account[];
  savePayment(payment: PaymentDto): void;
  findPaymentById(paymentId: string): PaymentDto | null;
  findPaymentByOrderId(orderId: string): PaymentDto | null;
  updatePaymentStatus(paymentId: string, status: PaymentDto['status']): void;
  recordLedgerEntry(entry: LedgerEntryDto): void;
  listLedgerEntriesByCustomerId(customerId: string): LedgerEntryDto[];
  countAccounts(): number;
}
