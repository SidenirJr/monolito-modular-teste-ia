import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Account } from '../../src/modules/finance/domain/account.ts';
import { Product } from '../../src/modules/inventory/domain/product.ts';
import { Order } from '../../src/modules/orders/domain/order.ts';
import { DomainRuleError, ValidationError } from '../../src/shared/errors.ts';

describe('Domínio Inventory (Product)', () => {
  it('reserva, confirma baixa e libera estoque respeitando invariantes', () => {
    const product = Product.create({
      sku: 'mouse-pro',
      name: 'Mouse Gamer Pro',
      unitPriceCents: 25000,
      initialQuantity: 10,
      lowStockThreshold: 3,
    });

    assert.equal(product.sku, 'MOUSE-PRO');
    product.reserve(4);
    assert.equal(product.availableQuantity, 6);
    assert.equal(product.reservedQuantity, 4);

    product.releaseReservation(1);
    assert.equal(product.availableQuantity, 7);
    assert.equal(product.reservedQuantity, 3);

    product.confirmDeduction(3);
    assert.equal(product.availableQuantity, 7);
    assert.equal(product.reservedQuantity, 0);
  });

  it('rejeita reserva acima do estoque disponível', () => {
    const product = Product.create({
      sku: 'ITEM-1',
      name: 'Item Teste',
      unitPriceCents: 1000,
      initialQuantity: 2,
    });

    assert.throws(() => product.reserve(3), DomainRuleError);
  });
});

describe('Domínio Finance (Account)', () => {
  it('permite débito usando saldo + limite de crédito e bloqueia acima do limite', () => {
    const account = Account.create({
      customerId: 'cust_01',
      holderName: 'Ana Costa',
      initialBalanceCents: 5000,
      creditLimitCents: 3000,
    });

    assert.equal(account.availableFundsCents, 8000);
    account.debit(7000);
    assert.equal(account.balanceCents, -2000);
    assert.equal(account.availableFundsCents, 1000);

    assert.throws(() => account.debit(1500), DomainRuleError);

    account.refund(2000);
    assert.equal(account.balanceCents, 0);
  });

  it('rejeita valores monetários não inteiros (proteção contra ponto flutuante)', () => {
    assert.throws(
      () =>
        Account.create({
          customerId: 'cust_02',
          holderName: 'Teste Float',
          initialBalanceCents: 10.5,
        }),
      ValidationError,
    );
  });
});

describe('Domínio Orders (Order)', () => {
  it('valida transições de estado do pedido', () => {
    const order = Order.createPending({
      customerId: 'cust_01',
      items: [{ sku: 'mouse-pro', quantity: 2 }],
    });

    assert.equal(order.status, 'PENDING');
    order.markConfirmed('pay_123');
    assert.equal(order.status, 'CONFIRMED');

    assert.throws(() => order.markCancelled('tarde demais'), DomainRuleError);

    order.markRefunded('cliente desistiu');
    assert.equal(order.status, 'REFUNDED');
  });
});
