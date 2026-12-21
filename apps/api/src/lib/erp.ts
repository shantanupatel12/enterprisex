import { z } from 'zod';
import { AppError, notFound, forbidden, audit, type Actor, type Db } from './core.js';
import { mulDivRound, totals, taxOf, addDays, today } from './money.js';
import type { User } from './auth.js';

export const ACC = { bank: '1000', ar: '1100', inv: '1200', inTax: '1300', ap: '2000', grni: '2100', outTax: '2200', equity: '3000', sales: '4000', cogs: '5000', ppv: '5100' } as const;
export const uuidSchema = z.uuid();
const fail = (status: number, code: string, msg: string) => new AppError(status, code, msg);
/** Test-only failure injection, used to prove that a failure in the middle of a workflow rolls everything back. */
export const injected = (at: string | undefined, point: string) => { if (process.env.NODE_ENV === 'test' && at === point) throw new Error(`Injected failure at ${point}`); };

export async function nextNo(db: Db, org: string, key: string, prefix: string) {
  const { rows } = await db.query('INSERT INTO counters(org_id,key,n) VALUES ($1,$2,1) ON CONFLICT (org_id,key) DO UPDATE SET n=counters.n+1 RETURNING n', [org, key]);
  return `${prefix}-${String(rows[0].n).padStart(4, '0')}`;
}

// ---------- general ledger ----------
export interface JLine { code: string; debit?: number; credit?: number; memo?: string }
export async function postJournal(db: Db, a: Actor, p: { date?: string; memo: string; sourceKey: string; lines: JLine[]; reversalOf?: string }) {
  const lines = p.lines.filter((l) => (l.debit ?? 0) > 0 || (l.credit ?? 0) > 0);
  const d = lines.reduce((s, l) => s + (l.debit ?? 0), 0), c = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
  if (lines.length < 2) throw fail(422, 'JOURNAL_TOO_SHORT', 'A journal entry needs at least two lines');
  if (d !== c) throw fail(422, 'JOURNAL_UNBALANCED', `Debits (${d}) and credits (${c}) must be equal`);
  const date = p.date ?? today(), period = date.slice(0, 7);
  await db.query('INSERT INTO fiscal_periods(org_id,period) VALUES ($1,$2) ON CONFLICT DO NOTHING', [a.org_id, period]);
  const [closed] = (await db.query(`SELECT 1 FROM fiscal_periods WHERE org_id=$1 AND period=$2 AND status='closed'`, [a.org_id, period])).rows;
  if (closed) throw fail(409, 'PERIOD_CLOSED', `Period ${period} is closed. Post a correction in an open period instead.`);
  const codes = [...new Set(lines.map((l) => l.code))];
  const accs = (await db.query('SELECT id,code FROM accounts WHERE org_id=$1 AND code = ANY($2) AND active', [a.org_id, codes])).rows;
  const idOf = new Map<string, string>(accs.map((r) => [r.code, r.id]));
  const missing = codes.filter((x) => !idOf.has(x));
  if (missing.length) throw fail(422, 'UNKNOWN_ACCOUNT', `Unknown or inactive account: ${missing.join(', ')}`);
  const entryNo = await nextNo(db, a.org_id, 'JE', 'JE');
  const { rows: [e] } = await db.query(
    'INSERT INTO journal_entries(org_id,entry_no,entry_date,period,memo,source_key,reversal_of,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
    [a.org_id, entryNo, date, period, p.memo, p.sourceKey, p.reversalOf ?? null, a.id]);
  for (const l of lines) await db.query('INSERT INTO journal_lines(entry_id,account_id,debit,credit,memo) VALUES ($1,$2,$3,$4,$5)', [e.id, idOf.get(l.code), l.debit ?? 0, l.credit ?? 0, l.memo ?? null]);
  return { id: e.id as string, entryNo, total: d };
}
export async function reverseEntry(db: Db, a: Actor, sourceKey: string, newKey: string, memo: string) {
  const { rows: [e] } = await db.query('SELECT id FROM journal_entries WHERE org_id=$1 AND source_key=$2', [a.org_id, sourceKey]);
  if (!e) throw notFound('Journal entry');
  const { rows } = await db.query('SELECT a.code, l.debit, l.credit FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE l.entry_id=$1', [e.id]);
  return postJournal(db, a, { memo, sourceKey: newKey, reversalOf: e.id, lines: rows.map((r) => ({ code: r.code, debit: r.credit, credit: r.debit })) });
}

// ---------- inventory (moving-average cost) ----------
export async function stockMove(db: Db, a: Actor, m: { itemId: string; whId: string; qty: number; unitCost?: number; value?: number; sourceKey: string }) {
  await db.query('INSERT INTO stock_levels(org_id,item_id,warehouse_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [a.org_id, m.itemId, m.whId]);
  const { rows: [lv] } = await db.query('SELECT qty,value FROM stock_levels WHERE item_id=$1 AND warehouse_id=$2 FOR UPDATE', [m.itemId, m.whId]);
  let valueDelta: number;
  if (m.qty > 0) valueDelta = m.value ?? m.qty * (m.unitCost ?? 0);
  else {
    const out = -m.qty;
    if (lv.qty < out) throw fail(409, 'INSUFFICIENT_STOCK', `Only ${lv.qty} in stock, ${out} requested`);
    valueDelta = -(m.value ?? (out === lv.qty ? lv.value : mulDivRound(lv.value, out, lv.qty)));
  }
  const qty = lv.qty + m.qty, value = lv.value + valueDelta;
  await db.query('UPDATE stock_levels SET qty=$3, value=$4 WHERE item_id=$1 AND warehouse_id=$2', [m.itemId, m.whId, qty, value]);
  await db.query('INSERT INTO stock_ledger(org_id,item_id,warehouse_id,qty_delta,value_delta,balance_qty,balance_value,source_key,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [a.org_id, m.itemId, m.whId, m.qty, valueDelta, qty, value, m.sourceKey, a.id]);
  return Math.abs(valueDelta);
}
const checkWarehouse = async (db: Db, a: Actor, u: Pick<User, 'warehouse_id' | 'role'>, whId: string) => {
  const { rows: [w] } = await db.query('SELECT id FROM warehouses WHERE id=$1 AND org_id=$2', [whId, a.org_id]);
  if (!w) throw notFound('Warehouse');
  if (u.warehouse_id && u.warehouse_id !== whId) throw forbidden('You can only work in your own warehouse', 'WAREHOUSE_SCOPE');
};

// ---------- procurement ----------
export const poIn = z.object({ vendorId: z.uuid(), notes: z.string().max(500).optional(), viaAi: z.boolean().optional(),
  lines: z.array(z.object({ itemId: z.uuid(), qty: z.int().min(1).max(1_000_000), unitCost: z.int().min(0).max(10_000_000_00) })).min(1).max(50) });
export async function createPO(db: Db, a: Actor, b: z.infer<typeof poIn>) {
  const { rows: [v] } = await db.query('SELECT id FROM vendors WHERE id=$1 AND org_id=$2 AND active', [b.vendorId, a.org_id]);
  if (!v) throw fail(422, 'UNKNOWN_VENDOR', 'Vendor not found or inactive');
  const ids = [...new Set(b.lines.map((l) => l.itemId))];
  const items = (await db.query('SELECT id,tax_bps FROM items WHERE org_id=$1 AND id = ANY($2) AND active', [a.org_id, ids])).rows;
  if (items.length !== ids.length) throw fail(422, 'UNKNOWN_ITEM', 'One or more items were not found');
  const bps = new Map<string, number>(items.map((i) => [i.id, i.tax_bps]));
  const t = totals(b.lines.map((l) => ({ qty: l.qty, unit: l.unitCost, bps: bps.get(l.itemId)! })));
  const poNo = await nextNo(db, a.org_id, 'PO', 'PO');
  const { rows: [po] } = await db.query(
    'INSERT INTO purchase_orders(org_id,po_no,vendor_id,subtotal,tax,total,requested_by,via_ai,notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id',
    [a.org_id, poNo, b.vendorId, t.subtotal, t.tax, t.total, a.id, b.viaAi ?? false, b.notes ?? null]);
  for (const [i, l] of b.lines.entries())
    await db.query('INSERT INTO po_lines(po_id,item_id,qty,unit_cost,tax_bps,tax) VALUES ($1,$2,$3,$4,$5,$6)', [po.id, l.itemId, l.qty, l.unitCost, bps.get(l.itemId), t.lines[i]!.tax]);
  await audit(db, a, 'po.create', 'purchase_order', po.id, { poNo, total: t.total, viaAi: b.viaAi ?? false });
  return { id: po.id as string, poNo, total: t.total };
}
export async function submitPO(db: Db, a: Actor, poId: string) {
  const { rows: [po] } = await db.query('SELECT * FROM purchase_orders WHERE id=$1 AND org_id=$2 FOR UPDATE', [poId, a.org_id]);
  if (!po) throw notFound('Purchase order');
  if (po.status !== 'draft') throw fail(409, 'INVALID_STATE', `A ${po.status} order cannot be submitted`);
  await db.query(`UPDATE purchase_orders SET status='pending_approval' WHERE id=$1`, [poId]);
  const { rows: [ap] } = await db.query(`INSERT INTO approvals(org_id,entity_type,entity_id,entity_ref,amount,requested_by) VALUES ($1,'purchase_order',$2,$3,$4,$5) RETURNING id`, [a.org_id, poId, po.po_no, po.total, po.requested_by]);
  await audit(db, a, 'po.submit', 'purchase_order', poId, { approvalId: ap.id, total: po.total });
  return { approvalId: ap.id as string };
}
export async function decideApproval(db: Db, a: Actor, u: User, id: string, decision: 'approved' | 'rejected', comment?: string) {
  const { rows: [ap] } = await db.query('SELECT * FROM approvals WHERE id=$1 AND org_id=$2 FOR UPDATE', [id, a.org_id]);
  if (!ap) throw notFound('Approval');
  if (ap.status !== 'pending') throw fail(409, 'ALREADY_DECIDED', `This request was already ${ap.status}`);
  if (!['manager', 'finance', 'admin'].includes(u.role)) throw forbidden('Your role cannot decide approvals', 'ROLE_NOT_ALLOWED');
  if (ap.requested_by === u.id) throw forbidden('You cannot approve your own request', 'SELF_APPROVAL');
  if (decision === 'approved' && ap.amount > u.approval_limit) throw forbidden(`Amount exceeds your approval limit`, 'APPROVAL_LIMIT');
  await db.query('UPDATE approvals SET status=$2, decided_by=$3, decided_at=now(), comment=$4 WHERE id=$1', [id, decision, u.id, comment ?? null]);
  if (ap.entity_type === 'purchase_order')
    await db.query(`UPDATE purchase_orders SET status=$2, approved_by=$3, approved_at=now() WHERE id=$1 AND status='pending_approval'`, [ap.entity_id, decision === 'approved' ? 'approved' : 'rejected', u.id]);
  await audit(db, a, `approval.${decision}`, ap.entity_type, ap.entity_id, { approvalId: id, amount: ap.amount, comment: comment ?? null });
  return { id, status: decision };
}

export const grnIn = z.object({ poId: z.uuid(), warehouseId: z.uuid(), lines: z.array(z.object({ poLineId: z.uuid(), qty: z.int().min(1).max(1_000_000) })).min(1).max(50) });
export async function receiveGoods(db: Db, a: Actor, u: User, key: string, b: z.infer<typeof grnIn>, failAt?: string) {
  const { rows: [po] } = await db.query('SELECT * FROM purchase_orders WHERE id=$1 AND org_id=$2 FOR UPDATE', [b.poId, a.org_id]);
  if (!po) throw notFound('Purchase order');
  if (!['approved', 'partially_received'].includes(po.status)) throw fail(409, 'INVALID_STATE', `Goods cannot be received against a ${po.status.replace('_', ' ')} order`);
  await checkWarehouse(db, a, u, b.warehouseId);
  const grnNo = await nextNo(db, a.org_id, 'GRN', 'GRN');
  const { rows: [g] } = await db.query('INSERT INTO goods_receipts(org_id,grn_no,po_id,warehouse_id,value,idempotency_key,received_by) VALUES ($1,$2,$3,$4,0,$5,$6) RETURNING id', [a.org_id, grnNo, b.poId, b.warehouseId, key, a.id]);
  let value = 0;
  for (const l of b.lines) {
    const { rows: [pl] } = await db.query('UPDATE po_lines SET received_qty=received_qty+$3 WHERE id=$1 AND po_id=$2 AND received_qty+$3<=qty RETURNING item_id, unit_cost', [l.poLineId, b.poId, l.qty]);
    if (!pl) throw fail(422, 'OVER_RECEIPT', 'Quantity exceeds what is still open on this order line');
    value += await stockMove(db, a, { itemId: pl.item_id, whId: b.warehouseId, qty: l.qty, unitCost: pl.unit_cost, sourceKey: `grn:${g.id}` });
    await db.query('INSERT INTO grn_lines(grn_id,po_line_id,item_id,qty,unit_cost) VALUES ($1,$2,$3,$4,$5)', [g.id, l.poLineId, pl.item_id, l.qty, pl.unit_cost]);
  }
  injected(failAt, 'after_stock');
  await postJournal(db, a, { memo: `Goods receipt ${grnNo} for ${po.po_no}`, sourceKey: `grn:${g.id}`, lines: [{ code: ACC.inv, debit: value }, { code: ACC.grni, credit: value }] });
  injected(failAt, 'after_journal');
  await db.query('UPDATE goods_receipts SET value=$2 WHERE id=$1', [g.id, value]);
  const { rows: [open] } = await db.query('SELECT count(*)::int AS n FROM po_lines WHERE po_id=$1 AND received_qty<qty', [b.poId]);
  await db.query('UPDATE purchase_orders SET status=$2 WHERE id=$1', [b.poId, open.n ? 'partially_received' : 'received']);
  await audit(db, a, 'grn.post', 'goods_receipt', g.id, { grnNo, poNo: po.po_no, value });
  return { id: g.id as string, grnNo, value };
}
export async function reverseGRN(db: Db, a: Actor, u: User, id: string) {
  const { rows: [g] } = await db.query('SELECT * FROM goods_receipts WHERE id=$1 AND org_id=$2 FOR UPDATE', [id, a.org_id]);
  if (!g) throw notFound('Goods receipt');
  if (g.status !== 'posted') throw fail(409, 'INVALID_STATE', 'This receipt was already reversed');
  await checkWarehouse(db, a, u, g.warehouse_id);
  const { rows: lines } = await db.query('SELECT * FROM grn_lines WHERE grn_id=$1', [id]);
  let value = 0;
  for (const l of lines) {
    const { rows: [pl] } = await db.query('UPDATE po_lines SET received_qty=received_qty-$2 WHERE id=$1 AND received_qty-$2 >= billed_qty RETURNING id', [l.po_line_id, l.qty]);
    if (!pl) throw fail(409, 'ALREADY_BILLED', 'Part of this receipt has already been billed. Void the bill first.');
    value += await stockMove(db, a, { itemId: l.item_id, whId: g.warehouse_id, qty: -l.qty, value: l.qty * l.unit_cost, sourceKey: `grn-rev:${id}` });
  }
  await reverseEntry(db, a, `grn:${id}`, `grn-rev:${id}`, `Reversal of goods receipt ${g.grn_no}`);
  await db.query(`UPDATE goods_receipts SET status='reversed' WHERE id=$1`, [id]);
  const { rows: [open] } = await db.query('SELECT count(*)::int AS n, sum(received_qty)::int AS r FROM po_lines WHERE po_id=$1 AND received_qty<qty', [g.po_id]);
  await db.query(`UPDATE purchase_orders SET status=$2 WHERE id=$1`, [g.po_id, (open.r ?? 0) > 0 || open.n === 0 ? 'partially_received' : 'approved']);
  await audit(db, a, 'grn.reverse', 'goods_receipt', id, { grnNo: g.grn_no, value });
  return { id, status: 'reversed' };
}

export const billIn = z.object({ poId: z.uuid(), billNo: z.string().trim().min(1).max(40), billDate: z.iso.date().optional(),
  lines: z.array(z.object({ poLineId: z.uuid(), qty: z.int().min(1).max(1_000_000), unitCost: z.int().min(0).max(10_000_000_00) })).min(1).max(50) });
/** Three-way match: the bill must agree with the order (price within tolerance) and with what was actually received and not yet billed. */
export async function postBill(db: Db, a: Actor, b: z.infer<typeof billIn>) {
  const { rows: [po] } = await db.query('SELECT p.*, v.terms_days, o.match_tolerance_bps AS tol FROM purchase_orders p JOIN vendors v ON v.id=p.vendor_id JOIN organizations o ON o.id=p.org_id WHERE p.id=$1 AND p.org_id=$2 FOR UPDATE OF p', [b.poId, a.org_id]);
  if (!po) throw notFound('Purchase order');
  if (!['partially_received', 'received', 'billed'].includes(po.status)) throw fail(409, 'INVALID_STATE', 'Nothing has been received on this order yet');
  const date = b.billDate ?? today();
  const problems: string[] = []; const rows: any[] = [];
  for (const l of b.lines) {
    const { rows: [pl] } = await db.query('SELECT * FROM po_lines WHERE id=$1 AND po_id=$2 FOR UPDATE', [l.poLineId, b.poId]);
    if (!pl) throw fail(422, 'UNKNOWN_LINE', 'A bill line does not belong to this order');
    if (l.qty > pl.received_qty - pl.billed_qty) problems.push(`Line ${l.poLineId.slice(0, 8)}: billed ${l.qty}, but only ${pl.received_qty - pl.billed_qty} received and not yet billed`);
    if (Math.abs(l.unitCost - pl.unit_cost) * 10000 > po.tol * pl.unit_cost) problems.push(`Line ${l.poLineId.slice(0, 8)}: price ${l.unitCost} differs from order price ${pl.unit_cost} by more than ${po.tol / 100}%`);
    rows.push({ l, pl });
  }
  if (problems.length) throw new AppError(422, 'MATCH_FAILED', `Three-way match failed. ${problems.join(' ')}`);
  const t = totals(rows.map(({ l, pl }) => ({ qty: l.qty, unit: l.unitCost, bps: pl.tax_bps })));
  const grni = rows.reduce((s, { l, pl }) => s + l.qty * pl.unit_cost, 0), variance = t.subtotal - grni;
  const due = addDays(date, po.terms_days);
  const { rows: [bill] } = await db.query('INSERT INTO vendor_bills(org_id,vendor_id,po_id,bill_no,bill_date,due_date,subtotal,tax,total,price_variance,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id',
    [a.org_id, po.vendor_id, b.poId, b.billNo, date, due, t.subtotal, t.tax, t.total, variance, a.id]);
  for (const [i, { l, pl }] of rows.entries()) {
    await db.query('INSERT INTO bill_lines(bill_id,po_line_id,qty,unit_cost,tax) VALUES ($1,$2,$3,$4,$5)', [bill.id, pl.id, l.qty, l.unitCost, t.lines[i]!.tax]);
    await db.query('UPDATE po_lines SET billed_qty=billed_qty+$2 WHERE id=$1', [pl.id, l.qty]);
  }
  await postJournal(db, a, { date, memo: `Vendor bill ${b.billNo} for ${po.po_no}`, sourceKey: `bill:${bill.id}`, lines: [
    { code: ACC.grni, debit: grni }, { code: ACC.ppv, debit: variance > 0 ? variance : 0, credit: variance < 0 ? -variance : 0 }, { code: ACC.inTax, debit: t.tax }, { code: ACC.ap, credit: t.total }] });
  const { rows: [open] } = await db.query('SELECT count(*)::int AS n FROM po_lines WHERE po_id=$1 AND billed_qty<qty', [b.poId]);
  if (!open.n) await db.query(`UPDATE purchase_orders SET status='billed' WHERE id=$1`, [b.poId]);
  await audit(db, a, 'bill.post', 'vendor_bill', bill.id, { billNo: b.billNo, total: t.total, variance });
  return { id: bill.id as string, total: t.total, priceVariance: variance, dueDate: due };
}
export async function voidBill(db: Db, a: Actor, id: string) {
  const { rows: [bill] } = await db.query('SELECT * FROM vendor_bills WHERE id=$1 AND org_id=$2 FOR UPDATE', [id, a.org_id]);
  if (!bill) throw notFound('Bill');
  if (bill.status === 'void') throw fail(409, 'INVALID_STATE', 'Bill is already void');
  if (bill.paid > 0) throw fail(409, 'ALREADY_PAID', 'A bill with payments cannot be voided');
  await db.query(`UPDATE vendor_bills SET status='void' WHERE id=$1`, [id]);
  await db.query('UPDATE po_lines p SET billed_qty=p.billed_qty-b.qty FROM bill_lines b WHERE b.bill_id=$1 AND b.po_line_id=p.id', [id]);
  await db.query(`UPDATE purchase_orders SET status = CASE WHEN status='billed' THEN 'received' ELSE status END WHERE id=$1`, [bill.po_id]);
  await reverseEntry(db, a, `bill:${id}`, `bill-void:${id}`, `Void of vendor bill ${bill.bill_no}`);
  await audit(db, a, 'bill.void', 'vendor_bill', id, { billNo: bill.bill_no });
  return { id, status: 'void' };
}

// ---------- sales ----------
export const soIn = z.object({ customerId: z.uuid(), warehouseId: z.uuid(), lines: z.array(z.object({ itemId: z.uuid(), qty: z.int().min(1).max(1_000_000), unitPrice: z.int().min(0).max(10_000_000_00).optional() })).min(1).max(50) });
export async function createSO(db: Db, a: Actor, b: z.infer<typeof soIn>) {
  const { rows: [c] } = await db.query('SELECT id FROM customers WHERE id=$1 AND org_id=$2 AND active', [b.customerId, a.org_id]);
  if (!c) throw fail(422, 'UNKNOWN_CUSTOMER', 'Customer not found or inactive');
  const { rows: [w] } = await db.query('SELECT id FROM warehouses WHERE id=$1 AND org_id=$2', [b.warehouseId, a.org_id]);
  if (!w) throw fail(422, 'UNKNOWN_WAREHOUSE', 'Warehouse not found');
  const ids = [...new Set(b.lines.map((l) => l.itemId))];
  const items = (await db.query('SELECT id,tax_bps,sale_price FROM items WHERE org_id=$1 AND id = ANY($2) AND active', [a.org_id, ids])).rows;
  if (items.length !== ids.length) throw fail(422, 'UNKNOWN_ITEM', 'One or more items were not found');
  const it = new Map<string, any>(items.map((i) => [i.id, i]));
  const priced = b.lines.map((l) => ({ ...l, unit: l.unitPrice ?? it.get(l.itemId).sale_price, bps: it.get(l.itemId).tax_bps }));
  const t = totals(priced.map((l) => ({ qty: l.qty, unit: l.unit, bps: l.bps })));
  const soNo = await nextNo(db, a.org_id, 'SO', 'SO');
  const { rows: [so] } = await db.query('INSERT INTO sales_orders(org_id,so_no,customer_id,warehouse_id,subtotal,tax,total,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id', [a.org_id, soNo, b.customerId, b.warehouseId, t.subtotal, t.tax, t.total, a.id]);
  for (const l of priced) await db.query('INSERT INTO so_lines(so_id,item_id,qty,unit_price,tax_bps) VALUES ($1,$2,$3,$4,$5)', [so.id, l.itemId, l.qty, l.unit, l.bps]);
  await audit(db, a, 'so.create', 'sales_order', so.id, { soNo, total: t.total });
  return { id: so.id as string, soNo, total: t.total };
}
export async function confirmSO(db: Db, a: Actor, id: string) {
  const { rows: [so] } = await db.query('SELECT s.*, c.credit_limit FROM sales_orders s JOIN customers c ON c.id=s.customer_id WHERE s.id=$1 AND s.org_id=$2 FOR UPDATE OF s', [id, a.org_id]);
  if (!so) throw notFound('Sales order');
  if (so.status !== 'draft') throw fail(409, 'INVALID_STATE', `A ${so.status.replace('_', ' ')} order cannot be confirmed`);
  if (so.credit_limit > 0) {
    const { rows: [r] } = await db.query(`SELECT COALESCE(SUM(total-paid),0)::bigint AS open FROM sales_invoices WHERE customer_id=$1`, [so.customer_id]);
    if (r.open + so.total > so.credit_limit) throw fail(422, 'CREDIT_LIMIT', `Order would take the customer over their credit limit (open ${r.open} + order ${so.total} > limit ${so.credit_limit})`);
  }
  await db.query(`UPDATE sales_orders SET status='confirmed' WHERE id=$1`, [id]);
  await audit(db, a, 'so.confirm', 'sales_order', id, { soNo: so.so_no });
  return { id, status: 'confirmed' };
}
export const shipIn = z.object({ soId: z.uuid(), lines: z.array(z.object({ soLineId: z.uuid(), qty: z.int().min(1).max(1_000_000) })).min(1).max(50) });
export async function shipGoods(db: Db, a: Actor, u: User, key: string, b: z.infer<typeof shipIn>, failAt?: string) {
  const { rows: [so] } = await db.query('SELECT * FROM sales_orders WHERE id=$1 AND org_id=$2 FOR UPDATE', [b.soId, a.org_id]);
  if (!so) throw notFound('Sales order');
  if (!['confirmed', 'partially_shipped'].includes(so.status)) throw fail(409, 'INVALID_STATE', `A ${so.status.replace('_', ' ')} order cannot be shipped`);
  await checkWarehouse(db, a, u, so.warehouse_id);
  const shipNo = await nextNo(db, a.org_id, 'SHP', 'SHP');
  const { rows: [s] } = await db.query('INSERT INTO shipments(org_id,ship_no,so_id,warehouse_id,cogs,idempotency_key,created_by) VALUES ($1,$2,$3,$4,0,$5,$6) RETURNING id', [a.org_id, shipNo, b.soId, so.warehouse_id, key, a.id]);
  let cogs = 0;
  for (const l of b.lines) {
    const { rows: [sl] } = await db.query('UPDATE so_lines SET shipped_qty=shipped_qty+$3 WHERE id=$1 AND so_id=$2 AND shipped_qty+$3<=qty RETURNING item_id', [l.soLineId, b.soId, l.qty]);
    if (!sl) throw fail(422, 'OVER_SHIPMENT', 'Quantity exceeds what is still open on this order line');
    const cost = await stockMove(db, a, { itemId: sl.item_id, whId: so.warehouse_id, qty: -l.qty, sourceKey: `ship:${s.id}` });
    cogs += cost;
    await db.query('INSERT INTO shipment_lines(shipment_id,so_line_id,item_id,qty,cost) VALUES ($1,$2,$3,$4,$5)', [s.id, l.soLineId, sl.item_id, l.qty, cost]);
  }
  injected(failAt, 'after_stock');
  await postJournal(db, a, { memo: `Shipment ${shipNo} for ${so.so_no}`, sourceKey: `ship:${s.id}`, lines: [{ code: ACC.cogs, debit: cogs }, { code: ACC.inv, credit: cogs }] });
  await db.query('UPDATE shipments SET cogs=$2 WHERE id=$1', [s.id, cogs]);
  const { rows: [open] } = await db.query('SELECT count(*)::int AS n FROM so_lines WHERE so_id=$1 AND shipped_qty<qty', [b.soId]);
  await db.query('UPDATE sales_orders SET status=$2 WHERE id=$1', [b.soId, open.n ? 'partially_shipped' : 'shipped']);
  await audit(db, a, 'shipment.post', 'shipment', s.id, { shipNo, soNo: so.so_no, cogs });
  return { id: s.id as string, shipNo, cogs };
}
export const invIn = z.object({ soId: z.uuid() });
export async function invoiceSO(db: Db, a: Actor, key: string, b: z.infer<typeof invIn>) {
  const { rows: [so] } = await db.query('SELECT s.*, c.terms_days FROM sales_orders s JOIN customers c ON c.id=s.customer_id WHERE s.id=$1 AND s.org_id=$2 FOR UPDATE OF s', [b.soId, a.org_id]);
  if (!so) throw notFound('Sales order');
  const { rows: lines } = await db.query('SELECT * FROM so_lines WHERE so_id=$1 AND shipped_qty>invoiced_qty FOR UPDATE', [b.soId]);
  if (!lines.length) throw fail(422, 'NOTHING_TO_INVOICE', 'There are no shipped items waiting to be invoiced');
  const q = lines.map((l) => ({ l, qty: l.shipped_qty - l.invoiced_qty }));
  const t = totals(q.map(({ l, qty }) => ({ qty, unit: l.unit_price, bps: l.tax_bps })));
  const invNo = await nextNo(db, a.org_id, 'INV', 'INV'), date = today(), due = addDays(date, so.terms_days);
  const { rows: [inv] } = await db.query('INSERT INTO sales_invoices(org_id,inv_no,so_id,customer_id,invoice_date,due_date,subtotal,tax,total,idempotency_key,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id',
    [a.org_id, invNo, b.soId, so.customer_id, date, due, t.subtotal, t.tax, t.total, key, a.id]);
  for (const [i, { l, qty }] of q.entries()) {
    await db.query('INSERT INTO sales_invoice_lines(invoice_id,so_line_id,qty,unit_price,tax) VALUES ($1,$2,$3,$4,$5)', [inv.id, l.id, qty, l.unit_price, t.lines[i]!.tax]);
    await db.query('UPDATE so_lines SET invoiced_qty=invoiced_qty+$2 WHERE id=$1', [l.id, qty]);
  }
  await postJournal(db, a, { memo: `Invoice ${invNo} for ${so.so_no}`, sourceKey: `sinv:${inv.id}`, lines: [{ code: ACC.ar, debit: t.total }, { code: ACC.sales, credit: t.subtotal }, { code: ACC.outTax, credit: t.tax }] });
  const { rows: [open] } = await db.query('SELECT count(*)::int AS n FROM so_lines WHERE so_id=$1 AND invoiced_qty<qty', [b.soId]);
  if (!open.n) await db.query(`UPDATE sales_orders SET status='invoiced' WHERE id=$1`, [b.soId]);
  await audit(db, a, 'invoice.post', 'sales_invoice', inv.id, { invNo, total: t.total });
  return { id: inv.id as string, invNo, total: t.total, dueDate: due };
}

// ---------- payments ----------
export const payIn = z.object({ direction: z.enum(['in', 'out']), documentId: z.uuid(), amount: z.int().min(1).max(100_000_000_000_00), method: z.enum(['bank_transfer', 'upi', 'cheque', 'cash']).default('bank_transfer'), reference: z.string().max(60).optional() });
export async function recordPayment(db: Db, a: Actor, key: string, b: z.infer<typeof payIn>) {
  const out = b.direction === 'out';
  const { rows: [doc] } = await db.query(`SELECT * FROM ${out ? 'vendor_bills' : 'sales_invoices'} WHERE id=$1 AND org_id=$2 FOR UPDATE`, [b.documentId, a.org_id]);
  if (!doc) throw notFound(out ? 'Bill' : 'Invoice');
  if (doc.status === 'void') throw fail(409, 'INVALID_STATE', 'A void bill cannot be paid');
  if (b.amount > doc.total - doc.paid) throw fail(422, 'OVERPAYMENT', `Amount exceeds the outstanding balance (${doc.total - doc.paid})`);
  const payNo = await nextNo(db, a.org_id, 'PAY', 'PAY');
  const { rows: [p] } = await db.query('INSERT INTO payments(org_id,pay_no,direction,bill_id,invoice_id,amount,method,reference,idempotency_key,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id',
    [a.org_id, payNo, b.direction, out ? doc.id : null, out ? null : doc.id, b.amount, b.method, b.reference ?? null, key, a.id]);
  await db.query(`UPDATE ${out ? 'vendor_bills' : 'sales_invoices'} SET paid=paid+$2, status=CASE WHEN paid+$2=total THEN 'paid' ELSE status END WHERE id=$1`, [doc.id, b.amount]);
  await postJournal(db, a, { memo: `${out ? 'Payment to vendor' : 'Receipt from customer'} ${payNo}`, sourceKey: `pay:${p.id}`,
    lines: out ? [{ code: ACC.ap, debit: b.amount }, { code: ACC.bank, credit: b.amount }] : [{ code: ACC.bank, debit: b.amount }, { code: ACC.ar, credit: b.amount }] });
  await audit(db, a, 'payment.post', 'payment', p.id, { payNo, direction: b.direction, amount: b.amount });
  return { id: p.id as string, payNo, amount: b.amount };
}

export const manualJournalIn = z.object({ memo: z.string().trim().min(3).max(200), date: z.iso.date().optional(),
  lines: z.array(z.object({ code: z.string().min(1).max(10), debit: z.int().min(0).optional(), credit: z.int().min(0).optional() })).min(2).max(40) });
export { taxOf };
