import type { Product } from '../domain/product.ts';
import type { StockMovementDto, StockReservationDto } from '../public/contract.ts';

export interface InventoryRepository {
  runInTransaction<T>(fn: () => T): T;
  saveProduct(product: Product): void;
  findProductBySku(sku: string): Product | null;
  listProducts(): Product[];
  saveReservation(reservation: StockReservationDto): void;
  findReservationById(reservationId: string): StockReservationDto | null;
  findReservationByOrderId(orderId: string): StockReservationDto | null;
  updateReservationStatus(reservationId: string, status: StockReservationDto['status']): void;
  recordMovement(movement: StockMovementDto): void;
  listMovementsBySku(sku: string): StockMovementDto[];
  countProducts(): number;
}
