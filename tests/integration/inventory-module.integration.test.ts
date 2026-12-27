import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  createApplication,
  type RunningApplication,
} from '../../src/bootstrap/composition-root.ts';
import { buildAppConfig } from '../../src/bootstrap/config.ts';
import { INVENTORY_EVENTS } from '../../src/modules/inventory/public/contract.ts';
import { generateId } from '../../src/shared/id.ts';

function isolatedSchema(prefix = 'test_inv'): string {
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

describe('Integração: Módulo Inventory (Estoque + PostgreSQL + Eventos)', () => {
  let app: RunningApplication | null = null;

  afterEach(async () => {
    if (app) {
      await app.stop();
      app = null;
    }
  });

  it('cadastra produto, impede SKU duplicado (409), realiza ajustes e registra trilha de movimentações', async () => {
    app = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: isolatedSchema(),
        dropSchemaOnClose: true,
        enabledModules: 'inventory',
        logSilent: true,
      }),
    );
    const { url } = await app.start();

    const created = await api<{ data: { sku: string; availableQuantity: number } }>(
      `${url}/api/inventory/products`,
      'POST',
      {
        sku: 'teclado-abnt2',
        name: 'Teclado Mecânico ABNT2',
        unitPriceCents: 35000,
        initialQuantity: 10,
        lowStockThreshold: 4,
      },
    );
    assert.equal(created.status, 201);
    assert.equal(created.body.data.sku, 'TECLADO-ABNT2');

    // Conflito por SKU duplicado (case-insensitive)
    const duplicate = await api<{ error: { code: string } }>(
      `${url}/api/inventory/products`,
      'POST',
      {
        sku: 'TECLADO-ABNT2',
        name: 'Duplicado',
        unitPriceCents: 1000,
        initialQuantity: 1,
      },
    );
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error.code, 'CONFLICT');

    // Ajuste negativo dentro do saldo (10 - 7 = 3 <= threshold 4 -> dispara low_stock_alert)
    const adjusted = await api<{ data: { availableQuantity: number } }>(
      `${url}/api/inventory/products/TECLADO-ABNT2/adjust`,
      'POST',
      { delta: -7, reason: 'Transferência para filial SP' },
    );
    assert.equal(adjusted.status, 200);
    assert.equal(adjusted.body.data.availableQuantity, 3);

    // Ajuste que deixaria saldo negativo -> 422 INSUFFICIENT_STOCK
    const invalidAdjust = await api<{ error: { code: string } }>(
      `${url}/api/inventory/products/TECLADO-ABNT2/adjust`,
      'POST',
      { delta: -5, reason: 'Saída indevida' },
    );
    assert.equal(invalidAdjust.status, 422);
    assert.equal(invalidAdjust.body.error.code, 'INSUFFICIENT_STOCK');

    // Consulta movimentações registradas no SQLite
    const movements = await api<{ data: Array<{ type: string; quantityDelta: number }> }>(
      `${url}/api/inventory/products/TECLADO-ABNT2/movements`,
    );
    assert.equal(movements.status, 200);
    assert.equal(movements.body.data.length, 2);
    assert.equal(movements.body.data[0].type, 'INITIAL');
    assert.equal(movements.body.data[1].type, 'ADJUSTMENT');
    assert.equal(movements.body.data[1].quantityDelta, -7);

    // Verifica emissão do evento low_stock_alert
    const lowStockEvents = app.eventBus
      .getPublishedEvents()
      .filter((e) => e.eventType === INVENTORY_EVENTS.LOW_STOCK_ALERT);
    assert.equal(lowStockEvents.length, 1);
  });

  it('garante atomicidade e idempotência em reserveStock, confirmReservation e releaseReservation', async () => {
    app = createApplication(
      buildAppConfig({
        port: 0,
        databaseSchema: isolatedSchema(),
        dropSchemaOnClose: true,
        enabledModules: 'inventory',
        logSilent: true,
      }),
    );
    await app.start();
    const inv = app.modules.inventory?.contract;
    assert.ok(inv);

    const ctx = { correlationId: 'corr_inv_atomic' };
    await inv.createProduct(
      { sku: 'ITEM-A', name: 'Item A', unitPriceCents: 1000, initialQuantity: 5 },
      ctx,
    );
    await inv.createProduct(
      { sku: 'ITEM-B', name: 'Item B', unitPriceCents: 2000, initialQuantity: 1 },
      ctx,
    );

    // Reserva atômica com falha no segundo item: ITEM-A NÃO deve ficar reservado!
    await assert.rejects(
      () =>
        inv.reserveStock(
          {
            orderId: 'ord_atomic_fail',
            items: [
              { sku: 'ITEM-A', quantity: 3 },
              { sku: 'ITEM-B', quantity: 2 },
            ],
          },
          ctx,
        ),
      /Estoque insuficiente/,
    );

    const itemAAfterFail = await inv.getProduct('ITEM-A', ctx);
    assert.equal(itemAAfterFail?.availableQuantity, 5);
    assert.equal(itemAAfterFail?.reservedQuantity, 0);

    // Reserva bem-sucedida + idempotência para o mesmo orderId
    const res1 = await inv.reserveStock(
      {
        orderId: 'ord_idemp_1',
        items: [{ sku: 'ITEM-A', quantity: 2 }],
      },
      ctx,
    );
    const res2 = await inv.reserveStock(
      {
        orderId: 'ord_idemp_1',
        items: [{ sku: 'ITEM-A', quantity: 2 }],
      },
      ctx,
    );
    assert.equal(res1.reservationId, res2.reservationId);

    const itemAAfterReserve = await inv.getProduct('ITEM-A', ctx);
    assert.equal(itemAAfterReserve?.availableQuantity, 3);
    assert.equal(itemAAfterReserve?.reservedQuantity, 2);

    // Confirmação idempotente
    const confirmed1 = await inv.confirmReservation(res1.reservationId, ctx);
    const confirmed2 = await inv.confirmReservation(res1.reservationId, ctx);
    assert.equal(confirmed1.status, 'CONFIRMED');
    assert.equal(confirmed2.status, 'CONFIRMED');

    // Não permite estornar reserva já confirmada
    await assert.rejects(
      () => inv.releaseReservation(res1.reservationId, 'tentativa inválida', ctx),
      /Não é possível estornar/,
    );
  });
});
