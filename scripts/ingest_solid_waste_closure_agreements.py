#!/usr/bin/env python3
"""Compare EPA's Puerto Rico landfill closure agreements with the registry's LMOP records.

Reads EPA's September 2016 fact sheet table (12 landfills EPA has legal agreements with) and the
EPA index page that links the 14 agreement documents, compares each fact-sheet row with the LMOP
record of the same municipality that the registry already holds, and writes the result to ONE new
file, ``data/solid_waste_closure_comparison.json``. Disagreements are retained as contradictions.
No entity, geometry, event, receipt or source row is read for writing or changed: this script
cannot touch them.

Inputs are offline and explicit. The fact sheet is a PDF, so its text is extracted first:

    curl -o fact_sheet.pdf <fact-sheet url>
    pdftotext -layout fact_sheet.pdf fact_sheet.layout.txt
    curl -o index.html <index url>
    python scripts/ingest_solid_waste_closure_agreements.py \\
        --fact-sheet-pdf fact_sheet.pdf --fact-sheet-text fact_sheet.layout.txt \\
        --index-html index.html --retrieved-at 2026-12-07T13:51:28Z \\
        --pdftotext-version "pdftotext version 24.02.0"

The 14 agreement documents were read by a person for their cessation and closure clauses. That reading is a
curated input, ``data/solid_waste_closure_agreement_readings.json`` (override with ``--agreement-readings``).
It is validated against the index page and the rows and merged into the output as ``agreement_readings`` and
``row_readings``; it never changes a category or a comparison row.

The PDF and the page are frozen by SHA-256 and byte length in the output and are not committed.
A verbatim copy of the extracted text is the test fixture
``tests/fixtures/epa_pr_landfills_fact_sheet_2016-09.layout.txt``; its hash is in the output.
``--fact-sheet-pdf-sha256``/``--fact-sheet-pdf-bytes`` and ``--index-sha256``/``--index-bytes``
stand in for the files when they are not at hand (used by the tests).

Fails closed (exit 2, nothing written) when the table does not parse to exactly 12 rows, a status
is not recognised, a municipality matches more than one LMOP record, an LMOP record has no
registry entity, a municipality has no agreement document, or the curated readings are missing, are
not valid JSON or do not match the index page and the rows.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from datetime import datetime
from pathlib import Path
from typing import Any

REPO = Path(__file__).resolve().parent.parent
if str(REPO / "src") not in sys.path:
    sys.path.insert(0, str(REPO / "src"))

from aguayluz import DATA_DIR  # noqa: E402
from aguayluz import solid_waste as sw  # noqa: E402
from aguayluz import solid_waste_closure as sc  # noqa: E402

FACT_SHEET_URL = "https://www.epa.gov/sites/default/files/2016-09/documents/puerto_rico_landfills_fact_sheet_final_0.pdf"
INDEX_URL = "https://www.epa.gov/pr/puerto-rico-landfill-consent-orders-and-consent-decrees"
OUTPUT_NAME = "solid_waste_closure_comparison.json"
READINGS_NAME = "solid_waste_closure_agreement_readings.json"


def _utc_stamp(value: str) -> str:
    try:
        datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ")
    except ValueError as exc:
        raise ValueError(f"--retrieved-at {value!r} is not a UTC time like 2026-12-07T13:51:28Z") from exc
    return value


def _frozen(path: str | None, sha: str | None, size: int | None, label: str) -> dict[str, Any]:
    if path:
        data = Path(path).read_bytes()
        frozen = {"sha256": hashlib.sha256(data).hexdigest(), "byte_length": len(data)}
        if (sha and sha != frozen["sha256"]) or (size is not None and size != frozen["byte_length"]):
            raise ValueError(f"{label}: the hash or size given does not match the file")
        return frozen
    if sha and size is not None:
        if len(sha) != 64 or any(c not in "0123456789abcdef" for c in sha):
            raise ValueError(f"{label} sha256 is not 64 lowercase hex characters")
        return {"sha256": sha, "byte_length": size}
    raise ValueError(f"{label}: give the file, or both its sha256 and its byte length")


def _registry(data_dir: Path) -> tuple[list[dict[str, str]], str, dict[str, str]]:
    """LMOP raw rows, the LMOP release, and LMOP landfill id to registry entity id."""
    rows = [
        json.loads(line)
        for line in (data_dir / "solid_waste_source_rows.jsonl").read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    lmop_rows = [r["raw"] for r in rows if r["source"] == sw.LMOP_AUTHORITY]
    receipts = json.loads((data_dir / "solid_waste_receipts.json").read_text(encoding="utf-8"))
    releases = {m["release"] for m in receipts["manifestations"] if m.get("source_id") == sw.LMOP_AUTHORITY}
    if len(releases) != 1:
        raise ValueError(f"expected exactly one LMOP release in the receipts, found {sorted(releases)}")
    entities = [
        json.loads(line)
        for line in (data_dir / "environmental_entities.jsonl").read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    entity_ids = {e["authority_id"]: e["entity_id"] for e in entities if e["authority"] == sw.LMOP_AUTHORITY}
    if not lmop_rows:
        raise ValueError("the data directory holds no LMOP rows")
    return lmop_rows, releases.pop(), entity_ids


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--fact-sheet-text", required=True, help="pdftotext -layout output of the fact sheet")
    ap.add_argument("--fact-sheet-pdf", help="the fact sheet PDF (hashed here)")
    ap.add_argument("--fact-sheet-pdf-sha256")
    ap.add_argument("--fact-sheet-pdf-bytes", type=int)
    ap.add_argument("--fact-sheet-url", default=FACT_SHEET_URL)
    ap.add_argument("--index-html", required=True, help="the EPA index page (or a verbatim trim of its anchors)")
    ap.add_argument("--index-sha256")
    ap.add_argument("--index-bytes", type=int)
    ap.add_argument("--index-url", default=INDEX_URL)
    ap.add_argument(
        "--agreement-readings",
        help=f"curated reading of the 14 agreements (default: <data-dir>/{READINGS_NAME})",
    )
    ap.add_argument("--pdftotext-version", default="unknown", help="output of `pdftotext -v`")
    ap.add_argument("--retrieved-at", help="UTC time both files were retrieved (required unless --dry-run)")
    ap.add_argument("--data-dir", default=str(DATA_DIR))
    ap.add_argument("--dry-run", action="store_true", help="build and print the ledger; write nothing")
    args = ap.parse_args(argv)

    if not args.retrieved_at and not args.dry_run:
        print("FAIL-CLOSED: --retrieved-at is required to write (it is part of the frozen record)", file=sys.stderr)
        return 2
    data_dir = Path(args.data_dir)
    try:
        text_bytes = Path(args.fact_sheet_text).read_bytes()
        text = text_bytes.decode("utf-8")
        index_html = Path(args.index_html).read_text(encoding="utf-8")
        fact_sheet = {
            "url": args.fact_sheet_url,
            **_frozen(args.fact_sheet_pdf, args.fact_sheet_pdf_sha256, args.fact_sheet_pdf_bytes, "fact sheet PDF"),
        }
        index_page = {
            "url": args.index_url,
            **_frozen(
                args.index_html if not args.index_sha256 or args.index_bytes is None else None,
                args.index_sha256,
                args.index_bytes,
                "index page",
            ),
        }
        lmop_rows, release, entity_ids = _registry(data_dir)
        readings_path = Path(args.agreement_readings) if args.agreement_readings else data_dir / READINGS_NAME
        readings = json.loads(readings_path.read_text(encoding="utf-8"))
        if not isinstance(readings, dict):  # JSON null would otherwise read as "no readings given"
            raise ValueError(f"{readings_path} is not a JSON object")
        doc = sc.build_closure_document(
            fact_sheet_text=text,
            index_html=index_html,
            lmop_rows=lmop_rows,
            lmop_release=release,
            entity_ids=entity_ids,
            fact_sheet=fact_sheet,
            index_page=index_page,
            extraction={"tool": "pdftotext -layout", "tool_version": args.pdftotext_version},
            retrieved_at=_utc_stamp(args.retrieved_at) if args.retrieved_at else "dry-run",
            agreement_readings=readings,
        )
    # OSError covers a missing or unreadable file; ValueError every parse and matching failure.
    except (ValueError, KeyError, OSError) as exc:
        print(f"FAIL-CLOSED: {exc}", file=sys.stderr)
        return 2

    print(
        json.dumps(
            {"result": doc["result"], "ledger": doc["ledger"], "readings_ledger": doc["readings_ledger"]},
            indent=2,
            sort_keys=True,
        )
    )
    if args.dry_run:
        print("dry-run: nothing written")
        return 0
    target = data_dir / OUTPUT_NAME
    try:
        target.write_text(json.dumps(doc, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    except OSError as exc:
        print(f"FAIL-CLOSED: could not write {target}: {exc}", file=sys.stderr)
        return 2
    print(f"wrote {target}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
