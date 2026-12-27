import type { ModuleDatabase } from '../../../platform/database.ts';
import type { OrdersRepository } from '../application/repository.ts';
import { Order } from '../domain/order.ts';
import type { OrderItemDto, OrderStatus } from '../public/contract.ts';

interface OrderRow {
  order_id: string;
  customer_id: string;
  status: OrderStatus;
  items_json: string;
  total_amount_cents: string | number;
  reservation_id: string | null;
  payment_id: string | null;
  failure_reason: string | null;
  created_at: string;
  updated_at: string;
}

export class PostgresOrdersRepository implements OrdersRepository {
  private readonly db: ModuleDatabase;

  constructor(db: ModuleDatabase) {
    this.db = db;
  }

  async migrate(): Promise<void> {
    await this.db.exec(`
      CREATE TABLE IF NOT EXISTS orders_records (
        seq BIGSERIAL NOT NULL,
        order_id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL,
        status TEXT NOT NULL,
        items_json TEXT NOT NULL,
        total_amount_cents BIGINT NOT NULL,
        reservation_id TEXT,
        payment_id TEXT,
        failure_reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_orders_customer
        ON orders_records (customer_id, created_at, seq);
    `);
  }

  async save(order: Order): Promise<void> {
    const dto = order.toDto();
    await this.db.query(
      `
        INSERT INTO orders_records (
          order_id, customer_id, status, items_json, total_amount_cents,
          reservation_id, payment_id, failure_reason, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        ON CONFLICT (order_id) DO UPDATE SET
          status = EXCLUDED.status,
          items_json = EXCLUDED.items_json,
          total_amount_cents = EXCLUDED.total_amount_cents,
          reservation_id = EXCLUDED.reservation_id,
          payment_id = EXCLUDED.payment_id,
          failure_reason = EXCLUDED.failure_reason,
          updated_at = EXCLUDED.updated_at
      `,
      [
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
      ],
    );
  }

  async findById(orderId: string): Promise<Order | null> {
    const result = await this.db.query<OrderRow>(
      'SELECT * FROM orders_records WHERE order_id = $1',
      [orderId],
    );
    const row = result.rows[0];
    return row ? mapOrderRow(row) : null;
  }

  async listAll(): Promise<Order[]> {
    const result = await this.db.query<OrderRow>(
      'SELECT * FROM orders_records ORDER BY created_at DESC, seq DESC',
    );
    return result.rows.map(mapOrderRow);
  }

  async countOrders(): Promise<number> {
    const result = await this.db.query<{ total: string }>(
      'SELECT COUNT(*) AS total FROM orders_records',
    );
    return Number(result.rows[0]?.total ?? 0);
  }
}

function mapOrderRow(row: OrderRow): Order {
  return new Order({
    orderId: row.order_id,
    customerId: row.customer_id,
    status: row.status,
    items: JSON.parse(row.items_json) as OrderItemDto[],
    totalAmountCents: Number(row.total_amount_cents),
    reservationId: row.reservation_id,
    paymentId: row.payment_id,
    failureReason: row.failure_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}
