import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Request, Response, RequestHandler } from 'express';
import { env, q, sha, AppError, forbidden } from './core.js';

export type Role = 'procurement' | 'warehouse' | 'sales' | 'finance' | 'manager' | 'admin';
export interface User { id: string; org_id: string; warehouse_id: string | null; approval_limit: number; email: string; name: string; role: Role }
declare global { namespace Express { interface Request { user: User; id: string } } }

const secret = () => {
  const s = env('JWT_SECRET', process.env.NODE_ENV === 'production' ? undefined : 'dev-only-secret-change-me');
  if (s.length < 16) throw new Error('JWT_SECRET is too short');
  return s;
};

export const hashPassword = (pw: string) => {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
};
export const checkPassword = (pw: string, stored: string) => {
  const [salt, hash] = stored.split(':');
  return crypto.timingSafeEqual(Buffer.from(hash!, 'hex'), crypto.scryptSync(pw, salt!, 64));
};

/** Short-lived access token in the response body, rotating refresh token in an httpOnly cookie. */
export async function startSession(res: Response, userId: string, family: string = crypto.randomUUID()) {
  const [u] = await q<User & { token_version: number }>(`SELECT id,org_id,warehouse_id,approval_limit,email,name,role,token_version FROM users WHERE id=$1 AND status='active'`, [userId]);
  const refresh = crypto.randomBytes(32).toString('base64url');
  await q(`INSERT INTO refresh_tokens(token_hash,family,user_id,expires_at) VALUES ($1,$2,$3, now() + interval '7 days')`, [sha(refresh), family, userId]);
  res.cookie('rt', refresh, { httpOnly: true, sameSite: 'strict', secure: process.env.COOKIE_SECURE === 'true', path: '/api/v1/auth', maxAge: 7 * 864e5 });
  const user = { id: u!.id, name: u!.name, email: u!.email, role: u!.role, approvalLimit: u!.approval_limit, warehouseId: u!.warehouse_id };
  return { accessToken: jwt.sign({ sub: userId, tv: u!.token_version }, secret(), { expiresIn: '15m' }), user };
}
export const readRefresh = (req: Request) => /(?:^|;\s*)rt=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];

export const authenticate: RequestHandler = async (req, _res, next) => {
  try {
    const token = /^Bearer (.+)$/.exec(req.get('authorization') ?? '')?.[1];
    if (!token) throw new AppError(401, 'UNAUTHORIZED', 'Please sign in');
    let p: jwt.JwtPayload;
    try { p = jwt.verify(token, secret()) as jwt.JwtPayload; }
    catch { throw new AppError(401, 'UNAUTHORIZED', 'Your session has expired'); }
    // Role and organization always come from the database, never from the client.
    const [u] = await q<User & { token_version: number }>(`SELECT id,org_id,warehouse_id,approval_limit,email,name,role,token_version FROM users WHERE id=$1 AND status='active'`, [p.sub]);
    if (!u || u.token_version !== p.tv) throw new AppError(401, 'UNAUTHORIZED', 'Session has been revoked');
    req.user = u;
    next();
  } catch (e) { next(e); }
};
export const role = (...roles: Role[]): RequestHandler => (req, _res, next) =>
  next(roles.includes(req.user.role) ? undefined : forbidden('Your role cannot do this', 'ROLE_NOT_ALLOWED'));
