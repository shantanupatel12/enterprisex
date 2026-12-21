export type Role = 'procurement' | 'warehouse' | 'sales' | 'finance' | 'manager' | 'admin';
export interface User { id: string; name: string; email: string; role: Role; approvalLimit: number; warehouseId: string | null }
const BASE = `${process.env.NEXT_PUBLIC_API_URL ?? ''}/api/v1`;
let token = '';
export class ApiError extends Error { constructor(message: string, public status: number) { super(message); } }

async function send(path: string, init: RequestInit = {}) {
  return fetch(BASE + path, { ...init, credentials: 'include',
    headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...init.headers } });
}
let refreshing: Promise<User | null> | null = null;
/** One refresh at a time, so the rotating cookie is never reused by parallel requests. */
export function restore() {
  refreshing ??= send('/auth/refresh', { method: 'POST' }).then(async (r) => {
    if (!r.ok) { token = ''; return null; }
    const d = await r.json(); token = d.accessToken; return d.user as User;
  }).finally(() => { refreshing = null; });
  return refreshing;
}
export async function api<T = any>(path: string, body?: unknown, extra: RequestInit = {}): Promise<T> {
  const init: RequestInit = { ...extra, ...(body !== undefined ? { method: extra.method ?? 'POST', body: JSON.stringify(body) } : {}) };
  let r = await send(path, init);
  if (r.status === 401 && !path.startsWith('/auth/') && await restore()) r = await send(path, init);
  const data = r.status === 204 ? null : await r.json().catch(() => null);
  if (!r.ok) throw new ApiError(data?.error?.message ?? 'The server could not be reached', r.status);
  return data as T;
}
export async function signIn(path: string, body: unknown) {
  const d = await api<{ accessToken: string; user: User }>(path, body); token = d.accessToken; return d.user;
}
export async function signOut() { await api('/auth/logout', {}).catch(() => {}); token = ''; }
export const currentToken = () => token;
