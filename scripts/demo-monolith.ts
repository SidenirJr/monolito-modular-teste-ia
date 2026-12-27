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
    '\n=== DEMO 1: MONÓLITO MODULAR UNIFICADO (1 processo, comunicação In-Process) ===\n',
  );

  const schema = `demo_mono_${generateId('s')
    .replaceAll(/[^a-zA-Z0-9]/g, '_')
    .toLowerCase()}`;
  const app = createApplication(
    buildAppConfig({
      port: 0,
      databaseSchema: schema,
      dropSchemaOnClose: true,
      enabledModules: 'all',
      instanceId: 'demo-monolith-1',
      logSilent: true,
    }),
  );

  const { url } = await app.start();
  try {
    const topology = await request(`${url}/topology`);
    console.log('1. Topologia ativa:', JSON.stringify(topology, null, 2));

    console.log('\n2. Cadastrando produto no Estoque (SKU: NOTEBOOK-PRO)...');
    console.log(
      JSON.stringify(
        await request(`${url}/api/inventory/products`, 'POST', {
          sku: 'NOTEBOOK-PRO',
          name: 'Notebook Pro 16"',
          unitPriceCents: 850000,
          initialQuantity: 5,
          lowStockThreshold: 3,
        }),
        null,
        2,
      ),
    );

    console.log('\n3. Criando conta Financeira para cliente cust_maria (saldo R$ 10.000,00)...');
    console.log(
      JSON.stringify(
        await request(`${url}/api/finance/accounts`, 'POST', {
          customerId: 'cust_maria',
          holderName: 'Maria Silva',
          initialBalanceCents: 1000000,
          creditLimitCents: 0,
        }),
        null,
        2,
      ),
    );

    console.log('\n4. Criando Pedido #1 (1x NOTEBOOK-PRO = R$ 8.500,00) -> Deve CONFIRMAR...');
    console.log(
      JSON.stringify(
        await request(`${url}/api/orders`, 'POST', {
          customerId: 'cust_maria',
          items: [{ sku: 'NOTEBOOK-PRO', quantity: 1 }],
        }),
        null,
        2,
      ),
    );

    console.log(
      '\n5. Criando Pedido #2 (1x NOTEBOOK-PRO = R$ 8.500,00) -> Saldo insuficiente -> Saga COMPENSA e estorna estoque...',
    );
    console.log(
      JSON.stringify(
        await request(`${url}/api/orders`, 'POST', {
          customerId: 'cust_maria',
          items: [{ sku: 'NOTEBOOK-PRO', quantity: 1 }],
        }),
        null,
        2,
      ),
    );

    console.log('\n6. Estado final do Estoque (deve ter 4 disponíveis e 0 reservados):');
    console.log(
      JSON.stringify(await request(`${url}/api/inventory/products/NOTEBOOK-PRO`), null, 2),
    );

    console.log('\n7. Extrato Financeiro final de cust_maria:');
    console.log(
      JSON.stringify(await request(`${url}/api/finance/accounts/cust_maria/ledger`), null, 2),
    );
  } finally {
    await app.stop();
  }
}

await run();
