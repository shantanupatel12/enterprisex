'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAct } from '../../lib/hooks';
import { useUser } from '../../components/Shell';
import { ErrorBox, Spinner, Title, Table, Th, Badge, Msg, money } from '../../components/ui';

export default function Sales() {
  const user = useUser(); const can = ['sales', 'admin'].includes(user.role);
  const so = useQuery({ queryKey: ['sos'], queryFn: () => api<any>('/sales-orders?limit=50') });
  const custs = useQuery({ queryKey: ['custs'], queryFn: () => api<any[]>('/customers'), enabled: can });
  const items = useQuery({ queryKey: ['items'], queryFn: () => api<any[]>('/items'), enabled: can });
  const whs = useQuery({ queryKey: ['wh'], queryFn: () => api<any[]>('/warehouses'), enabled: can });
  const [c, setC] = useState(''); const [w, setW] = useState(''); const [lines, setLines] = useState([{ itemId: '', qty: '1' }]);
  const create = useAct((b: any) => api('/sales-orders', b), (r) => `Draft ${r.soNo} created for ${money(r.total)}. Open it to confirm.`);
  if (!so.data) return <Spinner />;
  return (<>
    <Title title="Sales orders" sub="Confirming an order checks the customer's credit limit. Shipping issues stock; invoicing covers only what has shipped." />
    {can && <section className="card mb-6"><h2 className="mb-3 font-semibold">New sales order</h2>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); create.run({ customerId: c, warehouseId: w || whs.data?.[0]?.id, lines: lines.map((l) => ({ itemId: l.itemId, qty: Number(l.qty) })) }); }}>
        <div className="grid gap-2 sm:grid-cols-2"><select required aria-label="Customer" className="field" value={c} onChange={(e) => setC(e.target.value)}><option value="">Customer…</option>{custs.data?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          <select aria-label="Ship from" className="field" value={w} onChange={(e) => setW(e.target.value)}>{whs.data?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
        {lines.map((l, i) => <div key={i} className="grid gap-2 sm:grid-cols-[1fr_6rem_auto]"><select required aria-label={`Item ${i + 1}`} className="field" value={l.itemId} onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, itemId: e.target.value } : x))}><option value="">Item…</option>{items.data?.map((it) => <option key={it.id} value={it.id}>{it.sku} · {it.name} ({it.on_hand} in stock)</option>)}</select>
          <input required aria-label="Quantity" className="field" type="number" min={1} value={l.qty} onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))} />
          <button type="button" className="btn-soft" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</button></div>)}
        <div className="flex gap-2"><button type="button" className="btn-soft" onClick={() => setLines([...lines, { itemId: '', qty: '1' }])}>Add line</button><button className="btn" disabled={create.busy}>Create draft</button></div>
        <ErrorBox error={create.error} /><Msg>{create.msg}</Msg></form></section>}
    <Table head={<><Th>Order</Th><Th>Customer</Th><Th>Warehouse</Th><Th>Status</Th><Th right>Total</Th></>}>
      {so.data.items.map((s: any) => <tr key={s.id}><td><Link className="font-medium text-brand-600 underline" href={`/so/?id=${s.id}`}>{s.so_no}</Link></td><td>{s.customer}</td><td>{s.warehouse}</td><td><Badge s={s.status} /></td><td className="text-right">{money(s.total)}</td></tr>)}</Table>
  </>);
}
