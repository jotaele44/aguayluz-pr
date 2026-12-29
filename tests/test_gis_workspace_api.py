"""GET /gis-workspace/manifest and GET, POST /gis-workspace/preferences on the served app.

The numbers of the manifest are counted again here from the raw files, without the server's own
functions. None is pinned: scheduled refreshes rewrite the data several times a day.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import math
import os
import subprocess
import sys
import traceback
from collections import Counter
from collections.abc import Callable, Iterable, Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from functools import cache
from pathlib import Path
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

pytest.importorskip("fastapi")
pytest.importorskip("httpx")
jsonschema = pytest.importorskip("jsonschema")

import server.backend.app as backend  # noqa: E402
from desktop import config as desktop_config  # noqa: E402
from server.backend import drought_ops_api, gis_wiring, hydro_inventory_api, hydromet_api  # noqa: E402
from server.backend import gis_workspace_api as api  # noqa: E402
from server.backend import main as legacy  # noqa: E402
from starlette.testclient import TestClient  # noqa: E402

from aguayluz import gis_workspace as gw  # noqa: E402
from aguayluz import hydro_inventory as hi  # noqa: E402

DATA = ROOT / "data"
MANIFEST = "/gis-workspace/manifest"
PREFERENCES = "/gis-workspace/preferences"
CONFIG = json.loads((ROOT / "config" / "gis_workspace_layers.json").read_text(encoding="utf-8"))

NEVER_MISSING = (
    "producer_repo", "dataset_id", "layer_id", "layer_version", "group_id", "source_authority", "geometry_types", "crs", "bbox",
    "feature_count", "located_count", "placement_counts", "data_available", "access_class", "sensitivity_class", "evidence_class",
    "identity_semantics", "applicable_modes", "certification_state",
)
INFRASTRUCTURE = {
    "waterworks", "reservoir", "pumping_station", "treatment", "irrigation_canal", "canal_feature", "canal_system",
    "conduit_alignment", "intake_outfall", "historic_aqueduct", "historic_waterworks",
}
POINT_LAYERS = {
    "tanks": "tank", "pump_stations": "pump_station", "wells": "well", "springs": "spring", "intakes": "intake",
    "treatment_plants": "treatment_plant", "wastewater_plants": "wastewater_plant", "dams": "dam", "inventory_gauges": "gauge",
}
ASSET_LAYERS = {"water_infrastructure", "water_monitoring_sites", "wastewater_assets", "power_assets", "other_assets"}


@pytest.fixture(scope="module")
def client() -> Iterator[TestClient]:
    # Tests of main.py empty its file cache and leave its lists loaded. A server that has started holds both.
    legacy._ensure_data()
    legacy._load_data()
    with TestClient(backend.app) as c:
        yield c


@pytest.fixture(scope="module")
def manifest(client: TestClient) -> dict[str, Any]:
    with pytest.MonkeyPatch.context() as patch:
        # The outages of the last hour come and go while the tests run; they have a test of their own.
        patch.setattr(legacy, "_live_event_path", DATA / "no_live_outages.jsonl")
        response = client.get(MANIFEST)
    assert response.status_code == 200
    return response.json()


@pytest.fixture(scope="module")
def layers(manifest: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return _by_id(manifest)


def _by_id(manifest: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {layer["layer_id"]: layer for layer in manifest["layers"]}


def _subject(layers: dict[str, dict[str, Any]], subject_id: str) -> dict[str, Any]:
    return next(subject for subject in layers["municipio_status"]["subjects"] if subject["subject_id"] == subject_id)


# --- The raw files -----------------------------------------------------------------------------------


@cache
def _rows(name: str) -> list[dict[str, Any]]:
    return [json.loads(line) for line in (DATA / name).read_text(encoding="utf-8").splitlines() if line.strip()]


@cache
def _features(name: str) -> list[dict[str, Any]]:
    files = sorted((DATA / "geo").glob(name))
    assert files, name
    return [feature for path in files for feature in json.loads(path.read_text(encoding="utf-8"))["features"]]


def _placed(row: dict[str, Any], lon: str = "lon", lat: str = "lat") -> bool:
    return row.get(lon) is not None and row.get(lat) is not None


def _box(points: Iterable[tuple[float, float]]) -> list[float]:
    xs, ys = zip(*points, strict=True)
    return [min(xs), min(ys), max(xs), max(ys)]


def _corners(coordinates: Any) -> Iterator[tuple[float, float]]:
    if isinstance(coordinates[0], (int, float)):
        yield coordinates[0], coordinates[1]
    else:
        for part in coordinates:
            yield from _corners(part)


def _box_of(features: list[dict[str, Any]]) -> list[float]:
    return _box(point for feature in features for point in _corners(feature["geometry"]["coordinates"]))


def _counts(layer: dict[str, Any]) -> tuple[int, int, int, int]:
    placed = layer["placement_counts"]
    return layer["feature_count"], layer["located_count"], placed["own_location"], placed["stand_in"]


def _instant(value: Any) -> datetime | None:
    """A time of the data, or None for what is none. A day alone begins in Puerto Rico, four hours behind UTC."""
    text = str(value)
    try:
        moment = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    if moment.year == 1:  # NWPS writes it for a gauge without a reading.
        return None
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone(timedelta(hours=-4)) if len(text) == 10 else timezone.utc)


def _first_and_last(times: Iterable[Any]) -> dict[str, datetime] | None:
    moments = [moment for moment in map(_instant, times) if moment]
    return {"from": min(moments), "to": max(moments)} if moments else None


def _covered(document: dict[str, Any]) -> dict[str, datetime | None] | None:
    extent = document["temporal_extent"]
    return extent and {side: _instant(time) for side, time in extent.items()}


# --- The document ----------------------------------------------------------------------------------------


def test_every_layer_has_the_agreed_fields(manifest: dict[str, Any], layers: dict[str, dict[str, Any]]):
    assert manifest["contract_version"] == "gis-workspace-manifest/1.0"
    assert (manifest["producer_repo"], manifest["certification_state"]) == ("aguayluz-pr", "OPEN")
    assert list(layers) == [layer["layer_id"] for layer in CONFIG["layers"]]
    for layer_id, layer in layers.items():
        assert set(NEVER_MISSING) <= set(layer), layer_id
        assert layer["source_url"] or layer["provenance"], layer_id
        assert layer["provenance"][0]["kind"] == "data" or not layer["data_available"], layer_id
        assert layer["requires_network"] is False, layer_id
        numbers = {"feature_count", "located_count", "bbox"}
        if layer["data_available"]:
            assert layer["unavailable_reason"] is None, layer_id
            # A layer without a single located record has no extent.
            known = set(NEVER_MISSING) - (set() if layer["located_count"] else {"bbox"})
            assert all(layer[name] is not None for name in known), layer_id
            assert 0 <= layer["located_count"] <= layer["feature_count"], layer_id
            assert sum(layer["placement_counts"].values()) == layer["located_count"], layer_id
        else:
            assert layer["unavailable_reason"], layer_id
            assert {layer[name] for name in numbers} == {None}, layer_id
            assert set(layer["placement_counts"].values()) == {None}, layer_id


def _unknown(value: Any) -> bool:
    return any(_unknown(v) for v in value.values()) if isinstance(value, dict) else value in (None, "UNKNOWN")


def test_every_unknown_value_is_named_and_no_known_one(manifest: dict[str, Any], layers: dict[str, dict[str, Any]]):
    catalog = {entry["layer_id"]: entry for entry in gis_wiring.gis_catalog()["layers"]}
    documents = [*manifest["layers"], *layers["municipio_status"]["subjects"], *manifest["context_sources"]]
    for document in documents:
        unknown = {name for name, value in document.items() if name != "unavailable_reason" and _unknown(value)}
        entry = catalog.get(document.get("catalog_layer_id"), {})
        if entry.get("precision_field") and entry["precision_max_zoom"] is None:
            unknown.add("precision_max_zoom")
        assert set(document["contract_gaps"]) == unknown, document
    assert "precision_max_zoom" in layers["hazard_alerts"]["contract_gaps"]
    for name, share in manifest["field_shares"].items():
        assert share == {"filled": sum(not _unknown(layer[name]) for layer in layers.values()), "total": len(layers)}, name
        # `pytest -rP -k every_unknown_value` shows this table; the pull request quotes it.
        print(f"{name}: filled in {share['filled']} of {share['total']} layers")


def test_the_document_claims_no_contract_of_the_federation_and_joins_nothing(manifest: dict[str, Any]):
    text = json.dumps(manifest)
    for name in ("cave_karst", "Cell_ID", "cell_id", "federation-spatial-contract", "federation-map-runtime"):
        assert name not in text
    assert {layer["identity_semantics"] for layer in manifest["layers"]} == {"CANDIDATE_NOT_IDENTITY"}
    assert {layer["certification_state"] for layer in manifest["layers"]} == {"OPEN"}


def test_written_values_come_from_the_configuration_and_access_from_the_catalog(layers: dict[str, dict[str, Any]]):
    catalog = {entry["layer_id"]: entry for entry in gis_wiring.gis_catalog()["layers"]}
    same = ("layer_version", "group_id", "dataset_id", "catalog_layer_id", "title", "source_authority", "source_url", "license",
            "refresh_policy", "sensitivity_class", "evidence_class", "horizontal_accuracy_m", "resolution")
    for written in CONFIG["layers"]:
        layer, entry = layers[written["layer_id"]], catalog.get(written["catalog_layer_id"])
        assert {name: layer[name] for name in same} == {name: written[name] for name in same}
        assert layer["access_class"] == (entry["access_default"] if entry else written["access_class"])
        assert layer["exportable"] is (entry["exportable"] if entry else False)
        assert layer["applicable_modes"] == [m["mode_id"] for m in CONFIG["modes"] if written["layer_id"] in m["layers"]]
        assert layer.get("record_limit") == written.get("record_limit")


def test_modes_and_context_sources(manifest: dict[str, Any]):
    assert manifest["modes"] == [
        {"mode_id": m["mode_id"], "selectable": m["selectable"], "reason": m.get("reason")} for m in CONFIG["modes"]
    ]
    sources = {source["context_id"]: source for source in manifest["context_sources"]}
    assert set(sources) == {"osm", "satellite", "nws_radar", "nws_warnings", "hillshade"}
    assert all(source["host"] and source["attribution"] for source in sources.values())
    selectable = [m["mode_id"] for m in CONFIG["modes"] if m["selectable"]]
    assert sources["osm"]["applicable_modes"] == sources["satellite"]["applicable_modes"] == selectable
    assert sources["nws_warnings"]["applicable_modes"] == ["hazards", "marine_coastal"]
    assert sources["hillshade"]["applicable_modes"] == ["terrain"]


def test_a_hash_is_given_exactly_for_layers_drawn_from_one_file(layers: dict[str, dict[str, Any]]):
    several = {"streams_canals", "wetlands", "ponds_lakes", "service_events", "municipio_status"}
    for layer_id, layer in layers.items():
        if layer_id in several or not layer["data_available"]:
            assert layer["source_manifestation_sha256"] is None, layer_id
        else:
            file = ROOT / layer["provenance"][0]["path"]
            assert layer["source_manifestation_sha256"] == hashlib.sha256(file.read_bytes()).hexdigest(), layer_id
        for item in layer["provenance"]:
            assert (ROOT / item["path"]).is_file(), (layer_id, item)


def test_times_are_those_of_the_data_and_its_receipts(layers: dict[str, dict[str, Any]]):
    hydromet = json.loads((DATA / "hydromet_receipts.json").read_text(encoding="utf-8"))["sources"]
    assert layers["river_gauges"]["last_refresh"] == hydromet["nwps_gauges"]["last_success_utc"]
    assert _subject(layers, "rainfall")["last_refresh"] == hydromet["stage_iv_pr"]["last_success_utc"]

    stages = json.loads((DATA / "hydro" / "inventory_receipt.json").read_text(encoding="utf-8"))["stage_receipts"].values()
    sources = {
        layer_id: {source for record in _rows(f"hydro/features_{feature_type}.jsonl") for source in record["sources"]}
        for layer_id, feature_type in POINT_LAYERS.items()
    }
    sources |= {i: {layers[i]["dataset_id"]} for i in ("watersheds", "waterbodies", "streams_canals", "wetlands", "ponds_lakes")}
    sources["aquifers"] = {"ha730_polygons"}
    for layer_id, mine in sources.items():
        # Several stages can bring in the records of one layer; the last of them counts, and no other stage does.
        runs = [stage["run_utc"] for stage in stages if mine.intersection(stage["ledgers"])]
        assert layers[layer_id]["last_refresh"] == max(runs, key=_instant), layer_id
        assert {"path": "data/hydro/inventory_receipt.json", "kind": "receipt"} in layers[layer_id]["provenance"], layer_id
    for layer_id, layer in layers.items():
        if layer["last_refresh"]:
            assert datetime.fromisoformat(layer["last_refresh"].replace("Z", "+00:00")).tzinfo, layer_id


def test_the_time_a_layer_covers_begins_and_ends_with_its_records(layers: dict[str, dict[str, Any]]):
    alerts = [alert for alert in _rows("alert_events.jsonl") if not alert["source_ref"].startswith("seed://")]
    for layer_id, wanted in (("hazard_alerts", True), ("other_alerts", False)):
        starts = [alert.get("start_at") for alert in alerts if (alert["event_type"] == "hazard") is wanted]
        assert _covered(layers[layer_id]) == _first_and_last(starts), layer_id
        # Written as the data writes them.
        assert set(layers[layer_id]["temporal_extent"].values()) <= set(starts), layer_id

    events = _rows("service_events.jsonl") + _rows("aee_incidents.jsonl")
    names = {feature["properties"]["name"] for feature in _features("pr_municipios.geojson")}
    counted = [event for event in events if event.get("municipality") in names]
    assert _covered(layers["service_events"]) == _first_and_last(event.get("start_time") for event in events)
    assert _covered(_subject(layers, "event_density")) == _first_and_last(event.get("start_time") for event in counted)

    # A gauge can have no reading at all, and then neither a time nor perhaps an entry for it.
    readings = [(gauge.get("observed") or {}).get("valid_time") for gauge in _rows("nwps_gauge_state.jsonl")]
    assert _covered(layers["river_gauges"]) == _first_and_last(readings)


# --- The numbers, counted again ----------------------------------------------------------------------------


def test_assets(layers: dict[str, dict[str, Any]]):
    def layer_of(asset: dict[str, Any]) -> str:
        if asset["asset_type"] == "water":
            return "water_infrastructure" if asset["asset_subtype"] in INFRASTRUCTURE else "water_monitoring_sites"
        return {"wastewater": "wastewater_assets", "power": "power_assets"}.get(asset["asset_type"], "other_assets")

    assets = _rows("utility_assets.jsonl")
    for layer_id in ASSET_LAYERS:
        mine = [asset for asset in assets if layer_of(asset) == layer_id]
        placed = [asset for asset in mine if _placed(asset)]
        areas = sum(asset["asset_subtype"] == "drought_monitoring_area" for asset in placed)
        assert _counts(layers[layer_id]) == (len(mine), len(placed), len(placed) - areas, areas), layer_id
        assert layers[layer_id]["bbox"] == (_box((a["lon"], a["lat"]) for a in placed) if placed else None), layer_id
    assert sum(layers[layer_id]["feature_count"] for layer_id in ASSET_LAYERS) == len(assets)


def test_alerts_without_placeholders(layers: dict[str, dict[str, Any]]):
    alerts = _rows("alert_events.jsonl")
    left_out = 0
    for layer_id, wanted in (("hazard_alerts", True), ("other_alerts", False)):
        mine = [alert for alert in alerts if (alert["event_type"] == "hazard") is wanted]
        real = [alert for alert in mine if not alert["source_ref"].startswith("seed://")]
        placed = [alert for alert in real if _placed(alert, "longitude", "latitude")]
        exact = sum(alert.get("coord_confidence") == "exact" for alert in placed)
        assert _counts(layers[layer_id]) == (len(real), len(placed), exact, len(placed) - exact), layer_id
        assert layers[layer_id]["bbox"] == (_box((a["longitude"], a["latitude"]) for a in placed) if placed else None), layer_id
        assert sum(item["count"] for item in layers[layer_id]["left_out"]) == len(mine) - len(real), layer_id
        left_out += len(mine) - len(real)
    assert layers["hazard_alerts"]["feature_count"] + layers["other_alerts"]["feature_count"] + left_out == len(alerts)


def test_service_events_are_counted_where_the_map_can_draw_them(layers: dict[str, dict[str, Any]]):
    events = _rows("service_events.jsonl") + _rows("aee_incidents.jsonl")
    placed_assets = [asset for asset in _rows("utility_assets.jsonl") if _placed(asset)]
    ids, towns = {a["asset_id"] for a in placed_assets}, {a["municipality"] for a in placed_assets if a["municipality"]}
    own = [event for event in events if _placed(event)]
    others = [e for e in events if not _placed(e) and (ids.intersection(e.get("linked_asset_ids") or ()) or e.get("municipality") in towns)]
    layer = layers["service_events"]
    assert _counts(layer) == (len(events), len(own) + len(others), len(own), len(others))
    assert layer["record_limit"] == 500
    west, south, east, north = layer["bbox"]
    assert all(west <= event["lon"] <= east and south <= event["lat"] <= north for event in own)


def test_outlines_of_municipios_and_barrios(layers: dict[str, dict[str, Any]]):
    for layer_id, name in (("municipios", "pr_municipios"), ("barrios", "pr_barrios"), ("municipio_status", "pr_municipios")):
        features = _features(f"{name}.geojson")
        assert _counts(layers[layer_id]) == (len(features), len(features), len(features), 0), layer_id
        assert layers[layer_id]["bbox"] == _box_of(features), layer_id


def _newest_rain() -> list[dict[str, Any]]:
    days = [r for r in _rows("hydromet_records.jsonl") if r["canonical_event_id"].startswith("STAGEIV_QPE:1day:")]
    newest = max(record["normalized_values"]["data_date"] for record in days)
    return [record for record in days if record["normalized_values"]["data_date"] == newest]


def test_subjects_of_the_municipio_status(layers: dict[str, dict[str, Any]]):
    subjects = {subject["subject_id"]: subject for subject in layers["municipio_status"]["subjects"]}
    assert set(subjects) == {"drought", "event_density", "rainfall"}

    names = {feature["properties"]["name"] for feature in _features("pr_municipios.geojson")}
    towns = [event.get("municipality") for event in _rows("service_events.jsonl") + _rows("aee_incidents.jsonl")]
    assert subjects["event_density"]["municipio_count"] == len(names.intersection(towns))
    assert sum(item["count"] for item in subjects["event_density"]["left_out"]) == sum(town not in names for town in towns)

    last = _newest_rain()
    measured = {record["municipality_id"] for record in last if record["normalized_values"]["obs_mean_in"] is not None}
    assert subjects["rainfall"]["municipio_count"] == len(measured)
    assert subjects["rainfall"]["temporal_extent"] == {
        "from": min(record["observed_from"] for record in last), "to": max(record["observed_to"] for record in last),
    }


def test_river_gauges(layers: dict[str, dict[str, Any]]):
    gauges = _rows("nwps_gauge_state.jsonl")
    placed = [(gauge["longitude"], gauge["latitude"]) for gauge in gauges if _placed(gauge, "longitude", "latitude")]
    assert _counts(layers["river_gauges"]) == (len(gauges), len(placed), len(placed), 0)
    assert layers["river_gauges"]["bbox"] == _box(placed)


def test_points_of_the_hydrologic_inventory(layers: dict[str, dict[str, Any]]):
    for layer_id, feature_type in POINT_LAYERS.items():
        records = _rows(f"hydro/features_{feature_type}.jsonl")
        placed = [(record["lon"], record["lat"]) for record in records if _placed(record)]
        assert _counts(layers[layer_id]) == (len(records), len(placed), len(placed), 0), layer_id
        assert layers[layer_id]["bbox"] == _box(placed), layer_id


def _drawn() -> dict[str, tuple[list[dict[str, Any]], int]]:
    """The shapes of each water layer, and how many the same files hold beside them."""
    wetland_file = _features("wetlands/*.geojson")
    basins = _features("pr_watersheds.geojson")
    huc10 = [shape for shape in basins if shape["properties"]["level"] == "huc10"]
    drawn = {
        "watersheds": huc10,
        "waterbodies": _features("pr_waterbodies.geojson"),
        "streams_canals": _features("streams/*.geojson"),
        "wetlands": [shape for shape in wetland_file if shape["properties"]["kind"] == "wetland"],
        "ponds_lakes": [shape for shape in wetland_file if shape["properties"]["kind"] == "waterbody"],
    }
    return {layer_id: (shapes, len(basins) - len(huc10) if layer_id == "watersheds" else 0) for layer_id, shapes in drawn.items()}


def test_outlines_and_lines_of_the_hydrologic_inventory(layers: dict[str, dict[str, Any]]):
    for layer_id, (shapes, beside) in _drawn().items():
        layer = layers[layer_id]
        assert _counts(layer) == (len(shapes), len(shapes), len(shapes), 0), layer_id
        assert layer["bbox"] == _box_of(shapes), layer_id
        assert layer["geometry_types"] == sorted({shape["geometry"]["type"] for shape in shapes}), layer_id
        if layer_id != "waterbodies":
            assert sum(item["count"] for item in layer["left_out"]) == beside, layer_id
    # The wetland files are split in two without a remainder.
    assert layers["wetlands"]["feature_count"] + layers["ponds_lakes"]["feature_count"] == len(_features("wetlands/*.geojson"))


def test_aquifers_are_records_drawn_by_one_or_more_polygons(layers: dict[str, dict[str, Any]]):
    polygons = _features("pr_aquifers.geojson")
    kept = [polygon for polygon in polygons if polygon["properties"]["disposition"] == "RETAINED"]
    records = {record["feature_id"] for record in _rows("hydro/features_aquifer.jsonl")}
    drawn = {f"AQ:{polygon['properties']['group_key']}" for polygon in kept}
    assert drawn <= records
    layer = layers["aquifers"]
    assert _counts(layer) == (len(records), len(drawn), len(drawn), 0)
    assert layer["shape_count"] == len(kept)
    assert sum(item["count"] for item in layer["left_out"]) == len(polygons) - len(kept)
    assert layer["bbox"] == _box_of(kept)


def test_every_shape_leads_to_exactly_one_inventory_record(layers: dict[str, dict[str, Any]]):
    inventory = Counter(
        record["feature_id"] for path in (DATA / "hydro").glob("features_*.jsonl") for record in _rows(f"hydro/{path.name}")
    )
    reached: dict[str, set[str]] = {}
    for layer_id, (shapes, _) in _drawn().items():
        rule, records = layers[layer_id]["shape_records"], set()
        for shape in shapes:
            shape_id, record_id = shape["properties"]["id"], ""
            for prefix in rule["prefixes"]:
                when = prefix.get("when")
                if when is None or shape["properties"][when["field"]] == when["value"]:
                    record_id = prefix["prefix"] + shape_id
                    break
            if shape_id in rule["exceptions"]:
                assert inventory[record_id] == 0, (layer_id, shape_id, "is no exception: the prefix leads to its record")
                record_id = rule["exceptions"][shape_id]
            assert inventory[record_id] == 1, (layer_id, shape_id, record_id)
            records.add(record_id)
        reached[layer_id] = records
        assert set(rule["exceptions"]) <= {shape["properties"]["id"] for shape in shapes}, layer_id
    # Waterbodies and ponds come from two mapping programmes and share no record.
    assert not reached["waterbodies"] & reached["ponds_lakes"]
    water = [r for name in ("waterbody", "reservoir") for r in _rows(f"hydro/features_{name}.jsonl")]
    without_outline = {record["feature_id"] for record in water} - reached["waterbodies"] - reached["ponds_lakes"]
    assert [item["count"] for item in layers["waterbodies"]["left_out"]] == [len(without_outline)]


# --- Missing, empty and damaged data -------------------------------------------------------------------------


@pytest.fixture
def running(client: TestClient, manifest: dict[str, Any], monkeypatch: pytest.MonkeyPatch) -> Callable[[], dict[str, dict[str, Any]]]:
    """The running server. What it has read is kept, so a test pays only for the data it changes."""
    monkeypatch.setattr(api, "_held", dict(api._held))
    monkeypatch.setattr(legacy, "_live_event_path", DATA / "no_live_outages.jsonl")

    def read() -> dict[str, dict[str, Any]]:
        response = client.get(MANIFEST)
        assert response.status_code == 200
        return _by_id(response.json())

    return read


def _write(folder: Path, name: str, text: str) -> Path:
    path = folder / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


def _use_inventory(monkeypatch: pytest.MonkeyPatch, folder: Path) -> None:
    monkeypatch.setattr(hydro_inventory_api, "DATA_DIR", folder)
    monkeypatch.setattr(hydro_inventory_api, "_STORE", hi.InventoryStore())


def _reason(layer: dict[str, Any]) -> str:
    assert layer["data_available"] is False
    assert (layer["feature_count"], layer["located_count"], layer["bbox"]) == (None, None, None)
    return layer["unavailable_reason"]


def _start(monkeypatch: pytest.MonkeyPatch, folder: Path) -> None:
    """The server starts again, with this folder as its data. It reads its lists only then."""
    monkeypatch.setattr(legacy, "DATA", folder)
    monkeypatch.setattr(legacy, "_file_cache", dict(legacy._file_cache))
    for name in legacy._DATA_GLOBALS:
        monkeypatch.setattr(legacy, name, getattr(legacy, name))  # `_load_data` sets it; the old value comes back after the test.
    legacy._load_data()


def test_a_missing_and_an_empty_file_behind_a_list_the_server_holds(running, tmp_path, monkeypatch):
    _start(monkeypatch, tmp_path)
    assert _reason(running()["hazard_alerts"]) == "data/alert_events.jsonl is missing."

    _write(tmp_path, "alert_events.jsonl", "")
    _start(monkeypatch, tmp_path)
    layer = running()["hazard_alerts"]
    assert layer["data_available"] is True
    assert _counts(layer) == (0, 0, 0, 0)


@pytest.mark.parametrize(("name", "layer_id"), [
    ("utility_assets.jsonl", "power_assets"), ("alert_events.jsonl", "other_alerts"),
    ("geo/pr_municipios.geojson", "municipios"), ("geo/pr_barrios.geojson", "barrios"),
])
def test_a_file_that_arrives_under_a_running_server_is_not_read_as_empty(running, tmp_path, monkeypatch, name, layer_id):
    """The server still holds the empty list it made for the missing file. That says nothing about the new one."""
    if name.endswith(".geojson"):
        text = json.dumps({"type": "FeatureCollection", "features": _features(Path(name).name)[:1]})
    else:
        text = json.dumps({"asset_type": "power", "event_type": "quality", "source_ref": "EPA"})
    late = f"data/{name} was written after the server had read its data. A restart reads it."

    _start(monkeypatch, tmp_path)
    assert _reason(running()[layer_id]) == f"data/{name} is missing."
    _write(tmp_path, name, text)
    assert _reason(running()[layer_id]) == late
    _start(monkeypatch, tmp_path)
    assert (running()[layer_id]["data_available"], running()[layer_id]["feature_count"]) == (True, 1)


def test_events_are_not_counted_as_nameless_while_the_server_knows_no_municipio(running, tmp_path, monkeypatch):
    _start(monkeypatch, tmp_path)
    missing = running()
    outlines = json.dumps({"type": "FeatureCollection", "features": _features("pr_municipios.geojson")})
    _write(tmp_path, "geo/pr_municipios.geojson", outlines)
    late = running()
    for layers, words in ((missing, "is missing."), (late, "A restart reads it.")):
        density = _subject(layers, "event_density")
        assert (density["data_available"], density["municipio_count"], density["left_out"]) == (False, None, [])
        assert density["unavailable_reason"] == layers["municipio_status"]["unavailable_reason"]
        assert density["unavailable_reason"].endswith(words)
    _start(monkeypatch, tmp_path)
    assert _subject(running(), "event_density")["data_available"] is True


def test_a_missing_and_an_empty_file_that_is_read_for_the_map(running, tmp_path, monkeypatch):
    _use_inventory(monkeypatch, tmp_path)
    layers = running()
    assert _reason(layers["tanks"]) == "data/hydro/features_tank.jsonl is missing."
    assert _reason(layers["watersheds"]) == "data/geo/pr_watersheds.geojson is missing."
    assert _reason(layers["wetlands"]) == "data/geo/wetlands holds no tiles."

    _write(tmp_path, "hydro/features_tank.jsonl", "")
    _write(tmp_path, "geo/pr_watersheds.geojson", '{"type": "FeatureCollection", "features": []}')
    layers = running()
    for layer_id in ("tanks", "watersheds"):
        assert layers[layer_id]["data_available"] is True, layer_id
        assert _counts(layers[layer_id]) == (0, 0, 0, 0), layer_id


def test_what_a_layer_leaves_out_changes_neither_its_place_nor_its_time(running, tmp_path, monkeypatch):
    alert = {
        "event_type": "quality", "source_ref": "EPA 1", "start_at": "2026-12-01T00:00:00Z", "longitude": -66.0, "latitude": 18.0,
    }
    placeholder = {**alert, "source_ref": "seed://1", "start_at": "1999-01-01T00:00:00Z", "longitude": -67.0}
    _write(tmp_path, "alert_events.jsonl", f"{json.dumps(alert)}\n{json.dumps(placeholder)}")
    _start(monkeypatch, tmp_path)
    layer = running()["other_alerts"]
    assert _counts(layer) == (1, 1, 0, 1)
    assert layer["bbox"] == [-66.0, 18.0, -66.0, 18.0]
    assert layer["temporal_extent"] == dict.fromkeys(("from", "to"), alert["start_at"])
    assert [item["count"] for item in layer["left_out"]] == [1]


def test_the_time_of_the_event_counts_is_that_of_the_counted_events(running, tmp_path, monkeypatch):
    rows = [
        {"municipality": "Ponce", "start_time": "2026-12-01T00:00:00Z", "end_time": "2026-12-24T00:00:00Z"},
        {"municipality": None, "start_time": "1999-01-01T00:00:00Z"},
    ]
    file = _write(tmp_path, "service_events.jsonl", "\n".join(map(json.dumps, rows)))
    monkeypatch.setattr(legacy, "_EVENT_SOURCE_PATHS", (file,))
    layers = running()
    assert layers["service_events"]["temporal_extent"] == {"from": "1999-01-01T00:00:00Z", "to": "2026-12-01T00:00:00Z"}
    density = _subject(layers, "event_density")
    assert density["temporal_extent"] == dict.fromkeys(("from", "to"), "2026-12-01T00:00:00Z")
    assert (density["municipio_count"], [item["count"] for item in density["left_out"]]) == (1, [1])


GAUGE = {
    "lid": "ADJP4", "longitude": -66.5, "latitude": 18.0, "observed": {"valid_time": "2026-12-23T18:00:00Z"},
    "forecast": {"valid_time": "2026-12-25T00:00:00Z"},
}


def test_a_changed_file_is_read_again(running, tmp_path, monkeypatch):
    """Its time or its size tells. Either can change alone."""
    monkeypatch.setattr(hydromet_api, "DATA_DIR", tmp_path)

    def replace(seconds: int, *rows: dict[str, Any]) -> tuple[int, list[float]]:
        file = _write(tmp_path, "nwps_gauge_state.jsonl", "\n".join(map(json.dumps, rows)))
        os.utime(file, (seconds, seconds))
        layer = running()["river_gauges"]
        assert layer["source_manifestation_sha256"] == hashlib.sha256(file.read_bytes()).hexdigest()
        # The reading, not the forecast.
        assert layer["temporal_extent"] == dict.fromkeys(("from", "to"), GAUGE["observed"]["valid_time"])
        return layer["feature_count"], layer["bbox"]

    west = {**GAUGE, "longitude": -67.5}
    assert replace(1, GAUGE) == (1, [-66.5, 18.0, -66.5, 18.0])
    assert replace(2, west) == (1, [-67.5, 18.0, -67.5, 18.0]), "the same size at a later time"
    assert replace(2, west, GAUGE) == (2, [-67.5, 18.0, -66.5, 18.0]), "another size at the same time"


# --- Geometry tiles ---

NO_SHAPES = '{"type": "FeatureCollection", "features": []}'
ONE_RECORD = '{"feature_id": "WETLAND:NWI:1", "feature_type": "wetland", "sources": []}'


@pytest.mark.parametrize("records", [ONE_RECORD, "{broken"], ids=["whole records", "damaged records"])
def test_a_lost_geometry_tile_makes_its_layers_unavailable_not_smaller(running, tmp_path, monkeypatch, records):
    receipt = {"stage_receipts": {"wetlands": {"geometry_bytes": {"wetlands/1.geojson": 10, "wetlands/2.geojson": 10}}}}
    _write(tmp_path, "hydro/inventory_receipt.json", json.dumps(receipt))
    _write(tmp_path, "hydro/features_wetland.jsonl", records)
    _write(tmp_path, "geo/wetlands/1.geojson", NO_SHAPES)
    _use_inventory(monkeypatch, tmp_path)
    layers = running()
    assert _reason(layers["wetlands"]) == _reason(layers["ponds_lakes"]) == "data/geo/wetlands/2.geojson is missing."

    _write(tmp_path, "geo/wetlands/2.geojson", NO_SHAPES)
    layers = running()
    assert _counts(layers["wetlands"]) == _counts(layers["ponds_lakes"]) == (0, 0, 0, 0)

    # The map draws every tile in the folder (GET /hydro/stream-tiles), so one the receipt does not name counts too.
    wetland = {"properties": {"id": 1, "kind": "wetland"}, "geometry": {"type": "Point", "coordinates": [-66.5, 18.0]}}
    _write(tmp_path, "geo/wetlands/3.geojson", json.dumps({"features": [wetland]}))
    assert _counts(running()["wetlands"]) == (1, 1, 1, 0)


NO_LIST = "data/hydro/inventory_receipt.json names no tile of data/geo/wetlands, so a lost one would not be noticed."
DAMAGED_LIST = "data/geo/wetlands or data/hydro/inventory_receipt.json could not be read."


@pytest.mark.parametrize(("receipt", "reason"), [
    (None, "data/hydro/inventory_receipt.json is missing. It says which geometry tiles there are."),
    ("{}", NO_LIST),
    ('{"stage_receipts": {"surface": {"geometry_bytes": {"streams/1.geojson": 10}}, "names": {}}}', NO_LIST),
    ("{broken", DAMAGED_LIST),
    ('{"stage_receipts": [1]}', DAMAGED_LIST),
    ('{"stage_receipts": {"wetlands": {"geometry_bytes": 5}}}', DAMAGED_LIST),
], ids=["missing", "empty", "other tiles only", "damaged", "a list of stages", "a number of tiles"])
def test_tiles_are_not_counted_when_nothing_would_tell_a_lost_one(running, tmp_path, monkeypatch, receipt, reason):
    _write(tmp_path, "geo/wetlands/1.geojson", NO_SHAPES)
    _write(tmp_path, "hydro/features_wetland.jsonl", ONE_RECORD)
    if receipt is not None:
        _write(tmp_path, "hydro/inventory_receipt.json", receipt)
    _use_inventory(monkeypatch, tmp_path)
    layers = running()
    assert _reason(layers["wetlands"]) == _reason(layers["ponds_lakes"]) == reason


# --- Damaged content ---


def test_a_damaged_line_costs_its_own_layers_and_is_not_repeated_in_the_log(running, manifest, tmp_path, monkeypatch, caplog):
    good = (DATA / "nwps_gauge_state.jsonl").read_text(encoding="utf-8")
    _write(tmp_path, "nwps_gauge_state.jsonl", good + '{"lid": "Quebrada-Honda-4711"\n')
    broken = _write(tmp_path, "service_events.jsonl", '{"event_id": "Quebrada-Honda-4711"\n')
    monkeypatch.setattr(hydromet_api, "DATA_DIR", tmp_path)
    monkeypatch.setattr(legacy, "_EVENT_SOURCE_PATHS", (broken,))
    with caplog.at_level(logging.DEBUG):
        layers = running()
    assert _reason(layers["river_gauges"]) == "data/nwps_gauge_state.jsonl could not be read."
    assert _reason(layers["service_events"]) == "The event files could not be read."
    status = layers["municipio_status"]
    subjects = {subject["subject_id"]: subject for subject in status["subjects"]}
    assert subjects["event_density"]["unavailable_reason"] == "The event files could not be read."
    assert subjects["rainfall"]["unavailable_reason"] == "data/hydromet_records.jsonl is missing."
    assert "Quebrada-Honda-4711" not in caplog.text
    assert "JSONDecodeError" in caplog.text

    touched = {"river_gauges", "service_events", "municipio_status"}
    assert {i: layer for i, layer in layers.items() if i not in touched} == {
        i: layer for i, layer in _by_id(manifest).items() if i not in touched
    }


#: One basin as text, because no writer lets through what the tests put into it.
BASIN = (
    '{"type": "Feature", "properties": {"id": "1", "level": "huc10"},'
    ' "geometry": {"type": "Polygon", "coordinates": [[[-67, 18], [-66, 18], [-66, 19], [-67, 18]]]}}'
)


def _basins(*shapes: str) -> str:
    return f'{{"type": "FeatureCollection", "features": [{", ".join(shapes)}]}}'


DAMAGED_SHAPES = {
    "NaN": _basins(BASIN.replace("-67", "NaN")),
    "Infinity": _basins(BASIN.replace("-67", "Infinity")),
    "half a character in its type": _basins(BASIN.replace("Polygon", r"\ud800")),
    "half a character in its id": _basins(BASIN.replace('"1"', r'"\ud800"')),
    "an endless id": _basins(BASIN.replace('"1"', "1e999")),
    "no id": _basins(BASIN.replace('"id": "1", ', "")),
    "a number as a shape": _basins("1"),
    "a list as the collection": "[1]",
    "a number as the collection": "1",
    "cut off": _basins(BASIN)[:-9],
    "nested without end": "[" * 100_000,
}


@pytest.mark.parametrize("name", DAMAGED_SHAPES)
def test_a_damaged_shape_file_costs_its_layer_and_no_other(running, tmp_path, monkeypatch, name):
    _write(tmp_path, "geo/pr_watersheds.geojson", DAMAGED_SHAPES[name])
    _write(tmp_path, "hydro/features_wetland.jsonl", ONE_RECORD)
    _use_inventory(monkeypatch, tmp_path)
    layers = running()
    assert _reason(layers["watersheds"]) == "data/geo/pr_watersheds.geojson could not be read."
    assert layers["power_assets"]["data_available"] is True


def test_a_shape_with_an_endless_coordinate_is_counted_but_not_located(running, tmp_path, monkeypatch):
    """1e999 is valid JSON, so the browser draws the other shapes of the file."""
    other = BASIN.replace('"1"', '"2"').replace("[-66, 19]", "[-66, 1e999]")
    _write(tmp_path, "geo/pr_watersheds.geojson", _basins(BASIN, other))
    _use_inventory(monkeypatch, tmp_path)
    layer = running()["watersheds"]
    assert _counts(layer) == (2, 1, 1, 0)
    assert layer["bbox"] == [-67, 18, -66, 19]


@pytest.mark.parametrize("value", [math.nan, "\ud800"], ids=["NaN", "half a character"])
@pytest.mark.parametrize(("name", "layer_ids"), [
    ("utility_assets.jsonl", ASSET_LAYERS), ("alert_events.jsonl", {"hazard_alerts", "other_alerts"}), ("geo/pr_barrios.geojson", {"barrios"}),
])
def test_a_list_that_cannot_be_sent_is_not_called_available(running, tmp_path, monkeypatch, name, layer_ids, value):
    """Python reads such a value without a word. The route the map asks then fails, for all of its records."""
    content: Any = {"asset_type": "power", "event_type": "quality", "note": value}
    if name.endswith(".geojson"):
        content = {"type": "FeatureCollection", "features": [{"properties": content, "geometry": None}]}
    _write(tmp_path, name, json.dumps(content))
    _start(monkeypatch, tmp_path)
    layers = running()
    assert {_reason(layers[layer_id]) for layer_id in layer_ids} == {f"data/{name} could not be read."}


def test_events_that_cannot_be_sent_are_not_called_available(running, tmp_path, monkeypatch):
    file = _write(tmp_path, "service_events.jsonl", json.dumps({"municipality": "Ponce", "customers_affected": math.nan}))
    monkeypatch.setattr(legacy, "_EVENT_SOURCE_PATHS", (file,))
    layers = running()
    assert _reason(layers["service_events"]) == "The event files could not be read."
    # The map is coloured by the number of events alone, and that can be sent.
    assert _subject(layers, "event_density")["municipio_count"] == 1


@pytest.mark.parametrize("observed", [None, {}, {"valid_time": None}, {"valid_time": "0001-01-01T00:00:00Z"}])
def test_a_gauge_without_a_reading_is_counted_and_has_no_time(running, tmp_path, monkeypatch, observed):
    _write(tmp_path, "nwps_gauge_state.jsonl", "\n".join(map(json.dumps, (GAUGE, {**GAUGE, "observed": observed}))))
    monkeypatch.setattr(hydromet_api, "DATA_DIR", tmp_path)
    layer = running()["river_gauges"]
    assert _counts(layer) == (2, 2, 2, 0)
    assert layer["temporal_extent"] == dict.fromkeys(("from", "to"), GAUGE["observed"]["valid_time"])


@pytest.mark.parametrize("row", [
    {**GAUGE, "latitude": math.inf}, {**GAUGE, "stage": math.nan}, {**GAUGE, "name": "\ud800"}, {**GAUGE, "observed": 5}, [1], 1,
], ids=["an endless latitude", "NaN", "half a character", "a number as its reading", "a list", "a number"])
def test_one_damaged_gauge_costs_the_layer_and_no_other(running, tmp_path, monkeypatch, row):
    _write(tmp_path, "nwps_gauge_state.jsonl", "\n".join(map(json.dumps, (GAUGE, row))))
    monkeypatch.setattr(hydromet_api, "DATA_DIR", tmp_path)
    layers = running()
    assert _reason(layers["river_gauges"]) == "data/nwps_gauge_state.jsonl could not be read."
    assert layers["power_assets"]["data_available"] is True


@pytest.mark.parametrize("receipt", [
    '{"sources": {"nwps_gauges": {"last_success_utc": 5}}}', '{"sources": {"nwps_gauges": {"last_success_utc": "soon"}}}',
    '{"sources": {"nwps_gauges": {"last_success_utc": {}}}}', '{"sources": {"nwps_gauges": {"last_success_utc": 1e999}}}',
    '{"sources": {"nwps_gauges": 5}}', "[]", "{broken",
])
def test_a_bad_receipt_costs_the_time_of_the_refresh_and_not_the_layer(running, tmp_path, monkeypatch, receipt):
    _write(tmp_path, "nwps_gauge_state.jsonl", json.dumps(GAUGE))
    _write(tmp_path, "hydromet_receipts.json", receipt)
    monkeypatch.setattr(hydromet_api, "DATA_DIR", tmp_path)
    layer = running()["river_gauges"]
    assert _counts(layer) == (1, 1, 1, 0)
    assert layer["last_refresh"] is None
    assert "last_refresh" in layer["contract_gaps"]
    assert "data/hydromet_receipts.json" not in {item["path"] for item in layer["provenance"]}


def test_damaged_content_is_read_once_and_a_passing_error_again(running, tmp_path, monkeypatch):
    """The inventory takes about a second to read, and a dozen layers ask for it. A damaged one must not be read for each."""
    _write(tmp_path, "damaged/hydro/features_tank.jsonl", "{broken")
    _write(tmp_path, "damaged/geo/pr_watersheds.geojson", _basins(BASIN))
    _write(tmp_path, "whole/hydro/features_wetland.jsonl", ONE_RECORD)
    _write(tmp_path, "whole/hydro/features_tank.jsonl", "")
    read, reads, errors = hydro_inventory_api._data, [], [PermissionError(13, "in use")]

    def counted() -> dict[str, Any]:
        reads.append(1)
        if len(reads) > 1 and errors:
            raise errors.pop()
        return read()

    monkeypatch.setattr(hydro_inventory_api, "_data", counted)
    _use_inventory(monkeypatch, tmp_path / "damaged")
    for _ in range(2):
        layers = running()
        assert _reason(layers["tanks"]) == "The hydrologic inventory (data/hydro) could not be read."
        assert layers["watersheds"]["shape_records"]["exceptions"] is None
    assert len(reads) == 1

    _use_inventory(monkeypatch, tmp_path / "whole")
    assert "could not be read" in _reason(running()["tanks"])
    assert _counts(running()["tanks"]) == (0, 0, 0, 0)


def test_an_error_that_is_held_does_not_grow_with_every_call(monkeypatch):
    """A server runs for days. Raised as it is, the error would gather the places of all calls and keep what they held."""
    def damaged() -> None:
        raise ValueError("damaged")

    monkeypatch.setattr(api, "_held", {})
    depths = []
    for _ in range(3):
        with pytest.raises(ValueError, match="damaged") as caught:
            api._remembered("damaged", [1], damaged)
        depths.append(sum(1 for _ in traceback.walk_tb(caught.tb)))
    assert len(set(depths)) == 1


def test_a_municipio_without_a_rain_measurement_has_no_value(running, tmp_path, monkeypatch):
    first, second = list({record["municipality_id"]: record for record in _newest_rain()}.values())[:2]
    second = {**second, "normalized_values": {**second["normalized_values"], "obs_mean_in": None}}
    _write(tmp_path, "hydromet_records.jsonl", f"{json.dumps(first)}\n{json.dumps(second)}")
    monkeypatch.setattr(hydromet_api, "DATA_DIR", tmp_path)
    rainfall = _subject(running(), "rainfall")
    assert (rainfall["data_available"], rainfall["municipio_count"]) == (True, 1)


@pytest.mark.parametrize("value", [math.nan, math.inf])
def test_rain_that_cannot_be_sent_is_not_called_available(running, tmp_path, monkeypatch, value):
    record = _newest_rain()[0]
    record = {**record, "normalized_values": {**record["normalized_values"], "obs_mean_in": value}}
    _write(tmp_path, "hydromet_records.jsonl", json.dumps(record))
    monkeypatch.setattr(hydromet_api, "DATA_DIR", tmp_path)
    rainfall = _subject(running(), "rainfall")
    assert (rainfall["data_available"], rainfall["municipio_count"]) == (False, None)
    assert rainfall["unavailable_reason"] == "data/hydromet_records.jsonl could not be read."


def test_a_status_without_any_subject_is_unavailable(running, tmp_path, monkeypatch):
    monkeypatch.setattr(hydromet_api, "DATA_DIR", tmp_path)
    monkeypatch.setattr(drought_ops_api, "DATA_DIR", tmp_path)
    monkeypatch.setattr(legacy, "_EVENT_SOURCE_PATHS", (tmp_path / "service_events.jsonl",))
    assert _reason(running()["municipio_status"]) == "None of its subjects has data."


@pytest.mark.parametrize(("records", "words"), [("{broken", "could not be read"), (None, "is missing")], ids=["damaged", "missing"])
def test_shapes_are_drawn_without_the_inventory_but_say_that_their_records_are_unknown(running, tmp_path, monkeypatch, records, words):
    if records is not None:
        _write(tmp_path, "hydro/features_tank.jsonl", records)
    _write(tmp_path, "geo/pr_watersheds.geojson", (DATA / "geo" / "pr_watersheds.geojson").read_text(encoding="utf-8"))
    _use_inventory(monkeypatch, tmp_path)
    layers = running()
    assert words in _reason(layers["tanks"])
    watersheds = layers["watersheds"]
    assert watersheds["data_available"] is True
    assert watersheds["shape_records"]["exceptions"] is None
    assert {"shape_records", "last_refresh"} <= set(watersheds["contract_gaps"])


DROUGHT_ROWS = [
    {"site_no": "72113", "asset_name": "Ponce", "observed_date": "2026-12-15", "value": 1},
    {"site_no": "72113", "asset_name": "Ponce", "observed_date": "2026-12-22", "value": 0},
    {"site_no": "72127", "asset_name": "San Juan", "observed_date": "2026-12-22", "value": -1},
]
DROUGHT_MAP = {
    "map_date": "2026-12-22", "retrieved_at": "2026-12-23T18:00:00Z",
    "footprint": {"type": "FeatureCollection", "features": [
        {"type": "Feature", "properties": {"DM": 0}, "geometry": {"type": "Polygon", "coordinates": [[[-67, 18], [-66, 18], [-66, 19], [-67, 18]]]}},
    ]},
}


def test_drought_reads_unavailable_until_the_first_refresh(running, tmp_path, monkeypatch):
    monkeypatch.setattr(drought_ops_api, "DATA_DIR", tmp_path)
    layers = running()
    drought = _subject(layers, "drought")
    for item in (drought, layers["drought_footprint"]):
        assert item["data_available"] is False
        assert "is missing" in item["unavailable_reason"] and "weekly refresh" in item["unavailable_reason"]
    assert drought["municipio_count"] is None


def test_drought_after_a_refresh(running, tmp_path, monkeypatch):
    _write(tmp_path, "drought_conditions.jsonl", "\n".join(json.dumps(row) for row in DROUGHT_ROWS))
    file = _write(tmp_path, "drought_usdm_footprint.json", json.dumps(DROUGHT_MAP))
    monkeypatch.setattr(drought_ops_api, "DATA_DIR", tmp_path)
    layers = running()
    footprint = layers["drought_footprint"]
    assert _counts(footprint) == (1, 1, 1, 0)
    # A map date has no time of day, and none is made up.
    assert footprint["temporal_extent"] == {"from": "2026-12-22", "to": "2026-12-22"}
    assert footprint["last_refresh"] == "2026-12-23T18:00:00Z"
    assert footprint["source_manifestation_sha256"] == hashlib.sha256(file.read_bytes()).hexdigest()
    drought = _subject(layers, "drought")
    assert (drought["data_available"], drought["municipio_count"]) == (True, 2)
    assert drought["temporal_extent"] == {"from": "2026-12-22", "to": "2026-12-22"}


def test_municipio_drought_is_unavailable_without_the_map(running, tmp_path, monkeypatch):
    """The fill comes from GET /drought/summary, which names no municipio while the footprint file is missing."""
    _write(tmp_path, "drought_conditions.jsonl", json.dumps(DROUGHT_ROWS[0]))
    monkeypatch.setattr(drought_ops_api, "DATA_DIR", tmp_path)
    drought = _subject(running(), "drought")
    assert (drought["data_available"], drought["municipio_count"]) == (False, None)
    assert drought["unavailable_reason"].startswith("data/drought_usdm_footprint.json is missing.")


def test_a_drought_map_without_drought_is_not_a_missing_map(running, tmp_path, monkeypatch):
    nothing = {**DROUGHT_MAP, "footprint": {"type": "FeatureCollection", "features": []}}
    _write(tmp_path, "drought_usdm_footprint.json", json.dumps(nothing))
    monkeypatch.setattr(drought_ops_api, "DATA_DIR", tmp_path)
    footprint = running()["drought_footprint"]
    assert footprint["data_available"] is True
    assert _counts(footprint) == (0, 0, 0, 0)


DROUGHT_TABLE = "\n".join(map(json.dumps, DROUGHT_ROWS))


@pytest.mark.parametrize(("table", "footprint"), [
    ("{broken", DROUGHT_MAP),
    (DROUGHT_TABLE, "{broken"),
    ("", "{broken"),
    # The route skips a line it cannot read. The rows before it would pass for the whole table.
    (f"{DROUGHT_TABLE}\n{{broken", DROUGHT_MAP),
    (f"{DROUGHT_TABLE}\n5", DROUGHT_MAP),
    # Whole rows that the route cannot use: it would answer with no municipio, which reads as no drought.
    (json.dumps({**DROUGHT_ROWS[0], "observed_date": None}), DROUGHT_MAP),
    (json.dumps({**DROUGHT_ROWS[0], "site_no": ""}), DROUGHT_MAP),
    (json.dumps({**DROUGHT_ROWS[0], "value": math.inf}), DROUGHT_MAP),
    (json.dumps({**DROUGHT_ROWS[0], "asset_name": "\ud800"}), DROUGHT_MAP),
    (DROUGHT_TABLE, {**DROUGHT_MAP, "statistics": {"D0": math.nan}}),
    (DROUGHT_TABLE, []),
], ids=["a damaged table", "a damaged map", "a damaged map beside an empty table", "a table cut off in a row", "a number as a row",
        "rows without a date", "rows without a municipio", "an endless value", "half a character", "a share that is NaN", "a list as the map"])
def test_damaged_drought_files_are_not_read_as_no_drought(running, tmp_path, monkeypatch, table, footprint):
    _write(tmp_path, "drought_conditions.jsonl", table)
    _write(tmp_path, "drought_usdm_footprint.json", footprint if isinstance(footprint, str) else json.dumps(footprint))
    monkeypatch.setattr(drought_ops_api, "DATA_DIR", tmp_path)
    drought = _subject(running(), "drought")
    assert (drought["data_available"], drought["municipio_count"]) == (False, None)
    assert drought["unavailable_reason"] == "The drought files could not be read."


@pytest.mark.parametrize("change", [
    {"map_date": "\ud800"}, {"retrieved_at": math.inf},
    {"footprint": {"features": [{"geometry": {"type": "Point", "coordinates": [math.inf, 18]}}]}}, {"footprint": None},
], ids=["half a character", "an endless time", "an endless coordinate", "no shapes"])
def test_a_drought_map_that_cannot_be_sent_is_not_called_available(running, tmp_path, monkeypatch, change):
    _write(tmp_path, "drought_usdm_footprint.json", json.dumps({**DROUGHT_MAP, **change}))
    monkeypatch.setattr(drought_ops_api, "DATA_DIR", tmp_path)
    assert _reason(running()["drought_footprint"]) == "data/drought_usdm_footprint.json could not be read."


@pytest.mark.parametrize("moment", [None, 5, "soon", {}])
def test_a_drought_map_without_a_usable_time_has_no_time(running, tmp_path, monkeypatch, moment):
    _write(tmp_path, "drought_usdm_footprint.json", json.dumps({**DROUGHT_MAP, "retrieved_at": moment}))
    monkeypatch.setattr(drought_ops_api, "DATA_DIR", tmp_path)
    layer = running()["drought_footprint"]
    assert _counts(layer) == (1, 1, 1, 0)
    assert layer["last_refresh"] is None
    assert "last_refresh" in layer["contract_gaps"]


def test_live_outages_of_the_last_hour_are_events_too(running, manifest, tmp_path, monkeypatch):
    now = datetime.now(timezone.utc)
    rows = [{"event_id": f"LIVE_{age}", "start_time": (now - timedelta(minutes=age)).isoformat()} for age in (5, 120)]
    live = _write(tmp_path, "luma_live_incidents.jsonl", "\n".join(json.dumps(row) for row in rows))
    monkeypatch.setattr(legacy, "_live_event_path", live)
    layer = running()["service_events"]
    assert layer["feature_count"] == _by_id(manifest)["service_events"]["feature_count"] + 1
    assert "data/luma_live_incidents.jsonl" in {item["path"] for item in layer["provenance"]}


def test_a_file_replaced_under_a_running_server_loses_its_hash(running, tmp_path, monkeypatch):
    first = json.dumps({"alert_id": "A1", "event_type": "hazard", "start_at": "2026-12-01T00:00:00Z"})
    file = _write(tmp_path, "alert_events.jsonl", first)
    monkeypatch.setattr(legacy, "DATA", tmp_path)
    monkeypatch.setattr(legacy, "_alerts", legacy._load_jsonl(file))
    layer = running()["hazard_alerts"]
    assert (layer["feature_count"], layer["source_manifestation_sha256"]) == (1, hashlib.sha256(first.encode()).hexdigest())

    # The server goes on with the rows it read at start-up, so a hash of the new file would be wrong.
    file.write_text(f"{first}\n{first}", encoding="utf-8")
    os.utime(file, ns=(0, 0))
    layer = running()["hazard_alerts"]
    assert (layer["feature_count"], layer["source_manifestation_sha256"]) == (1, None)


def test_unchanged_data_is_not_read_again(running, manifest, monkeypatch):
    def read_again(*args: Any) -> None:
        raise AssertionError("a layer was read again")

    monkeypatch.setattr(gw.LayerReading, "add", read_again)
    assert running() == _by_id(manifest)


def test_an_empty_workspace_knows_nothing_and_counts_nothing(tmp_path):
    """A fresh interpreter, because the data folder is chosen when the server is imported."""
    # The package can be installed without the config folder beside it, which is where CONFIG_DIR points.
    script = f"""
import json
from pathlib import Path
import aguayluz
aguayluz.CONFIG_DIR = Path("nowhere")
from starlette.testclient import TestClient
from server.backend.app import app
with TestClient(app) as client:
    saved = client.post({PREFERENCES!r}, json={_envelope({"version": 1, "mode": "terrain"})!r}).status_code
    print(json.dumps([client.get({MANIFEST!r}).json(), saved, client.get({PREFERENCES!r}).json()]))
"""
    env = {key: value for key, value in os.environ.items() if key != "API_SECRET_KEY"}
    env |= {"AGUAYLUZ_DATA_HOME": str(tmp_path / "ws"), "PYTHONPATH": os.pathsep.join([str(ROOT), str(ROOT / "src")])}
    run = subprocess.run([sys.executable, "-c", script], cwd=tmp_path, env=env, capture_output=True, text=True, timeout=120)
    assert run.returncode == 0, run.stderr
    manifest, saved, preferences = json.loads(run.stdout)
    for layer in manifest["layers"]:
        assert "missing" in _reason(layer) or "holds no tiles" in _reason(layer), layer["layer_id"]
    assert (saved, preferences["preferences"]) == (200, {"version": 1, "mode": "terrain"})
    assert (tmp_path / "ws" / "preferences" / "gis-workspace.json").is_file()


# --- Saved view settings ------------------------------------------------------------------------------------------

MARK = "Quebrada-Honda-4711"


def _envelope(preferences: Any) -> dict[str, Any]:
    return {"contract_version": "aguayluz.gis-workspace-preferences/1.0", "preferences": preferences}


@pytest.fixture
def home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A user workspace. The settings file is ``home / "preferences" / "gis-workspace.json"``."""
    monkeypatch.setenv("AGUAYLUZ_DATA_HOME", str(tmp_path / "ws"))
    return tmp_path / "ws"


def _stored(home: Path) -> Path:
    return home / "preferences" / "gis-workspace.json"


def test_settings_come_back_as_they_were_saved(client, home):
    assert client.get(PREFERENCES).json() == {"enabled": True, "reason": None, "preferences": None, "saved_at": None}
    settings = {"version": 1, "mode": "hydrology", "views": [{"id": "v1", "name": "Río Grande de Añasco"}]}
    response = client.post(PREFERENCES, json=_envelope(settings))
    assert response.status_code == 200
    saved = response.json()
    assert set(saved) == {"enabled", "saved_at"} and saved["enabled"] is True
    assert datetime.fromisoformat(saved["saved_at"].replace("Z", "+00:00")).tzinfo
    assert client.get(PREFERENCES).json() == {"enabled": True, "reason": None, "preferences": settings, "saved_at": saved["saved_at"]}
    document = json.loads(_stored(home).read_text(encoding="utf-8"))
    assert document == {**_envelope(settings), "saved_at": saved["saved_at"]}
    assert os.listdir(home / "preferences") == ["gis-workspace.json"]


@pytest.mark.parametrize("value", [None, "", "  ", str(ROOT)], ids=["unset", "empty", "blank", "the repository"])
def test_without_a_user_workspace_nothing_is_saved(client, monkeypatch, value):
    if value is None:
        monkeypatch.delenv("AGUAYLUZ_DATA_HOME", raising=False)
    else:
        monkeypatch.setenv("AGUAYLUZ_DATA_HOME", value)
    assert client.get(PREFERENCES).json() == {
        "enabled": False, "reason": "no_user_workspace", "preferences": None, "saved_at": None,
    }
    assert client.post(PREFERENCES, json=_envelope({"version": 1})).status_code == 409
    assert not (ROOT / "preferences").exists()


def test_a_link_to_the_repository_is_no_user_workspace(client, tmp_path, monkeypatch):
    link = tmp_path / "link"
    link.symlink_to(ROOT, target_is_directory=True)
    monkeypatch.setenv("AGUAYLUZ_DATA_HOME", str(link))
    assert client.get(PREFERENCES).json()["reason"] == "no_user_workspace"
    assert client.post(PREFERENCES, json=_envelope({"version": 1})).status_code == 409
    assert not (ROOT / "preferences").exists()


LARGE = json.dumps(_envelope({"version": 1, "mode": "x" * gw.MAX_PREFERENCES_BYTES})).encode()
JSON = {"Content-Type": "application/json"}


@pytest.mark.parametrize(("body", "headers", "status"), [
    (LARGE, JSON, 413),
    (b"{", JSON, 422),
    (json.dumps(_envelope({"version": 1, MARK: 1})).encode(), JSON, 422),
    (json.dumps(_envelope({"version": 9, "mode": MARK})).encode(), JSON, 422),
    (json.dumps(_envelope({"version": 1, "mode": MARK})).encode(), {}, 422),
    (json.dumps(_envelope({"version": 1, "mode": MARK})).encode(), {"Content-Type": "text/plain"}, 422),
    (json.dumps(_envelope({"version": 1, "mode": MARK})).encode(), {"Content-Type": "application/x-www-form-urlencoded"}, 422),
], ids=["too large", "not JSON", "unknown key", "wrong version", "no content type", "plain text", "a form"])
def test_a_refused_save_changes_nothing_and_repeats_nothing(client, home, caplog, body, headers, status):
    client.post(PREFERENCES, json=_envelope({"version": 1, "mode": "energy"}))
    before = _stored(home).read_bytes()
    with caplog.at_level(logging.DEBUG):
        response = client.post(PREFERENCES, content=body, headers=headers)
    assert response.status_code == status
    assert MARK not in response.text and MARK not in caplog.text
    assert _stored(home).read_bytes() == before
    assert os.listdir(home / "preferences") == ["gis-workspace.json"]


@pytest.mark.parametrize("content_type", ["application/json; charset=utf-8", "Application/JSON"])
def test_json_is_accepted_however_its_type_is_written(client, home, content_type):
    body = json.dumps(_envelope({"version": 1, "mode": "terrain"}))
    assert client.post(PREFERENCES, content=body, headers={"Content-Type": content_type}).status_code == 200


@pytest.mark.parametrize("number", ["1e15", "1"])
def test_the_longest_settings_can_be_read_back(client, home, number):
    """1e15 is stored as 1000000000000000.0. A 1 in a deep list would grow more if each stood on a line of its own."""
    head, tail = json.dumps(_envelope({"version": 1, "views": [[[[[["here"]]]]]]})).split('"here"')
    numbers = (gw.MAX_PREFERENCES_BYTES - len(head) - len(tail)) // len(f"{number},")
    body = head + ",".join([number] * numbers) + tail
    assert client.post(PREFERENCES, content=body, headers=JSON).status_code == 200
    assert _stored(home).stat().st_size > gw.MAX_PREFERENCES_BYTES
    assert client.get(PREFERENCES).json()["preferences"] == json.loads(body)["preferences"]


def test_a_body_of_exactly_the_limit_is_accepted(client, home):
    empty = len(json.dumps(_envelope({"version": 1, "mode": ""})))
    body = json.dumps(_envelope({"version": 1, "mode": "x" * (gw.MAX_PREFERENCES_BYTES - empty)})).encode()
    assert len(body) == 256 * 1024
    assert client.post(PREFERENCES, content=body, headers=JSON).status_code == 200


def test_a_save_needs_the_key_when_one_is_set(client, home, monkeypatch):
    monkeypatch.setattr(legacy, "_API_KEY", "right")
    for headers in ({}, {"Authorization": "Bearer wrong"}, {"Authorization": "right"}):
        # The key is asked for first: nothing else about the request or the server is told without it.
        assert client.post(PREFERENCES, content=LARGE, headers={**JSON, **headers}).status_code == 401
    assert not home.exists()
    response = client.post(PREFERENCES, json=_envelope({"version": 1}), headers={"Authorization": "Bearer right"})
    assert response.status_code == 200
    assert client.get(PREFERENCES).status_code == 200


def test_a_body_that_never_ends_is_refused_while_it_is_read(client, home):
    chunk, received, sent = b" " * 65_536, 0, []

    async def receive() -> dict[str, Any]:
        nonlocal received
        received += 1
        assert received < 20, "the body is read without a limit"
        return {"type": "http.request", "body": chunk, "more_body": True}

    async def send(message: dict[str, Any]) -> None:
        sent.append(message)

    scope = {
        "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "POST", "scheme": "http", "path": PREFERENCES,
        "raw_path": PREFERENCES.encode(), "query_string": b"", "root_path": "", "headers": [(b"content-type", b"application/json")],
        "client": ("127.0.0.1", 1), "server": ("127.0.0.1", 80),
    }
    asyncio.run(backend.app(scope, receive, send))
    assert sent[0]["status"] == 413
    assert received == gw.MAX_PREFERENCES_BYTES // len(chunk) + 1


def test_writers_at_the_same_time_leave_one_whole_document(client, home):
    documents = [{"version": 1, "mode": f"m{n}", "favourites": [f"f{n}"] * 2000} for n in range(12)]

    def save_and_read(settings: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        return client.post(PREFERENCES, json=_envelope(settings)).status_code, client.get(PREFERENCES).json()

    with ThreadPoolExecutor(8) as pool:
        answers = list(pool.map(save_and_read, documents))
    assert {status for status, _ in answers} == {200}
    assert all(seen["preferences"] in documents for _, seen in answers)
    assert json.loads(_stored(home).read_text(encoding="utf-8"))["preferences"] in documents
    assert os.listdir(home / "preferences") == ["gis-workspace.json"]


def _based_on(settings: dict[str, Any], seen: Any) -> dict[str, Any]:
    return {**_envelope(settings), "based_on": seen}


def test_a_save_that_names_an_older_file_is_refused_and_changes_nothing(client, home):
    """Two windows read the same file. The first to save wins, and the other is told to read again."""
    first = client.post(PREFERENCES, json=_based_on({"version": 1, "mode": "energy"}, None))
    assert first.status_code == 200
    seen = first.json()["saved_at"]
    assert client.post(PREFERENCES, json=_based_on({"version": 1, "views": [{"id": "one"}]}, seen)).status_code == 200
    before = _stored(home).read_bytes()

    for stale in (seen, None, "2000-01-01T00:00:00.000Z", ""):
        refused = client.post(PREFERENCES, json=_based_on({"version": 1, "mode": MARK}, stale))
        assert refused.status_code == 412
        assert MARK not in refused.text
    assert _stored(home).read_bytes() == before

    now = client.get(PREFERENCES).json()
    assert now["preferences"] == {"version": 1, "views": [{"id": "one"}]}
    merged = {"version": 1, "views": [{"id": "one"}, {"id": "other"}]}
    assert client.post(PREFERENCES, json=_based_on(merged, now["saved_at"])).status_code == 200
    assert client.get(PREFERENCES).json()["preferences"] == merged


def test_a_save_that_names_no_file_replaces_whatever_is_stored(client, home):
    """As before there was such a name: the packaged app's own check and a closing page save this way."""
    for mode in ("energy", "terrain"):
        assert client.post(PREFERENCES, json=_envelope({"version": 1, "mode": mode})).status_code == 200
    assert client.get(PREFERENCES).json()["preferences"] == {"version": 1, "mode": "terrain"}


@pytest.mark.parametrize("seen", [5, True, ["2026-12-28T00:00:00.000Z"], {"saved_at": None}])
def test_what_a_save_is_based_on_is_a_time_or_nothing(client, home, seen):
    assert client.post(PREFERENCES, json=_based_on({"version": 1}, seen)).status_code == 422
    assert not _stored(home).exists()


def test_a_save_over_a_file_that_cannot_be_read_names_nothing(client, home):
    _stored(home).parent.mkdir(parents=True)
    _stored(home).write_bytes(b"[]")
    assert client.get(PREFERENCES).json()["saved_at"] is None
    assert client.post(PREFERENCES, json=_based_on({"version": 1, "mode": "terrain"}, None)).status_code == 200
    assert client.get(PREFERENCES).json()["preferences"] == {"version": 1, "mode": "terrain"}


def test_of_many_saves_based_on_one_file_one_is_taken(client, home):
    seen = client.post(PREFERENCES, json=_envelope({"version": 1})).json()["saved_at"]
    documents = [{"version": 1, "mode": f"m{n}", "favourites": [f"f{n}"] * 2000} for n in range(12)]
    with ThreadPoolExecutor(8) as pool:
        answers = list(pool.map(lambda settings: client.post(PREFERENCES, json=_based_on(settings, seen)).status_code, documents))
    assert sorted(answers) == [200] + [412] * 11
    assert client.get(PREFERENCES).json()["preferences"] == documents[answers.index(200)]


def test_two_saves_in_one_millisecond_have_two_times(client, home, monkeypatch):
    """Otherwise a save based on the first would be taken for one based on the second."""
    class Stopped(datetime):
        @classmethod
        def now(cls, tz: Any = None) -> datetime:
            return datetime(2026, 12, 28, 12, 0, 0, tzinfo=timezone.utc)

    monkeypatch.setattr(api, "datetime", Stopped)
    times = [client.post(PREFERENCES, json=_envelope({"version": 1, "mode": mode})).json()["saved_at"] for mode in "abc"]
    assert times == ["2026-12-28T12:00:00.000Z", "2026-12-28T12:00:00.001Z", "2026-12-28T12:00:00.002Z"]
    assert client.post(PREFERENCES, json=_based_on({"version": 1}, times[1])).status_code == 412


@pytest.mark.parametrize("damage", [
    b"", b'{"contract_version": "Quebrada-Honda-4711', b"\xff\xfe", b"[]",
    json.dumps(_envelope({"version": 1})).encode(), json.dumps({**_envelope({"version": 7, "mode": MARK}), "saved_at": "x"}).encode(),
], ids=["empty", "cut off", "not UTF-8", "a list", "no time", "another version"])
def test_a_damaged_file_is_reported_and_replaced_by_the_next_save(client, home, caplog, damage):
    _stored(home).parent.mkdir(parents=True)
    _stored(home).write_bytes(damage)
    with caplog.at_level(logging.DEBUG):
        response = client.get(PREFERENCES)
    assert response.status_code == 200
    assert response.json() == {"enabled": True, "reason": "stored_file_unusable", "preferences": None, "saved_at": None}
    assert MARK not in caplog.text
    assert _stored(home).read_bytes() == damage

    assert client.post(PREFERENCES, json=_envelope({"version": 1, "mode": "terrain"})).status_code == 200
    assert client.get(PREFERENCES).json()["preferences"] == {"version": 1, "mode": "terrain"}


def _a_folder(path: Path) -> None:
    path.mkdir(parents=True)
    (path / "note.txt").write_text(MARK)


def _a_file_as_the_folder(path: Path) -> None:
    path.parent.parent.mkdir(parents=True)
    path.parent.write_text(MARK)


def _a_link_to_nowhere_as_the_folder(path: Path) -> None:
    path.parent.parent.mkdir(parents=True)
    path.parent.symlink_to("nowhere")


@pytest.mark.parametrize(("block", "reason", "kept"), [
    (_a_folder, "stored_file_unusable", lambda aside: (aside / "note.txt").read_text() == MARK),
    (_a_file_as_the_folder, "stored_file_unusable", lambda aside: aside.read_text() == MARK),
    (_a_link_to_nowhere_as_the_folder, None, lambda aside: os.readlink(aside) == "nowhere"),
])
def test_what_a_save_cannot_replace_is_put_aside_and_kept(client, home, block, reason, kept):
    block(_stored(home))
    answer = client.get(PREFERENCES)
    assert (answer.status_code, answer.json()["reason"], answer.json()["preferences"]) == (200, reason, None)

    for mode in ("terrain", "geology"):
        assert client.post(PREFERENCES, json=_envelope({"version": 1, "mode": mode})).status_code == 200
        assert client.get(PREFERENCES).json()["preferences"] == {"version": 1, "mode": mode}
    aside, = home.rglob("*.unusable-*")
    assert kept(aside)


@pytest.mark.parametrize("kind", ["a pipe", "a file without end"])
def test_a_thing_that_cannot_be_the_settings_is_not_read(client, home, monkeypatch, kind):
    """Reading the pipe would never return, and reading the file would fill the memory."""
    path = _stored(home)
    path.parent.mkdir(parents=True)
    if kind == "a pipe":
        os.mkfifo(path)
    else:
        with path.open("wb") as file:
            file.truncate(api._MAX_STORED_BYTES + 1)

    def read(_: Path) -> bytes:
        raise AssertionError("it was read")

    with monkeypatch.context() as patch:
        patch.setattr(Path, "read_bytes", read)
        assert client.get(PREFERENCES).json()["reason"] == "stored_file_unusable"
    assert client.post(PREFERENCES, json=_envelope({"version": 1, "mode": "terrain"})).status_code == 200
    assert client.get(PREFERENCES).json()["preferences"] == {"version": 1, "mode": "terrain"}


def test_a_save_is_written_out_whole_before_it_takes_the_place_of_the_old_file(client, home, monkeypatch):
    """After a power cut either the old file is there or the new one, never an empty one."""
    client.post(PREFERENCES, json=_envelope({"version": 1, "mode": "energy"}))
    steps, sync, swap = [], os.fsync, os.replace

    def synced(handle: int) -> None:
        sync(handle)
        steps.append(("written out", os.fstat(handle).st_size))

    def swapped(source: str, target: Path) -> None:
        # A swap is one step only inside one file system, so the new file has to lie beside the old one.
        steps.append(("swapped", os.path.getsize(source), Path(source).parent == Path(target).parent))
        swap(source, target)

    monkeypatch.setattr(api.os, "fsync", synced)
    monkeypatch.setattr(api.os, "replace", swapped)
    assert client.post(PREFERENCES, json=_envelope({"version": 1, "mode": "terrain"})).status_code == 200
    size = _stored(home).stat().st_size
    assert steps == [("written out", size), ("swapped", size, True)]


def test_reading_and_saving_take_turns(client, running, home, monkeypatch):
    """Windows cannot replace a file that is being read, and two manifests at once would read the same large files twice."""
    held = {}

    def watch(name: str, lock: Any) -> None:
        inner = getattr(api, name)

        def called(*args: Any) -> Any:
            held[name] = lock.locked()
            return inner(*args)

        monkeypatch.setattr(api, name, called)

    watch("_replace", api._preferences_lock)
    watch("_stored_bytes", api._preferences_lock)
    watch("_readings", api._manifest_lock)
    client.post(PREFERENCES, json=_envelope({"version": 1}))
    client.get(PREFERENCES)
    running()
    assert held == {"_replace": True, "_stored_bytes": True, "_readings": True}
    assert not api._preferences_lock.locked() and not api._manifest_lock.locked()


@pytest.mark.parametrize(("error", "tries"), [
    (OSError(28, f"No space left on device: {MARK}"), 1), (PermissionError(13, f"In use: {MARK}"), 5),
], ids=["the disk is full", "the file is always in use"])
def test_a_save_that_fails_keeps_the_old_file(client, home, monkeypatch, caplog, error, tries):
    client.post(PREFERENCES, json=_envelope({"version": 1, "mode": "energy"}))
    before, tried = _stored(home).read_bytes(), []

    def refused(*_: Any) -> None:
        tried.append(1)
        raise error

    monkeypatch.setattr(api.os, "replace", refused)
    monkeypatch.setattr(api.time, "sleep", lambda _: None)
    with caplog.at_level(logging.DEBUG):
        response = client.post(PREFERENCES, json=_envelope({"version": 1, "mode": MARK}))
    assert len(tried) == tries
    assert response.status_code == 500
    assert "could not be written" in response.json()["detail"]
    assert MARK not in response.text and MARK not in caplog.text
    assert _stored(home).read_bytes() == before
    assert os.listdir(home / "preferences") == ["gis-workspace.json"]


def test_a_file_that_another_program_holds_open_is_tried_again(client, home, monkeypatch):
    """Windows refuses the swap for as long as, say, a virus scanner reads the old file."""
    swap, tries, pauses = os.replace, [], []

    def held_twice(source: str, target: Path) -> None:
        tries.append(target)
        if len(tries) < 3:
            raise PermissionError(13, "in use")
        swap(source, target)

    monkeypatch.setattr(api.os, "replace", held_twice)
    monkeypatch.setattr(api.time, "sleep", pauses.append)
    assert client.post(PREFERENCES, json=_envelope({"version": 1, "mode": "geology"})).status_code == 200
    assert (len(tries), len(pauses)) == (3, 2)
    assert client.get(PREFERENCES).json()["preferences"]["mode"] == "geology"


def test_saving_the_settings_is_the_only_write_and_not_for_guests():
    paths = {path: set(item) for path, item in backend.app.openapi()["paths"].items() if path.startswith("/gis-workspace")}
    assert paths == {MANIFEST: {"get"}, PREFERENCES: {"get", "post"},
                     "/gis-workspace/watersheds": {"get"}, "/gis-workspace/watersheds/{huc10}": {"get"}}
    assert not any("gis-workspace" in rule for rule in desktop_config.LAUNCHPAD["guest_guard"]["allow"])


# --- The report for the other repositories ---------------------------------------------------------------------------


def test_the_impact_report_follows_its_schema():
    """Git ignores new files in reports/, so this one was added by force. If it got lost, this test fails."""
    report = json.loads((ROOT / "reports" / "federation_spatial_impact_gis_workspace_v1.json").read_text(encoding="utf-8"))
    schema = json.loads((ROOT / "schemas" / "federation_spatial_impact_report_v1.schema.json").read_text(encoding="utf-8"))
    jsonschema.validate(report, schema)
    consumers = schema["properties"]["affected_consumers"]["items"]["properties"]["repo"]["enum"]
    assert [consumer["repo"] for consumer in report["affected_consumers"]] == consumers
    assert all(consumer["reason"] for consumer in report["affected_consumers"])
    assert set(report["gates"]) == set(schema["properties"]["gates"]["required"])
