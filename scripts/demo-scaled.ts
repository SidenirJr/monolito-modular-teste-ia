import { createApplication } from '../src/bootstrap/composition-root.ts';
import { buildAppConfig } from '../src/bootstrap/config.ts';
import { generateId } from '../src/shared/id.ts';

async function request(url: string, method = 'GET', body?: unknown): Promise<unknown> {
  const response = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return response.json();
}

async function run(): Promise<void> {
  console.log(
    '\n=== DEMO 2: DOMÍNIOS ESCALADOS INDEPENDENTEMENTE (4 instâncias separadas, HTTP RPC + Eventos) ===\n',
  );

  const schema = `demo_scaled_${generateId('s')
    .replaceAll(/[^a-zA-Z0-9]/g, '_')
    .toLowerCase()}`;
  const inventoryApp = createApplication(
    buildAppConfig({
      port: 0,
      databaseSchema: schema,
      dropSchemaOnClose: true,
      enabledModules: 'inventory',
      instanceId: 'inventory-node-1',
      logSilent: true,
    }),
  );
  const financeApp = createApplication(
    buildAppConfig({
      port: 0,
      databaseSchema: schema,
      dropSchemaOnClose: true,
      enabledModules: 'finance',
      instanceId: 'finance-node-1',
      logSilent: true,
    }),
  );

  const invServer = await inventoryApp.start();
  const finServer = await financeApp.start();

  const ordersApp = createApplication(
    buildAppConfig({
      port: 0,
      databaseSchema: schema,
      dropSchemaOnClose: true,
      enabledModules: 'orders',
      instanceId: 'orders-node-1',
      remoteUrls: {
        inventory: invServer.url,
        finance: finServer.url,
      },
      logSilent: true,
    }),
  );
  const ordServer = await ordersApp.start();

  const gatewayApp = createApplication(
    buildAppConfig({
      port: 0,
      enabledModules: 'gateway',
      instanceId: 'gateway-edge-1',
      remoteUrls: {
        inventory: invServer.url,
        finance: finServer.url,
        orders: ordServer.url,
      },
      logSilent: true,
    }),
  );
  const gwServer = await gatewayApp.start();

  try {
    console.log('Instâncias ativas:');
    console.log(`  - Gateway   : ${gwServer.url}`);
    console.log(`  - Inventory : ${invServer.url}`);
    console.log(`  - Finance   : ${finServer.url}`);
    console.log(`  - Orders    : ${ordServer.url}`);

    console.log('\n1. Topologia do nó Orders (observe http-rpc para inventory e finance):');
    console.log(JSON.stringify(await request(`${ordServer.url}/topology`), null, 2));

    console.log('\n2. Cadastrando produto via Gateway (/api/inventory/products)...');
    console.log(
      JSON.stringify(
        await request(`${gwServer.url}/api/inventory/products`, 'POST', {
          sku: 'TECLADO-MEC',
          name: 'Teclado Mecânico RGB',
          unitPriceCents: 45000,
          initialQuantity: 3,
          lowStockThreshold: 2,
        }),
        null,
        2,
      ),
    );

    console.log('\n3. Criando conta financeira via Gateway (/api/finance/accounts)...');
    console.log(
      JSON.stringify(
        await request(`${gwServer.url}/api/finance/accounts`, 'POST', {
          customerId: 'cust_joao',
          holderName: 'João Souza',
          initialBalanceCents: 100000,
          creditLimitCents: 20000,
        }),
        null,
        2,
      ),
    );

    console.log(
      '\n4. Criando pedido via Gateway (/api/orders -> Orders chama Inventory e Finance via HTTP RPC)...',
    );
    console.log(
      JSON.stringify(
        await request(`${gwServer.url}/api/orders`, 'POST', {
          customerId: 'cust_joao',
          items: [{ sku: 'TECLADO-MEC', quantity: 2 }],
        }),
        null,
        2,
      ),
    );

    console.log('\n5. Consultando saldo de estoque no nó Inventory (deve restar 1 unidade):');
    console.log(
      JSON.stringify(await request(`${gwServer.url}/api/inventory/products/TECLADO-MEC`), null, 2),
    );

    console.log(
      '\n6. Consultando saldo financeiro no nó Finance (100000 - 90000 = 10000 centavos):',
    );
    console.log(
      JSON.stringify(await request(`${gwServer.url}/api/finance/accounts/cust_joao`), null, 2),
    );
  } finally {
    await gatewayApp.stop();
    await ordersApp.stop();
    await financeApp.stop();
    await inventoryApp.stop();
  }
}

await run();
