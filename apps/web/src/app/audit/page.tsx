'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { ErrorBox, Spinner, Title, Table, Th } from '../../components/ui';

export default function Audit() {
  const log = useQuery({ queryKey: ['audit'], queryFn: () => api<any[]>('/audit?limit=100') });
  if (log.error) return <ErrorBox error={log.error} />;
  if (!log.data) return <Spinner />;
  return (<>
    <Title title="Audit trail" sub="Append-only: the database refuses edits and deletes. Each row carries the request id for log tracing." />
    <Table head={<><Th>When</Th><Th>Who</Th><Th>Action</Th><Th>Record</Th><Th>Details</Th><Th>Request</Th></>}>
      {log.data.map((r) => <tr key={r.id}><td>{new Date(r.at).toLocaleString()}</td><td>{r.actor ?? 'system'}</td><td>{r.action}</td><td>{r.entity_type}</td><td className="max-w-xs truncate text-xs text-slate-500">{JSON.stringify(r.meta)}</td><td className="text-xs text-slate-400">{r.request_id?.slice(0, 8)}</td></tr>)}</Table>
  </>);
}
