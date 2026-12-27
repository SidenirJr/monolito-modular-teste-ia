import { expect, test } from '@playwright/test';
import {
  createApplication,
  type RunningApplication,
} from '../../src/bootstrap/composition-root.ts';
import { buildAppConfig } from '../../src/bootstrap/config.ts';
import { generateId } from '../../src/shared/id.ts';

function isolatedSchema(prefix = 'test_e2e'): string {
  return `${prefix}_${generateId('s')
    .replaceAll(/[^a-zA-Z0-9]/g, '_')
    .toLowerCase()}`;
}

test.describe('E2E Browser — Topologias Escaladas Independentemente (Gateway + HTTP RPC)', () => {
  const runningApps: RunningApplication[] = [];

  test.afterEach(async () => {
    while (runningApps.length > 0) {
      const app = runningApps.pop();
      if (app) {
        await app.stop();
      }
    }
  });

  test('executa fluxo completo no navegador através de 4 nós isolados (Gateway + Inventory + Finance + Orders)', async ({
    page,
  }) => {
    const schema = isolatedSchema('e2e_scaled');
    const financeApp = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: schema,
        dropSchemaOnClose: true,
        enabledModules: 'finance',
        instanceId: 'e2e-finance-1',
        logSilent: true,
      }),
    );
    runningApps.push(financeApp);
    const fin = await financeApp.start();

    const inventoryApp = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: schema,
        dropSchemaOnClose: true,
        enabledModules: 'inventory',
        instanceId: 'e2e-inventory-1',
        logSilent: true,
      }),
    );
    runningApps.push(inventoryApp);
    const inv = await inventoryApp.start();

    const ordersApp = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: schema,
        dropSchemaOnClose: true,
        enabledModules: 'orders',
        instanceId: 'e2e-orders-1',
        remoteUrls: { inventory: inv.url, finance: fin.url },
        logSilent: true,
      }),
    );
    runningApps.push(ordersApp);
    const ord = await ordersApp.start();

    const gatewayApp = createApplication(
      buildAppConfig({
        port: 0,
        enabledModules: 'gateway',
        instanceId: 'e2e-gateway-edge',
        remoteUrls: { inventory: inv.url, finance: fin.url, orders: ord.url },
        logSilent: true,
      }),
    );
    runningApps.push(gatewayApp);
    const gw = await gatewayApp.start();

    // Abre o navegador diretamente no API Gateway do cluster escalado
    await page.goto(gw.url);

    await expect(page.getByTestId('deployment-mode')).toContainText('modo: gateway');
    await expect(page.getByTestId('transport-summary')).toContainText('inventory=http-rpc');
    await expect(page.getByTestId('transport-summary')).toContainText('finance=http-rpc');
    await expect(page.getByTestId('transport-summary')).toContainText('orders=http-rpc');

    // Cadastra produto (proxied -> nó Inventory)
    await page.getByTestId('product-sku').fill('SCALED-GPU');
    await page.getByTestId('product-name').fill('GPU Escalada');
    await page.getByTestId('product-price').fill('400000');
    await page.getByTestId('product-qty').fill('2');
    await page.getByTestId('product-threshold').fill('1');
    await page.getByTestId('create-product-btn').click();
    await expect(page.getByTestId('product-row-SCALED-GPU')).toBeVisible();

    // Abre conta (proxied -> nó Finance) com R$ 5.000,00
    await page.getByTestId('account-customer-id').fill('cust_scaled_ui');
    await page.getByTestId('account-holder').fill('Cliente Distribuído');
    await page.getByTestId('account-balance').fill('500000');
    await page.getByTestId('account-limit').fill('0');
    await page.getByTestId('create-account-btn').click();
    await expect(page.getByTestId('account-row-cust_scaled_ui')).toBeVisible();

    // Pedido #1 (R$ 4.000,00) -> Orders chama Inventory e Finance via HTTP RPC -> CONFIRMED
    await page.getByTestId('order-customer-id').fill('cust_scaled_ui');
    await page.getByTestId('order-sku').fill('SCALED-GPU');
    await page.getByTestId('order-qty').fill('1');
    await page.getByTestId('place-order-btn').click();

    await expect(page.getByTestId('feedback-banner')).toContainText('confirmado!');
    await expect(page.getByTestId('product-available-SCALED-GPU')).toHaveText('1');
    await expect(page.getByTestId('account-balance-cust_scaled_ui')).toHaveText('R$ 1000.00');

    // Pedido #2 (R$ 4.000,00, mas saldo é R$ 1.000,00) -> Saga compensa via HTTP RPC!
    await page.getByTestId('place-order-btn').click();
    await expect(page.getByTestId('feedback-banner')).toContainText('cancelado pela Saga');
    await expect(page.getByTestId('product-available-SCALED-GPU')).toHaveText('1');
    await expect(page.getByTestId('product-reserved-SCALED-GPU')).toHaveText('0');
  });

  test('executa fluxo no navegador em modo Híbrido (Inventory + Orders locais, Finance remoto)', async ({
    page,
  }) => {
    const schema = isolatedSchema('e2e_hybrid');
    const financeApp = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: schema,
        dropSchemaOnClose: true,
        enabledModules: 'finance',
        instanceId: 'e2e-hybrid-finance',
        logSilent: true,
      }),
    );
    runningApps.push(financeApp);
    const fin = await financeApp.start();

    const hybridApp = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: schema,
        dropSchemaOnClose: true,
        enabledModules: ['inventory', 'orders'],
        instanceId: 'e2e-hybrid-core',
        remoteUrls: { finance: fin.url },
        logSilent: true,
      }),
    );
    runningApps.push(hybridApp);
    const core = await hybridApp.start();

    await page.goto(core.url);

    await expect(page.getByTestId('deployment-mode')).toContainText('modo: hybrid');
    await expect(page.getByTestId('transport-summary')).toContainText('inventory=in-process');
    await expect(page.getByTestId('transport-summary')).toContainText('orders=in-process');
    await expect(page.getByTestId('transport-summary')).toContainText('finance=http-rpc');

    await page.getByTestId('product-sku').fill('HYB-ITEM');
    await page.getByTestId('product-name').fill('Item Híbrido');
    await page.getByTestId('product-price').fill('15000');
    await page.getByTestId('product-qty').fill('3');
    await page.getByTestId('product-threshold').fill('1');
    await page.getByTestId('create-product-btn').click();
    await expect(page.getByTestId('product-row-HYB-ITEM')).toBeVisible();

    await page.getByTestId('account-customer-id').fill('cust_hyb_ui');
    await page.getByTestId('account-holder').fill('Cliente Híbrido');
    await page.getByTestId('account-balance').fill('20000');
    await page.getByTestId('account-limit').fill('0');
    await page.getByTestId('create-account-btn').click();
    await expect(page.getByTestId('account-row-cust_hyb_ui')).toBeVisible();

    await page.getByTestId('order-customer-id').fill('cust_hyb_ui');
    await page.getByTestId('order-sku').fill('HYB-ITEM');
    await page.getByTestId('order-qty').fill('1');
    await page.getByTestId('place-order-btn').click();

    await expect(page.getByTestId('feedback-banner')).toContainText('confirmado!');
    await expect(page.getByTestId('product-available-HYB-ITEM')).toHaveText('2');
    await expect(page.getByTestId('account-balance-cust_hyb_ui')).toHaveText('R$ 50.00');
  });
});
