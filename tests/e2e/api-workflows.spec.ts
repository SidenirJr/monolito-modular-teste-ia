import { expect, test } from '@playwright/test';

function uniqueTag(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 999)}`;
}

test.describe('E2E API — Contratos REST, Observabilidade e Fluxos Multi-Domínio', () => {
  test('expõe /health e /topology com headers de rastreabilidade x-correlation-id e x-deployment-mode', async ({
    request,
  }) => {
    const correlationId = `e2e-corr-${Date.now()}`;
    const healthRes = await request.get('/health', {
      headers: { 'x-correlation-id': correlationId },
    });

    expect(healthRes.status()).toBe(200);
    expect(healthRes.headers()['x-correlation-id']).toBe(correlationId);
    expect(healthRes.headers()['x-deployment-mode']).toBe('monolith');

    const healthBody = await healthRes.json();
    expect(healthBody.status).toBe('ok');
    expect(healthBody.enabledModules).toEqual(['inventory', 'finance', 'orders']);

    const topoRes = await request.get('/topology');
    expect(topoRes.status()).toBe(200);
    const topo = await topoRes.json();
    expect(topo.transportMap.inventory.mode).toBe('in-process');
    expect(topo.transportMap.finance.mode).toBe('in-process');
    expect(topo.transportMap.orders.mode).toBe('in-process');
  });

  test('executa checkout multi-item com uso de limite de crédito e valida movimentos + livro-razão', async ({
    request,
  }) => {
    const skuA = uniqueTag('API-A');
    const skuB = uniqueTag('API-B');
    const customerId = uniqueTag('api-cust').toLowerCase();

    const p1 = await request.post('/api/inventory/products', {
      data: { sku: skuA, name: 'Mouse API', unitPriceCents: 12000, initialQuantity: 6 },
    });
    expect(p1.status()).toBe(201);

    const p2 = await request.post('/api/inventory/products', {
      data: { sku: skuB, name: 'Mousepad API', unitPriceCents: 5000, initialQuantity: 10 },
    });
    expect(p2.status()).toBe(201);

    // Saldo R$ 200,00 + Limite R$ 150,00 = R$ 350,00 de poder de compra
    const acc = await request.post('/api/finance/accounts', {
      data: {
        customerId,
        holderName: 'Cliente API',
        initialBalanceCents: 20000,
        creditLimitCents: 15000,
      },
    });
    expect(acc.status()).toBe(201);

    // Compra: 2x 12000 + 1x 5000 = 29000 (usa R$ 90,00 do limite -> saldo final -9000)
    const orderRes = await request.post('/api/orders', {
      data: {
        customerId,
        items: [
          { sku: skuA, quantity: 2 },
          { sku: skuB, quantity: 1 },
        ],
      },
    });
    expect(orderRes.status()).toBe(201);
    const order = (await orderRes.json()).data;
    expect(order.status).toBe('CONFIRMED');
    expect(order.totalAmountCents).toBe(29000);

    // Verifica saldo negativo dentro do limite e depósito posterior
    const accAfter = (await (await request.get(`/api/finance/accounts/${customerId}`)).json()).data;
    expect(accAfter.balanceCents).toBe(-9000);

    const depositRes = await request.post(`/api/finance/accounts/${customerId}/deposit`, {
      data: { amountCents: 10000, description: 'Quitação parcial' },
    });
    expect(depositRes.status()).toBe(200);
    expect((await depositRes.json()).data.balanceCents).toBe(1000);

    // Valida trilha de movimentações do SKU A (INITIAL, RESERVE, DEDUCT)
    const movs = (await (await request.get(`/api/inventory/products/${skuA}/movements`)).json())
      .data;
    expect(movs.map((m: { type: string }) => m.type)).toEqual(['INITIAL', 'RESERVE', 'DEDUCT']);

    // Valida extrato financeiro (CREDIT 20000, DEBIT 29000, CREDIT 10000)
    const ledger = (await (await request.get(`/api/finance/accounts/${customerId}/ledger`)).json())
      .data;
    expect(ledger).toHaveLength(3);
    expect(ledger[2].balanceAfterCents).toBe(1000);
  });

  test('retorna contratos de erro padronizados para 400, 404, 409 e 422', async ({ request }) => {
    // 404 recurso inexistente
    const notFound = await request.get('/api/inventory/products/SKU-INEXISTENTE-XYZ');
    expect(notFound.status()).toBe(404);
    expect((await notFound.json()).error.code).toBe('NOT_FOUND');

    // 400 payload inválido
    const badReq = await request.post('/api/inventory/products', {
      data: { sku: 'X', name: 'A', unitPriceCents: -10, initialQuantity: 1 },
    });
    expect(badReq.status()).toBe(400);
    expect((await badReq.json()).error.code).toBe('VALIDATION_ERROR');

    // 409 conflito de conta duplicada
    const custId = uniqueTag('dup-acc').toLowerCase();
    await request.post('/api/finance/accounts', {
      data: { customerId: custId, holderName: 'Conta 1' },
    });
    const dupAcc = await request.post('/api/finance/accounts', {
      data: { customerId: custId, holderName: 'Conta 2' },
    });
    expect(dupAcc.status()).toBe(409);
    expect((await dupAcc.json()).error.code).toBe('CONFLICT');

    // 422 regra de negócio (ajuste que deixaria estoque negativo)
    const sku = uniqueTag('NEG');
    await request.post('/api/inventory/products', {
      data: { sku, name: 'Produto Regra', unitPriceCents: 1000, initialQuantity: 2 },
    });
    const negAdjust = await request.post(`/api/inventory/products/${sku}/adjust`, {
      data: { delta: -5, reason: 'Invalido' },
    });
    expect(negAdjust.status()).toBe(422);
    expect((await negAdjust.json()).error.code).toBe('INSUFFICIENT_STOCK');
  });
});
