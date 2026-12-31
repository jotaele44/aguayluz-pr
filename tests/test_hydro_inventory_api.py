"""/hydro/* over the committed inventory, with reading files CONSTRUCTED per test."""
from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

pytest.importorskip("fastapi")
pytest.importorskip("httpx")

import server.backend.hydro_inventory_api as api  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from aguayluz import hydro_inventory as hi  # noqa: E402
from aguayluz import hydro_watershed as hw  # noqa: E402

REPO = Path(__file__).resolve().parent.parent
AGUIRRE = "WELL:USGS:175947066130601"


@pytest.fixture
def data_dir(tmp_path, monkeypatch):
    shutil.copytree(REPO / "data" / "hydro", tmp_path / "hydro")
    (tmp_path / "geo").mkdir()
    for name in ("pr_aquifers.geojson", "pr_watersheds.geojson"):  # the HUC10 check hashes the second
        shutil.copy(REPO / "data" / "geo" / name, tmp_path / "geo" / name)
    monkeypatch.setattr(api, "DATA_DIR", tmp_path)
    monkeypatch.setattr(api, "_STORE", hi.InventoryStore())
    return tmp_path


def client() -> TestClient:
    app = FastAPI()
    app.include_router(api.router)
    return TestClient(app)


def test_summary_states_scope_and_says_when_readings_are_absent(data_dir):
    body = client().get("/hydro/inventory/summary").json()
    assert body["scope"]["completeness_claimed"] is False
    assert body["phase_scope"]["feature_types_enumerated"] == list(hi.FEATURE_TYPES)
    assert body["monitoring"]["readings_present"] is False
    assert set(body["monitoring"]["wells_by_state"]) == {"READINGS_ABSENT_ON_SERVER"}
    assert body["coverage"]["well"]["features_upper"] == 7321
    assert {s["source_key"] for s in body["sources"]} >= {"usgs_monitoring_locations", "usgs_ha730_aquifers_pr"}


def test_monitoring_state_comes_from_the_reading_files_on_the_server(data_dir):
    rows = [{"site_no": "175947066130601", "metric": "groundwater_level", "observed_date": "2026-11-08"},
            {"site_no": "175934066364800", "metric": "groundwater_level", "observed_date": "2019-05-01"}]
    (data_dir / "groundwater_levels.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows))
    states = client().get("/hydro/inventory/summary").json()["monitoring"]["wells_by_state"]
    assert states.get("MONITORED_NOW", 0) >= 1 and states.get("HISTORICAL_ONLY", 0) >= 1
    assert "READINGS_ABSENT_ON_SERVER" not in states
    well = client().get(f"/hydro/features/{AGUIRRE}").json()["feature"]
    assert well["monitoring"] == {"state": "MONITORED_NOW", "last_observed_date": "2026-11-08"}


def test_aquifer_filter_separates_coded_wells_from_polygon_only_wells(data_dir):
    coded = client().get("/hydro/aquifer-wells", params={"aquifer": "AQ:USGS_AQFR:110SCPL"}).json()
    assert coded["wells"] == coded["authoritative"] == 145 and coded["polygon_only"] == 0
    polygon = client().get("/hydro/aquifer-wells", params={"aquifer": "AQ:HA730:114:main"}).json()
    assert polygon["wells"] == 0
    with_polygon = client().get("/hydro/aquifer-wells",
                                params={"aquifer": "AQ:HA730:114:main", "include_polygon": "true"}).json()
    assert with_polygon["polygon_only"] == with_polygon["wells"] > 1000
    assert "175947066130601" in with_polygon["site_nos"]


def test_feature_detail_returns_every_claim_link_and_conflict(data_dir):
    body = client().get(f"/hydro/features/{AGUIRRE}").json()
    assert {c["source_key"] for c in body["claims"]} == {"usgs_monitoring_locations", "wqp_wells"}
    assert {lk["to"] for lk in body["links"] if lk["link_type"] == "WELL_IN_AQUIFER"} >= {
        "AQ:USGS_AQFR:110SCPL", "AQ:HA730:114:main"}
    south = client().get("/hydro/features/AQ:HA730:114:main").json()
    assert any(c["attribute"] == "south_coast_aquifer_units" for c in south["conflicts"])


def test_lists_filter_and_page(data_dir):
    aquifers = client().get("/hydro/features", params={"type": "aquifer", "limit": 500}).json()
    assert aquifers["total"] == 159 and all(i["feature_type"] == "aquifer" for i in aquifers["items"])
    page = client().get("/hydro/features", params={"type": "well", "limit": 10, "offset": 20}).json()
    assert page["total"] == 7321 and len(page["items"]) == 10
    assert client().get("/hydro/features", params={"type": "volcano"}).status_code == 422
    assert client().get("/hydro/features/WELL:USGS:000").status_code == 404
    candidates = client().get("/hydro/candidates", params={"type": "well", "tier": "I4"}).json()
    assert candidates["total"] > 0 and all(c["adjudication_state"] == "CANDIDATE_NOT_IDENTITY" for c in candidates["items"])
    assert client().get("/hydro/conflicts").json()["total"] >= 4
    geo = client().get("/hydro/aquifers.geojson")
    assert geo.status_code == 200 and len(geo.json()["features"]) > 100


def test_the_router_is_mounted_on_the_app_ci_boots():
    app_module = pytest.importorskip("server.backend.app")
    paths = app_module.app.openapi()["paths"]
    assert "/hydro/inventory/summary" in paths and "/hydro/aquifer-wells" in paths


def test_aquifer_series_reads_the_server_readings(data_dir):
    # CONSTRUCTED: six Marches of history and one current March for three South Coast coded wells.
    body = client().get("/hydro/aquifer-series", params={"aquifer": "AQ:USGS_AQFR:110SCPL"}).json()
    assert body["readings_present"] is False and body["points"] == []
    sites = [m["site_no"] for m in body["members"]][:3]
    rows = []
    for site in sites:
        for year in range(2015, 2021):
            rows.append({"site_no": site, "metric": "groundwater_level", "parameter_code": "72019", "unit": "ft",
                         "value": 20.0, "observed_date": f"{year}-03-10", "provisional": False})
        rows.append({"site_no": site, "metric": "groundwater_level", "parameter_code": "72019", "unit": "ft",
                     "value": 23.0, "observed_date": "2026-03-10", "provisional": False})
    (data_dir / "usgs_field_measurements_readings.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows))
    body = client().get("/hydro/aquifer-series", params={"aquifer": "AQ:USGS_AQFR:110SCPL"}).json()
    assert body["readings_present"] is True and body["points"][-1] == {
        "month": "2026-03", "n": 3, "wells": sorted(sites), "median_ft": 3.0, "q1_ft": 3.0, "q3_ft": 3.0,
        "membership_changed": False}
    assert "not a water-table elevation" in body["limits"]
    assert client().get("/hydro/aquifer-series", params={"aquifer": "WELL:USGS:175947066130601"}).status_code == 404


PLANT = "PLANT:PRASA:WTP0000131CDM0701"
GAUGE = "GAUGE:USGS:50093083"


def test_summary_carries_the_committed_huc10_boundary_check(data_dir):
    check = client().get("/hydro/inventory/summary").json()["huc10_check"]
    assert check["current"] is True and all(i["matches_committed_file"] for i in check["inputs"])
    assert check["wbd"]["matches_surface_receipt"] is True
    assert check["wbd"]["byte_sha256"] == check["wbd"]["pinned_sha256"]
    assert "codes" not in check["accuracy_codes"]
    by_type, total = check["counts"]["by_type"], check["counts"]["total"]
    assert total["located"] == sum(c["located"] for c in by_type.values())
    for c in by_type.values():  # every placed feature has exactly one state
        assert c["located"] == sum(v for k, v in c.items() if k != "located")
    assert check["file"] == {"path": "data/hydro/huc10_boundary_check.json",
                             "byte_sha256": hw.file_sha256(data_dir / "hydro" / "huc10_boundary_check.json"),
                             "rows": check["file"]["rows"]}
    assert "never exposure" in check["statement"]


def test_feature_detail_carries_its_huc10_check(data_dir):
    plant = client().get(f"/hydro/features/{PLANT}").json()["huc10_check"]
    assert plant["state"] == "AGREES_NEAR_BOUNDARY" and plant["distance_m"] == 16.0
    assert plant["nearest_other_huc10"] == "2101000205" and plant["accuracy_m"] is None
    assert plant["current"] is True and plant["band_m"] >= 41.8
    gauge = client().get(f"/hydro/features/{GAUGE}").json()["huc10_check"]
    assert gauge["state"] == "DIFFERS_UNRESOLVED" and gauge["accuracy_code"] == "S"
    assert gauge["accuracy_description"] == "Accurate to + or - 1 sec."
    assert gauge["distance_m"] < gauge["accuracy_m"]
    # A placed feature the check does not list agrees at both resolutions and is clear of the band,
    # and the HUC10 USGS publishes for it names that placement.
    assert client().get(f"/hydro/features/{AGUIRRE}").json()["huc10_check"] == {
        "feature_id": AGUIRRE, "state": "AGREES", "band_m": plant["band_m"], "current": True,
        "generated_at": plant["generated_at"], "usgs_huc": "210100040411", "usgs_level": 10,
        "usgs_verdict": "agrees", "usgs_distance_m": None}


def test_features_the_inventory_does_not_place_carry_no_huc10_check(data_dir):
    assert client().get("/hydro/features/AQ:USGS_AQFR:110SCPL").json()["huc10_check"] is None
    assert client().get("/hydro/features/WELL:SDWIS:PR0003373:1312").json()["huc10_check"] is None


def test_summary_carries_the_usgs_huc_verdicts_and_the_code_table(data_dir):
    check = client().get("/hydro/inventory/summary").json()["huc10_check"]
    table = check["usgs_huc_codes"]
    assert table["evidence_tier"] == "T1" and table["matches_wbd_huc10_and_huc8"] is True
    assert table["url"].startswith("https://api.waterdata.usgs.gov/") and len(table["byte_sha256"]) == 64
    verdicts, cross = check["usgs_huc_verdicts"], check["usgs_huc_crosscheck"]
    for kind, v in verdicts.items():  # one verdict per coded site
        assert sum(v["huc10"].values()) + sum(v["huc8"].values()) + v["region_only"] == sum(cross[kind].values())
    assert {e["code"] for e in check["usgs_retired_codes"]} >= {"2101000601", "2101000602", "2101000603"}


def _usgs_total(check: dict, verdicts: tuple[str, ...], kind: str | None = None) -> int:
    return sum(v[level].get(name, 0) for k, v in check["usgs_huc_verdicts"].items() if kind in (None, k)
               for level in ("huc10", "huc8") for name in verdicts)


def test_usgs_huc_filter_lists_the_sites_behind_each_count(data_dir):
    check = client().get("/hydro/inventory/summary").json()["huc10_check"]
    for value in api.USGS_HUC_FILTERS:
        wanted = hw.USGS_HUC_DIFFERS if value == "differs" else (value,)
        body = client().get("/hydro/features", params={"usgs_huc": value, "limit": 10000}).json()
        assert body["total"] == _usgs_total(check, wanted) > 0 and body["huc10_check_current"] is True
        assert all(r["usgs_huc_check"]["usgs_verdict"] in wanted for r in body["items"])
    gauges = client().get("/hydro/features", params={"type": "gauge", "usgs_huc": "retired_code", "limit": 10000}).json()
    assert gauges["total"] == _usgs_total(check, ("retired_code",), "gauge")
    beyond = client().get("/hydro/features", params={"type": "well", "usgs_huc": "beyond_accuracy", "limit": 1}).json()
    found = beyond["items"][0]["usgs_huc_check"]
    assert found["usgs_distance_m"] > 0 and found["usgs_level"] in (8, 10) and found["usgs_huc"]
    assert "usgs_huc_check" not in client().get("/hydro/features", params={"type": "well", "limit": 1}).json()["items"][0]


def test_usgs_huc_filter_refuses_other_values_and_a_missing_check(data_dir):
    assert client().get("/hydro/features", params={"usgs_huc": "neither"}).status_code == 422
    (data_dir / "hydro" / "huc10_boundary_check.json").unlink()
    assert client().get("/hydro/features", params={"usgs_huc": "agrees"}).status_code == 422


def test_a_stale_check_lists_no_unlisted_site_as_agreeing(data_dir):
    geo = data_dir / "geo" / "pr_watersheds.geojson"
    geo.write_text(json.dumps(json.loads(geo.read_text())))
    body = client().get("/hydro/features", params={"usgs_huc": "agrees", "limit": 10000}).json()
    rows = json.loads((data_dir / "hydro" / "huc10_boundary_check.json").read_text())["rows"]
    assert body["huc10_check_current"] is False
    assert body["total"] == sum(1 for r in rows if r.get("usgs_verdict") == "agrees")
    retired = client().get("/hydro/features", params={"usgs_huc": "retired_code", "limit": 10000}).json()
    assert retired["total"] == sum(1 for r in rows if r.get("usgs_verdict") == "retired_code")  # rows keep theirs
    assert client().get(f"/hydro/features/{AGUIRRE}").json()["huc10_check"]["usgs_verdict"] is None


def test_a_changed_input_marks_the_check_stale(data_dir):
    geo = data_dir / "geo" / "pr_watersheds.geojson"
    geo.write_text(json.dumps(json.loads(geo.read_text())))  # same polygons, other bytes
    check = client().get("/hydro/inventory/summary").json()["huc10_check"]
    assert check["current"] is False
    assert [i["path"] for i in check["inputs"] if not i["matches_committed_file"]] == ["data/geo/pr_watersheds.geojson"]
    assert client().get(f"/hydro/features/{AGUIRRE}").json()["huc10_check"]["state"] == "NOT_CHECKED"
    plant = client().get(f"/hydro/features/{PLANT}").json()["huc10_check"]
    assert plant["state"] == "AGREES_NEAR_BOUNDARY" and plant["current"] is False


def test_no_committed_check_means_no_check(data_dir):
    (data_dir / "hydro" / "huc10_boundary_check.json").unlink()
    assert client().get("/hydro/inventory/summary").json()["huc10_check"] is None
    assert client().get(f"/hydro/features/{PLANT}").json()["huc10_check"] is None


INTAKE = "INTAKE:PRASA:WI0001386MCS0124"  # Toma La Plata Aibonito: placed, not listed by the check


def test_huc10_check_returns_each_named_features_verdict(data_dir):
    ids = [PLANT, INTAKE, GAUGE, "PLANT:PRASA:NOT_IN_INVENTORY", "AQ:USGS_AQFR:110SCPL"]
    body = client().get("/hydro/huc10-check", params={"ids": ",".join(ids + [PLANT])}).json()
    summary = client().get("/hydro/inventory/summary").json()["huc10_check"]
    assert body["check"] == {"path": "data/hydro/huc10_boundary_check.json",
                             "byte_sha256": summary["file"]["byte_sha256"], "generated_at": summary["generated_at"],
                             "band_m": summary["band_m"], "current": True}
    verdicts = body["verdicts"]
    assert list(verdicts) == ids  # in request order, each id once
    # The same verdict the feature detail carries.
    for fid in (PLANT, INTAKE, GAUGE):
        assert verdicts[fid] == client().get(f"/hydro/features/{fid}").json()["huc10_check"]
    assert verdicts[PLANT]["state"] == "AGREES_NEAR_BOUNDARY" and verdicts[PLANT]["distance_m"] == 16.0
    assert verdicts[INTAKE]["state"] == "AGREES"
    # Unknown to the inventory, or a type it does not place: no verdict.
    assert verdicts["PLANT:PRASA:NOT_IN_INVENTORY"] is None and verdicts["AQ:USGS_AQFR:110SCPL"] is None


def test_huc10_check_says_when_the_check_is_stale_or_absent(data_dir):
    geo = data_dir / "geo" / "pr_watersheds.geojson"
    geo.write_text(json.dumps(json.loads(geo.read_text())))  # same polygons, other bytes
    stale = client().get("/hydro/huc10-check", params={"ids": f"{PLANT},{INTAKE}"}).json()
    assert stale["check"]["current"] is False
    assert stale["verdicts"][INTAKE]["state"] == "NOT_CHECKED"
    assert stale["verdicts"][PLANT]["state"] == "AGREES_NEAR_BOUNDARY" and stale["verdicts"][PLANT]["current"] is False
    (data_dir / "hydro" / "huc10_boundary_check.json").unlink()
    assert client().get("/hydro/huc10-check", params={"ids": PLANT}).json() == {"check": None, "verdicts": {PLANT: None}}


def test_huc10_check_takes_one_to_a_hundred_ids(data_dir):
    assert client().get("/hydro/huc10-check").status_code == 422
    assert client().get("/hydro/huc10-check", params={"ids": " , "}).status_code == 422
    many = ",".join(f"PLANT:X:{n}" for n in range(api.HUC10_CHECK_MAX_IDS + 1))
    assert client().get("/hydro/huc10-check", params={"ids": many}).status_code == 422
    most = ",".join(f"PLANT:X:{n}" for n in range(api.HUC10_CHECK_MAX_IDS))
    assert len(client().get("/hydro/huc10-check", params={"ids": most}).json()["verdicts"]) == api.HUC10_CHECK_MAX_IDS


SPANNING = "WATERBODY:NHD:26388753"  # DIFFERS_UNRESOLVED by its point; 99.93 % of its area in the full-resolution HUC10


def _overlap_total(check: dict, verdicts: tuple[str, ...]) -> int:
    return sum(o["verdicts"].get(v, 0) for o in check["polygon_overlap"].values() for v in verdicts)


def _unlisted_polygon_feature(data_dir) -> dict:
    listed = {r["feature_id"] for r in json.loads((data_dir / "hydro" / "huc10_boundary_check.json").read_text())["rows"]}
    rows = hi.read_jsonl(data_dir / "hydro" / "features_waterbody.jsonl")
    return next(f for f in rows if hw.polygon_source(f) and f["feature_id"] not in listed)


def test_summary_carries_the_polygon_overlap_and_its_frozen_sources(data_dir):
    check = client().get("/hydro/inventory/summary").json()["huc10_check"]
    overlap, by_type = check["polygon_overlap"], check["counts"]["by_type"]
    assert set(overlap) == set(hw.OVERLAP_TYPES) and check["polygon_area_floor_m2"] == 0.01
    for kind, o in overlap.items():  # every located waterbody and reservoir is a polygon or a point
        assert o["polygon"] + o["point_only"] == by_type[kind]["located"]
        assert sum(o["verdicts"].values()) == o["polygon"]
    nhd, nwi = check["polygon_sources"]["nhd_waterbodies"], check["polygon_sources"]["nwi_waterbodies"]
    assert nhd["matches_surface_receipt"] is True and nhd["evidence_tier"] == nwi["evidence_tier"] == "T1"
    assert nwi["where"].startswith("WETLAND_TYPE IN (") and nwi["points_reproduced"] == nwi["claims"]
    assert nhd["features_checked"] + nwi["features_checked"] == sum(o["polygon"] for o in overlap.values())


def test_overlap_filter_lists_the_features_behind_each_count(data_dir):
    check = client().get("/hydro/inventory/summary").json()["huc10_check"]
    for value in api.OVERLAP_FILTERS:
        wanted = api.OVERLAP_SPANS if value == "spans" else (value,)
        body = client().get("/hydro/features", params={"overlap": value, "limit": 10000}).json()
        assert body["total"] == _overlap_total(check, wanted) and body["huc10_check_current"] is True
        assert all(r["overlap_check"]["overlap"] in wanted for r in body["items"])
        assert all(r["feature_type"] in hw.OVERLAP_TYPES for r in body["items"])
    assert _overlap_total(check, api.OVERLAP_SPANS) > 0 and _overlap_total(check, ("one_huc10",)) > 0
    spans = client().get("/hydro/features", params={"type": "reservoir", "overlap": "spans", "limit": 10000}).json()
    assert spans["total"] == check["polygon_overlap"]["reservoir"]["verdicts"].get("spans_point_majority", 0) + \
        check["polygon_overlap"]["reservoir"]["verdicts"].get("spans_point_minority", 0)
    found = spans["items"][0]["overlap_check"]
    assert len(found["area_shares"]) >= 2 and found["outside_reach_m"] is not None
    assert "overlap_check" not in client().get("/hydro/features", params={"type": "waterbody", "limit": 1}).json()["items"][0]


def test_feature_detail_carries_its_polygon_overlap(data_dir):
    spanning = client().get(f"/hydro/features/{SPANNING}").json()["huc10_check"]
    assert spanning["state"] == "DIFFERS_UNRESOLVED"  # the area is evidence; the state stays point-based
    assert spanning["overlap"] == "spans_point_majority" and spanning["polygon_source"] == "nhd_waterbodies"
    assert spanning["area_shares"] == [["2101000401", 0.9993], ["2101000406", 0.0007]]
    assert spanning["full_huc10s"] == ["2101000401"] and spanning["outside_reach_m"] < spanning["band_m"]
    unlisted = _unlisted_polygon_feature(data_dir)
    verdict = client().get(f"/hydro/features/{unlisted['feature_id']}").json()["huc10_check"]
    assert verdict["state"] == "AGREES" and verdict["overlap"] == "one_huc10" and verdict["area_shares"] is None
    assert verdict["polygon_source"] == hw.polygon_source(unlisted)
    point_only = next(f for f in hi.read_jsonl(data_dir / "hydro" / "features_reservoir.jsonl")
                      if f.get("lat") is not None and hw.polygon_source(f) is None)
    assert "overlap" not in client().get(f"/hydro/features/{point_only['feature_id']}").json()["huc10_check"]


def test_overlap_filter_refuses_other_values_and_a_missing_check(data_dir):
    assert client().get("/hydro/features", params={"overlap": "partial"}).status_code == 422
    (data_dir / "hydro" / "huc10_boundary_check.json").unlink()
    assert client().get("/hydro/features", params={"overlap": "spans"}).status_code == 422


def test_a_stale_check_reads_no_unlisted_polygon_as_wholly_in_one_huc10(data_dir):
    geo = data_dir / "geo" / "pr_watersheds.geojson"
    geo.write_text(json.dumps(json.loads(geo.read_text())))
    rows = json.loads((data_dir / "hydro" / "huc10_boundary_check.json").read_text())["rows"]
    body = client().get("/hydro/features", params={"overlap": "one_huc10", "limit": 10000}).json()
    assert body["huc10_check_current"] is False
    assert body["total"] == sum(1 for r in rows if r.get("overlap") == "one_huc10")
    spans = client().get("/hydro/features", params={"overlap": "spans", "limit": 10000}).json()
    assert spans["total"] == sum(1 for r in rows if r.get("overlap") in api.OVERLAP_SPANS) > 0  # rows keep theirs
    unlisted = _unlisted_polygon_feature(data_dir)
    assert client().get(f"/hydro/features/{unlisted['feature_id']}").json()["huc10_check"]["overlap"] is None
