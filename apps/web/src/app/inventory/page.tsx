'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { Spinner, Title, Table, Th, money, ErrorBox } from '../../components/ui';

export default function Inventory() {
  const [item, setItem] = useState('');
  const stock = useQuery({ queryKey: ['stock'], queryFn: () => api<any[]>('/stock') });
  const val = useQuery({ queryKey: ['valuation'], queryFn: () => api<any>('/reports/stock-valuation'), retry: false });
  const ledger = useQuery({ queryKey: ['ledger', item], queryFn: () => api<any[]>(`/stock-ledger?limit=30${item ? `&itemId=${item}` : ''}`), retry: false });
  if (stock.error) return <ErrorBox error={stock.error} />;
  if (!stock.data) return <Spinner />;
  return (<>
    <Title title="Inventory" sub="Stock is valued at moving-average cost. Every movement is an append-only ledger row linked to its source document." />
    <h2 className="mb-2 font-semibold">Stock on hand</h2>
    <Table head={<><Th>SKU</Th><Th>Item</Th><Th>Warehouse</Th><Th right>Qty</Th><Th right>Value</Th><Th /></>}>
      {stock.data.map((s) => <tr key={s.item_id + s.warehouse_id}><td>{s.sku}</td><td>{s.name}</td><td>{s.warehouse}</td><td className="text-right">{s.qty}</td><td className="text-right">{money(s.value)}</td><td>{s.low && <span className="chip bg-rose-50 text-rose-700">low</span>}</td></tr>)}</Table>
    {val.data && <p className="mt-2 text-sm text-slate-600">Total stock value {money(val.data.total)}{val.data.glInventory != null && <> · Inventory account in the ledger {money(val.data.glInventory)} <b className={val.data.total === val.data.glInventory ? 'text-emerald-700' : 'text-rose-700'}>{val.data.total === val.data.glInventory ? '(reconciled)' : '(MISMATCH)'}</b></>}</p>}
    {ledger.data && <><h2 className="mb-2 mt-8 font-semibold">Stock ledger <select aria-label="Filter item" className="field ml-2 !w-48" value={item} onChange={(e) => setItem(e.target.value)}><option value="">All items</option>{[...new Map(stock.data.map((s) => [s.item_id, s.sku])).entries()].map(([id, sku]) => <option key={id} value={id}>{sku}</option>)}</select></h2>
      <Table head={<><Th>When</Th><Th>SKU</Th><Th>Warehouse</Th><Th right>Change</Th><Th right>Value change</Th><Th right>Balance</Th><Th>Source</Th></>}>
        {ledger.data.map((l) => <tr key={l.id}><td>{new Date(l.created_at).toLocaleString()}</td><td>{l.sku}</td><td>{l.warehouse}</td><td className={`text-right ${l.qty_delta < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{l.qty_delta > 0 ? '+' : ''}{l.qty_delta}</td><td className="text-right">{money(l.value_delta)}</td><td className="text-right">{l.balance_qty}</td><td className="text-xs text-slate-500">{l.source_key.split(':')[0]}</td></tr>)}</Table></>}
  </>);
}
