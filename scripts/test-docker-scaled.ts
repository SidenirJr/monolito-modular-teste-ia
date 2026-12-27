import assert from 'node:assert/strict';

const GATEWAY_URL = process.env.GATEWAY_URL ?? 'http://127.0.0.1:3000';

async function requestJson<T>(
  path: string,
  method = 'GET',
  body?: unknown,
): Promise<{ status: number; data: T; headers: Headers }> {
  const response = await fetch(`${GATEWAY_URL}${path}`, {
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

async function run(): Promise<void> {
  const tag = Date.now().toString(36).toUpperCase();
  const sku = `SCALE-${tag}`;
  const customerId = `cust_scale_${tag.toLowerCase()}`;

  console.log(`\n=== TESTE DO CLUSTER DOCKER ESCALADO (${GATEWAY_URL}) ===\n`);

  const topo = await requestJson<{
    mode: string;
    instanceId: string;
    transportMap: Record<string, { mode: string; targetUrl?: string }>;
  }>('/topology');
  assert.equal(topo.status, 200);
  console.log('1. Topologia do Gateway:', JSON.stringify(topo.data, null, 2));

  // 2. Cria produto e conta via Gateway
  const prod = await requestJson<{ data: { sku: string } }>('/api/inventory/products', 'POST', {
    sku,
    name: `Produto Escalado ${tag}`,
    unitPriceCents: 10000,
    initialQuantity: 5,
    lowStockThreshold: 2,
  });
  assert.equal(prod.status, 201);

  const acc = await requestJson<{ data: { customerId: string } }>('/api/finance/accounts', 'POST', {
    customerId,
    holderName: `Cliente Escalado ${tag}`,
    initialBalanceCents: 100000,
    creditLimitCents: 0,
  });
  assert.equal(acc.status, 201);

  // 3. Dispara 12 leituras paralelas no domínio Inventory para observar distribuição entre réplicas
  const reads = await Promise.all(
    Array.from({ length: 12 }, () => requestJson(`/api/inventory/products/${sku}`)),
  );
  const replicaCounts = new Map<string, number>();
  for (const res of reads) {
    assert.equal(res.status, 200);
    const replicaId = res.headers.get('x-upstream-instance-id') ?? 'unknown';
    replicaCounts.set(replicaId, (replicaCounts.get(replicaId) ?? 0) + 1);
  }
  console.log('\n2. Réplicas de Inventory que responderam às 12 requisições paralelas:');
  for (const [replicaId, count] of replicaCounts.entries()) {
    console.log(`   - ${replicaId}: ${count} req(s)`);
  }

  // 4. Dispara 8 pedidos concorrentes (cada um pedindo 1 unidade, mas só existem 5 em estoque!)
  // Graças ao PostgreSQL + SELECT ... FOR UPDATE, exatamente 5 devem CONFIRMAR e 3 falhar por estoque insuficiente!
  console.log(
    '\n3. Disparando 8 pedidos concorrentes para 5 unidades em estoque (teste de concorrência multi-réplica)...',
  );
  const orderResults = await Promise.all(
    Array.from({ length: 8 }, () =>
      requestJson<{ data?: { status: string }; error?: { code: string } }>('/api/orders', 'POST', {
        customerId,
        items: [{ sku, quantity: 1 }],
      }),
    ),
  );

  const confirmed = orderResults.filter(
    (r) => r.status === 201 && r.data.data?.status === 'CONFIRMED',
  );
  const rejected = orderResults.filter((r) => r.status === 422);
  console.log(`   - Confirmados: ${confirmed.length} (esperado: 5)`);
  console.log(`   - Recusados por estoque insuficiente: ${rejected.length} (esperado: 3)`);
  assert.equal(confirmed.length, 5);
  assert.equal(rejected.length, 3);

  const finalProduct = await requestJson<{
    data: { availableQuantity: number; reservedQuantity: number };
  }>(`/api/inventory/products/${sku}`);
  assert.equal(finalProduct.data.data.availableQuantity, 0);
  assert.equal(finalProduct.data.data.reservedQuantity, 0);

  const finalAccount = await requestJson<{ data: { balanceCents: number } }>(
    `/api/finance/accounts/${customerId}`,
  );
  assert.equal(finalAccount.data.data.balanceCents, 50000);

  console.log(
    '\n4. Estado final verificado no PostgreSQL: estoque=0 (reservado=0), saldo=R$ 500.00 (50000 centavos).',
  );
  console.log('\n=== TESTE CONCLUÍDO COM SUCESSO ===\n');
}

await run();
