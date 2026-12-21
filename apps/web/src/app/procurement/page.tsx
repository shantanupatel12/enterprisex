'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAct } from '../../lib/hooks';
import { useUser } from '../../components/Shell';
import { ErrorBox, Spinner, Title, Table, Th, Badge, Msg, money, toPaise } from '../../components/ui';

export default function Procurement() {
  const user = useUser(); const can = ['procurement', 'admin'].includes(user.role);
  const [status, setStatus] = useState('');
  const pos = useQuery({ queryKey: ['pos', status], queryFn: () => api<any>(`/purchase-orders?limit=50${status ? `&status=${status}` : ''}`) });
  const vendors = useQuery({ queryKey: ['vendors'], queryFn: () => api<any[]>('/vendors'), enabled: can });
  const items = useQuery({ queryKey: ['items'], queryFn: () => api<any[]>('/items') });
  const proposal = useQuery({ queryKey: ['reorder'], queryFn: () => api<any>('/ai/reorder-proposal'), enabled: can, retry: false });
  const [lines, setLines] = useState([{ itemId: '', qty: '1', cost: '' }]); const [vendorId, setVendorId] = useState('');
  const create = useAct((b: any) => api('/purchase-orders', b), (r) => `Draft ${r.poNo} created for ${money(r.total)}. Open it to submit for approval.`);
  const fromAi = useAct((p: any) => api('/purchase-orders', { vendorId: p.vendorId, viaAi: true, lines: p.lines.map((l: any) => ({ itemId: l.itemId, qty: l.qty, unitCost: l.unitCost })) }), (r) => `Draft ${r.poNo} created from the suggestion. Review it before submitting.`);
  if (!pos.data) return <Spinner />;
  return (<>
    <Title title="Procurement" sub="Purchase orders need approval within the approver's limit before goods can be received.">
      <label className="text-sm">Status <select className="field !w-48" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{['draft', 'pending_approval', 'approved', 'partially_received', 'received', 'billed', 'rejected', 'cancelled'].map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}</select></label></Title>
    {can && proposal.data?.proposals?.length > 0 && <section className="card mb-6 border-amber-200 bg-amber-50/50"><h2 className="font-semibold">Suggested reorder <span className="chip">AI-generated suggestion</span></h2>
      <p className="mb-2 text-sm text-slate-600">{proposal.data.note} Nothing is created until you press the button.</p>
      {proposal.data.proposals.map((p: any) => <div key={p.vendorId} className="flex flex-wrap items-center justify-between gap-2 text-sm"><span>{p.lines.map((l: any) => `${l.sku} ×${l.qty} (on hand ${l.onHand})`).join(', ')}</span>
        <button className="btn-soft" disabled={fromAi.busy} onClick={() => fromAi.run(p)}>Create draft PO</button></div>)}<ErrorBox error={fromAi.error} /><Msg>{fromAi.msg}</Msg></section>}
    {can && <section className="card mb-6"><h2 className="mb-3 font-semibold">New purchase order</h2>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); create.run({ vendorId, lines: lines.map((l) => ({ itemId: l.itemId, qty: Number(l.qty), unitCost: toPaise(l.cost) })) }); }}>
        <label className="block text-sm font-medium">Vendor<select required className="field mt-1" value={vendorId} onChange={(e) => setVendorId(e.target.value)}><option value="">Select…</option>{vendors.data?.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
        {lines.map((l, i) => <div key={i} className="grid gap-2 sm:grid-cols-[1fr_6rem_8rem_auto]">
          <select required aria-label={`Item ${i + 1}`} className="field" value={l.itemId} onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, itemId: e.target.value } : x))}><option value="">Item…</option>{items.data?.map((it) => <option key={it.id} value={it.id}>{it.sku} · {it.name}</option>)}</select>
          <input required aria-label="Quantity" className="field" type="number" min={1} value={l.qty} onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))} />
          <input required aria-label="Unit cost in rupees" className="field" type="number" step="0.01" min={0} placeholder="Unit cost ₹" value={l.cost} onChange={(e) => setLines(lines.map((x, j) => j === i ? { ...x, cost: e.target.value } : x))} />
          <button type="button" className="btn-soft" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</button></div>)}
        <div className="flex gap-2"><button type="button" className="btn-soft" onClick={() => setLines([...lines, { itemId: '', qty: '1', cost: '' }])}>Add line</button><button className="btn" disabled={create.busy}>Create draft</button></div>
        <ErrorBox error={create.error} /><Msg>{create.msg}</Msg></form></section>}
    <Table head={<><Th>PO</Th><Th>Vendor</Th><Th>Requested by</Th><Th>Status</Th><Th right>Total</Th></>}>
      {pos.data.items.map((p: any) => <tr key={p.id}><td><Link className="font-medium text-brand-600 underline" href={`/po/?id=${p.id}`}>{p.po_no}</Link></td><td>{p.vendor}</td><td>{p.requested_by}</td><td><Badge s={p.status} /></td><td className="text-right">{money(p.total)}</td></tr>)}</Table>
    {!pos.data.items.length && <p className="card mt-3 text-center text-sm text-slate-500">No purchase orders match.</p>}
  </>);
}
