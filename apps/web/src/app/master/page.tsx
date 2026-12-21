'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useUser } from '../../components/Shell';
import { Spinner, Title, Table, Th, money } from '../../components/ui';

export default function Master() {
  const user = useUser();
  const vendors = useQuery({ queryKey: ['vendors'], queryFn: () => api<any[]>('/vendors') });
  const items = useQuery({ queryKey: ['items'], queryFn: () => api<any[]>('/items') });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api<any[]>('/accounts') });
  const customers = useQuery({ queryKey: ['customers'], queryFn: () => api<any[]>('/customers'), enabled: ['sales', 'finance', 'manager', 'admin'].includes(user.role), retry: false });
  if (!vendors.data || !items.data || !accounts.data) return <Spinner />;
  return (<>
    <Title title="Master data" sub="Chart of accounts, vendors, customers and items." />
    <h2 className="mb-2 font-semibold">Chart of accounts</h2>
    <Table head={<><Th>Code</Th><Th>Name</Th><Th>Type</Th><Th right>Balance (Dr − Cr)</Th></>}>{accounts.data.map((a) => <tr key={a.id}><td>{a.code}</td><td>{a.name}</td><td>{a.type}</td><td className="text-right">{money(a.balance)}</td></tr>)}</Table>
    <h2 className="mb-2 mt-8 font-semibold">Vendors</h2>
    <Table head={<><Th>Code</Th><Th>Name</Th><Th right>Terms (days)</Th></>}>{vendors.data.map((v) => <tr key={v.id}><td>{v.code}</td><td>{v.name}</td><td className="text-right">{v.terms_days}</td></tr>)}</Table>
    {customers.data && <><h2 className="mb-2 mt-8 font-semibold">Customers</h2>
      <Table head={<><Th>Code</Th><Th>Name</Th><Th right>Credit limit</Th><Th right>Outstanding</Th></>}>{customers.data.map((c) => <tr key={c.id}><td>{c.code}</td><td>{c.name}</td><td className="text-right">{money(c.credit_limit)}</td><td className="text-right">{money(c.outstanding)}</td></tr>)}</Table></>}
    <h2 className="mb-2 mt-8 font-semibold">Items</h2>
    <Table head={<><Th>SKU</Th><Th>Name</Th><Th right>Price</Th><Th right>Tax %</Th><Th right>On hand</Th><Th right>Reorder at</Th></>}>{items.data.map((i) => <tr key={i.id}><td>{i.sku}</td><td>{i.name}</td><td className="text-right">{money(i.sale_price)}</td><td className="text-right">{i.tax_bps / 100}</td><td className="text-right">{i.on_hand}</td><td className="text-right">{i.reorder_level}</td></tr>)}</Table>
  </>);
}
