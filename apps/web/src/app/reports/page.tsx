'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAct } from '../../lib/hooks';
import { useUser } from '../../components/Shell';
import { ErrorBox, Spinner, Title, Table, Th, Stat, money, Msg } from '../../components/ui';

export default function Reports() {
  const user = useUser();
  const tb = useQuery({ queryKey: ['tb'], queryFn: () => api<any>('/reports/trial-balance') });
  const pnl = useQuery({ queryKey: ['pnl'], queryFn: () => api<any>('/reports/pnl') });
  const bs = useQuery({ queryKey: ['bs'], queryFn: () => api<any>('/reports/balance-sheet') });
  const ar = useQuery({ queryKey: ['ar'], queryFn: () => api<any[]>('/reports/ar-aging') });
  const ap = useQuery({ queryKey: ['ap'], queryFn: () => api<any[]>('/reports/ap-aging') });
  const integ = useQuery({ queryKey: ['integrity'], queryFn: () => api<any>('/reports/integrity') });
  const verify = useAct(() => api<any>('/finance/verify-ledger', {}), (r) => `Python service re-checked ${r.entries} journal entries: ${r.balanced ? 'all balanced' : 'UNBALANCED: ' + r.unbalanced_entries.join(', ')}.`);
  const [stmt, setStmt] = useState('2026-12-01, 30000000, NEFT-5521');
  const recon = useAct(() => { const [date, amount, reference] = stmt.split(',').map((x) => x.trim()); return api<any>('/finance/reconcile', { statement: [{ date, amount: Number(amount), reference }] }); }, (r) => `Matched ${r.matched.length}, unmatched statement lines ${r.unmatched_statement.length}, unmatched ledger payments ${r.unmatched_ledger.length}.`);
  if (!tb.data || !pnl.data || !bs.data) return <Spinner />;
  const aging = (rows: any[] | undefined, title: string) => rows && <><h3 className="mb-2 mt-6 font-semibold">{title}</h3><Table head={<><Th>Reference</Th><Th>Party</Th><Th>Due</Th><Th>Bucket</Th><Th right>Outstanding</Th></>}>
    {rows.map((r) => <tr key={r.id}><td>{r.ref}</td><td>{r.party}</td><td>{r.due_date.slice(0, 10)}</td><td>{r.bucket}{r.days_overdue > 0 && ` (${r.days_overdue}d)`}</td><td className="text-right">{money(r.outstanding)}</td></tr>)}</Table></>;
  return (<>
    <Title title="Reports" sub="All figures are computed from the posted journal and subledgers." />
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Stat label="Revenue" value={money(pnl.data.revenue)} /><Stat label="Expenses" value={money(pnl.data.expenses)} /><Stat label="Profit" value={money(pnl.data.profit)} /><Stat label="Balance sheet" value={bs.data.balanced ? 'Balanced' : 'OUT OF BALANCE'} /></div>
    <h2 className="mb-2 mt-8 font-semibold">Integrity checks <span className="text-sm font-normal text-slate-500">(subledger vs ledger)</span></h2>
    <Table head={<><Th>Check</Th><Th right>Expected</Th><Th right>Actual</Th><Th>Result</Th></>}>
      {integ.data?.checks.map((c: any) => <tr key={c.name}><td>{c.name}</td><td className="text-right">{c.expected}</td><td className="text-right">{c.actual}</td><td className={c.ok ? 'text-emerald-700' : 'font-bold text-rose-700'}>{c.ok ? 'OK' : 'MISMATCH'}</td></tr>)}</Table>
    <h2 className="mb-2 mt-8 font-semibold">Trial balance</h2>
    <Table head={<><Th>Code</Th><Th>Account</Th><Th>Type</Th><Th right>Debit</Th><Th right>Credit</Th></>}>
      {tb.data.rows.map((r: any) => <tr key={r.code}><td>{r.code}</td><td>{r.name}</td><td>{r.type}</td><td className="text-right">{money(r.debit)}</td><td className="text-right">{money(r.credit)}</td></tr>)}
      <tr className="font-bold"><td colSpan={3}>Total</td><td className="text-right">{money(tb.data.totalDebit)}</td><td className="text-right">{money(tb.data.totalCredit)}</td></tr></Table>
    {aging(ar.data, 'Receivables aging')}{aging(ap.data, 'Payables aging')}
    {['finance', 'admin'].includes(user.role) && <section className="card mt-8"><h2 className="mb-1 font-semibold">Python finance service</h2><p className="mb-3 text-xs text-slate-500">Separate FastAPI process. If it is down, only these two buttons are affected.</p>
      <button className="btn" disabled={verify.busy} onClick={() => verify.run(undefined)}>Re-verify ledger</button>
      <form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); recon.run(undefined); }}><input aria-label="Bank statement line: date, amount in paise, reference" className="field !w-96" value={stmt} onChange={(e) => setStmt(e.target.value)} /><button className="btn-soft" disabled={recon.busy}>Reconcile statement line</button></form>
      <ErrorBox error={verify.error ?? recon.error} /><Msg>{verify.msg || recon.msg}</Msg></section>}
  </>);
}
