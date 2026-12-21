// Walkthrough against a running app. Usage: BASE=http://localhost:4000 node e2e/smoke.cjs  (re-seed first)
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:4000';
const out = (n) => `docs/screens/${n}.png`;
(async () => {
  const b = await chromium.launch(); const errors = [];
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => m.type() === 'error' && !/40[19]|422|favicon/.test(m.text()) && errors.push(m.text()));
  const check = (c, m) => { if (!c) errors.push('FAILED: ' + m); };
  const login = async (role) => { await p.goto(BASE); await p.getByRole('button', { name: new RegExp('^' + role, 'i') }).click(); await p.waitForURL(/dashboard/); };
  const logout = async () => { await p.getByRole('button', { name: 'Sign out' }).click(); await p.waitForURL(BASE + '/'); };
  const nav = async (name) => p.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true }).click();
  await p.goto(BASE); await p.screenshot({ path: out('1-login') });

  // Procurement officer raises a purchase order and submits it.
  await login('procurement'); await p.getByText('Welcome').waitFor(); await p.screenshot({ path: out('2-dashboard-procurement') });
  await nav('Procurement'); await p.getByText('New purchase order').waitFor();
  await p.getByLabel('Vendor').selectOption({ label: 'CableWorld Ltd' }); await p.getByLabel('Item 1').selectOption({ index: 5 });
  await p.getByLabel('Quantity').fill('3'); await p.getByLabel('Unit cost in rupees').fill('220');
  await p.getByRole('button', { name: 'Create draft', exact: true }).click(); await p.getByText(/created for/).waitFor();
  await p.getByRole('link', { name: /^PO-/ }).first().click(); await p.getByRole('button', { name: 'Submit for approval' }).click(); await p.getByText('Submitted for approval.').waitFor(); await p.screenshot({ path: out('3-po-submitted') });
  check(await p.getByText('Receive goods').count() === 0, 'procurement must not see Receive goods');
  await logout();

  // Manager: small PO is within the limit, the big laptop PO is not.
  await login('manager'); await nav('Approvals'); await p.getByText('Above your limit').first().waitFor(); await p.screenshot({ path: out('4-approvals-limit') });
  await p.getByRole('button', { name: 'Approve' }).first().click(); await p.getByText('Request approved.').waitFor();
  await logout();

  // Warehouse receives the goods.
  await login('warehouse'); await nav('Procurement'); await p.locator('td').getByText('approved').first().waitFor();
  await p.getByRole('link', { name: /^PO-/ }).first().click(); await p.getByText('Receive goods').waitFor();
  await p.getByRole('button', { name: 'Post goods receipt' }).click(); await p.getByText(/posted: stock and ledger updated/).waitFor(); await p.screenshot({ path: out('5-goods-receipt') });
  await nav('Inventory'); await p.getByText('Stock ledger').waitFor(); await p.screenshot({ path: out('6-inventory') });
  check(await p.getByRole('link', { name: 'Finance', exact: true }).count() === 0, 'warehouse must not see Finance'); await logout();

  // Finance posts the vendor bill (three-way match) and checks integrity.
  await login('finance'); await nav('Procurement'); await p.getByRole('link', { name: /^PO-/ }).first().click();
  await p.getByText('Post vendor bill').waitFor(); await p.getByLabel('Vendor invoice number').fill('E2E-' + Date.now());
  await p.getByLabel(/Bill unit price/).fill('300'); await p.getByRole('button', { name: 'Post bill' }).click(); await p.getByText(/differs from order price/).waitFor(); await p.screenshot({ path: out('7-match-failed') });
  await p.getByLabel(/Bill unit price/).fill('220'); await p.getByRole('button', { name: 'Post bill' }).click(); await p.getByText(/Bill posted/).waitFor();
  await nav('Dashboard'); await p.getByText(/all subledgers agree/).waitFor(); await p.screenshot({ path: out('8-dashboard-finance') });
  await nav('Inventory'); await p.getByText('(reconciled)').waitFor();
  await nav('Reports'); await p.getByText('Integrity checks').waitFor(); check(await p.getByText('MISMATCH').count() === 0, 'integrity mismatch shown'); await p.screenshot({ path: out('9-reports') });
  await nav('Finance'); await p.getByText('Journal entries').waitFor(); await p.screenshot({ path: out('10-finance') });
  await nav('Audit trail'); await p.getByText('Append-only').waitFor(); await logout();

  // Sales and the assistant.
  await login('sales'); await nav('Sales'); await p.getByText('New sales order').waitFor(); await p.screenshot({ path: out('11-sales') });
  await p.getByRole('button', { name: 'Ask assistant' }).click(); await p.getByRole('button', { name: 'Which items are low on stock?' }).click();
  await p.getByTestId('ai-answer').waitFor(); await p.getByText(/Sources:/).waitFor(); await p.screenshot({ path: out('12-assistant') });
  await p.getByLabel('Question').fill('pending approvals'); await p.getByRole('button', { name: 'Ask', exact: true }).click(); await p.getByText(/does not have access/).waitFor();
  await p.getByRole('button', { name: 'Close' }).click(); await logout();

  const m = await ctx.newPage(); await m.setViewportSize({ width: 390, height: 800 }); await m.goto(BASE); await m.getByRole('button', { name: /^admin/i }).click(); await m.waitForURL(/dashboard/); await m.getByText('Welcome').waitFor();
  check(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal overflow on mobile'); await m.screenshot({ path: out('13-mobile') });
  await b.close();
  console.log(errors.length ? 'PROBLEMS:\n' + errors.join('\n') : 'Walkthrough passed with no page errors'); process.exit(errors.length ? 1 : 0);
})();
