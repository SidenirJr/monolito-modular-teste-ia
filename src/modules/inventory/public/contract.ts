import type { ExecutionContext } from '../../../shared/types.ts';

export const INVENTORY_EVENTS = {
  STOCK_RESERVED: 'inventory.stock_reserved',
  STOCK_RELEASED: 'inventory.stock_released',
  STOCK_DEDUCTED: 'inventory.stock_deducted',
  LOW_STOCK_ALERT: 'inventory.low_stock_alert',
} as const;

export interface ProductDto {
  readonly sku: string;
  readonly name: string;
  readonly unitPriceCents: number;
  readonly availableQuantity: number;
  readonly reservedQuantity: number;
  readonly lowStockThreshold: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateProductInput {
  readonly sku: string;
  readonly name: string;
  readonly unitPriceCents: number;
  readonly initialQuantity: number;
  readonly lowStockThreshold?: number;
}

export interface AdjustStockInput {
  readonly sku: string;
  readonly delta: number;
  readonly reason: string;
}

export interface ReserveStockItemInput {
  readonly sku: string;
  readonly quantity: number;
}

export interface ReserveStockInput {
  readonly orderId: string;
  readonly items: ReadonlyArray<ReserveStockItemInput>;
}

export interface ReservationItemDto {
  readonly sku: string;
  readonly quantity: number;
  readonly unitPriceCents: number;
}

export interface StockReservationDto {
  readonly reservationId: string;
  readonly orderId: string;
  readonly status: 'RESERVED' | 'CONFIRMED' | 'RELEASED';
  readonly items: ReadonlyArray<ReservationItemDto>;
  readonly totalAmountCents: number;
  readonly createdAt: string;
}

export interface StockMovementDto {
  readonly movementId: string;
  readonly sku: string;
  readonly type: 'INITIAL' | 'ADJUSTMENT' | 'RESERVE' | 'RELEASE' | 'DEDUCT';
  readonly quantityDelta: number;
  readonly referenceId: string | null;
  readonly reason: string;
  readonly createdAt: string;
}

export interface LowStockAlertPayload {
  readonly sku: string;
  readonly name: string;
  readonly availableQuantity: number;
  readonly lowStockThreshold: number;
}

/**
 * Contrato Público do módulo Inventory (Estoque).
 *
 * Outros módulos SÓ podem interagir com o estoque através desta interface,
 * nunca importando internals (`domain/`, `application/`, `infrastructure/`).
 */
export interface InventoryContract {
  createProduct(input: CreateProductInput, ctx: ExecutionContext): Promise<ProductDto>;
  getProduct(sku: string, ctx: ExecutionContext): Promise<ProductDto | null>;
  listProducts(ctx: ExecutionContext): Promise<ReadonlyArray<ProductDto>>;
  adjustStock(input: AdjustStockInput, ctx: ExecutionContext): Promise<ProductDto>;
  reserveStock(input: ReserveStockInput, ctx: ExecutionContext): Promise<StockReservationDto>;
  confirmReservation(reservationId: string, ctx: ExecutionContext): Promise<StockReservationDto>;
  releaseReservation(
    reservationId: string,
    reason: string,
    ctx: ExecutionContext,
  ): Promise<StockReservationDto>;
  listMovements(sku: string, ctx: ExecutionContext): Promise<ReadonlyArray<StockMovementDto>>;
}
