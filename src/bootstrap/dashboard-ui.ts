/**
 * Painel Web operacional servido em GET / pelo Monólito ou Gateway.
 * Permite demonstrar interativamente os 3 domínios (Estoque, Financeiro e Pedidos),
 * inspecionar a topologia ao vivo (in-process vs http-rpc) e executar testes E2E no navegador com Playwright.
 */
export function renderDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Monólito Modular — Painel Operacional</title>
  <style>
    :root {
      --bg: #0f172a;
      --surface: #1e293b;
      --border: #334155;
      --text: #f8fafc;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --ok: #22c55e;
      --warn: #f59e0b;
      --danger: #ef4444;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    header {
      padding: 1.25rem 2rem;
      border-bottom: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 1rem;
    }
    header h1 { margin: 0; font-size: 1.35rem; }
    .badge {
      display: inline-block;
      padding: 0.2rem 0.6rem;
      border-radius: 999px;
      font-size: 0.8rem;
      font-weight: 600;
      background: #0ea5e933;
      color: var(--accent);
      border: 1px solid #38bdf855;
    }
    .badge.CONFIRMED, .badge.ok { background: #22c55e22; color: var(--ok); border-color: #22c55e55; }
    .badge.CANCELLED { background: #ef444422; color: var(--danger); border-color: #ef444455; }
    .badge.REFUNDED { background: #f59e0b22; color: var(--warn); border-color: #f59e0b55; }
    main {
      max-width: 1280px;
      margin: 0 auto;
      padding: 1.5rem 2rem 3rem;
      display: grid;
      gap: 1.5rem;
    }
    #feedback-banner {
      padding: 0.75rem 1rem;
      border-radius: 0.5rem;
      border: 1px solid var(--border);
      background: var(--surface);
      display: none;
    }
    #feedback-banner.visible { display: block; }
    #feedback-banner.error { border-color: var(--danger); color: #fecaca; }
    #feedback-banner.success { border-color: var(--ok); color: #bbf7d0; }
    .grid-3 {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
      gap: 1.25rem;
    }
    section.card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 0.75rem;
      padding: 1.25rem;
    }
    section.card h2 {
      margin: 0 0 1rem;
      font-size: 1.1rem;
      color: var(--accent);
    }
    form { display: grid; gap: 0.6rem; margin-bottom: 1rem; }
    label { display: grid; gap: 0.25rem; font-size: 0.85rem; color: var(--muted); }
    input {
      padding: 0.5rem 0.65rem;
      border-radius: 0.4rem;
      border: 1px solid var(--border);
      background: #0f172a;
      color: var(--text);
      font-size: 0.9rem;
    }
    button {
      padding: 0.55rem 0.9rem;
      border-radius: 0.4rem;
      border: none;
      background: var(--accent);
      color: #0f172a;
      font-weight: 700;
      cursor: pointer;
    }
    button.secondary {
      background: transparent;
      color: var(--warn);
      border: 1px solid var(--warn);
      padding: 0.3rem 0.6rem;
      font-size: 0.8rem;
    }
    table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
    th, td {
      text-align: left;
      padding: 0.45rem 0.5rem;
      border-bottom: 1px solid var(--border);
    }
    th { color: var(--muted); font-weight: 600; }
    .topology-bar {
      display: flex;
      gap: 0.75rem;
      flex-wrap: wrap;
      align-items: center;
    }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>Monólito Modular — Mini-ERP</h1>
      <small style="color: var(--muted)">Estoque · Financeiro · Pedidos (Saga &amp; Escalabilidade Independente)</small>
    </div>
    <div class="topology-bar" data-testid="topology-bar">
      <span class="badge" data-testid="deployment-mode">modo: carregando...</span>
      <span class="badge" data-testid="instance-id">instância: ...</span>
      <span class="badge" data-testid="transport-summary">transporte: ...</span>
    </div>
  </header>

  <main>
    <div id="feedback-banner" role="status" data-testid="feedback-banner"></div>

    <div class="grid-3">
      <!-- Módulo Inventory -->
      <section class="card" data-testid="inventory-section">
        <h2>Domínio: Inventory (Estoque)</h2>
        <form id="product-form" data-testid="product-form">
          <label>SKU <input name="sku" data-testid="product-sku" placeholder="EX: NOTEBOOK-PRO" required /></label>
          <label>Nome <input name="name" data-testid="product-name" placeholder="Notebook Pro" required /></label>
          <label>Preço (centavos) <input name="unitPriceCents" data-testid="product-price" type="number" value="15000" required /></label>
          <label>Quantidade Inicial <input name="initialQuantity" data-testid="product-qty" type="number" value="10" required /></label>
          <label>Limite Estoque Baixo <input name="lowStockThreshold" data-testid="product-threshold" type="number" value="2" required /></label>
          <button type="submit" data-testid="create-product-btn">Cadastrar Produto</button>
        </form>
        <table>
          <thead>
            <tr><th>SKU</th><th>Preço</th><th>Disp.</th><th>Res.</th></tr>
          </thead>
          <tbody id="products-tbody" data-testid="products-tbody"></tbody>
        </table>
      </section>

      <!-- Módulo Finance -->
      <section class="card" data-testid="finance-section">
        <h2>Domínio: Finance (Financeiro)</h2>
        <form id="account-form" data-testid="account-form">
          <label>Customer ID <input name="customerId" data-testid="account-customer-id" placeholder="cust_01" required /></label>
          <label>Titular <input name="holderName" data-testid="account-holder" placeholder="Maria Silva" required /></label>
          <label>Saldo Inicial (centavos) <input name="initialBalanceCents" data-testid="account-balance" type="number" value="50000" required /></label>
          <label>Limite de Crédito (centavos) <input name="creditLimitCents" data-testid="account-limit" type="number" value="0" required /></label>
          <button type="submit" data-testid="create-account-btn">Abrir Conta</button>
        </form>
        <table>
          <thead>
            <tr><th>Cliente</th><th>Saldo</th><th>Limite</th></tr>
          </thead>
          <tbody id="accounts-tbody" data-testid="accounts-tbody"></tbody>
        </table>
      </section>

      <!-- Módulo Orders -->
      <section class="card" data-testid="orders-section">
        <h2>Domínio: Orders (Checkout Saga)</h2>
        <form id="order-form" data-testid="order-form">
          <label>Customer ID <input name="customerId" data-testid="order-customer-id" placeholder="cust_01" required /></label>
          <label>SKU <input name="sku" data-testid="order-sku" placeholder="NOTEBOOK-PRO" required /></label>
          <label>Quantidade <input name="quantity" data-testid="order-qty" type="number" value="1" required /></label>
          <button type="submit" data-testid="place-order-btn">Criar Pedido</button>
        </form>
        <table>
          <thead>
            <tr><th>Pedido</th><th>Status</th><th>Total</th><th>Ação</th></tr>
          </thead>
          <tbody id="orders-tbody" data-testid="orders-tbody"></tbody>
        </table>
      </section>
    </div>

    <section class="card" data-testid="alerts-section">
      <h2>Eventos Assíncronos — Alertas de Estoque Baixo (inventory → orders)</h2>
      <ul id="alerts-list" data-testid="alerts-list"></ul>
    </section>
  </main>

  <script>
    const fmtBRL = (cents) => 'R$ ' + (Number(cents) / 100).toFixed(2);
    const banner = document.getElementById('feedback-banner');

    function showFeedback(message, kind = 'success') {
      banner.textContent = message;
      banner.className = 'visible ' + kind;
    }

    async function api(path, options = {}) {
      const res = await fetch(path, {
        headers: { 'content-type': 'application/json' },
        ...options,
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.message || 'Erro HTTP ' + res.status);
      }
      return json;
    }

    async function refreshAll() {
      const [topology, products, accounts, orders, alerts] = await Promise.all([
        api('/topology'),
        api('/api/inventory/products'),
        api('/api/finance/accounts'),
        api('/api/orders'),
        api('/api/orders/alerts/low-stock'),
      ]);

      document.querySelector('[data-testid="deployment-mode"]').textContent = 'modo: ' + topology.mode;
      document.querySelector('[data-testid="instance-id"]').textContent = 'instância: ' + topology.instanceId;
      const transportSummary = Object.entries(topology.transportMap)
        .map(([mod, info]) => mod + '=' + info.mode)
        .join(' | ');
      document.querySelector('[data-testid="transport-summary"]').textContent = transportSummary;

      const productsTbody = document.getElementById('products-tbody');
      productsTbody.innerHTML = products.data
        .map(
          (p) =>
            '<tr data-testid="product-row-' + p.sku + '">' +
              '<td>' + p.sku + '</td>' +
              '<td>' + fmtBRL(p.unitPriceCents) + '</td>' +
              '<td data-testid="product-available-' + p.sku + '">' + p.availableQuantity + '</td>' +
              '<td data-testid="product-reserved-' + p.sku + '">' + p.reservedQuantity + '</td>' +
            '</tr>',
        )
        .join('');

      const accountsTbody = document.getElementById('accounts-tbody');
      accountsTbody.innerHTML = accounts.data
        .map(
          (a) =>
            '<tr data-testid="account-row-' + a.customerId + '">' +
              '<td>' + a.customerId + '</td>' +
              '<td data-testid="account-balance-' + a.customerId + '">' + fmtBRL(a.balanceCents) + '</td>' +
              '<td>' + fmtBRL(a.creditLimitCents) + '</td>' +
            '</tr>',
        )
        .join('');

      const ordersTbody = document.getElementById('orders-tbody');
      ordersTbody.innerHTML = orders.data
        .map(
          (o) =>
            '<tr data-testid="order-row-' + o.orderId + '" data-order-status="' + o.status + '">' +
              '<td>' + o.orderId + '</td>' +
              '<td><span class="badge ' + o.status + '">' + o.status + '</span></td>' +
              '<td>' + fmtBRL(o.totalAmountCents) + '</td>' +
              '<td>' +
                (o.status === 'CONFIRMED'
                  ? '<button class="secondary" data-testid="cancel-order-' + o.orderId + '" onclick="cancelOrder(\\'' + o.orderId + '\\')">Estornar</button>'
                  : '-') +
              '</td>' +
            '</tr>',
        )
        .join('');

      const alertsList = document.getElementById('alerts-list');
      alertsList.innerHTML =
        alerts.data.length === 0
          ? '<li>Nenhum alerta de estoque baixo registrado.</li>'
          : alerts.data
              .map(
                (al) =>
                  '<li data-testid="low-stock-alert-' + al.sku + '">SKU ' + al.sku + ' atingiu estoque baixo (' + al.availableQuantity + ' disponíveis)</li>',
              )
              .join('');
    }

    window.cancelOrder = async (orderId) => {
      try {
        await api('/api/orders/' + orderId + '/cancel', {
          method: 'POST',
          body: JSON.stringify({ reason: 'Estorno via painel web' }),
        });
        showFeedback('Pedido ' + orderId + ' estornado com sucesso!', 'success');
        await refreshAll();
      } catch (err) {
        showFeedback(err.message, 'error');
      }
    };

    document.getElementById('product-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const fd = new FormData(event.target);
      try {
        await api('/api/inventory/products', {
          method: 'POST',
          body: JSON.stringify({
            sku: String(fd.get('sku')),
            name: String(fd.get('name')),
            unitPriceCents: Number(fd.get('unitPriceCents')),
            initialQuantity: Number(fd.get('initialQuantity')),
            lowStockThreshold: Number(fd.get('lowStockThreshold')),
          }),
        });
        showFeedback('Produto cadastrado com sucesso!', 'success');
        await refreshAll();
      } catch (err) {
        showFeedback(err.message, 'error');
      }
    });

    document.getElementById('account-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const fd = new FormData(event.target);
      try {
        await api('/api/finance/accounts', {
          method: 'POST',
          body: JSON.stringify({
            customerId: String(fd.get('customerId')),
            holderName: String(fd.get('holderName')),
            initialBalanceCents: Number(fd.get('initialBalanceCents')),
            creditLimitCents: Number(fd.get('creditLimitCents')),
          }),
        });
        showFeedback('Conta financeira aberta com sucesso!', 'success');
        await refreshAll();
      } catch (err) {
        showFeedback(err.message, 'error');
      }
    });

    document.getElementById('order-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const fd = new FormData(event.target);
      try {
        const res = await api('/api/orders', {
          method: 'POST',
          body: JSON.stringify({
            customerId: String(fd.get('customerId')),
            items: [{ sku: String(fd.get('sku')), quantity: Number(fd.get('quantity')) }],
          }),
        });
        const order = res.data;
        if (order.status === 'CONFIRMED') {
          showFeedback('Pedido ' + order.orderId + ' confirmado!', 'success');
        } else {
          showFeedback('Pedido ' + order.orderId + ' cancelado pela Saga: ' + (order.failureReason || ''), 'error');
        }
        await refreshAll();
      } catch (err) {
        showFeedback(err.message, 'error');
      }
    });

    refreshAll().catch((err) => showFeedback(err.message, 'error'));
  </script>
</body>
</html>`;
}
