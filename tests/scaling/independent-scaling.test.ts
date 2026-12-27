import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  createApplication,
  type RunningApplication,
} from '../../src/bootstrap/composition-root.ts';
import { buildAppConfig } from '../../src/bootstrap/config.ts';
import { generateId } from '../../src/shared/id.ts';

function isolatedSchema(prefix = 'test_scale'): string {
  return `${prefix}_${generateId('s')
    .replaceAll(/[^a-zA-Z0-9]/g, '_')
    .toLowerCase()}`;
}

async function httpJson<T>(
  url: string,
  method = 'GET',
  body?: unknown,
): Promise<{ status: number; data: T; headers: Headers }> {
  const response = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return {
    status: response.status,
    data: (await response.json()) as T,
    headers: response.headers,
  };
}

describe('Escalabilidade Independente por Domínio', () => {
  const apps: RunningApplication[] = [];

  afterEach(async () => {
    while (apps.length > 0) {
      const app = apps.pop();
      if (app) {
        await app.stop();
      }
    }
  });

  it('executa exatamente a mesma regra de negócio com 4 nós isolados (inventory, finance, orders, gateway) via HTTP RPC e eventos remotos', async () => {
    const schema = isolatedSchema('test_4nodes');
    // 1. Sobe nós independentes de Inventory e Finance (sem saber de Orders inicialmente)
    const ordersPlaceholderPort = 0;

    const financeApp = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: schema,
        dropSchemaOnClose: true,
        enabledModules: 'finance',
        instanceId: 'finance-scaled-1',
        logSilent: true,
      }),
    );
    apps.push(financeApp);
    const fin = await financeApp.start();

    // Sobe Orders apontando para Finance, e primeiro criamos Inventory depois de ter a URL de Orders?
    // Melhor: iniciamos Inventory sem peers e validamos o fluxo completo, e depois testamos
    // propagação remota de eventos configurando EVENT_PEER_URLS -> orders!
    const inventoryTempApp = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: schema,
        dropSchemaOnClose: true,
        enabledModules: 'inventory',
        instanceId: 'inventory-scaled-1',
        logSilent: true,
      }),
    );
    apps.push(inventoryTempApp);
    const inv = await inventoryTempApp.start();

    const ordersApp = createApplication(
      buildAppConfig({
        port: ordersPlaceholderPort,
        databaseSchema: schema,
        dropSchemaOnClose: true,
        enabledModules: 'orders',
        instanceId: 'orders-scaled-1',
        remoteUrls: {
          inventory: inv.url,
          finance: fin.url,
        },
        logSilent: true,
      }),
    );
    apps.push(ordersApp);
    const ord = await ordersApp.start();

    const gatewayApp = createApplication(
      buildAppConfig({
        port: 0,
        enabledModules: 'gateway',
        instanceId: 'gateway-edge',
        remoteUrls: {
          inventory: inv.url,
          finance: fin.url,
          orders: ord.url,
        },
        logSilent: true,
      }),
    );
    apps.push(gatewayApp);
    const gw = await gatewayApp.start();

    // Verifica que o nó `orders` usa HTTP RPC (e NÃO in-process) para inventory e finance
    const ordTopology = await httpJson<{
      mode: string;
      transportMap: Record<string, { mode: string; targetUrl?: string }>;
    }>(`${ord.url}/topology`);
    assert.equal(ordTopology.data.mode, 'scaled-domain');
    assert.equal(ordTopology.data.transportMap.inventory.mode, 'http-rpc');
    assert.equal(ordTopology.data.transportMap.finance.mode, 'http-rpc');
    assert.equal(ordTopology.data.transportMap.orders.mode, 'in-process');

    // Executa todo o fluxo comercial passando unicamente pelo API Gateway
    const prodRes = await httpJson<{ data: { sku: string } }>(
      `${gw.url}/api/inventory/products`,
      'POST',
      {
        sku: 'MONITOR-4K',
        name: 'Monitor 4K 27"',
        unitPriceCents: 220000,
        initialQuantity: 2,
        lowStockThreshold: 1,
      },
    );
    assert.equal(prodRes.status, 201);
    assert.equal(prodRes.headers.get('x-proxied-by'), 'modular-monolith-gateway');

    const accRes = await httpJson<{ data: { customerId: string } }>(
      `${gw.url}/api/finance/accounts`,
      'POST',
      {
        customerId: 'cust_carlos',
        holderName: 'Carlos Eduardo',
        initialBalanceCents: 250000,
        creditLimitCents: 0,
      },
    );
    assert.equal(accRes.status, 201);

    // Pedido #1 confirmado via HTTP RPC cross-process
    const order1 = await httpJson<{ data: { orderId: string; status: string } }>(
      `${gw.url}/api/orders`,
      'POST',
      {
        customerId: 'cust_carlos',
        items: [{ sku: 'MONITOR-4K', quantity: 1 }],
      },
    );
    assert.equal(order1.status, 201);
    assert.equal(order1.data.data.status, 'CONFIRMED');

    // Pedido #2 recusado no Finance -> compensação HTTP RPC libera reserva no Inventory
    const order2 = await httpJson<{ data: { status: string } }>(`${gw.url}/api/orders`, 'POST', {
      customerId: 'cust_carlos',
      items: [{ sku: 'MONITOR-4K', quantity: 1 }],
    });
    assert.equal(order2.status, 200);
    assert.equal(order2.data.data.status, 'CANCELLED');

    const stockCheck = await httpJson<{
      data: { availableQuantity: number; reservedQuantity: number };
    }>(`${inv.url}/api/inventory/products/MONITOR-4K`);
    assert.equal(stockCheck.data.data.availableQuantity, 1);
    assert.equal(stockCheck.data.data.reservedQuantity, 0);

    const balanceCheck = await httpJson<{ data: { balanceCents: number } }>(
      `${fin.url}/api/finance/accounts/cust_carlos`,
    );
    assert.equal(balanceCheck.data.data.balanceCents, 30000);

    const metrics = await (await fetch(`${ord.url}/metrics`)).text();
    const charge = 'kind="rpc",operation="orders → finance / charge-order"';
    assert.ok(metrics.includes(`erp_request_duration_seconds_count{${charge}} 2\n`));
    assert.ok(metrics.includes(`erp_request_errors_total{${charge}} 0\n`));
    assert.ok(metrics.includes('erp_events_total{event="orders.compensated"} 1\n'));
    assert.doesNotMatch(metrics, /finance.payment_declined|cust_carlos/);
    assert.equal((await fetch(`${gw.url}/metrics`)).status, 404);
  });

  it('suporta modo Híbrido: apenas o domínio Finance isolado em outro processo enquanto Inventory + Orders rodam juntos', async () => {
    const schema = isolatedSchema('test_hybrid');
    // Escala apenas Finance em processo dedicado (ex.: compliance / carga pesada de pagamentos)
    const financeApp = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: schema,
        dropSchemaOnClose: true,
        enabledModules: 'finance',
        instanceId: 'finance-dedicated-1',
        logSilent: true,
      }),
    );
    apps.push(financeApp);
    const fin = await financeApp.start();

    // Inventory + Orders continuam no mesmo processo (híbrido)
    const coreApp = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: schema,
        dropSchemaOnClose: true,
        enabledModules: ['inventory', 'orders'],
        instanceId: 'core-hybrid-1',
        remoteUrls: { finance: fin.url },
        logSilent: true,
      }),
    );
    apps.push(coreApp);
    const core = await coreApp.start();

    const topology = await httpJson<{
      mode: string;
      transportMap: Record<string, { mode: string }>;
    }>(`${core.url}/topology`);
    assert.equal(topology.data.mode, 'hybrid');
    assert.equal(topology.data.transportMap.inventory.mode, 'in-process');
    assert.equal(topology.data.transportMap.orders.mode, 'in-process');
    assert.equal(topology.data.transportMap.finance.mode, 'http-rpc');

    // Core também faz proxy transparente de /api/finance/* para o nó remoto Finance
    await httpJson(`${core.url}/api/inventory/products`, 'POST', {
      sku: 'HEADSET-BT',
      name: 'Headset Bluetooth',
      unitPriceCents: 30000,
      initialQuantity: 10,
    });
    await httpJson(`${core.url}/api/finance/accounts`, 'POST', {
      customerId: 'cust_hibrido',
      holderName: 'Cliente Híbrido',
      initialBalanceCents: 50000,
    });

    const order = await httpJson<{ data: { status: string; totalAmountCents: number } }>(
      `${core.url}/api/orders`,
      'POST',
      {
        customerId: 'cust_hibrido',
        items: [{ sku: 'HEADSET-BT', quantity: 1 }],
      },
    );
    assert.equal(order.status, 201);
    assert.equal(order.data.data.status, 'CONFIRMED');
    assert.equal(order.data.data.totalAmountCents, 30000);
  });

  it('permite múltiplas réplicas horizontais de um mesmo domínio (ex.: 2 réplicas de inventory no PostgreSQL) e propagação de eventos entre processos', async () => {
    const sharedSchema = isolatedSchema('test_replicas');

    // Sobe um nó orders apenas para receber eventos via /_internal/events
    const financeDummy = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: sharedSchema,
        dropSchemaOnClose: true,
        enabledModules: 'finance',
        instanceId: 'fin-1',
        logSilent: true,
      }),
    );
    apps.push(financeDummy);
    const fin = await financeDummy.start();

    const invReplica1 = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: sharedSchema,
        dropSchemaOnClose: true,
        enabledModules: 'inventory',
        instanceId: 'inventory-replica-1',
        logSilent: true,
      }),
    );
    apps.push(invReplica1);
    const r1 = await invReplica1.start();

    const ordersNode = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: sharedSchema,
        dropSchemaOnClose: true,
        enabledModules: 'orders',
        instanceId: 'orders-listener-1',
        remoteUrls: { inventory: r1.url, finance: fin.url },
        logSilent: true,
      }),
    );
    apps.push(ordersNode);
    const ord = await ordersNode.start();

    // Segunda réplica horizontal de Inventory apontando para o mesmo banco PostgreSQL do domínio Inventory
    // e propagando eventos para o nó remoto Orders
    const invReplica2 = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: sharedSchema,
        dropSchemaOnClose: false,
        enabledModules: 'inventory',
        instanceId: 'inventory-replica-2',
        eventPeerUrls: [ord.url],
        logSilent: true,
      }),
    );
    apps.push(invReplica2);
    const r2 = await invReplica2.start();

    // Escreve na réplica 1
    const created = await httpJson(`${r1.url}/api/inventory/products`, 'POST', {
      sku: 'SSD-1TB',
      name: 'SSD NVMe 1TB',
      unitPriceCents: 45000,
      initialQuantity: 5,
      lowStockThreshold: 3,
    });
    assert.equal(created.status, 201);
    assert.equal(created.headers.get('x-instance-id'), 'inventory-replica-1');

    // Lê e ajusta na réplica 2 (compartilham somente o banco do domínio inventory!)
    const adjusted = await httpJson<{ data: { availableQuantity: number } }>(
      `${r2.url}/api/inventory/products/SSD-1TB/adjust`,
      'POST',
      { delta: -3, reason: 'Saída promocional na réplica 2' },
    );
    assert.equal(adjusted.status, 200);
    assert.equal(adjusted.headers.get('x-instance-id'), 'inventory-replica-2');
    assert.equal(adjusted.data.data.availableQuantity, 2);

    // Verifica que o evento `inventory.low_stock_alert` publicado na réplica 2 chegou via HTTP no nó remoto Orders!
    const alerts = await httpJson<{ data: Array<{ sku: string; availableQuantity: number }> }>(
      `${ord.url}/api/orders/alerts/low-stock`,
    );
    assert.equal(alerts.data.data.length, 1);
    assert.equal(alerts.data.data[0].sku, 'SSD-1TB');
    assert.equal(alerts.data.data[0].availableQuantity, 2);
  });
});
