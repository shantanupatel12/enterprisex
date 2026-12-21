'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, signIn } from '../lib/api';
import { useSession } from '../components/Shell';
import { ErrorBox } from '../components/ui';

const ROLES = [['procurement', 'Procurement officer: vendors, purchase orders, reorder suggestions'], ['warehouse', 'Warehouse operator (Main): goods receipt, shipments, stock'], ['sales', 'Sales user: customers, sales orders'],
  ['finance', 'Finance officer: bills, invoices, payments, journals, periods'], ['manager', 'Department manager: approvals up to their limit, reports'], ['admin', 'ERP administrator: everything']] as const;

export default function Login() {
  const { setUser } = useSession();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const { data: config } = useQuery({ queryKey: ['config'], queryFn: () => api('/auth/config') });
  const go = async (path: string, body: unknown) => {
    setBusy(true); setError(null);
    try { setUser(await signIn(path, body)); } catch (e) { setError(e); }
    setBusy(false);
  };
  return (
    <main className="grid min-h-screen lg:grid-cols-2">
      <section className="flex flex-col justify-center bg-gradient-to-br from-ink via-brand-700 to-fuchsia-700 p-8 text-white lg:p-16">
        <p className="text-sm font-semibold uppercase tracking-widest text-brand-100">EnterpriseX</p>
        <h1 className="mt-4 text-4xl font-bold leading-tight lg:text-5xl">Buy, store, sell and book it once, correctly.</h1>
        <p className="mt-4 max-w-md text-brand-100">Purchase-to-pay and order-to-cash on one ledger: approvals with limits, three-way matching, moving-average stock costing, and postings that can be retried without ever double-booking.</p>
      </section>
      <section className="mx-auto w-full max-w-md self-center p-6">
        <h2 className="text-2xl font-bold">Sign in</h2>
        <form className="mt-5 space-y-3" onSubmit={(e) => { e.preventDefault(); go('/auth/login', Object.fromEntries(new FormData(e.currentTarget))); }}>
          <label className="block text-sm font-medium">Email<input className="field mt-1" name="email" type="email" required /></label>
          <label className="block text-sm font-medium">Password<input className="field mt-1" name="password" type="password" required /></label>
          <button className="btn w-full" disabled={busy}>Sign in</button>
        </form>
        <ErrorBox error={error} />
        {config?.demo && <div className="mt-6">
          <p className="mb-2 text-sm font-semibold text-slate-500">One-click demo accounts (synthetic data)</p>
          <div className="space-y-2">{ROLES.map(([role, about]) =>
            <button key={role} disabled={busy} onClick={() => go('/auth/demo', { role })} className="card flex w-full items-center justify-between !p-3 text-left hover:border-brand-500">
              <span><b className="capitalize">{role}</b><span className="block text-xs text-slate-500">{about}</span></span><span aria-hidden className="text-brand-600">→</span>
            </button>)}</div>
        </div>}
      </section>
    </main>
  );
}
