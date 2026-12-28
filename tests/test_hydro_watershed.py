"""src/aguayluz/hydro_watershed.py — the HUC10 index and the hashed inventory loader.

Rows are copied from ``data/hydro/`` via ``tests/fixtures/usgs_river_rise/hydro/``
(gauges 50111315 and 50043000; PRASA intakes and a plant; one unlocated SDWIS intake).
"""
from __future__ import annotations

import hashlib
import json
import math
import shutil
from collections import Counter
from pathlib import Path

import pytest

from aguayluz import hydro_inventory as hi
from aguayluz.hydro_watershed import (
    BOUNDARY_CHECK_FILE,
    BOUNDARY_CHECK_SCHEMA,
    BOUNDARY_STATES,
    INVENTORY_FILES,
    NOT_CHECKED,
    SOURCE_SYSTEM,
    boundary_phrase,
    load_boundary_check,
    load_watershed_index,
    usgs_gauge_feature_id,
)

REPO = Path(__file__).resolve().parents[1]
HYDRO = REPO / "tests" / "fixtures" / "usgs_river_rise" / "hydro"


def test_inventory_file_names_match_the_inventory_module():
    assert {t: hi.FEATURES_FILE.format(t) for t in ("gauge", "intake", "treatment_plant")} == INVENTORY_FILES
    assert SOURCE_SYSTEM == "Hydro feature inventory (data/hydro)"


def test_loader_indexes_located_facilities_by_huc10_and_hashes_the_bytes_it_read():
    inputs = load_watershed_index(HYDRO)
    assert inputs is not None
    huc10, facilities = inputs.index.resolve("50111315")
    assert huc10 == "2101000403"
    assert [(f.feature_id, f.feature_type, f.name) for f in facilities] == [
        ("INTAKE:PRASA:WI0000003AAA0701", "intake", "El Guineo (Aceitunas)"),
        ("INTAKE:PRASA:WI0000981MCS1209", "intake", "Toa Vaca"),
        ("PLANT:PRASA:WTP0000004CDM0701", "treatment_plant", "Villalba (Toa Vaca)"),
    ]
    # The unlocated SDWIS intake has no HUC10 and is in no watershed.
    assert all("SDWIS" not in f.feature_id for shed in inputs.index.facilities_by_huc10.values() for f in shed)
    assert inputs.index.resolve("50043000")[0] == "2101000507"
    for feature_type, name in INVENTORY_FILES.items():
        file = inputs.files[feature_type]
        payload = (HYDRO / name).read_bytes()
        assert file.path == HYDRO / name
        assert file.byte_sha256 == hashlib.sha256(payload).hexdigest()
        assert file.payload == payload
        assert file.rows == len([line for line in payload.decode().splitlines() if line.strip()])


def test_an_unknown_site_resolves_to_nothing():
    inputs = load_watershed_index(HYDRO)
    assert inputs is not None and inputs.index.resolve("00000000") == (None, ())


def test_no_gauge_file_means_no_index(tmp_path):
    shutil.copy(HYDRO / "features_intake.jsonl", tmp_path / "features_intake.jsonl")
    assert load_watershed_index(tmp_path) is None


def test_a_missing_facility_file_counts_as_empty(tmp_path):
    shutil.copy(HYDRO / "features_gauge.jsonl", tmp_path / "features_gauge.jsonl")
    shutil.copy(HYDRO / "features_intake.jsonl", tmp_path / "features_intake.jsonl")
    inputs = load_watershed_index(tmp_path)
    assert inputs is not None
    plants = inputs.files["treatment_plant"]
    assert (plants.rows, plants.byte_sha256) == (0, hashlib.sha256(b"").hexdigest())
    assert [f.feature_type for f in inputs.index.resolve("50111315")[1]] == ["intake", "intake"]


# --------------------------------------------- full-resolution HUC10 boundary check

COMMITTED = REPO / "data" / "hydro"


def test_gauge_feature_ids_follow_the_usgs_site_convention():
    rows = hi.read_jsonl(COMMITTED / INVENTORY_FILES["gauge"])
    sited = [r for r in rows if r.get("site_no")]
    assert sited and all(r["feature_id"] == usgs_gauge_feature_id(str(r["site_no"])) for r in sited)


def test_the_committed_boundary_check_is_internally_consistent():
    doc = json.loads((COMMITTED / BOUNDARY_CHECK_FILE).read_text())
    assert doc["schema_version"] == BOUNDARY_CHECK_SCHEMA
    band = doc["band_m"]
    # The band is the largest simplified-vs-full Hausdorff distance, rounded up to 0.1 m.
    assert band == math.ceil(max(doc["hausdorff_m_by_huc10"].values()) * 10) / 10
    listed: Counter[tuple[str, str]] = Counter()
    for row in doc["rows"]:
        state, distance, accuracy = row["state"], row["distance_m"], row["accuracy_m"]
        assert state in BOUNDARY_STATES
        listed[(row["feature_type"], state)] += 1
        if state.startswith("DIFFERS"):
            assert distance <= band  # the Hausdorff bound: a difference lies inside the band
            settled = accuracy is not None and accuracy < distance
            assert settled == (state == "DIFFERS_SETTLED")
        if state == "AGREES_NEAR_BOUNDARY":
            assert distance <= max(band, accuracy or 0)
        if state == "AGREES":  # listed only because USGS's own HUC disagrees with both
            # Raw distance > threshold; stored to 0.1 m, so ≥ (the threshold is on that grid).
            assert distance >= max(band, accuracy or 0) and row["usgs_agrees"] == "neither"
    by_type = doc["counts"]["by_type"]
    total: Counter[str] = Counter()
    for kind, counts in by_type.items():
        assert counts["located"] == sum(v for k, v in counts.items() if k != "located")
        for state in BOUNDARY_STATES[1:]:  # every state but AGREES is listed row by row
            assert counts.get(state, 0) == listed[(kind, state)]
        total.update(counts)
    assert dict(total) == doc["counts"]["total"]


def _hydro_with_check(tmp_path: Path, rows: list[dict], **header: object) -> Path:
    hydro = tmp_path / "hydro"
    shutil.copytree(HYDRO, hydro)
    inputs = [{"path": f"data/hydro/{name}", "byte_sha256": hashlib.sha256((hydro / name).read_bytes()).hexdigest()}
              for name in INVENTORY_FILES.values()]
    doc = {"schema_version": BOUNDARY_CHECK_SCHEMA, "band_m": 41.9, **header, "inputs": inputs, "rows": rows}
    (hydro / BOUNDARY_CHECK_FILE).write_text(json.dumps(doc))
    return hydro


# CONSTRUCTED verdict for a fixture plant (the committed check lists none of them).
NEAR = {"feature_id": "PLANT:PRASA:WTP0000004CDM0701", "state": "AGREES_NEAR_BOUNDARY", "distance_m": 12.5}


def test_a_current_check_lists_its_rows_and_reads_unlisted_features_as_agrees(tmp_path):
    hydro = _hydro_with_check(tmp_path, [NEAR])
    check = load_boundary_check(hydro)
    assert check is not None and check.current and check.band_m == 41.9
    assert check.boundary(NEAR["feature_id"]) == NEAR
    assert check.boundary("GAUGE:USGS:50111315") == {"feature_id": "GAUGE:USGS:50111315", "state": "AGREES"}
    assert check.file.byte_sha256 == hashlib.sha256((hydro / BOUNDARY_CHECK_FILE).read_bytes()).hexdigest()
    assert load_watershed_index(hydro).boundary == check


def test_a_changed_or_missing_input_makes_the_check_stale(tmp_path):
    hydro = _hydro_with_check(tmp_path, [NEAR])
    (hydro / "features_intake.jsonl").write_bytes((hydro / "features_intake.jsonl").read_bytes() + b"\n")
    (hydro / "features_treatment_plant.jsonl").unlink()
    check = load_boundary_check(hydro)
    assert not check.current
    assert {i["path"]: i["matches_committed_file"] for i in check.inputs} == {
        "data/hydro/features_gauge.jsonl": True, "data/hydro/features_intake.jsonl": False,
        "data/hydro/features_treatment_plant.jsonl": None}
    # An unlisted feature may be new to the inventory now; a listed row is still what was found.
    assert check.boundary("GAUGE:USGS:50111315")["state"] == NOT_CHECKED
    assert check.boundary(NEAR["feature_id"]) == NEAR


def test_no_check_or_another_schema(tmp_path):
    assert load_boundary_check(HYDRO) is None and load_watershed_index(HYDRO).boundary is None
    hydro = _hydro_with_check(tmp_path, [], schema_version="aguayluz.hydro-huc10-boundary-check/v0")
    with pytest.raises(ValueError, match="expected aguayluz.hydro-huc10-boundary-check/v1"):
        load_boundary_check(hydro)


def test_boundary_phrase_words_a_verdict_with_or_without_a_distance():
    # Laguna Chiquita's gauge, as the committed check records it.
    near = {"feature_id": "GAUGE:USGS:50011111", "state": "AGREES_NEAR_BOUNDARY", "distance_m": 10.9,
            "nearest_other_huc10": "2101000404", "accuracy_m": 30.9}
    assert boundary_phrase(near, 41.9) == "AGREES_NEAR_BOUNDARY, 10.9 m from HUC10 2101000404, coordinates ±30.9 m"
    assert boundary_phrase({**near, "accuracy_m": None}, 41.9) == "AGREES_NEAR_BOUNDARY, 10.9 m from HUC10 2101000404"
    # An unlisted feature carries no distance: the check found it farther than the band.
    assert boundary_phrase({"feature_id": "X", "state": "AGREES"}, 41.9) == "farther than 41.9 m from another HUC10"
