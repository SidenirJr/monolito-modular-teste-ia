import type { Order } from '../domain/order.ts';

export interface OrdersRepository {
  migrate(): Promise<void>;
  save(order: Order): Promise<void>;
  findById(orderId: string): Promise<Order | null>;
  listAll(): Promise<Order[]>;
  countOrders(): Promise<number>;
}
