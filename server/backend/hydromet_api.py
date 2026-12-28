"""API for the NWS hydromet plane (NWPS gauges, Stage IV rainfall, USGS river rise).

Reads only the committed files written by the ``scripts/ingest_*`` hydromet producers;
imports nothing heavier than pydantic so the gui-parity CI backend boots without the
geospatial stack. ``POST /hydromet/refresh/{source_id}`` is the one write path: it runs
the source's ingest in-process (the same way ``POST /admin/run-export`` runs the
exporter, so it also works in the frozen desktop bundle), then rebuilds alerts.
"""
from __future__ import annotations

import contextlib
import functools
import hashlib
import importlib.util
import io
import re
import sys
import threading
from collections.abc import Callable
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import JSONResponse

from aguayluz import hydro_inventory as hi
from aguayluz import hydro_watershed as hw
from aguayluz.hazard_adapters import river_rise, stage_iv_qpe
from aguayluz.hazard_adapters.nwps_gauges import FLOOD_CATEGORIES, parse_time
from aguayluz.hazard_plane import HazardRecord, HazardRelationship, Manifestation, current_records
from aguayluz.hydromet import store
from server.backend import main as legacy

router = APIRouter(tags=["hydromet"])

#: Resolved per request so tests (and AGUAYLUZ_DATA_HOME) can redirect it.
DATA_DIR: Path = legacy.DATA
SCRIPTS: Path = legacy.SCRIPTS

SCOPE_STATEMENT = (
    "NOAA/NWS hydrometeorological observations and outlooks for Puerto Rico, frozen with "
    "byte SHA-256 provenance. A gauge above a flood threshold or a heavy-rain municipio is "
    "an observed hazard condition, not confirmed damage or service impact; bindings to "
    "assets and municipios carry their evidence class."
)

_refresh_lock = threading.Lock()
_refresh_state: dict[str, Any] = {"running": False, "source_id": None, "started_at": None,
                                  "finished_at": None, "last_result": None}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _registry() -> dict[str, Any]:
    return store.load_source_registry()


_plane_lock = threading.Lock()
_plane_cache: dict[str, tuple[Any, Any]] = {}


def _file_state(path: Path) -> tuple[str, int, int] | None:
    try:
        stat = path.stat()
    except FileNotFoundError:
        return None
    return str(path), stat.st_mtime_ns, stat.st_size


def _cached(name: str, files: tuple[Path, ...], load: Callable[[Path], Any]) -> Any:
    """``load(DATA_DIR)``, kept until one of ``files`` changes.

    The plane holds tens of thousands of rows, and one page asks for it several times at once.
    The lock lets simultaneous first requests share one read. The file states are taken before
    the read, so a file replaced during it is read again next time. Callers must not modify
    what this returns.
    """
    with _plane_lock:
        key = (DATA_DIR, tuple(_file_state(f) for f in files))
        held = _plane_cache.get(name)
        if held is None or held[0] != key:
            held = (key, load(DATA_DIR))
            _plane_cache[name] = held
        return held[1]


def _records() -> list[HazardRecord]:
    return _cached("records", (store.hydromet_paths(DATA_DIR).records,), store.load_records)


def _relationships() -> list[HazardRelationship]:
    return _cached("relationships", (store.hydromet_paths(DATA_DIR).relationships,), store.load_relationships)


def _manifestations() -> list[Manifestation]:
    return _cached("manifestations", (store.hydromet_paths(DATA_DIR).manifestations,), store.load_manifestations)


def _integrity() -> dict[str, Any]:
    paths = store.hydromet_paths(DATA_DIR)
    files = (paths.records, paths.relationships, paths.manifestations, paths.receipts)
    return _cached("integrity", files, store.integrity)


def _source_rows(now: datetime) -> list[dict[str, Any]]:
    registry = _registry()
    receipts = store.load_receipts(DATA_DIR).get("sources", {})
    rows = []
    for source in registry.get("sources", []):
        receipt = receipts.get(source.get("source_id"))
        rows.append({
            **source,
            "receipt": receipt,
            "freshness": store.freshness(receipt, source, now),
        })
    return rows


def _gauge_rows(now: datetime) -> list[dict[str, Any]]:
    source = store.registry_source("nwps_gauges", _registry()) or {}
    stale_after = float(source.get("observation_stale_after_seconds") or 21600)
    rows = []
    for row in store.load_gauge_state(DATA_DIR):
        valid = parse_time((row.get("observed") or {}).get("valid_time"))
        item = {k: v for k, v in row.items() if k != "detail"}
        item["flooding"] = row.get("flood_category") in FLOOD_CATEGORIES
        item["observation_age_seconds"] = (now - valid).total_seconds() if valid else None
        item["observation_stale"] = valid is None or (now - valid).total_seconds() > stale_after
        rows.append(item)
    return rows


RIVER_RISE_SCOPE = (
    "Observed rate of rise from provisional USGS instantaneous stage, about an hour behind "
    "real time (hourly GOES relay). A rapid or flash rise is a hazard signal to check, not a "
    "flood warning and not confirmed impact; NWS issues warnings."
)


def _river_rise_rows(now: datetime) -> list[dict[str, Any]]:
    source = store.registry_source("usgs_river_rise", _registry()) or {}
    stale_after = float(source.get("observation_stale_after_seconds") or 9000)
    rows = []
    for row in store.load_river_rise_state(DATA_DIR):
        latest = river_rise.parse_time((row.get("latest") or {}).get("time"))
        age = (now - latest).total_seconds() if latest else None
        item = {k: v for k, v in row.items() if k != "manifestation_ids"}
        item["rising"] = river_rise.class_rank(row.get("rise_class")) >= river_rise.class_rank("RAPID_RISE")
        item["observation_age_seconds"] = age
        item["observation_stale"] = age is None or age > stale_after
        rows.append(item)
    return rows


def _river_rise_episodes(records: list[Any]) -> list[dict[str, Any]]:
    episodes = []
    for record in store.current_by_event(records, river_rise.CANONICAL_PREFIX).values():
        values = record.normalized_values
        episodes.append({
            "canonical_event_id": record.canonical_event_id,
            "site_no": record.source_record_id,
            "name": record.title_raw,
            "onset": values.get("onset"),
            "peak_class": values.get("peak_class"),
            "minor_within_60m": bool(values.get("minor_within_60m")),
            "status": "closed" if record.status.value == "TERMINATED" else "open",
            "end": _iso(record.effective_to) if record.effective_to else None,
            "closed_reason": values.get("closed_reason"),
            "record_id": record.record_id,
        })
    episodes.sort(key=lambda e: str(e["onset"] or ""), reverse=True)
    episodes.sort(key=lambda e: e["status"] != "open")  # open first, newest first within each
    return episodes


WATERSHED_STATEMENT = (
    "Same HUC10 watershed by simplified-polygon placement in the hydro inventory; "
    "not a flow path and never exposure."
)
_WATERSHED_KINDS = {"INTAKE": "intakes", "PLANT": "plants"}
#: The ingest writes "... point-in-polygon in WBD HUC10 <code> ..." into each edge's method.
_HUC10_IN_METHOD = re.compile(r"\bWBD HUC10 (\d{10})\b")
#: Reads the hydro inventory's full-resolution HUC10 boundary check, cached on file stats.
_INVENTORY = hi.InventoryStore()


def _boundary_verdict(check: hw.BoundaryCheck | None, feature_id: str) -> dict[str, Any] | None:
    """What the current boundary check says about one placed feature (``None`` without a check)."""
    if check is None:
        return None
    verdict = check.boundary(feature_id)
    return {"state": verdict["state"], "distance_m": verdict.get("distance_m"),
            "nearest_other_huc10": verdict.get("nearest_other_huc10"),
            "accuracy_m": verdict.get("accuracy_m"), "accuracy_code": verdict.get("accuracy_code")}


def _boundary_check_summary(check: hw.BoundaryCheck | None) -> dict[str, Any] | None:
    if check is None:
        return None
    return {
        "path": f"data/{hi.HYDRO_DIR}/{hw.BOUNDARY_CHECK_FILE}",
        "byte_sha256": check.file.byte_sha256,
        "generated_at": check.header.get("generated_at"),
        "band_m": check.band_m,
        "statement": check.header.get("statement"),
        "current": check.current,
        "changed_inputs": [str(i["path"]) for i in check.inputs if i.get("matches_committed_file") is not True],
    }


@functools.lru_cache(maxsize=16)
def _file_sha256(path: str, mtime_ns: int, size: int) -> str:
    """SHA-256 of a file, cached on (path, mtime, size) so a page load re-hashes only on change."""
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _inventory_file(source_url: str | None) -> Path | None:
    """The file a hydro-inventory manifestation names (``data/…`` is the active data dir)."""
    if not source_url:
        return None
    path = Path(source_url)
    if path.is_absolute():
        return path
    if path.parts[:1] == ("data",):
        return DATA_DIR.joinpath(*path.parts[1:])
    return legacy.REPO_ROOT / path


def _matches_current_file(source_url: str | None, byte_sha256: str) -> bool | None:
    path = _inventory_file(source_url)
    if path is None or not path.is_file():
        return None
    stat = path.stat()
    return _file_sha256(str(path), stat.st_mtime_ns, stat.st_size) == byte_sha256


def _river_rise_watershed(episodes: list[dict[str, Any]],
                          receipt: dict[str, Any] | None) -> dict[str, Any]:
    """Attach each episode's ``SAME_WATERSHED`` edges and list the inventory files they cite.

    Reads the edges the ingest persisted (``data/hydromet_relationships.jsonl``), not the
    current inventory, so what is shown is what the plane recorded and cited. Each end also
    carries what the hydro inventory's full-resolution HUC10 boundary check says about it now
    (``boundary``), next to the ``spatial_state`` the edge recorded, if any.
    """
    check = _INVENTORY.huc10_check(DATA_DIR)
    by_subject: dict[str, list[Any]] = {}
    recorded = 0
    for rel in _relationships():
        if rel.predicate.value == "SAME_WATERSHED":
            by_subject.setdefault(rel.subject_id, []).append(rel)
            recorded += 1
    cited: dict[str, None] = {}
    for episode in episodes:
        edges = sorted(by_subject.get(str(episode.get("record_id") or ""), []),
                       key=lambda rel: rel.object_id)
        block: dict[str, Any] = {"huc10": None, "intakes": [], "plants": [], "manifestation_ids": [],
                                 "gauge_boundary": None}
        hucs: set[str] = set()
        for rel in edges:
            kind = _WATERSHED_KINDS.get(rel.object_id.split(":", 1)[0])
            if kind is None:
                continue
            block[kind].append({
                "id": rel.object_id,
                "relationship_id": rel.relationship_id,
                "effective_from": _iso(rel.effective_from) if rel.effective_from else None,
                "method": rel.method,
                "spatial_state": rel.spatial_state.value if rel.spatial_state else None,
                "boundary": _boundary_verdict(check, rel.object_id),
            })
            match = _HUC10_IN_METHOD.search(rel.method or "")
            hucs.add(match.group(1) if match else "")
            for man_id in rel.source_manifestation_ids:
                if man_id not in block["manifestation_ids"]:
                    block["manifestation_ids"].append(man_id)
                cited[man_id] = None
        # One HUC10 only when every edge names the same one; otherwise leave it to each method.
        if len(hucs) == 1 and "" not in hucs:
            block["huc10"] = hucs.pop()
        if (block["intakes"] or block["plants"]) and episode.get("site_no"):  # only a placed gauge has edges
            block["gauge_boundary"] = _boundary_verdict(check, hw.usgs_gauge_feature_id(str(episode["site_no"])))
        episode["watershed"] = block
    manifestations = {m.manifestation_id: m for m in _manifestations()}
    files = []
    for man_id in cited:
        man = manifestations.get(man_id)
        if man is None:
            continue
        files.append({
            "manifestation_id": man_id,
            "source_record_id": man.source_record_id,
            "source_url": man.source_url,
            "byte_sha256": man.byte_sha256,
            "retrieved_at": _iso(man.retrieved_at_utc),
            "record_count": man.record_count,
            "matches_committed_file": _matches_current_file(man.source_url, man.byte_sha256),
        })
    files.sort(key=lambda f: str(f["source_record_id"] or ""))
    run = ((receipt or {}).get("last_success") or {}).get("watershed")
    return {"statement": WATERSHED_STATEMENT, "run": run if isinstance(run, dict) else None,
            "edges_recorded": recorded, "inventory_files": files,
            "boundary_check": _boundary_check_summary(check)}


def _rainfall_records(records: list[Any], window: str) -> dict[str, list[Any]]:
    """Current Stage IV records for ``window``, grouped by data date (YYYY-MM-DD)."""
    by_date: dict[str, list[Any]] = {}
    for record in store.current_by_event(records, stage_iv_qpe.CANONICAL_PREFIX).values():
        values = record.normalized_values
        if values.get("window") == window and values.get("data_date"):
            by_date.setdefault(str(values["data_date"]), []).append(record)
    return by_date


def _rainfall_row(record: Any, window: str) -> dict[str, Any]:
    values = record.normalized_values
    return {
        "geoid": record.municipality_id or record.source_record_id.rsplit("#", 1)[-1],
        "municipio": values.get("municipio") or record.normalized_label,
        "data_date": values.get("data_date"),
        "observed_from": _iso(record.observed_from) if record.observed_from else None,
        "observed_to": _iso(record.observed_to) if record.observed_to else None,
        **{key: values.get(key) for key in (
            "obs_mean_in", "obs_max_in", "normal_mean_in", "departure_mean_in",
            "pct_of_normal", "cell_count", "method",
        )},
        "status": record.status.value,
        "heavy_rain_severity": stage_iv_qpe.heavy_rain_severity(values) if window == "1day" else None,
        "record_id": record.record_id,
        "manifestation_id": record.manifestation_id,
    }


@router.get("/hydromet/summary")
def hydromet_summary() -> JSONResponse:
    now = _now()
    records = _records()
    integrity = _integrity()
    gauges = _gauge_rows(now)
    rise_rows = _river_rise_rows(now)
    rain_days = _rainfall_records(records, "1day")
    rain_date = max(rain_days) if rain_days else None
    rain_latest = [_rainfall_row(r, "1day") for r in rain_days.get(rain_date or "", [])]
    categories: dict[str, int] = {}
    for row in gauges:
        key = row.get("flood_category") or "blank"
        categories[key] = categories.get(key, 0) + 1
    return JSONResponse({
        "scope": {"statement": SCOPE_STATEMENT, "completeness_claimed": False},
        "generated_at": _iso(now),
        "sources": [
            {
                "source_id": s.get("source_id"),
                "label": s.get("label"),
                "freshness": s["freshness"],
                "last_attempt_utc": (s["receipt"] or {}).get("last_attempt_utc"),
                "last_status": (s["receipt"] or {}).get("last_status"),
            }
            for s in _source_rows(now)
        ],
        "counts": {
            "records": len(records),
            "current_records": len(current_records(records)),
            "relationships": integrity["counts"]["relationships"],
            "manifestations": integrity["counts"]["manifestations"],
            "gauges": len(gauges),
            "gauges_in_flood": sum(1 for g in gauges if g["flooding"]),
            "gauges_stale": sum(1 for g in gauges if g["observation_stale"]),
            "rainfall_zones": len(rain_latest),
            "rainfall_heavy": sum(1 for r in rain_latest if r["heavy_rain_severity"]),
            "river_rise_sites": len(rise_rows),
            "river_rising": sum(1 for r in rise_rows if r["rising"]),
        },
        "rainfall_latest_date": rain_date,
        "flood_categories": dict(sorted(categories.items())),
        "integrity": {"state": integrity["state"], "unresolved": integrity["unresolved"]},
    })


@router.get("/hydromet/sources")
def hydromet_sources() -> JSONResponse:
    registry = _registry()
    return JSONResponse({
        "schema_version": registry.get("schema_version"),
        "scope": registry.get("scope"),
        "legacy_catalog": registry.get("legacy_catalog"),
        "sources": _source_rows(_now()),
    })


@router.get("/hydromet/gauges")
def hydromet_gauges(
    flooding_only: bool = Query(False),
    municipio: str | None = Query(None),
) -> JSONResponse:
    rows = _gauge_rows(_now())
    if flooding_only:
        rows = [r for r in rows if r["flooding"]]
    if municipio:
        wanted = municipio.casefold()
        rows = [r for r in rows if str(r.get("municipio") or r.get("county_raw") or "").casefold() == wanted]
    order = {c: i for i, c in enumerate(reversed(FLOOD_CATEGORIES))}
    rows.sort(key=lambda r: (order.get(r.get("flood_category"), len(order)), str(r.get("name") or "")))
    return JSONResponse({"total": len(rows), "items": rows})


@router.get("/hydromet/river-rise")
def hydromet_river_rise(
    rising_only: bool = Query(False),
    municipio: str | None = Query(None),
) -> JSONResponse:
    """Per-site USGS stage rate of rise, rise episodes, thresholds and calibration state."""
    now = _now()
    rows = _river_rise_rows(now)
    by_class: dict[str, int] = {}
    by_state: dict[str, int] = {}
    for row in rows:
        by_class[str(row.get("rise_class") or "NONE")] = by_class.get(str(row.get("rise_class") or "NONE"), 0) + 1
        by_state[str(row.get("data_state") or "blank")] = by_state.get(str(row.get("data_state") or "blank"), 0) + 1
    if rising_only:
        rows = [r for r in rows if r["rising"]]
    if municipio:
        wanted = municipio.casefold()
        rows = [r for r in rows if str(r.get("municipio") or "").casefold() == wanted]
    rows.sort(key=lambda r: (-river_rise.class_rank(r.get("rise_class")),
                             -float((r.get("metrics") or {}).get("rise_1h_ft") or 0.0),
                             str(r.get("name") or "")))
    source = store.registry_source("usgs_river_rise", _registry()) or {}
    receipt = store.load_receipts(DATA_DIR).get("sources", {}).get("usgs_river_rise")
    last = (receipt or {}).get("last_success") or {}
    try:
        config = river_rise.load_thresholds()
    except (ValueError, OSError):
        config = {"defaults": river_rise.DEFAULTS, "calibration": {"status": "CONFIG_INVALID"},
                  "promotion": {"enabled": False}}
    calibration = config.get("calibration") or {}
    episodes = _river_rise_episodes(_records())
    watershed = _river_rise_watershed(episodes, receipt)
    return JSONResponse({
        "scope": {"statement": RIVER_RISE_SCOPE, "completeness_claimed": False},
        "generated_at": _iso(now),
        "source": {
            "source_id": "usgs_river_rise",
            "label": source.get("label"),
            "freshness": store.freshness(receipt, source, now) if source else {"state": "NEVER"},
            "last_success_utc": (receipt or {}).get("last_success_utc"),
            "last_status": (receipt or {}).get("last_status"),
            "last_error": (receipt or {}).get("last_error"),
            "latency_minutes_p50": last.get("latency_minutes_p50"),
            "latency_minutes_p90": last.get("latency_minutes_p90"),
            "arithmetic": last.get("arithmetic"),
            "known_limits": source.get("known_limits"),
        },
        "calibration": {
            "status": calibration.get("status"),
            "run_at": calibration.get("run_at"),
            "metrics": calibration.get("metrics") or {},
            "failed_criteria": calibration.get("failed_criteria") or [],
        },
        "promotion_enabled": bool((config.get("promotion") or {}).get("enabled")),
        "classes": (config.get("defaults") or {}).get("classes"),
        "counts": {
            "sites": sum(by_class.values()),
            "by_class": dict(sorted(by_class.items())),
            "by_state": dict(sorted(by_state.items())),
            "rising": sum(v for k, v in by_class.items()
                          if river_rise.class_rank(k) >= river_rise.class_rank("RAPID_RISE")),
            "open_episodes": sum(1 for e in episodes if e["status"] == "open"),
        },
        "episodes": episodes,
        "watershed": watershed,
        "total": len(rows),
        "items": rows,
    })


@router.get("/hydromet/gauges.geojson")
def hydromet_gauges_geojson() -> JSONResponse:
    features = []
    for row in _gauge_rows(_now()):
        lat, lon = row.get("latitude"), row.get("longitude")
        if not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
            continue
        observed = row.get("observed") or {}
        features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [lon, lat]},
            "properties": {
                "lid": row.get("lid"),
                "name": row.get("name"),
                "flood_category": row.get("flood_category"),
                "flooding": row["flooding"],
                "observation_stale": row["observation_stale"],
                "stage": observed.get("stage"),
                "stage_unit": observed.get("stage_unit"),
                "valid_time": observed.get("valid_time"),
                "municipio": row.get("municipio"),
                "asset_id": row.get("asset_id"),
                "binding_evidence": row.get("binding_evidence"),
            },
        })
    return JSONResponse({"type": "FeatureCollection", "features": features})


@router.get("/hydromet/rainfall")
def hydromet_rainfall(
    window: str = Query("1day"),
    date: str | None = Query(None, description="data day YYYY-MM-DD; default: latest"),
) -> JSONResponse:
    """Stage IV rainfall per municipio for one window and 12Z-12Z data day."""
    if window not in stage_iv_qpe.WINDOW_DAYS:
        raise HTTPException(status_code=422, detail=f"window must be one of {list(stage_iv_qpe.WINDOW_DAYS)}")
    by_date = _rainfall_records(_records(), window)
    dates = sorted(by_date, reverse=True)
    chosen = date or (dates[0] if dates else None)
    if date and date not in by_date:
        raise HTTPException(status_code=404, detail=f"no {window} Stage IV data for {date}")
    rows = [_rainfall_row(r, window) for r in by_date.get(chosen or "", [])]
    rows.sort(key=lambda r: (-(r["obs_mean_in"] if isinstance(r["obs_mean_in"], (int, float)) else -1),
                             str(r["municipio"])))
    manifestations = {m.manifestation_id: m for m in _manifestations()}
    files = []
    for man_id in dict.fromkeys(r["manifestation_id"] for r in rows):
        man = manifestations.get(man_id)
        if man is not None:
            files.append({
                "manifestation_id": man_id,
                "source_record_id": man.source_record_id,
                "source_url": man.source_url,
                "byte_sha256": man.byte_sha256,
                "retrieved_at": _iso(man.retrieved_at_utc),
            })
    return JSONResponse({
        "window": window,
        "window_days": stage_iv_qpe.WINDOW_DAYS[window],
        "windows": list(stage_iv_qpe.WINDOW_DAYS),
        "data_date": chosen,
        "available_dates": dates,
        "thresholds": {
            "mean_in": stage_iv_qpe.HEAVY_RAIN_MEAN_IN,
            "cell_max_in": stage_iv_qpe.HEAVY_RAIN_CELL_MAX_IN,
            "applies_to": "1day",
        },
        "files": files,
        "total": len(rows),
        "items": rows,
    })


def _load_script(script: Path, module_name: str) -> Any:
    spec = importlib.util.spec_from_file_location(module_name, script)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load {script.name}")
    module = importlib.util.module_from_spec(spec)
    # Registered first: dataclasses resolve string annotations through sys.modules.
    sys.modules[module_name] = module
    spec.loader.exec_module(module)
    return module


def _run_script(script: Path, argv: list[str]) -> dict[str, Any]:
    """Run ``script``'s ``main`` in-process with its own argv; capture its output."""
    output, errors = io.StringIO(), io.StringIO()
    saved_argv = sys.argv
    code: int
    try:
        sys.argv = [str(script), *argv]
        with contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
            module = _load_script(script, f"aguayluz_hydromet_{script.stem}")
            try:
                code = int(module.main() or 0)
            except SystemExit as exc:  # argparse exits on bad arguments
                code = int(exc.code or 0) if isinstance(exc.code, int) else 1
    except Exception as exc:  # noqa: BLE001 - runs ingest code; report, don't crash the API
        errors.write(f"{type(exc).__name__}: {exc}")
        code = 1
    finally:
        sys.argv = saved_argv
    return {
        "script": f"scripts/{script.name}",
        "return_code": code,
        "stdout_tail": output.getvalue()[-1500:],
        "stderr_tail": errors.getvalue()[-1500:],
    }


@router.post("/hydromet/refresh/{source_id}", dependencies=[Depends(legacy._require_key)])
def hydromet_refresh(source_id: str) -> JSONResponse:
    """Re-run one source's ingest now, then rebuild alerts (single-flight)."""
    source = store.registry_source(source_id, _registry())
    if source is None or not source.get("refresh_script"):
        raise HTTPException(status_code=404, detail=f"unknown hydromet source {source_id!r}")
    if not _refresh_lock.acquire(blocking=False):
        raise HTTPException(status_code=409, detail="a hydromet refresh is already running")
    started = _now()
    _refresh_state.update(running=True, source_id=source_id, started_at=_iso(started), finished_at=None)
    try:
        steps = [_run_script(SCRIPTS / Path(source["refresh_script"]).name,
                             ["--data-dir", str(DATA_DIR)])]
        if steps[0]["return_code"] == 0:
            steps.append(_run_script(SCRIPTS / "build_alerts.py",
                                     ["--hydromet-dir", str(DATA_DIR)]))
            if steps[-1]["return_code"] == 0:
                steps.append(_run_script(SCRIPTS / "build_alert_system.py", []))
        ok = all(step["return_code"] == 0 for step in steps)
        result = {
            "ok": ok,
            "source_id": source_id,
            "started_at": _iso(started),
            "finished_at": _iso(_now()),
            "steps": steps,
            "receipt": store.load_receipts(DATA_DIR)["sources"].get(source_id),
        }
        _refresh_state.update(last_result=result, finished_at=result["finished_at"])
    finally:
        _refresh_state["running"] = False
        _refresh_lock.release()
    return JSONResponse(result, status_code=200 if ok else 502)


@router.get("/hydromet/refresh/status")
def hydromet_refresh_status() -> JSONResponse:
    return JSONResponse(dict(_refresh_state))
