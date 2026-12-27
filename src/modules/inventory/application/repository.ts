import type { Product } from '../domain/product.ts';
import type { StockMovementDto, StockReservationDto } from '../public/contract.ts';

export interface InventoryRepository {
  migrate(): Promise<void>;
  runInTransaction<T>(fn: () => Promise<T>): Promise<T>;
  saveProduct(product: Product): Promise<void>;
  findProductBySku(sku: string): Promise<Product | null>;
  listProducts(): Promise<Product[]>;
  saveReservation(reservation: StockReservationDto): Promise<void>;
  findReservationById(reservationId: string): Promise<StockReservationDto | null>;
  findReservationByOrderId(orderId: string): Promise<StockReservationDto | null>;
  updateReservationStatus(
    reservationId: string,
    status: StockReservationDto['status'],
  ): Promise<void>;
  recordMovement(movement: StockMovementDto): Promise<void>;
  listMovementsBySku(sku: string): Promise<StockMovementDto[]>;
  countProducts(): Promise<number>;
}
