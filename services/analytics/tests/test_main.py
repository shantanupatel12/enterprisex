import json
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app, calc_tax, TaxLine, verify_ledger, LedgerLine, reconcile, ReconRequest

VECTORS = json.loads((Path(__file__).parents[3] / "docs" / "tax_vectors.json").read_text())
H = {"x-service-key": "test-key"}


@pytest.fixture(autouse=True)
def key(monkeypatch):
    monkeypatch.setenv("PY_SERVICE_KEY", "test-key")


c = TestClient(app)


@pytest.mark.parametrize("v", VECTORS)
def test_tax_vectors_match_reference(v):
    r = calc_tax([TaxLine(**x) for x in v["input"]["lines"]])
    assert {k: r[k] for k in ("subtotal", "tax", "total")} == v["expected"]


def test_half_up_rounding():
    assert calc_tax([TaxLine(qty=1, unit=5, bps=5000)])["tax"] == 3  # 2.5 -> 3
    assert calc_tax([TaxLine(qty=1, unit=1, bps=1800)])["tax"] == 0  # 0.18 -> 0


def test_auth_required():
    assert c.post("/tax/calc", json={"lines": []}).status_code == 401
    assert c.post("/tax/calc", headers={"x-service-key": "bad"}, json={"lines": [{"qty": 1, "unit": 1, "bps": 1}]}).status_code == 401


def test_invalid_input_rejected():
    assert c.post("/tax/calc", headers=H, json={"lines": [{"qty": 0, "unit": 1, "bps": 1}]}).status_code == 422
    assert c.post("/tax/calc", headers=H, json={"lines": []}).status_code == 422


def test_journal_validation():
    body = {"known_accounts": ["1000", "4000"], "entries": [
        {"ref": "ok", "lines": [{"account": "1000", "debit": 100}, {"account": "4000", "credit": 100}]},
        {"ref": "bad", "lines": [{"account": "1000", "debit": 100}, {"account": "9999", "credit": 90}]}]}
    r = c.post("/journal/validate", headers=H, json=body).json()
    assert r["valid"] is False and r["results"][0]["valid"] and "unbalanced" in r["results"][1]["errors"][0]
    assert any("unknown account" in e for e in r["results"][1]["errors"])
    # a line with both sides is rejected by the contract
    assert c.post("/journal/validate", headers=H, json={"entries": [{"ref": "x", "lines": [{"account": "1", "debit": 1, "credit": 1}]}]}).status_code == 422


def test_ledger_verify_finds_unbalanced_entry():
    lines = [LedgerLine(entry_no="JE-1", code="1000", debit=100, credit=0), LedgerLine(entry_no="JE-1", code="4000", debit=0, credit=100),
             LedgerLine(entry_no="JE-2", code="1000", debit=50, credit=0), LedgerLine(entry_no="JE-2", code="4000", debit=0, credit=40)]
    r = verify_ledger(lines)
    assert r["unbalanced_entries"] == ["JE-2"] and r["balanced"] is False and r["total_debit"] == 150


def test_reconcile_matches_by_reference_then_date():
    req = ReconRequest.model_validate({"statement": [
        {"date": "2026-12-01", "amount": 100000, "reference": "R2"}, {"date": "2026-12-01", "amount": 100000, "reference": "R1"}, {"date": "2026-12-20", "amount": 5, "reference": "?"}],
        "ledger": [{"id": "a", "amount": 100000, "date": "2026-12-01", "reference": "R1"}, {"id": "b", "amount": 100000, "date": "2026-12-02", "reference": "R2"}, {"id": "z", "amount": 77, "date": "2026-12-01"}]})
    r = reconcile(req)
    assert {m["reference"]: m["ledger_id"] for m in r["matched"]} == {"R2": "b", "R1": "a"}
    assert len(r["unmatched_statement"]) == 1 and r["unmatched_ledger"] == ["z"]


def test_reconcile_endpoint_and_window():
    body = {"statement": [{"date": "2026-12-01", "amount": 10}], "ledger": [{"id": "x", "amount": 10, "date": "2026-12-20"}], "window_days": 3}
    r = c.post("/reconcile", headers=H, json=body).json()
    assert r["matched"] == [] and r["unmatched_ledger"] == ["x"]


def test_benchmark_verify_100k_lines_is_fast():
    lines = []
    for i in range(50_000):
        lines += [LedgerLine(entry_no=f"JE-{i}", code="1000", debit=i + 1, credit=0), LedgerLine(entry_no=f"JE-{i}", code="4000", debit=0, credit=i + 1)]
    t = time.perf_counter()
    r = verify_ledger(lines)
    assert r["balanced"] and time.perf_counter() - t < 2.0
