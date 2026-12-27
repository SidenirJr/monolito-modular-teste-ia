import { invokeRemoteModuleRpc } from '../../../platform/transport/rpc-client.ts';
import type { ExecutionContext } from '../../../shared/types.ts';
import type {
  AccountDto,
  ChargeOrderInput,
  CreateAccountInput,
  DepositInput,
  FinanceContract,
  LedgerEntryDto,
  PaymentDto,
} from './contract.ts';

/**
 * Adaptador HTTP RPC para o módulo Finance.
 * Injetado automaticamente pelo Composition Root quando o módulo `finance`
 * está rodando em um processo/container separado para escalabilidade independente.
 */
export class HttpFinanceClient implements FinanceContract {
  private readonly baseUrl: string;

  private readonly invoke: typeof invokeRemoteModuleRpc;

  constructor(baseUrl: string, invoke = invokeRemoteModuleRpc) {
    this.invoke = invoke;
    this.baseUrl = baseUrl;
  }

  createAccount(input: CreateAccountInput, ctx: ExecutionContext): Promise<AccountDto> {
    return this.invoke<AccountDto>({
      targetModule: 'finance',
      baseUrl: this.baseUrl,
      operation: 'create-account',
      payload: input,
      correlationId: ctx.correlationId,
    });
  }

  getAccountByCustomer(customerId: string, ctx: ExecutionContext): Promise<AccountDto | null> {
    return this.invoke<AccountDto | null>({
      targetModule: 'finance',
      baseUrl: this.baseUrl,
      operation: 'get-account-by-customer',
      payload: { customerId },
      correlationId: ctx.correlationId,
    });
  }

  listAccounts(ctx: ExecutionContext): Promise<ReadonlyArray<AccountDto>> {
    return this.invoke<ReadonlyArray<AccountDto>>({
      targetModule: 'finance',
      baseUrl: this.baseUrl,
      operation: 'list-accounts',
      payload: {},
      correlationId: ctx.correlationId,
    });
  }

  deposit(input: DepositInput, ctx: ExecutionContext): Promise<AccountDto> {
    return this.invoke<AccountDto>({
      targetModule: 'finance',
      baseUrl: this.baseUrl,
      operation: 'deposit',
      payload: input,
      correlationId: ctx.correlationId,
    });
  }

  chargeOrder(input: ChargeOrderInput, ctx: ExecutionContext): Promise<PaymentDto> {
    return this.invoke<PaymentDto>({
      targetModule: 'finance',
      baseUrl: this.baseUrl,
      operation: 'charge-order',
      payload: input,
      correlationId: ctx.correlationId,
    });
  }

  refundPayment(paymentId: string, reason: string, ctx: ExecutionContext): Promise<PaymentDto> {
    return this.invoke<PaymentDto>({
      targetModule: 'finance',
      baseUrl: this.baseUrl,
      operation: 'refund-payment',
      payload: { paymentId, reason },
      correlationId: ctx.correlationId,
    });
  }

  listLedgerEntries(
    customerId: string,
    ctx: ExecutionContext,
  ): Promise<ReadonlyArray<LedgerEntryDto>> {
    return this.invoke<ReadonlyArray<LedgerEntryDto>>({
      targetModule: 'finance',
      baseUrl: this.baseUrl,
      operation: 'list-ledger-entries',
      payload: { customerId },
      correlationId: ctx.correlationId,
    });
  }
}
