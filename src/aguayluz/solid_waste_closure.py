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
* The 14 agreement documents were read by a person for their cessation and closure clauses. That
  reading is a curated input (``data/solid_waste_closure_agreement_readings.json``) that this module
  validates and cites; it adds ``date_basis`` and ``scope`` per row and never changes a category.
"""
from __future__ import annotations

import calendar
import hashlib
import re
from datetime import date as _date
from html.parser import HTMLParser
from typing import Any, cast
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

READINGS_SCHEMA_VERSION = "aguayluz_solid_waste_closure_readings_v1"
DATE_BASES = (
    "ORDER_FIXED_CESSATION",
    "ORDER_CLOSURE_COMPLETION",
    "CAPACITY_ESTIMATE_NO_FIXED_DATE",
    "REPORTED_COMPLETION",
)
# Only these bases compare like with like: the fact-sheet date and an order date name the same kind of event.
_COMPARABLE_BASES = ("ORDER_FIXED_CESSATION", "ORDER_CLOSURE_COMPLETION")
# What a fact-sheet status can be read as. Every wording but a bare month and year says what its date is;
# a bare date names no event, so it may be either order date.
_BASES_FOR_STATUS = {
    "CESSATION_REQUIRED_OVERDUE": ("ORDER_FIXED_CESSATION",),
    "CESSATION_REQUIRED_EXTENDED": ("ORDER_FIXED_CESSATION",),
    "CESSATION_REQUIRED": ("ORDER_FIXED_CESSATION",),
    "CESSATION_ACHIEVED": ("ORDER_FIXED_CESSATION",),
    "CLOSED": ("REPORTED_COMPLETION",),
    "INTERIM_CLOSURE_COMPLETED": ("REPORTED_COMPLETION",),
    "AT_CAPACITY_CIRCA": ("CAPACITY_ESTIMATE_NO_FIXED_DATE",),
    "DATE_EXPECTED": ("ORDER_FIXED_CESSATION", "ORDER_CLOSURE_COMPLETION"),
}
# The role of the cited clause's date for each comparable basis.
_ROLE_FOR_BASIS = {
    "ORDER_FIXED_CESSATION": "CESSATION_DEADLINE",
    "ORDER_CLOSURE_COMPLETION": "CLOSURE_COMPLETION_DEADLINE",
}
SCOPES = ("WHOLE_FACILITY", "PART")
VERIFICATIONS = ("IMAGE", "TEXT_LAYER_TWO_HITS", "TEXT_LAYER", "OCR")
INSTRUMENTS = (
    "ADMINISTRATIVE_ORDER",
    "ADMINISTRATIVE_ORDER_ON_CONSENT",
    "AMENDMENT",
    "MODIFICATION",
    "CONSENT_DECREE",
)
DATE_ROLES = ("CESSATION_DEADLINE", "CLOSURE_COMPLETION_DEADLINE", "SIGNATURE_DATE")
TIERS = ("T1", "T2", "T3", "T4")

# The limits of a document that carries the readings. The sentence the readings falsified ("not read
# one by one") is replaced; nothing else in the first six is reworded.
LIMITS_WITH_READINGS = (
    LIMITS[0],
    "Each row is compared with the municipality's LMOP record by name equality only, which is a "
    "candidate and never an identity.",
    *LIMITS[2:],
    "The 14 agreement documents were read for their cessation and closure clauses (agreement_readings). "
    "Each clause carries how it was verified: IMAGE (read from the rendered page), TEXT_LAYER_TWO_HITS "
    "(text layer only, found twice and agreeing), TEXT_LAYER (one text-layer hit) or OCR (scanned pages). "
    "A date that rests on the text layer or OCR was not checked against the page image.",
    "Unit of observation: a registry entity is a facility, while several agreements set the cessation date "
    "for a named part of it (Juncos existing cell, Lajas Cells 1A and 1B, Toa Baja Areas A to C, Vega Baja "
    "Parts A to C). A facility-level status and a part-level date do not measure the same thing.",
    "The fact sheet's closure-status column mixes kinds of date: an order-fixed cessation date, a "
    "closure-completion date (Isabela, Lajas), a capacity estimate with no fixed date in the order (Arecibo, Moca) "
    "and a reported completion (Aguadilla, Santa Isabel). See row_readings.date_basis.",
    "Amendments, extensions or EPA letters issued after the 14 documents are not among them. A later status "
    "or date stated only in the fact sheet (Juncos 'Extended'; the 'achieved' dates of Toa Baja and Vega Baja) "
    "rests on the fact sheet alone.",
    "The SHA-256 of the EPA index page HTML is not stable across fetches: a second fetch of the same length "
    "and the same anchors differed in the order of <head> meta and link markup. A change check should "
    "compare the parsed 'Last updated' date and the ordered list of the 14 href and title pairs, not the "
    "page hash.",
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


_SHA256 = re.compile(r"[0-9a-f]{64}")
_ISO_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")


def _require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def _text(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _iso(value: Any, label: str) -> _date:
    _require(isinstance(value, str) and bool(_ISO_DATE.fullmatch(value)), f"{label}: {value!r} is not an ISO date YYYY-MM-DD")
    try:
        return _date.fromisoformat(value)
    except ValueError as exc:
        raise ValueError(f"{label}: {value!r} is not a calendar date") from exc


def _add_months(day: _date, months: int) -> _date:
    """``day`` plus whole calendar months; the day of month is clamped to the month's length."""
    year, month0 = divmod(day.year * 12 + day.month - 1 + months, 12)
    return _date(year, month0 + 1, min(day.day, calendar.monthrange(year, month0 + 1)[1]))


def validate_agreement_readings(
    readings: dict[str, Any], documents: list[dict[str, str]], comparison: list[dict[str, Any]]
) -> None:
    """Fail closed unless the curated readings are complete, cited and consistent with the index and the rows.

    Every index document has exactly one reading, in index order, with its title and url, and its
    municipality is named in that title; every clause names its paragraph and how it was verified and
    carries a page, a date and a date role (each may be null); every municipality in the comparison has
    one row reading whose citations resolve to clauses of that municipality's own documents.

    A row reading must also agree with itself: its date_basis fits the wording of the fact-sheet cell,
    the cited clause's date has the role that date_basis compares, a derived date is recomputed from its
    stated start and months, and a category caveat appears only on a part-scoped row.

    Anything else raises ValueError, including a value of the wrong shape (a string where an object
    belongs): the ingest script exits 2 on ValueError and would otherwise crash on the other types.
    """
    try:
        _check_agreement_readings(readings, documents, comparison)
    except (AttributeError, KeyError, TypeError) as exc:
        raise ValueError(f"agreement readings are malformed ({type(exc).__name__}: {exc})") from exc


def _check_agreement_readings(
    readings: dict[str, Any], documents: list[dict[str, str]], comparison: list[dict[str, Any]]
) -> None:
    _require(isinstance(readings, dict), "agreement readings are not an object")
    _require(
        readings.get("readings_schema_version") == READINGS_SCHEMA_VERSION,
        f"agreement readings schema is not {READINGS_SCHEMA_VERSION!r}",
    )
    _iso(readings.get("read_on"), "read_on")
    _require(_text(readings.get("method")), "agreement readings have no method")
    raw_docs, raw_munis = readings.get("documents"), readings.get("municipalities")
    _require(isinstance(raw_docs, list) and len(raw_docs) == len(documents), f"expected {len(documents)} document readings")
    _require(isinstance(raw_munis, list), "agreement readings have no municipality readings")
    docs, munis = cast(list[Any], raw_docs), cast(list[Any], raw_munis)
    municipalities = {row["municipality"] for row in comparison}
    status_kind = {row["municipality"]: row["epa"]["kind"] for row in comparison}

    clause_index: dict[tuple[int, str], dict[str, Any]] = {}
    document_municipality: dict[int, str] = {}
    for position, (doc, indexed) in enumerate(zip(docs, documents, strict=True), start=1):
        label = f"document reading {position}"
        _require(isinstance(doc, dict), f"{label} is not an object")
        _require(_is_int(doc.get("document_number")) and doc["document_number"] == position, f"{label} is out of index order")
        _require(
            doc.get("title") == indexed["title"] and doc.get("url") == indexed["url"],
            f"{label} does not match the index page's title and url",
        )
        _require(
            isinstance(doc.get("pdf_sha256"), str) and bool(_SHA256.fullmatch(doc["pdf_sha256"])),
            f"{label}: pdf_sha256 is not 64 lowercase hex characters",
        )
        _require(_is_int(doc.get("pdf_bytes")) and doc["pdf_bytes"] > 0, f"{label}: pdf_bytes is not a positive integer")
        _require(_is_int(doc.get("pdf_pages")) and doc["pdf_pages"] > 0, f"{label}: pdf_pages is not a positive integer")
        _require(doc.get("municipality") in municipalities, f"{label}: municipality {doc.get('municipality')!r} is not in the comparison")
        _require(
            doc["municipality"].lower() in indexed["title"].lower(),
            f"{label}: the index title does not name {doc['municipality']!r}",
        )
        _require(doc.get("instrument") in INSTRUMENTS, f"{label}: instrument {doc.get('instrument')!r} is not recognised")
        document_municipality[position] = doc["municipality"]
        clauses = doc.get("clauses")
        _require(isinstance(clauses, list) and bool(clauses), f"{label} has no clauses")
        for clause in clauses:
            _require(isinstance(clause, dict) and _text(clause.get("paragraph")), f"{label}: a clause has no paragraph")
            key = (position, clause["paragraph"])
            _require(key not in clause_index, f"{label}: paragraph {clause['paragraph']!r} is listed twice")
            _require(
                {"page", "date", "date_role"} <= set(clause),
                f"{label} paragraph {clause['paragraph']!r}: page, date and date_role must be present (null when none)",
            )
            _require(
                clause.get("instrument") is None or clause["instrument"] in INSTRUMENTS,
                f"{label} paragraph {clause['paragraph']!r}: instrument {clause.get('instrument')!r} is not recognised",
            )
            page = clause.get("page")
            _require(
                page is None or (_is_int(page) and 1 <= page <= doc["pdf_pages"]),
                f"{label} paragraph {clause['paragraph']!r}: page {page!r} is outside the document",
            )
            _require(_text(clause.get("summary")), f"{label} paragraph {clause['paragraph']!r} has no summary")
            _require(
                clause.get("verification") in VERIFICATIONS,
                f"{label} paragraph {clause['paragraph']!r}: verification {clause.get('verification')!r} is not recognised",
            )
            _require(
                (clause.get("date") is None) == (clause.get("date_role") is None),
                f"{label} paragraph {clause['paragraph']!r}: a date and its role go together",
            )
            if clause.get("date") is not None:
                _iso(clause["date"], f"{label} paragraph {clause['paragraph']!r}")
                _require(clause["date_role"] in DATE_ROLES, f"{label} paragraph {clause['paragraph']!r}: date_role is not recognised")
            for optional in ("relative_term", "note"):
                _require(clause.get(optional) is None or _text(clause[optional]), f"{label} paragraph {clause['paragraph']!r}: {optional} is empty")
            clause_index[key] = clause
        for party in doc.get("named_parties", []):
            _require(_text(party.get("name")) and _text(party.get("role_as_stated")), f"{label}: a named party lacks a name or role")
    _require({d["municipality"] for d in docs} == municipalities, "a municipality in the comparison has no document reading")

    names = [m.get("municipality") for m in munis]
    _require(len(set(names)) == len(names) and set(names) == municipalities, "row readings must cover each municipality exactly once")

    def ref_key(ref: Any, label: str) -> tuple[int, str]:
        _require(isinstance(ref, dict), f"{label}: a citation is not an object")
        number, paragraph = ref.get("document_number"), ref.get("paragraph")
        _require(_is_int(number) and _text(paragraph), f"{label}: a citation needs an integer document_number and a paragraph")
        return cast(int, number), cast(str, paragraph)

    def resolve(ref: Any, municipality: str, label: str) -> dict[str, Any]:
        key = ref_key(ref, label)
        _require(key in clause_index, f"{label}: no clause {key!r}")
        _require(document_municipality[key[0]] == municipality, f"{label}: clause {key!r} belongs to another municipality")
        return clause_index[key]

    for m in munis:
        label = f"row reading {m.get('municipality')!r}"
        _require(m.get("date_basis") in DATE_BASES, f"{label}: date_basis is not recognised")
        _require(
            m["date_basis"] in _BASES_FOR_STATUS[status_kind[m["municipality"]]],
            f"{label}: date_basis {m['date_basis']} does not fit the fact sheet's {status_kind[m['municipality']]} wording",
        )
        _require(m.get("scope") in SCOPES, f"{label}: scope is not recognised")
        subs = m.get("sub_units")
        _require(isinstance(subs, list) and all(_text(s) for s in subs), f"{label}: sub_units is not a list of names")
        _require((m["scope"] == "PART") == bool(subs), f"{label}: a PART scope names its parts and a WHOLE_FACILITY scope names none")
        _require(isinstance(m.get("later_status_only_in_fact_sheet"), bool), f"{label}: later_status_only_in_fact_sheet is not a boolean")
        _require(_text(m.get("note")), f"{label} has no note")
        _require({"basis", "also"} <= set(m), f"{label}: basis and also must be present (basis may be null)")
        basis = m["basis"]
        _require(basis is not None or m["date_basis"] not in _COMPARABLE_BASES, f"{label}: an order-dated basis needs its citation")
        _require(basis is None or m["date_basis"] in _COMPARABLE_BASES, f"{label}: only an order-dated basis cites a clause to compare")
        if basis is not None:
            clause = resolve(basis, m["municipality"], label)
            if basis.get("derived_date") is not None:
                derived = _iso(basis["derived_date"], label)
                _require(_text(basis.get("derivation")), f"{label}: a derived date states how it was derived")
                start = _iso(basis.get("derived_from"), f"{label} derived_from")
                _require(_is_int(basis.get("plus_months")) and basis["plus_months"] > 0, f"{label}: plus_months is not a positive integer")
                _require(
                    derived == _add_months(start, basis["plus_months"]),
                    f"{label}: derived_date is not derived_from plus plus_months",
                )
                _require(basis["derived_from"] in basis["derivation"], f"{label}: the derivation text does not state derived_from")
                _require(_text(clause.get("relative_term")), f"{label}: a derived date rests on a clause with a relative term")
            else:
                _require(clause.get("date") is not None, f"{label}: the cited clause carries no date")
                _require(
                    clause["date_role"] == _ROLE_FOR_BASIS[m["date_basis"]],
                    f"{label}: the cited clause dates a {clause['date_role']}, which {m['date_basis']} does not compare",
                )
        _require(isinstance(m.get("also"), list), f"{label}: also is not a list")
        for ref in m["also"]:
            resolve(ref, m["municipality"], label)
        caveat, pct = m.get("category_caveat"), m.get("category_caveat_confidence_pct")
        _require((caveat is None) == (pct is None), f"{label}: a caveat and its confidence go together")
        _require(caveat is None or m["scope"] == "PART", f"{label}: a category caveat is about a part against the facility, so it needs a PART scope")
        if caveat is not None:
            _require(_text(caveat), f"{label}: the caveat is empty")
            _require(
                isinstance(pct, list) and len(pct) == 2 and all(_is_int(v) and 0 <= v <= 100 for v in pct) and pct[0] <= pct[1],
                f"{label}: the confidence is not a [low, high] percentage pair",
            )

    seen_ids: set[str] = set()
    for kind in ("hypotheses", "links"):
        _require(isinstance(readings.get(kind), list), f"agreement readings have no {kind}")
        for item in readings[kind]:
            _require(_text(item.get("id")) and item["id"] not in seen_ids, f"a {kind} entry has no unique id")
            seen_ids.add(item["id"])
            _require(item.get("tier") in TIERS and _text(item.get("statement")), f"{kind} entry {item['id']!r} lacks a tier or statement")
    for h in readings["hypotheses"]:
        _require(isinstance(h.get("tested"), bool), f"hypothesis {h['id']!r}: tested is not a boolean")
        _require(_is_int(h.get("confidence_pct")) and 0 <= h["confidence_pct"] <= 100, f"hypothesis {h['id']!r}: confidence is not a percentage")
    for link in readings["links"]:
        _require(isinstance(link.get("execution_established"), bool), f"link {link['id']!r}: execution_established is not a boolean")
        _require(isinstance(link.get("documents"), list) and bool(link["documents"]), f"link {link['id']!r} cites no clause")
        for ref in link["documents"]:
            key = ref_key(ref, f"link {link['id']!r}")
            _require(key in clause_index, f"link {link['id']!r}: no clause {key!r}")


def _fact_sheet_month(epa: dict[str, Any]) -> tuple[int, int | None]:
    """The (year, month) that the row's EPA date is compared on: the required date when one is achieved."""
    if epa.get("required_year") is not None:
        return epa["required_year"], epa["required_month"]
    return epa["year"], epa["month"]


def build_readings_block(
    readings: dict[str, Any], documents: list[dict[str, str]], comparison: list[dict[str, Any]]
) -> dict[str, Any]:
    """The new top-level keys of the closure document. Validates first; changes no existing key."""
    validate_agreement_readings(readings, documents, comparison)
    epa_by_municipality = {row["municipality"]: row["epa"] for row in comparison}
    clause_of = {(d["document_number"], c["paragraph"]): (d, c) for d in readings["documents"] for c in d["clauses"]}

    def cite(ref: dict[str, Any]) -> dict[str, Any]:
        doc, clause = clause_of[(ref["document_number"], ref["paragraph"])]
        return {
            "document_number": doc["document_number"],
            "paragraph": clause["paragraph"],
            "page": clause["page"],
            "date": clause["date"],
            "date_role": clause["date_role"],
            "verification": clause["verification"],
        }

    row_readings: dict[str, Any] = {}
    for m in sorted(readings["municipalities"], key=lambda r: r["municipality"]):
        year, month = _fact_sheet_month(epa_by_municipality[m["municipality"]])
        basis = m["basis"]
        order_date = None
        if basis is not None:
            order_date = basis.get("derived_date") or clause_of[(basis["document_number"], basis["paragraph"])][1]["date"]
        months_apart = None
        if m["date_basis"] in _COMPARABLE_BASES and order_date is not None and month is not None:
            ordered = _date.fromisoformat(order_date)
            months_apart = (year * 12 + month) - (ordered.year * 12 + ordered.month)
        entry: dict[str, Any] = {
            "date_basis": m["date_basis"],
            "scope": m["scope"],
            "sub_units": list(m["sub_units"]),
            "later_status_only_in_fact_sheet": m["later_status_only_in_fact_sheet"],
            "fact_sheet_date": f"{year:04d}-{month:02d}" if month else f"{year:04d}",
            "order_date": order_date,
            "order_date_is_derived": bool(basis and basis.get("derived_date")),
            "order_derivation": basis.get("derivation") if basis else None,
            "months_fact_sheet_after_order_date": months_apart,
            "citations": ([cite(basis)] if basis else []) + [cite(ref) for ref in m["also"]],
            "note": m["note"],
        }
        if m.get("category_caveat") is not None:
            entry["category_caveat"] = m["category_caveat"]
            entry["category_caveat_confidence_pct"] = list(m["category_caveat_confidence_pct"])
            entry["category_caveat_tier"] = "T4"
        row_readings[m["municipality"]] = entry

    def counts(values: list[str]) -> dict[str, int]:
        return {k: values.count(k) for k in sorted(set(values))}

    by_basis = counts([r["date_basis"] for r in row_readings.values()])
    by_scope = counts([r["scope"] for r in row_readings.values()])
    ledger = {
        "documents_read": len(readings["documents"]),
        "clauses": sum(len(d["clauses"]) for d in readings["documents"]),
        "clauses_by_verification": counts([c["verification"] for d in readings["documents"] for c in d["clauses"]]),
        "municipalities": len(row_readings),
        "by_date_basis": by_basis,
        "by_scope": by_scope,
        "municipalities_by_date_basis": {
            b: sorted(k for k, r in row_readings.items() if r["date_basis"] == b) for b in by_basis
        },
        "closes": (
            sum(by_basis.values()) == sum(by_scope.values()) == len(comparison)
            and len(readings["documents"]) == len(documents)
        ),
    }
    return {
        "readings_schema_version": READINGS_SCHEMA_VERSION,
        "readings_read_on": readings["read_on"],
        "readings_method": readings["method"],
        "agreement_readings": readings["documents"],
        "row_readings": row_readings,
        "reading_hypotheses": readings["hypotheses"],
        "reading_links": readings["links"],
        "readings_ledger": ledger,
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
    agreement_readings: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """The whole output document. ``fact_sheet`` and ``index_page`` carry url, sha256 and byte_length.

    ``agreement_readings`` is the curated reading of the 14 agreements. When given it is validated and
    added under new keys (``agreement_readings``, ``row_readings``, ``readings_ledger`` and others); no
    other key changes except ``limits``, whose now-false sentence is replaced. Without it the document
    is what the first release produced.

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
    document: dict[str, Any] = {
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
    if agreement_readings is not None:
        document.update(build_readings_block(agreement_readings, documents, comparison))
        document["limits"] = list(LIMITS_WITH_READINGS)
    return document
