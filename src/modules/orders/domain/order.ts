import { DomainRuleError, ValidationError } from '../../../shared/errors.ts';
import { generateId } from '../../../shared/id.ts';
import type { OrderDto, OrderItemDto, OrderStatus } from '../public/contract.ts';

export class Order {
  private readonly props: {
    orderId: string;
    customerId: string;
    status: OrderStatus;
    items: OrderItemDto[];
    totalAmountCents: number;
    reservationId: string | null;
    paymentId: string | null;
    failureReason: string | null;
    createdAt: string;
    updatedAt: string;
  };

  constructor(props: OrderDto) {
    this.props = {
      ...props,
      items: props.items.map((item) => ({ ...item })),
    };
  }

  static createPending(input: {
    customerId: string;
    items: ReadonlyArray<{ sku: string; quantity: number }>;
    now?: string;
  }): Order {
    const customerId = input.customerId.trim();
    if (customerId.length < 2) {
      throw new ValidationError('customerId é obrigatório.');
    }
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new ValidationError('O pedido deve conter ao menos 1 item.');
    }

    for (const item of input.items) {
      if (!item.sku || item.sku.trim().length === 0) {
        throw new ValidationError('SKU inválido em item do pedido.');
      }
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new ValidationError(`Quantidade inválida para o SKU '${item.sku}'.`);
      }
    }

    const now = input.now ?? new Date().toISOString();
    return new Order({
      orderId: generateId('ord'),
      customerId,
      status: 'PENDING',
      items: input.items.map((item) => ({
        sku: item.sku.trim().toUpperCase(),
        quantity: item.quantity,
        unitPriceCents: 0,
      })),
      totalAmountCents: 0,
      reservationId: null,
      paymentId: null,
      failureReason: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  get orderId(): string {
    return this.props.orderId;
  }

  get customerId(): string {
    return this.props.customerId;
  }

  get status(): OrderStatus {
    return this.props.status;
  }

  get paymentId(): string | null {
    return this.props.paymentId;
  }

  get items(): ReadonlyArray<OrderItemDto> {
    return this.props.items;
  }

  attachReservation(
    reservationId: string,
    pricedItems: ReadonlyArray<OrderItemDto>,
    totalAmountCents: number,
    now = new Date().toISOString(),
  ): void {
    this.props.reservationId = reservationId;
    this.props.items = pricedItems.map((item) => ({ ...item }));
    this.props.totalAmountCents = totalAmountCents;
    this.props.updatedAt = now;
  }

  markConfirmed(paymentId: string, now = new Date().toISOString()): void {
    if (this.props.status !== 'PENDING') {
      throw new DomainRuleError(
        'INVALID_ORDER_TRANSITION',
        `Pedido '${this.props.orderId}' não pode ser confirmado a partir do status '${this.props.status}'.`,
      );
    }
    this.props.status = 'CONFIRMED';
    this.props.paymentId = paymentId;
    this.props.failureReason = null;
    this.props.updatedAt = now;
  }

  markCancelled(
    reason: string,
    paymentId: string | null = null,
    now = new Date().toISOString(),
  ): void {
    if (this.props.status !== 'PENDING') {
      throw new DomainRuleError(
        'INVALID_ORDER_TRANSITION',
        `Pedido '${this.props.orderId}' não pode ser cancelado a partir do status '${this.props.status}'.`,
      );
    }
    this.props.status = 'CANCELLED';
    this.props.paymentId = paymentId;
    this.props.failureReason = reason;
    this.props.updatedAt = now;
  }

  markRefunded(reason: string, now = new Date().toISOString()): void {
    if (this.props.status !== 'CONFIRMED') {
      throw new DomainRuleError(
        'INVALID_ORDER_TRANSITION',
        `Apenas pedidos CONFIRMED podem ser estornados (status atual: '${this.props.status}').`,
      );
    }
    this.props.status = 'REFUNDED';
    this.props.failureReason = reason;
    this.props.updatedAt = now;
  }

  toDto(): OrderDto {
    return {
      ...this.props,
      items: this.props.items.map((item) => ({ ...item })),
    };
  }
}
