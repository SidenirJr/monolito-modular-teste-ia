import type { Order } from '../domain/order.ts';

export interface OrdersRepository {
  save(order: Order): void;
  findById(orderId: string): Order | null;
  listAll(): Order[];
  countOrders(): number;
}
