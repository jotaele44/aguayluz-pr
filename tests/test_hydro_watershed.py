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
    OVERLAP_TYPES,
    POLYGON_OVERLAP_VERDICTS,
    POLYGON_SOURCES,
    SOURCE_SYSTEM,
    USGS_HUC_DIFFERS,
    USGS_HUC_VERDICTS,
    boundary_phrase,
    load_boundary_check,
    load_watershed_index,
    polygon_source,
    usgs_gauge_feature_id,
    usgs_huc_level,
    usgs_site_huc,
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
    listed_verdicts: Counter[tuple[str, str, str]] = Counter()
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
        if state == "AGREES":  # listed only because USGS's own HUC or the polygon's area says more
            # Raw distance > threshold; stored to 0.1 m, so ≥ (the threshold is on that grid).
            assert distance >= max(band, accuracy or 0)
            spans = row.get("overlap") not in (None, "one_huc10") or bool(row.get("outside_share"))
            assert row["usgs_verdict"] in ("retired_code", *USGS_HUC_DIFFERS) or spans
        verdict, level, to_usgs = row["usgs_verdict"], row["usgs_level"], row["usgs_distance_m"]
        assert verdict is None or verdict in USGS_HUC_VERDICTS
        assert (verdict is None) == (level is None)
        if verdict is not None:
            assert row["usgs_huc"] and level == usgs_huc_level(row["usgs_huc"])
            listed_verdicts[(row["feature_type"], f"huc{level}", verdict)] += 1
        assert (to_usgs is not None) == (verdict in USGS_HUC_DIFFERS)
        if verdict == "within_accuracy":
            assert to_usgs <= accuracy
        if verdict == "beyond_accuracy":
            assert to_usgs > accuracy
        if verdict == "no_accuracy":
            assert accuracy is None
        if level == 10 and verdict != "agrees":
            assert row["usgs_agrees"] == "neither"  # the HUC10-level cross-check says the same
    by_type = doc["counts"]["by_type"]
    total: Counter[str] = Counter()
    for kind, counts in by_type.items():
        assert counts["located"] == sum(v for k, v in counts.items() if k != "located")
        for state in BOUNDARY_STATES[1:]:  # every state but AGREES is listed row by row
            assert counts.get(state, 0) == listed[(kind, state)]
        total.update(counts)
    assert dict(total) == doc["counts"]["total"]
    # Every USGS-coded site has one verdict: the verdicts close against the cross-check, and
    # every verdict but agrees is listed row by row.
    verdicts, cross = doc["usgs_huc_verdicts"], doc["usgs_huc_crosscheck"]
    assert set(verdicts) == set(cross)
    for kind, v in verdicts.items():
        assert sum(v["huc10"].values()) == sum(n for k, n in cross[kind].items() if k.startswith("agrees_with_"))
        assert sum(v["huc8"].values()) + v["region_only"] == cross[kind]["huc8_only"]
        for level in ("huc10", "huc8"):
            for verdict in USGS_HUC_VERDICTS[1:]:
                assert v[level].get(verdict, 0) == listed_verdicts[(kind, level, verdict)]
    retired = doc["usgs_retired_codes"]
    assert sum(e["sites"] for e in retired) == sum(v[lv].get("retired_code", 0) for v in verdicts.values()
                                                   for lv in ("huc10", "huc8"))
    table = doc["sources"]["usgs_hydrologic_unit_codes"]
    assert table["evidence_tier"] == "T1" and table["matches_wbd_huc10_and_huc8"] is True
    assert table["codes_by_digits"]["10"] == len(doc["hausdorff_m_by_huc10"])


def test_the_committed_polygon_overlap_closes_and_every_row_agrees_with_its_shares():
    doc = json.loads((COMMITTED / BOUNDARY_CHECK_FILE).read_text())
    overlap, floor = doc["polygon_overlap"], doc["polygon_area_floor_m2"]
    assert set(overlap) == set(OVERLAP_TYPES) and floor == 0.01
    listed: Counter[tuple[str, str]] = Counter()
    for row in doc["rows"]:
        if "overlap" not in row:
            continue
        verdict, shares, own = row["overlap"], row["area_shares"], set(row["full_huc10s"])
        assert row["feature_type"] in OVERLAP_TYPES and row["polygon_source"] in POLYGON_SOURCES.values()
        assert verdict in POLYGON_OVERLAP_VERDICTS and row["area_m2"] > 0
        listed[(row["feature_type"], verdict)] += 1
        assert abs(sum(s for _, s in shares) + row["outside_share"] - 1) < 1e-3  # 4-dp shares
        assert [s for _, s in shares] == sorted((s for _, s in shares), reverse=True)
        if verdict == "one_huc10":
            assert len(shares) == 1 and shares[0][0] in own
        elif verdict == "outside_huc10s":
            assert shares == [] and row["outside_share"] == 1.0
        else:
            point_holds_most = shares[0][0] in own
            assert point_holds_most == (verdict == "spans_point_majority")
        if verdict.startswith("spans"):
            assert len(shares) >= 2 and row["outside_reach_m"] is not None
    for kind, o in overlap.items():
        assert o["polygon"] + o["point_only"] == doc["counts"]["by_type"][kind]["located"]
        assert sum(o["verdicts"].values()) == o["polygon"]
        for verdict in POLYGON_OVERLAP_VERDICTS[1:]:  # every verdict but one_huc10 is listed row by row
            assert o["verdicts"].get(verdict, 0) == listed[(kind, verdict)]
    for key in POLYGON_SOURCES.values():
        source = doc["sources"][key]
        assert source["evidence_tier"] == "T1" and source["polygons"] == source["claims"] == source["points_reproduced"]
        assert source["features_checked"] + source["claims_without_feature"] == source["polygons"]
        assert all(len(p["byte_sha256"]) == 64 for p in source["pages"])
    assert doc["sources"]["nhd_waterbodies"]["matches_surface_receipt"] is True
    receipt = json.loads((COMMITTED / "ingest_surface_receipt.json").read_text())
    pins = [m["byte_sha256"] for m in receipt["manifestations"] if m["source_key"] == "usgs_nhd_waterbodies"]
    assert [p["byte_sha256"] for p in doc["sources"]["nhd_waterbodies"]["pages"]] == pins
    polygon_features = sum(doc["sources"][k]["features_checked"] for k in POLYGON_SOURCES.values())
    assert polygon_features == sum(o["polygon"] for o in overlap.values())


def test_polygon_source_names_the_polygons_a_feature_was_placed_from():
    pond = {"feature_type": "waterbody", "lat": 18.0, "location_source": "usfws_nwi"}
    assert polygon_source(pond) == "nwi_waterbodies"
    assert polygon_source({**pond, "feature_type": "reservoir", "location_source": "usgs_nhd_waterbodies"}) == "nhd_waterbodies"
    assert polygon_source({**pond, "location_source": "usgs_gnis_names"}) is None  # placed from a point
    assert polygon_source({**pond, "lat": None}) is None  # not located
    assert polygon_source({**pond, "feature_type": "wetland"}) is None  # wetlands are never placed in a HUC10


def test_the_usgs_site_huc_is_read_from_the_claim_that_placed_the_site():
    feature = {"lat": 18.1, "lon": -66.1, "claim_ids": ["HCL_b", "HCL_a", "HCL_gone"]}
    claims = {
        "HCL_a": {"claim_id": "HCL_a", "lat": 18.2, "lon": -66.2, "attributes": {"hydrologic_unit_code": "21010004"}},
        "HCL_b": {"claim_id": "HCL_b", "lat": 18.1, "lon": -66.1, "attributes": {"hydrologic_unit_code": "210100050102"}},
    }
    assert usgs_site_huc(feature, claims) == "210100050102"  # the anchor claim, though not first by id
    claims["HCL_b"]["attributes"] = {"hydrologic_unit_code": None}
    assert usgs_site_huc(feature, claims) == "21010004"
    assert usgs_site_huc({"lat": None, "lon": None, "claim_ids": []}, claims) is None
    assert [usgs_huc_level(c) for c in ("210100050102", "2101000501", "21010005", "210100", "2101")] == [10, 10, 8, None, None]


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
