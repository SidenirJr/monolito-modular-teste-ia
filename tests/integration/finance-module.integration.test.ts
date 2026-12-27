import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  createApplication,
  type RunningApplication,
} from '../../src/bootstrap/composition-root.ts';
import { buildAppConfig } from '../../src/bootstrap/config.ts';
import { generateId } from '../../src/shared/id.ts';

function isolatedSchema(prefix = 'test_fin'): string {
  return `${prefix}_${generateId('s')
    .replaceAll(/[^a-zA-Z0-9]/g, '_')
    .toLowerCase()}`;
}

async function api<T>(
  url: string,
  method = 'GET',
  body?: unknown,
): Promise<{ status: number; body: T }> {
  const res = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as T };
}

describe('Integração: Módulo Finance (Contas, Limite, Cobrança, Estorno e Ledger)', () => {
  let app: RunningApplication | null = null;

  afterEach(async () => {
    if (app) {
      await app.stop();
      app = null;
    }
  });

  it('gerencia abertura, conflito 409, depósito, uso de limite de crédito e extrato contábil completo', async () => {
    app = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: isolatedSchema(),
        dropSchemaOnClose: true,
        enabledModules: 'finance',
        logSilent: true,
      }),
    );
    const { url } = await app.start();
    const finance = app.modules.finance?.contract;
    assert.ok(finance);

    // Abre conta com R$ 100,00 + R$ 50,00 de limite
    const created = await api<{ data: { balanceCents: number; creditLimitCents: number } }>(
      `${url}/api/finance/accounts`,
      'POST',
      {
        customerId: 'cust_fin_01',
        holderName: 'Roberto Lima',
        initialBalanceCents: 10000,
        creditLimitCents: 5000,
      },
    );
    assert.equal(created.status, 201);
    assert.equal(created.body.data.balanceCents, 10000);

    // Conta duplicada -> 409 CONFLICT
    const dup = await api<{ error: { code: string } }>(`${url}/api/finance/accounts`, 'POST', {
      customerId: 'cust_fin_01',
      holderName: 'Outro Nome',
    });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, 'CONFLICT');

    // Depósito via API REST (+R$ 20,00 -> saldo R$ 120,00)
    const deposited = await api<{ data: { balanceCents: number } }>(
      `${url}/api/finance/accounts/cust_fin_01/deposit`,
      'POST',
      { amountCents: 2000, description: 'PIX recebido' },
    );
    assert.equal(deposited.status, 200);
    assert.equal(deposited.body.data.balanceCents, 12000);

    // Cobrança usando parte do limite de crédito (R$ 150,00 -> saldo final -R$ 30,00)
    const ctx = { correlationId: 'corr_fin_credit' };
    const pay1 = await finance.chargeOrder(
      {
        orderId: 'ord_credit_1',
        customerId: 'cust_fin_01',
        amountCents: 15000,
      },
      ctx,
    );
    assert.equal(pay1.status, 'APPROVED');

    // Idempotência: mesma cobrança com mesmo orderId retorna o mesmo paymentId sem debitar 2x
    const pay1Retry = await finance.chargeOrder(
      {
        orderId: 'ord_credit_1',
        customerId: 'cust_fin_01',
        amountCents: 15000,
      },
      ctx,
    );
    assert.equal(pay1Retry.paymentId, pay1.paymentId);

    // Nova cobrança excedendo o restante do limite (disponível: 2000, solicitado: 3000) -> DECLINED
    const payDeclined = await finance.chargeOrder(
      {
        orderId: 'ord_credit_2',
        customerId: 'cust_fin_01',
        amountCents: 3000,
      },
      ctx,
    );
    assert.equal(payDeclined.status, 'DECLINED');
    assert.ok(payDeclined.failureReason);

    // Não permite estornar pagamento recusado -> 422
    const invalidRefund = await api<{ error: { code: string } }>(
      `${url}/api/finance/payments/${payDeclined.paymentId}/refund`,
      'POST',
      { reason: 'Tentativa inválida' },
    );
    assert.equal(invalidRefund.status, 422);
    assert.equal(invalidRefund.body.error.code, 'INVALID_REFUND_STATE');

    // Estorno via API REST de pagamento aprovado (e idempotência em segunda chamada)
    const refunded1 = await api<{ data: { status: string } }>(
      `${url}/api/finance/payments/${pay1.paymentId}/refund`,
      'POST',
      { reason: 'Cancelamento comercial' },
    );
    assert.equal(refunded1.status, 200);
    assert.equal(refunded1.body.data.status, 'REFUNDED');

    const refunded2 = await api<{ data: { status: string } }>(
      `${url}/api/finance/payments/${pay1.paymentId}/refund`,
      'POST',
      { reason: 'Retry de estorno' },
    );
    assert.equal(refunded2.status, 200);
    assert.equal(refunded2.body.data.status, 'REFUNDED');

    // Extrato contábil deve ter 4 lançamentos: CREDIT (10000), CREDIT (2000), DEBIT (15000), REFUND (15000) -> saldo final 12000
    const ledger = await api<{
      data: Array<{ type: string; amountCents: number; balanceAfterCents: number }>;
    }>(`${url}/api/finance/accounts/cust_fin_01/ledger`);
    assert.equal(ledger.status, 200);
    assert.deepEqual(
      ledger.body.data.map((entry) => [entry.type, entry.amountCents, entry.balanceAfterCents]),
      [
        ['CREDIT', 10000, 10000],
        ['CREDIT', 2000, 12000],
        ['DEBIT', 15000, -3000],
        ['REFUND', 15000, 12000],
      ],
    );
  });

  it('retorna 404 para conta inexistente', async () => {
    app = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: isolatedSchema(),
        dropSchemaOnClose: true,
        enabledModules: 'finance',
        logSilent: true,
      }),
    );
    const { url } = await app.start();

    const notFound = await api<{ error: { code: string } }>(
      `${url}/api/finance/accounts/cust_nao_existe`,
    );
    assert.equal(notFound.status, 404);
    assert.equal(notFound.body.error.code, 'NOT_FOUND');
  });
});
