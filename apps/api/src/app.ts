import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { AppError, q } from './lib/core.js';
import { authenticate } from './lib/auth.js';
import { auth } from './routes/auth.js';
import { erp } from './routes/erp.js';
import { reports } from './routes/reports.js';
import { ai } from './routes/ai.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  // Next.js static export uses inline scripts, so script-src allows them.
  app.use(helmet({ contentSecurityPolicy: { directives: { scriptSrc: ["'self'", "'unsafe-inline'"], upgradeInsecureRequests: null } } }));
  if (process.env.WEB_ORIGIN) app.use(cors({ origin: process.env.WEB_ORIGIN, credentials: true }));
  app.use(express.json({ limit: '200kb', verify: (req, _res, buf) => { (req as any).rawBody = buf; } }));
  app.use((req, res, next) => {
    req.id = crypto.randomUUID(); res.setHeader('X-Request-Id', req.id);
    const t = Date.now();
    res.on('finish', () => { if (process.env.NODE_ENV !== 'test') console.log(JSON.stringify({ id: req.id, method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - t })); });
    next();
  });
  app.get('/health', (_q, res) => { res.json({ status: 'ok' }); });
  app.get('/ready', async (_q, res) => { try { await q('SELECT 1'); res.json({ status: 'ready' }); } catch { res.status(503).json({ status: 'not_ready' }); } });

  const api = express.Router();
  api.use('/auth', auth);
  api.use(authenticate);
  api.use(erp);
  api.use(reports);
  api.use(ai);
  app.use('/api/v1', api);
  app.use('/api', (_q, _r, next) => next(new AppError(404, 'NOT_FOUND', 'Unknown endpoint')));

  const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/out');
  if (fs.existsSync(web)) app.use(express.static(web, { extensions: ['html'] }));

  const onError: ErrorRequestHandler = (err, req, res, _next) => {
    let status = 500, code = 'INTERNAL', message = 'Something went wrong';
    if (err instanceof AppError) ({ status, code, message } = err);
    else if (err instanceof z.ZodError) { status = 400; code = 'VALIDATION'; message = err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '); }
    else if (err?.code === '23505') { status = 409; code = /bill_no/.test(err.constraint ?? '') ? 'DUPLICATE_INVOICE' : 'DUPLICATE'; message = code === 'DUPLICATE_INVOICE' ? 'This vendor invoice number was already posted' : 'A record with the same unique value already exists'; }
    else if (err?.code === '23514' && /^(Journal entry|Period)/.test(err.message)) { status = 422; code = 'LEDGER_RULE'; message = err.message; }
    else if (err?.code === '23514' || err?.code === '23503') { status = 409; code = 'CONSTRAINT'; message = 'The change would break a data rule'; }
    else if (err?.code === '22P02') { status = 400; code = 'VALIDATION'; message = 'Invalid identifier'; }
    else if (err?.type === 'entity.parse.failed') { status = 400; code = 'BAD_JSON'; message = 'Invalid JSON'; }
    else console.error(req.id, err);
    res.status(status).json({ error: { code, message, requestId: req.id } });
  };
  app.use(onError);
  return app;
}
