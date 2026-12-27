import { check } from 'k6';
import http from 'k6/http';

const api = 'http://gateway:3000/api';
const products = Array.from({ length: 12 }, (_, i) => `SIM-${i + 1}`);
const customers = Array.from({ length: 32 }, (_, i) => `cliente-${i + 1}`);

export const options = {
  scenarios: {
    loja: {
      executor: 'ramping-arrival-rate',
      timeUnit: '1s',
      startRate: 10,
      stages: [30, 55, 20, 65, 10].map((target) => ({ target, duration: __ENV.SIM_STAGE })),
      preAllocatedVUs: 8,
      maxVUs: 24,
    },
  },
  thresholds: {
    checks: ['rate==1'],
    http_req_failed: ['rate==0'],
    dropped_iterations: ['count==0'],
  },
};

function request(name, path, body) {
  const params = { tags: { name }, headers: { 'Content-Type': 'application/json' }, timeout: '5s' };
  const response = body
    ? http.post(api + path, JSON.stringify(body), params)
    : http.get(api + path, params);
  const ok = check(response, {
    [name]: (r) =>
      r.status === (body && !path.endsWith('/deposit') ? 201 : 200) &&
      r.headers['X-Proxied-By'] === 'modular-monolith-gateway',
  });
  return ok ? response.json('data') : null;
}

export function setup() {
  for (const [index, sku] of products.entries()) {
    const product = request('Criar produto', '/inventory/products', {
      sku,
      name: `Produto ${sku}`,
      unitPriceCents: 500 + index * 100,
      initialQuantity: 3000,
    });
    if (product?.sku !== sku) throw new Error(`Falha ao criar ${sku}`);
  }
  for (const customerId of customers) {
    const account = request('Abrir conta', '/finance/accounts', {
      customerId,
      holderName: customerId,
      initialBalanceCents: 500000,
    });
    if (account?.customerId !== customerId) throw new Error(`Falha ao criar ${customerId}`);
  }
}

function pick(values) {
  return values[Math.floor(Math.random() * values.length)];
}

export default function shop() {
  const sku = pick(products);
  const customerId = pick(customers);
  const account = `/finance/accounts/${customerId}`;
  const action = Math.random();
  if (action < 0.2) {
    request('Catálogo', '/inventory/products');
  } else if (action < 0.45) {
    request('Produto', `/inventory/products/${sku}`);
  } else if (action < 0.7) {
    request('Saldo', account);
  } else if (action < 0.8) {
    request('Extrato', `${account}/ledger`);
  } else if (action < 0.88) {
    request('Depósito', `${account}/deposit`, { amountCents: pick([1000, 2500, 5000]) });
  } else {
    const order = request('Comprar', '/orders', {
      customerId,
      items: [{ sku, quantity: pick([1, 1, 2]) }],
    });
    if (!order) return;
    const saved = request('Consultar pedido', `/orders/${order.orderId}`);
    check(saved, {
      'Pedido confirmado': (value) =>
        value?.status === 'CONFIRMED' &&
        value.customerId === customerId &&
        value.orderId === order.orderId,
    });
  }
}

export function teardown() {
  for (const customer of customers) {
    const path = `/finance/accounts/${customer}`;
    const account = request('Conferir saldo', path);
    const entries = request('Conferir extrato', `${path}/ledger`);
    check(entries, {
      'Saldo confere com o extrato': (rows) =>
        Array.isArray(rows) &&
        rows.reduce(
          (sum, row) => sum + (row.type === 'DEBIT' ? -row.amountCents : row.amountCents),
          0,
        ) === account?.balanceCents,
    });
  }
}
