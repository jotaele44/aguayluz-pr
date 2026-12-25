"""Real GET routes with committed data, 29 HUC10s and 22 fixed-source denominators."""
from __future__ import annotations

import json
from collections import Counter
from hashlib import sha256
from pathlib import Path
from struct import pack

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")
from server.backend import gis_workspace_api as api
from server.backend import main as legacy
from server.backend.app import app
from starlette.testclient import TestClient

from aguayluz import gis_workspace as gw
from aguayluz import gis_workspace_watershed as ws
from aguayluz import hydro_inventory as hi

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
LIST = "/gis-workspace/watersheds"


@pytest.fixture(scope="module")
def client():
    legacy._ensure_data()
    legacy._load_data()
    with TestClient(app) as c:
        yield c


def test_list_invalid_identity_and_exact_source_ledger_all_29(client, monkeypatch):
    monkeypatch.setattr(legacy, "_live_event_path", DATA / "no_live_outages.jsonl")
    listing = client.get(LIST)
    assert listing.status_code == 200
    assert listing.headers["cache-control"] == "no-store"
    document = listing.json()
    assert len(document["watersheds"]) == 29
    assert document["source_denominator"] == 22
    assert document["watershed_input"]["byte_sha256"] == sha256((DATA / "geo/pr_watersheds.geojson").read_bytes()).hexdigest()
    assert client.get(LIST + "/2101999999").status_code == 404
    def records(path):
        return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    expected = {"utility_assets": len(records(DATA / "utility_assets.jsonl"))}
    raw_alerts = records(DATA / "alert_events.jsonl")
    expected["alerts_without_seed"] = sum(not gw.is_placeholder_alert(r) for r in raw_alerts)
    expected.update({source: len(records(DATA / (source + ".jsonl"))) for source in ("service_events", "aee_incidents")})
    # Independently compute point bindings from exact source-file records; never
    # print coordinates, row IDs, or records. Only admitted response rows are checked.
    source_points = {
        "utility_assets": {r["asset_id"]: gw.point_of(r) for r in records(DATA / "utility_assets.jsonl")},
        "alerts_without_seed": {r["alert_id"]: gw.point_of(r, "longitude", "latitude") for r in raw_alerts},
        **{f"inventory_{kind}": {
            r["feature_id"]: gw.point_of(r) for r in records(DATA / "hydro" / f"features_{kind}.jsonl")
        } for kind in ("dam", "spring", "gauge")},
    }
    for path in (DATA / "hydro").glob("features_*.jsonl"):
        for row in records(path):
            if row.get("feature_type") != "watershed":
                key = "inventory_" + row["feature_type"]
                expected[key] = expected.get(key, 0) + 1
    assert len(expected) == 22
    shapes = json.loads((DATA / "geo/pr_watersheds.geojson").read_text())["features"]
    index = hi.PolygonIndex(f for f in shapes if f["properties"]["level"] == "huc10")
    mona = 0
    for row in raw_alerts:
        point = gw.point_of(row, "longitude", "latitude")
        if (not gw.is_placeholder_alert(row) and gw.placement_of(row, "alert") == gw.STAND_IN
                and row.get("municipalities") == ["Mayagüez"] and point
                and any(f["id"] == "HUC10:2101000701" for f in index.containing(*point))):
            mona += 1
    lookups = Counter()
    totals = {}
    all_ids: dict[str, Counter] = {}
    # No test output contains protected IDs or coordinates.
    for shed in document["watersheds"]:
        response = client.get(LIST + "/" + shed["id"])
        assert response.status_code == 200
        result = response.json()
        assert result["watershed"]["id"] == shed["id"]
        assert result["source_count"] == 22
        assert result["source_totals_are_not_additive"]
        assert result["class_registry"]["byte_sha256"] == sha256((ROOT / "config/gis_workspace_watershed_classes.json").read_bytes()).hexdigest()
        assert result["boundary_check"]["current"] is True
        assert result["boundary_check"]["total_verdicts"]["DIFFERS_UNRESOLVED"] >= 0
        for source in result["sources"]:
            key = source["source"]
            assert source["ledger"]["delta"] == 0
            assert source["ledger"]["source"] == expected[key]
            if key not in totals:
                for receipt in source["inputs"]:
                    assert receipt["byte_sha256"] == sha256((ROOT / receipt["path"]).read_bytes()).hexdigest()
            assert sum(source["counts"].values()) == source["ledger"]["source"]
            totals[key] = source["counts"]
            if key.startswith("inventory_") and key.removeprefix("inventory_") in ws.PROTECTED_INVENTORY:
                assert source["status"] == "withheld" and source["inside"] is None
            if source["inside"] is not None:
                inside = source["inside"]
                assert inside["count"] == len(inside["records"])
                assert sum(inside["source_categories"].values()) == inside["count"]
                assert inside["class_status"] == "ready"
                assert sum(sum(values.values()) for values in inside["class_counts"].values()) == inside["count"]
                for row in inside["records"]:
                    assert set(row) <= {"record_id", "record_type", "layer_id", "class_input", "source_category", "also_in", "boundary_state", "class_id", "point_sha256"}
                    assert row["class_id"] in inside["class_counts"][row["layer_id"]]
                    if row["layer_id"] in ws.POINT_FILTER_LAYERS:
                        assert len(row["point_sha256"]) == 64
                        assert all(c in "0123456789abcdef" for c in row["point_sha256"])
                        point = source_points[key][row["record_id"]]
                        assert point is not None and row["point_sha256"] == sha256(pack(">dd", *point)).hexdigest()
                    else:
                        assert "point_sha256" not in row
                    assert row.get("boundary_state") not in ("DIFFERS_UNRESOLVED", "FULL_ONLY", "NOT_CHECKED")
                    assert row["layer_id"] not in {"tanks", "pump_stations", "wells", "intakes", "treatment_plants", "wastewater_plants"}
                    if row["record_type"] == "asset":
                        assert row["class_input"].get("asset_subtype") not in ws.FACILITY_SUBTYPES
                    all_ids.setdefault(key, Counter())[row["record_id"]] += 1
                lookups[key] += inside["count"]
            if shed["id"] == "HUC10:2101000701" and key == "alerts_without_seed":
                # Historical stand-ins are counted only as excluded diagnostic, never as inside.
                assert source["mona_monito_approximate_alerts_excluded"] == mona
    for key, counts in totals.items():
        ids = all_ids.get(key, Counter())
        assert sum(n == 1 for n in ids.values()) == counts["in_one"]
        assert sum(n > 1 for n in ids.values()) == counts["in_two"]
        assert lookups[key] == sum(ids.values())


def test_stale_served_bytes_rejected_without_reading_other_version(tmp_path, monkeypatch):
    path = tmp_path / "utility_assets.jsonl"
    earlier = [{"asset_id": "example"}]
    path.write_text(json.dumps({"asset_id": "different"}) + "\n")
    monkeypatch.setattr(legacy, "DATA", tmp_path)
    with pytest.raises(api._NoData):
        api._watershed_corpus(path, earlier)


def test_missing_polygon_file_is_unavailable_not_empty(client, monkeypatch, tmp_path):
    monkeypatch.setattr(api.hydro_inventory_api, "DATA_DIR", tmp_path)
    assert client.get(LIST).status_code == 503
    assert client.get(LIST + "/2101000701").status_code == 503


def test_stale_boundary_answer_has_no_stored_inside(client, monkeypatch):
    monkeypatch.setattr(api, "_watershed_boundary", lambda: (None, {"current": False}))
    result = client.get(LIST + "/2101000701")
    assert result.status_code == 200
    doc = result.json()
    assert doc["boundary_check"]["current"] is False
    for row in doc["sources"]:
        if row["method"] == "stored_huc10":
            assert row["inside"] is None
            assert row["status"] in ("unresolved", "withheld", "unavailable")


def test_missing_or_malformed_shared_class_artifact_is_unavailable(tmp_path, monkeypatch):
    monkeypatch.setattr(api, "CONFIG_PATH", tmp_path / "gis_workspace_layers.json")
    assert api._watershed_classes() == (None, None)
    path = tmp_path / "gis_workspace_watershed_classes.json"
    path.write_text('{"contract_version":"aguayluz.gis-workspace-classes/1.0","sets":{},"layer_sets":{}}')
    assert api._watershed_classes() == (None, None)
