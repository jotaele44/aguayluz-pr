"""EPA closure-agreement comparison: parsing, classification, matching, the ledger and the script.

Fixtures under tests/fixtures/epa_pr_* are real: the EPA fact sheet text is ``pdftotext -layout``
output kept verbatim, and the index page fixture holds that page's anchors and last-updated line
verbatim. The committed-data tests pin what the frozen 2026-12-07 retrieval produced.

Rules under test (ADR-0004): a disagreement between two agencies' records is retained, never
corrected; a municipality-name match is a candidate and never an identity; the table parses to
exactly the expected rows and every status is recognised, or the run fails closed; the script
writes one new file and cannot touch the registry's existing outputs.
"""
from __future__ import annotations

import copy
import hashlib
import json
import sys
from datetime import date as _date
from pathlib import Path

import pytest

from aguayluz import solid_waste as sw
from aguayluz import solid_waste_closure as sc

REPO = Path(__file__).resolve().parents[1]
DATA = REPO / "data"
FIX = REPO / "tests" / "fixtures"
sys.path.insert(0, str(REPO / "scripts"))

import ingest_solid_waste_closure_agreements as script  # noqa: E402

TEXT = (FIX / "epa_pr_landfills_fact_sheet_2016-09.layout.txt").read_text(encoding="utf-8")
HTML = (FIX / "epa_pr_landfill_agreements_index_trimmed.html").read_text(encoding="utf-8")
INDEX_URL = script.INDEX_URL
COMMITTED = json.loads((DATA / "solid_waste_closure_comparison.json").read_text(encoding="utf-8"))
READINGS = json.loads((DATA / script.READINGS_NAME).read_text(encoding="utf-8"))
RAW = [json.loads(line) for line in (DATA / "solid_waste_source_rows.jsonl").read_text(encoding="utf-8").splitlines()]
LMOP_ROWS = [r["raw"] for r in RAW if r["source"] == sw.LMOP_AUTHORITY]
ENTITIES = [
    json.loads(line) for line in (DATA / "environmental_entities.jsonl").read_text(encoding="utf-8").splitlines()
]
ENTITY_IDS = {e["authority_id"]: e["entity_id"] for e in ENTITIES if e["authority"] == sw.LMOP_AUTHORITY}
EXISTING = (
    "environmental_entities.jsonl",
    "environmental_geometries.jsonl",
    "environmental_exposure_events.jsonl",
    "solid_waste_source_rows.jsonl",
    "solid_waste_receipts.json",
)
NAMES = [
    "Aguadilla", "Arecibo (Consent Decree)", "Arroyo", "Cayey", "Florida", "Isabela",
    "Juncos", "Lajas", "Moca", "Santa Isabel", "Toa Baja", "Vega Baja",
]
EXPECTED_CATEGORY = {
    "Aguadilla": sc.CONSISTENT,
    "Arecibo": sc.DATE_PASSED,
    "Arroyo": sc.CONSISTENT,
    "Cayey": sc.CONSISTENT,
    "Florida": sc.CLOSURE_YEAR_CONFLICT,
    "Isabela": sc.DATE_PASSED,
    "Juncos": sc.CLOSURE_YEAR_CONFLICT,
    "Lajas": sc.DATE_PASSED,
    "Moca": sc.DATE_PASSED,
    "Santa Isabel": sc.NO_LMOP_RECORD,
    "Toa Baja": sc.OPEN_BUT_CESSATION_ACHIEVED,
    "Vega Baja": sc.OPEN_BUT_CESSATION_ACHIEVED,
}


def lmop(city: str, status: str, closure: str, lid: str = "9001") -> dict[str, str]:
    return {
        "Landfill ID": lid,
        "Landfill Name": f"{city} Landfill",
        "City": city,
        "Current Landfill Status": status,
        "Landfill Closure Year": closure,
    }


def epa_row(landfill: str, status: str) -> dict[str, str]:
    return {
        "landfill": landfill,
        "closure_status": status,
        "recycling_composting_program_required": "Yes",
        "new_cell_construction": "No",
    }


def compare(epa: list[dict[str, str]], rows: list[dict[str, str]], release: int = 2024) -> list[dict]:
    ids = {r["Landfill ID"]: f"ent_{r['Landfill ID']}" for r in rows}
    return sc.build_comparison(epa, rows, release_year=release, entity_ids=ids)


# ---------------------------------------------------------------- the table


def test_table_parses_to_the_twelve_rows_with_wrapped_cells_joined() -> None:
    rows = sc.parse_fact_sheet_table(TEXT)
    assert [r["landfill"] for r in rows] == NAMES
    by = {r["landfill"]: r for r in rows}
    assert by["Toa Baja"]["closure_status"] == (
        "Permanent waste receipt cessation September 2014 (achieved September 2015) "
        "and closure thereafter per closure plan schedule (pending)"
    )
    assert by["Vega Baja"]["landfill"] == "Vega Baja"
    assert by["Cayey"]["new_cell_construction"] == "Under consideration"
    assert by["Santa Isabel"]["closure_status"] == "Interim closure completed September 2014"
    assert by["Aguadilla"]["recycling_composting_program_required"] == "No"


def test_the_page_title_that_ends_in_closure_status_is_not_taken_for_the_header() -> None:
    assert "Consent Decree - Closure Status" in TEXT
    assert sc.parse_fact_sheet_table(TEXT)[0]["landfill"] == "Aguadilla"


def drop_last_row(text: str) -> str:
    lines = text.splitlines()
    start = next(i for i, ln in enumerate(lines) if ln.startswith(" Vega"))
    return "\n".join(lines[:start] + lines[start + 2 :]) + "\n"


def test_eleven_rows_fail_closed() -> None:
    with pytest.raises(ValueError, match="expected 12 closure rows, found 11"):
        sc.parse_fact_sheet_table(drop_last_row(TEXT))


def test_thirteen_rows_fail_closed() -> None:
    lines = TEXT.splitlines()
    at = next(i for i, ln in enumerate(lines) if ln.startswith(" Vega")) + 2
    extra = " Fajardo     Closed May 2001                               No             No"
    with pytest.raises(ValueError, match="expected 12 closure rows, found 13"):
        sc.parse_fact_sheet_table("\n".join(lines[:at] + [extra] + lines[at:]) + "\n")


def test_the_row_count_check_can_be_lifted_only_by_asking() -> None:
    assert len(sc.parse_fact_sheet_table(drop_last_row(TEXT), expected_rows=None)) == 11


def test_a_page_without_the_table_header_fails_closed() -> None:
    title_only = "Puerto Rico Landfill Consent Orders and Consent Decree - Closure Status\n Aguadilla  Closed April 2010  No  No\n"
    with pytest.raises(ValueError, match="header not found"):
        sc.parse_fact_sheet_table(title_only)


def test_a_row_with_no_closure_status_fails_closed() -> None:
    blank = TEXT.replace(" Lajas       December 2017                                 Yes", " Lajas                                                     Yes")
    assert blank != TEXT
    with pytest.raises(ValueError, match="has no closure_status"):
        sc.parse_fact_sheet_table(blank)


# ---------------------------------------------------------------- the status cell


@pytest.mark.parametrize(
    ("text", "kind", "year", "month"),
    [
        ("Closed April 2010", "CLOSED", 2010, 4),
        ("Permanent waste receipt cessation required June 2019", "CESSATION_REQUIRED", 2019, 6),
        ("Overdue - permanent waste receipt cessation required June 2016", "CESSATION_REQUIRED_OVERDUE", 2016, 6),
        ("Permanent waste receipt cessation required December 2014 – Extended", "CESSATION_REQUIRED_EXTENDED", 2014, 12),
        ("After reaching final capacity (circa 2020)", "AT_CAPACITY_CIRCA", 2020, None),
        ("Interim closure completed September 2014", "INTERIM_CLOSURE_COMPLETED", 2014, 9),
        ("December 2017", "DATE_EXPECTED", 2017, 12),
    ],
)
def test_each_status_kind_is_read_as_what_it_says(text: str, kind: str, year: int, month: int | None) -> None:
    got = sc.parse_epa_status(text)
    assert (got["kind"], got["year"], got["month"]) == (kind, year, month)


def test_overdue_and_extended_are_not_swallowed_by_the_plain_required_pattern() -> None:
    assert sc.parse_epa_status("Overdue - permanent waste receipt cessation required June 2016")["flags"] == ["EPA_SAYS_OVERDUE"]
    assert sc.parse_epa_status("Permanent waste receipt cessation required December 2014 – Extended")["flags"] == ["EPA_SAYS_EXTENDED"]
    assert sc.parse_epa_status("Permanent waste receipt cessation required June 2019")["flags"] == []


def test_achieved_keeps_both_the_required_and_the_achieved_date() -> None:
    got = sc.parse_epa_status(
        "Permanent waste receipt cessation July 2013 (achieved July 2015) and closure thereafter per closure plan schedule (pending)"
    )
    assert (got["kind"], got["year"], got["month"], got["required_year"], got["required_month"]) == (
        "CESSATION_ACHIEVED", 2015, 7, 2013, 7,
    )


def test_a_note_in_the_date_cell_is_kept_as_a_flag() -> None:
    got = sc.parse_epa_status("June 2020 (only limited waste now being received)")
    assert (got["kind"], got["year"], got["flags"]) == ("DATE_EXPECTED", 2020, ["LIMITED_WASTE_STILL_RECEIVED"])


@pytest.mark.parametrize("text", ["", "Closed sometime", "Closed Smarch 2010", "Closing 2010", "circa 2020", "Permanent"])
def test_a_status_it_does_not_recognise_is_an_error_not_a_guess(text: str) -> None:
    with pytest.raises(ValueError, match="unrecognised closure status"):
        sc.parse_epa_status(text)


def test_every_row_of_the_real_table_is_recognised() -> None:
    assert {sc.parse_epa_status(r["closure_status"])["kind"] for r in sc.parse_fact_sheet_table(TEXT)} == {
        "CLOSED", "AT_CAPACITY_CIRCA", "CESSATION_REQUIRED", "CESSATION_REQUIRED_OVERDUE",
        "DATE_EXPECTED", "CESSATION_REQUIRED_EXTENDED", "INTERIM_CLOSURE_COMPLETED", "CESSATION_ACHIEVED",
    }


# ---------------------------------------------------------------- the index page


def test_fourteen_agreement_documents_and_the_navigation_link_is_left_out() -> None:
    docs = sc.parse_agreement_documents(HTML, INDEX_URL)
    assert len(docs) == 14
    assert all(d["href"].endswith(".pdf") and d["url"].startswith("https://www.epa.gov/") for d in docs)
    assert not any("Laws and Executive Orders" in d["title"] for d in docs)
    assert [d["title"] for d in docs] == sorted(d["title"] for d in docs)
    assert sc.agreements_last_updated(HTML) == "2026-03-10"
    assert sc.stated_date(TEXT) == "September 2016"


def test_a_missing_document_fails_closed() -> None:
    fewer = HTML.replace("Vega Baja Municipal Solid Waste Landfill Administrative Order", "Vega Baja note")
    with pytest.raises(ValueError, match="expected 14 agreement documents, found 13"):
        sc.parse_agreement_documents(fewer, INDEX_URL)


def test_a_pdf_that_names_no_order_or_decree_is_not_an_agreement() -> None:
    extra = HTML.replace("</ul>", '<li><a href="/files/fact_sheet.pdf">EPA fact sheet</a></li></ul>')
    assert len(sc.parse_agreement_documents(extra, INDEX_URL)) == 14


def test_an_anchor_that_is_not_a_pdf_is_not_a_document() -> None:
    extra = HTML.replace("</ul>", '<li><a href="/pr/other-order">Another Administrative Order page</a></li></ul>')
    assert len(sc.parse_agreement_documents(extra, INDEX_URL)) == 14


# ---------------------------------------------------------------- matching and classification


def test_the_real_rows_land_in_these_categories() -> None:
    rows = sc.build_comparison(
        sc.parse_fact_sheet_table(TEXT), LMOP_ROWS, release_year=2024, entity_ids=ENTITY_IDS
    )
    assert {r["municipality"]: r["category"] for r in rows} == EXPECTED_CATEGORY


def test_groups_close_to_twelve_as_three_four_four_and_one() -> None:
    doc = sc.build_closure_document(**build_args())
    ledger = doc["ledger"]
    assert ledger["by_group"] == {"conflict": 4, "consistent": 3, "gap": 1, "unresolved": 4}
    assert ledger["closes"] is True and ledger["epa_rows"] == 12 and ledger["agreement_documents"] == 14
    assert ledger["municipalities_by_group"] == {
        "conflict": ["Florida", "Juncos", "Toa Baja", "Vega Baja"],
        "consistent": ["Aguadilla", "Arroyo", "Cayey"],
        "gap": ["Santa Isabel"],
        "unresolved": ["Arecibo", "Isabela", "Lajas", "Moca"],
    }


@pytest.mark.parametrize(
    ("closure", "category"),
    [("2009", sc.CONSISTENT), ("2010", sc.CONSISTENT), ("2011", sc.CONSISTENT), ("2008", sc.CLOSURE_YEAR_CONFLICT),
     ("2012", sc.CLOSURE_YEAR_CONFLICT)],
)
def test_one_year_apart_is_consistent_and_two_is_a_conflict(closure: str, category: str) -> None:
    out = compare([epa_row("Moca", "Closed April 2010")], [lmop("Moca", "Closed", closure)])
    assert out[0]["category"] == category


def test_an_open_site_whose_epa_date_is_the_release_year_has_passed_and_one_year_later_has_not() -> None:
    passed = compare([epa_row("Moca", "June 2024")], [lmop("Moca", "Open", "")])
    later = compare([epa_row("Moca", "June 2025")], [lmop("Moca", "Open", "")])
    assert (passed[0]["category"], later[0]["category"]) == (sc.DATE_PASSED, sc.DATE_AFTER_RELEASE)
    assert later[0]["group"] == "consistent"


def test_an_open_site_epa_calls_closed_is_a_conflict() -> None:
    for status in ("Closed April 2010", "Interim closure completed September 2014"):
        assert compare([epa_row("Moca", status)], [lmop("Moca", "Open", "")])[0]["category"] == sc.OPEN_BUT_CLOSED


def test_a_closed_site_with_no_year_is_not_comparable_rather_than_guessed() -> None:
    assert compare([epa_row("Moca", "Closed April 2010")], [lmop("Moca", "Closed", "")])[0]["category"] == sc.NOT_COMPARABLE


def test_an_unknown_lmop_status_fails_closed() -> None:
    with pytest.raises(ValueError, match="unexpected LMOP status"):
        compare([epa_row("Moca", "Closed April 2010")], [lmop("Moca", "Standby", "")])


def test_an_open_sites_projected_closure_year_is_flagged_and_never_used_as_a_closure_date() -> None:
    row = compare([epa_row("Arecibo (Consent Decree)", "After reaching final capacity (circa 2020)")],
                  [lmop("Arecibo", "Open", "2030")])[0]
    assert row["category"] == sc.DATE_PASSED
    assert row["lmop"]["closure_year"] == 2030 and row["lmop"]["closure_year_is_projection"] is True
    assert "projects closure in 2030" in row["reading"]


def test_isabela_and_santa_isabel_never_cross_match() -> None:
    out = compare(
        [epa_row("Isabela", "June 2020"), epa_row("Santa Isabel", "Interim closure completed September 2014")],
        [lmop("Isabela", "Open", "")],
    )
    by = {r["municipality"]: r for r in out}
    assert by["Isabela"]["lmop"]["city"] == "Isabela"
    assert by["Santa Isabel"]["lmop"] is None and by["Santa Isabel"]["category"] == sc.NO_LMOP_RECORD


def test_a_municipality_that_merely_contains_another_does_not_match() -> None:
    """Equality, not containment: Isabel is inside Isabela and Santa Isabel is not Isabela."""
    out = compare([epa_row("Isabela", "June 2020")], [lmop("Isabel", "Open", ""), lmop("Santa Isabel", "Open", "", "9002")])
    assert out[0]["lmop"] is None and out[0]["category"] == sc.NO_LMOP_RECORD


def test_two_rows_for_one_municipality_fail_closed() -> None:
    with pytest.raises(ValueError, match="more than one fact-sheet row for municipality: \\['MOCA'\\]"):
        compare([epa_row("Moca", "June 2020"), epa_row("Moca (Consent Decree)", "June 2021")], [lmop("Moca", "Open", "")])


def test_a_closure_year_stored_with_a_trailing_point_zero_is_still_read() -> None:
    out = compare([epa_row("Arroyo", "Closed June 2019")], [lmop("Arroyo", "Closed", "2019.0")])
    assert out[0]["category"] == sc.CONSISTENT and out[0]["lmop"]["closure_year"] == 2019


def test_a_parenthetical_in_the_landfill_cell_does_not_stop_the_match() -> None:
    out = compare([epa_row("Arecibo (Consent Decree)", "After reaching final capacity (circa 2020)")], [lmop("Arecibo", "Open", "")])
    assert out[0]["municipality"] == "Arecibo" and out[0]["lmop"]["city"] == "Arecibo"


def test_a_name_match_ignores_case_and_accents() -> None:
    out = compare([epa_row("Añasco", "June 2020")], [lmop("ANASCO", "Open", "")])
    assert out[0]["lmop"] is not None


def test_two_lmop_records_in_one_municipality_fail_closed() -> None:
    with pytest.raises(ValueError, match="more than one LMOP record"):
        compare([epa_row("Moca", "June 2020")], [lmop("Moca", "Open", "", "1"), lmop("Moca", "Open", "", "2")])


def test_an_lmop_record_without_a_registry_entity_fails_closed() -> None:
    with pytest.raises(ValueError, match="has no registry entity"):
        sc.build_comparison([epa_row("Moca", "June 2020")], [lmop("Moca", "Open", "")], release_year=2024, entity_ids={})


def test_a_match_is_a_candidate_and_never_an_identity() -> None:
    out = compare([epa_row("Moca", "June 2020"), epa_row("Lajas", "June 2020")], [lmop("Moca", "Open", "")])
    by = {r["municipality"]: r for r in out}
    assert by["Moca"]["match"] == {"basis": sc.MATCH_BASIS, "adjudication_state": "CANDIDATE_NOT_IDENTITY"}
    assert by["Lajas"]["match"] is None


def test_a_municipality_with_no_agreement_document_fails_closed() -> None:
    docs = [d for d in sc.parse_agreement_documents(HTML, INDEX_URL) if "Santa Isabel" not in d["title"]]
    comparison = sc.build_comparison(sc.parse_fact_sheet_table(TEXT), LMOP_ROWS, release_year=2024, entity_ids=ENTITY_IDS)
    with pytest.raises(ValueError, match="no agreement document names these municipalities: \\['Santa Isabel'\\]"):
        sc.closure_ledger(comparison, docs)


def test_a_municipality_name_inside_a_longer_word_does_not_count_as_a_document_for_it() -> None:
    comparison = compare([epa_row("Arecibo", "June 2020")], [lmop("Arecibo", "Open", "")])
    docs = [{"title": "Superarecibo Landfill Administrative Order", "href": "/x.pdf", "url": "https://x/x.pdf"}]
    with pytest.raises(ValueError, match="\\['Arecibo'\\]"):
        sc.closure_ledger(comparison, docs)


def test_isabela_is_not_counted_as_covered_by_the_santa_isabel_document() -> None:
    docs = [d for d in sc.parse_agreement_documents(HTML, INDEX_URL) if "Isabela" not in d["title"]]
    comparison = sc.build_comparison(sc.parse_fact_sheet_table(TEXT), LMOP_ROWS, release_year=2024, entity_ids=ENTITY_IDS)
    with pytest.raises(ValueError, match="\\['Isabela'\\]"):
        sc.closure_ledger(comparison, docs)


# ---------------------------------------------------------------- the whole document


def build_args() -> dict:
    frozen = {m["source_id"]: m for m in COMMITTED["manifestations"]}
    fs, ix = frozen[sc.CLOSURE_SOURCE], frozen[sc.AGREEMENTS_SOURCE]
    return {
        "fact_sheet_text": TEXT,
        "index_html": HTML,
        "lmop_rows": LMOP_ROWS,
        "lmop_release": "2024-09",
        "entity_ids": ENTITY_IDS,
        "fact_sheet": {"url": fs["url"], "sha256": fs["sha256"], "byte_length": fs["byte_length"]},
        "index_page": {"url": ix["url"], "sha256": ix["sha256"], "byte_length": ix["byte_length"]},
        "extraction": {"tool": "pdftotext -layout", "tool_version": fs["derived_text"]["tool_version"]},
        "retrieved_at": COMMITTED["generated_at"],
        "agreement_readings": READINGS,
    }


def test_the_document_rebuilt_from_the_fixtures_is_the_committed_file() -> None:
    assert sc.build_closure_document(**build_args()) == COMMITTED


def test_the_committed_text_hash_is_the_hash_of_the_fixture() -> None:
    derived = COMMITTED["manifestations"][0]["derived_text"]["sha256"]
    assert derived == hashlib.sha256((FIX / "epa_pr_landfills_fact_sheet_2016-09.layout.txt").read_bytes()).hexdigest()


def test_the_committed_document_is_open_unfrozen_in_full_and_dated() -> None:
    assert COMMITTED["result"] == "OPEN" and COMMITTED["generated_at"] == "2026-12-07T13:51:28Z"
    assert all(m["full_response_committed"] is False for m in COMMITTED["manifestations"])
    assert [m["row_count"] for m in COMMITTED["manifestations"]] == [12, 14]
    assert "September 2016" in COMMITTED["limits"][0]
    assert len(COMMITTED["fact_sheet_rows"]) == 12
    assert all(r["row_sha256"] == sw.canonical_sha256({k: v for k, v in r.items() if k != "row_sha256"})
               for r in COMMITTED["fact_sheet_rows"])


def test_every_committed_lmop_block_is_the_registrys_own_record() -> None:
    by_id = {r["Landfill ID"]: r for r in LMOP_ROWS}
    for row in COMMITTED["comparison"]:
        block = row["lmop"]
        if block is None:
            continue
        raw = by_id[block["landfill_id"]]
        assert block["entity_id"] == ENTITY_IDS[block["landfill_id"]]
        assert (block["status"], block["city"]) == (raw["Current Landfill Status"], raw["City"])
        assert str(block["closure_year"] or "") == raw["Landfill Closure Year"]


def test_a_page_or_fact_sheet_without_its_date_fails_closed() -> None:
    with pytest.raises(ValueError, match="Last updated"):
        sc.build_closure_document(**build_args() | {"index_html": HTML.replace("Last updated on", "Updated")})
    with pytest.raises(ValueError, match="Month YYYY"):
        sc.build_closure_document(**build_args() | {"fact_sheet_text": TEXT.replace("September 2016", "")})


def test_a_release_that_is_not_year_month_fails_closed() -> None:
    args = build_args() | {"lmop_release": "2024"}
    with pytest.raises(ValueError, match="not YYYY-MM"):
        sc.build_closure_document(**args)


# ---------------------------------------------------------------- the script


@pytest.fixture
def registry(tmp_path: Path) -> Path:
    for name in (*EXISTING, script.READINGS_NAME):
        (tmp_path / name).write_bytes((DATA / name).read_bytes())
    return tmp_path


def cli(data: Path, *extra: str, drop: tuple[str, ...] = ()) -> list[str]:
    frozen = {m["source_id"]: m for m in COMMITTED["manifestations"]}
    fs, ix = frozen[sc.CLOSURE_SOURCE], frozen[sc.AGREEMENTS_SOURCE]
    args = {
        "--fact-sheet-text": str(FIX / "epa_pr_landfills_fact_sheet_2016-09.layout.txt"),
        "--fact-sheet-pdf-sha256": fs["sha256"],
        "--fact-sheet-pdf-bytes": str(fs["byte_length"]),
        "--index-html": str(FIX / "epa_pr_landfill_agreements_index_trimmed.html"),
        "--index-sha256": ix["sha256"],
        "--index-bytes": str(ix["byte_length"]),
        "--pdftotext-version": fs["derived_text"]["tool_version"],
        "--retrieved-at": COMMITTED["generated_at"],
        "--data-dir": str(data),
    }
    for key in drop:
        args.pop(key)
    flat = [part for kv in args.items() for part in kv]
    return flat + list(extra)


def snapshot(folder: Path) -> dict[str, bytes]:
    return {p.name: p.read_bytes() for p in sorted(folder.iterdir())}


def test_the_script_writes_one_new_file_and_leaves_the_registry_outputs_byte_identical(registry: Path) -> None:
    before = snapshot(registry)
    assert script.main(cli(registry)) == 0
    after = snapshot(registry)
    assert set(after) - set(before) == {"solid_waste_closure_comparison.json"}
    assert {k: v for k, v in after.items() if k in before} == before


def test_the_script_reproduces_the_committed_file_exactly(registry: Path) -> None:
    assert script.main(cli(registry)) == 0
    assert (registry / "solid_waste_closure_comparison.json").read_bytes() == (
        DATA / "solid_waste_closure_comparison.json"
    ).read_bytes()


def test_running_twice_changes_nothing(registry: Path) -> None:
    script.main(cli(registry))
    first = (registry / "solid_waste_closure_comparison.json").read_bytes()
    script.main(cli(registry))
    assert (registry / "solid_waste_closure_comparison.json").read_bytes() == first


def test_a_dry_run_prints_the_ledger_and_writes_nothing(registry: Path, capsys: pytest.CaptureFixture[str]) -> None:
    before = snapshot(registry)
    assert script.main(cli(registry, "--dry-run", drop=("--retrieved-at",))) == 0
    assert snapshot(registry) == before
    assert '"by_group"' in capsys.readouterr().out


def test_writing_without_a_retrieval_time_fails_closed(registry: Path) -> None:
    before = snapshot(registry)
    assert script.main(cli(registry, drop=("--retrieved-at",))) == 2
    assert snapshot(registry) == before


def test_a_malformed_hash_fails_closed(registry: Path) -> None:
    before = snapshot(registry)
    argv = cli(registry)
    argv[argv.index("--index-sha256") + 1] = "not-a-hash"
    assert script.main(argv) == 2
    assert snapshot(registry) == before


def test_neither_a_file_nor_a_hash_for_the_pdf_fails_closed(registry: Path) -> None:
    before = snapshot(registry)
    assert script.main(cli(registry, drop=("--fact-sheet-pdf-sha256", "--fact-sheet-pdf-bytes"))) == 2
    assert snapshot(registry) == before


def test_a_missing_input_file_fails_closed(registry: Path) -> None:
    before = snapshot(registry)
    argv = cli(registry)
    argv[argv.index("--index-html") + 1] = str(registry / "nope.html")
    assert script.main(argv) == 2
    assert snapshot(registry) == before


def test_a_table_that_does_not_parse_to_twelve_rows_fails_closed(registry: Path, tmp_path_factory: pytest.TempPathFactory) -> None:
    short = tmp_path_factory.mktemp("short") / "fact_sheet.txt"
    short.write_text(drop_last_row(TEXT), encoding="utf-8")
    before = snapshot(registry)
    argv = cli(registry)
    argv[argv.index("--fact-sheet-text") + 1] = str(short)
    assert script.main(argv) == 2
    assert snapshot(registry) == before


def test_a_retrieval_time_that_is_not_a_utc_stamp_fails_closed(registry: Path) -> None:
    before = snapshot(registry)
    for bad in ("2026-12-7", "today", "2026-12-07T13:51:28", "2026-12-07 13:51:28Z"):
        argv = cli(registry)
        argv[argv.index("--retrieved-at") + 1] = bad
        assert script.main(argv) == 2, bad
    assert snapshot(registry) == before


def test_a_pdf_whose_hash_differs_from_the_one_given_fails_closed(registry: Path, tmp_path_factory: pytest.TempPathFactory) -> None:
    pdf = tmp_path_factory.mktemp("pdf2") / "fact_sheet.pdf"
    pdf.write_bytes(b"not a real pdf")
    before = snapshot(registry)
    argv = cli(registry, "--fact-sheet-pdf", str(pdf))  # still carries the committed hash and size
    assert script.main(argv) == 2
    assert snapshot(registry) == before


def test_the_text_hash_is_the_hash_of_the_file_bytes_even_with_crlf_endings(registry: Path, tmp_path_factory: pytest.TempPathFactory) -> None:
    crlf = tmp_path_factory.mktemp("crlf") / "fact_sheet.txt"
    crlf.write_bytes(TEXT.replace("\n", "\r\n").encode("utf-8"))
    argv = cli(registry)
    argv[argv.index("--fact-sheet-text") + 1] = str(crlf)
    assert script.main(argv) == 0
    written = json.loads((registry / "solid_waste_closure_comparison.json").read_text(encoding="utf-8"))
    assert written["manifestations"][0]["derived_text"]["sha256"] == hashlib.sha256(crlf.read_bytes()).hexdigest()
    assert written["fact_sheet_rows"] == COMMITTED["fact_sheet_rows"]


def test_two_lmop_releases_in_the_receipts_fail_closed(registry: Path) -> None:
    receipts = json.loads((registry / "solid_waste_receipts.json").read_text(encoding="utf-8"))
    extra = dict(next(m for m in receipts["manifestations"] if m.get("source_id") == sw.LMOP_AUTHORITY))
    extra["release"] = "2025-01"
    receipts["manifestations"].append(extra)
    (registry / "solid_waste_receipts.json").write_text(json.dumps(receipts), encoding="utf-8")
    assert script.main(cli(registry)) == 2
    assert not (registry / "solid_waste_closure_comparison.json").exists()


def test_a_registry_with_no_lmop_rows_fails_closed(registry: Path) -> None:
    (registry / "solid_waste_source_rows.jsonl").write_text("", encoding="utf-8")
    assert script.main(cli(registry)) == 2
    assert not (registry / "solid_waste_closure_comparison.json").exists()


def test_the_script_hashes_a_real_file_when_given_one(registry: Path, tmp_path_factory: pytest.TempPathFactory) -> None:
    pdf = tmp_path_factory.mktemp("pdf") / "fact_sheet.pdf"
    pdf.write_bytes(b"not a real pdf")
    argv = cli(registry, "--fact-sheet-pdf", str(pdf), drop=("--fact-sheet-pdf-sha256", "--fact-sheet-pdf-bytes"))
    assert script.main(argv) == 0
    written = json.loads((registry / "solid_waste_closure_comparison.json").read_text(encoding="utf-8"))
    fs = written["manifestations"][0]
    assert fs["sha256"] == hashlib.sha256(b"not a real pdf").hexdigest() and fs["byte_length"] == 14


def test_the_receipts_do_not_carry_the_closure_source() -> None:
    """The comparison is its own file; byte-identity of the five outputs is the script test above."""
    receipts = json.loads((DATA / "solid_waste_receipts.json").read_text(encoding="utf-8"))
    assert receipts["result"] == "OPEN"
    assert "EPA_PR_LANDFILL_CLOSURE_FACT_SHEET" not in {m["source_id"] for m in receipts["manifestations"]}
    assert len(LMOP_ROWS) == 32


# ---------------------------------------------------------------- the readings of the 14 agreements
#
# The readings are a person's citations of each agreement's cessation and closure clauses. They are
# validated against the index page and the rows, merged under new keys, and never change a category
# or a comparison row. Contradictions stay in the ledger exactly as before.

# sw.canonical_sha256 of each key the first release (2026-12-07) committed. They must not move.
FIRST_RELEASE = {
    "agreement_documents": "f4d4cdfd2b6c70f7b85bbe2c0b5ce19fab50f05df1137aeb7314e2f022ec762c",
    "comparison": "cbe31c9ee9e5dc6dedf82d55e1ce998e786e6a2ca7d611e3abb4fcef2842e903",
    "fact_sheet_rows": "bae8e5b3d0e54ebf9c3a66ccf17a0b6608fee7e0d0eea191f00988487fb707e7",
    "generated_at": "95b31e901639cbbd0700af15d966d4d125611beff832c18316e40cefd18775f8",
    "ledger": "534f44f000b72b7977314dece7997cbcfabc23d1344ea7103f639275e2080ab7",
    "lmop_release": "239c6ec2c786b0102582aeb1f51fc559a017a1ea373f710a65bf985f58f6ad48",
    "manifestations": "5173a53131023a4f1e5301e9f90d7077bbc05ae118099e6dcc7bd81f6318ecde",
    "result": "be0a10fd97364a8fcdbc5bee5360b8ef41f3693ffcef3804485a3b96c2b2ab65",
    "schema_version": "d0ecef6b585e13a5bd3c49ce7376e02b31666f0cce547b09aa56a86650642837",
}
NEW_KEYS = {
    "agreement_readings", "row_readings", "readings_ledger", "readings_schema_version",
    "readings_read_on", "readings_method", "reading_hypotheses", "reading_links",
}
ROW = COMMITTED["row_readings"]


def validate(readings: dict) -> None:
    sc.validate_agreement_readings(readings, COMMITTED["agreement_documents"], COMMITTED["comparison"])


def test_every_key_the_first_release_committed_is_unchanged_except_the_limits() -> None:
    for key, digest in FIRST_RELEASE.items():
        assert sw.canonical_sha256(COMMITTED[key]) == digest, key
    assert set(COMMITTED) == set(FIRST_RELEASE) | {"limits"} | NEW_KEYS


def test_the_ledger_still_closes_as_three_four_four_and_one() -> None:
    ledger = COMMITTED["ledger"]
    assert ledger["by_group"] == {"conflict": 4, "consistent": 3, "gap": 1, "unresolved": 4}
    assert ledger["closes"] is True and ledger["result"] == "OPEN"


def test_no_category_id_is_renamed_or_moved() -> None:
    assert {r["municipality"]: r["category"] for r in COMMITTED["comparison"]} == EXPECTED_CATEGORY


def test_the_validated_readings_are_the_committed_ones() -> None:
    validate(READINGS)
    assert COMMITTED["agreement_readings"] == READINGS["documents"]
    assert COMMITTED["readings_schema_version"] == sc.READINGS_SCHEMA_VERSION


def test_fourteen_documents_are_read_in_index_order_with_their_title_and_url() -> None:
    docs = COMMITTED["agreement_documents"]
    reads = COMMITTED["agreement_readings"]
    assert [r["document_number"] for r in reads] == list(range(1, 15))
    assert [(r["title"], r["url"]) for r in reads] == [(d["title"], d["url"]) for d in docs]


def test_each_document_is_pinned_by_a_hash_a_size_and_a_page_count() -> None:
    for read in COMMITTED["agreement_readings"]:
        assert len(read["pdf_sha256"]) == 64 and set(read["pdf_sha256"]) <= set("0123456789abcdef")
        assert read["pdf_bytes"] > 0 and read["pdf_pages"] > 0
    assert len({r["pdf_sha256"] for r in COMMITTED["agreement_readings"]}) == 14


def test_every_clause_says_how_it_was_verified_and_any_page_lies_inside_the_document() -> None:
    for read in COMMITTED["agreement_readings"]:
        for clause in read["clauses"]:
            assert clause["verification"] in sc.VERIFICATIONS
            assert clause["page"] is None or 1 <= clause["page"] <= read["pdf_pages"]
            assert (clause["date"] is None) == (clause["date_role"] is None)


def test_the_readings_ledger_closes_to_fourteen_documents_and_twelve_rows() -> None:
    ledger = COMMITTED["readings_ledger"]
    assert ledger["documents_read"] == 14 and ledger["municipalities"] == 12 and ledger["closes"] is True
    assert ledger["by_date_basis"] == {
        "CAPACITY_ESTIMATE_NO_FIXED_DATE": 2,
        "ORDER_CLOSURE_COMPLETION": 2,
        "ORDER_FIXED_CESSATION": 6,
        "REPORTED_COMPLETION": 2,
    }
    assert ledger["by_scope"] == {"PART": 4, "WHOLE_FACILITY": 8}
    assert sum(ledger["clauses_by_verification"].values()) == ledger["clauses"] == 30
    assert ledger["clauses_by_verification"] == {"IMAGE": 25, "OCR": 2, "TEXT_LAYER": 1, "TEXT_LAYER_TWO_HITS": 2}


def test_toa_baja_and_vega_baja_are_part_scoped_and_carry_a_t4_caveat_but_keep_their_category() -> None:
    for name, parts in (("Toa Baja", ["Area A", "Area B", "Area C"]), ("Vega Baja", ["Part A", "Part B", "Part C"])):
        assert ROW[name]["scope"] == "PART" and ROW[name]["sub_units"] == parts
        assert ROW[name]["category_caveat_confidence_pct"] == [80, 85] and ROW[name]["category_caveat_tier"] == "T4"
        row = next(r for r in COMMITTED["comparison"] if r["municipality"] == name)
        assert row["category"] == sc.OPEN_BUT_CESSATION_ACHIEVED and row["group"] == "conflict"
    assert [n for n, r in ROW.items() if "category_caveat" in r] == ["Toa Baja", "Vega Baja"]


def test_arecibo_and_moca_rest_on_an_estimate_and_isabela_and_lajas_on_a_closure_completion_date() -> None:
    assert ROW["Arecibo"]["date_basis"] == ROW["Moca"]["date_basis"] == "CAPACITY_ESTIMATE_NO_FIXED_DATE"
    assert ROW["Arecibo"]["order_date"] is None and ROW["Moca"]["order_date"] is None
    assert ROW["Isabela"]["date_basis"] == "ORDER_CLOSURE_COMPLETION" and ROW["Isabela"]["order_date"] == "2020-06-30"
    assert {c["date"] for c in ROW["Isabela"]["citations"]} == {"2020-06-30", "2019-06-30"}
    assert ROW["Aguadilla"]["date_basis"] == ROW["Santa Isabel"]["date_basis"] == "REPORTED_COMPLETION"
    # Lajas's fact-sheet cell is a bare "December 2017"; it equals the order's closure-completion deadline (para 83.D),
    # not its cessation trigger (81.B, 1 Jul 2017), so the earlier "five months later" reading was wrong.
    assert ROW["Lajas"]["date_basis"] == "ORDER_CLOSURE_COMPLETION" and ROW["Lajas"]["order_date"] == "2017-12-31"


def test_where_the_dates_are_like_for_like_the_fact_sheet_is_compared_with_the_order_in_months() -> None:
    gaps = {n: r["months_fact_sheet_after_order_date"] for n, r in ROW.items() if r["months_fact_sheet_after_order_date"] is not None}
    assert gaps == {
        "Arroyo": 0, "Cayey": 0, "Florida": 0, "Isabela": 0, "Juncos": 0, "Lajas": 0, "Toa Baja": 0, "Vega Baja": 0,
    }
    # a status later than the order is flagged only where the fact sheet states one the 14 documents do not
    assert {n for n, r in ROW.items() if r["later_status_only_in_fact_sheet"]} == {"Juncos", "Toa Baja", "Vega Baja"}
    assert not any("later_date_only_in_fact_sheet" in r for r in ROW.values())


def test_cessation_is_scoped_to_a_part_only_where_the_clause_names_one() -> None:
    assert {n: r["sub_units"] for n, r in ROW.items() if r["scope"] == "PART"} == {
        "Juncos": ["existing cell"],
        "Lajas": ["Cell 1A", "Cell 1B and the remainder of the Actual Landfill"],
        "Toa Baja": ["Area A", "Area B", "Area C"],
        "Vega Baja": ["Part A", "Part B", "Part C"],
    }
    assert ROW["Cayey"]["scope"] == "WHOLE_FACILITY"


def test_florida_lmop_year_equals_the_original_deadline_and_the_cause_is_an_untested_hypothesis() -> None:
    florida = ROW["Florida"]
    assert florida["order_date"] == "2016-06-26" and florida["order_date_is_derived"] is True
    assert "33 months" in florida["order_derivation"] and "2013-09-26" in florida["order_derivation"]
    original = next(c for d in READINGS["documents"] if d["document_number"] == 4 for c in d["clauses"])
    assert original["paragraph"] == "42.b" and original["date"] == "2009-12-31"
    lmop = next(r for r in COMMITTED["comparison"] if r["municipality"] == "Florida")["lmop"]
    assert lmop["closure_year"] == int(original["date"][:4])
    (hypothesis,) = COMMITTED["reading_hypotheses"]
    assert (hypothesis["tier"], hypothesis["tested"], hypothesis["confidence_pct"]) == ("T4", False, 55)


def test_the_florida_to_vega_baja_link_is_an_intention_not_an_executed_contract() -> None:
    (link,) = COMMITTED["reading_links"]
    assert link["tier"] == "T1" and link["execution_established"] is False
    assert {(d["document_number"], d["paragraph"]) for d in link["documents"]} == {(14, "53"), (5, "10")}


def test_the_amendments_own_180_and_120_day_figures_are_both_kept() -> None:
    florida_amendment = next(d for d in READINGS["documents"] if d["document_number"] == 5)
    by_paragraph = {c["paragraph"]: c for c in florida_amendment["clauses"]}
    assert "120 calendar days" in by_paragraph["10"]["summary"]
    assert "180 days" in by_paragraph["14.a"]["summary"] and "both are kept" in by_paragraph["14.a"]["note"]


def test_a_municipality_with_no_document_reading_fails_closed() -> None:
    """The title check files each document under a municipality it names, so a municipality can lose its
    documents only when the comparison has a row the readings do not cover."""
    extra = {**COMMITTED["comparison"][0], "municipality": "Fajardo"}
    with pytest.raises(ValueError, match="has no document reading"):
        sc.validate_agreement_readings(READINGS, COMMITTED["agreement_documents"], [*COMMITTED["comparison"], extra])


def test_toa_baja_order_clauses_are_paragraph_63_and_the_consent_orders_68_is_not_borrowed() -> None:
    order = _doc(READINGS, 12)
    assert [c["paragraph"] for c in order["clauses"]] == ["63.a", "63.b", "63.c"]
    assert not any(c["paragraph"].startswith("68") for c in order["clauses"])
    cited = {(c["document_number"], c["paragraph"]) for c in ROW["Toa Baja"]["citations"]}
    assert {(13, "12"), (12, "63.a"), (12, "63.c")} == cited
    assert not any(paragraph.startswith("68") for _, paragraph in cited)


def test_the_named_parties_are_recorded_as_the_documents_name_them_and_are_not_a_finding_of_ownership() -> None:
    parties = {d["document_number"]: {p["name"]: p["role_as_stated"] for p in d.get("named_parties", [])} for d in READINGS["documents"]}
    assert "Landfill Technologies of Aguadilla Corp." in parties[1]
    assert set(parties[12]) == {"Puerto Rico Land Authority", "Landfill Technologies Corp."}
    assert "only respondent" in parties[12]["Puerto Rico Land Authority"]
    assert set(parties[13]) == {"Landfill Technologies Corp."}
    for roles in parties.values():
        for role in roles.values():
            assert role.strip() and "owner of record" not in role


def test_santa_isabels_clause_says_which_instrument_it_is_in() -> None:
    santa_isabel = _doc(READINGS, 11)
    assert santa_isabel["instrument"] == "MODIFICATION"
    (clause,) = santa_isabel["clauses"]
    assert clause["paragraph"] == "53.b" and clause["instrument"] == "ADMINISTRATIVE_ORDER_ON_CONSENT"
    assert "RCRA-02-2011-7303" in clause["note"]
    assert all("instrument" not in c for d in READINGS["documents"] if d["document_number"] != 11 for c in d["clauses"])


def test_juncos_flag_asserts_a_later_status_not_a_later_date() -> None:
    """The fact sheet's 'Extended' states no date, so the flag says a later status rests on the fact sheet alone."""
    assert ROW["Juncos"]["later_status_only_in_fact_sheet"] is True
    assert ROW["Juncos"]["order_date"] == "2014-12-31" and ROW["Juncos"]["fact_sheet_date"] == "2014-12"
    assert ROW["Juncos"]["months_fact_sheet_after_order_date"] == 0


def test_every_clause_that_was_image_verified_names_a_page_and_none_is_left_without_one() -> None:
    clauses = [c for d in READINGS["documents"] for c in d["clauses"]]
    assert all(c["page"] is not None for c in clauses)
    assert {c["paragraph"] for d in READINGS["documents"] if d["document_number"] == 7 for c in d["clauses"]} == {"79"}
    assert _doc(READINGS, 7)["clauses"][0]["page"] == 15 and _doc(READINGS, 7)["clauses"][0]["verification"] == "IMAGE"
    two_hits = {(d["document_number"], c["paragraph"]) for d in READINGS["documents"] for c in d["clauses"] if c["verification"] == "TEXT_LAYER_TWO_HITS"}
    assert two_hits == {(2, "86"), (3, "112")}


@pytest.mark.parametrize(
    ("start", "months", "expected"),
    [
        ("2013-09-26", 33, "2016-06-26"),  # Florida: the Amendment's signature plus 33 months
        ("2013-01-31", 1, "2013-02-28"),  # the day is clamped to the shorter month
        ("2016-01-31", 1, "2016-02-29"),  # and to a leap February
        ("2013-03-31", 1, "2013-04-30"),
        ("2013-10-31", 2, "2013-12-31"),
        ("2013-12-15", 1, "2014-01-15"),  # across a year end
        ("2013-12-15", 12, "2014-12-15"),
        ("2013-05-31", 24, "2015-05-31"),
    ],
)
def test_adding_whole_calendar_months_clamps_the_day_and_crosses_year_ends(start: str, months: int, expected: str) -> None:
    assert sc._add_months(_date.fromisoformat(start), months) == _date.fromisoformat(expected)


def test_the_false_limit_is_gone_and_the_true_ones_are_in() -> None:
    limits = COMMITTED["limits"]
    assert not any("not read one by one" in x for x in limits)
    assert limits[0] == sc.LIMITS[0] and limits == list(sc.LIMITS_WITH_READINGS)
    joined = " ".join(limits)
    for phrase in ("Unit of observation", "mixes kinds of date", "not stable across fetches", "rests on the fact sheet alone"):
        assert phrase in joined


def test_without_readings_the_document_is_what_the_first_release_produced() -> None:
    args = build_args()
    args.pop("agreement_readings")
    first = sc.build_closure_document(**args)
    assert set(first) == set(FIRST_RELEASE) | {"limits"} and first["limits"] == list(sc.LIMITS)
    with_readings = sc.build_closure_document(**build_args())
    assert {k: v for k, v in with_readings.items() if k in FIRST_RELEASE} == {k: v for k, v in first.items() if k in FIRST_RELEASE}


def test_building_twice_gives_the_same_document() -> None:
    assert sc.build_closure_document(**build_args()) == sc.build_closure_document(**build_args())


def _mutated(mutator) -> dict:
    readings = copy.deepcopy(READINGS)
    mutator(readings)
    return readings


def _doc(readings: dict, number: int) -> dict:
    return next(d for d in readings["documents"] if d["document_number"] == number)


def _muni(readings: dict, name: str) -> dict:
    return next(m for m in readings["municipalities"] if m["municipality"] == name)


FAILURES = {
    "schema": (lambda r: r.update(readings_schema_version="v0"), "schema"),
    "no read_on": (lambda r: r.pop("read_on"), "read_on"),
    "bad read_on": (lambda r: r.update(read_on="8 Dec 2026"), "ISO date"),
    "no method": (lambda r: r.update(method=" "), "no method"),
    "thirteen documents": (lambda r: r["documents"].pop(), "expected 14"),
    "fifteen documents": (lambda r: r["documents"].append(copy.deepcopy(r["documents"][0])), "expected 14"),
    "out of index order": (lambda r: r["documents"].reverse(), "out of index order"),
    "title differs": (lambda r: _doc(r, 3).update(title="Cayey Landfill"), "title and url"),
    "url differs": (lambda r: _doc(r, 3).update(url="https://example.invalid/x.pdf"), "title and url"),
    "short hash": (lambda r: _doc(r, 3).update(pdf_sha256="abc"), "64 lowercase hex"),
    "upper-case hash": (lambda r: _doc(r, 3).update(pdf_sha256="A" * 64), "64 lowercase hex"),
    "zero bytes": (lambda r: _doc(r, 3).update(pdf_bytes=0), "pdf_bytes"),
    "boolean bytes": (lambda r: _doc(r, 3).update(pdf_bytes=True), "pdf_bytes"),
    "zero pages": (lambda r: _doc(r, 3).update(pdf_pages=0), "pdf_pages"),
    "unknown municipality": (lambda r: _doc(r, 3).update(municipality="Narnia"), "not in the comparison"),
    "unknown instrument": (lambda r: _doc(r, 3).update(instrument="LETTER"), "instrument"),
    "no clauses": (lambda r: _doc(r, 3).update(clauses=[]), "no clauses"),
    "clause without paragraph": (lambda r: _doc(r, 3)["clauses"][0].update(paragraph=""), "no paragraph"),
    "duplicate paragraph": (lambda r: _doc(r, 5)["clauses"].append(copy.deepcopy(_doc(r, 5)["clauses"][0])), "listed twice"),
    "page beyond the document": (lambda r: _doc(r, 3)["clauses"][0].update(page=70), "outside the document"),
    "page zero": (lambda r: _doc(r, 3)["clauses"][0].update(page=0), "outside the document"),
    "no summary": (lambda r: _doc(r, 3)["clauses"][0].update(summary=""), "no summary"),
    "unknown verification": (lambda r: _doc(r, 3)["clauses"][0].update(verification="HEARSAY"), "verification"),
    "date without role": (lambda r: _doc(r, 3)["clauses"][0].update(date_role=None), "go together"),
    "role without date": (lambda r: _doc(r, 1)["clauses"][0].update(date_role="CESSATION_DEADLINE"), "go together"),
    "not a calendar date": (lambda r: _doc(r, 3)["clauses"][0].update(date="2018-02-30"), "calendar date"),
    "not an iso date": (lambda r: _doc(r, 3)["clauses"][0].update(date="1/1/2018"), "ISO date"),
    "unknown date role": (lambda r: _doc(r, 3)["clauses"][0].update(date_role="WHENEVER"), "date_role"),
    "empty note": (lambda r: _doc(r, 3)["clauses"][0].update(note=" "), "note is empty"),
    "party without role": (lambda r: _doc(r, 9)["named_parties"][0].update(role_as_stated=""), "named party"),
    "a document filed under a municipality its title does not name": (
        lambda r: [d.update(municipality="Moca") for d in r["documents"] if d["municipality"] == "Cayey"],
        "does not name 'Moca'",
    ),
    "unknown date basis": (lambda r: _muni(r, "Arroyo").update(date_basis="GUESSED"), "date_basis is not recognised"),
    "unknown scope": (lambda r: _muni(r, "Arroyo").update(scope="SOME"), "scope"),
    "part without parts": (lambda r: _muni(r, "Juncos").update(sub_units=[]), "PART scope"),
    "whole facility with parts": (lambda r: _muni(r, "Arroyo").update(sub_units=["Cell 1"]), "PART scope"),
    "order basis without citation": (lambda r: _muni(r, "Arroyo").update(basis=None), "needs its citation"),
    "citation to a missing clause": (lambda r: _muni(r, "Arroyo")["basis"].update(paragraph="999"), "no clause"),
    "citation to another municipality": (lambda r: _muni(r, "Arroyo")["basis"].update(document_number=3, paragraph="112"), "another municipality"),
    "citation to a clause with no date": (lambda r: _muni(r, "Cayey")["basis"].update(paragraph="112") or _doc(r, 3)["clauses"][0].update(date=None, date_role=None), "carries no date"),
    "derived date without derivation": (lambda r: _muni(r, "Florida")["basis"].update(derivation=" "), "states how it was derived"),
    "derived date not a date": (lambda r: _muni(r, "Florida")["basis"].update(derived_date="June 2016"), "ISO date"),
    "also not a list": (lambda r: _muni(r, "Isabela").update(also=None), "also"),
    "also cites a missing clause": (lambda r: _muni(r, "Isabela")["also"].append({"document_number": 6, "paragraph": "nope"}), "no clause"),
    "later-status flag not boolean": (lambda r: _muni(r, "Lajas").update(later_status_only_in_fact_sheet="yes"), "boolean"),
    "the later-status flag missing": (lambda r: _muni(r, "Lajas").pop("later_status_only_in_fact_sheet"), "boolean"),
    "row without a note": (lambda r: _muni(r, "Lajas").update(note=""), "no note"),
    "a municipality twice": (lambda r: r["municipalities"].append(copy.deepcopy(r["municipalities"][0])), "exactly once"),
    "a municipality missing": (lambda r: r["municipalities"].pop(), "exactly once"),
    "caveat without confidence": (lambda r: _muni(r, "Toa Baja").pop("category_caveat_confidence_pct"), "go together"),
    "confidence out of range": (lambda r: _muni(r, "Toa Baja").update(category_caveat_confidence_pct=[80, 140]), "percentage pair"),
    "confidence reversed": (lambda r: _muni(r, "Toa Baja").update(category_caveat_confidence_pct=[85, 80]), "percentage pair"),
    "hypothesis tested not boolean": (lambda r: r["hypotheses"][0].update(tested="no"), "tested"),
    "hypothesis confidence over 100": (lambda r: r["hypotheses"][0].update(confidence_pct=155), "percentage"),
    "hypothesis unknown tier": (lambda r: r["hypotheses"][0].update(tier="T9"), "tier"),
    "link cites nothing": (lambda r: r["links"][0].update(documents=[]), "cites no clause"),
    "link cites a missing clause": (lambda r: r["links"][0]["documents"].append({"document_number": 14, "paragraph": "nope"}), "no clause"),
    "link execution not boolean": (lambda r: r["links"][0].update(execution_established=None), "boolean"),
    "duplicate id": (lambda r: r["links"][0].update(id=r["hypotheses"][0]["id"]), "unique id"),
    # a value of the wrong shape is refused with a message that names it, never left to crash
    "municipality readings not a list": (lambda r: r.update(municipalities={}), "no municipality readings"),
    "a document reading that is a string": (lambda r: r["documents"].__setitem__(0, "x"), "is not an object"),
    "a citation that is a string": (lambda r: _muni(r, "Arroyo").update(basis="x"), "citation is not an object"),
    "a sub-unit that is empty": (lambda r: _muni(r, "Juncos").update(sub_units=[""]), "list of names"),
    "sub_units that is a string": (lambda r: _muni(r, "Juncos").update(sub_units="existing cell"), "list of names"),
    "an empty caveat": (lambda r: _muni(r, "Toa Baja").update(category_caveat=" "), "caveat is empty"),
    "hypotheses missing": (lambda r: r.update(hypotheses=None), "no hypotheses"),
    "links not a list": (lambda r: r.update(links={}), "no links"),
    "a clause that is a string": (lambda r: _doc(r, 3)["clauses"].__setitem__(0, "x"), "no paragraph"),
    "a row reading that is a string": (lambda r: r["municipalities"].__setitem__(0, "x"), "malformed"),
    "a named party that is a string": (lambda r: _doc(r, 9)["named_parties"].__setitem__(0, "x"), "malformed"),
    "a link citation that is a string": (lambda r: r["links"][0]["documents"].__setitem__(0, "x"), "citation is not an object"),
    "a hypothesis that is a string": (lambda r: r["hypotheses"].__setitem__(0, "x"), "malformed"),
    "also holding a string": (lambda r: _muni(r, "Isabela")["also"].append("x"), "citation is not an object"),
    # the cited clause must date what the basis says it dates
    "Isabela cites its cessation clause as the closure-completion date": (
        lambda r: _muni(r, "Isabela")["basis"].update(paragraph="80"),
        "does not compare",
    ),
    "Florida cites the signature date as the cessation date": (
        lambda r: _muni(r, "Florida").update(basis={"document_number": 5, "paragraph": "signature page"}),
        "does not compare",
    ),
    "Lajas cites its cessation clause as the closure-completion date": (
        lambda r: _muni(r, "Lajas")["basis"].update(paragraph="81.B"),
        "does not compare",
    ),
    # a derived date is recomputed, never trusted
    "a derived date that is not the start plus the months": (
        lambda r: _muni(r, "Florida")["basis"].update(derived_date="2016-07-26"),
        "derived_date is not derived_from plus plus_months",
    ),
    "a derivation that does not name its start": (
        lambda r: _muni(r, "Florida")["basis"].update(derivation="33 months after the effective date"),
        "does not state derived_from",
    ),
    "a derivation with no months": (lambda r: _muni(r, "Florida")["basis"].update(plus_months=0), "plus_months is not a positive integer"),
    "a derivation from a boolean number of months": (
        lambda r: _muni(r, "Florida")["basis"].update(plus_months=True),
        "plus_months is not a positive integer",
    ),
    "a derivation from a fractional number of months": (
        lambda r: _muni(r, "Florida")["basis"].update(plus_months=33.0),
        "plus_months is not a positive integer",
    ),
    "a derivation with no start date": (lambda r: _muni(r, "Florida")["basis"].pop("derived_from"), "ISO date"),
    "a derived date resting on a clause with no relative term": (
        lambda r: _muni(r, "Florida")["basis"].update(paragraph="17"),
        "relative term",
    ),
    # a document is filed under the municipality its title names, so a swap cannot hide behind the coverage check
    "two documents with their municipalities swapped": (
        lambda r: (_doc(r, 1).update(municipality="Arecibo"), _doc(r, 10).update(municipality="Aguadilla")),
        "does not name",
    ),
    # the kind of date has to fit what the fact sheet's wording is
    "Arroyo's required date read as a capacity estimate": (
        lambda r: _muni(r, "Arroyo").update(date_basis="CAPACITY_ESTIMATE_NO_FIXED_DATE"),
        "does not fit the fact sheet",
    ),
    "Arecibo's capacity estimate read as a reported completion": (
        lambda r: _muni(r, "Arecibo").update(date_basis="REPORTED_COMPLETION"),
        "does not fit the fact sheet",
    ),
    "Aguadilla's reported closure read as an order deadline": (
        lambda r: _muni(r, "Aguadilla").update(date_basis="ORDER_FIXED_CESSATION"),
        "does not fit the fact sheet",
    ),
    "a basis cited where no order date is compared": (
        lambda r: _muni(r, "Arecibo").update(basis={"document_number": 10, "paragraph": "41"}),
        "only an order-dated basis cites",
    ),
    # a real integer, not a boolean or a float, numbers a document and a citation
    "a boolean document number": (lambda r: _doc(r, 1).update(document_number=True), "out of index order"),
    "a float document number": (lambda r: _doc(r, 1).update(document_number=1.0), "out of index order"),
    "a boolean in a citation": (lambda r: _muni(r, "Arroyo")["basis"].update(document_number=True), "integer document_number"),
    "a float in a citation": (lambda r: _muni(r, "Arroyo")["basis"].update(document_number=2.0), "integer document_number"),
    "a paragraph that is not text in a citation": (lambda r: _muni(r, "Arroyo")["basis"].update(paragraph=86), "integer document_number"),
    "a link with a float document number": (lambda r: r["links"][0]["documents"][0].update(document_number=14.0), "integer document_number"),
    # a category caveat is about a part against the facility
    "a caveat on a whole-facility row": (
        lambda r: _muni(r, "Arroyo").update(category_caveat="a part is not the facility", category_caveat_confidence_pct=[80, 85]),
        "needs a PART scope",
    ),
    # the clause's own keys are present even when they are null
    "a clause with no page key": (lambda r: _doc(r, 3)["clauses"][0].pop("page"), "must be present"),
    "a clause with no date key": (lambda r: _doc(r, 3)["clauses"][0].pop("date"), "must be present"),
    "a clause with no date_role key": (lambda r: _doc(r, 3)["clauses"][0].pop("date_role"), "must be present"),
    "a row with no basis key": (lambda r: _muni(r, "Arecibo").pop("basis"), "must be present"),
    "a row with no also key": (lambda r: _muni(r, "Arecibo").pop("also"), "must be present"),
    "a clause with an unknown instrument": (lambda r: _doc(r, 11)["clauses"][0].update(instrument="LETTER"), "instrument 'LETTER'"),
}


@pytest.mark.parametrize("name", sorted(FAILURES))
def test_a_reading_that_does_not_hold_together_fails_closed(name: str) -> None:
    mutator, message = FAILURES[name]
    with pytest.raises(ValueError, match=message):
        validate(_mutated(mutator))


def test_the_readings_ledger_does_not_claim_closure_when_its_counts_disagree(monkeypatch: pytest.MonkeyPatch) -> None:
    """`closes` is computed, not asserted: with validation bypassed, an extra row or a missing document breaks it."""
    monkeypatch.setattr(sc, "validate_agreement_readings", lambda *args: None)
    documents, comparison = COMMITTED["agreement_documents"], COMMITTED["comparison"]
    assert sc.build_readings_block(READINGS, documents, comparison)["readings_ledger"]["closes"] is True
    extra_row = sc.build_readings_block(READINGS, documents, [*comparison, comparison[0]])["readings_ledger"]
    assert extra_row["closes"] is False
    missing_document = sc.build_readings_block(READINGS, documents[:-1], comparison)["readings_ledger"]
    assert missing_document["closes"] is False


@pytest.mark.parametrize("bad", [None, [], "readings", 7])
def test_readings_that_are_not_an_object_are_refused(bad: object) -> None:
    with pytest.raises(ValueError, match="not an object"):
        sc.validate_agreement_readings(bad, COMMITTED["agreement_documents"], COMMITTED["comparison"])  # type: ignore[arg-type]


def test_a_broken_reading_stops_the_whole_document_and_nothing_is_built() -> None:
    bad = _mutated(lambda r: _doc(r, 3).update(pdf_sha256="nope"))
    with pytest.raises(ValueError, match="64 lowercase hex"):
        sc.build_closure_document(**build_args() | {"agreement_readings": bad})


def test_the_script_fails_closed_without_the_readings_and_writes_nothing(registry: Path) -> None:
    (registry / script.READINGS_NAME).unlink()
    before = snapshot(registry)
    assert script.main(cli(registry)) == 2
    assert snapshot(registry) == before


def test_the_script_fails_closed_on_readings_that_are_not_json(registry: Path) -> None:
    (registry / script.READINGS_NAME).write_text("{not json", encoding="utf-8")
    before = snapshot(registry)
    assert script.main(cli(registry)) == 2
    assert snapshot(registry) == before


@pytest.mark.parametrize("text", ["null", "[]", '"readings"', "7"])
def test_the_script_fails_closed_on_a_readings_file_that_is_json_but_not_an_object(registry: Path, text: str) -> None:
    (registry / script.READINGS_NAME).write_text(text, encoding="utf-8")
    before = snapshot(registry)
    assert script.main(cli(registry)) == 2
    assert snapshot(registry) == before


def test_the_script_fails_closed_on_readings_that_do_not_match_the_index(registry: Path) -> None:
    broken = _mutated(lambda r: r["documents"].pop())
    (registry / script.READINGS_NAME).write_text(json.dumps(broken), encoding="utf-8")
    before = snapshot(registry)
    assert script.main(cli(registry)) == 2
    assert snapshot(registry) == before


def test_the_readings_can_be_given_from_another_path(registry: Path, tmp_path_factory: pytest.TempPathFactory) -> None:
    elsewhere = tmp_path_factory.mktemp("readings") / "mine.json"
    elsewhere.write_text(json.dumps(READINGS), encoding="utf-8")
    (registry / script.READINGS_NAME).unlink()
    assert script.main(cli(registry, "--agreement-readings", str(elsewhere))) == 0
    assert (registry / "solid_waste_closure_comparison.json").read_bytes() == (
        DATA / "solid_waste_closure_comparison.json"
    ).read_bytes()


def test_a_dry_run_prints_the_readings_ledger_too(registry: Path, capsys: pytest.CaptureFixture[str]) -> None:
    assert script.main(cli(registry, "--dry-run", drop=("--retrieved-at",))) == 0
    out = capsys.readouterr().out
    assert '"readings_ledger"' in out and '"documents_read": 14' in out


def test_the_readings_file_is_an_input_and_is_left_untouched_by_the_script(registry: Path) -> None:
    before = (registry / script.READINGS_NAME).read_bytes()
    assert script.main(cli(registry)) == 0
    assert (registry / script.READINGS_NAME).read_bytes() == before == (DATA / script.READINGS_NAME).read_bytes()
