# Status per assessment (honest)

Legend: **Done** = works and is tested. **Partial** = some of it. **Not built** = not in this repository. Test counts: 52 API tests + 1 AI golden-set evaluation, 18 Python tests, one browser walkthrough.

| # | Assessment | Status | Evidence / notes |
|---|---|---|---|
| 01 | Frontend | Done | Next.js + TypeScript + Tailwind + TanStack Query. Dashboard, procurement, approvals, inventory, sales, finance, reports, master data, audit. Navigation is role-aware; the API enforces permissions. Validation is shown inline and loading/error/empty states exist. No React Testing Library unit tests; coverage is the Playwright walkthrough (`e2e/`). Forms are validated by the browser plus the server (no client schema library). |
| 02 | Backend | Done | `apps/api/src/lib/erp.ts` (domain), `routes/`. 58 endpoints, versioned `/api/v1`, pagination, request ids, consistent errors. |
| 03 | Database | Done | `apps/api/db/schema.sql`: constraints, deferred balance trigger, append-only triggers, closed-period trigger, unique keys. Indexes on the measured query paths only (ledger, journal). |
| 04 | Authorization | Done | Roles, approval limits, no self-approval, warehouse scoping, organisation isolation, audit history. "Branch" and "department-level" access are **not** modelled (organisation, warehouse and module/role only). |
| 05 | Python finance | Partial | FastAPI: tax (Decimal, vectors shared with Node), journal validation, ledger verification, bank reconciliation, 100k-line benchmark under 2 s. The Node API calls verify-ledger and reconcile; journal validation and tax endpoints are exposed but the API uses its own integer tax code. No financial export (CSV/XML) files and no report generation in Python. |
| 06 | FastAPI reporting | Partial | Reports (trial balance, P&L, balance sheet, aging, stock valuation, integrity) are **SQL in the Express API**, not FastAPI. FastAPI does verification/reconciliation only. |
| 07 | Workflow engine | Done | PO approval > receipt > three-way match > stock and journal posting. Compensation by reversing receipt / voiding bill (reversing entries). Fault-injection tests prove rollback. Shipments cannot be reversed (not built). |
| 08 | Integrations | **Not built** (mostly) | No email, document storage or vendor API integrations and no accounting export/import formats. Only the Python service call (timeout, safe 503, key header) exists. |
| 09 | Docker | Partial | Dockerfiles and compose (db, python service, app) with health checks and non-root users. **Not run here** (no Docker in the build environment); CI builds the images. No Redis or worker (none needed by the current design). |
| 10 | Git governance | Partial | CODEOWNERS and PR template are in the repo. Branch protection, PR history and release tags must be done on GitHub by the owner. Migrations are a single schema file (no migration sequencing). |
| 11 | CI/CD | Partial | GitHub Actions: typecheck, API tests (with Postgres), AI golden set, web build, Python tests, `npm audit`, Docker image builds. No contract or deployment stages; Render deploys from `main`. |
| 12 | E2E testing | Done | P2P, O2C, valuation reconciliation, journal balance, duplicate invoice, concurrent shipping, rollback tests; browser walkthrough. No load tests. |
| 13 | API docs | Done | `docs/openapi.yaml` and Postman collection **generated from the routes** (`scripts/gen-docs.cjs`): paths, methods, roles, idempotency header, error codes, state machines. Request/response schemas are not detailed. |
| 14 | Deployment | Partial | Render (HTTPS, health check, database not public: internal URL). No backups or restore evidence, no monitoring or metrics, no private networking beyond Render's, no custom domain. Free tier sleeps and the free database expires after about 30 days. |
| 15 | Incident simulation | Partial | `docs/INCIDENT.md`: simulated with injected faults and tests; no production incident. |

## AI and agentic extensions
| Area | Status | Notes |
|---|---|---|
| Assistant UX | Done | Streaming (SSE), stop button, error state, sources as links, feedback with correction, works only on records the role can read. No conversation history. |
| LLM API boundary | Partial | Optional OpenAI-compatible provider via env, 6 s timeout, fallback, prompt id/version, metadata stored without question text, correlation id. No retries with backoff; no token accounting. |
| Retrieval / pgvector | **Not built** | The assistant uses fixed SQL queries per intent. No embeddings, chunking or vector store. |
| AI security | Partial | Role/tenant checks, refusal, injection-as-data test, plain-text rendering, rate limit, read-only. No redaction layer or full threat model document. |
| Python data pipeline | **Not built** | |
| FastAPI model/retrieval service | **Not built** | The Python service is finance logic, not a model service. |
| Stateful agent (LangGraph) | **Not built** | Only a reorder *suggestion* with a human pressing "Create draft PO" (audited `viaAi`). No planner, checkpoints or tool loop. |
| Tools / MCP | **Not built** | `ai/tools.json` documents the read-only data sources; no MCP server and no write tools. |
| Containerised AI runtime | Partial | Mock provider by default; flags via env. |
| Versioned prompts | Partial | `ai/prompts/`, `ai/tools.json`, `ai/eval/golden.json`, rollback documented. No PR history yet. |
| CI quality gates / eval | Partial | Golden set of 14 cases with thresholds runs in CI (intent accuracy, refusal, grounding). Deterministic, no live model. No hallucination or cost metrics. |
| AI API docs | Partial | OpenAPI lists AI endpoints; prompt and tool docs in `ai/`. |
| AI observability | Partial | `ai_requests` table (latency, ok, provider, source count). No dashboards or alerts. |
| AI incident | Partial | See INCIDENT.md scenario C. |

## Mocked or simplified
Single currency (INR), single flat tax rate per item, no landed cost, no stock transfers or adjustments, no returns or credit notes, no multi-currency, no bank feeds, demo logins and seeded passwords are for the demo only (`DEMO_MODE=true`; keep false for anything real). All data is synthetic.
