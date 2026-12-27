import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const [, , prefix, multi] = process.argv;
const format = (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });

function result(mode, count) {
  const file = `${prefix}-${mode}-${count}x`;
  const { metrics } = JSON.parse(readFileSync(`load-results/${file}.json`, 'utf8'));
  const duration = metrics['http_req_duration{scenario:finance}'];
  const distribution = Array.from(
    { length: count },
    (_, i) => metrics[`finance_responses{replica:${i}}`]?.count ?? 0,
  );
  const failed = Object.values(metrics).some((m) =>
    Object.values(m.thresholds ?? {}).includes(true),
  );
  return {
    file,
    count,
    distribution,
    failed,
    total: metrics.iterations.count,
    rate: metrics.iterations.rate,
    p95: duration['p(95)'],
    p99: duration['p(99)'],
    errors: metrics.http_req_failed.passes,
    dropped: metrics.dropped_iterations.count,
  };
}

function panel(mode, title, description) {
  const rows = [result(mode, 1), result(mode, Number(multi))];
  console.table(
    rows.map(({ file, distribution, ...r }) => ({ ...r, distribution: distribution.join(' / ') })),
  );
  const max = Math.max(...rows.map((r) => r.rate), 1);
  const change = (key) => {
    if (!rows[0][key]) return '—';
    const delta = (rows[1][key] / rows[0][key] - 1) * 100;
    if (Math.abs(delta) < 0.005) return '0%';
    return `${delta > 0 ? '+' : ''}${format(delta)}%`;
  };
  return `<section><h2>${title}</h2><p>${description}</p>
  <p>Variação com ${Number(multi)} réplicas · vazão <b>${change('rate')}</b> · p95 <b>${change('p95')}</b></p>
  <div class="grid">${rows
    .map((r) => {
      const link = existsSync(`load-results/${r.file}.html`) ? 'html' : 'json';
      return `<article><strong>${r.count}× Finance</strong>
    <span class="${r.failed ? 'bad' : ''}">${r.failed ? 'Limite violado' : 'Dentro dos limites'}</span>
    <h3>${format(r.rate)} <small>req/s em média</small></h3>
    <div class="track"><i style="width:${(100 * r.rate) / max}%"></i></div>
    <p>p95 <b>${format(r.p95)} ms</b> · p99 <b>${format(r.p99)} ms</b></p>
    <p>${format(r.total)} operações · ${r.errors} erros HTTP · ${r.dropped} descartes</p>
    <b>Respostas por réplica</b>
    <div class="track">${r.distribution.map((n) => `<i style="flex:${n}"></i>`).join('')}</div>
    ${r.distribution.map((n, i) => `R${i + 1} · ${format(n)}`).join(' &nbsp; ')}
    <p><a href="${r.file}.${link}">Detalhes do k6 ↗</a></p></article>`;
    })
    .join('')}</div></section>`;
}

const output = `load-results/${prefix}.html`;
writeFileSync(
  output,
  `<!doctype html><html lang="pt-BR"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Finance • Comparação</title>
<style>
body{background:#f2f5fa;color:#142944;font:16px/1.5 system-ui;max-width:1080px;margin:3% auto;padding:0 4%}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(360px,100%),1fr));gap:18px}
article{background:white;border:1px solid #dce3ed;border-radius:16px;padding:24px}
h1,h2,h3{line-height:1.15;margin-bottom:8px}h2{margin-top:36px}h3{font-size:32px}
p,small{color:#506179}small{font-size:15px;font-weight:400}a{color:#164fb4}
span{float:right;font-size:14px;color:#047458}.bad{color:#ba3026}
.track{display:flex;background:#e7edf6;gap:3px;border-radius:6px;overflow:hidden;margin:10px 0}
i{height:10px;background:#265fce}i:nth-child(3n+2){background:#008776}i:nth-child(3n){background:#ac66cc}
</style><main><b>k6 → Gateway → HAProxy → Finance → PostgreSQL</b>
<h1>Uma ou várias réplicas?</h1>
${panel('read', 'Consultas de saldo', `Pico programado de ${format(Number(process.env.PEAK_RPS))} req/s. A média inclui subida, patamar e descida.`)}
${panel('deposit', 'Depósitos na mesma conta', `${Number(process.env.VUS)} usuários virtuais, um centavo por operação. O teste confere saldo e extrato.`)}
<p>As barras de vazão usam a maior média de cada cenário como referência. Os percentis incluem todo o caminho HTTP da operação.</p></main></html>`,
);
console.log(output);
