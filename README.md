# EnterpriseX: integrated finance, procurement, inventory and sales ERP

Next.js (static export) + Express REST API + PostgreSQL + FastAPI finance service. **Synthetic data only.** What is complete, partial or mocked is listed honestly in [`docs/STATUS.md`](docs/STATUS.md).

Modules: chart of accounts, vendors, customers, items, purchase orders with approval limits, goods receipt, stock ledger (moving-average cost), vendor bills with three-way match, sales orders with credit limit, shipments, invoices, payments, journals and fiscal periods, reports, audit trail, and an AI assistant.
Roles: procurement officer, warehouse operator (scoped to one warehouse), sales user, finance officer, department manager, ERP administrator.

## Run locally (no Docker)
```
# Postgres running with databases enterprisex and enterprisex_test
cd apps/web && npm ci && npm run build && cd ../api && npm ci
export DATABASE_URL=postgres://postgres:postgres@localhost:5432/enterprisex DEMO_MODE=true JWT_SECRET=any-long-random-string-123
npm run seed && npm start          # http://localhost:4000
# optional Python service
cd ../../services/analytics && pip install -r requirements.txt && PY_SERVICE_KEY=dev uvicorn app.main:app --port 8000
# then start the API with PY_SERVICE_URL=http://localhost:8000 PY_SERVICE_KEY=dev
```
One-click demo logins on the sign-in page: procurement, warehouse, sales, finance, manager, admin. Typed password for `<role>@demo.test` (and `warehouse2@demo.test`, the Secondary-warehouse operator): `ErpDemo#2026`.
Migrations: `npm run migrate` (idempotent, advisory-locked). Seed: `npm run seed`.

## Tests
```
cd apps/api && npm run typecheck && npm test                                      # 52 API tests + AI golden-set evaluation
cd services/analytics && pip install -r requirements.txt && python -m pytest -q   # 18 tests
DATABASE_URL=... ./e2e/run.sh                                                     # re-seeds, then browser walkthrough (needs Playwright, app running)
```

## Docker
`cp .env.example .env`, edit the secrets, `docker compose up --build` (http://localhost:4000). Images run as non-root with health checks.

## Deploy on Render (free)
Render's free plan allows one database, so EnterpriseX shares an existing one in its own schema (`DB_SCHEMA=enterprisex`). Create the web service in the **same region** as that database and use its **Internal Database URL**.
New + > Web Service > this repo > Runtime Docker > Health check path `/ready` > env vars from `render.yaml`.

## Configuration (never commit real values)
`DATABASE_URL`, `DB_SCHEMA`, `JWT_SECRET`, `COOKIE_SECURE`, `DEMO_MODE`, `PY_SERVICE_URL`, `PY_SERVICE_KEY`, `AI_ENABLED`, `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL`, `AI_RATE_LIMIT`.

## Documentation
[Architecture, ER and data-flow diagrams](docs/ARCHITECTURE.md) · [Status and limitations](docs/STATUS.md) · [Incident report](docs/INCIDENT.md) · [OpenAPI](docs/openapi.yaml) · [Postman](docs/enterprisex.postman_collection.json) · [AI prompt, tools, golden set](ai/) · screenshots in `docs/screens/`.
Regenerate API docs from the routes with `node scripts/gen-docs.cjs`.
