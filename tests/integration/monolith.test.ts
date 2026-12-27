import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  createApplication,
  type RunningApplication,
} from '../../src/bootstrap/composition-root.ts';
import { buildAppConfig } from '../../src/bootstrap/config.ts';

import { generateId } from '../../src/shared/id.ts';

function isolatedSchema(prefix = 'test_mono'): string {
  return `${prefix}_${generateId('s')
    .replaceAll(/[^a-zA-Z0-9]/g, '_')
    .toLowerCase()}`;
}

async function httpJson<T>(
  url: string,
  method = 'GET',
  body?: unknown,
): Promise<{ status: number; data: T }> {
  const response = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return {
    status: response.status,
    data: (await response.json()) as T,
  };
}

describe('Integração: Modo Monólito Modular Unificado (ENABLED_MODULES=all)', () => {
  let app: RunningApplication | null = null;

  afterEach(async () => {
    if (app) {
      await app.stop();
      app = null;
    }
  });

  it('executa fluxo completo de checkout, compensação de saga, estorno e alerta de estoque baixo In-Process', async () => {
    app = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: isolatedSchema(),
        dropSchemaOnClose: true,
        enabledModules: 'all',
        instanceId: 'test-monolith',
        logSilent: true,
      }),
    );

    const { url } = await app.start();

    // 1. Verifica topologia 100% In-Process
    const topology = await httpJson<{
      mode: string;
      transportMap: Record<string, { mode: string }>;
    }>(`${url}/topology`);
    assert.equal(topology.status, 200);
    assert.equal(topology.data.mode, 'monolith');
    assert.equal(topology.data.transportMap.inventory.mode, 'in-process');
    assert.equal(topology.data.transportMap.finance.mode, 'in-process');
    assert.equal(topology.data.transportMap.orders.mode, 'in-process');

    // 2. Cadastra produto no Estoque
    const createdProduct = await httpJson<{ data: { sku: string; availableQuantity: number } }>(
      `${url}/api/inventory/products`,
      'POST',
      {
        sku: 'CADEIRA-ERGO',
        name: 'Cadeira Ergonômica',
        unitPriceCents: 150000,
        initialQuantity: 3,
        lowStockThreshold: 2,
      },
    );
    assert.equal(createdProduct.status, 201);
    assert.equal(createdProduct.data.data.availableQuantity, 3);

    // 3. Cria conta no Financeiro com saldo para 1 unidade (R$ 2.000,00)
    const createdAccount = await httpJson<{ data: { balanceCents: number } }>(
      `${url}/api/finance/accounts`,
      'POST',
      {
        customerId: 'cust_ana',
        holderName: 'Ana Paula',
        initialBalanceCents: 200000,
        creditLimitCents: 0,
      },
    );
    assert.equal(createdAccount.status, 201);

    // 4. Pedido #1 (1x CADEIRA-ERGO = R$ 1.500,00) -> CONFIRMED + dispara evento low_stock_alert (restam 2 <= threshold 2)
    const order1 = await httpJson<{
      data: { orderId: string; status: string; totalAmountCents: number; paymentId: string };
    }>(`${url}/api/orders`, 'POST', {
      customerId: 'cust_ana',
      items: [{ sku: 'CADEIRA-ERGO', quantity: 1 }],
    });
    assert.equal(order1.status, 201);
    assert.equal(order1.data.data.status, 'CONFIRMED');
    assert.equal(order1.data.data.totalAmountCents, 150000);
    assert.ok(order1.data.data.paymentId);

    // Verifica que evento assíncrono de estoque baixo foi recebido pelo módulo orders
    const alerts = await httpJson<{ data: Array<{ sku: string; availableQuantity: number }> }>(
      `${url}/api/orders/alerts/low-stock`,
    );
    assert.equal(alerts.data.data.length, 1);
    assert.equal(alerts.data.data[0].sku, 'CADEIRA-ERGO');
    assert.equal(alerts.data.data[0].availableQuantity, 2);

    // 5. Pedido #2 (1x CADEIRA-ERGO = R$ 1.500,00, mas saldo agora é R$ 500,00) -> CANCELLED com compensação de estoque
    const order2 = await httpJson<{
      data: { status: string; failureReason: string | null };
    }>(`${url}/api/orders`, 'POST', {
      customerId: 'cust_ana',
      items: [{ sku: 'CADEIRA-ERGO', quantity: 1 }],
    });
    assert.equal(order2.status, 200);
    assert.equal(order2.data.data.status, 'CANCELLED');
    assert.ok(order2.data.data.failureReason);

    // Confirma que a compensação devolveu a reserva ao estoque disponível (2 disponíveis, 0 reservados)
    const stockAfterDecline = await httpJson<{
      data: { availableQuantity: number; reservedQuantity: number };
    }>(`${url}/api/inventory/products/CADEIRA-ERGO`);
    assert.equal(stockAfterDecline.data.data.availableQuantity, 2);
    assert.equal(stockAfterDecline.data.data.reservedQuantity, 0);

    // 6. Cancela e estorna Pedido #1 -> devolve dinheiro ao Financeiro e item ao Estoque
    const refunded = await httpJson<{ data: { status: string } }>(
      `${url}/api/orders/${order1.data.data.orderId}/cancel`,
      'POST',
      { reason: 'Desistência do cliente' },
    );
    assert.equal(refunded.status, 200);
    assert.equal(refunded.data.data.status, 'REFUNDED');

    const finalStock = await httpJson<{ data: { availableQuantity: number } }>(
      `${url}/api/inventory/products/CADEIRA-ERGO`,
    );
    assert.equal(finalStock.data.data.availableQuantity, 3);

    const finalAccount = await httpJson<{ data: { balanceCents: number } }>(
      `${url}/api/finance/accounts/cust_ana`,
    );
    assert.equal(finalAccount.data.data.balanceCents, 200000);

    await fetch(`${url}/api/inventory/products/inexistente`);
    const metrics = await (await fetch(`${url}/metrics`)).text();
    assert.match(metrics, /erp_events_total{event="orders.created"} 2\n/);
    for (const event of [
      'orders.order_confirmed',
      'orders.order_cancelled',
      'orders.compensated',
      'finance.payment_declined',
      'finance.payment_approved',
      'finance.payment_refunded',
      'inventory.stock_released',
      'orders.order_refunded',
    ]) {
      assert.ok(metrics.includes(`erp_events_total{event="${event}"} 1\n`), event);
    }
    assert.ok(
      metrics.includes(
        'erp_request_errors_total{kind="http",operation="GET /api/inventory/products/:sku"} 1\n',
      ),
    );
    assert.doesNotMatch(metrics, /cust_ana|CADEIRA-ERGO|inexistente|kind="rpc"/);
  });
});
