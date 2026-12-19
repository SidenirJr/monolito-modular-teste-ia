import type { ExecutionContext } from '../../../shared/types.ts';

export const ORDERS_EVENTS = {
  ORDER_CONFIRMED: 'orders.order_confirmed',
  ORDER_CANCELLED: 'orders.order_cancelled',
  ORDER_REFUNDED: 'orders.order_refunded',
} as const;

export type OrderStatus = 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'REFUNDED';

export interface PlaceOrderItemInput {
  readonly sku: string;
  readonly quantity: number;
}

export interface PlaceOrderInput {
  readonly customerId: string;
  readonly items: ReadonlyArray<PlaceOrderItemInput>;
}

export interface OrderItemDto {
  readonly sku: string;
  readonly quantity: number;
  readonly unitPriceCents: number;
}

export interface OrderDto {
  readonly orderId: string;
  readonly customerId: string;
  readonly status: OrderStatus;
  readonly items: ReadonlyArray<OrderItemDto>;
  readonly totalAmountCents: number;
  readonly reservationId: string | null;
  readonly paymentId: string | null;
  readonly failureReason: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface OrdersContract {
  placeOrder(input: PlaceOrderInput, ctx: ExecutionContext): Promise<OrderDto>;
  getOrder(orderId: string, ctx: ExecutionContext): Promise<OrderDto | null>;
  listOrders(ctx: ExecutionContext): Promise<ReadonlyArray<OrderDto>>;
  cancelOrder(orderId: string, reason: string, ctx: ExecutionContext): Promise<OrderDto>;
}
