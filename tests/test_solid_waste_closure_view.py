"""The dashboard view of the closure comparison: it adds nothing, drops nothing, and fails closed."""
from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

import pytest

from aguayluz import solid_waste_closure_view as view_module
from aguayluz.solid_waste_closure_view import (
    VIEW_SCHEMA_VERSION,
    ClosureViewError,
    build_closure_view,
)

DATA = Path(__file__).resolve().parents[1] / "data" / "solid_waste_closure_comparison.json"
COMMITTED: dict[str, Any] = json.loads(DATA.read_text(encoding="utf-8"))


def fresh() -> dict[str, Any]:
    return copy.deepcopy(COMMITTED)


def _row(document: dict[str, Any], municipality: str) -> dict[str, Any]:
    return next(row for row in document["comparison"] if row["municipality"] == municipality)


# ── the committed document ──────────────────────────────────────────────────────────────────────


def test_the_committed_document_builds_and_everything_closes():
    view = build_closure_view(fresh())
    assert view["schema_version"] == VIEW_SCHEMA_VERSION
    # Counts come from the committed file, not literals: a refreshed table must not break this test.
    integrity = view["integrity"]
    assert integrity["rows"] == len(COMMITTED["comparison"]) == len(view["rows"])
    assert integrity["documents"] == len(COMMITTED["agreement_readings"]) == len(view["documents"])
    assert integrity["clauses"] == sum(len(doc["clauses"]) for doc in COMMITTED["agreement_readings"])
    assert integrity["ledger_closes"] is True
    assert integrity["readings_ledger_closes"] is True
    # The result is never a verdict on a landfill.
    assert view["result"] == "OPEN"


def test_the_view_adds_nothing_and_drops_nothing():
    view = build_closure_view(fresh())
    for shown, committed in zip(view["rows"], COMMITTED["comparison"], strict=True):
        assert {k: v for k, v in shown.items() if k not in ("row_reading", "evidence")} == committed
        assert shown["row_reading"] == COMMITTED["row_readings"][committed["municipality"]]
    assert view["documents"] == COMMITTED["agreement_readings"]
    assert view["limits"] == COMMITTED["limits"]
    assert view["hypotheses"] == COMMITTED["reading_hypotheses"]
    assert view["links"] == COMMITTED["reading_links"]
    assert view["ledger"] == COMMITTED["ledger"]
    assert view["readings_ledger"] == COMMITTED["readings_ledger"]
    assert view["provenance"]["sources"] == COMMITTED["manifestations"]


def test_category_ids_and_contradictions_are_exactly_the_committed_ones():
    view = build_closure_view(fresh())
    assert {row["municipality"]: row["category"] for row in view["rows"]} == {
        row["municipality"]: row["category"] for row in COMMITTED["comparison"]
    }
    # Retained, not resolved: the conflicts are still conflicts and none is renamed.
    assert sum(row["group"] == "conflict" for row in view["rows"]) == COMMITTED["ledger"]["by_group"]["conflict"]


def test_freshness_and_provenance_are_passed_through():
    provenance = build_closure_view(fresh())["provenance"]
    for key in ("lmop_release", "generated_at", "readings_read_on", "readings_method"):
        assert provenance[key] == COMMITTED[key]
    assert [source["source_id"] for source in provenance["sources"]] == [
        "EPA_PR_LANDFILL_CLOSURE_FACT_SHEET",
        "EPA_PR_LANDFILL_AGREEMENTS_INDEX",
    ]


def test_every_citation_resolves_to_a_clause_of_the_rows_own_documents():
    view = build_closure_view(fresh())
    documents = {doc["document_number"]: doc for doc in view["documents"]}
    for row in view["rows"]:
        cited = row["row_reading"]["citations"]
        assert [(e["document_number"], e["paragraph"]) for e in row["evidence"]] == [
            (c["document_number"], c["paragraph"]) for c in cited
        ]
        for evidence in row["evidence"]:
            document = documents[evidence["document_number"]]
            assert document["municipality"] == row["municipality"]
            clause = next(c for c in document["clauses"] if c["paragraph"] == evidence["paragraph"])
            assert evidence["summary"] == clause["summary"]
            assert evidence["verification"] == clause["verification"]
            assert evidence["document_title"] == document["title"]


def test_the_part_against_facility_caveat_is_on_part_rows_only_and_is_graded():
    rows = {row["municipality"]: row["row_reading"] for row in build_closure_view(fresh())["rows"]}
    caveated = {name for name, reading in rows.items() if "category_caveat" in reading}
    assert caveated == {"Toa Baja", "Vega Baja"}
    for name in caveated:
        assert rows[name]["scope"] == "PART"
        assert rows[name]["category_caveat_tier"] == "T4"
        assert rows[name]["category_caveat_confidence_pct"] == [80, 85]
    assert all(reading["scope"] == "PART" for name, reading in rows.items() if name in caveated)


def test_an_untested_hypothesis_stays_untested_and_graded():
    hypotheses = build_closure_view(fresh())["hypotheses"]
    assert hypotheses
    assert all(h["tested"] is False and h["tier"] == "T4" for h in hypotheses)


def test_the_input_is_not_modified_and_the_result_shares_no_state_with_it():
    document = fresh()
    snapshot = copy.deepcopy(document)
    view = build_closure_view(document)
    assert document == snapshot
    view["rows"][0]["row_reading"]["note"] = "changed"
    view["documents"][0]["clauses"][0]["summary"] = "changed"
    view["limits"].append("changed")
    view["provenance"]["sources"][0]["url"] = "changed"
    # still the committed file: the view shares no mutable state with its input
    assert document == COMMITTED


def test_the_view_is_deterministic():
    first = json.dumps(build_closure_view(fresh()), sort_keys=True)
    second = json.dumps(build_closure_view(fresh()), sort_keys=True)
    assert first == second


# ── fail closed ─────────────────────────────────────────────────────────────────────────────────


def _set(path: tuple[Any, ...], value: Any):
    def mutate(document: dict[str, Any]) -> None:
        target: Any = document
        for key in path[:-1]:
            target = target[key]
        target[path[-1]] = value

    return mutate


def _drop(path: tuple[Any, ...]):
    def mutate(document: dict[str, Any]) -> None:
        target: Any = document
        for key in path[:-1]:
            target = target[key]
        del target[path[-1]]

    return mutate


def _bump(path: tuple[Any, ...]):
    def mutate(document: dict[str, Any]) -> None:
        target: Any = document
        for key in path[:-1]:
            target = target[key]
        target[path[-1]] += 1

    return mutate


def _duplicate_municipality(document: dict[str, Any]) -> None:
    document["comparison"][1]["municipality"] = document["comparison"][0]["municipality"]


def _extra_row_reading(document: dict[str, Any]) -> None:
    document["row_readings"]["Toa Alta"] = copy.deepcopy(next(iter(document["row_readings"].values())))


def _swap_document_numbers(document: dict[str, Any]) -> None:
    docs = document["agreement_readings"]
    docs[0]["document_number"], docs[1]["document_number"] = docs[1]["document_number"], docs[0]["document_number"]


def _whole_facility_with_caveat(document: dict[str, Any]) -> None:
    document["row_readings"]["Aguadilla"].update(
        category_caveat="Part against facility.", category_caveat_confidence_pct=[80, 85], category_caveat_tier="T4"
    )


def _half_a_caveat(document: dict[str, Any]) -> None:
    document["row_readings"]["Toa Baja"].pop("category_caveat_tier")


def _cite_another_municipalitys_clause(document: dict[str, Any]) -> None:
    other = document["row_readings"]["Arroyo"]["citations"][0]
    document["row_readings"]["Toa Baja"]["citations"][0] = copy.deepcopy(other)


def _first_citation(document: dict[str, Any], municipality: str = "Toa Baja") -> dict[str, Any]:
    return document["row_readings"][municipality]["citations"][0]


TAMPERED = {
    "wrong comparison schema": (_set(("schema_version",), "v0"), "schema_version"),
    "wrong readings schema": (_set(("readings_schema_version",), "v0"), "readings_schema_version"),
    "a verdict instead of OPEN": (_set(("result",), "CLOSED"), "result_not_open"),
    "a dropped row": (lambda d: d["comparison"].pop(), "row_count"),
    "a duplicated municipality": (_duplicate_municipality, "duplicate_municipality"),
    "a row without readings": (_drop(("row_readings", "Moca")), "row_readings_keys"),
    "readings for an unknown municipality": (_extra_row_reading, "row_readings_keys"),
    "a dropped index document": (lambda d: d["agreement_documents"].pop(), "document_count"),
    "a dropped reading": (lambda d: d["agreement_readings"].pop(), "reading_count"),
    "documents out of order": (_swap_document_numbers, "document_order"),
    "a reading whose title is not the index title": (_set(("agreement_readings", 0, "title"), "Other"), "document_identity"),
    "an upper-case document hash": (
        lambda d: d["agreement_readings"][0].update(pdf_sha256=d["agreement_readings"][0]["pdf_sha256"].upper()),
        "document_hash",
    ),
    "a document with no clauses": (_set(("agreement_readings", 0, "clauses"), []), "document_clauses"),
    "an unknown verification mode": (_set(("agreement_readings", 0, "clauses", 0, "verification"), "GUESSED"), "clause_verification"),
    "an unknown date role": (_set(("agreement_readings", 0, "clauses", 0, "date_role"), "EXPIRY"), "clause_date_role"),
    "an unknown date basis": (_set(("row_readings", "Moca", "date_basis"), "GUESSED"), "date_basis_vocabulary"),
    "an unknown scope": (_set(("row_readings", "Moca", "scope"), "SITE"), "scope_vocabulary"),
    "a part without sub-units": (_set(("row_readings", "Toa Baja", "sub_units"), []), "scope_sub_units"),
    "a whole facility with sub-units": (_set(("row_readings", "Moca", "sub_units"), ["Area A"]), "scope_sub_units"),
    "a caveat on a whole facility": (_whole_facility_with_caveat, "caveat_on_whole_facility"),
    "a caveat missing its tier": (_half_a_caveat, "caveat_incomplete"),
    "a caveat with an impossible confidence": (_set(("row_readings", "Toa Baja", "category_caveat_confidence_pct"), [90, 120]), "caveat_confidence"),
    "a caveat with a reversed band": (_set(("row_readings", "Toa Baja", "category_caveat_confidence_pct"), [85, 80]), "caveat_confidence"),
    "a ledger that is off by one": (_bump(("ledger", "epa_rows")), "ledger_mismatch"),
    "a ledger that claims to close when it does not": (_set(("ledger", "by_group", "conflict"), 5), "ledger_mismatch"),
    "a readings ledger that is off by one": (_bump(("readings_ledger", "clauses")), "readings_ledger_mismatch"),
    "a readings ledger with a missing key": (_drop(("readings_ledger", "by_scope")), "readings_ledger_shape"),
    "a citation to a paragraph that does not exist": (
        lambda d: _first_citation(d).update(paragraph="999.z"),
        "citation_unresolved",
    ),
    "a citation to another municipality's clause": (_cite_another_municipalitys_clause, "citation_other_municipality"),
    "a citation whose page disagrees with the clause": (lambda d: _first_citation(d).update(page=999), "citation_disagrees"),
    "a citation whose verification disagrees": (lambda d: _first_citation(d).update(verification="OCR"), "citation_disagrees"),
    "the sources in the wrong order": (lambda d: d["manifestations"].reverse(), "source_ids"),
    "a source over plain http": (_set(("manifestations", 0, "url"), "http://www.epa.gov/x.pdf"), "source_url"),
    "a source with a malformed hash": (_set(("manifestations", 1, "sha256"), "abc"), "source_hash"),
    "an unknown hypothesis tier": (_set(("reading_hypotheses", 0, "tier"), "T9"), "hypothesis_tier"),
    "a hypothesis with an impossible confidence": (_set(("reading_hypotheses", 0, "confidence_pct"), 155), "hypothesis_confidence"),
    "a hypothesis with no statement": (_set(("reading_hypotheses", 0, "statement"), " "), "hypothesis_statement"),
    "an unknown link tier": (_set(("reading_links", 0, "tier"), "T9"), "link_tier"),
    "no limits": (_set(("limits",), []), "limits_missing"),
    "a blank limit": (lambda d: d["limits"].append(" "), "limits_shape"),
}


@pytest.mark.parametrize("name", sorted(TAMPERED))
def test_a_tampered_document_is_refused_with_its_own_reason(name):
    mutate, code = TAMPERED[name]
    document = fresh()
    mutate(document)
    with pytest.raises(ClosureViewError) as caught:
        build_closure_view(document)
    assert caught.value.code == code


@pytest.mark.parametrize("name", ["comparison", "row_readings", "agreement_readings", "limits", "ledger"])
def test_a_missing_top_level_key_is_refused_not_crashed_on(name):
    document = fresh()
    del document[name]
    with pytest.raises(ClosureViewError) as caught:
        build_closure_view(document)
    assert caught.value.code == "malformed"


@pytest.mark.parametrize("value", [None, [], "text", 7, [COMMITTED]])
def test_anything_but_an_object_is_refused(value):
    with pytest.raises(ClosureViewError) as caught:
        build_closure_view(value)
    assert caught.value.code == "not_an_object"


def test_the_error_is_a_value_error_with_a_stable_code():
    error = ClosureViewError("row_count", "11 rows")
    assert isinstance(error, ValueError)
    assert error.code == "row_count"
    assert "row_count" in str(error)


# ── guards that no input can reach through build_closure_view ──────────────────────────────────
# Both "closes" checks are defence in depth: closure_ledger derives `closes` from sums that equal the
# row count by construction, and the readings ledger's `closes` is already forced true by the row-key,
# document-count and reading-count checks that run first. They are exercised directly so that deleting
# one is noticed, and so a later change to the ledger arithmetic cannot silently let an open ledger through.


def test_a_ledger_that_reports_itself_open_is_refused_even_when_it_matches_the_stored_one(monkeypatch):
    real = view_module.closure_ledger

    def open_ledger(comparison, documents):
        return {**real(comparison, documents), "closes": False}

    monkeypatch.setattr(view_module, "closure_ledger", open_ledger)
    document = fresh()
    document["ledger"] = {**document["ledger"], "closes": False}  # stored == recomputed, so only `closes` can object
    with pytest.raises(ClosureViewError) as caught:
        build_closure_view(document)
    assert caught.value.code == "ledger_open"


def test_a_readings_ledger_that_reports_itself_open_is_refused_even_when_it_matches_the_recount():
    document = fresh()
    document["agreement_readings"].pop()  # one reading fewer than the index lists: the arithmetic cannot close
    clauses = [clause for doc in document["agreement_readings"] for clause in doc["clauses"]]
    by_verification: dict[str, int] = {}
    for clause in clauses:
        by_verification[clause["verification"]] = by_verification.get(clause["verification"], 0) + 1
    document["readings_ledger"] = {
        **document["readings_ledger"],
        "documents_read": len(document["agreement_readings"]),
        "clauses": len(clauses),
        "clauses_by_verification": dict(sorted(by_verification.items())),
        "closes": False,
    }
    with pytest.raises(ClosureViewError) as caught:
        view_module._check_readings_ledger(document)
    assert caught.value.code == "readings_ledger_open"
    # and through the public function the same document is refused earlier, for its own reason
    with pytest.raises(ClosureViewError) as through_public:
        build_closure_view(document)
    assert through_public.value.code in {"reading_count", "document_count"}


def test_every_tamper_case_changes_the_committed_document():
    """Guards the harness: a mutation that left the document unchanged would pass the test above for free."""
    for name, (mutate, _code) in TAMPERED.items():
        document = fresh()
        mutate(document)
        assert document != COMMITTED, name


def test_the_dashboard_fixture_is_the_current_view():
    """The dashboard tests render this file. It must stay what the API serves for the committed data.

    If the closure document is regenerated, rewrite the fixture from the view:
    ``json.dumps(build_closure_view(document), indent=2, sort_keys=True, ensure_ascii=False) + "\\n"``
    """
    fixture = DATA.parents[1] / "dashboard" / "src" / "test" / "fixtures" / "solid-waste-closure-view.json"
    assert json.loads(fixture.read_text(encoding="utf-8")) == json.loads(json.dumps(build_closure_view(fresh())))
