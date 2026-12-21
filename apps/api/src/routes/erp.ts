import { Router } from 'express';
import { z } from 'zod';
import { q, tx, h, body, uuid, actorOf, audit, notFound, AppError, type Db } from '../lib/core.js';
import { role } from '../lib/auth.js';
import * as E from '../lib/erp.js';

export const erp = Router();
const ADMIN = 'admin' as const;
const page = (req: any) => { const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 100); const p = Math.max(Number(req.query.page) || 1, 1); return { limit, offset: (p - 1) * limit, page: p }; };
const key = (req: any) => {
  const k = req.get('idempotency-key');
  if (!k || k.length < 8 || k.length > 80) throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header (8-80 characters) so a retry cannot post twice');
  return k as string;
};
/** Runs a posting in one transaction. A repeated key returns the original result instead of posting again. */
async function idem(table: string, req: any, res: any, run: (db: Db, k: string) => Promise<any>, shape: (row: any) => any) {
  const k = key(req), org = req.user.org_id;
  const find = async () => (await q(`SELECT * FROM ${table} WHERE org_id=$1 AND idempotency_key=$2`, [org, k]))[0];
  const prior = await find();
  if (prior) return res.status(200).json({ ...shape(prior), alreadyExisted: true });
  try { const r = await tx((db) => run(db, k)); res.status(201).json({ ...r, alreadyExisted: false }); }
  catch (e: any) {
    // A concurrent request with the same key may have won the race: if the key now exists, that is the answer.
    const p = await find(); if (p) return res.status(200).json({ ...shape(p), alreadyExisted: true });
    throw e;
  }
}

// ----- master data -----
erp.get('/accounts', h(async (req, res) => res.json(await q(`SELECT a.id,a.code,a.name,a.type,a.active, COALESCE(SUM(l.debit-l.credit),0)::bigint AS balance FROM accounts a LEFT JOIN journal_lines l ON l.account_id=a.id WHERE a.org_id=$1 GROUP BY a.id ORDER BY a.code`, [req.user.org_id]))));
erp.post('/accounts', role('finance', ADMIN), h(async (req, res) => {
  const b = body(z.object({ code: z.string().regex(/^\d{4,6}$/), name: z.string().trim().min(2).max(80), type: z.enum(['asset', 'liability', 'equity', 'revenue', 'expense']) }), req);
  const [r] = await q('INSERT INTO accounts(org_id,code,name,type) VALUES ($1,$2,$3,$4) RETURNING id', [req.user.org_id, b.code, b.name, b.type]);
  await audit({ query: pq }, actorOf(req), 'account.create', 'account', r.id, b); res.status(201).json(r);
}));
const pq = (sql: string, p?: unknown[]) => q(sql, p).then((rows) => ({ rows })) as any;
erp.get('/vendors', h(async (req, res) => res.json(await q('SELECT id,code,name,email,terms_days,active FROM vendors WHERE org_id=$1 ORDER BY name', [req.user.org_id]))));
erp.post('/vendors', role('procurement', 'finance', ADMIN), h(async (req, res) => {
  const b = body(z.object({ code: z.string().trim().min(2).max(12), name: z.string().trim().min(2).max(100), email: z.email().optional(), termsDays: z.int().min(0).max(365).default(30) }), req);
  const [r] = await q('INSERT INTO vendors(org_id,code,name,email,terms_days) VALUES ($1,$2,$3,$4,$5) RETURNING id', [req.user.org_id, b.code, b.name, b.email ?? null, b.termsDays]);
  await audit({ query: pq }, actorOf(req), 'vendor.create', 'vendor', r.id, { code: b.code }); res.status(201).json(r);
}));
erp.get('/customers', role('sales', 'finance', 'manager', ADMIN), h(async (req, res) => res.json(await q(`SELECT c.id,c.code,c.name,c.email,c.credit_limit,c.terms_days, COALESCE((SELECT SUM(total-paid) FROM sales_invoices i WHERE i.customer_id=c.id),0)::bigint AS outstanding FROM customers c WHERE c.org_id=$1 ORDER BY c.name`, [req.user.org_id]))));
erp.post('/customers', role('sales', ADMIN), h(async (req, res) => {
  const b = body(z.object({ code: z.string().trim().min(2).max(12), name: z.string().trim().min(2).max(100), email: z.email().optional(), creditLimit: z.int().min(0).default(0) }), req);
  const [r] = await q('INSERT INTO customers(org_id,code,name,email,credit_limit) VALUES ($1,$2,$3,$4,$5) RETURNING id', [req.user.org_id, b.code, b.name, b.email ?? null, b.creditLimit]);
  await audit({ query: pq }, actorOf(req), 'customer.create', 'customer', r.id, { code: b.code }); res.status(201).json(r);
}));
erp.get('/items', h(async (req, res) => res.json(await q(`SELECT i.id,i.sku,i.name,i.uom,i.sale_price,i.tax_bps,i.reorder_level,i.reorder_qty, COALESCE(SUM(s.qty),0)::int AS on_hand FROM items i LEFT JOIN stock_levels s ON s.item_id=i.id WHERE i.org_id=$1 AND i.active GROUP BY i.id ORDER BY i.sku`, [req.user.org_id]))));
erp.post('/items', role('procurement', ADMIN), h(async (req, res) => {
  const b = body(z.object({ sku: z.string().trim().min(2).max(24), name: z.string().trim().min(2).max(100), salePrice: z.int().min(0), taxBps: z.int().min(0).max(5000).default(1800), reorderLevel: z.int().min(0).default(0), reorderQty: z.int().min(0).default(0) }), req);
  const [r] = await q('INSERT INTO items(org_id,sku,name,sale_price,tax_bps,reorder_level,reorder_qty) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [req.user.org_id, b.sku, b.name, b.salePrice, b.taxBps, b.reorderLevel, b.reorderQty]);
  await audit({ query: pq }, actorOf(req), 'item.create', 'item', r.id, { sku: b.sku }); res.status(201).json(r);
}));
erp.get('/warehouses', h(async (req, res) => res.json(await q('SELECT id,code,name FROM warehouses WHERE org_id=$1 ORDER BY code', [req.user.org_id]))));

// ----- procurement -----
erp.get('/purchase-orders', role('procurement', 'warehouse', 'finance', 'manager', ADMIN), h(async (req, res) => {
  const { limit, offset, page: p } = page(req); const st = typeof req.query.status === 'string' ? req.query.status : null;
  const rows = await q(`SELECT p.id,p.po_no,p.status,p.total,p.created_at,v.name AS vendor, u.name AS requested_by, count(*) OVER()::int AS n FROM purchase_orders p JOIN vendors v ON v.id=p.vendor_id JOIN users u ON u.id=p.requested_by WHERE p.org_id=$1 AND ($2::text IS NULL OR p.status=$2) ORDER BY p.created_at DESC LIMIT $3 OFFSET $4`, [req.user.org_id, st, limit, offset]);
  res.json({ page: p, limit, total: rows[0]?.n ?? 0, items: rows.map(({ n, ...r }) => r) });
}));
erp.get('/purchase-orders/:id', role('procurement', 'warehouse', 'finance', 'manager', ADMIN), h(async (req, res) => {
  const [po] = await q('SELECT p.*, v.name AS vendor FROM purchase_orders p JOIN vendors v ON v.id=p.vendor_id WHERE p.id=$1 AND p.org_id=$2', [uuid(req.params.id), req.user.org_id]);
  if (!po) throw notFound('Purchase order');
  const lines = await q('SELECT l.*, i.sku, i.name FROM po_lines l JOIN items i ON i.id=l.item_id WHERE l.po_id=$1 ORDER BY i.sku', [po.id]);
  const approvals = await q('SELECT a.id,a.status,a.comment,a.decided_at,u.name AS decided_by FROM approvals a LEFT JOIN users u ON u.id=a.decided_by WHERE a.entity_id=$1 ORDER BY a.created_at', [po.id]);
  res.json({ ...po, lines, approvals });
}));
erp.post('/purchase-orders', role('procurement', ADMIN), h(async (req, res) => res.status(201).json(await tx((db) => E.createPO(db, actorOf(req), body(E.poIn, req))))));
erp.post('/purchase-orders/:id/submit', role('procurement', ADMIN), h(async (req, res) => res.json(await tx((db) => E.submitPO(db, actorOf(req), uuid(req.params.id))))));
erp.post('/purchase-orders/:id/cancel', role('procurement', ADMIN), h(async (req, res) => {
  const id = uuid(req.params.id);
  const r = await q(`UPDATE purchase_orders SET status='cancelled' WHERE id=$1 AND org_id=$2 AND status IN ('draft','pending_approval','rejected') RETURNING id`, [id, req.user.org_id]);
  if (!r.length) throw new AppError(409, 'INVALID_STATE', 'Only draft, pending or rejected orders can be cancelled');
  await q(`UPDATE approvals SET status='rejected', comment='Order cancelled', decided_at=now() WHERE entity_id=$1 AND status='pending'`, [id]);
  await audit({ query: pq }, actorOf(req), 'po.cancel', 'purchase_order', id); res.json({ id, status: 'cancelled' });
}));

erp.get('/approvals', role('manager', 'finance', ADMIN, 'procurement'), h(async (req, res) => {
  const st = req.query.status === 'all' ? null : 'pending';
  res.json(await q(`SELECT a.id,a.entity_type,a.entity_id,a.entity_ref,a.amount,a.status,a.comment,a.created_at,r.name AS requested_by, (a.amount <= $3 AND a.requested_by <> $4 AND $5 IN ('manager','finance','admin')) AS can_decide
    FROM approvals a JOIN users r ON r.id=a.requested_by WHERE a.org_id=$1 AND ($2::text IS NULL OR a.status=$2) ORDER BY a.created_at DESC LIMIT 100`, [req.user.org_id, st, req.user.approval_limit, req.user.id, req.user.role]));
}));
erp.post('/approvals/:id/:decision', role('manager', 'finance', ADMIN), h(async (req, res) => {
  const d = z.enum(['approve', 'reject']).parse(req.params.decision);
  const b = body(z.object({ comment: z.string().max(300).optional() }), req);
  res.json(await tx((db) => E.decideApproval(db, actorOf(req), req.user, uuid(req.params.id), d === 'approve' ? 'approved' : 'rejected', b.comment)));
}));

// ----- inventory -----
erp.get('/stock', role('warehouse', 'procurement', 'sales', 'finance', 'manager', ADMIN), h(async (req, res) => res.json(await q(
  `SELECT i.sku,i.name,w.code AS warehouse,w.id AS warehouse_id,i.id AS item_id,s.qty,s.value,i.reorder_level, (s.qty <= i.reorder_level) AS low FROM stock_levels s JOIN items i ON i.id=s.item_id JOIN warehouses w ON w.id=s.warehouse_id
   WHERE s.org_id=$1 AND ($2::uuid IS NULL OR s.warehouse_id=$2) ORDER BY i.sku,w.code`, [req.user.org_id, req.user.warehouse_id]))));
erp.get('/stock-ledger', role('warehouse', 'finance', 'manager', ADMIN), h(async (req, res) => {
  const { limit, offset } = page(req); const item = req.query.itemId ? uuid(req.query.itemId) : null;
  res.json(await q(`SELECT l.id,i.sku,w.code AS warehouse,l.qty_delta,l.value_delta,l.balance_qty,l.balance_value,l.source_key,l.created_at FROM stock_ledger l JOIN items i ON i.id=l.item_id JOIN warehouses w ON w.id=l.warehouse_id
    WHERE l.org_id=$1 AND ($2::uuid IS NULL OR l.item_id=$2) AND ($3::uuid IS NULL OR l.warehouse_id=$3) ORDER BY l.id DESC LIMIT $4 OFFSET $5`, [req.user.org_id, item, req.user.warehouse_id, limit, offset]));
}));
erp.get('/goods-receipts', role('warehouse', 'procurement', 'finance', 'manager', ADMIN), h(async (req, res) => res.json(await q(
  `SELECT g.id,g.grn_no,g.status,g.value,g.created_at,p.po_no,w.code AS warehouse FROM goods_receipts g JOIN purchase_orders p ON p.id=g.po_id JOIN warehouses w ON w.id=g.warehouse_id WHERE g.org_id=$1 ORDER BY g.created_at DESC LIMIT 100`, [req.user.org_id]))));
erp.post('/goods-receipts', role('warehouse', ADMIN), h(async (req, res) => {
  const b = body(E.grnIn, req); const fail = process.env.NODE_ENV === 'test' ? req.get('x-fail-at') ?? undefined : undefined;
  await idem('goods_receipts', req, res, (db, k) => E.receiveGoods(db, actorOf(req), req.user, k, b, fail), (r) => ({ id: r.id, grnNo: r.grn_no, value: r.value }));
}));
erp.post('/goods-receipts/:id/reverse', role('warehouse', 'finance', ADMIN), h(async (req, res) => res.json(await tx((db) => E.reverseGRN(db, actorOf(req), req.user, uuid(req.params.id))))));

// ----- vendor bills -----
erp.get('/bills', role('finance', 'procurement', 'manager', ADMIN), h(async (req, res) => res.json(await q(
  `SELECT b.id,b.bill_no,b.status,b.total,b.paid,b.price_variance,b.bill_date,b.due_date,v.name AS vendor,p.po_no FROM vendor_bills b JOIN vendors v ON v.id=b.vendor_id JOIN purchase_orders p ON p.id=b.po_id WHERE b.org_id=$1 ORDER BY b.created_at DESC LIMIT 100`, [req.user.org_id]))));
erp.post('/bills', role('finance', ADMIN), h(async (req, res) => res.status(201).json(await tx((db) => E.postBill(db, actorOf(req), body(E.billIn, req))))));
erp.post('/bills/:id/void', role('finance', ADMIN), h(async (req, res) => res.json(await tx((db) => E.voidBill(db, actorOf(req), uuid(req.params.id))))));

// ----- sales -----
erp.get('/sales-orders', role('sales', 'warehouse', 'finance', 'manager', ADMIN), h(async (req, res) => {
  const { limit, offset, page: p } = page(req);
  const rows = await q(`SELECT s.id,s.so_no,s.status,s.total,s.created_at,c.name AS customer,w.code AS warehouse, count(*) OVER()::int AS n FROM sales_orders s JOIN customers c ON c.id=s.customer_id JOIN warehouses w ON w.id=s.warehouse_id WHERE s.org_id=$1 AND ($2::uuid IS NULL OR s.warehouse_id=$2) ORDER BY s.created_at DESC LIMIT $3 OFFSET $4`, [req.user.org_id, req.user.warehouse_id, limit, offset]);
  res.json({ page: p, limit, total: rows[0]?.n ?? 0, items: rows.map(({ n, ...r }) => r) });
}));
erp.get('/sales-orders/:id', role('sales', 'warehouse', 'finance', 'manager', ADMIN), h(async (req, res) => {
  const [so] = await q('SELECT s.*, c.name AS customer FROM sales_orders s JOIN customers c ON c.id=s.customer_id WHERE s.id=$1 AND s.org_id=$2', [uuid(req.params.id), req.user.org_id]);
  if (!so) throw notFound('Sales order');
  res.json({ ...so, lines: await q('SELECT l.*, i.sku, i.name FROM so_lines l JOIN items i ON i.id=l.item_id WHERE l.so_id=$1 ORDER BY i.sku', [so.id]) });
}));
erp.post('/sales-orders', role('sales', ADMIN), h(async (req, res) => res.status(201).json(await tx((db) => E.createSO(db, actorOf(req), body(E.soIn, req))))));
erp.post('/sales-orders/:id/confirm', role('sales', ADMIN), h(async (req, res) => res.json(await tx((db) => E.confirmSO(db, actorOf(req), uuid(req.params.id))))));
erp.post('/shipments', role('warehouse', ADMIN), h(async (req, res) => {
  const b = body(E.shipIn, req); const fail = process.env.NODE_ENV === 'test' ? req.get('x-fail-at') ?? undefined : undefined;
  await idem('shipments', req, res, (db, k) => E.shipGoods(db, actorOf(req), req.user, k, b, fail), (r) => ({ id: r.id, shipNo: r.ship_no, cogs: r.cogs }));
}));
erp.get('/sales-invoices', role('sales', 'finance', 'manager', ADMIN), h(async (req, res) => res.json(await q(
  `SELECT i.id,i.inv_no,i.status,i.total,i.paid,i.invoice_date,i.due_date,c.name AS customer,s.so_no FROM sales_invoices i JOIN customers c ON c.id=i.customer_id JOIN sales_orders s ON s.id=i.so_id WHERE i.org_id=$1 ORDER BY i.created_at DESC LIMIT 100`, [req.user.org_id]))));
erp.post('/sales-invoices', role('finance', ADMIN), h(async (req, res) => {
  const b = body(E.invIn, req);
  await idem('sales_invoices', req, res, (db, k) => E.invoiceSO(db, actorOf(req), k, b), (r) => ({ id: r.id, invNo: r.inv_no, total: r.total }));
}));

// ----- payments and general ledger -----
erp.get('/payments', role('finance', 'manager', ADMIN), h(async (req, res) => res.json(await q('SELECT id,pay_no,direction,amount,method,reference,created_at FROM payments WHERE org_id=$1 ORDER BY created_at DESC LIMIT 100', [req.user.org_id]))));
erp.post('/payments', role('finance', ADMIN), h(async (req, res) => {
  const b = body(E.payIn, req);
  await idem('payments', req, res, (db, k) => E.recordPayment(db, actorOf(req), k, b), (r) => ({ id: r.id, payNo: r.pay_no, amount: r.amount }));
}));
erp.get('/journal-entries', role('finance', 'manager', ADMIN), h(async (req, res) => {
  const { limit, offset } = page(req);
  res.json(await q(`SELECT e.id,e.entry_no,e.entry_date,e.memo,e.source_key,e.reversal_of, SUM(l.debit)::bigint AS total FROM journal_entries e JOIN journal_lines l ON l.entry_id=e.id WHERE e.org_id=$1 GROUP BY e.id ORDER BY e.created_at DESC, e.entry_no DESC LIMIT $2 OFFSET $3`, [req.user.org_id, limit, offset]));
}));
erp.get('/journal-entries/:id', role('finance', 'manager', ADMIN), h(async (req, res) => {
  const [e] = await q('SELECT * FROM journal_entries WHERE id=$1 AND org_id=$2', [uuid(req.params.id), req.user.org_id]);
  if (!e) throw notFound('Journal entry');
  res.json({ ...e, lines: await q('SELECT a.code,a.name,l.debit,l.credit FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE l.entry_id=$1 ORDER BY l.credit, a.code', [e.id]) });
}));
erp.post('/journal-entries', role('finance', ADMIN), h(async (req, res) => {
  const b = body(E.manualJournalIn, req);
  const r = await tx(async (db) => { const x = await E.postJournal(db, actorOf(req), { memo: b.memo, date: b.date, sourceKey: `manual:${crypto.randomUUID()}`, lines: b.lines }); await audit(db, actorOf(req), 'journal.manual', 'journal_entry', x.id, { memo: b.memo, total: x.total }); return x; });
  res.status(201).json(r);
}));
erp.get('/periods', role('finance', 'manager', ADMIN), h(async (req, res) => res.json(await q('SELECT period,status,closed_at FROM fiscal_periods WHERE org_id=$1 ORDER BY period DESC', [req.user.org_id]))));
erp.post('/periods/:period/:action', role('finance', ADMIN), h(async (req, res) => {
  const period = z.string().regex(/^\d{4}-\d{2}$/).parse(req.params.period); const act = z.enum(['close', 'reopen']).parse(req.params.action);
  if (act === 'reopen' && req.user.role !== 'admin') throw new AppError(403, 'ROLE_NOT_ALLOWED', 'Only an administrator can reopen a period');
  if (act === 'close' && period > new Date().toISOString().slice(0, 7)) throw new AppError(422, 'FUTURE_PERIOD', 'A future period cannot be closed');
  await q(`INSERT INTO fiscal_periods(org_id,period,status,closed_by,closed_at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (org_id,period) DO UPDATE SET status=$3, closed_by=$4, closed_at=$5`,
    [req.user.org_id, period, act === 'close' ? 'closed' : 'open', act === 'close' ? req.user.id : null, act === 'close' ? new Date() : null]);
  await audit({ query: pq }, actorOf(req), `period.${act}`, 'period', period); res.json({ period, status: act === 'close' ? 'closed' : 'open' });
}));
erp.get('/audit', role('finance', 'manager', ADMIN), h(async (req, res) => {
  const { limit, offset } = page(req);
  res.json(await q(`SELECT a.id,a.action,a.entity_type,a.entity_id,a.meta,a.request_id,a.at,u.name AS actor FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id WHERE a.org_id=$1 ORDER BY a.id DESC LIMIT $2 OFFSET $3`, [req.user.org_id, limit, offset]));
}));
