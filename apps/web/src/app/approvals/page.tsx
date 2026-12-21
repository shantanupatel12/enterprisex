'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAct } from '../../lib/hooks';
import { useUser } from '../../components/Shell';
import { ErrorBox, Spinner, Title, Table, Th, Badge, Msg, money } from '../../components/ui';

export default function Approvals() {
  const user = useUser(); const [all, setAll] = useState(false);
  const list = useQuery({ queryKey: ['approvals', all], queryFn: () => api<any[]>(`/approvals${all ? '?status=all' : ''}`) });
  const decide = useAct((a: { id: string; d: string }) => api(`/approvals/${a.id}/${a.d}`, { comment: a.d === 'reject' ? 'Rejected from the approvals screen' : undefined }), (r) => `Request ${r.status}.`);
  if (!list.data) return <Spinner />;
  return (<>
    <Title title="Approvals" sub={`Your approval limit is ${money(user.approvalLimit)}. You cannot approve your own requests.`}>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show decided</label></Title>
    <ErrorBox error={decide.error} /><Msg>{decide.msg}</Msg>
    <Table head={<><Th>Request</Th><Th>Requested by</Th><Th right>Amount</Th><Th>Status</Th><Th /></>}>
      {list.data.map((a) => <tr key={a.id}><td>{a.entity_ref}</td><td>{a.requested_by}</td><td className="text-right">{money(a.amount)}</td><td><Badge s={a.status} /></td>
        <td className="space-x-2 text-right">{a.status === 'pending' && ['manager', 'finance', 'admin'].includes(user.role) && (a.can_decide ? <><button className="btn !py-1" disabled={decide.busy} onClick={() => decide.run({ id: a.id, d: 'approve' })}>Approve</button><button className="btn-soft !py-1" disabled={decide.busy} onClick={() => decide.run({ id: a.id, d: 'reject' })}>Reject</button></>
          : <span className="text-xs text-slate-500">{a.amount > user.approvalLimit ? 'Above your limit' : 'Your own request'}</span>)}</td></tr>)}</Table>
    {!list.data.length && <p className="card mt-3 text-center text-sm text-slate-500">Nothing is waiting for approval.</p>}
  </>);
}
