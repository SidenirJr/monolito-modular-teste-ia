import { check } from 'k6';
import http from 'k6/http';
import { Counter } from 'k6/metrics';

const target = 'http://gateway:3000/api/finance/accounts';
const ids = __ENV.INSTANCE_IDS.split(',');
const responses = new Counter('finance_responses');

function upstream(response) {
  if (
    response.headers['X-Proxied-By'] !== 'modular-monolith-gateway' ||
    response.headers['X-Instance-Id'] !== 'gateway-load'
  )
    return -1;
  return ids.indexOf(response.headers['X-Upstream-Instance-Id']);
}
const read = __ENV.MODE === 'read';
const deposits = Number(__ENV.DEPOSITS);
const vus = Number(__ENV.VUS);
const peak = Number(__ENV.PEAK_RPS);
const duration = __ENV.STAGE;
const json = { headers: { 'Content-Type': 'application/json' } };

export const options = {
  scenarios: {
    finance: read
      ? {
          executor: 'ramping-arrival-rate',
          startRate: 1,
          timeUnit: '1s',
          preAllocatedVUs: vus,
          maxVUs: Math.max(vus, 100),
          stages: [
            { duration, target: peak },
            { duration, target: peak },
            { duration, target: 1 },
          ],
        }
      : { executor: 'shared-iterations', vus, iterations: deposits, maxDuration: '5m' },
  },
  thresholds: {
    checks: ['rate==1'],
    http_req_failed: ['rate==0'],
    dropped_iterations: ['count==0'],
    'http_req_duration{scenario:finance}': ['p(95)<200', 'p(99)<500'],
    ...Object.fromEntries(ids.map((_, i) => [`finance_responses{replica:${i}}`, ['count>0']])),
  },
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
  const customerId = `k6-${Date.now()}`;
  const created = http.post(
    target,
    JSON.stringify({ customerId, holderName: 'Teste k6', initialBalanceCents: 0 }),
    json,
  );
  if (created.status !== 201) throw new Error(`Falha ao criar conta: ${created.body}`);
  return customerId;
}

export default function finance(customerId) {
  const url = `${target}/${customerId}`;

  const res = read ? http.get(url) : http.post(`${url}/deposit`, '{"amountCents":1}', json);
  const replica = upstream(res);
  responses.add(1, { replica: String(replica) });
  check(res, {
    'gateway e réplica identificados': () => replica >= 0,
    'resposta válida': (r) =>
      r.status === 200 &&
      r.json('data.customerId') === customerId &&
      (read ? r.json('data.balanceCents') === 0 : r.json('data.balanceCents') > 0),
  });
}

export function teardown(customerId) {
  const expected = read ? 0 : deposits;
  const seen = new Set();
  for (let i = 0; i < ids.length * 3 && seen.size < ids.length; i++) {
    const account = http.get(`${target}/${customerId}`);
    check(account, {
      'saldo final correto': (r) => r.status === 200 && r.json('data.balanceCents') === expected,
    });
    const replica = upstream(account);
    if (replica >= 0) seen.add(replica);
  }
  check(seen, { 'saldo conferido em todas as réplicas': (set) => set.size === ids.length });
  const ledger = http.get(`${target}/${customerId}/ledger`).json('data');
  check(ledger, {
    'extrato sem perdas ou duplicações': (entries) =>
      entries.length === expected &&
      entries.every(
        (e, i) => e.type === 'CREDIT' && e.amountCents === 1 && e.balanceAfterCents === i + 1,
      ),
  });
}
