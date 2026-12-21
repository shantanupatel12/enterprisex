'use client';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';

/** Runs an action, shows a success message, refreshes all data. Errors are exposed for <ErrorBox>. */
export function useAct<T = any>(fn: (arg: T) => Promise<any>, ok: (r: any) => string) {
  const qc = useQueryClient(); const [msg, setMsg] = useState('');
  const m = useMutation({ mutationFn: fn, onMutate: () => setMsg(''), onSuccess: (r) => { setMsg(ok(r)); qc.invalidateQueries(); } });
  return { run: m.mutate, busy: m.isPending, error: m.error, msg };
}
