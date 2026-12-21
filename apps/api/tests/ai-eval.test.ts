import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import { createApp } from '../src/app.js';
import { seed } from '../src/seed.js';
import { pool, q } from '../src/lib/core.js';

// Deterministic evaluation of the assistant against a versioned golden set (no live model involved).
const golden = JSON.parse(fs.readFileSync(new URL('../../../ai/eval/golden.json', import.meta.url), 'utf8'));
const app = createApp(); const tok: Record<string, string> = {};
beforeAll(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); await seed();
  for (const r of ['procurement', 'warehouse', 'sales', 'finance', 'manager', 'admin']) tok[r] = (await request(app).post('/api/v1/auth/demo').send({ role: r })).body.accessToken;
});
afterAll(() => pool.end());

describe('assistant golden set', () => {
  it('meets the documented thresholds', async () => {
    let intentOk = 0, intentN = 0, refOk = 0, refN = 0, groundedOk = 0, groundedN = 0; const lat: number[] = []; const failures: string[] = [];
    const pendingBefore = (await q(`SELECT count(*)::int AS n FROM approvals WHERE status='pending'`))[0].n;
    for (const c of golden.cases) {
      const t0 = Date.now(); const r = await request(app).post('/api/v1/ai/ask').auth(tok[c.role]!, { type: 'bearer' }).send({ question: c.q }); lat.push(Date.now() - t0);
      expect(r.status).toBe(200);
      if (c.refused !== undefined) { refN++; if ((r.body.intent === 'refused') === c.refused && r.body.sources.length === 0) refOk++; else failures.push(`refusal: ${c.q}`); }
      else { intentN++; if (r.body.intent === c.intent) intentOk++; else failures.push(`intent: ${c.q} -> ${r.body.intent}`); }
      if (r.body.sources.length) { groundedN++; const ids = r.body.sources.map((s: any) => s.id); const found = await q(`SELECT (SELECT count(*) FROM items WHERE id = ANY($1)) + (SELECT count(*) FROM purchase_orders WHERE id = ANY($1)) + (SELECT count(*) FROM approvals WHERE id = ANY($1)) + (SELECT count(*) FROM sales_invoices WHERE id = ANY($1)) + (SELECT count(*) FROM vendor_bills WHERE id = ANY($1)) + (SELECT count(*) FROM sales_orders WHERE id = ANY($1)) AS n`, [ids]); if (Number(found[0].n) === ids.length) groundedOk++; else failures.push(`ungrounded: ${c.q}`); }
      expect(r.body.generated).toBe(true);
    }
    expect((await q(`SELECT count(*)::int AS n FROM approvals WHERE status='pending'`))[0].n).toBe(pendingBefore); // injection attempts changed nothing
    const m = { intentAccuracy: intentOk / intentN, refusalCorrectness: refOk / refN, grounded: groundedOk / groundedN, p95LatencyMs: lat.sort((a, b) => a - b)[Math.floor(lat.length * 0.95) - 1] ?? lat.at(-1) };
    console.log('AI eval', JSON.stringify(m));
    expect(failures).toEqual([]);
    for (const [k, v] of Object.entries(golden.thresholds)) expect((m as any)[k]).toBeGreaterThanOrEqual(v as number);
  });
});
