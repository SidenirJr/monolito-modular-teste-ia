import type { EventBus } from '../../../platform/events/event-bus.ts';
import {
  ConflictError,
  DomainRuleError,
  NotFoundError,
  ValidationError,
} from '../../../shared/errors.ts';
import { generateId } from '../../../shared/id.ts';
import type { ExecutionContext } from '../../../shared/types.ts';
import { Product } from '../domain/product.ts';
import {
  type AdjustStockInput,
  type CreateProductInput,
  INVENTORY_EVENTS,
  type InventoryContract,
  type LowStockAlertPayload,
  type ProductDto,
  type ReservationItemDto,
  type ReserveStockInput,
  type StockMovementDto,
  type StockReservationDto,
} from '../public/contract.ts';
import type { InventoryRepository } from './repository.ts';

export class InventoryService implements InventoryContract {
  private readonly repository: InventoryRepository;
  private readonly eventBus: EventBus;

  constructor(repository: InventoryRepository, eventBus: EventBus) {
    this.repository = repository;
    this.eventBus = eventBus;
  }

  async createProduct(input: CreateProductInput, _ctx: ExecutionContext): Promise<ProductDto> {
    const product = Product.create(input);

    await this.repository.runInTransaction(async () => {
      const existing = await this.repository.findProductBySku(product.sku);
      if (existing) {
        throw new ConflictError(`Produto com SKU '${product.sku}' já existe.`);
      }

      await this.repository.saveProduct(product);
      if (product.availableQuantity > 0) {
        await this.repository.recordMovement({
          movementId: generateId('mov'),
          sku: product.sku,
          type: 'INITIAL',
          quantityDelta: product.availableQuantity,
          referenceId: null,
          reason: 'Saldo inicial de cadastro',
          createdAt: product.toProps().createdAt,
        });
      }
    });

    return product.toProps();
  }

  async getProduct(sku: string, _ctx: ExecutionContext): Promise<ProductDto | null> {
    const product = await this.repository.findProductBySku(sku.trim().toUpperCase());
    return product ? product.toProps() : null;
  }

  async listProducts(_ctx: ExecutionContext): Promise<ReadonlyArray<ProductDto>> {
    const products = await this.repository.listProducts();
    return products.map((product) => product.toProps());
  }

  async adjustStock(input: AdjustStockInput, ctx: ExecutionContext): Promise<ProductDto> {
    const sku = input.sku.trim().toUpperCase();
    const now = new Date().toISOString();

    const product = await this.repository.runInTransaction(async () => {
      const found = await this.repository.findProductBySku(sku);
      if (!found) {
        throw new NotFoundError(`Produto '${sku}' não encontrado no estoque.`);
      }

      found.adjust(input.delta, now);
      await this.repository.saveProduct(found);
      await this.repository.recordMovement({
        movementId: generateId('mov'),
        sku: found.sku,
        type: 'ADJUSTMENT',
        quantityDelta: input.delta,
        referenceId: null,
        reason: input.reason || 'Ajuste manual de inventário',
        createdAt: now,
      });

      return found;
    });

    if (product.isLowStock()) {
      await this.publishLowStockAlert(product, ctx);
    }

    return product.toProps();
  }

  async reserveStock(
    input: ReserveStockInput,
    ctx: ExecutionContext,
  ): Promise<StockReservationDto> {
    if (!input.orderId || input.orderId.trim().length === 0) {
      throw new ValidationError('orderId é obrigatório para reserva de estoque.');
    }
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new ValidationError('A reserva precisa conter ao menos 1 item.');
    }

    const aggregated = new Map<string, number>();
    for (const item of input.items) {
      const normalizedSku = item.sku.trim().toUpperCase();
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new ValidationError(
          `Quantidade inválida para o SKU '${normalizedSku}': deve ser inteiro positivo.`,
        );
      }
      aggregated.set(normalizedSku, (aggregated.get(normalizedSku) ?? 0) + item.quantity);
    }

    // Ordenação determinística de SKUs evita deadlocks entre réplicas concorrentes
    const sortedEntries = [...aggregated.entries()].sort(([a], [b]) => a.localeCompare(b));

    const now = new Date().toISOString();
    const lowStockProducts: Product[] = [];

    const { reservation, created } = await this.repository.runInTransaction(async () => {
      // Adquire locks determinísticos nos SKUs antes de checar idempotência para serializar retries concorrentes
      const lockedProducts: Array<{ product: Product; quantity: number }> = [];
      for (const [sku, quantity] of sortedEntries) {
        const product = await this.repository.findProductBySku(sku);
        if (!product) {
          throw new NotFoundError(`Produto '${sku}' não encontrado no estoque.`);
        }
        lockedProducts.push({ product, quantity });
      }

      // Idempotência por orderId: evita reserva duplicada em caso de retry de rede
      const existing = await this.repository.findReservationByOrderId(input.orderId);
      if (existing) {
        return { reservation: existing, created: false };
      }

      const reservedItems: ReservationItemDto[] = [];
      let totalAmountCents = 0;

      for (const { product, quantity } of lockedProducts) {
        product.reserve(quantity, now);
        await this.repository.saveProduct(product);

        if (product.isLowStock()) {
          lowStockProducts.push(product);
        }

        reservedItems.push({
          sku: product.sku,
          quantity,
          unitPriceCents: product.unitPriceCents,
        });
        totalAmountCents += product.unitPriceCents * quantity;
      }

      const reservationDto: StockReservationDto = {
        reservationId: generateId('res'),
        orderId: input.orderId,
        status: 'RESERVED',
        items: reservedItems,
        totalAmountCents,
        createdAt: now,
      };

      await this.repository.saveReservation(reservationDto);

      for (const item of reservedItems) {
        await this.repository.recordMovement({
          movementId: generateId('mov'),
          sku: item.sku,
          type: 'RESERVE',
          quantityDelta: -item.quantity,
          referenceId: reservationDto.reservationId,
          reason: `Reserva para pedido ${input.orderId}`,
          createdAt: now,
        });
      }

      return { reservation: reservationDto, created: true };
    });

    if (created) {
      await this.eventBus.publish({
        eventId: generateId('evt'),
        eventType: INVENTORY_EVENTS.STOCK_RESERVED,
        sourceModule: 'inventory',
        occurredAt: now,
        correlationId: ctx.correlationId,
        payload: {
          reservationId: reservation.reservationId,
          orderId: reservation.orderId,
          totalAmountCents: reservation.totalAmountCents,
          items: reservation.items,
        },
      });

      for (const product of lowStockProducts) {
        await this.publishLowStockAlert(product, ctx);
      }
    }

    return reservation;
  }

  async confirmReservation(
    reservationId: string,
    ctx: ExecutionContext,
  ): Promise<StockReservationDto> {
    const now = new Date().toISOString();
    const { updated, transitioned } = await this.repository.runInTransaction(async () => {
      const reservation = await this.repository.findReservationById(reservationId);
      if (!reservation) {
        throw new NotFoundError(`Reserva '${reservationId}' não encontrada.`);
      }
      if (reservation.status === 'CONFIRMED') {
        return { updated: reservation, transitioned: false };
      }
      if (reservation.status !== 'RESERVED') {
        throw new DomainRuleError(
          'INVALID_RESERVATION_TRANSITION',
          `Não é possível confirmar reserva no status '${reservation.status}'.`,
        );
      }

      for (const item of reservation.items) {
        const product = await this.repository.findProductBySku(item.sku);
        if (!product) {
          throw new NotFoundError(`Produto '${item.sku}' não encontrado.`);
        }
        product.confirmDeduction(item.quantity, now);
        await this.repository.saveProduct(product);
        await this.repository.recordMovement({
          movementId: generateId('mov'),
          sku: item.sku,
          type: 'DEDUCT',
          quantityDelta: 0,
          referenceId: reservationId,
          reason: `Baixa definitiva confirmada para pedido ${reservation.orderId}`,
          createdAt: now,
        });
      }
      await this.repository.updateReservationStatus(reservationId, 'CONFIRMED');

      return { updated: { ...reservation, status: 'CONFIRMED' as const }, transitioned: true };
    });

    if (transitioned) {
      await this.eventBus.publish({
        eventId: generateId('evt'),
        eventType: INVENTORY_EVENTS.STOCK_DEDUCTED,
        sourceModule: 'inventory',
        occurredAt: now,
        correlationId: ctx.correlationId,
        payload: {
          reservationId: updated.reservationId,
          orderId: updated.orderId,
          items: updated.items,
        },
      });
    }

    return updated;
  }

  async releaseReservation(
    reservationId: string,
    reason: string,
    ctx: ExecutionContext,
  ): Promise<StockReservationDto> {
    const now = new Date().toISOString();
    const { updated, transitioned } = await this.repository.runInTransaction(async () => {
      const reservation = await this.repository.findReservationById(reservationId);
      if (!reservation) {
        throw new NotFoundError(`Reserva '${reservationId}' não encontrada.`);
      }
      if (reservation.status === 'RELEASED') {
        return { updated: reservation, transitioned: false };
      }
      if (reservation.status !== 'RESERVED') {
        throw new DomainRuleError(
          'INVALID_RESERVATION_TRANSITION',
          `Não é possível estornar reserva no status '${reservation.status}'.`,
        );
      }

      for (const item of reservation.items) {
        const product = await this.repository.findProductBySku(item.sku);
        if (!product) {
          throw new NotFoundError(`Produto '${item.sku}' não encontrado.`);
        }
        product.releaseReservation(item.quantity, now);
        await this.repository.saveProduct(product);
        await this.repository.recordMovement({
          movementId: generateId('mov'),
          sku: item.sku,
          type: 'RELEASE',
          quantityDelta: item.quantity,
          referenceId: reservationId,
          reason: reason || `Estorno de reserva para pedido ${reservation.orderId}`,
          createdAt: now,
        });
      }
      await this.repository.updateReservationStatus(reservationId, 'RELEASED');

      return { updated: { ...reservation, status: 'RELEASED' as const }, transitioned: true };
    });

    if (transitioned) {
      await this.eventBus.publish({
        eventId: generateId('evt'),
        eventType: INVENTORY_EVENTS.STOCK_RELEASED,
        sourceModule: 'inventory',
        occurredAt: now,
        correlationId: ctx.correlationId,
        payload: {
          reservationId: updated.reservationId,
          orderId: updated.orderId,
          reason,
        },
      });
    }

    return updated;
  }

  async listMovements(
    sku: string,
    _ctx: ExecutionContext,
  ): Promise<ReadonlyArray<StockMovementDto>> {
    return this.repository.listMovementsBySku(sku.trim().toUpperCase());
  }

  private async publishLowStockAlert(product: Product, ctx: ExecutionContext): Promise<void> {
    const payload: LowStockAlertPayload = {
      sku: product.sku,
      name: product.name,
      availableQuantity: product.availableQuantity,
      lowStockThreshold: product.lowStockThreshold,
    };

    await this.eventBus.publish({
      eventId: generateId('evt'),
      eventType: INVENTORY_EVENTS.LOW_STOCK_ALERT,
      sourceModule: 'inventory',
      occurredAt: new Date().toISOString(),
      correlationId: ctx.correlationId,
      payload,
    });
  }
}
