import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  createApplication,
  type RunningApplication,
} from '../../src/bootstrap/composition-root.ts';
import { buildAppConfig } from '../../src/bootstrap/config.ts';
import { generateId } from '../../src/shared/id.ts';

function isolatedSchema(prefix = 'test_saga'): string {
  return `${prefix}_${generateId('s')
    .replaceAll(/[^a-zA-Z0-9]/g, '_')
    .toLowerCase()}`;
}

async function api<T>(
  url: string,
  method = 'GET',
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: T; headers: Headers }> {
  const res = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as T, headers: res.headers };
}

describe('Integração Cross-Module: Saga de Pedidos, Compensação e Contratos HTTP', () => {
  let app: RunningApplication | null = null;

  afterEach(async () => {
    if (app) {
      await app.stop();
      app = null;
    }
  });

  it('agrega SKUs repetidos no mesmo pedido, calcula total oficial pelo Estoque e propaga x-correlation-id', async () => {
    app = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: isolatedSchema(),
        dropSchemaOnClose: true,
        enabledModules: 'all',
        logSilent: true,
      }),
    );
    const { url } = await app.start();

    await api(`${url}/api/inventory/products`, 'POST', {
      sku: 'CABO-USBC',
      name: 'Cabo USB-C 2m',
      unitPriceCents: 4500,
      initialQuantity: 10,
    });
    await api(`${url}/api/inventory/products`, 'POST', {
      sku: 'CARREGADOR-65W',
      name: 'Carregador GaN 65W',
      unitPriceCents: 18000,
      initialQuantity: 5,
    });
    await api(`${url}/api/finance/accounts`, 'POST', {
      customerId: 'cust_multi',
      holderName: 'Fernanda Dias',
      initialBalanceCents: 50000,
    });

    const correlationId = 'corr_saga_trace_999';
    const orderRes = await api<{
      data: {
        orderId: string;
        status: string;
        totalAmountCents: number;
        items: Array<{ sku: string; quantity: number; unitPriceCents: number }>;
      };
    }>(
      `${url}/api/orders`,
      'POST',
      {
        customerId: 'cust_multi',
        items: [
          { sku: 'cabo-usbc', quantity: 2 },
          { sku: 'CABO-USBC', quantity: 1 }, // agregado = 3x 4500 = 13500
          { sku: 'CARREGADOR-65W', quantity: 1 }, // 1x 18000 = 18000 -> total 31500
        ],
      },
      { 'x-correlation-id': correlationId },
    );

    assert.equal(orderRes.status, 201);
    assert.equal(orderRes.headers.get('x-correlation-id'), correlationId);
    assert.equal(orderRes.body.data.status, 'CONFIRMED');
    assert.equal(orderRes.body.data.totalAmountCents, 31500);

    // Todos os eventos publicados nessa compra devem compartilhar o mesmo correlationId
    const correlatedEvents = app.eventBus
      .getPublishedEvents()
      .filter((e) => e.correlationId === correlationId);
    assert.ok(correlatedEvents.length >= 4);

    // Estoque atualizado corretamente (10 - 3 = 7 e 5 - 1 = 4)
    const cabo = await api<{ data: { availableQuantity: number } }>(
      `${url}/api/inventory/products/CABO-USBC`,
    );
    const carregador = await api<{ data: { availableQuantity: number } }>(
      `${url}/api/inventory/products/CARREGADOR-65W`,
    );
    assert.equal(cabo.body.data.availableQuantity, 7);
    assert.equal(carregador.body.data.availableQuantity, 4);
  });

  it('compensa automaticamente a reserva de estoque quando a conta do cliente não existe no Financeiro (erro 404)', async () => {
    app = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: isolatedSchema(),
        dropSchemaOnClose: true,
        enabledModules: 'all',
        logSilent: true,
      }),
    );
    const { url } = await app.start();

    await api(`${url}/api/inventory/products`, 'POST', {
      sku: 'WEBCAM-HD',
      name: 'Webcam Full HD',
      unitPriceCents: 25000,
      initialQuantity: 4,
    });

    // Cliente não possui conta financeira -> Finance lança NotFoundError (404)
    // A Saga DEVE liberar a reserva de estoque antes de propagar o erro!
    const failedOrder = await api<{ error: { code: string } }>(`${url}/api/orders`, 'POST', {
      customerId: 'cust_sem_conta',
      items: [{ sku: 'WEBCAM-HD', quantity: 2 }],
    });
    assert.equal(failedOrder.status, 404);
    assert.equal(failedOrder.body.error.code, 'NOT_FOUND');

    // Estoque deve permanecer 100% intacto (4 disponíveis, 0 reservados)
    const product = await api<{ data: { availableQuantity: number; reservedQuantity: number } }>(
      `${url}/api/inventory/products/WEBCAM-HD`,
    );
    assert.equal(product.body.data.availableQuantity, 4);
    assert.equal(product.body.data.reservedQuantity, 0);

    // Pedido registrado como CANCELLED com motivo registrado
    const orders = await api<{ data: Array<{ status: string; failureReason: string }> }>(
      `${url}/api/orders`,
    );
    assert.equal(orders.body.data.length, 1);
    assert.equal(orders.body.data[0].status, 'CANCELLED');
    assert.match(orders.body.data[0].failureReason, /Conta financeira não encontrada/);
  });

  it('valida payload malformado (400), JSON inválido (400) e impede cancelar pedido já cancelado/estornado (422)', async () => {
    app = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: isolatedSchema(),
        dropSchemaOnClose: true,
        enabledModules: 'all',
        logSilent: true,
      }),
    );
    const { url } = await app.start();

    // JSON inválido -> 400 VALIDATION_ERROR
    const invalidJsonRes = await fetch(`${url}/api/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(invalidJsonRes.status, 400);

    // Lista de itens vazia -> 400
    const emptyItems = await api<{ error: { code: string } }>(`${url}/api/orders`, 'POST', {
      customerId: 'cust_val',
      items: [],
    });
    assert.equal(emptyItems.status, 400);
    assert.equal(emptyItems.body.error.code, 'VALIDATION_ERROR');

    // Cria pedido confirmado, estorna uma vez e valida que segunda tentativa retorna 422
    await api(`${url}/api/inventory/products`, 'POST', {
      sku: 'HUB-USB',
      name: 'Hub USB 4 portas',
      unitPriceCents: 9000,
      initialQuantity: 5,
    });
    await api(`${url}/api/finance/accounts`, 'POST', {
      customerId: 'cust_cancel_check',
      holderName: 'Lucas Martins',
      initialBalanceCents: 20000,
    });

    const created = await api<{ data: { orderId: string } }>(`${url}/api/orders`, 'POST', {
      customerId: 'cust_cancel_check',
      items: [{ sku: 'HUB-USB', quantity: 1 }],
    });
    const orderId = created.body.data.orderId;

    const firstCancel = await api(`${url}/api/orders/${orderId}/cancel`, 'POST', {
      reason: 'Primeiro estorno',
    });
    assert.equal(firstCancel.status, 200);

    const secondCancel = await api<{ error: { code: string } }>(
      `${url}/api/orders/${orderId}/cancel`,
      'POST',
      { reason: 'Segundo estorno indevido' },
    );
    assert.equal(secondCancel.status, 422);
    assert.equal(secondCancel.body.error.code, 'INVALID_ORDER_TRANSITION');
  });
});
