import type { EventBus } from '../../../platform/events/event-bus.ts';
import {
  ConflictError,
  DomainRuleError,
  NotFoundError,
  ValidationError,
} from '../../../shared/errors.ts';
import { generateId } from '../../../shared/id.ts';
import { assertPositiveCents } from '../../../shared/money.ts';
import type { ExecutionContext } from '../../../shared/types.ts';
import { Account } from '../domain/account.ts';
import {
  type AccountDto,
  type ChargeOrderInput,
  type CreateAccountInput,
  type DepositInput,
  FINANCE_EVENTS,
  type FinanceContract,
  type LedgerEntryDto,
  type PaymentDto,
} from '../public/contract.ts';
import type { FinanceRepository } from './repository.ts';

export class FinanceService implements FinanceContract {
  private readonly repository: FinanceRepository;
  private readonly eventBus: EventBus;

  constructor(repository: FinanceRepository, eventBus: EventBus) {
    this.repository = repository;
    this.eventBus = eventBus;
  }

  async createAccount(input: CreateAccountInput, ctx: ExecutionContext): Promise<AccountDto> {
    const account = Account.create(input);
    const existing = this.repository.findAccountByCustomerId(account.customerId);
    if (existing) {
      throw new ConflictError(`Conta já existe para o cliente '${account.customerId}'.`);
    }

    const props = account.toProps();
    this.repository.runInTransaction(() => {
      this.repository.saveAccount(account);
      if (props.balanceCents > 0) {
        this.repository.recordLedgerEntry({
          entryId: generateId('ldg'),
          accountId: props.accountId,
          customerId: props.customerId,
          type: 'CREDIT',
          amountCents: props.balanceCents,
          balanceAfterCents: props.balanceCents,
          referenceId: null,
          description: 'Depósito inicial na abertura de conta',
          createdAt: props.createdAt,
        });
      }
    });

    if (props.balanceCents > 0) {
      await this.eventBus.publish({
        eventId: generateId('evt'),
        eventType: FINANCE_EVENTS.ACCOUNT_CREDITED,
        sourceModule: 'finance',
        occurredAt: props.createdAt,
        correlationId: ctx.correlationId,
        payload: {
          accountId: props.accountId,
          customerId: props.customerId,
          amountCents: props.balanceCents,
          balanceAfterCents: props.balanceCents,
        },
      });
    }

    return props;
  }

  async getAccountByCustomer(
    customerId: string,
    _ctx: ExecutionContext,
  ): Promise<AccountDto | null> {
    const account = this.repository.findAccountByCustomerId(customerId.trim());
    return account ? account.toProps() : null;
  }

  async listAccounts(_ctx: ExecutionContext): Promise<ReadonlyArray<AccountDto>> {
    return this.repository.listAccounts().map((account) => account.toProps());
  }

  async deposit(input: DepositInput, ctx: ExecutionContext): Promise<AccountDto> {
    const customerId = input.customerId.trim();
    const account = this.repository.findAccountByCustomerId(customerId);
    if (!account) {
      throw new NotFoundError(`Conta não encontrada para o cliente '${customerId}'.`);
    }

    const now = new Date().toISOString();
    account.deposit(input.amountCents, now);
    const props = account.toProps();

    this.repository.runInTransaction(() => {
      this.repository.saveAccount(account);
      this.repository.recordLedgerEntry({
        entryId: generateId('ldg'),
        accountId: props.accountId,
        customerId: props.customerId,
        type: 'CREDIT',
        amountCents: input.amountCents,
        balanceAfterCents: props.balanceCents,
        referenceId: null,
        description: input.description ?? 'Depósito em conta',
        createdAt: now,
      });
    });

    await this.eventBus.publish({
      eventId: generateId('evt'),
      eventType: FINANCE_EVENTS.ACCOUNT_CREDITED,
      sourceModule: 'finance',
      occurredAt: now,
      correlationId: ctx.correlationId,
      payload: {
        accountId: props.accountId,
        customerId: props.customerId,
        amountCents: input.amountCents,
        balanceAfterCents: props.balanceCents,
      },
    });

    return props;
  }

  async chargeOrder(input: ChargeOrderInput, ctx: ExecutionContext): Promise<PaymentDto> {
    if (!input.orderId || input.orderId.trim().length === 0) {
      throw new ValidationError('orderId é obrigatório para cobrança.');
    }
    assertPositiveCents(input.amountCents, 'amountCents');

    // Idempotência por orderId
    const existing = this.repository.findPaymentByOrderId(input.orderId);
    if (existing) {
      return existing;
    }

    const customerId = input.customerId.trim();
    const account = this.repository.findAccountByCustomerId(customerId);
    if (!account) {
      throw new NotFoundError(`Conta financeira não encontrada para cliente '${customerId}'.`);
    }

    const now = new Date().toISOString();

    if (!account.canAfford(input.amountCents)) {
      const declined: PaymentDto = {
        paymentId: generateId('pay'),
        orderId: input.orderId,
        customerId,
        amountCents: input.amountCents,
        status: 'DECLINED',
        failureReason: `Saldo e limite insuficientes (disponível: ${account.availableFundsCents}, solicitado: ${input.amountCents})`,
        createdAt: now,
      };
      this.repository.savePayment(declined);

      await this.eventBus.publish({
        eventId: generateId('evt'),
        eventType: FINANCE_EVENTS.PAYMENT_DECLINED,
        sourceModule: 'finance',
        occurredAt: now,
        correlationId: ctx.correlationId,
        payload: {
          paymentId: declined.paymentId,
          orderId: declined.orderId,
          customerId: declined.customerId,
          amountCents: declined.amountCents,
          reason: declined.failureReason,
        },
      });

      return declined;
    }

    const approved = this.repository.runInTransaction(() => {
      account.debit(input.amountCents, now);
      this.repository.saveAccount(account);

      const payment: PaymentDto = {
        paymentId: generateId('pay'),
        orderId: input.orderId,
        customerId,
        amountCents: input.amountCents,
        status: 'APPROVED',
        failureReason: null,
        createdAt: now,
      };
      this.repository.savePayment(payment);

      this.repository.recordLedgerEntry({
        entryId: generateId('ldg'),
        accountId: account.accountId,
        customerId,
        type: 'DEBIT',
        amountCents: input.amountCents,
        balanceAfterCents: account.balanceCents,
        referenceId: payment.paymentId,
        description: input.description ?? `Cobrança do pedido ${input.orderId}`,
        createdAt: now,
      });

      return payment;
    });

    await this.eventBus.publish({
      eventId: generateId('evt'),
      eventType: FINANCE_EVENTS.PAYMENT_APPROVED,
      sourceModule: 'finance',
      occurredAt: now,
      correlationId: ctx.correlationId,
      payload: {
        paymentId: approved.paymentId,
        orderId: approved.orderId,
        customerId: approved.customerId,
        amountCents: approved.amountCents,
      },
    });

    return approved;
  }

  async refundPayment(
    paymentId: string,
    reason: string,
    ctx: ExecutionContext,
  ): Promise<PaymentDto> {
    const payment = this.repository.findPaymentById(paymentId);
    if (!payment) {
      throw new NotFoundError(`Pagamento '${paymentId}' não encontrado.`);
    }
    if (payment.status === 'REFUNDED') {
      return payment;
    }
    if (payment.status !== 'APPROVED') {
      throw new DomainRuleError(
        'INVALID_REFUND_STATE',
        `Apenas pagamentos APPROVED podem ser estornados (status atual: ${payment.status}).`,
      );
    }

    const account = this.repository.findAccountByCustomerId(payment.customerId);
    if (!account) {
      throw new NotFoundError(
        `Conta financeira do cliente '${payment.customerId}' não encontrada.`,
      );
    }

    const now = new Date().toISOString();
    this.repository.runInTransaction(() => {
      account.refund(payment.amountCents, now);
      this.repository.saveAccount(account);
      this.repository.updatePaymentStatus(payment.paymentId, 'REFUNDED');
      this.repository.recordLedgerEntry({
        entryId: generateId('ldg'),
        accountId: account.accountId,
        customerId: payment.customerId,
        type: 'REFUND',
        amountCents: payment.amountCents,
        balanceAfterCents: account.balanceCents,
        referenceId: payment.paymentId,
        description: reason || `Estorno do pagamento ${payment.paymentId}`,
        createdAt: now,
      });
    });

    const refunded: PaymentDto = { ...payment, status: 'REFUNDED' };

    await this.eventBus.publish({
      eventId: generateId('evt'),
      eventType: FINANCE_EVENTS.PAYMENT_REFUNDED,
      sourceModule: 'finance',
      occurredAt: now,
      correlationId: ctx.correlationId,
      payload: {
        paymentId: refunded.paymentId,
        orderId: refunded.orderId,
        customerId: refunded.customerId,
        amountCents: refunded.amountCents,
        reason,
      },
    });

    return refunded;
  }

  async listLedgerEntries(
    customerId: string,
    _ctx: ExecutionContext,
  ): Promise<ReadonlyArray<LedgerEntryDto>> {
    return this.repository.listLedgerEntriesByCustomerId(customerId.trim());
  }
}
