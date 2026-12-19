import type { HttpRouter } from '../../../platform/http/router.ts';
import { NotFoundError, ValidationError } from '../../../shared/errors.ts';
import type { OrdersContract, PlaceOrderInput } from '../public/contract.ts';

export function registerOrdersHttpRoutes(router: HttpRouter, service: OrdersContract): void {
  router.get('/api/orders', async (req) => {
    const orders = await service.listOrders({ correlationId: req.correlationId });
    return { status: 200, body: { data: orders } };
  });

  router.post('/api/orders', async (req) => {
    const body = req.body as Partial<PlaceOrderInput>;
    if (typeof body.customerId !== 'string' || !Array.isArray(body.items)) {
      throw new ValidationError('Campos obrigatórios: customerId (string) e items (array).');
    }

    const order = await service.placeOrder(
      {
        customerId: body.customerId,
        items: body.items,
      },
      { correlationId: req.correlationId },
    );

    const status = order.status === 'CONFIRMED' ? 201 : 200;
    return { status, body: { data: order } };
  });

  router.get('/api/orders/:orderId', async (req) => {
    const order = await service.getOrder(req.params.orderId, {
      correlationId: req.correlationId,
    });
    if (!order) {
      throw new NotFoundError(`Pedido '${req.params.orderId}' não encontrado.`);
    }
    return { status: 200, body: { data: order } };
  });

  router.post('/api/orders/:orderId/cancel', async (req) => {
    const body = req.body as { reason?: string };
    const cancelled = await service.cancelOrder(
      req.params.orderId,
      body.reason ?? 'Cancelamento solicitado via API',
      { correlationId: req.correlationId },
    );
    return { status: 200, body: { data: cancelled } };
  });
}

export function registerOrdersInternalRoutes(router: HttpRouter, service: OrdersContract): void {
  router.post('/_internal/orders/place-order', async (req) => ({
    status: 200,
    body: await service.placeOrder(req.body as PlaceOrderInput, {
      correlationId: req.correlationId,
    }),
  }));

  router.post('/_internal/orders/get-order', async (req) => {
    const { orderId } = req.body as { orderId: string };
    return {
      status: 200,
      body: await service.getOrder(orderId, { correlationId: req.correlationId }),
    };
  });

  router.post('/_internal/orders/list-orders', async (req) => ({
    status: 200,
    body: await service.listOrders({ correlationId: req.correlationId }),
  }));

  router.post('/_internal/orders/cancel-order', async (req) => {
    const { orderId, reason } = req.body as { orderId: string; reason: string };
    return {
      status: 200,
      body: await service.cancelOrder(orderId, reason, { correlationId: req.correlationId }),
    };
  });
}
