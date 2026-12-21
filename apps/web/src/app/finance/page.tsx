'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAct } from '../../lib/hooks';
import { useUser } from '../../components/Shell';
import { ErrorBox, Spinner, Title, Table, Th, Badge, Msg, money, toPaise, newKey } from '../../components/ui';

export default function Finance() {
  const user = useUser(); const canPost = ['finance', 'admin'].includes(user.role);
  const bills = useQuery({ queryKey: ['bills'], queryFn: () => api<any[]>('/bills') });
  const invs = useQuery({ queryKey: ['invs'], queryFn: () => api<any[]>('/sales-invoices') });
  const jes = useQuery({ queryKey: ['jes'], queryFn: () => api<any[]>('/journal-entries?limit=15') });
  const periods = useQuery({ queryKey: ['periods'], queryFn: () => api<any[]>('/periods') });
  const [je, setJe] = useState({ memo: '', account: '6000', other: '1000', amount: '' }); const [open, setOpen] = useState<string | null>(null);
  const detail = useQuery({ queryKey: ['je', open], queryFn: () => api<any>(`/journal-entries/${open}`), enabled: !!open });
  const pay = useAct((a: any) => api('/payments', { direction: a.dir, documentId: a.id, amount: a.amount }, { headers: { 'Idempotency-Key': a.key } }), (r) => r.alreadyExisted ? `Payment ${r.payNo} had already been recorded.` : `Payment ${r.payNo} recorded.`);
  const manual = useAct(() => api('/journal-entries', { memo: je.memo, lines: [{ code: je.account, debit: toPaise(je.amount) }, { code: je.other, credit: toPaise(je.amount) }] }), (r) => `Entry ${r.entryNo} posted.`);
  const period = useAct((a: any) => api(`/periods/${a.p}/${a.a}`, {}), (r) => `Period ${r.period} is now ${r.status}.`);
  const voidBill = useAct((id: string) => api(`/bills/${id}/void`, {}), () => 'Bill voided and its journal reversed.');
  const ask = (label: string, max: number) => { const v = prompt(`${label} (max ${(max / 100).toFixed(2)})`, (max / 100).toFixed(2)); return v ? toPaise(v) : 0; };
  if (!bills.data || !invs.data) return <Spinner />;
  const err = pay.error ?? manual.error ?? period.error ?? voidBill.error;
  return (<>
    <Title title="Finance" sub="Payables, receivables, payments and the general ledger. Posted journals can never be edited, only reversed." />
    <ErrorBox error={err} /><Msg>{pay.msg || manual.msg || period.msg || voidBill.msg}</Msg>
    <h2 className="mb-2 font-semibold">Vendor bills (payables)</h2>
    <Table head={<><Th>Bill</Th><Th>Vendor</Th><Th>PO</Th><Th>Due</Th><Th>Status</Th><Th right>Total</Th><Th right>Paid</Th><Th /></>}>
      {bills.data.map((b) => <tr key={b.id}><td>{b.bill_no}</td><td>{b.vendor}</td><td>{b.po_no}</td><td>{b.due_date.slice(0, 10)}</td><td><Badge s={b.status} /></td><td className="text-right">{money(b.total)}</td><td className="text-right">{money(b.paid)}</td>
        <td className="space-x-1 text-right">{canPost && b.status === 'posted' && <><button className="btn-soft !py-1" disabled={pay.busy} onClick={() => { const a = ask('Pay amount ₹', b.total - b.paid); if (a) pay.run({ dir: 'out', id: b.id, amount: a, key: newKey() }); }}>Pay</button>{b.paid === 0 && <button className="btn-soft !py-1" onClick={() => voidBill.run(b.id)}>Void</button>}</>}</td></tr>)}</Table>
    <h2 className="mb-2 mt-8 font-semibold">Customer invoices (receivables)</h2>
    <Table head={<><Th>Invoice</Th><Th>Customer</Th><Th>Order</Th><Th>Due</Th><Th>Status</Th><Th right>Total</Th><Th right>Received</Th><Th /></>}>
      {invs.data.map((i) => <tr key={i.id}><td>{i.inv_no}</td><td>{i.customer}</td><td>{i.so_no}</td><td>{i.due_date.slice(0, 10)}</td><td><Badge s={i.status} /></td><td className="text-right">{money(i.total)}</td><td className="text-right">{money(i.paid)}</td>
        <td className="text-right">{canPost && i.status === 'posted' && <button className="btn-soft !py-1" disabled={pay.busy} onClick={() => { const a = ask('Amount received ₹', i.total - i.paid); if (a) pay.run({ dir: 'in', id: i.id, amount: a, key: newKey() }); }}>Receive</button>}</td></tr>)}</Table>
    <h2 className="mb-2 mt-8 font-semibold">Journal entries</h2>
    {jes.data && <Table head={<><Th>No.</Th><Th>Date</Th><Th>Memo</Th><Th right>Amount</Th><Th /></>}>
      {jes.data.map((e) => <><tr key={e.id}><td>{e.entry_no}</td><td>{e.entry_date.slice(0, 10)}</td><td>{e.memo}{e.reversal_of && <span className="chip ml-2">reversal</span>}</td><td className="text-right">{money(e.total)}</td><td className="text-right"><button className="btn-soft !py-1" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)}>Lines</button></td></tr>
        {open === e.id && detail.data && <tr key={e.id + 'd'}><td colSpan={5} className="bg-slate-50 text-xs">{detail.data.lines.map((l: any, i: number) => <div key={i} className="flex justify-between"><span>{l.code} {l.name}</span><span>{l.debit ? `Dr ${money(l.debit)}` : `Cr ${money(l.credit)}`}</span></div>)}</td></tr>}</>)}</Table>}
    {canPost && <section className="card mt-4"><h2 className="mb-2 font-semibold">Manual journal (two lines)</h2>
      <form className="grid gap-2 sm:grid-cols-[1fr_6rem_6rem_9rem_auto]" onSubmit={(e) => { e.preventDefault(); manual.run(undefined); }}>
        <input required minLength={3} aria-label="Memo" className="field" placeholder="Memo" value={je.memo} onChange={(e) => setJe({ ...je, memo: e.target.value })} />
        <input required aria-label="Debit account" className="field" value={je.account} onChange={(e) => setJe({ ...je, account: e.target.value })} /><input required aria-label="Credit account" className="field" value={je.other} onChange={(e) => setJe({ ...je, other: e.target.value })} />
        <input required aria-label="Amount in rupees" type="number" step="0.01" min="0.01" className="field" placeholder="Amount ₹" value={je.amount} onChange={(e) => setJe({ ...je, amount: e.target.value })} /><button className="btn" disabled={manual.busy}>Post</button></form></section>}
    <h2 className="mb-2 mt-8 font-semibold">Fiscal periods</h2>
    <div className="flex flex-wrap gap-2">{periods.data?.map((p) => <span key={p.period} className="card !p-3 text-sm">{p.period} <Badge s={p.status} />{canPost && <button className="btn-soft ml-2 !py-1" onClick={() => period.run({ p: p.period, a: p.status === 'open' ? 'close' : 'reopen' })}>{p.status === 'open' ? 'Close' : 'Reopen (admin)'}</button>}</span>)}</div>
  </>);
}
