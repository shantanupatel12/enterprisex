# Incident exercise report (Assessment 15)

**This is a controlled simulation, not a production outage.** The faults are injected by the test suite and by switching the AI feature off; nothing was observed in a deployed environment.

## Scenario A: failure halfway through a goods receipt (partial workflow completion)
- **Trigger:** test-only header `x-fail-at: after_stock` makes the server throw after stock has been added but before the journal is written (and `after_journal` for the later point).
- **Detection:** HTTP 500 with a request id; the Ledger integrity panel and `GET /reports/integrity` compare stock subledger, payables, receivables and GRNI to the general ledger (6 checks).
- **Root cause class:** stock and journal are separate writes; without a shared transaction a crash between them leaves inventory value and the ledger disagreeing.
- **Containment and recovery:** both writes, the order line quantity and the order status are in one transaction, so the failed request leaves no trace. A retry with the same input succeeds once the fault is gone.
- **Evidence:** test `FAILURE PATH: an error halfway through a receipt rolls back stock, journal and order state` (counts of journal entries, stock rows and receipts are identical before and after; integrity still OK). Same for shipments.
- **Preventive tests:** the two tests above, the concurrency test (two shippers, last units, one gets 409), the duplicate-invoice test, and the final integrity test that runs after every other test.

## Scenario B: duplicate invoice posting
- **Trigger:** the same vendor invoice number is posted twice (and a retried receipt/payment with the same Idempotency-Key, including three parallel requests).
- **Result:** second bill gets 409 `DUPLICATE_INVOICE`; retried postings return the original with `alreadyExisted: true`; stock and ledger change exactly once.
- **Prevention:** unique constraints (`vendor_bills(org, vendor, bill_no)`, `idempotency_key` per organisation) so correctness does not depend on the UI.

## Scenario C: AI provider outage and AI disabled
- **Trigger:** the model call fails (mocked network error); then `AI_ENABLED=false`.
- **Result:** with a failing provider the assistant answers from the deterministic facts and records `provider = offline-mock(fallback)`. With the flag off, `/ai/ask` returns 503 `AI_DISABLED` and every ERP screen and API keeps working (tested).
- **Unsafe proposal check:** the reorder suggestion creates nothing; a person must press "Create draft PO", and the order still needs normal approval. Instructions hidden in a vendor name are treated as data (test: no approvals change).
- **Recovery:** set `AI_API_KEY` empty to return to the offline mode, or `AI_ENABLED=false`; revert `ai/prompts/erp-assist-v1.md` if a wording change regressed (golden set: `npm test -- ai-eval`).

## Impact, remediation, learnings
No customer impact (simulation). Remediation is the design above. Not covered: real traces, metrics dashboards, alert thresholds and queue incidents, because there is no queue and no metrics backend (see STATUS.md).
