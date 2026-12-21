// Synthetic demo data only. Safe to run repeatedly. History is created through the same domain functions the API uses,
// so the demo ledger is consistent by construction (and checked by the integrity report).
import { pool, q, tx, type Actor } from './lib/core.js';
import { hashPassword, type User } from './lib/auth.js';
import { migrate } from './migrate.js';
import { DEMO_EMAILS } from './routes/auth.js';
import * as E from './lib/erp.js';

const R = (rupees: number) => Math.round(rupees * 100);
export async function seed() {
  await migrate();
  if ((await q('SELECT 1 FROM users LIMIT 1')).length) return console.log('Already seeded');
  const password = hashPassword(process.env.SEED_DEMO_PASSWORD || 'ErpDemo#2026');
  const ids: Record<string, string> = {};
  const org = await tx(async (db) => {
    const one = async (sql: string, p: unknown[]) => (await db.query(sql, p)).rows[0].id as string;
    const org = await one(`INSERT INTO organizations(name) VALUES ('Orion Trading Co (synthetic demo)') RETURNING id`, []);
    const main = await one(`INSERT INTO warehouses(org_id,code,name) VALUES ($1,'MAIN','Main warehouse') RETURNING id`, [org]);
    const sec = await one(`INSERT INTO warehouses(org_id,code,name) VALUES ($1,'SEC','Secondary warehouse') RETURNING id`, [org]);
    Object.assign(ids, { main, sec });
    const user = (email: string, name: string, role: string, limit: number, wh: string | null, dept: string) =>
      one(`INSERT INTO users(org_id,email,name,role,approval_limit,warehouse_id,department,password_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [org, email, name, role, limit, wh, dept, password]);
    ids.admin = await user(DEMO_EMAILS.admin, 'Admin User', 'admin', 100_000_000_000_000, null, 'IT');
    ids.finance = await user(DEMO_EMAILS.finance, 'Vikram Rao', 'finance', R(1_000_000), null, 'Finance');
    ids.manager = await user(DEMO_EMAILS.manager, 'Arjun Mehta', 'manager', R(100_000), null, 'Operations');
    ids.procurement = await user(DEMO_EMAILS.procurement, 'Neha Kapoor', 'procurement', 0, null, 'Procurement');
    ids.warehouse = await user(DEMO_EMAILS.warehouse, 'Imran Khan', 'warehouse', 0, main, 'Warehouse');
    ids.sales = await user(DEMO_EMAILS.sales, 'Pooja Shah', 'sales', 0, null, 'Sales');
    await user('warehouse2@demo.test', 'Lata Rao', 'warehouse', 0, sec, 'Warehouse');
    const acc: [string, string, string][] = [['1000', 'Bank', 'asset'], ['1100', 'Accounts receivable', 'asset'], ['1200', 'Inventory', 'asset'], ['1300', 'Input tax credit', 'asset'], ['2000', 'Accounts payable', 'liability'],
      ['2100', 'Goods received not invoiced', 'liability'], ['2200', 'Output tax payable', 'liability'], ['3000', 'Owner equity', 'equity'], ['4000', 'Sales revenue', 'revenue'], ['5000', 'Cost of goods sold', 'expense'], ['5100', 'Purchase price variance', 'expense'], ['6000', 'Operating expenses', 'expense']];
    for (const [c, n, t] of acc) await db.query('INSERT INTO accounts(org_id,code,name,type) VALUES ($1,$2,$3,$4)', [org, c, n, t]);
    const vend = async (code: string, name: string, terms: number) => (ids[code] = await one('INSERT INTO vendors(org_id,code,name,email,terms_days) VALUES ($1,$2,$3,$4,$5) RETURNING id', [org, code, name, `${code.toLowerCase()}@vendor.example`, terms]));
    await vend('TS', 'TechSource Distributors', 30); await vend('OM', 'OfficeMart Supplies', 45); await vend('CW', 'CableWorld Ltd', 15);
    const cust = async (code: string, name: string, limit: number) => (ids[code] = await one('INSERT INTO customers(org_id,code,name,email,credit_limit) VALUES ($1,$2,$3,$4,$5) RETURNING id', [org, code, name, `${code.toLowerCase()}@customer.example`, R(limit)]));
    await cust('ACME', 'Acme Retail', 2_000_000); await cust('BRIGHT', 'Bright Schools', 500_000); await cust('CITY', 'Cityline Offices', 100_000);
    const item = async (sku: string, name: string, price: number, bps: number, lvl: number, qty: number) => (ids[sku] = await one('INSERT INTO items(org_id,sku,name,sale_price,tax_bps,reorder_level,reorder_qty) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [org, sku, name, R(price), bps, lvl, qty]));
    await item('LAP-100', 'Laptop 14 inch', 55_000, 1800, 5, 10); await item('MON-24', 'Monitor 24 inch', 12_000, 1800, 8, 20); await item('KEY-01', 'Keyboard', 1_500, 1800, 20, 50);
    await item('MSE-01', 'Mouse', 800, 1800, 20, 50); await item('CBL-HDMI', 'HDMI cable', 500, 1800, 30, 100); await item('PAP-A4', 'A4 paper ream', 400, 1200, 40, 100);
    // Opening capital so payments can be made.
    await E.postJournal(db, { id: ids.admin!, org_id: org, request_id: 'seed' }, { memo: 'Opening capital (demo)', sourceKey: 'seed:opening', lines: [{ code: '1000', debit: R(2_000_000) }, { code: '3000', credit: R(2_000_000) }] });
    return org;
  });
  const act = (who: string): Actor => ({ id: ids[who]!, org_id: org, request_id: 'seed' });
  const as = (who: string, wh: string | null = null): User => ({ id: ids[who]!, org_id: org, warehouse_id: wh, approval_limit: 1e14, email: '', name: who, role: 'admin' });
  const po = async (vendor: string, lines: [string, number, number][], approver: string | null) => {
    const r = await tx((db) => E.createPO(db, act('procurement'), { vendorId: ids[vendor]!, lines: lines.map(([s, qty, c]) => ({ itemId: ids[s]!, qty, unitCost: R(c) })) }));
    if (approver !== undefined) {
      const { approvalId } = await tx((db) => E.submitPO(db, act('procurement'), r.id));
      if (approver) await tx((db) => E.decideApproval(db, act(approver), { ...as(approver), role: approver as any, approval_limit: approver === 'manager' ? R(100_000) : R(1_000_000) }, approvalId, 'approved', 'Approved (demo)'));
    }
    return r.id;
  };
  const lineIds = async (poId: string) => (await q('SELECT id,qty,item_id FROM po_lines WHERE po_id=$1', [poId]));
  const grn = async (poId: string, wh: string, key: string, only?: (l: any) => number) => { const ls = await lineIds(poId); await tx((db) => E.receiveGoods(db, act('warehouse'), as('warehouse'), key, { poId, warehouseId: wh, lines: ls.map((l) => ({ poLineId: l.id, qty: only ? only(l) : l.qty })).filter((l) => l.qty > 0) })); };
  const bill = async (poId: string, no: string, price?: (l: any) => number) => { const ls = await q('SELECT id,received_qty,unit_cost FROM po_lines WHERE po_id=$1', [poId]); return tx((db) => E.postBill(db, act('finance'), { poId, billNo: no, lines: ls.map((l) => ({ poLineId: l.id, qty: l.received_qty, unitCost: price ? price(l) : l.unit_cost })) })); };

  const po1 = await po('TS', [['LAP-100', 10, 42_000], ['MON-24', 20, 8_500]], 'finance'); await grn(po1, ids.main!, 'seed-grn-1');
  const b1 = await bill(po1, 'TS-INV-1001');
  const po2 = await po('OM', [['KEY-01', 100, 900], ['MSE-01', 100, 450], ['PAP-A4', 200, 260]], 'finance'); await grn(po2, ids.main!, 'seed-grn-2');
  const b2 = await bill(po2, 'OM-7781', (l) => (l.unit_cost === R(900) ? R(909) : l.unit_cost)); // 1% price difference, inside tolerance
  const po3 = await po('CW', [['CBL-HDMI', 200, 220]], 'manager'); await grn(po3, ids.sec!, 'seed-grn-3', () => 150);
  await po('TS', [['LAP-100', 5, 42_000]], null); // waiting for approval
  await po('CW', [['CBL-HDMI', 100, 220]], undefined as any).catch(() => {}); // draft
  await tx((db) => E.recordPayment(db, act('finance'), 'seed-pay-1', { direction: 'out', documentId: b1.id, amount: R(300_000), method: 'bank_transfer', reference: 'NEFT-5521' }));
  await tx((db) => E.recordPayment(db, act('finance'), 'seed-pay-2', { direction: 'out', documentId: b2.id, amount: b2.total, method: 'bank_transfer', reference: 'NEFT-5530' }));

  const so = async (cust: string, lines: [string, number][], confirm = true) => {
    const r = await tx((db) => E.createSO(db, act('sales'), { customerId: ids[cust]!, warehouseId: ids.main!, lines: lines.map(([s, qty]) => ({ itemId: ids[s]!, qty })) }));
    if (confirm) await tx((db) => E.confirmSO(db, act('sales'), r.id)); return r.id;
  };
  const ship = async (soId: string, key: string, pick: (l: any) => number) => { const ls = await q('SELECT id,item_id,qty FROM so_lines WHERE so_id=$1', [soId]); await tx((db) => E.shipGoods(db, act('warehouse'), as('warehouse', ids.main), key, { soId, lines: ls.map((l) => ({ soLineId: l.id, qty: pick(l) })).filter((l) => l.qty > 0) })); };
  const so1 = await so('ACME', [['LAP-100', 3], ['MON-24', 5], ['KEY-01', 20]]); await ship(so1, 'seed-ship-1', (l) => l.qty);
  const i1 = await tx((db) => E.invoiceSO(db, act('finance'), 'seed-inv-1', { soId: so1 }));
  await tx((db) => E.recordPayment(db, act('finance'), 'seed-pay-3', { direction: 'in', documentId: i1.id, amount: Math.floor(i1.total / 2), method: 'upi', reference: 'UPI-91823' }));
  const so2 = await so('BRIGHT', [['LAP-100', 2], ['MSE-01', 10], ['PAP-A4', 50]]); await ship(so2, 'seed-ship-2', (l) => (l.item_id === ids['PAP-A4'] ? 0 : l.qty));
  const i2 = await tx((db) => E.invoiceSO(db, act('finance'), 'seed-inv-2', { soId: so2 }));
  await so('CITY', [['MON-24', 2]]); await so('ACME', [['CBL-HDMI', 10]], false);
  // Make a few dates look lived-in so the aging reports have something to show.
  await q(`UPDATE sales_invoices SET due_date=current_date-35 WHERE id=$1`, [i2.id]); await q(`UPDATE vendor_bills SET due_date=current_date-6 WHERE id=$1`, [b1.id]);
  await tx((db) => db.query(`INSERT INTO audit_log(org_id,actor_id,action,entity_type,entity_id,meta,request_id) VALUES ($1,$2,'seed.complete','system','seed','{}','seed')`, [org, ids.admin]));
  console.log('Demo data ready');
}
if (process.argv[1]?.endsWith('seed.ts')) { await seed(); await pool.end(); }
