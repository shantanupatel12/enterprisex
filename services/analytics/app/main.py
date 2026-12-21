"""EnterpriseX finance processing service. Stateless: it owns no records, only calculations and checks.

Money is integer paise. Tax uses Decimal with ROUND_HALF_UP per line; the Node API has an identical integer rule and
docs/tax_vectors.json is checked by both, so the two cannot silently drift apart.
"""
import hmac
import os
from collections import defaultdict
from datetime import date
from decimal import Decimal, ROUND_HALF_UP

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field, model_validator

Paise = int


def tax_of(amount: Paise, bps: int) -> Paise:
    return int((Decimal(amount) * bps / Decimal(10000)).quantize(Decimal(1), rounding=ROUND_HALF_UP))


class TaxLine(BaseModel):
    qty: int = Field(ge=1, le=1_000_000)
    unit: int = Field(ge=0, le=10_000_000_00)
    bps: int = Field(ge=0, le=5000)


class TaxRequest(BaseModel):
    lines: list[TaxLine] = Field(min_length=1, max_length=500)


def calc_tax(lines: list[TaxLine]) -> dict:
    out = []
    for ln in lines:
        amount = ln.qty * ln.unit
        out.append({"amount": amount, "tax": tax_of(amount, ln.bps)})
    sub = sum(x["amount"] for x in out)
    tax = sum(x["tax"] for x in out)
    return {"lines": out, "subtotal": sub, "tax": tax, "total": sub + tax}


class JLine(BaseModel):
    account: str = Field(min_length=1, max_length=10)
    debit: int = Field(ge=0, default=0)
    credit: int = Field(ge=0, default=0)

    @model_validator(mode="after")
    def one_side(self):
        if (self.debit == 0) == (self.credit == 0):
            raise ValueError("a line must have exactly one of debit or credit")
        return self


class JEntry(BaseModel):
    ref: str = Field(min_length=1, max_length=40)
    lines: list[JLine] = Field(min_length=1, max_length=100)


class ValidateRequest(BaseModel):
    known_accounts: list[str] = Field(default_factory=list, max_length=2000)
    entries: list[JEntry] = Field(min_length=1, max_length=1000)


def validate_entries(req: ValidateRequest) -> dict:
    known = set(req.known_accounts)
    results = []
    for e in req.entries:
        errors = []
        d = sum(x.debit for x in e.lines)
        c = sum(x.credit for x in e.lines)
        if len(e.lines) < 2:
            errors.append("needs at least two lines")
        if d != c:
            errors.append(f"unbalanced: debit {d} credit {c}")
        if known:
            errors += [f"unknown account {x.account}" for x in e.lines if x.account not in known]
        results.append({"ref": e.ref, "valid": not errors, "errors": errors})
    return {"valid": all(r["valid"] for r in results), "results": results}


class LedgerLine(BaseModel):
    entry_no: str
    code: str
    debit: int = Field(ge=0)
    credit: int = Field(ge=0)


class LedgerRequest(BaseModel):
    lines: list[LedgerLine] = Field(max_length=200_000)


def verify_ledger(lines: list[LedgerLine]) -> dict:
    per_entry: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    per_acct: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    for ln in lines:
        per_entry[ln.entry_no][0] += ln.debit
        per_entry[ln.entry_no][1] += ln.credit
        per_acct[ln.code][0] += ln.debit
        per_acct[ln.code][1] += ln.credit
    bad = sorted(k for k, (d, c) in per_entry.items() if d != c)
    td = sum(v[0] for v in per_acct.values())
    tc = sum(v[1] for v in per_acct.values())
    return {"entries": len(per_entry), "unbalanced_entries": bad, "trial_balance": {k: {"debit": v[0], "credit": v[1]} for k, v in sorted(per_acct.items())},
            "total_debit": td, "total_credit": tc, "balanced": not bad and td == tc}


class StmtLine(BaseModel):
    date: date
    amount: int  # positive = money in, negative = money out
    reference: str = Field(default="", max_length=60)


class LedgerPay(BaseModel):
    id: str
    amount: int
    date: date
    reference: str = ""


class ReconRequest(BaseModel):
    statement: list[StmtLine] = Field(min_length=1, max_length=5000)
    ledger: list[LedgerPay] = Field(max_length=5000)
    window_days: int = Field(default=3, ge=0, le=30)


def reconcile(req: ReconRequest) -> dict:
    """Greedy, deterministic: same amount, date within the window; a matching reference wins, then the closest date, then ledger order."""
    used: set[str] = set()
    matched, unmatched_stmt = [], []
    for s in req.statement:
        best = None
        for p in req.ledger:
            if p.id in used or p.amount != s.amount:
                continue
            gap = abs((p.date - s.date).days)
            if gap > req.window_days:
                continue
            rank = (0 if s.reference and s.reference == p.reference else 1, gap)
            if best is None or rank < best[0]:
                best = (rank, p)
        if best:
            used.add(best[1].id)
            matched.append({"reference": s.reference, "amount": s.amount, "ledger_id": best[1].id, "by_reference": best[0][0] == 0})
        else:
            unmatched_stmt.append(s.model_dump(mode="json"))
    return {"matched": matched, "unmatched_statement": unmatched_stmt, "unmatched_ledger": [p.id for p in req.ledger if p.id not in used]}


def require_key(x_service_key: str = Header(default="")) -> None:
    expected = os.getenv("PY_SERVICE_KEY", "")
    if not expected:
        raise HTTPException(503, "Service key is not configured")
    if not hmac.compare_digest(x_service_key.encode(), expected.encode()):
        raise HTTPException(401, "Invalid service key")


app = FastAPI(title="EnterpriseX finance processing", version="1.0.0")


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/tax/calc", dependencies=[Depends(require_key)])
def tax_calc(body: TaxRequest):
    return calc_tax(body.lines)


@app.post("/journal/validate", dependencies=[Depends(require_key)])
def journal_validate(body: ValidateRequest):
    return validate_entries(body)


@app.post("/ledger/verify", dependencies=[Depends(require_key)])
def ledger_verify(body: LedgerRequest):
    return verify_ledger(body.lines)


@app.post("/reconcile", dependencies=[Depends(require_key)])
def reconcile_route(body: ReconRequest):
    return reconcile(body)
