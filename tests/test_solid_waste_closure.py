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

import hashlib
import json
import sys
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
    for name in EXISTING:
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
