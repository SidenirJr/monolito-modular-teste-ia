import type { HttpRouter } from '../../../platform/http/router.ts';
import { NotFoundError, ValidationError } from '../../../shared/errors.ts';
import type {
  AdjustStockInput,
  CreateProductInput,
  InventoryContract,
  ReserveStockInput,
} from '../public/contract.ts';

export function registerInventoryHttpRoutes(router: HttpRouter, service: InventoryContract): void {
  router.get('/api/inventory/products', async (req) => {
    const products = await service.listProducts({ correlationId: req.correlationId });
    return { status: 200, body: { data: products } };
  });

  router.post('/api/inventory/products', async (req) => {
    const input = req.body as Partial<CreateProductInput>;
    if (
      typeof input.sku !== 'string' ||
      typeof input.name !== 'string' ||
      typeof input.unitPriceCents !== 'number' ||
      typeof input.initialQuantity !== 'number'
    ) {
      throw new ValidationError(
        'Campos obrigatórios: sku (string), name (string), unitPriceCents (number), initialQuantity (number).',
      );
    }

    const product = await service.createProduct(
      {
        sku: input.sku,
        name: input.name,
        unitPriceCents: input.unitPriceCents,
        initialQuantity: input.initialQuantity,
        lowStockThreshold: input.lowStockThreshold,
      },
      { correlationId: req.correlationId },
    );

    return { status: 201, body: { data: product } };
  });

  router.get('/api/inventory/products/:sku', async (req) => {
    const product = await service.getProduct(req.params.sku, {
      correlationId: req.correlationId,
    });
    if (!product) {
      throw new NotFoundError(`Produto '${req.params.sku}' não encontrado.`);
    }
    return { status: 200, body: { data: product } };
  });

  router.post('/api/inventory/products/:sku/adjust', async (req) => {
    const body = req.body as Partial<AdjustStockInput>;
    if (typeof body.delta !== 'number') {
      throw new ValidationError('Campo obrigatório: delta (number).');
    }

    const updated = await service.adjustStock(
      {
        sku: req.params.sku,
        delta: body.delta,
        reason: body.reason ?? 'Ajuste via API',
      },
      { correlationId: req.correlationId },
    );

    return { status: 200, body: { data: updated } };
  });

  router.get('/api/inventory/products/:sku/movements', async (req) => {
    const movements = await service.listMovements(req.params.sku, {
      correlationId: req.correlationId,
    });
    return { status: 200, body: { data: movements } };
  });
}

/**
 * Rotas RPC internas utilizadas quando o módulo `inventory` roda em um processo
 * isolado e recebe chamadas remotas de outros domínios (ex.: `orders`).
 */
export function registerInventoryInternalRoutes(
  router: HttpRouter,
  service: InventoryContract,
): void {
  router.post('/_internal/inventory/create-product', async (req) => ({
    status: 200,
    body: await service.createProduct(req.body as CreateProductInput, {
      correlationId: req.correlationId,
    }),
  }));

  router.post('/_internal/inventory/get-product', async (req) => {
    const { sku } = req.body as { sku: string };
    return {
      status: 200,
      body: await service.getProduct(sku, { correlationId: req.correlationId }),
    };
  });

  router.post('/_internal/inventory/list-products', async (req) => ({
    status: 200,
    body: await service.listProducts({ correlationId: req.correlationId }),
  }));

  router.post('/_internal/inventory/adjust-stock', async (req) => ({
    status: 200,
    body: await service.adjustStock(req.body as AdjustStockInput, {
      correlationId: req.correlationId,
    }),
  }));

  router.post('/_internal/inventory/reserve-stock', async (req) => ({
    status: 200,
    body: await service.reserveStock(req.body as ReserveStockInput, {
      correlationId: req.correlationId,
    }),
  }));

  router.post('/_internal/inventory/confirm-reservation', async (req) => {
    const { reservationId } = req.body as { reservationId: string };
    return {
      status: 200,
      body: await service.confirmReservation(reservationId, {
        correlationId: req.correlationId,
      }),
    };
  });

  router.post('/_internal/inventory/release-reservation', async (req) => {
    const { reservationId, reason } = req.body as { reservationId: string; reason: string };
    return {
      status: 200,
      body: await service.releaseReservation(reservationId, reason, {
        correlationId: req.correlationId,
      }),
    };
  });

  router.post('/_internal/inventory/list-movements', async (req) => {
    const { sku } = req.body as { sku: string };
    return {
      status: 200,
      body: await service.listMovements(sku, { correlationId: req.correlationId }),
    };
  });
}
