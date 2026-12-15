"""Read-only API for the PR-IOM infrastructure obsolescence ledger (PR-IOM-001).

Serves the committed research package ``research/pr_iom_v0_1/`` so the ledger can be
inspected in the app: the component registry (operator statements transcribed from
regulatory filings), replacement and funding status, the FEMA PW 10710 component list,
unit-level manufacturer candidates, the Spiderweb binding request and the source receipts.

The package's rules are enforced here as well as in ``tests/test_pr_iom.py``:

* no record is reported past ``O0_UNVERIFIED``;
* a manufacturer candidate is never a record's manufacturer;
* nothing carries coordinates (location keys are stripped before a response leaves);
* raw documents are not served, only their SHA-256 receipts.

A server without the package says so (503 ``PACKAGE_ABSENT_ON_SERVER``) instead of
reporting an empty ledger. Stdlib + FastAPI only (the GUI-parity CI job boots this backend
without the geospatial stack). No write path: the package is edited by a maintainer.
"""
from __future__ import annotations

import json
import logging
import sys
from collections import Counter
from pathlib import Path
from typing import Any

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from aguayluz import REPO_ROOT

router = APIRouter(tags=["pr-iom"])
logger = logging.getLogger(__name__)

#: Resolved per request so tests can redirect it.
def _bundle_root() -> Path:
    """The frozen desktop bundle's data root (sys._MEIPASS), else the repository root.

    desktop/pyinstaller.spec places the package at <_MEIPASS>/research/pr_iom_v0_1, while
    REPO_ROOT, computed from aguayluz/__init__.py, lands one level above that in a bundle.
    Same resolution as src/aguayluz/ionosphere_transport.py.
    """
    return Path(getattr(sys, "_MEIPASS", REPO_ROOT))


PACKAGE_DIR: Path = _bundle_root() / "research" / "pr_iom_v0_1"

ALLOWED_OBSOLESCENCE = {"O0_UNVERIFIED"}
ALLOWED_RECORD_IDENTITY = {"UNVERIFIED", "CANDIDATE"}
LOCATION_KEYS = {"lat", "lon", "lng", "latitude", "longitude", "coordinates", "geometry"}


class PackageAbsent(Exception):
    pass


class InvariantBroken(Exception):
    pass


def _scrub(value: Any) -> Any:
    """Drop any location-shaped key, at any depth."""
    if isinstance(value, dict):
        return {k: _scrub(v) for k, v in value.items() if k.lower() not in LOCATION_KEYS}
    if isinstance(value, list):
        return [_scrub(v) for v in value]
    return value


def _load(name: str) -> dict[str, Any]:
    path = PACKAGE_DIR / f"{name}.json"
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise PackageAbsent(f"{name}.json") from exc


def _check_registry(registry: dict[str, Any]) -> None:
    for record in registry.get("records", []):
        if record.get("obsolescence_status") not in ALLOWED_OBSOLESCENCE:
            raise InvariantBroken(f"{record.get('component_id')}: obsolescence_status {record.get('obsolescence_status')}")
        if record.get("identity_verification_status") not in ALLOWED_RECORD_IDENTITY:
            raise InvariantBroken(f"{record.get('component_id')}: identity {record.get('identity_verification_status')}")


def _check_candidates(candidates: dict[str, Any]) -> None:
    for c in candidates.get("candidates", []):
        if c.get("identity_verification_status") != "CANDIDATE" or c.get("fills_record_manufacturer") is not False:
            raise InvariantBroken(f"{c.get('component_id')}: manufacturer candidate presented as verified")


def _respond(build) -> JSONResponse:
    try:
        return JSONResponse(_scrub(build()))
    # Exception text stays in the server log; responses carry fixed wording only.
    except PackageAbsent as exc:
        logger.warning("PR-IOM package absent: %s", exc)
        return JSONResponse(
            {"state": "PACKAGE_ABSENT_ON_SERVER",
             "detail": "This server does not hold research/pr_iom_v0_1. Nothing is shown in its place."},
            status_code=503,
        )
    except InvariantBroken as exc:
        logger.warning("PR-IOM invariant broken: %s", exc)
        return JSONResponse(
            {"state": "INVARIANT_BROKEN",
             "detail": "A record in research/pr_iom_v0_1 breaks the ledger's rules (see server log). "
                       "Nothing is shown in its place."},
            status_code=500,
        )


def _header(doc: dict[str, Any], *keys: str) -> dict[str, Any]:
    return {k: doc.get(k) for k in ("schema_version", "investigation", "captured_at", "reading_rule", *keys) if k in doc}


@router.get("/pr-iom/summary")
def pr_iom_summary() -> JSONResponse:
    def build() -> dict[str, Any]:
        registry = _load("component_registry")
        _check_registry(registry)
        status = _load("replacement_status")
        receipts = _load("public_source_receipts")
        candidates = _load("manufacturer_candidates")
        _check_candidates(candidates)
        binding = _load("spatial_binding_request")
        pw = _load("pw10710_component_list_2024")
        plan = _load("execution_plan")
        records = registry["records"]
        lines = pw["lines"]
        linked = [ln for ln in lines if ln.get("component_ids")]
        return {
            "investigation": registry.get("investigation"),
            "reading_rule": registry.get("reading_rule"),
            "completeness_claimed": registry.get("completeness_claimed"),
            "records_requests_sent": receipts.get("records_requests_sent"),
            "captured_at": {
                "component_registry": registry.get("captured_at"),
                "replacement_status": status.get("captured_at"),
                "public_source_receipts": receipts.get("captured_at"),
                "manufacturer_candidates": candidates.get("captured_at"),
                "spatial_binding_request": binding.get("captured_at"),
                "pw10710_component_list_2024": pw.get("captured_at"),
                "execution_plan": plan.get("captured_at"),
            },
            "records": {
                "total": len(records),
                "by_class": dict(Counter(r["infrastructure_class"] for r in records)),
                "by_obsolescence_status": dict(Counter(r["obsolescence_status"] for r in records)),
                "by_identity": dict(Counter(r["identity_verification_status"] for r in records)),
                "with_manufacturer": sum(1 for r in records if r.get("manufacturer")),
            },
            "replacement_status": dict(Counter(e["state"] for e in status["entries"])),
            "sources": {
                "total": len(receipts["sources"]),
                "by_tier": dict(Counter(s.get("evidence_tier") for s in receipts["sources"])),
                "by_terminal_state": dict(Counter(s.get("terminal_state") for s in receipts["sources"])),
            },
            "manufacturer_candidates": {"total": len(candidates["candidates"]), "coverage": candidates.get("coverage")},
            "binding_request": {"state": binding.get("state"), "facilities": len(binding["requests"])},
            "pw10710": {
                "stated_total": pw.get("stated_total"),
                "line_sum": sum(ln["total"] for ln in lines),
                "lines": len(lines),
                "linked_lines": len(linked),
                "linked_value": sum(ln["total"] for ln in linked),
                "currency": pw.get("currency"),
            },
            "plan": dict(Counter(s["state"] for s in plan["steps"])),
        }

    return _respond(build)


@router.get("/pr-iom/components")
def pr_iom_components() -> JSONResponse:
    def build() -> dict[str, Any]:
        registry = _load("component_registry")
        _check_registry(registry)
        return {**_header(registry, "completeness_claimed", "asset_binding_rule"), "records": registry["records"]}

    return _respond(build)


@router.get("/pr-iom/replacement-status")
def pr_iom_replacement_status() -> JSONResponse:
    def build() -> dict[str, Any]:
        doc = _load("replacement_status")
        return {**_header(doc, "states", "state_meaning"), "entries": doc["entries"]}

    return _respond(build)


@router.get("/pr-iom/sources")
def pr_iom_sources() -> JSONResponse:
    def build() -> dict[str, Any]:
        doc = _load("public_source_receipts")
        return {**_header(doc, "scope", "records_requests_sent", "completeness_claimed", "raw_documents_committed",
                          "terminal_states", "terminal_state_meaning"),
                "sources": doc["sources"]}

    return _respond(build)


@router.get("/pr-iom/pw10710")
def pr_iom_pw10710() -> JSONResponse:
    def build() -> dict[str, Any]:
        doc = _load("pw10710_component_list_2024")
        return {**_header(doc, "programme", "source_id", "source_receipt_sha256", "version_note", "stated_total",
                          "currency", "match_bases"),
                "line_sum": sum(ln["total"] for ln in doc["lines"]),
                "lines": doc["lines"]}

    return _respond(build)


@router.get("/pr-iom/manufacturer-candidates")
def pr_iom_manufacturer_candidates() -> JSONResponse:
    def build() -> dict[str, Any]:
        doc = _load("manufacturer_candidates")
        _check_candidates(doc)
        return {**_header(doc, "phase", "coverage"), "candidates": doc["candidates"]}

    return _respond(build)


@router.get("/pr-iom/binding-request")
def pr_iom_binding_request() -> JSONResponse:
    def build() -> dict[str, Any]:
        doc = _load("spatial_binding_request")
        return {**_header(doc, "requested_of", "state", "types_needed"), "requests": doc["requests"]}

    return _respond(build)
