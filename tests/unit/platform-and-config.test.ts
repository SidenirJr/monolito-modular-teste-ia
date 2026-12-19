import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildAppConfig, detectDeploymentMode } from '../../src/bootstrap/config.ts';
import { HybridEventBus } from '../../src/platform/events/event-bus.ts';
import { createLogger } from '../../src/platform/logger.ts';
import { ValidationError } from '../../src/shared/errors.ts';
import { assertPositiveCents, assertValidCents, formatCentsBRL } from '../../src/shared/money.ts';
import type { DomainEvent } from '../../src/shared/types.ts';

describe('Shared Kernel (Money)', () => {
  it('valida centavos inteiros e formata corretamente em BRL', () => {
    assert.doesNotThrow(() => assertValidCents(0));
    assert.doesNotThrow(() => assertPositiveCents(1990));
    assert.equal(formatCentsBRL(1990), 'R$ 19.90');
    assert.equal(formatCentsBRL(100000), 'R$ 1000.00');
  });

  it('rejeita valores negativos, zero (quando positivo obrigatório) ou decimais', () => {
    assert.throws(() => assertValidCents(-1), ValidationError);
    assert.throws(() => assertValidCents(10.25), ValidationError);
    assert.throws(() => assertPositiveCents(0), ValidationError);
  });
});

describe('Bootstrap Config & Deployment Mode Detection', () => {
  it('identifica corretamente os 4 modos de implantação (monolith, scaled-domain, hybrid, gateway)', () => {
    const monolith = buildAppConfig({ enabledModules: 'all' });
    assert.equal(detectDeploymentMode(monolith), 'monolith');
    assert.deepEqual(monolith.enabledModules, ['inventory', 'finance', 'orders']);

    const scaled = buildAppConfig({ enabledModules: 'inventory' });
    assert.equal(detectDeploymentMode(scaled), 'scaled-domain');
    assert.deepEqual(scaled.enabledModules, ['inventory']);

    const hybrid = buildAppConfig({
      enabledModules: 'inventory,orders',
      remoteUrls: { finance: 'http://127.0.0.1:3002' },
    });
    assert.equal(detectDeploymentMode(hybrid), 'hybrid');
    assert.deepEqual(hybrid.eventPeerUrls, ['http://127.0.0.1:3002']);

    const gateway = buildAppConfig({ enabledModules: 'gateway' });
    assert.equal(detectDeploymentMode(gateway), 'gateway');
    assert.equal(gateway.isGateway, true);
  });

  it('rejeita nome de módulo inválido em ENABLED_MODULES', () => {
    assert.throws(() => buildAppConfig({ enabledModules: 'billing' }), /Módulo inválido/);
  });
});

describe('Platform HybridEventBus', () => {
  it('entrega eventos para assinantes exatos e wildcard preservando correlationId', async () => {
    const bus = new HybridEventBus({ logger: createLogger({}, { silent: true }) });
    const receivedExact: DomainEvent[] = [];
    const receivedWildcard: DomainEvent[] = [];

    bus.subscribe('inventory.low_stock_alert', (evt) => {
      receivedExact.push(evt);
    });
    bus.subscribe('*', (evt) => {
      receivedWildcard.push(evt);
    });

    await bus.publish({
      eventId: 'evt_1',
      eventType: 'inventory.low_stock_alert',
      sourceModule: 'inventory',
      occurredAt: new Date().toISOString(),
      correlationId: 'corr_unit_01',
      payload: { sku: 'SKU-1', availableQuantity: 1 },
    });

    assert.equal(receivedExact.length, 1);
    assert.equal(receivedWildcard.length, 1);
    assert.equal(receivedExact[0].correlationId, 'corr_unit_01');
    assert.equal(bus.getPublishedEvents().length, 1);
  });
});
