import type { EventBus } from '../../../platform/events/event-bus.ts';
import type { Logger } from '../../../platform/logger.ts';
import { NotFoundError } from '../../../shared/errors.ts';
import { generateId } from '../../../shared/id.ts';
import type { ExecutionContext } from '../../../shared/types.ts';
import type { FinanceContract, PaymentDto } from '../../finance/public/contract.ts';
import type { InventoryContract, StockReservationDto } from '../../inventory/public/contract.ts';
import { Order } from '../domain/order.ts';
import {
  ORDERS_EVENTS,
  type OrderDto,
  type OrdersContract,
  type PlaceOrderInput,
} from '../public/contract.ts';
import type { OrdersRepository } from './repository.ts';

/**
 * Orquestrador do fluxo de Pedidos (Saga de Checkout).
 *
 * TRANSPARÊNCIA DE LOCALIZAÇÃO:
 * Este serviço depende EXCLUSIVAMENTE dos contratos públicos `InventoryContract`
 * e `FinanceContract`. Ele NÃO sabe se está chamando os outros módulos em memória
 * (Monólito Unificado) ou via HTTP RPC (Domínios Escalados Independentemente).
 */
export class OrdersService implements OrdersContract {
  private readonly repository: OrdersRepository;
  private readonly inventory: InventoryContract;
  private readonly finance: FinanceContract;
  private readonly eventBus: EventBus;
  private readonly logger: Logger;

  private readonly onOrderCreated?: () => void;
  private readonly onCompensation?: () => void;

  constructor(deps: {
    onOrderCreated?: () => void;
    onCompensation?: () => void;
    repository: OrdersRepository;
    inventory: InventoryContract;
    finance: FinanceContract;
    eventBus: EventBus;
    logger: Logger;
  }) {
    this.onOrderCreated = deps.onOrderCreated;
    this.onCompensation = deps.onCompensation;
    this.repository = deps.repository;
    this.inventory = deps.inventory;
    this.finance = deps.finance;
    this.eventBus = deps.eventBus;
    this.logger = deps.logger.child({ module: 'orders', component: 'orders-service' });
  }

  async placeOrder(input: PlaceOrderInput, ctx: ExecutionContext): Promise<OrderDto> {
    const order = Order.createPending(input);
    await this.repository.save(order);

    this.onOrderCreated?.();

    // Passo 1 da Saga: Reservar itens no domínio de Estoque
    let reservation: StockReservationDto;
    try {
      reservation = await this.inventory.reserveStock(
        {
          orderId: order.orderId,
          items: order.items.map((item) => ({ sku: item.sku, quantity: item.quantity })),
        },
        ctx,
      );
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Falha ao reservar estoque';
      order.markCancelled(reason);
      await this.repository.save(order);
      await this.publishOrderCancelled(order, reason, ctx);
      throw error;
    }

    order.attachReservation(
      reservation.reservationId,
      reservation.items,
      reservation.totalAmountCents,
    );
    await this.repository.save(order);

    // Passo 2 da Saga: Cobrar pagamento no domínio Financeiro
    let payment: PaymentDto;
    try {
      payment = await this.finance.chargeOrder(
        {
          orderId: order.orderId,
          customerId: order.customerId,
          amountCents: reservation.totalAmountCents,
          description: `Pedido ${order.orderId}`,
        },
        ctx,
      );
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Erro inesperado no pagamento';
      this.logger.warn('Falha técnica na cobrança; executando compensação de estoque', {
        orderId: order.orderId,
        reservationId: reservation.reservationId,
        correlationId: ctx.correlationId,
        reason,
      });
      await this.inventory.releaseReservation(
        reservation.reservationId,
        `Compensação por erro financeiro: ${reason}`,
        ctx,
      );
      this.onCompensation?.();
      order.markCancelled(reason);
      await this.repository.save(order);
      await this.publishOrderCancelled(order, reason, ctx);
      throw error;
    }

    // Passo 3A (Compensação): Pagamento recusado -> estornar reserva no Estoque
    if (payment.status !== 'APPROVED') {
      const reason = payment.failureReason ?? 'Pagamento recusado pelo domínio financeiro';
      this.logger.info('Pagamento recusado; liberando reserva de estoque (Saga Compensação)', {
        orderId: order.orderId,
        paymentId: payment.paymentId,
        reservationId: reservation.reservationId,
        correlationId: ctx.correlationId,
      });

      await this.inventory.releaseReservation(
        reservation.reservationId,
        `Compensação: ${reason}`,
        ctx,
      );
      this.onCompensation?.();
      order.markCancelled(reason, payment.paymentId);
      await this.repository.save(order);
      await this.publishOrderCancelled(order, reason, ctx);
      return order.toDto();
    }

    // Passo 3B (Sucesso): Confirmar baixa definitiva no Estoque e confirmar pedido
    await this.inventory.confirmReservation(reservation.reservationId, ctx);
    order.markConfirmed(payment.paymentId);
    await this.repository.save(order);

    await this.eventBus.publish({
      eventId: generateId('evt'),
      eventType: ORDERS_EVENTS.ORDER_CONFIRMED,
      sourceModule: 'orders',
      occurredAt: new Date().toISOString(),
      correlationId: ctx.correlationId,
      payload: {
        orderId: order.orderId,
        customerId: order.customerId,
        totalAmountCents: reservation.totalAmountCents,
        paymentId: payment.paymentId,
        reservationId: reservation.reservationId,
      },
    });

    return order.toDto();
  }

  async getOrder(orderId: string, _ctx: ExecutionContext): Promise<OrderDto | null> {
    const order = await this.repository.findById(orderId);
    return order ? order.toDto() : null;
  }

  async listOrders(_ctx: ExecutionContext): Promise<ReadonlyArray<OrderDto>> {
    const orders = await this.repository.listAll();
    return orders.map((order) => order.toDto());
  }

  async cancelOrder(orderId: string, reason: string, ctx: ExecutionContext): Promise<OrderDto> {
    const order = await this.repository.findById(orderId);
    if (!order) {
      throw new NotFoundError(`Pedido '${orderId}' não encontrado.`);
    }

    // Valida transição de domínio antes de disparar efeitos colaterais
    const paymentId = order.paymentId;
    order.markRefunded(reason || 'Cancelamento solicitado');

    if (paymentId) {
      await this.finance.refundPayment(paymentId, reason || `Estorno do pedido ${orderId}`, ctx);
    }

    for (const item of order.items) {
      await this.inventory.adjustStock(
        {
          sku: item.sku,
          delta: item.quantity,
          reason: `Devolução de estoque por cancelamento do pedido ${orderId}`,
        },
        ctx,
      );
    }

    await this.repository.save(order);

    await this.eventBus.publish({
      eventId: generateId('evt'),
      eventType: ORDERS_EVENTS.ORDER_REFUNDED,
      sourceModule: 'orders',
      occurredAt: new Date().toISOString(),
      correlationId: ctx.correlationId,
      payload: {
        orderId: order.orderId,
        customerId: order.customerId,
        paymentId,
        reason,
      },
    });

    return order.toDto();
  }

  private async publishOrderCancelled(
    order: Order,
    reason: string,
    ctx: ExecutionContext,
  ): Promise<void> {
    await this.eventBus.publish({
      eventId: generateId('evt'),
      eventType: ORDERS_EVENTS.ORDER_CANCELLED,
      sourceModule: 'orders',
      occurredAt: new Date().toISOString(),
      correlationId: ctx.correlationId,
      payload: {
        orderId: order.orderId,
        customerId: order.customerId,
        reason,
      },
    });
  }
}
