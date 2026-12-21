'use client';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAct } from '../../lib/hooks';
import { useUser } from '../../components/Shell';
import { ErrorBox, Spinner, Title, Table, Th, Badge, Msg, money, toPaise, newKey } from '../../components/ui';

function PO() {
  const id = useSearchParams().get('id'); const user = useUser();
  const po = useQuery({ queryKey: ['po', id], queryFn: () => api<any>(`/purchase-orders/${id}`), enabled: !!id });
  const whs = useQuery({ queryKey: ['wh'], queryFn: () => api<any[]>('/warehouses') });
  const [wh, setWh] = useState(''); const [qty, setQty] = useState<Record<string, string>>({}); const [key, setKey] = useState(newKey());
  const [billNo, setBillNo] = useState(''); const [bq, setBq] = useState<Record<string, string>>({}); const [bc, setBc] = useState<Record<string, string>>({});
  const submit = useAct(() => api(`/purchase-orders/${id}/submit`, {}), () => 'Submitted for approval.');
  const cancel = useAct(() => api(`/purchase-orders/${id}/cancel`, {}), () => 'Order cancelled.');
  const receive = useAct((lines: any[]) => api('/goods-receipts', { poId: id, warehouseId: wh || user.warehouseId || whs.data?.[0]?.id, lines }, { headers: { 'Idempotency-Key': key } }), (r) => { setKey(newKey()); setQty({}); return r.alreadyExisted ? `Receipt ${r.grnNo} had already been posted. Nothing changed.` : `Receipt ${r.grnNo} posted: stock and ledger updated.`; });
  const bill = useAct((lines: any[]) => api('/bills', { poId: id, billNo, lines }), (r) => `Bill posted for ${money(r.total)}${r.priceVariance ? ` (price variance ${money(r.priceVariance)})` : ''}.`);
  if (!po.data) return <Spinner />;
  const p = po.data, role = user.role;
  const open = p.lines.filter((l: any) => l.qty > l.received_qty), toBill = p.lines.filter((l: any) => l.received_qty > l.billed_qty);
  return (<>
    <Title title={p.po_no} sub={`${p.vendor} · total ${money(p.total)} (incl. tax ${money(p.tax)})`}><Badge s={p.status} /></Title>
    <Msg>{submit.msg || cancel.msg || receive.msg || bill.msg}</Msg>
    <Table head={<><Th>Item</Th><Th right>Ordered</Th><Th right>Received</Th><Th right>Billed</Th><Th right>Unit cost</Th><Th right>Tax</Th></>}>
      {p.lines.map((l: any) => <tr key={l.id}><td>{l.sku} · {l.name}</td><td className="text-right">{l.qty}</td><td className="text-right">{l.received_qty}</td><td className="text-right">{l.billed_qty}</td><td className="text-right">{money(l.unit_cost)}</td><td className="text-right">{money(l.tax)}</td></tr>)}</Table>
    {p.approvals.length > 0 && <p className="mt-3 text-sm text-slate-600">Approval: {p.approvals.map((a: any) => `${a.status}${a.decided_by ? ` by ${a.decided_by}` : ''}${a.comment ? ` ("${a.comment}")` : ''}`).join('; ')}</p>}
    <div className="mt-4 flex flex-wrap gap-2">
      {['procurement', 'admin'].includes(role) && p.status === 'draft' && <button className="btn" disabled={submit.busy} onClick={() => submit.run(undefined)}>Submit for approval</button>}
      {['procurement', 'admin'].includes(role) && ['draft', 'pending_approval', 'rejected'].includes(p.status) && <button className="btn-soft" disabled={cancel.busy} onClick={() => cancel.run(undefined)}>Cancel order</button>}
    </div>
    <ErrorBox error={submit.error ?? cancel.error} />
    {['warehouse', 'admin'].includes(role) && ['approved', 'partially_received'].includes(p.status) && <section className="card mt-6"><h2 className="mb-2 font-semibold">Receive goods</h2>
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); receive.run(open.map((l: any) => ({ poLineId: l.id, qty: Number(qty[l.id] ?? l.qty - l.received_qty) })).filter((l: any) => l.qty > 0)); }}>
        {!user.warehouseId && <label className="block text-sm">Warehouse<select className="field mt-1" value={wh} onChange={(e) => setWh(e.target.value)}>{whs.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>}
        {open.map((l: any) => <label key={l.id} className="flex items-center justify-between gap-3 text-sm"><span>{l.sku} (open {l.qty - l.received_qty})</span><input aria-label={`Receive ${l.sku}`} className="field !w-28" type="number" min={0} max={l.qty - l.received_qty} value={qty[l.id] ?? l.qty - l.received_qty} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })} /></label>)}
        <button className="btn" disabled={receive.busy}>Post goods receipt</button><ErrorBox error={receive.error} /></form></section>}
    {['finance', 'admin'].includes(role) && toBill.length > 0 && <section className="card mt-6"><h2 className="mb-1 font-semibold">Post vendor bill (three-way match)</h2><p className="mb-2 text-xs text-slate-500">Checked against the order price (±2%) and the quantity received and not yet billed. The same vendor invoice number can be posted only once.</p>
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); bill.run(toBill.map((l: any) => ({ poLineId: l.id, qty: Number(bq[l.id] ?? l.received_qty - l.billed_qty), unitCost: bc[l.id] ? toPaise(bc[l.id]!) : l.unit_cost }))); }}>
        <label className="block text-sm">Vendor invoice number<input required className="field mt-1" value={billNo} onChange={(e) => setBillNo(e.target.value)} /></label>
        {toBill.map((l: any) => <div key={l.id} className="flex items-center justify-between gap-2 text-sm"><span>{l.sku}</span><span className="flex gap-2"><input aria-label={`Bill qty ${l.sku}`} className="field !w-24" type="number" min={1} value={bq[l.id] ?? l.received_qty - l.billed_qty} onChange={(e) => setBq({ ...bq, [l.id]: e.target.value })} />
          <input aria-label={`Bill unit price ${l.sku}`} className="field !w-32" type="number" step="0.01" value={bc[l.id] ?? l.unit_cost / 100} onChange={(e) => setBc({ ...bc, [l.id]: e.target.value })} /></span></div>)}
        <button className="btn" disabled={bill.busy}>Post bill</button><ErrorBox error={bill.error} /></form></section>}
  </>);
}
export default function Page() { return <Suspense fallback={<Spinner />}><PO /></Suspense>; }
