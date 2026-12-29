"""Routes of the GIS workspace: the layer manifest and the saved view settings.

* ``GET  /gis-workspace/manifest``     -- what each map layer holds, where it comes from, what is not known
* ``GET  /gis-workspace/preferences``  -- the layout and view choices saved in the user workspace
* ``POST /gis-workspace/preferences``  -- replace them; the only write here, behind the API key

The counts come from the lists and loaders the map is served from (``main.py``,
``hydromet_api.py``, ``drought_ops_api.py``, ``hydro_inventory_api.py``), so the manifest describes
what the map gets. The rules are in ``src/aguayluz/gis_workspace.py``, the hand-written values in
``config/gis_workspace_layers.json``. See docs/GIS_VIEWER_API.md, "GIS workspace".
"""

from __future__ import annotations

import json
import logging
import os
import stat
import tempfile
import threading
import time
from collections import Counter
from collections.abc import Callable, Iterable
from dataclasses import asdict, replace
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from hashlib import sha256
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from aguayluz import gis_workspace as gw
from aguayluz import gis_workspace_watershed as ws
from aguayluz import hydro_inventory as hi
from aguayluz import hydro_watershed as hw
from aguayluz.hydromet import store
from server.backend import drought_ops_api, gis_wiring, hydro_inventory_api, hydromet_api
from server.backend import main as legacy

logger = logging.getLogger(__name__)
router = APIRouter(tags=["gis-workspace"])

CONFIG_PATH = gis_wiring.REPO_ROOT / "config" / "gis_workspace_layers.json"

Readings = dict[str, gw.LayerReading]

#: What a damaged data file raises. It costs the layers that need the file, not the whole manifest.
_UNREADABLE = (OSError, ValueError, LookupError, TypeError, AttributeError, ArithmeticError, RecursionError)

#: Point layers of the hydrologic inventory, and the feature type each of them draws.
_INVENTORY_POINTS = {
    "tanks": "tank",
    "pump_stations": "pump_station",
    "wells": "well",
    "springs": "spring",
    "intakes": "intake",
    "treatment_plants": "treatment_plant",
    "wastewater_plants": "wastewater_plant",
    "dams": "dam",
    "inventory_gauges": "gauge",
}
_INVENTORY = "The hydrologic inventory (data/hydro)"
_INVENTORY_RECEIPT = f"data/{hi.HYDRO_DIR}/{hi.RECEIPT_FILE}"
_HYDROMET_RECEIPT = "data/hydromet_receipts.json"
_WEEKLY = "The weekly refresh (scripts/refresh.py) writes it."


class _NoData(Exception):
    """A layer has no data to read. The text becomes its ``unavailable_reason``."""


@lru_cache(maxsize=1)
def _config() -> dict[str, Any]:
    config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    gw.check_config(config, gis_wiring.gis_catalog())
    return config


# --- Reading, and what happens when it fails ----------------------------------------------------


def _guarded(layer_ids: Iterable[str], source: str, reader: Callable[..., Readings], *args: Any) -> Readings:
    """Run a reader. If it fails, its own layers say why and all others stay as they are."""
    try:
        readings = reader(*args)
        _sendable([asdict(reading) for reading in readings.values()])
        return readings
    except _NoData as missing:
        reason = str(missing)
    except _UNREADABLE as error:
        logger.warning("gis workspace: %s could not be read (%s)", source, type(error).__name__)
        reason = f"{source} could not be read."
    return {layer_id: gw.LayerReading(reason=reason) for layer_id in layer_ids}


def _sendable(value: Any) -> Any:
    """``value``, if a JSON answer can hold it.

    Python reads NaN, Infinity and half a character from a data file without a word. They only fail
    while the answer is sent, and then all of it is lost: the manifest, or the list a layer is drawn from.
    """
    # `sorted` makes a list of the set of geometry types in a reading.
    json.dumps(value, allow_nan=False, ensure_ascii=False, default=sorted).encode("utf-8")
    return value


def _no_such_number(name: str) -> Any:
    raise ValueError(f"{name} is not JSON")


def _shape_file(path: Path) -> list[dict[str, Any]]:
    """The shapes of a file that the map gets as it is. For one NaN or Infinity in it the browser refuses the whole file."""
    return json.loads(path.read_text(encoding="utf-8"), parse_constant=_no_such_number)["features"]


def _data_file(folder: Path, name: str, hint: str = "") -> Path:
    """A file of a data folder. Several loaders answer a missing one with an empty list, so ask first."""
    path = folder / name
    if not path.is_file():
        raise _NoData(f"data/{name} is missing. {hint}".rstrip())
    return path


def _file_state(path: Path) -> tuple[str, int, int] | None:
    if not path.is_file():
        return None
    state = path.stat()
    return str(path), state.st_mtime_ns, state.st_size


_held: dict[str, tuple[tuple[Any, ...], Any]] = {}


def _remembered(name: str, inputs: Iterable[Any], reader: Callable[[], Any]) -> Any:
    """What ``reader`` found last time, for as long as its inputs are equal.

    A path stands for the state of its file. The lists the server holds are inputs themselves: they
    are the same objects from one call to the next, which makes the comparison cheap. Damaged content
    is held as well, since reading it again takes as long and fails again. An OSError can pass by itself.
    """
    key = tuple(_file_state(item) if isinstance(item, Path) else item for item in inputs)
    held = _held.get(name)
    if held is None or held[0] != key:
        try:
            found = reader()
        except OSError:
            raise
        except _UNREADABLE as error:
            found = error
        held = _held[name] = (key, found)
    if isinstance(held[1], Exception):
        # Without its old traceback, which would grow with every call and keep what was read until then.
        raise held[1].with_traceback(None)
    return held[1]


# --- Layers from the lists main.py holds ----------------------------------------------------------


def _served_file(name: str, served: Any) -> dict[str, Any]:
    """Path and hash of the file whose content the server read at start-up and holds as ``served``.

    No rows only means "read, and holds nothing" when they came from the file: for a missing one the
    server holds an empty list as well, and still does after the file has arrived. A refresh can replace
    the file under a running server: its hash is given only while the server still holds that content.
    """
    path = legacy.DATA / name
    mtime_ns, parsed = legacy._file_cache.get(path, (None, None))
    if not (served.get("features") if isinstance(served, dict) else served):
        _data_file(legacy.DATA, name)
        if parsed is not served:
            raise _NoData(f"data/{name} was written after the server had read its data. A restart reads it.")
    current = parsed is served and path.is_file() and path.stat().st_mtime_ns == mtime_ns
    return {"paths": [f"data/{name}"], "sha256": hi.cached_file_sha256(path) if current else None}


_ASSET_LAYERS = ("water_infrastructure", "water_monitoring_sites", "wastewater_assets", "power_assets", "other_assets")


def _assets(infrastructure: list[str]) -> Readings:
    source = _served_file("utility_assets.jsonl", legacy._assets)

    def read() -> Readings:
        readings = {layer_id: gw.LayerReading(**source) for layer_id in _ASSET_LAYERS}
        for asset in _sendable(legacy._assets):
            reading = readings[gw.asset_layer(asset, infrastructure)]
            reading.add(asset, "asset", gw.point_extent(gw.point_of(asset)))
        return readings

    return _remembered("assets", [legacy._assets, source], read)


_ALERT_LAYERS = ("hazard_alerts", "other_alerts")


def _alerts() -> Readings:
    source = _served_file("alert_events.jsonl", legacy._alerts)

    def read() -> Readings:
        readings = {}
        everything = _sendable(legacy._alerts)
        for layer_id in _ALERT_LAYERS:
            rows = [alert for alert in everything if gw.alert_layer(alert) == layer_id]
            alerts = [alert for alert in rows if not gw.is_placeholder_alert(alert)]
            reading = readings[layer_id] = gw.LayerReading(
                **source, temporal_extent=gw.time_range(alert.get("start_at") for alert in alerts)
            )
            for alert in alerts:
                reading.add(alert, "alert", gw.point_extent(gw.point_of(alert, "longitude", "latitude")))
            reading.leave_out(len(rows) - len(alerts), "Placeholder rows (source_ref starts with seed://), not alerts.")
        return readings

    return _remembered("alerts", [legacy._alerts, source], read)


def _event_files() -> list[str]:
    """The files ``GET /events`` is served from. The live outage file may be absent: the server runs without it."""
    for path in legacy._EVENT_SOURCE_PATHS:
        _data_file(path.parent, path.name)
    live = [legacy._live_event_path] if legacy._live_event_path.is_file() else []
    return [f"data/{path.name}" for path in (*legacy._EVENT_SOURCE_PATHS, *live)]


def _service_events() -> Readings:
    paths, events = _event_files(), legacy._current_events()

    def read() -> Readings:
        reading = gw.LayerReading(paths=paths, temporal_extent=gw.time_range(e.get("start_time") for e in events))
        for event, point in zip(_sendable(events), gw.event_points(events, legacy._assets), strict=True):
            reading.add(event, "event", gw.point_extent(point))
        return {"service_events": reading}

    return _remembered("events", [paths, events, legacy._assets], read)


def _outlines(layer_id: str, name: str) -> Readings:
    """The municipio or barrio polygons."""
    collection = {"municipios": legacy._municipios_geojson, "barrios": legacy._barrios_geojson}[name]
    source = _served_file(f"geo/pr_{name}.geojson", collection)

    def read() -> Readings:
        reading = gw.LayerReading(**source)
        for shape in _sendable(collection).get("features") or []:
            reading.add(shape["properties"], name.removesuffix("s"), gw.shape_extent(shape.get("geometry")))
        return {layer_id: reading}

    return _remembered(layer_id, [collection, source], read)


# --- What the municipios can be coloured by ---------------------------------------------------------


def _municipio_status() -> Readings:
    subjects: Readings = {
        **_guarded(["drought"], "The drought files", _drought_subject),
        **_guarded(["event_density"], "The event files", _event_density_subject),
        **_guarded(["rainfall"], "data/hydromet_records.jsonl", _rainfall_subject),
    }
    outlines = _guarded(["status"], "data/geo/pr_municipios.geojson", _outlines, "status", "municipios")["status"]
    reason = outlines.reason
    if reason is None and all(subject.reason for subject in subjects.values()):
        reason = "None of its subjects has data."
    # The hash belongs to the outlines alone; what the layer shows comes from the subjects' files too.
    return {"municipio_status": replace(outlines, reason=reason, subjects=subjects, sha256=None)}


def _drought_subject() -> Readings:
    folder = drought_ops_api.DATA_DIR
    # GET /drought/summary, which the map colours by, answers without municipios while the footprint is missing.
    names = (drought_ops_api.MUNICIPIO_FILE, drought_ops_api.CURRENT_FILE)
    table, footprint = (_data_file(folder, name, _WEEKLY) for name in names)

    def read() -> Readings:
        # That route skips what it cannot read. This raises, so that the rest of a cut table is not taken for all of it.
        store.read_jsonl(table)
        summary = _sendable(drought_ops_api.drought_summary_document())
        municipios = summary["municipios"]
        if summary["status"] != "available" or (not municipios and table.stat().st_size):
            raise ValueError("no usable content")
        return {"drought": gw.LayerReading(
            paths=[f"data/{name}" for name in names],
            records=len(municipios),
            temporal_extent=gw.time_range([summary["municipio_date"]]),
        )}

    return _remembered("drought", [table, footprint], read)


def _event_density_subject() -> Readings:
    # Without the outlines the server knows no municipio, and every event would count as one without a municipio.
    outlines = _served_file("geo/pr_municipios.geojson", legacy._municipios_geojson)
    paths = [*_event_files(), *outlines["paths"]]
    events, names = legacy._current_events(), legacy._MUNICIPIO_GEOID_BY_NAME

    def read() -> Readings:
        density = gis_wiring._response_json(legacy.municipios_event_density(type=None, since=None, until=None))
        reading = gw.LayerReading(
            paths=paths,
            records=len(density["by_geoid"]),
            temporal_extent=gw.time_range(e.get("start_time") for e in events if e.get("municipality") in names),
        )
        reading.leave_out(density["unresolved_count"], "Events that do not name a municipio of the map.")
        return {"event_density": reading}

    return _remembered("event_density", [paths, events, names], read)


def _rainfall_subject() -> Readings:
    """The newest data day, which is what ``GET /hydromet/rainfall`` answers with."""
    folder = hydromet_api.DATA_DIR
    files = store.hydromet_paths(folder)
    _data_file(folder, files.records.name)

    def read() -> Readings:
        by_day = hydromet_api._rainfall_records(store.load_records(folder), "1day")
        rows = _sendable([hydromet_api._rainfall_row(record, "1day") for record in by_day.get(max(by_day, default=""), [])])
        reading = gw.LayerReading(
            paths=[f"data/{files.records.name}"],
            records=sum(row["obs_mean_in"] is not None for row in rows),
            temporal_extent=gw.time_range(row[side] for row in rows for side in ("observed_from", "observed_to")),
        )
        reading.refreshed(_last_success("stage_iv_pr"), _HYDROMET_RECEIPT)
        return {"rainfall": reading}

    return _remembered("rainfall", [files.records, files.receipts], read)


# --- Gauges and the drought map ------------------------------------------------------------------------


def _last_success(source_id: str) -> str | None:
    """When a hydromet source last answered. The receipt only gives this time, so a bad one costs no layer."""
    try:
        return store.load_receipts(hydromet_api.DATA_DIR)["sources"][source_id]["last_success_utc"]
    except _UNREADABLE:
        return None


def _river_gauges() -> Readings:
    folder = hydromet_api.DATA_DIR
    files = store.hydromet_paths(folder)
    state = _data_file(folder, files.gauge_state.name)

    def read() -> Readings:
        rows = _sendable(hydromet_api._gauge_rows(hydromet_api._now()))
        reading = gw.LayerReading(
            paths=[f"data/{state.name}"],
            sha256=hi.cached_file_sha256(state),
            temporal_extent=gw.time_range((row.get("observed") or {}).get("valid_time") for row in rows),
        )
        reading.refreshed(_last_success("nwps_gauges"), _HYDROMET_RECEIPT)
        for row in rows:
            reading.add(row, "gauge", gw.point_extent(gw.point_of(row, "longitude", "latitude")))
        return {"river_gauges": reading}

    return _remembered("river_gauges", [state, files.receipts], read)


def _drought_footprint() -> Readings:
    name = drought_ops_api.CURRENT_FILE
    path = _data_file(drought_ops_api.DATA_DIR, name, _WEEKLY)

    def read() -> Readings:
        document = _sendable(json.loads(path.read_text(encoding="utf-8")))
        reading = gw.LayerReading(
            paths=[f"data/{name}"],
            sha256=hi.cached_file_sha256(path),
            temporal_extent=gw.time_range([document["map_date"]]),
        )
        reading.refreshed(document.get("retrieved_at"), f"data/{name}")
        for shape in document["footprint"]["features"]:
            reading.add(shape.get("properties") or {}, None, gw.shape_extent(shape.get("geometry")))
        return {"drought_footprint": reading}

    return _remembered("drought_footprint", [path], read)


# --- The hydrologic inventory -------------------------------------------------------------------------


def _inventory_paths() -> list[Path]:
    folder = hydro_inventory_api.DATA_DIR / hi.HYDRO_DIR
    others = (hi.LINKS_FILE, hi.CONFLICTS_FILE, hi.RECEIPT_FILE)
    return [*sorted(folder.glob(hi.FEATURES_FILE.format("*"))), *(folder / name for name in others)]


def _inventory() -> dict[str, Any]:
    """The inventory as its own routes serve it."""
    return _remembered("inventory", _inventory_paths(), hydro_inventory_api._data)


def _inventory_if_any() -> dict[str, Any] | None:
    """The inventory, or None: the shapes can be drawn without it."""
    try:
        data = _inventory()
    except _UNREADABLE:
        return None
    return data if data["features"] else None


def _stages(receipt: dict[str, Any] | None) -> list[dict[str, Any]]:
    """The receipts of the ingest stages, or none when the inventory has no receipt."""
    return list((receipt or {}).get("stage_receipts", {}).values())


def _last_run(inventory: dict[str, Any] | None, sources: set[str]) -> str | None:
    """When the newest ingest stage that fetched one of these sources ran."""
    stages = _stages((inventory or {}).get("receipt"))
    runs = gw.time_range(stage.get("run_utc") for stage in stages if not sources.isdisjoint(stage.get("ledgers", ())))
    return runs["to"] if runs else None


def _inventory_points(layer_id: str, feature_type: str) -> Readings:
    name = f"{hi.HYDRO_DIR}/{hi.FEATURES_FILE.format(feature_type)}"
    path = _data_file(hydro_inventory_api.DATA_DIR, name)

    def read() -> Readings:
        inventory = _inventory()
        records = [record for record in inventory["features"] if record["feature_type"] == feature_type]
        reading = gw.LayerReading(paths=[f"data/{name}"], sha256=hi.cached_file_sha256(path))
        for record in records:
            reading.add(record, "hydro", gw.point_extent(gw.point_of(record)))
        sources = {source for record in records for source in record["sources"]}
        reading.refreshed(_last_run(inventory, sources), _INVENTORY_RECEIPT)
        return {layer_id: reading}

    return _remembered(layer_id, _inventory_paths(), read)


def _aquifers() -> Readings:
    """Records of the inventory, drawn by the polygons the ingest kept; several polygons can share a record."""
    folder = hydro_inventory_api.DATA_DIR
    shape_file = _data_file(folder, f"geo/{hi.AQUIFER_GEOJSON}")
    name = f"{hi.HYDRO_DIR}/{hi.FEATURES_FILE.format('aquifer')}"
    _data_file(folder, name)

    def read() -> Readings:
        inventory = _inventory()
        outlines: dict[str, list[gw.Extent]] = {}
        excluded: Counter[str] = Counter()
        for shape in _shape_file(shape_file):
            properties = shape["properties"]
            extent = gw.shape_extent(shape.get("geometry"))
            if properties["disposition"] != "RETAINED":
                excluded[properties["exclusion_reason"]] += 1
            elif extent is not None:
                outlines.setdefault(hi.aquifer_feature_id(properties["group_key"]), []).append(extent)
        reading = gw.LayerReading(
            paths=[f"data/geo/{hi.AQUIFER_GEOJSON}", f"data/{name}"],
            sha256=hi.cached_file_sha256(shape_file),
            shape_count=sum(len(extents) for extents in outlines.values()),
        )
        reading.refreshed(_last_run(inventory, {"ha730_polygons"}), _INVENTORY_RECEIPT)
        for record in inventory["features"]:
            if record["feature_type"] == "aquifer":
                first, *others = outlines.get(record["feature_id"], [None])
                reading.add(record, "hydro", first)
                for extent in others:
                    reading.widen(extent)
        for reason, count in sorted(excluded.items()):
            reading.leave_out(count, f"Polygons that are not drawn: {reason}.")
        return {"aquifers": reading}

    return _remembered("aquifers", [shape_file, *_inventory_paths()], read)


def _tiles(kind: str) -> list[str]:
    """The geometry tiles of one kind. Only the ingest receipt can tell that one is lost: without it there is no count."""
    folder = hydro_inventory_api.DATA_DIR
    found = {f"{kind}/{path.name}" for path in (folder / "geo" / kind).glob("*.geojson")}
    if not found:
        raise _NoData(f"data/geo/{kind} holds no tiles.")
    # Read here and not through the inventory, which a damaged record file would take away as well.
    receipt = _data_file(folder, f"{hi.HYDRO_DIR}/{hi.RECEIPT_FILE}", "It says which geometry tiles there are.")
    written = [tile for stage in _stages(legacy._load_json(receipt)) for tile in stage.get("geometry_bytes") or ()]
    named = {tile for tile in written if tile.startswith(f"{kind}/")}
    if not named:
        raise _NoData(f"{_INVENTORY_RECEIPT} names no tile of data/geo/{kind}, so a lost one would not be noticed.")
    return sorted(named | found)


def _shapes(
    layer: dict[str, Any],
    names: list[str],
    keep: Callable[[dict[str, Any]], bool] = lambda properties: True,
    left_out: Callable[[int, list[dict[str, Any]]], tuple[int, str]] = lambda skipped, records: (0, ""),
) -> Readings:
    """A layer of outlines or lines. ``keep`` picks its shapes out of the files it is drawn from.

    ``left_out`` gets the number of shapes not kept and the inventory's records, and says how many
    entries the counts do not include and why.
    """
    paths = [_data_file(hydro_inventory_api.DATA_DIR, f"geo/{name}") for name in names]
    layer_id, dataset = layer["layer_id"], layer["dataset_id"]

    def read() -> Readings:
        inventory = _inventory_if_any()
        reading = gw.LayerReading(
            paths=[f"data/geo/{name}" for name in names],
            sha256=hi.cached_file_sha256(paths[0]) if len(paths) == 1 else None,
        )
        skipped = 0
        record_ids: dict[str, str] = {}
        for path in paths:
            for shape in _shape_file(path):
                properties = shape["properties"]
                if not keep(properties):
                    skipped += 1
                    continue
                reading.add(properties, "hydro", gw.shape_extent(shape.get("geometry")))
                record_ids[properties["id"]] = gw.shape_record_id(
                    properties["id"], properties, layer["shape_records"]["prefixes"]
                )
        reading.refreshed(_last_run(inventory, {dataset}), _INVENTORY_RECEIPT)
        if inventory is not None:
            unmatched = [shape_id for shape_id, record_id in record_ids.items() if record_id not in inventory["by_id"]]
            reading.exceptions = _records_by_claim(inventory["features"], dataset, unmatched)
        reading.leave_out(*left_out(skipped, inventory["features"] if inventory else []))
        return {layer_id: reading}

    return _remembered(layer_id, [*paths, *_inventory_paths()], read)


def _records_by_claim(records: list[dict[str, Any]], dataset: str, shape_ids: list[str]) -> dict[str, str | None]:
    """The records that took these shapes in under another id: a merged record keeps the claims it was built from."""
    if not shape_ids:
        return {}
    by_claim = {claim_id: record["feature_id"] for record in records for claim_id in record.get("claim_ids") or ()}
    # The claim id as hydro_inventory.claim() builds it.
    return {i: by_claim.get("HCL_" + hi.canonical_sha256([dataset, i])[:16]) for i in shape_ids}


def _records_without_outline(skipped: int, records: list[dict[str, Any]]) -> tuple[int, str]:
    outlined = {"usgs_nhd_waterbodies", "usfws_nwi"}
    count = sum(r["feature_type"] in ("waterbody", "reservoir") and outlined.isdisjoint(r["sources"]) for r in records)
    return count, "Waterbodies and reservoirs of the inventory for which no outline exists."


# --- The manifest ------------------------------------------------------------------------------------------


def _readings(layers: dict[str, dict[str, Any]]) -> Readings:
    readings = {
        **_guarded(_ASSET_LAYERS, "data/utility_assets.jsonl", _assets, layers["water_infrastructure"]["asset_subtypes"]),
        **_guarded(_ALERT_LAYERS, "data/alert_events.jsonl", _alerts),
        **_guarded(["service_events"], "The event files", _service_events),
        **_guarded(["municipios"], "data/geo/pr_municipios.geojson", _outlines, "municipios", "municipios"),
        **_guarded(["barrios"], "data/geo/pr_barrios.geojson", _outlines, "barrios", "barrios"),
        **_municipio_status(),
        **_guarded(["river_gauges"], "data/nwps_gauge_state.jsonl", _river_gauges),
        **_guarded(["drought_footprint"], f"data/{drought_ops_api.CURRENT_FILE}", _drought_footprint),
        **_guarded(["aquifers"], f"data/geo/{hi.AQUIFER_GEOJSON} or the hydrologic inventory (data/hydro)", _aquifers),
        **_guarded(
            ["watersheds"], "data/geo/pr_watersheds.geojson", _shapes, layers["watersheds"], ["pr_watersheds.geojson"],
            lambda properties: properties["level"] == "huc10",
            lambda skipped, records: (skipped, "Larger basins (HUC8) in the same file."),
        ),
        **_guarded(
            ["waterbodies"], "data/geo/pr_waterbodies.geojson", _shapes, layers["waterbodies"],
            ["pr_waterbodies.geojson"], lambda properties: True, _records_without_outline,
        ),
        **_guarded(
            ["streams_canals"], f"data/geo/streams or {_INVENTORY_RECEIPT}",
            lambda: _shapes(layers["streams_canals"], _tiles("streams")),
        ),
    }
    for layer_id, kind in (("wetlands", "wetland"), ("ponds_lakes", "waterbody")):
        readings |= _guarded(
            [layer_id], f"data/geo/wetlands or {_INVENTORY_RECEIPT}",
            lambda i=layer_id, k=kind: _shapes(layers[i], _tiles("wetlands"), lambda properties: properties["kind"] == k),
        )
    for layer_id, feature_type in _INVENTORY_POINTS.items():
        readings |= _guarded([layer_id], _INVENTORY, _inventory_points, layer_id, feature_type)
    return readings


#: Guards ``_held``. The first call reads several large files; a second one waits instead of reading them too.
_manifest_lock = threading.Lock()


@router.get("/gis-workspace/manifest")
def workspace_manifest() -> JSONResponse:
    """What each layer of the map holds, where it comes from, and what is not known about it."""
    config = _config()
    with _manifest_lock:
        readings = _readings({layer["layer_id"]: layer for layer in config["layers"]})
    return JSONResponse(gw.build_manifest(config, gis_wiring.gis_catalog(), readings))



# --- Watershed answers: read-only, fail closed and source-local -------------------------------


def _watershed_bytes(root: Path, path: Path, *, jsonl: bool = False) -> tuple[Any, dict[str, Any]]:
    """Hash exactly the bytes parsed; a changing file is not a verified snapshot."""
    name = f"data/{path.relative_to(root).as_posix()}"
    with path.open("rb") as handle:
        before = os.fstat(handle.fileno())
        payload = handle.read()
        after = os.fstat(handle.fileno())
    if (before.st_mtime_ns, before.st_size, before.st_ino) != (after.st_mtime_ns, after.st_size, after.st_ino):
        raise _NoData(f"{name} changed while it was being read.")
    if jsonl:
        doc = [json.loads(line, parse_constant=_no_such_number) for line in payload.decode("utf-8").splitlines() if line.strip()]
        if not all(isinstance(row, dict) for row in doc):
            raise ValueError("not a list of records")
    else:
        doc = json.loads(payload, parse_constant=_no_such_number)
    receipt = {"path": name, "byte_sha256": sha256(payload).hexdigest(), "bytes": len(payload),
               "file_modified_at": datetime.fromtimestamp(before.st_mtime, timezone.utc).isoformat()}
    return doc, receipt


def _watershed_shapes() -> tuple[list[dict[str, Any]], dict[str, Any]]:
    root = hydro_inventory_api.DATA_DIR
    document, receipt = _watershed_bytes(root, root / "geo" / "pr_watersheds.geojson")
    shapes = [f for f in document["features"] if f["properties"]["level"] == "huc10"]
    ids = [f["properties"]["id"] for f in shapes]
    if (len(shapes) != 29 or len(set(ids)) != 29
            or any(not isinstance(i, str) or not i.startswith("HUC10:") or len(i) != 16 or not i[6:].isdigit() for i in ids)
            or any(gw.shape_extent(f["geometry"]) is None or f["geometry"]["type"] not in ("Polygon", "MultiPolygon") for f in shapes)):
        raise _NoData("The simplified HUC10 layer does not contain 29 distinct usable polygons.")
    # Exercise the existing index on the exact shapes before claiming readiness.
    hi.PolygonIndex(shapes)
    return shapes, receipt


def _watershed_list(shapes: list[dict[str, Any]], receipt: dict[str, Any]) -> dict[str, Any]:
    layer = next(entry for entry in _config()["layers"] if entry["layer_id"] == "watersheds")
    return {
        "contract_version": ws.CONTRACT, "certification_state": "OPEN",
        "statement": ws.STATEMENT, "simplified_polygons": True,
        "layer_version": layer["layer_version"], "watershed_input": receipt,
        "watersheds": [{"id": f["properties"]["id"], "name": f["properties"]["name"],
                       "geometry_type": f["geometry"]["type"], "bbox": gw.shape_extent(f["geometry"])[1]}
                      for f in sorted(shapes, key=lambda f: f["properties"]["id"])],
        "source_denominator": 4 + len(ws.INVENTORY_TYPES),
    }


def _watershed_corpus(path: Path, served: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    rows, receipt = _watershed_bytes(legacy.DATA, path, jsonl=True)
    # Never pair stale startup objects with the hash of a newly replaced file.
    if rows != served:
        raise _NoData("Server-held records do not match the exact source bytes; reload the data before using this answer.")
    return rows, receipt


def _watershed_boundary() -> tuple[hw.BoundaryCheck | None, dict[str, Any]]:
    root = hydro_inventory_api.DATA_DIR
    try:
        check = hw.load_boundary_check(root / hi.HYDRO_DIR, data_dir=root,
                                       sha256_of=lambda path: hw.file_sha256(path) if path.resolve().is_relative_to(root.resolve()) else None)
        if check is None:
            return None, {"current": False, "reason": "Full-resolution boundary check missing."}
        document, receipt = _watershed_bytes(root, check.file.path)
        names = [i["path"] for i in check.inputs]
        required = {"data/geo/pr_watersheds.geojson", "data/hydro/ingest_surface_receipt.json", "data/hydro/claims_usgs_sites.jsonl"}
        required.update(f"data/hydro/{hi.FEATURES_FILE.format(kind)}" for kind in ws.INVENTORY_TYPES
                        if ws.inventory_method(kind) == "stored_huc10")
        rows = document["rows"]
        if (not required <= set(names) or len(set(names)) != len(names)
                or any(not str(name).startswith("data/") for name in names)
                or len(check.rows) != len(rows)
                or any(row.get("state") not in hw.BOUNDARY_STATES for row in rows)):
            raise _NoData("Full-resolution check inputs or identities are incomplete.")
        if receipt["byte_sha256"] != check.file.byte_sha256:
            raise _NoData("Boundary check changed during read.")
        # The full-resolution source already publishes these global totals; never
        # return its sensitive rows or per-type boundary breakdown from this route.
        totals = check.header.get("counts", {}).get("total", {})
        listed = Counter(row["state"] for row in rows)
        if (totals.get("located") != sum(totals.get(state, 0) for state in hw.BOUNDARY_STATES)
                or any(totals.get(state, 0) != listed[state] for state in hw.BOUNDARY_STATES if state != "AGREES")):
            raise _NoData("Boundary verdict totals do not reconcile.")
        return check, {"current": check.current, "generated_at": check.header.get("generated_at"),
                       "input": receipt, "total_verdicts": totals,
                       "inputs_current": check.current,
                       "inputs": [{"path": i["path"], "byte_sha256": i["byte_sha256"],
                                   "matches_committed_file": i.get("matches_committed_file")}
                                  for i in check.inputs if str(i.get("path", "")).startswith("data/")]}
    except (_NoData, *_UNREADABLE):
        return None, {"current": False, "reason": "Full-resolution boundary check unavailable."}


def _watershed_ambiguous(rows: Iterable[dict[str, Any]], field: str) -> frozenset[str]:
    counts = Counter(r.get(field) for r in rows if isinstance(r.get(field), str))
    return frozenset(key for key, n in counts.items() if n > 1)


def _watershed_sources(shapes: list[dict[str, Any]], shape_receipt: dict[str, Any],
                       boundary: hw.BoundaryCheck | None, boundary_info: dict[str, Any]) -> list[dict[str, Any]]:
    index = hi.PolygonIndex(shapes)
    ids = {f["properties"]["id"] for f in shapes}
    config, allowed = _config(), ws.public_layers(_config(), gis_wiring.gis_catalog())
    sources: list[dict[str, Any]] = []
    shape_key = shape_receipt["byte_sha256"]

    def compute(source: str, method: str, kind: str, rows: list[dict[str, Any]],
                inputs: list[dict[str, Any]], point: Callable[[], Iterable[gw.Point | None]],
                permit: Callable[[dict[str, Any]], ws.Record | None], **extra: Any) -> dict[str, Any]:
        # Exact source hashes and access inputs are evaluated above the cache.
        # A live window changes its row identity set even when the file is unchanged.
        key = (shape_key, tuple((i["path"], i["byte_sha256"], i["file_modified_at"]) for i in inputs),
               tuple(sorted(allowed)), boundary_info.get("input", {}).get("byte_sha256"),
               boundary_info.get("current"), extra.get("seed_rows_excluded", 0),
               extra.get("ambiguous_ids"), tuple(r.get(ws.ID_FIELD[kind]) for r in rows) if source == "live_events" else None)
        return _remembered("watershed:" + source, key, lambda: ws.summarize(
            source=source, method=method, kind=kind, rows=rows, points=point(),
            allowed_record=permit, index=index, watershed_ids=ids, inputs=inputs,
            boundary=boundary, **extra,
        ))

    def add(source: str, method: str, kind: str, reader: Callable[[], dict[str, Any]]) -> None:
        try:
            sources.append(reader())
        except (_NoData, *_UNREADABLE) as error:
            # Do not expose raw filesystem paths or failing record identities.
            logger.warning("watershed source %s unavailable (%s)", source, type(error).__name__)
            sources.append(ws.unavailable(source, method, kind, "Source missing, unreadable, stale or not reconciled."))

    assets: list[dict[str, Any]] | None = None
    assets_input: dict[str, Any] | None = None
    asset_permit = ws.asset_records(config, allowed)

    def read_assets() -> dict[str, Any]:
        nonlocal assets, assets_input
        rows, receipt = _watershed_corpus(legacy.DATA / "utility_assets.jsonl", legacy._assets)
        result = compute("utility_assets", "point_in_polygon", "asset", rows, [receipt],
                         lambda: (gw.point_of(r) for r in rows), asset_permit)
        assets, assets_input = rows, receipt
        return result

    add("utility_assets", "point_in_polygon", "asset", read_assets)
    allowed_assets = {r["asset_id"] for r in (assets or []) if isinstance(r.get("asset_id"), str) and asset_permit(r) is not None}
    allowed_assets.difference_update(_watershed_ambiguous(assets or [], "asset_id"))

    def read_alerts() -> dict[str, Any]:
        if assets_input is None:
            raise _NoData("Asset access linkage is not verified.")
        raw, receipt = _watershed_corpus(legacy.DATA / "alert_events.jsonl", legacy._alerts)
        rows = [r for r in raw if not gw.is_placeholder_alert(r)]
        return compute("alerts_without_seed", "point_in_polygon", "alert", rows, [receipt, assets_input],
                       lambda: (gw.point_of(r, "longitude", "latitude") for r in rows),
                       ws.linked_records("alert", allowed, allowed_assets), seed_rows_excluded=len(raw) - len(rows))

    add("alerts_without_seed", "point_in_polygon", "alert", read_alerts)

    # Keep the two committed event files distinct. The optional live file has its
    # same one-hour window as the canonical served event list, but is not in the 22.
    events: dict[str, tuple[list[dict[str, Any]], dict[str, Any]] | None] = {}
    paths = list(legacy._EVENT_SOURCE_PATHS)
    if legacy._live_event_path.is_file():
        paths.append(legacy._live_event_path)
    for path in paths:
        source = "live_events" if path == legacy._live_event_path else path.stem
        try:
            rows, receipt = _watershed_corpus(path, legacy._load_jsonl(path))
            if source == "live_events":
                cutoff = datetime.now(timezone.utc) - timedelta(hours=1)
                rows = [r for r in rows if (dt := legacy._parse_dt(r.get("start_time"))) is not None and dt >= cutoff]
                receipt["window_hours"] = 1
            events[source] = (rows, receipt)
        except (_NoData, *_UNREADABLE):
            events[source] = None
    ambiguous_events = _watershed_ambiguous((r for part in events.values() if part for r in part[0]), "event_id")
    for source in ("service_events", "aee_incidents", *(["live_events"] if "live_events" in events else [])):
        def read_events(source: str = source) -> dict[str, Any]:
            part = events.get(source)
            if part is None or assets is None or assets_input is None:
                raise _NoData("Event or asset access linkage is not verified.")
            rows, receipt = part
            return compute(source, "point_in_polygon", "event", rows, [receipt, assets_input],
                           lambda: gw.event_points(rows, assets), ws.linked_records("event", allowed, allowed_assets),
                           ambiguous_ids=ambiguous_events)
        add(source, "point_in_polygon", "event", read_events)

    # Use the canonical inventory loader. Its receipt's upper feature count is
    # the actual feature-row denominator; a lost stream tile must not look empty.
    try:
        inventory = _inventory()
        root = hydro_inventory_api.DATA_DIR
        receipt_doc, inventory_input = _watershed_bytes(root, root / hi.HYDRO_DIR / hi.RECEIPT_FILE)
        if receipt_doc != inventory["receipt"]:
            raise _NoData("Inventory receipt differs from held data.")
        ambiguous_hydro = _watershed_ambiguous(inventory["features"], "feature_id")
    except (_NoData, *_UNREADABLE):
        inventory = None

    for inventory_kind in ws.INVENTORY_TYPES:
        source = "inventory_" + inventory_kind
        method = ws.inventory_method(inventory_kind)
        def read_inventory(kind: str = inventory_kind, source: str = source, method: str = method) -> dict[str, Any]:
            if inventory is None:
                raise _NoData("Canonical inventory unavailable.")
            folder = root / hi.HYDRO_DIR
            paths = sorted(folder.glob("features_stream_*.jsonl")) if kind == "stream" else [folder / hi.FEATURES_FILE.format(kind)]
            if not paths:
                raise _NoData("Inventory type files missing.")
            rows: list[dict[str, Any]] = []
            inputs = [inventory_input]
            for path in paths:
                part, receipt = _watershed_bytes(root, path, jsonl=True)
                rows.extend(part)
                inputs.append(receipt)
            served = [r for r in inventory["features"] if r.get("feature_type") == kind]
            upper = receipt_doc.get("coverage", {}).get(kind, {}).get("features_upper")
            if rows != served or len(rows) != upper:
                raise _NoData("Inventory feature rows do not reconcile to the held data and receipt.")
            return compute(source, method, "hydro", rows, inputs, lambda: (gw.point_of(r) for r in rows),
                           ws.inventory_records(kind, allowed), inventory_kind=kind, ambiguous_ids=ambiguous_hydro)
        add(source, method, "hydro", read_inventory)

    return sources


def _watershed_classes() -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """The same static class artifact imported by the frontend registry."""
    path = CONFIG_PATH.parent / "gis_workspace_watershed_classes.json"
    try:
        with path.open("rb") as handle:
            before = os.fstat(handle.fileno())
            payload = handle.read()
            after = os.fstat(handle.fileno())
        if (before.st_mtime_ns, before.st_size, before.st_ino) != (after.st_mtime_ns, after.st_size, after.st_ino):
            return None, None
        document = json.loads(payload, parse_constant=_no_such_number)
        ws.validate_classes(document)
        return document, {"contract_version": ws.CLASS_CONTRACT,
                          "path": "config/gis_workspace_watershed_classes.json",
                          "byte_sha256": sha256(payload).hexdigest(), "bytes": len(payload),
                          "file_modified_at": datetime.fromtimestamp(before.st_mtime, timezone.utc).isoformat()}
    except (_NoData, *_UNREADABLE):
        return None, None


@router.get("/gis-workspace/watersheds")
def workspace_watersheds() -> JSONResponse:
    """The names, identities and provenance of the 29 simplified HUC10 outlines."""
    try:
        return JSONResponse(_watershed_list(*_watershed_shapes()), headers={"Cache-Control": "no-store"})
    except (_NoData, *_UNREADABLE):
        raise HTTPException(503, "Simplified HUC10 source unavailable.") from None


@router.get("/gis-workspace/watersheds/{huc10}")
def workspace_watershed(huc10: str) -> JSONResponse:
    """Per-source, access-scoped watershed evidence; no cross-source total."""
    try:
        shapes, receipt = _watershed_shapes()
        document = _watershed_list(shapes, receipt)
    except (_NoData, *_UNREADABLE):
        raise HTTPException(503, "Simplified HUC10 source unavailable.") from None
    wanted = huc10 if huc10.startswith("HUC10:") else f"HUC10:{huc10}"
    selected = next((r for r in document.pop("watersheds") if r["id"] == wanted), None)
    if selected is None:
        raise HTTPException(404, "Unknown HUC10.")
    # Serialize with the existing manifest cache; no second source or geometry engine.
    with _manifest_lock:
        boundary, boundary_info = _watershed_boundary()
        sources = _watershed_sources(shapes, receipt, boundary, boundary_info)
    classes, class_receipt = _watershed_classes()
    document.update(watershed=selected, sources=ws.answer_for(sources, wanted, classes), boundary_check=boundary_info,
                    source_count=len(sources), source_totals_are_not_additive=True,
                    class_basis="shared_static_map_registry; scoped_source_record_classes_not_current_map_filters",
                    class_registry=class_receipt,
                    sensitivity_policy="GIS-16 open; protected, unregistered and unresolved facility-linked rows withheld.")
    return JSONResponse(document, headers={"Cache-Control": "no-store"})


# --- Saved view settings -------------------------------------------------------------------------------------

_preferences_lock = threading.Lock()


def _preferences_path() -> Path | None:
    """Where the settings are kept, or None without a user workspace. The repository is not one."""
    home = os.environ.get("AGUAYLUZ_DATA_HOME", "").strip()
    if not home or Path(home).resolve() == gis_wiring.REPO_ROOT.resolve():
        return None
    return Path(home) / "preferences" / "gis-workspace.json"


def _preferences_answer(enabled: bool, reason: str | None, preferences: Any = None, saved_at: str | None = None) -> JSONResponse:
    return JSONResponse({"enabled": enabled, "reason": reason, "preferences": preferences, "saved_at": saved_at})


@router.get("/gis-workspace/preferences")
def workspace_preferences() -> JSONResponse:
    """The saved settings, or null and why. A damaged file is no error: the next save replaces it."""
    path = _preferences_path()
    if path is None:
        return _preferences_answer(False, "no_user_workspace")
    try:
        # Windows cannot replace a file while it is open, so do not read during a save.
        with _preferences_lock:
            raw = _stored_bytes(path)
        return _preferences_answer(True, None, *gw.stored_preferences(raw))
    except FileNotFoundError:
        return _preferences_answer(True, None)
    except (OSError, gw.PreferencesError) as error:
        logger.warning("gis workspace: the saved settings could not be used (%s)", type(error).__name__)
        return _preferences_answer(True, "stored_file_unusable")


@router.post("/gis-workspace/preferences", dependencies=[Depends(legacy._require_key)])
async def save_workspace_preferences(request: Request) -> JSONResponse:
    """Replace the saved settings. The body is checked, stored and never logged or sent back.

    A body with ``based_on`` is stored only while that is still the ``saved_at`` of what is stored (null: nothing that
    can be read). Otherwise the answer is 412, and the sender reads again and lays its change over what it finds.
    """
    path = _preferences_path()
    if path is None:
        raise HTTPException(409, "There is no user workspace to save in.")
    # Any web page can make a browser send a form or plain text here; JSON from another site needs our consent (CORS).
    if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
        raise HTTPException(422, "The body must be sent as application/json.")
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > gw.MAX_PREFERENCES_BYTES:
            raise HTTPException(413, f"The settings are larger than {gw.MAX_PREFERENCES_BYTES} bytes.")
    try:
        preferences, based_on = gw.parse_save(bytes(body))
    except gw.PreferencesError as error:
        raise HTTPException(422, str(error)) from None
    try:
        saved_at = await run_in_threadpool(_store_preferences, path, preferences, based_on)
    except _StoredSince:
        raise HTTPException(412, "The saved settings have changed since they were read. Read them again.") from None
    except OSError as error:
        logger.warning("gis workspace: the settings could not be saved (%s)", type(error).__name__)
        raise HTTPException(500, "The settings could not be written. The ones saved before are unchanged.") from None
    return JSONResponse({"enabled": True, "saved_at": saved_at})


#: More than any body can become when it is stored: 1e15 is written out as 1000000000000000.0.
_MAX_STORED_BYTES = 8 * gw.MAX_PREFERENCES_BYTES


def _stored_bytes(path: Path) -> bytes:
    """The stored file, if it can be one: reading a pipe would never end, and a file of any size could fill the memory."""
    state = path.stat()
    if not stat.S_ISREG(state.st_mode) or state.st_size > _MAX_STORED_BYTES:
        raise gw.PreferencesError("This is not a file with settings.")
    return path.read_bytes()


def _make_room(path: Path) -> None:
    """Rename what a save cannot replace: a folder in the place of the file, or anything else in the place of the folder."""
    folder = path.parent
    # `lexists`: a link that leads nowhere is in the way too.
    for place, in_the_way in ((folder, os.path.lexists(folder) and not folder.is_dir()), (path, path.is_dir())):
        if in_the_way:
            place.rename(place.with_name(f"{place.name}.unusable-{time.time_ns()}"))


class _StoredSince(Exception):
    """Somebody saved after the sender of these settings had read."""


def _saved_at(path: Path) -> str | None:
    """When what is stored was saved, as a reader is told it: None for no file and for one that cannot be used."""
    try:
        return gw.stored_preferences(_stored_bytes(path))[1]
    except (OSError, gw.PreferencesError):
        return None


def _later_than(stored: str | None) -> str:
    """Now, and in any case later than ``stored``: two saves in one millisecond must not look like one."""
    now = datetime.now(timezone.utc)
    try:
        before = datetime.fromisoformat(stored.replace("Z", "+00:00")) if stored else None
        if before is not None and before.tzinfo is not None and now <= before:
            now = (before + timedelta(milliseconds=1)).astimezone(timezone.utc)
    except (ValueError, OverflowError):
        pass  # a time that nobody can read, or the last one there is: the clock's time is as good as any
    return now.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _store_preferences(path: Path, preferences: dict[str, Any], based_on: Any = gw.ANY_SAVED) -> str:
    """Write beside the old file and swap, so that neither a reader nor a crash meets half a file.

    ``based_on``: see ``gw.parse_save``. Looking and writing happen under one lock, so no save slips in between.
    """
    with _preferences_lock:
        stored = _saved_at(path)
        if based_on is not gw.ANY_SAVED and based_on != stored:
            raise _StoredSince
        saved_at = _later_than(stored)
        _make_room(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        handle, name = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
        try:
            with os.fdopen(handle, "wb") as file:
                file.write(gw.preferences_document(preferences, saved_at).encode("utf-8"))
                file.flush()
                os.fsync(file.fileno())
            _replace(name, path)
        finally:
            Path(name).unlink(missing_ok=True)
        return saved_at


def _replace(source: str, target: Path) -> None:
    """``os.replace`` that waits a little: Windows refuses it while another program has the file open."""
    for pause in (0.05, 0.1, 0.2, 0.4):
        try:
            os.replace(source, target)
            return
        except PermissionError:
            time.sleep(pause)
    os.replace(source, target)
