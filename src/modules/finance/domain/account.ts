import { DomainRuleError, ValidationError } from '../../../shared/errors.ts';
import { generateId } from '../../../shared/id.ts';
import { assertPositiveCents, assertValidCents } from '../../../shared/money.ts';

export interface AccountProps {
  accountId: string;
  customerId: string;
  holderName: string;
  balanceCents: number;
  creditLimitCents: number;
  createdAt: string;
  updatedAt: string;
}

export class Account {
  private readonly props: AccountProps;

  constructor(props: AccountProps) {
    this.props = { ...props };
  }

  static create(input: {
    customerId: string;
    holderName: string;
    initialBalanceCents?: number;
    creditLimitCents?: number;
    now?: string;
  }): Account {
    const customerId = input.customerId.trim();
    const holderName = input.holderName.trim();

    if (customerId.length < 2) {
      throw new ValidationError('customerId deve ter ao menos 2 caracteres.');
    }
    if (holderName.length < 2) {
      throw new ValidationError('holderName deve ter ao menos 2 caracteres.');
    }

    const initialBalanceCents = input.initialBalanceCents ?? 0;
    const creditLimitCents = input.creditLimitCents ?? 0;

    assertValidCents(initialBalanceCents, 'initialBalanceCents');
    assertValidCents(creditLimitCents, 'creditLimitCents');

    const now = input.now ?? new Date().toISOString();
    return new Account({
      accountId: generateId('acc'),
      customerId,
      holderName,
      balanceCents: initialBalanceCents,
      creditLimitCents,
      createdAt: now,
      updatedAt: now,
    });
  }

  get accountId(): string {
    return this.props.accountId;
  }

  get customerId(): string {
    return this.props.customerId;
  }

  get balanceCents(): number {
    return this.props.balanceCents;
  }

  get creditLimitCents(): number {
    return this.props.creditLimitCents;
  }

  get availableFundsCents(): number {
    return this.props.balanceCents + this.props.creditLimitCents;
  }

  canAfford(amountCents: number): boolean {
    assertPositiveCents(amountCents, 'amountCents');
    return this.availableFundsCents >= amountCents;
  }

  deposit(amountCents: number, now = new Date().toISOString()): void {
    assertPositiveCents(amountCents, 'amountCents');
    this.props.balanceCents += amountCents;
    this.props.updatedAt = now;
  }

  debit(amountCents: number, now = new Date().toISOString()): void {
    assertPositiveCents(amountCents, 'amountCents');
    if (!this.canAfford(amountCents)) {
      throw new DomainRuleError(
        'INSUFFICIENT_FUNDS',
        `Saldo/limite insuficiente para cliente '${this.props.customerId}'. Disponível: ${this.availableFundsCents}, solicitado: ${amountCents}.`,
        {
          customerId: this.props.customerId,
          availableFundsCents: this.availableFundsCents,
          requestedCents: amountCents,
        },
      );
    }
    this.props.balanceCents -= amountCents;
    this.props.updatedAt = now;
  }

  refund(amountCents: number, now = new Date().toISOString()): void {
    assertPositiveCents(amountCents, 'amountCents');
    this.props.balanceCents += amountCents;
    this.props.updatedAt = now;
  }

  toProps(): AccountProps {
    return { ...this.props };
  }
}
