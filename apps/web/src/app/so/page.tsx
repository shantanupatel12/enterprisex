'use client';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAct } from '../../lib/hooks';
import { useUser } from '../../components/Shell';
import { ErrorBox, Spinner, Title, Table, Th, Badge, Msg, money, newKey } from '../../components/ui';

function SO() {
  const id = useSearchParams().get('id'); const user = useUser(); const role = user.role;
  const so = useQuery({ queryKey: ['so', id], queryFn: () => api<any>(`/sales-orders/${id}`), enabled: !!id });
  const [qty, setQty] = useState<Record<string, string>>({}); const [shipKey, setShipKey] = useState(newKey()); const [invKey, setInvKey] = useState(newKey());
  const confirm = useAct(() => api(`/sales-orders/${id}/confirm`, {}), () => 'Order confirmed.');
  const ship = useAct((lines: any[]) => api('/shipments', { soId: id, lines }, { headers: { 'Idempotency-Key': shipKey } }), (r) => { setShipKey(newKey()); setQty({}); return r.alreadyExisted ? `Shipment ${r.shipNo} had already been posted.` : `Shipment ${r.shipNo} posted. Cost of goods sold ${money(r.cogs)}.`; });
  const inv = useAct(() => api('/sales-invoices', { soId: id }, { headers: { 'Idempotency-Key': invKey } }), (r) => { setInvKey(newKey()); return r.alreadyExisted ? `Invoice ${r.invNo} had already been posted.` : `Invoice ${r.invNo} posted for ${money(r.total)}.`; });
  if (!so.data) return <Spinner />;
  const s = so.data; const toShip = s.lines.filter((l: any) => l.qty > l.shipped_qty); const canInvoice = s.lines.some((l: any) => l.shipped_qty > l.invoiced_qty);
  return (<>
    <Title title={s.so_no} sub={`${s.customer} · total ${money(s.total)} (incl. tax ${money(s.tax)})`}><Badge s={s.status} /></Title>
    <Msg>{confirm.msg || ship.msg || inv.msg}</Msg>
    <Table head={<><Th>Item</Th><Th right>Ordered</Th><Th right>Shipped</Th><Th right>Invoiced</Th><Th right>Unit price</Th></>}>
      {s.lines.map((l: any) => <tr key={l.id}><td>{l.sku} · {l.name}</td><td className="text-right">{l.qty}</td><td className="text-right">{l.shipped_qty}</td><td className="text-right">{l.invoiced_qty}</td><td className="text-right">{money(l.unit_price)}</td></tr>)}</Table>
    {['sales', 'admin'].includes(role) && s.status === 'draft' && <button className="btn mt-4" disabled={confirm.busy} onClick={() => confirm.run(undefined)}>Confirm order</button>}
    <ErrorBox error={confirm.error} />
    {['warehouse', 'admin'].includes(role) && ['confirmed', 'partially_shipped'].includes(s.status) && <section className="card mt-6"><h2 className="mb-2 font-semibold">Ship goods</h2>
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); ship.run(toShip.map((l: any) => ({ soLineId: l.id, qty: Number(qty[l.id] ?? l.qty - l.shipped_qty) })).filter((l: any) => l.qty > 0)); }}>
        {toShip.map((l: any) => <label key={l.id} className="flex items-center justify-between gap-3 text-sm"><span>{l.sku} (open {l.qty - l.shipped_qty})</span><input aria-label={`Ship ${l.sku}`} className="field !w-28" type="number" min={0} max={l.qty - l.shipped_qty} value={qty[l.id] ?? l.qty - l.shipped_qty} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })} /></label>)}
        <button className="btn" disabled={ship.busy}>Post shipment</button><ErrorBox error={ship.error} /></form></section>}
    {['finance', 'admin'].includes(role) && canInvoice && <section className="card mt-6"><h2 className="mb-2 font-semibold">Invoice shipped items</h2><button className="btn" disabled={inv.busy} onClick={() => inv.run(undefined)}>Create invoice</button><ErrorBox error={inv.error} /></section>}
  </>);
}
export default function Page() { return <Suspense fallback={<Spinner />}><SO /></Suspense>; }
