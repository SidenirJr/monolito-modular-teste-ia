import type { ExecutionContext } from '../../../shared/types.ts';

export const FINANCE_EVENTS = {
  ACCOUNT_CREDITED: 'finance.account_credited',
  PAYMENT_APPROVED: 'finance.payment_approved',
  PAYMENT_DECLINED: 'finance.payment_declined',
  PAYMENT_REFUNDED: 'finance.payment_refunded',
} as const;

export interface AccountDto {
  readonly accountId: string;
  readonly customerId: string;
  readonly holderName: string;
  readonly balanceCents: number;
  readonly creditLimitCents: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateAccountInput {
  readonly customerId: string;
  readonly holderName: string;
  readonly initialBalanceCents?: number;
  readonly creditLimitCents?: number;
}

export interface DepositInput {
  readonly customerId: string;
  readonly amountCents: number;
  readonly description?: string;
}

export interface ChargeOrderInput {
  readonly orderId: string;
  readonly customerId: string;
  readonly amountCents: number;
  readonly description?: string;
}

export interface PaymentDto {
  readonly paymentId: string;
  readonly orderId: string;
  readonly customerId: string;
  readonly amountCents: number;
  readonly status: 'APPROVED' | 'DECLINED' | 'REFUNDED';
  readonly failureReason: string | null;
  readonly createdAt: string;
}

export interface LedgerEntryDto {
  readonly entryId: string;
  readonly accountId: string;
  readonly customerId: string;
  readonly type: 'CREDIT' | 'DEBIT' | 'REFUND';
  readonly amountCents: number;
  readonly balanceAfterCents: number;
  readonly referenceId: string | null;
  readonly description: string;
  readonly createdAt: string;
}

/**
 * Contrato Público do módulo Finance (Financeiro).
 *
 * Outros módulos SÓ podem interagir com o financeiro através desta interface.
 */
export interface FinanceContract {
  createAccount(input: CreateAccountInput, ctx: ExecutionContext): Promise<AccountDto>;
  getAccountByCustomer(customerId: string, ctx: ExecutionContext): Promise<AccountDto | null>;
  listAccounts(ctx: ExecutionContext): Promise<ReadonlyArray<AccountDto>>;
  deposit(input: DepositInput, ctx: ExecutionContext): Promise<AccountDto>;
  chargeOrder(input: ChargeOrderInput, ctx: ExecutionContext): Promise<PaymentDto>;
  refundPayment(paymentId: string, reason: string, ctx: ExecutionContext): Promise<PaymentDto>;
  listLedgerEntries(
    customerId: string,
    ctx: ExecutionContext,
  ): Promise<ReadonlyArray<LedgerEntryDto>>;
}
