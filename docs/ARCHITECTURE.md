# Architecture

## Services and who owns what
```mermaid
flowchart LR
  B[Browser: Next.js static app] -->|HTTPS, JWT + refresh cookie| API[Express API /api/v1]
  API -->|SQL, transactions| DB[(PostgreSQL: system of record)]
  API -->|HTTP, key header, 4 s timeout| PY[FastAPI finance service: stateless]
  API -.->|optional, 6 s timeout, fallback| LLM[OpenAI-compatible model]
```
- **PostgreSQL** owns every business record. **Express** is the only writer. **FastAPI** owns no data: it re-computes tax, validates journals, re-verifies the whole ledger and reconciles bank statements from rows sent to it.
- The AI assistant lives in Express, reads only through role-checked queries, and the model (optional) only rewords the resulting facts.

## Entity relationships
```mermaid
erDiagram
  organizations ||--o{ users : has
  organizations ||--o{ accounts : has
  vendors ||--o{ purchase_orders : receives
  purchase_orders ||--|{ po_lines : contains
  purchase_orders ||--o{ approvals : needs
  purchase_orders ||--o{ goods_receipts : "received by"
  goods_receipts ||--|{ grn_lines : contains
  purchase_orders ||--o{ vendor_bills : "billed by"
  customers ||--o{ sales_orders : places
  sales_orders ||--|{ so_lines : contains
  sales_orders ||--o{ shipments : "shipped by"
  sales_orders ||--o{ sales_invoices : "invoiced by"
  items ||--o{ stock_levels : "held as"
  items ||--o{ stock_ledger : "moved by"
  journal_entries ||--|{ journal_lines : contains
  accounts ||--o{ journal_lines : "posted to"
  vendor_bills ||--o{ payments : paid
  sales_invoices ||--o{ payments : paid
```
Every posting document has a `source_key` (`grn:<id>`, `ship:<id>`, `bill:<id>`, `sinv:<id>`, `pay:<id>`) on its journal entry and stock rows, which is how the three ledgers are tied together and how reversals find what to undo.

## Purchase-to-pay (one database transaction per step)
```mermaid
sequenceDiagram
  participant P as Procurement
  participant M as Manager/Finance
  participant W as Warehouse
  participant F as Finance
  P->>API: create PO, submit
  M->>API: approve (limit and not-own-request checked)
  W->>API: goods receipt + Idempotency-Key
  API->>DB: BEGIN; lock PO; bump received_qty (<= ordered); stock IN at cost; Dr Inventory / Cr GRNI; COMMIT
  F->>API: bill (vendor invoice no.)
  API->>DB: BEGIN; three-way match; Dr GRNI, Dr/Cr price variance, Dr input tax / Cr Payables; COMMIT
  F->>API: payment + Idempotency-Key
  API->>DB: Dr Payables / Cr Bank
```
Order-to-cash mirrors it: confirm (credit limit) > shipment (stock OUT at moving-average cost, Dr COGS / Cr Inventory) > invoice (Dr Receivables / Cr Revenue and output tax) > payment.

## AI request flow
`user question > auth + rate limit > intent routing > role check (refuse if not allowed) > fixed SQL on the caller's organisation > facts + source ids > (optional model rewords) > streamed to the UI with sources > feedback`.
Metadata (intent, provider, latency, source count, request id) is stored in `ai_requests`; the question text is not.

## Concurrency and consistency decisions
| Risk | Decision |
|---|---|
| Two people receive or ship the same stock | Row locks (`FOR UPDATE`) on the order and the stock level; guarded `UPDATE ... WHERE received_qty + n <= qty`; `CHECK (qty >= 0)` as a last line of defence |
| Retried request posts twice | `Idempotency-Key` unique per organisation; losing racers re-read and return the original |
| Same vendor invoice posted twice | `UNIQUE (org, vendor, bill_no)` |
| Ledger out of balance | App check plus a deferred constraint trigger that fails the commit |
| Edits to history | Triggers forbid UPDATE/DELETE on journals, stock ledger, audit log; corrections are reversing entries |
| Posting into a finished month | Application check plus a database trigger on closed periods |
| Failure halfway through a workflow | One transaction, so everything rolls back; tested with injected faults |
| Other organisations' data | Every query filters by the organisation taken from the database, never from the client |
Trade-off: plain `pg` queries instead of an ORM (small schema, explicit transactions). Money is integer paise to avoid floating-point error.
