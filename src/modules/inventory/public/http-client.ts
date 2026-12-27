import { invokeRemoteModuleRpc } from '../../../platform/transport/rpc-client.ts';
import type { ExecutionContext } from '../../../shared/types.ts';
import type {
  AdjustStockInput,
  CreateProductInput,
  InventoryContract,
  ProductDto,
  ReserveStockInput,
  StockMovementDto,
  StockReservationDto,
} from './contract.ts';

/**
 * Adaptador HTTP RPC para o módulo Inventory.
 * Injetado automaticamente pelo Composition Root quando o módulo `inventory`
 * está rodando em um processo/container separado para escalabilidade independente.
 */
export class HttpInventoryClient implements InventoryContract {
  private readonly baseUrl: string;

  private readonly invoke: typeof invokeRemoteModuleRpc;

  constructor(baseUrl: string, invoke = invokeRemoteModuleRpc) {
    this.invoke = invoke;
    this.baseUrl = baseUrl;
  }

  createProduct(input: CreateProductInput, ctx: ExecutionContext): Promise<ProductDto> {
    return this.invoke<ProductDto>({
      targetModule: 'inventory',
      baseUrl: this.baseUrl,
      operation: 'create-product',
      payload: input,
      correlationId: ctx.correlationId,
    });
  }

  getProduct(sku: string, ctx: ExecutionContext): Promise<ProductDto | null> {
    return this.invoke<ProductDto | null>({
      targetModule: 'inventory',
      baseUrl: this.baseUrl,
      operation: 'get-product',
      payload: { sku },
      correlationId: ctx.correlationId,
    });
  }

  listProducts(ctx: ExecutionContext): Promise<ReadonlyArray<ProductDto>> {
    return this.invoke<ReadonlyArray<ProductDto>>({
      targetModule: 'inventory',
      baseUrl: this.baseUrl,
      operation: 'list-products',
      payload: {},
      correlationId: ctx.correlationId,
    });
  }

  adjustStock(input: AdjustStockInput, ctx: ExecutionContext): Promise<ProductDto> {
    return this.invoke<ProductDto>({
      targetModule: 'inventory',
      baseUrl: this.baseUrl,
      operation: 'adjust-stock',
      payload: input,
      correlationId: ctx.correlationId,
    });
  }

  reserveStock(input: ReserveStockInput, ctx: ExecutionContext): Promise<StockReservationDto> {
    return this.invoke<StockReservationDto>({
      targetModule: 'inventory',
      baseUrl: this.baseUrl,
      operation: 'reserve-stock',
      payload: input,
      correlationId: ctx.correlationId,
    });
  }

  confirmReservation(reservationId: string, ctx: ExecutionContext): Promise<StockReservationDto> {
    return this.invoke<StockReservationDto>({
      targetModule: 'inventory',
      baseUrl: this.baseUrl,
      operation: 'confirm-reservation',
      payload: { reservationId },
      correlationId: ctx.correlationId,
    });
  }

  releaseReservation(
    reservationId: string,
    reason: string,
    ctx: ExecutionContext,
  ): Promise<StockReservationDto> {
    return this.invoke<StockReservationDto>({
      targetModule: 'inventory',
      baseUrl: this.baseUrl,
      operation: 'release-reservation',
      payload: { reservationId, reason },
      correlationId: ctx.correlationId,
    });
  }

  listMovements(sku: string, ctx: ExecutionContext): Promise<ReadonlyArray<StockMovementDto>> {
    return this.invoke<ReadonlyArray<StockMovementDto>>({
      targetModule: 'inventory',
      baseUrl: this.baseUrl,
      operation: 'list-movements',
      payload: { sku },
      correlationId: ctx.correlationId,
    });
  }
}
