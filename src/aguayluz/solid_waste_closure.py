"""EPA closure-agreement comparison for the Puerto Rico landfill registry.

Pure functions only: no network access and no filesystem writes. The ingest script
(``scripts/ingest_solid_waste_closure_agreements.py``) does the I/O.

EPA's September 2016 fact sheet "EPA's Work to Address Puerto Rico Landfills" holds a table of the
landfills EPA has legal agreements with and their closure status. Each row is compared with the
EPA LMOP record of the same municipality that the registry already holds.

Rules (ADR-0004 and the ``environmental-contaminant-certification`` skill):

* A disagreement between two records is RETAINED as a contradiction. Neither side is corrected:
  no entity, geometry or event is created or changed, and the registry keeps the LMOP status as
  published.
* The fact sheet states EPA's position in September 2016. A date that has since passed is an open
  question, not evidence about the landfill today.
* A row is matched to an LMOP site by municipality-name equality only. That is a candidate, never
  an identity, and an ambiguous municipality fails closed.
* The table must parse to exactly the expected rows and every status must be recognised;
  anything else fails closed. Nothing is guessed.
"""
from __future__ import annotations

import hashlib
import re
from html.parser import HTMLParser
from typing import Any
from urllib.parse import urljoin

from .solid_waste import LMOP_AUTHORITY, canonical_sha256, normalize_name

CLOSURE_SOURCE = "EPA_PR_LANDFILL_CLOSURE_FACT_SHEET"
AGREEMENTS_SOURCE = "EPA_PR_LANDFILL_AGREEMENTS_INDEX"
SCHEMA_VERSION = "aguayluz_solid_waste_closure_comparison_v1"
EXPECTED_ROWS = 12
EXPECTED_DOCUMENTS = 14
# A stated heuristic, not a calibrated one: an LMOP closure year and EPA's date within this many
# years of each other are read as the same event.
CONSISTENT_WITHIN_YEARS = 1
MATCH_BASIS = "MUNICIPALITY_NAME_EQUALITY"

CONSISTENT = "CONSISTENT_WITHIN_1Y"
CLOSURE_YEAR_CONFLICT = "CLOSURE_YEAR_CONFLICT"
OPEN_BUT_CESSATION_ACHIEVED = "LMOP_OPEN_EPA_CESSATION_ACHIEVED"
OPEN_BUT_CLOSED = "LMOP_OPEN_EPA_CLOSED"
DATE_PASSED = "LMOP_OPEN_EPA_DATE_PASSED"
DATE_AFTER_RELEASE = "LMOP_OPEN_EPA_DATE_AFTER_RELEASE"
NO_LMOP_RECORD = "NO_LMOP_RECORD"
NOT_COMPARABLE = "NOT_COMPARABLE"

GROUPS = {
    CONSISTENT: "consistent",
    DATE_AFTER_RELEASE: "consistent",
    CLOSURE_YEAR_CONFLICT: "conflict",
    OPEN_BUT_CESSATION_ACHIEVED: "conflict",
    OPEN_BUT_CLOSED: "conflict",
    DATE_PASSED: "unresolved",
    NO_LMOP_RECORD: "gap",
    NOT_COMPARABLE: "not_comparable",
}

LIMITS = (
    "The fact sheet states EPA's position in September 2016. A deadline that has since passed is an "
    "open question, not evidence about the landfill today; EPA's current status was not read.",
    "Each row is compared with the municipality's LMOP record by name equality only, which is a "
    "candidate and never an identity. The dates in the 14 agreement documents were not read one by one.",
    "LMOP is the 2024-09 release. For an Open site its closure year is a projection and is not used "
    "as a closure date.",
    "'Within 1 year' is a stated heuristic for reading two dates as the same event.",
    "Toa Alta is not in the fact sheet. EPA's Toa Alta page is a separate source and is not part of "
    "this comparison.",
    "A conflict is not a finding that either source is wrong: the two may measure different events "
    "(waste-receipt cessation against final closure, permit status against practice).",
)

_MONTHS = (
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
)
_MONTH = "(?:" + "|".join(_MONTHS) + ")"
_MY = rf"(?P<month>{_MONTH}) (?P<year>\d{{4}})"
_STATUS_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("CESSATION_REQUIRED_OVERDUE", re.compile(rf"Overdue - permanent waste receipt cessation required {_MY}", re.I)),
    ("CESSATION_REQUIRED_EXTENDED", re.compile(rf"Permanent waste receipt cessation required {_MY} [–-] Extended", re.I)),
    ("CESSATION_REQUIRED", re.compile(rf"Permanent waste receipt cessation required {_MY}", re.I)),
    (
        "CESSATION_ACHIEVED",
        re.compile(
            rf"Permanent waste receipt cessation (?P<req_month>{_MONTH}) (?P<req_year>\d{{4}}) "
            rf"\(achieved {_MY}\) and closure thereafter per closure plan schedule \(pending\)",
            re.I,
        ),
    ),
    ("CLOSED", re.compile(rf"Closed {_MY}", re.I)),
    ("AT_CAPACITY_CIRCA", re.compile(r"After reaching final capacity \(circa (?P<year>\d{4})\)", re.I)),
    ("INTERIM_CLOSURE_COMPLETED", re.compile(rf"Interim closure completed {_MY}", re.I)),
    ("DATE_EXPECTED", re.compile(rf"{_MY}(?P<note> \(only limited waste now being received\))?", re.I)),
)
_COLUMNS = ("landfill", "closure_status", "recycling_composting_program_required", "new_cell_construction")
# The table header, not the page title that also ends in "Closure Status".
_HEADER = re.compile(r"\s*Landfill\s{2,}Closure Status\s{2,}Recycling.*\sNew Cell")


def _compact(text: str) -> str:
    return " ".join(str(text).split())


def parse_fact_sheet_table(text: str, *, expected_rows: int | None = EXPECTED_ROWS) -> list[dict[str, str]]:
    """Rows of the closure-status table in ``pdftotext -layout`` output. Fails closed on any doubt.

    The header line fixes the column starts. A row starts on the line whose third column reads
    Yes or No; later lines until the next row are continuations of the wrapped cells.
    """
    lines = text.splitlines()
    header = next((i for i, ln in enumerate(lines) if _HEADER.match(ln)), None)
    if header is None:
        raise ValueError("closure table header not found")
    head = lines[header]
    c2, c3, c4 = head.index("Closure Status"), head.index("Recycling"), head.index("New Cell")
    if not 0 < c2 < c3 < c4:
        raise ValueError("closure table header columns are out of order")
    rows: list[dict[str, list[str]]] = []
    for line in lines[header + 1 :]:
        if not line.strip():
            if rows:
                break
            continue
        cells = (line[:c2].strip(), line[c2:c3].strip(), line[c3:c4].strip(), line[c4:].strip())
        if cells[2] in ("Yes", "No"):
            rows.append({k: [v] if v else [] for k, v in zip(_COLUMNS, cells, strict=True)})
        elif rows:
            for key, cell in zip(_COLUMNS, cells, strict=True):
                if cell:
                    rows[-1][key].append(cell)
        # a line before the first row is a wrapped header cell
    parsed = [{k: _compact(" ".join(v)) for k, v in row.items()} for row in rows]
    if expected_rows is not None and len(parsed) != expected_rows:
        raise ValueError(f"expected {expected_rows} closure rows, found {len(parsed)}")
    for row in parsed:
        for key in ("landfill", "closure_status", "recycling_composting_program_required"):
            if not row[key]:
                raise ValueError(f"closure row {row!r} has no {key}")
    return parsed


def parse_epa_status(text: str) -> dict[str, Any]:
    """Structured reading of a closure-status cell. An unrecognised cell is an error, not a guess."""
    compact = _compact(text)
    for kind, pattern in _STATUS_PATTERNS:
        match = pattern.fullmatch(compact)
        if not match:
            continue
        groups = match.groupdict()
        out: dict[str, Any] = {
            "kind": kind,
            "year": int(groups["year"]),
            "month": _MONTHS.index(groups["month"].capitalize()) + 1 if groups.get("month") else None,
            "required_year": int(groups["req_year"]) if groups.get("req_year") else None,
            "required_month": _MONTHS.index(groups["req_month"].capitalize()) + 1 if groups.get("req_month") else None,
            "flags": [],
        }
        if groups.get("note"):
            out["flags"].append("LIMITED_WASTE_STILL_RECEIVED")
        if kind == "CESSATION_REQUIRED_OVERDUE":
            out["flags"].append("EPA_SAYS_OVERDUE")
        if kind == "CESSATION_REQUIRED_EXTENDED":
            out["flags"].append("EPA_SAYS_EXTENDED")
        return out
    raise ValueError(f"unrecognised closure status: {compact!r}")


class _Anchors(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self._href: str | None = None
        self._text: list[str] = []
        self.anchors: list[tuple[str, str]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "a":
            self._href = dict(attrs).get("href") or ""
            self._text = []

    def handle_data(self, data: str) -> None:
        if self._href is not None:
            self._text.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self._href is not None:
            self.anchors.append((_compact("".join(self._text)), self._href))
            self._href = None


_DOC_TITLE = re.compile(r"Administrative Order|Consent Decree|Consent Order", re.I)


def parse_agreement_documents(
    html: str, base_url: str, *, expected: int | None = EXPECTED_DOCUMENTS
) -> list[dict[str, str]]:
    """The legal agreements the EPA index page links to (PDF links whose title names an order or decree)."""
    parser = _Anchors()
    parser.feed(html)
    docs = sorted(
        (
            {"title": title, "href": href, "url": urljoin(base_url, href)}
            for title, href in parser.anchors
            if href.lower().endswith(".pdf") and _DOC_TITLE.search(title)
        ),
        key=lambda d: (d["title"], d["href"]),
    )
    if expected is not None and len(docs) != expected:
        raise ValueError(f"expected {expected} agreement documents, found {len(docs)}")
    return docs


def agreements_last_updated(html: str) -> str | None:
    """ISO date from the page's 'Last updated on <Month D, YYYY>' line, if present."""
    match = re.search(rf"Last updated on ({_MONTH}) (\d{{1,2}}), (\d{{4}})", html)
    if not match:
        return None
    return f"{int(match.group(3)):04d}-{_MONTHS.index(match.group(1)) + 1:02d}-{int(match.group(2)):02d}"


def stated_date(text: str) -> str | None:
    """The 'Month YYYY' line near the top of the fact sheet, as printed."""
    for line in text.splitlines()[:12]:
        if re.fullmatch(rf"\s*{_MONTH} \d{{4}}\s*", line):
            return _compact(line)
    return None


def municipality_of(landfill: str) -> str:
    """The municipality in a table's landfill cell: 'Arecibo (Consent Decree)' is Arecibo."""
    return _compact(re.sub(r"\([^)]*\)", " ", landfill))


def _int(value: Any) -> int | None:
    match = re.fullmatch(r"\s*(\d{4})(?:\.0+)?\s*", str(value or ""))
    return int(match.group(1)) if match else None


_PHRASE = {
    "CLOSED": "closed",
    "CESSATION_REQUIRED": "waste-receipt cessation required",
    "CESSATION_REQUIRED_OVERDUE": "waste-receipt cessation required (EPA: overdue)",
    "CESSATION_REQUIRED_EXTENDED": "waste-receipt cessation required (EPA: extended)",
    "CESSATION_ACHIEVED": "waste-receipt cessation achieved",
    "AT_CAPACITY_CIRCA": "expected at final capacity, circa",
    "INTERIM_CLOSURE_COMPLETED": "interim closure completed",
    "DATE_EXPECTED": "date given",
}


def _epa_label(epa: dict[str, Any]) -> str:
    month = f"{_MONTHS[epa['month'] - 1]} " if epa["month"] else ""
    return f"{_PHRASE[epa['kind']]} {month}{epa['year']}"


def classify_closure(epa: dict[str, Any], lmop: dict[str, str] | None, release_year: int) -> tuple[str, str]:
    """Category and a plain reading for one row. Deterministic; raises on a status it does not know."""
    if lmop is None:
        return NO_LMOP_RECORD, "EPA lists a landfill agreement here and the registry holds no LMOP record for the municipality."
    status = lmop["Current Landfill Status"]
    closure = _int(lmop["Landfill Closure Year"])
    label = _epa_label(epa)
    if status == "Closed":
        if closure is None:
            return NOT_COMPARABLE, "LMOP marks the site Closed without a closure year."
        gap = abs(closure - epa["year"])
        if gap <= CONSISTENT_WITHIN_YEARS:
            return CONSISTENT, f"LMOP closed {closure}; EPA: {label}; {gap} year(s) apart."
        return CLOSURE_YEAR_CONFLICT, f"LMOP closed {closure}; EPA: {label}; {gap} years apart."
    if status == "Open":
        projected = f" LMOP projects closure in {closure}." if closure is not None else ""
        if epa["kind"] == "CESSATION_ACHIEVED":
            return OPEN_BUT_CESSATION_ACHIEVED, f"LMOP Open; EPA: {label}.{projected} The two may use 'open' differently."
        if epa["kind"] in ("CLOSED", "INTERIM_CLOSURE_COMPLETED"):
            return OPEN_BUT_CLOSED, f"LMOP Open; EPA: {label}.{projected}"
        if epa["year"] <= release_year:
            return DATE_PASSED, f"LMOP Open at the {release_year} release; EPA: {label}, which has passed.{projected}"
        return DATE_AFTER_RELEASE, f"LMOP Open at the {release_year} release; EPA: {label}, which is later.{projected}"
    raise ValueError(f"unexpected LMOP status {status!r} for {lmop.get('Landfill ID')!r}")


def build_comparison(
    epa_rows: list[dict[str, str]],
    lmop_rows: list[dict[str, str]],
    *,
    release_year: int,
    entity_ids: dict[str, str],
) -> list[dict[str, Any]]:
    """One comparison row per EPA row, sorted by landfill. Matching is municipality-name equality."""
    names = [normalize_name(municipality_of(r["landfill"])) for r in epa_rows]
    duplicated = sorted({n for n in names if names.count(n) > 1})
    if duplicated:
        raise ValueError(f"more than one fact-sheet row for municipality: {duplicated}")
    by_city: dict[str, list[dict[str, str]]] = {}
    for row in lmop_rows:
        by_city.setdefault(normalize_name(row["City"]), []).append(row)
    out: list[dict[str, Any]] = []
    for row in epa_rows:
        municipality = municipality_of(row["landfill"])
        matches = by_city.get(normalize_name(municipality), [])
        if len(matches) > 1:
            ids = sorted(m["Landfill ID"] for m in matches)
            raise ValueError(f"municipality {municipality!r} matches more than one LMOP record: {ids}")
        lmop = matches[0] if matches else None
        epa = parse_epa_status(row["closure_status"])
        category, reading = classify_closure(epa, lmop, release_year)
        block: dict[str, Any] | None = None
        if lmop is not None:
            lmop_id = lmop["Landfill ID"]
            if lmop_id not in entity_ids:
                raise ValueError(f"LMOP record {lmop_id!r} has no registry entity")
            closure = _int(lmop["Landfill Closure Year"])
            block = {
                "authority": LMOP_AUTHORITY,
                "landfill_id": lmop_id,
                "entity_id": entity_ids[lmop_id],
                "landfill_name": lmop["Landfill Name"],
                "city": lmop["City"],
                "status": lmop["Current Landfill Status"],
                "closure_year": closure,
                "closure_year_is_projection": lmop["Current Landfill Status"] == "Open" and closure is not None,
            }
        out.append(
            {
                "landfill": row["landfill"],
                "municipality": municipality,
                "epa_row_sha256": canonical_sha256(row),
                "epa": epa,
                "lmop": block,
                "match": {"basis": MATCH_BASIS, "adjudication_state": "CANDIDATE_NOT_IDENTITY"} if lmop else None,
                "category": category,
                "group": GROUPS[category],
                "reading": reading,
            }
        )
    return sorted(out, key=lambda r: r["landfill"])


def closure_ledger(comparison: list[dict[str, Any]], documents: list[dict[str, str]]) -> dict[str, Any]:
    """Counts that must close, and the documents behind each municipality. Fails closed on a gap."""
    counts: dict[str, int] = {}
    groups: dict[str, list[str]] = {}
    for row in comparison:
        counts[row["category"]] = counts.get(row["category"], 0) + 1
        groups.setdefault(row["group"], []).append(row["municipality"])
    docs_per: dict[str, int] = {}
    for row in comparison:
        name = normalize_name(row["municipality"])
        docs_per[row["municipality"]] = sum(
            1 for d in documents if re.search(rf"\b{re.escape(name)}\b", normalize_name(d["title"]))
        )
    missing = sorted(m for m, n in docs_per.items() if n == 0)
    if missing:
        raise ValueError(f"no agreement document names these municipalities: {missing}")
    totals = {g: len(v) for g, v in sorted(groups.items())}
    return {
        "epa_rows": len(comparison),
        "by_category": dict(sorted(counts.items())),
        "by_group": totals,
        "municipalities_by_group": {g: sorted(v) for g, v in sorted(groups.items())},
        "agreement_documents": len(documents),
        "documents_per_municipality": dict(sorted(docs_per.items())),
        "closes": sum(counts.values()) == sum(totals.values()) == len(comparison),
        "result": "OPEN",
    }


def build_closure_document(
    *,
    fact_sheet_text: str,
    index_html: str,
    lmop_rows: list[dict[str, str]],
    lmop_release: str,
    entity_ids: dict[str, str],
    fact_sheet: dict[str, Any],
    index_page: dict[str, Any],
    extraction: dict[str, str],
    retrieved_at: str,
    expected_rows: int | None = EXPECTED_ROWS,
    expected_documents: int | None = EXPECTED_DOCUMENTS,
) -> dict[str, Any]:
    """The whole output document. ``fact_sheet`` and ``index_page`` carry url, sha256 and byte_length.

    ``fact_sheet_text`` must be the extracted file's bytes decoded as they are, with no newline
    translation, so that the text hash recorded here is the hash of the file.
    """
    if not re.fullmatch(r"\d{4}-\d{2}", lmop_release):
        raise ValueError(f"LMOP release {lmop_release!r} is not YYYY-MM")
    rows = parse_fact_sheet_table(fact_sheet_text, expected_rows=expected_rows)
    documents = parse_agreement_documents(index_html, str(index_page["url"]), expected=expected_documents)
    comparison = build_comparison(rows, lmop_rows, release_year=int(lmop_release[:4]), entity_ids=entity_ids)
    ledger = closure_ledger(comparison, documents)
    text_sha = hashlib.sha256(fact_sheet_text.encode("utf-8")).hexdigest()
    last_updated = agreements_last_updated(index_html)
    stated = stated_date(fact_sheet_text)
    if last_updated is None:
        raise ValueError("the index page has no 'Last updated on <date>' line")
    if stated is None:
        raise ValueError("the fact sheet has no 'Month YYYY' line near the top")
    manifestations = [
        {
            "source_id": CLOSURE_SOURCE,
            "title": "EPA's Work to Address Puerto Rico Landfills (fact sheet)",
            "publisher": "US EPA",
            "url": fact_sheet["url"],
            "retrieved_at": retrieved_at,
            "sha256": fact_sheet["sha256"],
            "byte_length": fact_sheet["byte_length"],
            "stated_date": stated,
            "row_count": len(rows),
            "derived_text": {"sha256": text_sha, **extraction},
            "full_response_committed": False,
        },
        {
            "source_id": AGREEMENTS_SOURCE,
            "title": "Puerto Rico Landfill Consent Orders and Consent Decrees",
            "publisher": "US EPA",
            "url": index_page["url"],
            "retrieved_at": retrieved_at,
            "sha256": index_page["sha256"],
            "byte_length": index_page["byte_length"],
            "last_updated": last_updated,
            "row_count": len(documents),
            "full_response_committed": False,
        },
    ]
    return {
        "schema_version": SCHEMA_VERSION,
        "generated_at": retrieved_at,
        "result": "OPEN",
        "lmop_release": lmop_release,
        "manifestations": manifestations,
        "agreement_documents": documents,
        "fact_sheet_rows": [{**r, "row_sha256": canonical_sha256(r)} for r in rows],
        "comparison": comparison,
        "ledger": ledger,
        "limits": list(LIMITS),
    }
