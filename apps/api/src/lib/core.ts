import pg from 'pg';
import crypto from 'node:crypto';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { z } from 'zod';

// Money and counts are integers (paise); bigint columns are safe as JS numbers at this scale.
pg.types.setTypeParser(20, (v) => Number(v));

export const env = (k: string, d?: string): string => {
  const v = process.env[k] ?? d;
  if (v === undefined) throw new Error(`Missing environment variable ${k}`);
  return v;
};

export function schemaName() {
  const s = process.env.DB_SCHEMA ?? 'public';
  if (!/^[a-z_][a-z0-9_]{0,40}$/.test(s)) throw new Error('DB_SCHEMA is not a valid name');
  return s;
}
export const pool = new pg.Pool({
  connectionString: env('DATABASE_URL', 'postgres://postgres:postgres@localhost:5432/enterprisex'),
  // Lets two apps share one database safely by using separate schemas.
  ...(process.env.DB_SCHEMA ? { options: `-c search_path=${schemaName()}` } : {}),
  max: 10, connectionTimeoutMillis: 5000,
});
export const q = async <T extends pg.QueryResultRow = any>(sql: string, p: unknown[] = []): Promise<T[]> => (await pool.query<T>(sql, p)).rows;
export type Db = pg.PoolClient;
export async function tx<T>(fn: (c: Db) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}

export class AppError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
export const notFound = (what = 'Record') => new AppError(404, 'NOT_FOUND', `${what} not found`);
export const forbidden = (m = 'You are not allowed to do this', code = 'FORBIDDEN') => new AppError(403, code, m);

export const h = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req, res, next: NextFunction) => { fn(req, res).catch(next); };
export const body = <T extends z.ZodType>(s: T, req: Request): z.infer<T> => s.parse(req.body);
export const uuid = (v: unknown): string => z.uuid().parse(v);

export type Actor = { id: string | null; org_id: string; request_id?: string };
export const actorOf = (req: Request): Actor => ({ id: req.user.id, org_id: req.user.org_id, request_id: req.id });
export async function audit(db: { query: (sql: string, p?: any[]) => Promise<any> }, a: Actor, action: string, entityType: string, entityId: string, meta: object = {}) {
  await db.query('INSERT INTO audit_log(org_id,actor_id,action,entity_type,entity_id,meta,request_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [a.org_id, a.id, action, entityType, entityId, JSON.stringify(meta), a.request_id ?? null]);
}

export function rateLimit(max: number, windowMs: number): RequestHandler {
  const hits = new Map<string, { n: number; reset: number }>();
  return (req, _res, next) => {
    const key = req.user?.id ?? req.ip ?? 'anon';
    const now = Date.now();
    let e = hits.get(key);
    if (!e || e.reset < now) { e = { n: 0, reset: now + windowMs }; hits.set(key, e); }
    if (++e.n > max) return next(new AppError(429, 'RATE_LIMITED', 'Too many requests, please wait a moment'));
    next();
  };
}
export const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
