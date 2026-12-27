import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import { createApplication } from '../../src/bootstrap/composition-root.ts';
import { buildAppConfig } from '../../src/bootstrap/config.ts';

it('preserva saldo, extrato e idempotência com duas réplicas de Finance', async (t) => {
  const databaseSchema = `finance_${randomUUID().replaceAll('-', '')}`;
  const apps = [true, false].map((dropSchemaOnClose) =>
    createApplication(
      buildAppConfig({
        enabledModules: 'finance',
        databaseSchema,
        dropSchemaOnClose,
        port: 0,
        logSilent: true,
      }),
    ),
  );
  t.after(async () => {
    for (const app of apps.reverse()) await app.stop();
  });
  const urls: string[] = [];
  for (const app of apps) urls.push((await app.start()).url);

  const customerId = 'concurrent';
  const path = '/api/finance/accounts';
  const account = `${path}/${customerId}`;
  const post = async (url: string, data: unknown) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(data),
    });
    const body = await response.json();
    assert.ok(response.ok, JSON.stringify(body));
    return body;
  };
  const repeat = (route: string, data: unknown) =>
    Promise.all(Array.from({ length: 32 }, (_, i) => post(urls[i % 2] + route, data)));
  const openings = await Promise.all(
    urls.map((url) =>
      fetch(url + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ customerId, holderName: 'Teste concorrente' }),
      }),
    ),
  );
  assert.deepEqual(openings.map((response) => response.status).sort(), [201, 409]);
  await repeat(`${account}/deposit`, { amountCents: 1 });
  const payments = await repeat('/_internal/finance/charge-order', {
    customerId,
    orderId: 'one',
    amountCents: 32,
  });
  assert.equal(payments[0].status, 'APPROVED');
  assert.ok(payments.every((p) => p.paymentId === payments[0].paymentId));
  await repeat(`/api/finance/payments/${payments[0].paymentId}/refund`, { reason: 'teste' });
  const balance = await (await fetch(urls[0] + account)).json();
  const ledger = await (await fetch(`${urls[1] + account}/ledger`)).json();
  assert.equal(balance.data.balanceCents, 32);
  assert.deepEqual(
    ledger.data.map((e: { balanceAfterCents: number }) => e.balanceAfterCents),
    [...Array.from({ length: 32 }, (_, i) => i + 1), 0, 32],
  );
});
