import type { DatabaseSync } from 'node:sqlite';
import type { OrdersRepository } from '../application/repository.ts';
import { Order } from '../domain/order.ts';
import type { OrderItemDto, OrderStatus } from '../public/contract.ts';

interface OrderRow {
  order_id: string;
  customer_id: string;
  status: OrderStatus;
  items_json: string;
  total_amount_cents: number;
  reservation_id: string | null;
  payment_id: string | null;
  failure_reason: string | null;
  created_at: string;
  updated_at: string;
}

export class SqliteOrdersRepository implements OrdersRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS orders_records (
        order_id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL,
        status TEXT NOT NULL,
        items_json TEXT NOT NULL,
        total_amount_cents INTEGER NOT NULL,
        reservation_id TEXT,
        payment_id TEXT,
        failure_reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_orders_customer
        ON orders_records (customer_id, created_at);
    `);
  }

  save(order: Order): void {
    const dto = order.toDto();
    this.db
      .prepare(`
        INSERT INTO orders_records (
          order_id, customer_id, status, items_json, total_amount_cents,
          reservation_id, payment_id, failure_reason, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(order_id) DO UPDATE SET
          status = excluded.status,
          items_json = excluded.items_json,
          total_amount_cents = excluded.total_amount_cents,
          reservation_id = excluded.reservation_id,
          payment_id = excluded.payment_id,
          failure_reason = excluded.failure_reason,
          updated_at = excluded.updated_at
      `)
      .run(
        dto.orderId,
        dto.customerId,
        dto.status,
        JSON.stringify(dto.items),
        dto.totalAmountCents,
        dto.reservationId,
        dto.paymentId,
        dto.failureReason,
        dto.createdAt,
        dto.updatedAt,
      );
  }

  findById(orderId: string): Order | null {
    const row = this.db.prepare('SELECT * FROM orders_records WHERE order_id = ?').get(orderId) as
      | OrderRow
      | undefined;

    return row ? mapOrderRow(row) : null;
  }

  listAll(): Order[] {
    const rows = this.db
      .prepare('SELECT * FROM orders_records ORDER BY created_at DESC')
      .all() as unknown as OrderRow[];

    return rows.map(mapOrderRow);
  }

  countOrders(): number {
    const row = this.db.prepare('SELECT COUNT(*) as total FROM orders_records').get() as {
      total: number;
    };
    return row.total;
  }
}

function mapOrderRow(row: OrderRow): Order {
  return new Order({
    orderId: row.order_id,
    customerId: row.customer_id,
    status: row.status,
    items: JSON.parse(row.items_json) as OrderItemDto[],
    totalAmountCents: row.total_amount_cents,
    reservationId: row.reservation_id,
    paymentId: row.payment_id,
    failureReason: row.failure_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}
