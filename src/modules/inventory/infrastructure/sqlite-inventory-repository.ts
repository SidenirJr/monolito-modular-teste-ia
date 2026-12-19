import type { DatabaseSync } from 'node:sqlite';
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
  unit_price_cents: number;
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
  total_amount_cents: number;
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

export class SqliteInventoryRepository implements InventoryRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS inventory_products (
        sku TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        unit_price_cents INTEGER NOT NULL,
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
        total_amount_cents INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS inventory_movements (
        movement_id TEXT PRIMARY KEY,
        sku TEXT NOT NULL,
        type TEXT NOT NULL,
        quantity_delta INTEGER NOT NULL,
        reference_id TEXT,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_inventory_movements_sku
        ON inventory_movements (sku, created_at);
    `);
  }

  runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  saveProduct(product: Product): void {
    const props = product.toProps();
    this.db
      .prepare(`
        INSERT INTO inventory_products (
          sku, name, unit_price_cents, available_quantity,
          reserved_quantity, low_stock_threshold, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(sku) DO UPDATE SET
          name = excluded.name,
          unit_price_cents = excluded.unit_price_cents,
          available_quantity = excluded.available_quantity,
          reserved_quantity = excluded.reserved_quantity,
          low_stock_threshold = excluded.low_stock_threshold,
          updated_at = excluded.updated_at
      `)
      .run(
        props.sku,
        props.name,
        props.unitPriceCents,
        props.availableQuantity,
        props.reservedQuantity,
        props.lowStockThreshold,
        props.createdAt,
        props.updatedAt,
      );
  }

  findProductBySku(sku: string): Product | null {
    const row = this.db.prepare('SELECT * FROM inventory_products WHERE sku = ?').get(sku) as
      | ProductRow
      | undefined;

    return row ? mapProductRow(row) : null;
  }

  listProducts(): Product[] {
    const rows = this.db
      .prepare('SELECT * FROM inventory_products ORDER BY sku ASC')
      .all() as unknown as ProductRow[];

    return rows.map(mapProductRow);
  }

  saveReservation(reservation: StockReservationDto): void {
    this.db
      .prepare(`
        INSERT INTO inventory_reservations (
          reservation_id, order_id, status, items_json, total_amount_cents, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(
        reservation.reservationId,
        reservation.orderId,
        reservation.status,
        JSON.stringify(reservation.items),
        reservation.totalAmountCents,
        reservation.createdAt,
      );
  }

  findReservationById(reservationId: string): StockReservationDto | null {
    const row = this.db
      .prepare('SELECT * FROM inventory_reservations WHERE reservation_id = ?')
      .get(reservationId) as ReservationRow | undefined;

    return row ? mapReservationRow(row) : null;
  }

  findReservationByOrderId(orderId: string): StockReservationDto | null {
    const row = this.db
      .prepare('SELECT * FROM inventory_reservations WHERE order_id = ?')
      .get(orderId) as ReservationRow | undefined;

    return row ? mapReservationRow(row) : null;
  }

  updateReservationStatus(reservationId: string, status: StockReservationDto['status']): void {
    this.db
      .prepare('UPDATE inventory_reservations SET status = ? WHERE reservation_id = ?')
      .run(status, reservationId);
  }

  recordMovement(movement: StockMovementDto): void {
    this.db
      .prepare(`
        INSERT INTO inventory_movements (
          movement_id, sku, type, quantity_delta, reference_id, reason, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        movement.movementId,
        movement.sku,
        movement.type,
        movement.quantityDelta,
        movement.referenceId,
        movement.reason,
        movement.createdAt,
      );
  }

  listMovementsBySku(sku: string): StockMovementDto[] {
    const rows = this.db
      .prepare('SELECT * FROM inventory_movements WHERE sku = ? ORDER BY created_at ASC')
      .all(sku) as unknown as MovementRow[];

    return rows.map((row) => ({
      movementId: row.movement_id,
      sku: row.sku,
      type: row.type,
      quantityDelta: row.quantity_delta,
      referenceId: row.reference_id,
      reason: row.reason,
      createdAt: row.created_at,
    }));
  }

  countProducts(): number {
    const row = this.db.prepare('SELECT COUNT(*) as total FROM inventory_products').get() as {
      total: number;
    };
    return row.total;
  }
}

function mapProductRow(row: ProductRow): Product {
  return new Product({
    sku: row.sku,
    name: row.name,
    unitPriceCents: row.unit_price_cents,
    availableQuantity: row.available_quantity,
    reservedQuantity: row.reserved_quantity,
    lowStockThreshold: row.low_stock_threshold,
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
    totalAmountCents: row.total_amount_cents,
    createdAt: row.created_at,
  };
}
