import type { Account } from '../domain/account.ts';
import type { LedgerEntryDto, PaymentDto } from '../public/contract.ts';

export interface FinanceRepository {
  migrate(): Promise<void>;
  runInTransaction<T>(fn: () => Promise<T>): Promise<T>;
  lockCreation(resource: 'account' | 'payment', key: string): Promise<void>;
  saveAccount(account: Account): Promise<void>;
  findAccountByCustomerId(customerId: string): Promise<Account | null>;
  listAccounts(): Promise<Account[]>;
  savePayment(payment: PaymentDto): Promise<void>;
  findPaymentById(paymentId: string): Promise<PaymentDto | null>;
  findPaymentByOrderId(orderId: string): Promise<PaymentDto | null>;
  updatePaymentStatus(paymentId: string, status: PaymentDto['status']): Promise<void>;
  recordLedgerEntry(entry: LedgerEntryDto): Promise<void>;
  listLedgerEntriesByCustomerId(customerId: string): Promise<LedgerEntryDto[]>;
  countAccounts(): Promise<number>;
}
