'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useUser } from '../../components/Shell';
import { ErrorBox, Spinner, Title, Stat, money, Badge, Table, Th } from '../../components/ui';

export default function Dashboard() {
  const user = useUser();
  const { data: d, error } = useQuery({ queryKey: ['dash'], queryFn: () => api<any>('/reports/dashboard') });
  const integ = useQuery({ queryKey: ['integrity'], queryFn: () => api<any>('/reports/integrity'), enabled: ['finance', 'manager', 'admin'].includes(user.role) });
  if (error) return <ErrorBox error={error} />;
  if (!d) return <Spinner />;
  return (<>
    <Title title={`Welcome, ${user.name.split(' ')[0]}`} sub="Everything here is limited to what your role may see." />
    {d.finance && <section aria-label="Finance" className="mb-6"><h2 className="mb-2 font-semibold">Finance</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5"><Stat label="Bank balance" value={money(d.finance.cash)} /><Stat label="Receivables" value={money(d.finance.receivables)} /><Stat label="Overdue invoices" value={d.finance.receivablesOverdue} />
        <Stat label="Payables" value={money(d.finance.payables)} /><Stat label="Revenue this month" value={money(d.finance.revenueThisMonth)} /></div>
      {integ.data && <p className={`mt-3 rounded-xl px-3 py-2 text-sm ${integ.data.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`} role="status">
        Ledger integrity: {integ.data.ok ? 'all subledgers agree with the general ledger' : 'MISMATCH found, see Reports'} ({integ.data.checks.filter((c: any) => c.ok).length}/{integ.data.checks.length} checks)</p>}</section>}
    {d.procurement && <section aria-label="Procurement" className="mb-6"><h2 className="mb-2 font-semibold">Procurement <Link className="ml-2 text-sm font-normal text-brand-600 underline" href="/procurement">open</Link></h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Stat label="Pending approvals" value={d.procurement.pendingApprovals} />{d.procurement.byStatus.slice(0, 3).map((s: any) => <Stat key={s.status} label={s.status.replace(/_/g, ' ')} value={`${s.n} · ${money(s.total)}`} />)}</div></section>}
    {d.inventory && <section aria-label="Inventory" className="mb-6"><h2 className="mb-2 font-semibold">Inventory</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Stat label="Stock value" value={money(d.inventory.value)} /><Stat label="Units on hand" value={d.inventory.units} /><Stat label="Low-stock items" value={d.inventory.lowStock.length} /></div>
      {d.inventory.lowStock.length > 0 && <div className="mt-3"><Table head={<><Th>SKU</Th><Th>Item</Th><Th right>On hand</Th><Th right>Reorder at</Th></>}>
        {d.inventory.lowStock.map((i: any) => <tr key={i.sku}><td>{i.sku}</td><td>{i.name}</td><td className="text-right text-rose-700">{i.on_hand}</td><td className="text-right">{i.reorder_level}</td></tr>)}</Table></div>}</section>}
    {d.sales && <section aria-label="Sales" className="mb-6"><h2 className="mb-2 font-semibold">Sales orders</h2>
      <div className="flex flex-wrap gap-2">{d.sales.byStatus.map((s: any) => <span key={s.status} className="card !p-3 text-sm"><Badge s={s.status} /> <b>{s.n}</b> · {money(s.total)}</span>)}</div></section>}
  </>);
}
