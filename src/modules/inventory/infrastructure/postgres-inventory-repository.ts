import type { ModuleDatabase } from '../../../platform/database.ts';
import type { InventoryRepository } from '../application/repository.ts';
import { Product } from '../domain/product.ts';
import type {
  ReservationItemDto,
  StockMovementDto,
  StockReservationDto,
} from '../public/contract.ts';

interface ProductRow {
  sku: string;
  name: string;
  unit_price_cents: string | number;
  available_quantity: number;
  reserved_quantity: number;
  low_stock_threshold: number;
  created_at: string;
  updated_at: string;
}

interface ReservationRow {
  reservation_id: string;
  order_id: string;
  status: StockReservationDto['status'];
  items_json: string;
  total_amount_cents: string | number;
  created_at: string;
}

interface MovementRow {
  movement_id: string;
  sku: string;
  type: StockMovementDto['type'];
  quantity_delta: number;
  reference_id: string | null;
  reason: string;
  created_at: string;
}

export class PostgresInventoryRepository implements InventoryRepository {
  private readonly db: ModuleDatabase;

  constructor(db: ModuleDatabase) {
    this.db = db;
  }

  async migrate(): Promise<void> {
    await this.db.exec(`
      CREATE TABLE IF NOT EXISTS inventory_products (
        sku TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        unit_price_cents BIGINT NOT NULL,
        available_quantity INTEGER NOT NULL,
        reserved_quantity INTEGER NOT NULL,
        low_stock_threshold INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS inventory_reservations (
        reservation_id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL,
        items_json TEXT NOT NULL,
        total_amount_cents BIGINT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS inventory_movements (
        seq BIGSERIAL NOT NULL,
        movement_id TEXT PRIMARY KEY,
        sku TEXT NOT NULL,
        type TEXT NOT NULL,
        quantity_delta INTEGER NOT NULL,
        reference_id TEXT,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_inventory_movements_sku
        ON inventory_movements (sku, created_at, seq);
    `);
  }

  runInTransaction<T>(fn: () => Promise<T>): Promise<T> {
    return this.db.runInTransaction(fn);
  }

  async saveProduct(product: Product): Promise<void> {
    const props = product.toProps();
    await this.db.query(
      `
        INSERT INTO inventory_products (
          sku, name, unit_price_cents, available_quantity,
          reserved_quantity, low_stock_threshold, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        ON CONFLICT (sku) DO UPDATE SET
          name = EXCLUDED.name,
          unit_price_cents = EXCLUDED.unit_price_cents,
          available_quantity = EXCLUDED.available_quantity,
          reserved_quantity = EXCLUDED.reserved_quantity,
          low_stock_threshold = EXCLUDED.low_stock_threshold,
          updated_at = EXCLUDED.updated_at
      `,
      [
        props.sku,
        props.name,
        props.unitPriceCents,
        props.availableQuantity,
        props.reservedQuantity,
        props.lowStockThreshold,
        props.createdAt,
        props.updatedAt,
      ],
    );
  }

  async findProductBySku(sku: string): Promise<Product | null> {
    const lockClause = this.db.isInTransaction() ? ' FOR UPDATE' : '';
    const result = await this.db.query<ProductRow>(
      `SELECT * FROM inventory_products WHERE sku = $1${lockClause}`,
      [sku],
    );
    const row = result.rows[0];
    return row ? mapProductRow(row) : null;
  }

  async listProducts(): Promise<Product[]> {
    const result = await this.db.query<ProductRow>(
      'SELECT * FROM inventory_products ORDER BY sku ASC',
    );
    return result.rows.map(mapProductRow);
  }

  async saveReservation(reservation: StockReservationDto): Promise<void> {
    await this.db.query(
      `
        INSERT INTO inventory_reservations (
          reservation_id, order_id, status, items_json, total_amount_cents, created_at
        )
        VALUES ($1, $2, $3, $4, $5, $6)
      `,
      [
        reservation.reservationId,
        reservation.orderId,
        reservation.status,
        JSON.stringify(reservation.items),
        reservation.totalAmountCents,
        reservation.createdAt,
      ],
    );
  }

  async findReservationById(reservationId: string): Promise<StockReservationDto | null> {
    const lockClause = this.db.isInTransaction() ? ' FOR UPDATE' : '';
    const result = await this.db.query<ReservationRow>(
      `SELECT * FROM inventory_reservations WHERE reservation_id = $1${lockClause}`,
      [reservationId],
    );
    const row = result.rows[0];
    return row ? mapReservationRow(row) : null;
  }

  async findReservationByOrderId(orderId: string): Promise<StockReservationDto | null> {
    const result = await this.db.query<ReservationRow>(
      'SELECT * FROM inventory_reservations WHERE order_id = $1',
      [orderId],
    );
    const row = result.rows[0];
    return row ? mapReservationRow(row) : null;
  }

  async updateReservationStatus(
    reservationId: string,
    status: StockReservationDto['status'],
  ): Promise<void> {
    await this.db.query('UPDATE inventory_reservations SET status = $1 WHERE reservation_id = $2', [
      status,
      reservationId,
    ]);
  }

  async recordMovement(movement: StockMovementDto): Promise<void> {
    await this.db.query(
      `
        INSERT INTO inventory_movements (
          movement_id, sku, type, quantity_delta, reference_id, reason, created_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
      `,
      [
        movement.movementId,
        movement.sku,
        movement.type,
        movement.quantityDelta,
        movement.referenceId,
        movement.reason,
        movement.createdAt,
      ],
    );
  }

  async listMovementsBySku(sku: string): Promise<StockMovementDto[]> {
    const result = await this.db.query<MovementRow>(
      'SELECT * FROM inventory_movements WHERE sku = $1 ORDER BY created_at ASC, seq ASC',
      [sku],
    );

    return result.rows.map((row) => ({
      movementId: row.movement_id,
      sku: row.sku,
      type: row.type,
      quantityDelta: Number(row.quantity_delta),
      referenceId: row.reference_id,
      reason: row.reason,
      createdAt: row.created_at,
    }));
  }

  async countProducts(): Promise<number> {
    const result = await this.db.query<{ total: string }>(
      'SELECT COUNT(*) AS total FROM inventory_products',
    );
    return Number(result.rows[0]?.total ?? 0);
  }
}

function mapProductRow(row: ProductRow): Product {
  return new Product({
    sku: row.sku,
    name: row.name,
    unitPriceCents: Number(row.unit_price_cents),
    availableQuantity: Number(row.available_quantity),
    reservedQuantity: Number(row.reserved_quantity),
    lowStockThreshold: Number(row.low_stock_threshold),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function mapReservationRow(row: ReservationRow): StockReservationDto {
  return {
    reservationId: row.reservation_id,
    orderId: row.order_id,
    status: row.status,
    items: JSON.parse(row.items_json) as ReservationItemDto[],
    totalAmountCents: Number(row.total_amount_cents),
    createdAt: row.created_at,
  };
}
