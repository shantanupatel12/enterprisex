// Builds docs/openapi.yaml and the Postman collection from the route files, so the docs cannot list an endpoint that does not exist.
const fs = require('fs');
const files = { 'apps/api/src/routes/erp.ts': ['erp'], 'apps/api/src/routes/reports.ts': ['reports'], 'apps/api/src/routes/ai.ts': ['ai'], 'apps/api/src/routes/auth.ts': ['auth'] };
const eps = [];
for (const [f, [router]] of Object.entries(files)) {
  for (const m of fs.readFileSync(f, 'utf8').matchAll(new RegExp(`${router}\\.(get|post)\\('([^']+)'(?:, role\\(([^)]*)\\))?`, 'g'))) {
    let path = m[2].replace(/:(\w+)/g, '{$1}'); if (router === 'auth') path = '/auth' + path;
    const roles = m[3] ? m[3].replace(/'|ADMIN|\.\.\.FIN/g, (x) => (x === 'ADMIN' ? 'admin' : x === '...FIN' ? 'finance, manager, admin' : '')).replace(/\s+/g, ' ').trim() : router === 'auth' ? 'public (me: any signed-in user)' : 'any signed-in user';
    eps.push({ method: m[1], path, roles: roles.replace(/^, |, $/g, '') });
  }
}
const IDEM = ['/goods-receipts', '/shipments', '/sales-invoices', '/payments'];
let y = `openapi: 3.0.3
info:
  title: EnterpriseX API
  version: 1.0.0
  description: |
    Base path /api/v1. Auth: Bearer access token (15 min) from /auth/login or /auth/demo; refresh token is an httpOnly cookie.
    Money is integer paise (INR). Errors look like {error:{code,message,requestId}}. Postings (goods receipt, shipment, sales invoice, payment) require an
    Idempotency-Key header; repeating a key returns 200 with alreadyExisted=true instead of posting again.
    Lists accept page and limit (max 100). Rate limits: auth 60/min, AI 30/min per user.
    State machines: PO draft>pending_approval>approved>partially_received>received>billed (rejected/cancelled);
    SO draft>confirmed>partially_shipped>shipped>invoiced; bill posted>paid|void; GRN posted>reversed; period open<>closed.
    Common error codes: VALIDATION 400, UNAUTHORIZED 401, ROLE_NOT_ALLOWED / APPROVAL_LIMIT / SELF_APPROVAL / WAREHOUSE_SCOPE 403, NOT_FOUND 404,
    INVALID_STATE / PERIOD_CLOSED / INSUFFICIENT_STOCK / DUPLICATE_INVOICE / ALREADY_BILLED 409, OVER_RECEIPT / OVER_SHIPMENT / MATCH_FAILED / CREDIT_LIMIT / OVERPAYMENT / JOURNAL_UNBALANCED 422, RATE_LIMITED 429, SERVICE_UNAVAILABLE / AI_DISABLED 503.
servers: [{ url: /api/v1 }]
security: [{ bearer: [] }]
paths:
`;
const byPath = {}; for (const e of eps) (byPath[e.path] ??= []).push(e);
for (const [p, list] of Object.entries(byPath)) {
  y += `  ${p}:\n`;
  for (const e of list) {
    y += `    ${e.method}:\n      summary: ${e.method.toUpperCase()} ${p}\n      description: 'Allowed roles: ${e.roles}.'\n`;
    if (e.method === 'post' && IDEM.includes(p)) y += `      parameters:\n        - { name: Idempotency-Key, in: header, required: true, schema: { type: string, minLength: 8, maxLength: 80 } }\n`;
    y += `      responses:\n        '200': { description: OK }\n${e.method === 'post' ? "        '201': { description: Created }\n" : ''}        '400': { $ref: '#/components/responses/Err' }\n        '401': { $ref: '#/components/responses/Err' }\n        '403': { $ref: '#/components/responses/Err' }\n        '409': { $ref: '#/components/responses/Err' }\n        '422': { $ref: '#/components/responses/Err' }\n`;
  }
}
y += `components:
  securitySchemes:
    bearer: { type: http, scheme: bearer, bearerFormat: JWT }
  responses:
    Err:
      description: Error
      content:
        application/json:
          schema:
            type: object
            properties:
              error: { type: object, properties: { code: { type: string }, message: { type: string }, requestId: { type: string } } }
`;
fs.writeFileSync('docs/openapi.yaml', y);
const col = { info: { name: 'EnterpriseX', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' }, auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}', type: 'string' }] }, variable: [{ key: 'base', value: 'http://localhost:4000/api/v1' }, { key: 'token', value: '' }],
  item: eps.map((e) => ({ name: `${e.method.toUpperCase()} ${e.path}`, request: { method: e.method.toUpperCase(), header: [{ key: 'Content-Type', value: 'application/json' }, ...(e.method === 'post' && IDEM.includes(e.path) ? [{ key: 'Idempotency-Key', value: '{{$guid}}' }] : [])], url: '{{base}}' + e.path.replace(/\{(\w+)\}/g, ':$1'), description: `Allowed roles: ${e.roles}` } })) };
fs.writeFileSync('docs/enterprisex.postman_collection.json', JSON.stringify(col, null, 1));
console.log(eps.length + ' endpoints');
