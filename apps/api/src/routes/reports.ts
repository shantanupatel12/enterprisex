import { Router } from 'express';
import { z } from 'zod';
import { q, h, body, AppError } from '../lib/core.js';
import { role } from '../lib/auth.js';

export const reports = Router();
const FIN = ['finance', 'manager', 'admin'] as const;
const bal = async (org: string, code: string) => Number((await q(`SELECT COALESCE(SUM(l.debit-l.credit),0)::bigint AS b FROM journal_lines l JOIN accounts a ON a.id=l.account_id JOIN journal_entries e ON e.id=l.entry_id WHERE a.org_id=$1 AND a.code=$2`, [org, code]))[0].b);

/** Which numbers a role may see. Everyone gets a dashboard, but only the sections they work with. */
reports.get('/reports/dashboard', h(async (req, res) => {
  const org = req.user.org_id, r = req.user.role, out: Record<string, unknown> = {};
  const fin = ['finance', 'manager', 'admin'].includes(r);
  if (fin) {
    const [ar] = await q(`SELECT COALESCE(SUM(total-paid),0)::bigint AS v, count(*) FILTER (WHERE due_date<current_date AND total>paid)::int AS overdue FROM sales_invoices WHERE org_id=$1`, [org]);
    const [ap] = await q(`SELECT COALESCE(SUM(total-paid),0)::bigint AS v, count(*) FILTER (WHERE due_date<current_date AND total>paid)::int AS overdue FROM vendor_bills WHERE org_id=$1 AND status<>'void'`, [org]);
    const [rev] = await q(`SELECT COALESCE(SUM(l.credit-l.debit),0)::bigint AS v FROM journal_lines l JOIN accounts a ON a.id=l.account_id JOIN journal_entries e ON e.id=l.entry_id WHERE a.org_id=$1 AND a.type='revenue' AND e.period=to_char(current_date,'YYYY-MM')`, [org]);
    Object.assign(out, { finance: { cash: await bal(org, '1000'), receivables: ar.v, receivablesOverdue: ar.overdue, payables: ap.v, payablesOverdue: ap.overdue, revenueThisMonth: rev.v } });
  }
  if (['procurement', 'manager', 'admin', 'finance'].includes(r)) {
    const rows = await q(`SELECT status, count(*)::int AS n, COALESCE(SUM(total),0)::bigint AS total FROM purchase_orders WHERE org_id=$1 GROUP BY status`, [org]);
    out.procurement = { byStatus: rows, pendingApprovals: (await q(`SELECT count(*)::int AS n FROM approvals WHERE org_id=$1 AND status='pending'`, [org]))[0].n };
  }
  if (['warehouse', 'procurement', 'sales', 'manager', 'admin', 'finance'].includes(r)) {
    const [s] = await q(`SELECT COALESCE(SUM(s.value),0)::bigint AS value, COALESCE(SUM(s.qty),0)::int AS units FROM stock_levels s WHERE s.org_id=$1 AND ($2::uuid IS NULL OR s.warehouse_id=$2)`, [org, req.user.warehouse_id]);
    const low = await q(`SELECT i.sku,i.name,COALESCE(SUM(s.qty),0)::int AS on_hand,i.reorder_level FROM items i LEFT JOIN stock_levels s ON s.item_id=i.id WHERE i.org_id=$1 AND i.active GROUP BY i.id HAVING COALESCE(SUM(s.qty),0) <= i.reorder_level AND i.reorder_level>0 ORDER BY i.sku`, [org]);
    out.inventory = { value: s.value, units: s.units, lowStock: low };
  }
  if (['sales', 'manager', 'admin', 'finance'].includes(r)) {
    out.sales = { byStatus: await q(`SELECT status, count(*)::int AS n, COALESCE(SUM(total),0)::bigint AS total FROM sales_orders WHERE org_id=$1 GROUP BY status`, [org]) };
  }
  res.json(out);
}));

reports.get('/reports/trial-balance', role(...FIN), h(async (req, res) => {
  const rows = await q(`SELECT a.code,a.name,a.type, COALESCE(SUM(l.debit),0)::bigint AS debit, COALESCE(SUM(l.credit),0)::bigint AS credit FROM accounts a LEFT JOIN journal_lines l ON l.account_id=a.id WHERE a.org_id=$1 GROUP BY a.id ORDER BY a.code`, [req.user.org_id]);
  const d = rows.reduce((s, r) => s + r.debit, 0), c = rows.reduce((s, r) => s + r.credit, 0);
  res.json({ rows, totalDebit: d, totalCredit: c, balanced: d === c });
}));
reports.get('/reports/pnl', role(...FIN), h(async (req, res) => {
  const rows = await q(`SELECT a.code,a.name,a.type, COALESCE(SUM(l.credit-l.debit),0)::bigint AS amount FROM accounts a LEFT JOIN journal_lines l ON l.account_id=a.id WHERE a.org_id=$1 AND a.type IN ('revenue','expense') GROUP BY a.id ORDER BY a.code`, [req.user.org_id]);
  const revenue = rows.filter((r) => r.type === 'revenue').reduce((s, r) => s + r.amount, 0), expenses = -rows.filter((r) => r.type === 'expense').reduce((s, r) => s + r.amount, 0);
  res.json({ rows, revenue, expenses, profit: revenue - expenses });
}));
reports.get('/reports/balance-sheet', role(...FIN), h(async (req, res) => {
  const rows = await q(`SELECT a.code,a.name,a.type, COALESCE(SUM(l.debit-l.credit),0)::bigint AS net FROM accounts a LEFT JOIN journal_lines l ON l.account_id=a.id WHERE a.org_id=$1 GROUP BY a.id ORDER BY a.code`, [req.user.org_id]);
  const sum = (t: string, sign: number) => rows.filter((r) => r.type === t).reduce((s, r) => s + sign * r.net, 0);
  const assets = sum('asset', 1), liabilities = sum('liability', -1), equity = sum('equity', -1), earnings = -(sum('revenue', 1) + sum('expense', 1));
  res.json({ assets, liabilities, equity, currentEarnings: earnings, balanced: assets === liabilities + equity + earnings });
}));
const aging = (table: string, party: string, join: string, extra = '') => `SELECT d.id, d.${table === 'sales_invoices' ? 'inv_no' : 'bill_no'} AS ref, p.name AS party, d.total-d.paid AS outstanding, d.due_date, GREATEST(current_date-d.due_date,0)::int AS days_overdue,
  CASE WHEN current_date<=d.due_date THEN 'current' WHEN current_date-d.due_date<=30 THEN '1-30' WHEN current_date-d.due_date<=60 THEN '31-60' ELSE '60+' END AS bucket
  FROM ${table} d JOIN ${join} p ON p.id=d.${party} WHERE d.org_id=$1 AND d.total>d.paid ${extra} ORDER BY d.due_date`;
reports.get('/reports/ar-aging', role(...FIN), h(async (req, res) => res.json(await q(aging('sales_invoices', 'customer_id', 'customers'), [req.user.org_id]))));
reports.get('/reports/ap-aging', role(...FIN, 'procurement'), h(async (req, res) => res.json(await q(aging('vendor_bills', 'vendor_id', 'vendors', `AND d.status<>'void'`), [req.user.org_id]))));
reports.get('/reports/stock-valuation', role('warehouse', 'finance', 'manager', 'admin', 'procurement'), h(async (req, res) => {
  const rows = await q(`SELECT i.sku,i.name,COALESCE(SUM(s.qty),0)::int AS qty, COALESCE(SUM(s.value),0)::bigint AS value FROM items i LEFT JOIN stock_levels s ON s.item_id=i.id AND ($2::uuid IS NULL OR s.warehouse_id=$2) WHERE i.org_id=$1 GROUP BY i.id ORDER BY i.sku`, [req.user.org_id, req.user.warehouse_id]);
  const total = rows.reduce((s, r) => s + r.value, 0);
  res.json({ rows: rows.map((r) => ({ ...r, avgCost: r.qty ? Math.round(r.value / r.qty) : 0 })), total, glInventory: req.user.warehouse_id ? null : await bal(req.user.org_id, '1200') });
}));

/** Cross-module consistency: every subledger must agree with the general ledger. This is the first thing to run in an incident. */
export async function integrity(org: string) {
  const one = async (sql: string) => Number((await q(sql, [org]))[0].v);
  const checks = [
    { name: 'Every journal entry balances', expected: 0, actual: await one(`SELECT count(*)::int AS v FROM (SELECT e.id FROM journal_entries e JOIN journal_lines l ON l.entry_id=e.id WHERE e.org_id=$1 GROUP BY e.id HAVING SUM(l.debit)<>SUM(l.credit)) x`) },
    { name: 'Stock subledger value = Inventory account (1200)', expected: await bal(org, '1200'), actual: await one(`SELECT COALESCE(SUM(value),0)::bigint AS v FROM stock_levels WHERE org_id=$1`) },
    { name: 'Stock ledger quantity = stock levels quantity', expected: await one(`SELECT COALESCE(SUM(qty),0)::bigint AS v FROM stock_levels WHERE org_id=$1`), actual: await one(`SELECT COALESCE(SUM(qty_delta),0)::bigint AS v FROM stock_ledger WHERE org_id=$1`) },
    { name: 'Open vendor bills = Accounts payable (2000)', expected: -(await bal(org, '2000')), actual: await one(`SELECT COALESCE(SUM(total-paid),0)::bigint AS v FROM vendor_bills WHERE org_id=$1 AND status<>'void'`) },
    { name: 'Open sales invoices = Accounts receivable (1100)', expected: await bal(org, '1100'), actual: await one(`SELECT COALESCE(SUM(total-paid),0)::bigint AS v FROM sales_invoices WHERE org_id=$1`) },
    { name: 'Received-not-billed = GRNI account (2100)', expected: -(await bal(org, '2100')), actual: await one(`SELECT COALESCE(SUM((l.received_qty-l.billed_qty)*l.unit_cost),0)::bigint AS v FROM po_lines l JOIN purchase_orders p ON p.id=l.po_id WHERE p.org_id=$1`) },
  ].map((c) => ({ ...c, ok: c.expected === c.actual }));
  return { ok: checks.every((c) => c.ok), checks };
}
reports.get('/reports/integrity', role(...FIN), h(async (req, res) => res.json(await integrity(req.user.org_id))));

// ----- Python finance service (separate process; core workflows never depend on it) -----
async function py(path: string, payload: unknown) {
  const url = process.env.PY_SERVICE_URL;
  if (!url) throw new AppError(503, 'SERVICE_UNAVAILABLE', 'The finance processing service is not configured');
  try {
    const r = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-service-key': process.env.PY_SERVICE_KEY ?? '' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(4000) });
    if (r.status === 422) throw new AppError(422, 'VALIDATION', 'The statement was rejected: ' + JSON.stringify((await r.json()).detail).slice(0, 300));
    if (!r.ok) throw new AppError(502, 'SERVICE_ERROR', 'The finance processing service returned an error');
    return await r.json();
  } catch (e) { if (e instanceof AppError) throw e; throw new AppError(503, 'SERVICE_UNAVAILABLE', 'The finance processing service is not reachable. Core ERP features are unaffected.'); }
}
reports.post('/finance/reconcile', role('finance', 'admin'), h(async (req, res) => {
  const b = body(z.object({ statement: z.array(z.object({ date: z.iso.date(), amount: z.int(), reference: z.string().max(60).default('') })).min(1).max(500) }), req);
  const ledger = await q(`SELECT p.id, p.amount * CASE WHEN p.direction='in' THEN 1 ELSE -1 END AS amount, p.created_at::date::text AS date, COALESCE(p.reference,'') AS reference FROM payments p WHERE p.org_id=$1`, [req.user.org_id]);
  res.json(await py('/reconcile', { statement: b.statement, ledger }));
}));
reports.post('/finance/verify-ledger', role('finance', 'admin'), h(async (req, res) => {
  const rows = await q(`SELECT e.entry_no, a.code, l.debit, l.credit FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id JOIN accounts a ON a.id=l.account_id WHERE e.org_id=$1 ORDER BY e.entry_no LIMIT 20000`, [req.user.org_id]);
  res.json(await py('/ledger/verify', { lines: rows }));
}));
