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
    const props = account.toProps();

    await this.repository.runInTransaction(async () => {
      await this.repository.lockCreation('account', account.customerId);
      const existing = await this.repository.findAccountByCustomerId(account.customerId);
      if (existing) {
        throw new ConflictError(`Conta já existe para o cliente '${account.customerId}'.`);
      }

      await this.repository.saveAccount(account);
      if (props.balanceCents > 0) {
        await this.repository.recordLedgerEntry({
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
    const account = await this.repository.findAccountByCustomerId(customerId.trim());
    return account ? account.toProps() : null;
  }

  async listAccounts(_ctx: ExecutionContext): Promise<ReadonlyArray<AccountDto>> {
    const accounts = await this.repository.listAccounts();
    return accounts.map((account) => account.toProps());
  }

  async deposit(input: DepositInput, ctx: ExecutionContext): Promise<AccountDto> {
    const customerId = input.customerId.trim();
    const props = await this.repository.runInTransaction(async () => {
      const account = await this.repository.findAccountByCustomerId(customerId);
      if (!account) {
        throw new NotFoundError(`Conta não encontrada para o cliente '${customerId}'.`);
      }

      const now = new Date().toISOString();
      account.deposit(input.amountCents, now);
      const updatedProps = account.toProps();

      await this.repository.saveAccount(account);
      await this.repository.recordLedgerEntry({
        entryId: generateId('ldg'),
        accountId: updatedProps.accountId,
        customerId: updatedProps.customerId,
        type: 'CREDIT',
        amountCents: input.amountCents,
        balanceAfterCents: updatedProps.balanceCents,
        referenceId: null,
        description: input.description ?? 'Depósito em conta',
        createdAt: now,
      });

      return updatedProps;
    });

    await this.eventBus.publish({
      eventId: generateId('evt'),
      eventType: FINANCE_EVENTS.ACCOUNT_CREDITED,
      sourceModule: 'finance',
      occurredAt: props.updatedAt,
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

    const customerId = input.customerId.trim();
    const { payment, created } = await this.repository.runInTransaction(async () => {
      await this.repository.lockCreation('payment', input.orderId);
      const existing = await this.repository.findPaymentByOrderId(input.orderId);
      if (existing) {
        return { payment: existing, created: false };
      }

      const account = await this.repository.findAccountByCustomerId(customerId);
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
        await this.repository.savePayment(declined);
        return { payment: declined, created: true };
      }

      account.debit(input.amountCents, now);
      await this.repository.saveAccount(account);

      const approved: PaymentDto = {
        paymentId: generateId('pay'),
        orderId: input.orderId,
        customerId,
        amountCents: input.amountCents,
        status: 'APPROVED',
        failureReason: null,
        createdAt: now,
      };
      await this.repository.savePayment(approved);

      await this.repository.recordLedgerEntry({
        entryId: generateId('ldg'),
        accountId: account.accountId,
        customerId,
        type: 'DEBIT',
        amountCents: input.amountCents,
        balanceAfterCents: account.balanceCents,
        referenceId: approved.paymentId,
        description: input.description ?? `Cobrança do pedido ${input.orderId}`,
        createdAt: now,
      });

      return { payment: approved, created: true };
    });

    if (created) {
      if (payment.status === 'DECLINED') {
        await this.eventBus.publish({
          eventId: generateId('evt'),
          eventType: FINANCE_EVENTS.PAYMENT_DECLINED,
          sourceModule: 'finance',
          occurredAt: payment.createdAt,
          correlationId: ctx.correlationId,
          payload: {
            paymentId: payment.paymentId,
            orderId: payment.orderId,
            customerId: payment.customerId,
            amountCents: payment.amountCents,
            reason: payment.failureReason,
          },
        });
      } else {
        await this.eventBus.publish({
          eventId: generateId('evt'),
          eventType: FINANCE_EVENTS.PAYMENT_APPROVED,
          sourceModule: 'finance',
          occurredAt: payment.createdAt,
          correlationId: ctx.correlationId,
          payload: {
            paymentId: payment.paymentId,
            orderId: payment.orderId,
            customerId: payment.customerId,
            amountCents: payment.amountCents,
          },
        });
      }
    }

    return payment;
  }

  async refundPayment(
    paymentId: string,
    reason: string,
    ctx: ExecutionContext,
  ): Promise<PaymentDto> {
    const { refunded, refundedAt } = await this.repository.runInTransaction(async () => {
      const payment = await this.repository.findPaymentById(paymentId);
      if (!payment) {
        throw new NotFoundError(`Pagamento '${paymentId}' não encontrado.`);
      }
      if (payment.status === 'REFUNDED') {
        return { refunded: payment, refundedAt: null };
      }
      if (payment.status !== 'APPROVED') {
        throw new DomainRuleError(
          'INVALID_REFUND_STATE',
          `Apenas pagamentos APPROVED podem ser estornados (status atual: ${payment.status}).`,
        );
      }

      const account = await this.repository.findAccountByCustomerId(payment.customerId);
      if (!account) {
        throw new NotFoundError(
          `Conta financeira do cliente '${payment.customerId}' não encontrada.`,
        );
      }

      const now = new Date().toISOString();
      account.refund(payment.amountCents, now);
      await this.repository.saveAccount(account);
      await this.repository.updatePaymentStatus(payment.paymentId, 'REFUNDED');
      await this.repository.recordLedgerEntry({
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

      return { refunded: { ...payment, status: 'REFUNDED' as const }, refundedAt: now };
    });

    if (refundedAt) {
      await this.eventBus.publish({
        eventId: generateId('evt'),
        eventType: FINANCE_EVENTS.PAYMENT_REFUNDED,
        sourceModule: 'finance',
        occurredAt: refundedAt,
        correlationId: ctx.correlationId,
        payload: {
          paymentId: refunded.paymentId,
          orderId: refunded.orderId,
          customerId: refunded.customerId,
          amountCents: refunded.amountCents,
          reason,
        },
      });
    }

    return refunded;
  }

  async listLedgerEntries(
    customerId: string,
    _ctx: ExecutionContext,
  ): Promise<ReadonlyArray<LedgerEntryDto>> {
    return this.repository.listLedgerEntriesByCustomerId(customerId.trim());
  }
}
