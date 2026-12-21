'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { api, restore, signOut, currentToken, type User, type Role } from '../lib/api';
import { Spinner } from './ui';

const Ctx = createContext<{ user: User | null; setUser: (u: User | null) => void }>({ user: null, setUser: () => {} });
export const useUser = () => useContext(Ctx).user!;
export const useSession = () => useContext(Ctx);

const ALL: Role[] = ['procurement', 'warehouse', 'sales', 'finance', 'manager', 'admin'];
const NAV: [string, string, Role[]][] = [
  ['/dashboard', 'Dashboard', ALL],
  ['/procurement', 'Procurement', ['procurement', 'warehouse', 'finance', 'manager', 'admin']],
  ['/approvals', 'Approvals', ['procurement', 'manager', 'finance', 'admin']],
  ['/inventory', 'Inventory', ['warehouse', 'procurement', 'sales', 'finance', 'manager', 'admin']],
  ['/sales', 'Sales', ['sales', 'warehouse', 'finance', 'manager', 'admin']],
  ['/finance', 'Finance', ['finance', 'manager', 'admin']],
  ['/reports', 'Reports', ['finance', 'manager', 'admin']],
  ['/master', 'Master data', ALL],
  ['/audit', 'Audit trail', ['finance', 'manager', 'admin']],
];
export const HOME = '/dashboard';
const SOURCE_PAGE: Record<string, string> = { item: '/inventory', purchase_order: '/procurement', approval: '/approvals', sales_invoice: '/finance', vendor_bill: '/finance', sales_order: '/sales' };

function Assistant({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState(''); const [out, setOut] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const [done, setDone] = useState<any>(null); const [fb, setFb] = useState(''); const ctl = useRef<AbortController | null>(null);
  const ask = async (question: string) => {
    ctl.current?.abort(); const c = (ctl.current = new AbortController());
    setBusy(true); setErr(''); setOut(''); setDone(null); setFb('');
    try {
      const r = await fetch('/api/v1/ai/ask?stream=1', { method: 'POST', signal: c.signal, credentials: 'include', headers: { 'content-type': 'application/json', authorization: `Bearer ${currentToken()}` }, body: JSON.stringify({ question }) });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error?.message ?? 'The assistant is unavailable. The rest of the app still works.');
      const reader = r.body!.getReader(); const dec = new TextDecoder(); let buf = '';
      for (;;) {
        const { value, done: d } = await reader.read(); if (d) break; buf += dec.decode(value, { stream: true });
        const parts = buf.split('\n\n'); buf = parts.pop()!;
        for (const p of parts) { const isDone = p.startsWith('event: done'); const data = JSON.parse(p.split('data: ')[1] ?? '{}'); if (isDone) setDone(data); else setOut((o) => o + data.delta); }
      }
    } catch (e: any) { if (e.name !== 'AbortError') setErr(e.message); }
    setBusy(false);
  };
  const send = async (feedback: 'up' | 'down') => { const correction = feedback === 'down' ? prompt('What was wrong? (optional)') ?? undefined : undefined; await api(`/ai/${done.id}/feedback`, { feedback, correction }).catch(() => {}); setFb(feedback === 'up' ? 'Thanks for the feedback.' : 'Thanks, your correction was saved.'); };
  return (
    <aside aria-label="AI assistant" className="fixed inset-x-2 bottom-2 z-20 max-h-[80vh] overflow-auto rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl md:inset-x-auto md:right-4 md:w-[26rem]">
      <div className="mb-2 flex items-center justify-between"><b>ERP assistant</b><button className="btn-soft !py-1" onClick={() => { ctl.current?.abort(); onClose(); }}>Close</button></div>
      <p className="mb-2 text-xs text-slate-500">Answers are generated from records your role can read. Open the sources to verify.</p>
      <div className="mb-2 flex flex-wrap gap-1">{['Which items are low on stock?', 'Pending approvals', 'Open purchase orders', 'Overdue invoices'].map((s) => <button key={s} className="chip hover:bg-brand-50" onClick={() => { setQ(s); ask(s); }}>{s}</button>)}</div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (q.trim().length >= 3) ask(q); }}>
        <input className="field" aria-label="Question" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about stock, POs, payables…" maxLength={300} />
        {busy ? <button type="button" className="btn-soft" onClick={() => ctl.current?.abort()}>Stop</button> : <button className="btn">Ask</button>}
      </form>
      {busy && !out && <p role="status" className="mt-3 text-sm text-slate-500">Thinking…</p>}
      {err && <p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{err}</p>}
      {out && <p data-testid="ai-answer" className="mt-3 whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-sm">{out}</p>}
      {done && <div className="mt-2 text-xs text-slate-500">
        <p>Generated by {done.provider} · prompt {done.promptId}</p>
        {done.sources.length > 0 && <p className="mt-1">Sources: {done.sources.map((s: any) => <Link key={s.id} className="mr-2 text-brand-600 underline" href={SOURCE_PAGE[s.type] ?? '/dashboard'} onClick={onClose}>{s.ref}</Link>)}</p>}
        <div className="mt-2 flex items-center gap-2">{fb ? <span>{fb}</span> : <><button className="btn-soft !py-1" onClick={() => send('up')}>Helpful</button><button className="btn-soft !py-1" onClick={() => send('down')}>Not right</button></>}</div></div>}
    </aside>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null); const [ready, setReady] = useState(false); const [chat, setChat] = useState(false);
  const path = usePathname().replace(/\/$/, '') || '/'; const router = useRouter(); const qc = useQueryClient();
  useEffect(() => { restore().then((u) => { setUser(u); setReady(true); }); }, []);
  useEffect(() => { if (ready && !user && path !== '/') router.replace('/'); if (ready && user && path === '/') router.replace(HOME); }, [ready, user, path, router]);
  if (!ready || (!user && path !== '/') || (user && path === '/')) return <Spinner />;
  if (!user) return <Ctx.Provider value={{ user, setUser }}>{children}</Ctx.Provider>;
  const section = '/' + path.split('/')[1];
  return (
    <Ctx.Provider value={{ user, setUser }}>
      <div className="md:flex">
        <aside className="bg-ink p-4 text-white md:sticky md:top-0 md:h-screen md:w-60 md:shrink-0">
          <Link href="/dashboard" className="mb-4 flex items-center gap-2 text-lg font-bold md:mb-8"><span className="grid size-9 place-items-center rounded-xl bg-gradient-to-br from-brand-500 to-fuchsia-500">X</span>EnterpriseX</Link>
          <nav aria-label="Main" className="flex gap-1 overflow-x-auto md:flex-col">
            {NAV.filter((n) => n[2].includes(user.role)).map(([href, label]) =>
              <Link key={href} href={href} aria-current={section === href ? 'page' : undefined} className={`whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium ${section === href ? 'bg-white/15' : 'text-slate-300 hover:bg-white/10'}`}>{label}</Link>)}
          </nav>
        </aside>
        <div className="min-w-0 flex-1">
          <header className="flex items-center justify-end gap-3 px-4 py-3 md:px-8">
            <button className="btn-soft" onClick={() => setChat(true)}>Ask assistant</button>
            <div className="text-right text-sm leading-tight"><div className="font-semibold">{user.name}</div><div className="capitalize text-slate-500">{user.role}</div></div>
            <button className="btn-soft" onClick={async () => { await signOut(); qc.clear(); setUser(null); router.replace('/'); }}>Sign out</button>
          </header>
          <main className="mx-auto max-w-6xl px-4 pb-28 md:px-8">{children}</main>
        </div>
      </div>
      {chat && <Assistant onClose={() => setChat(false)} />}
    </Ctx.Provider>
  );
}
export default function Shell({ children }: { children: React.ReactNode }) {
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } }));
  return <QueryClientProvider client={qc}><Frame>{children}</Frame></QueryClientProvider>;
}
