"""Read-only view of the committed EPA closure comparison, for the dashboard.

Pure functions only: no network access, no filesystem access and no writes. The API layer
(``server/backend/environmental_exposure_api.py``) reads ``data/solid_waste_closure_comparison.json`` and
hands the parsed document to :func:`build_closure_view`.

The view adds nothing to what the document says and removes nothing from it. It re-verifies the
document before anything is shown, and it fails closed: any inconsistency raises
:class:`ClosureViewError`, and the caller must then show an error, never a partial table.

Rules carried over from ``solid_waste_closure`` and ADR-0004:

* A disagreement between the LMOP record and EPA's table is a retained contradiction. Categories keep
  their committed ids, no row is dropped, reordered by judgement or reworded.
* The result is always OPEN. The view states what 14 documents and one 2016 table say, not what a
  landfill is doing today.
* An untested reading (``reading_hypotheses``) is passed on with its tier and ``tested: false``.
"""
from __future__ import annotations

import copy
import re
from typing import Any

from .solid_waste_closure import (
    AGREEMENTS_SOURCE,
    CLOSURE_SOURCE,
    DATE_BASES,
    DATE_ROLES,
    EXPECTED_DOCUMENTS,
    EXPECTED_ROWS,
    READINGS_SCHEMA_VERSION,
    SCHEMA_VERSION,
    SCOPES,
    TIERS,
    VERIFICATIONS,
    closure_ledger,
)

VIEW_SCHEMA_VERSION = "aguayluz_solid_waste_closure_view_v1"
_SHA256 = re.compile(r"[0-9a-f]{64}")
_SOURCES = (CLOSURE_SOURCE, AGREEMENTS_SOURCE)
_LEDGER_KEYS = {
    "documents_read",
    "clauses",
    "clauses_by_verification",
    "municipalities",
    "by_date_basis",
    "by_scope",
    "municipalities_by_date_basis",
    "closes",
}


class ClosureViewError(ValueError):
    """The closure document is not internally consistent. ``code`` is a short, stable reason."""

    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code = code


def _require(condition: bool, code: str, detail: str = "") -> None:
    if not condition:
        raise ClosureViewError(code, detail)


def _counts(values: list[str]) -> dict[str, int]:
    return {key: values.count(key) for key in sorted(set(values))}


def _check_readings_ledger(document: dict[str, Any]) -> int:
    """Recompute the readings ledger from the readings themselves. Returns the clause count."""
    documents = document["agreement_readings"]
    row_readings = document["row_readings"]
    clauses = [clause for doc in documents for clause in doc["clauses"]]
    by_basis = _counts([row["date_basis"] for row in row_readings.values()])
    by_scope = _counts([row["scope"] for row in row_readings.values()])
    expected = {
        "documents_read": len(documents),
        "clauses": len(clauses),
        "clauses_by_verification": _counts([clause["verification"] for clause in clauses]),
        "municipalities": len(row_readings),
        "by_date_basis": by_basis,
        "by_scope": by_scope,
        "municipalities_by_date_basis": {
            basis: sorted(name for name, row in row_readings.items() if row["date_basis"] == basis)
            for basis in by_basis
        },
        "closes": (
            sum(by_basis.values()) == sum(by_scope.values()) == len(document["comparison"])
            and len(documents) == len(document["agreement_documents"])
        ),
    }
    stored = document["readings_ledger"]
    _require(set(stored) == _LEDGER_KEYS, "readings_ledger_shape")
    _require(stored == expected, "readings_ledger_mismatch")
    _require(stored["closes"] is True, "readings_ledger_open")
    return len(clauses)


def _check_documents(document: dict[str, Any]) -> None:
    index = document["agreement_documents"]
    readings = document["agreement_readings"]
    _require(len(index) == EXPECTED_DOCUMENTS, "document_count", f"{len(index)} index documents")
    _require(len(readings) == len(index), "reading_count", f"{len(readings)} readings")
    for position, (listed, read) in enumerate(zip(index, readings, strict=True), start=1):
        _require(read["document_number"] == position, "document_order", f"document {position}")
        _require(read["title"] == listed["title"] and read["url"] == listed["url"], "document_identity", f"document {position}")
        _require(_SHA256.fullmatch(str(read["pdf_sha256"])) is not None, "document_hash", f"document {position}")
        _require(isinstance(read["clauses"], list) and bool(read["clauses"]), "document_clauses", f"document {position}")
        for clause in read["clauses"]:
            _require(clause["verification"] in VERIFICATIONS, "clause_verification", f"document {position}")
            _require(clause["date_role"] is None or clause["date_role"] in DATE_ROLES, "clause_date_role", f"document {position}")


def _evidence(document: dict[str, Any], municipality: str, row_reading: dict[str, Any]) -> list[dict[str, Any]]:
    """Resolve each citation of a row to the clause and document it names."""
    clause_of = {
        (doc["document_number"], clause["paragraph"]): (doc, clause)
        for doc in document["agreement_readings"]
        for clause in doc["clauses"]
    }
    resolved: list[dict[str, Any]] = []
    for ref in row_reading["citations"]:
        found = clause_of.get((ref["document_number"], ref["paragraph"]))
        _require(found is not None, "citation_unresolved", f"{municipality} cites {ref['document_number']} {ref['paragraph']}")
        assert found is not None  # narrowed by _require; kept for the type checker
        doc, clause = found
        _require(doc["municipality"] == municipality, "citation_other_municipality", municipality)
        for key in ("page", "date", "date_role", "verification"):
            _require(ref[key] == clause[key], "citation_disagrees", f"{municipality} {ref['document_number']} {ref['paragraph']} {key}")
        resolved.append(
            {
                "document_number": doc["document_number"],
                "document_title": doc["title"],
                "document_url": doc["url"],
                "instrument": doc["instrument"],
                "paragraph": clause["paragraph"],
                "page": clause["page"],
                "verification": clause["verification"],
                "date": clause["date"],
                "date_role": clause["date_role"],
                "relative_term": clause.get("relative_term"),
                "summary": clause["summary"],
                "note": clause.get("note"),
            }
        )
    return resolved


def _check_row_reading(municipality: str, row_reading: dict[str, Any]) -> None:
    _require(row_reading["date_basis"] in DATE_BASES, "date_basis_vocabulary", municipality)
    _require(row_reading["scope"] in SCOPES, "scope_vocabulary", municipality)
    parts = row_reading["sub_units"]
    _require(isinstance(parts, list), "sub_units_shape", municipality)
    _require(bool(parts) == (row_reading["scope"] == "PART"), "scope_sub_units", municipality)
    caveat_keys = {"category_caveat", "category_caveat_confidence_pct", "category_caveat_tier"}
    present = caveat_keys & set(row_reading)
    _require(not present or present == caveat_keys, "caveat_incomplete", municipality)
    if present:
        _require(row_reading["scope"] == "PART", "caveat_on_whole_facility", municipality)
        _require(bool(str(row_reading["category_caveat"]).strip()), "caveat_empty", municipality)
        _require(row_reading["category_caveat_tier"] in TIERS, "caveat_tier", municipality)
        band = row_reading["category_caveat_confidence_pct"]
        _require(isinstance(band, list) and len(band) == 2, "caveat_confidence", municipality)
        _require(0 <= band[0] <= band[1] <= 100, "caveat_confidence", municipality)


def _check_sources(document: dict[str, Any]) -> None:
    sources = document["manifestations"]
    _require([source["source_id"] for source in sources] == list(_SOURCES), "source_ids")
    for source in sources:
        _require(str(source["url"]).startswith("https://"), "source_url", source["source_id"])
        _require(_SHA256.fullmatch(str(source["sha256"])) is not None, "source_hash", source["source_id"])


def _check_notes(document: dict[str, Any]) -> None:
    for hypothesis in document["reading_hypotheses"]:
        _require(hypothesis["tested"] is False or hypothesis["tested"] is True, "hypothesis_tested")
        _require(hypothesis["tier"] in TIERS, "hypothesis_tier")
        _require(0 <= hypothesis["confidence_pct"] <= 100, "hypothesis_confidence")
        _require(bool(str(hypothesis["statement"]).strip()), "hypothesis_statement")
    for link in document["reading_links"]:
        _require(link["tier"] in TIERS, "link_tier")
        _require(link["execution_established"] is False or link["execution_established"] is True, "link_execution")
        _require(bool(str(link["statement"]).strip()), "link_statement")
    limits = document["limits"]
    _require(isinstance(limits, list) and bool(limits), "limits_missing")
    _require(all(isinstance(item, str) and item.strip() for item in limits), "limits_shape")


def _build(document: dict[str, Any]) -> dict[str, Any]:
    _require(document["schema_version"] == SCHEMA_VERSION, "schema_version")
    _require(document["readings_schema_version"] == READINGS_SCHEMA_VERSION, "readings_schema_version")
    # The comparison is never a verdict on a landfill: anything but OPEN is not this document.
    _require(document["result"] == "OPEN", "result_not_open")

    comparison = document["comparison"]
    _require(len(comparison) == EXPECTED_ROWS, "row_count", f"{len(comparison)} rows")
    municipalities = [row["municipality"] for row in comparison]
    _require(len(set(municipalities)) == len(municipalities), "duplicate_municipality")
    row_readings = document["row_readings"]
    _require(set(row_readings) == set(municipalities), "row_readings_keys")
    for municipality in municipalities:
        _check_row_reading(municipality, row_readings[municipality])

    _check_documents(document)
    _check_sources(document)
    _check_notes(document)

    ledger = closure_ledger(comparison, document["agreement_documents"])
    _require(document["ledger"] == ledger, "ledger_mismatch")
    _require(ledger["closes"] is True, "ledger_open")
    clause_total = _check_readings_ledger(document)

    rows: list[dict[str, Any]] = []
    citation_total = 0
    for row in comparison:
        municipality = row["municipality"]
        row_reading = row_readings[municipality]
        evidence = _evidence(document, municipality, row_reading)
        citation_total += len(evidence)
        rows.append({**copy.deepcopy(row), "row_reading": copy.deepcopy(row_reading), "evidence": evidence})

    return {
        "schema_version": VIEW_SCHEMA_VERSION,
        "result": document["result"],
        "provenance": {
            "lmop_release": document["lmop_release"],
            "generated_at": document["generated_at"],
            "readings_read_on": document["readings_read_on"],
            "readings_method": document["readings_method"],
            "comparison_schema_version": document["schema_version"],
            "readings_schema_version": document["readings_schema_version"],
            "sources": copy.deepcopy(document["manifestations"]),
        },
        "integrity": {
            "rows": len(rows),
            "documents": len(document["agreement_readings"]),
            "clauses": clause_total,
            "citations": citation_total,
            "ledger_closes": ledger["closes"],
            "readings_ledger_closes": document["readings_ledger"]["closes"],
        },
        "ledger": copy.deepcopy(document["ledger"]),
        "readings_ledger": copy.deepcopy(document["readings_ledger"]),
        "rows": rows,
        "documents": copy.deepcopy(document["agreement_readings"]),
        "hypotheses": copy.deepcopy(document["reading_hypotheses"]),
        "links": copy.deepcopy(document["reading_links"]),
        "limits": list(document["limits"]),
    }


def build_closure_view(document: Any) -> dict[str, Any]:
    """The dashboard view of the closure document. Raises :class:`ClosureViewError` on any inconsistency.

    The input is not modified and the result shares no mutable state with it.
    """
    _require(isinstance(document, dict), "not_an_object")
    try:
        return _build(document)
    except ClosureViewError:
        raise
    except ValueError as exc:  # closure_ledger names a municipality no document covers
        raise ClosureViewError("ledger_unbuildable", str(exc)) from exc
    except (AttributeError, KeyError, TypeError, IndexError) as exc:
        raise ClosureViewError("malformed", f"{type(exc).__name__}: {exc}") from exc
