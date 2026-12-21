'use client';
export const Spinner = () => <div role="status" className="py-16 text-center text-sm text-slate-500">Loading…</div>;
export const ErrorBox = ({ error }: { error: unknown }) =>
  error ? <div role="alert" className="my-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{(error as Error).message}</div> : null;
export const Empty = ({ children }: { children: React.ReactNode }) => <div className="card text-center text-sm text-slate-500">{children}</div>;
export const Progress = ({ value }: { value: number }) => (
  <div role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
    <div className="h-full rounded-full bg-gradient-to-r from-brand-500 to-fuchsia-500 transition-all" style={{ width: `${value}%` }} />
  </div>
);
export const Title = ({ title, sub, children }: { title: string; sub?: string; children?: React.ReactNode }) => (
  <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
    <div><h1 className="text-2xl font-bold tracking-tight">{title}</h1>{sub && <p className="mt-1 text-sm text-slate-500">{sub}</p>}</div>{children}
  </div>
);
const COVERS = ['from-indigo-500 to-violet-500', 'from-sky-500 to-emerald-500', 'from-amber-500 to-rose-500', 'from-fuchsia-500 to-indigo-600'];
export const cover = (s: string) => COVERS[[...s].reduce((n, c) => n + c.charCodeAt(0), 0) % COVERS.length];
/** The API sends integer paise. */
export const money = (n: number | string | null | undefined) => (n == null ? '-' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n) / 100));
export const toPaise = (rupees: string | number) => Math.round(Number(rupees) * 100);
export const newKey = () => crypto.randomUUID();
const TONE: Record<string, string> = { approved: 'bg-emerald-50 text-emerald-700', posted: 'bg-emerald-50 text-emerald-700', paid: 'bg-emerald-50 text-emerald-700', received: 'bg-emerald-50 text-emerald-700', shipped: 'bg-emerald-50 text-emerald-700', billed: 'bg-sky-50 text-sky-700', invoiced: 'bg-sky-50 text-sky-700', confirmed: 'bg-sky-50 text-sky-700', pending_approval: 'bg-amber-50 text-amber-700', pending: 'bg-amber-50 text-amber-700', partially_received: 'bg-amber-50 text-amber-700', partially_shipped: 'bg-amber-50 text-amber-700', rejected: 'bg-rose-50 text-rose-700', cancelled: 'bg-rose-50 text-rose-700', void: 'bg-rose-50 text-rose-700', reversed: 'bg-rose-50 text-rose-700' };
export const Badge = ({ s }: { s: string }) => <span className={`chip ${TONE[s] ?? ''}`}>{s.replace(/_/g, ' ')}</span>;
export const Th = ({ children, right }: { children?: React.ReactNode; right?: boolean }) => <th className={`py-2 pr-3 font-medium ${right ? 'text-right' : ''}`}>{children}</th>;
export const Table = ({ head, children }: { head: React.ReactNode; children: React.ReactNode }) => <div className="card overflow-x-auto !p-0"><table className="w-full min-w-[640px] text-sm"><thead><tr className="text-left text-slate-500 [&>th]:px-4 [&>th]:py-3">{head}</tr></thead><tbody className="[&>tr]:border-t [&>tr]:border-slate-100 [&_td]:px-4 [&_td]:py-2.5">{children}</tbody></table></div>;
export const Msg = ({ children }: { children?: React.ReactNode }) => (children ? <p role="status" className="my-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{children}</p> : null);
export const Stat = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="card"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p><p className="mt-1 text-2xl font-bold">{value}</p></div>
);
