import { expect, test } from '@playwright/test';

function uniqueTag(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 999)}`;
}

test.describe('E2E Browser — Painel Operacional do Monólito Modular', () => {
  test('exibe a topologia ativa (monolith / in-process) ao abrir o painel', async ({ page }) => {
    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'Monólito Modular — Mini-ERP' })).toBeVisible();
    await expect(page.getByTestId('deployment-mode')).toContainText('modo: monolith');
    await expect(page.getByTestId('transport-summary')).toContainText('inventory=in-process');
    await expect(page.getByTestId('transport-summary')).toContainText('finance=in-process');
    await expect(page.getByTestId('transport-summary')).toContainText('orders=in-process');
  });

  test('executa jornada completa: cadastra produto, abre conta, cria pedido confirmado e dispara alerta de estoque baixo', async ({
    page,
  }) => {
    const sku = uniqueTag('NB');
    const customerId = uniqueTag('cust-ok').toLowerCase();

    await page.goto('/');

    // 1. Cadastra produto (preço R$ 200,00, 3 unidades, threshold 2)
    await page.getByTestId('product-sku').fill(sku);
    await page.getByTestId('product-name').fill('Notebook E2E');
    await page.getByTestId('product-price').fill('20000');
    await page.getByTestId('product-qty').fill('3');
    await page.getByTestId('product-threshold').fill('2');
    await page.getByTestId('create-product-btn').click();

    await expect(page.getByTestId(`product-row-${sku}`)).toBeVisible();
    await expect(page.getByTestId(`product-available-${sku}`)).toHaveText('3');

    // 2. Abre conta com R$ 500,00
    await page.getByTestId('account-customer-id').fill(customerId);
    await page.getByTestId('account-holder').fill('Cliente E2E');
    await page.getByTestId('account-balance').fill('50000');
    await page.getByTestId('account-limit').fill('0');
    await page.getByTestId('create-account-btn').click();

    await expect(page.getByTestId(`account-row-${customerId}`)).toBeVisible();
    await expect(page.getByTestId(`account-balance-${customerId}`)).toHaveText('R$ 500.00');

    // 3. Cria pedido de 1 unidade (R$ 200,00) -> CONFIRMED, saldo R$ 300,00, estoque 2 (dispara low-stock alert!)
    await page.getByTestId('order-customer-id').fill(customerId);
    await page.getByTestId('order-sku').fill(sku);
    await page.getByTestId('order-qty').fill('1');
    await page.getByTestId('place-order-btn').click();

    await expect(page.getByTestId('feedback-banner')).toContainText('confirmado!');
    await expect(page.getByTestId(`product-available-${sku}`)).toHaveText('2');
    await expect(page.getByTestId(`product-reserved-${sku}`)).toHaveText('0');
    await expect(page.getByTestId(`account-balance-${customerId}`)).toHaveText('R$ 300.00');
    await expect(page.getByTestId(`low-stock-alert-${sku}`).first()).toContainText(
      `SKU ${sku} atingiu estoque baixo (2 disponíveis)`,
    );
  });

  test('executa compensação de Saga no navegador quando saldo é insuficiente (libera reserva de estoque)', async ({
    page,
  }) => {
    const sku = uniqueTag('COMP');
    const customerId = uniqueTag('cust-poor').toLowerCase();

    await page.goto('/');

    // Produto custa R$ 1.000,00 (4 unidades)
    await page.getByTestId('product-sku').fill(sku);
    await page.getByTestId('product-name').fill('Monitor Comp');
    await page.getByTestId('product-price').fill('100000');
    await page.getByTestId('product-qty').fill('4');
    await page.getByTestId('product-threshold').fill('1');
    await page.getByTestId('create-product-btn').click();
    await expect(page.getByTestId(`product-row-${sku}`)).toBeVisible();

    // Cliente tem apenas R$ 100,00
    await page.getByTestId('account-customer-id').fill(customerId);
    await page.getByTestId('account-holder').fill('Sem Saldo');
    await page.getByTestId('account-balance').fill('10000');
    await page.getByTestId('account-limit').fill('0');
    await page.getByTestId('create-account-btn').click();
    await expect(page.getByTestId(`account-row-${customerId}`)).toBeVisible();

    // Tenta comprar 1 unidade -> CANCELLED pela Saga + estoque permanece intacto em 4
    await page.getByTestId('order-customer-id').fill(customerId);
    await page.getByTestId('order-sku').fill(sku);
    await page.getByTestId('order-qty').fill('1');
    await page.getByTestId('place-order-btn').click();

    await expect(page.getByTestId('feedback-banner')).toContainText('cancelado pela Saga');
    await expect(page.getByTestId(`product-available-${sku}`)).toHaveText('4');
    await expect(page.getByTestId(`product-reserved-${sku}`)).toHaveText('0');
    await expect(page.getByTestId(`account-balance-${customerId}`)).toHaveText('R$ 100.00');
    await expect(page.locator('tr[data-order-status="CANCELLED"]').first()).toBeVisible();
  });

  test('estorna pedido confirmado via botão Estornar restaurando saldo financeiro e estoque', async ({
    page,
  }) => {
    const sku = uniqueTag('REF');
    const customerId = uniqueTag('cust-ref').toLowerCase();

    await page.goto('/');

    await page.getByTestId('product-sku').fill(sku);
    await page.getByTestId('product-name').fill('Cadeira Refund');
    await page.getByTestId('product-price').fill('30000');
    await page.getByTestId('product-qty').fill('5');
    await page.getByTestId('product-threshold').fill('1');
    await page.getByTestId('create-product-btn').click();
    await expect(page.getByTestId(`product-row-${sku}`)).toBeVisible();

    await page.getByTestId('account-customer-id').fill(customerId);
    await page.getByTestId('account-holder').fill('Cliente Estorno');
    await page.getByTestId('account-balance').fill('40000');
    await page.getByTestId('account-limit').fill('0');
    await page.getByTestId('create-account-btn').click();
    await expect(page.getByTestId(`account-row-${customerId}`)).toBeVisible();

    await page.getByTestId('order-customer-id').fill(customerId);
    await page.getByTestId('order-sku').fill(sku);
    await page.getByTestId('order-qty').fill('1');
    await page.getByTestId('place-order-btn').click();

    await expect(page.getByTestId(`product-available-${sku}`)).toHaveText('4');
    await expect(page.getByTestId(`account-balance-${customerId}`)).toHaveText('R$ 100.00');

    // Clica no botão Estornar do pedido mais recente confirmado
    const confirmedRow = page.locator('tr[data-order-status="CONFIRMED"]').first();
    await confirmedRow.getByRole('button', { name: 'Estornar' }).click();

    await expect(page.getByTestId('feedback-banner')).toContainText('estornado com sucesso!');
    await expect(page.getByTestId(`product-available-${sku}`)).toHaveText('5');
    await expect(page.getByTestId(`account-balance-${customerId}`)).toHaveText('R$ 400.00');
    await expect(page.locator('tr[data-order-status="REFUNDED"]').first()).toBeVisible();
  });

  test('exibe erro amigável ao tentar cadastrar SKU duplicado', async ({ page }) => {
    const sku = uniqueTag('DUP');

    await page.goto('/');

    await page.getByTestId('product-sku').fill(sku);
    await page.getByTestId('product-name').fill('Produto Original');
    await page.getByTestId('product-price').fill('5000');
    await page.getByTestId('product-qty').fill('2');
    await page.getByTestId('product-threshold').fill('1');
    await page.getByTestId('create-product-btn').click();
    await expect(page.getByTestId(`product-row-${sku}`)).toBeVisible();

    // Tenta cadastrar novamente o mesmo SKU
    await page.getByTestId('create-product-btn').click();
    await expect(page.getByTestId('feedback-banner')).toContainText('já existe');
  });
});
