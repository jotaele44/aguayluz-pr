"""Read-only API for the Puerto Rico hydrologic feature inventory.

Serves the committed inventory written by ``scripts/build_hydro_inventory.py``: aquifers and
wells reconciled across USGS, the Water Quality Portal, EPA SDWIS and DRNA, with every
source claim kept, candidate matches listed rather than merged, and source disagreements
shown. Each well's monitoring state is computed per request from whatever reading files
the server holds; a server without them says so instead of reporting "no data". The summary
and each placed feature also carry the full-resolution HUC10 boundary check that
``scripts/check_hydro_huc10_boundaries.py`` commits, re-hashing its inputs so a check older
than the inventory says so. ``/hydro/huc10-check`` returns that verdict for several features
at once, for the intakes and plants a river-rise alert links. The check also weighs the HUC USGS
publishes for each of its sites; ``/hydro/features?usgs_huc=`` lists the sites behind each verdict.
It also measures how much of each waterbody's and reservoir's NHD or NWI polygon lies in each
HUC10; ``/hydro/features?overlap=`` lists the features behind each overlap verdict.

Stdlib + FastAPI only (the GUI-parity CI job boots this backend without the geospatial
stack). No write path: the ingests are run by a maintainer, never from the page.
"""
from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import JSONResponse, Response

from aguayluz import DATA_DIR as _DEFAULT_DATA_DIR
from aguayluz import hydro_inventory as hi
from aguayluz import hydro_watershed as hw

router = APIRouter(tags=["hydro-inventory"])

#: Resolved per request so tests (and AGUAYLUZ_DATA_HOME) can redirect it.
DATA_DIR: Path = _DEFAULT_DATA_DIR
_STORE = hi.InventoryStore()
_CLAIMS: dict[str, Any] = {"key": None, "by_id": {}}

SCOPE_STATEMENT = (
    "Every aquifer, well, spring, stream reach, canal, watercourse, waterbody, wetland, reservoir, dam, intake, "
    "treatment plant, wastewater plant, pump station, tank, community water system, gauge and watershed that the "
    "enumerated public sources describe for Puerto Rico, Vieques, Culebra and "
    "Mona, reconciled across sources. Claims are merged only when a source publishes another source's "
    "identifier; name or distance matches are listed as candidates, so counts are a range. Source "
    "disagreements are shown, not resolved. This inventory makes no claim of completeness beyond its sources."
)
ROW_FIELDS = ("feature_id", "feature_type", "display_name", "sources", "lat", "lon", "site_no", "site_type_code",
              "aquifer_code", "national_aquifer_code", "municipio", "island", "area_km2", "municipios",
              "authority", "aq_code", "system", "member_wells", "located", "well_depth_ft", "activity",
              "name_is_source_class_only", "utility_asset_ids", "member_springs", "flow_type", "lengthkm",
              "huc8", "huc10", "gnis_id", "reaches", "water_type", "areasqkm", "nhd_polygons", "nws_lid", "level",
              "huc", "gnis_class", "prasa_tipo", "status", "capacity", "water_kind", "nid_id", "owner", "purpose",
              "river", "year_completed", "height_ft", "storage_acre_ft", "hazard", "npdes_id", "permit_status",
              "major_minor", "city", "pwsid", "status_2017", "location_meaning", "wetland_type", "nwi_code", "acres")
#: Most feature ids one ``/hydro/huc10-check`` request may name (an alert links at most 50 assets).
HUC10_CHECK_MAX_IDS = 100
#: ``/hydro/features?usgs_huc=`` values: a verdict of the check, or ``differs`` for any current
#: code that names another HUC.
USGS_HUC_FILTERS: tuple[str, ...] = ("agrees", "differs", *hw.USGS_HUC_DIFFERS, "retired_code")
#: ``/hydro/features?overlap=`` values: a polygon-overlap verdict of the check, or ``spans`` for a
#: polygon in two or more HUC10s, whichever of them holds its point.
OVERLAP_FILTERS: tuple[str, ...] = ("spans", *hw.POLYGON_OVERLAP_VERDICTS)
OVERLAP_SPANS: tuple[str, ...] = ("spans_point_majority", "spans_point_minority")
#: The ledger row fields of the polygon-overlap check.
OVERLAP_FIELDS: tuple[str, ...] = ("overlap", "area_shares", "outside_share", "outside_reach_m", "area_m2",
                                   "polygon_source")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _huc10_check_summary() -> dict[str, Any] | None:
    """The HUC10 boundary check's provenance and counts, or ``None`` when none is committed."""
    check = _STORE.huc10_check(DATA_DIR)
    if check is None:
        return None
    h = check.header
    sources = h.get("sources") or {}
    codes = sources.get("coordinate_accuracy_codes") or {}
    return {
        "file": {"path": f"data/{hi.HYDRO_DIR}/{hw.BOUNDARY_CHECK_FILE}", "byte_sha256": check.file.byte_sha256,
                 "rows": len(check.rows)},
        "generated_at": h.get("generated_at"),
        "statement": h.get("statement"),
        "method": h.get("method"),
        "band_m": check.band_m,
        "wbd": sources.get("wbd_huc10"),
        "accuracy_codes": {k: v for k, v in codes.items() if k != "codes"},
        "inputs": list(check.inputs),
        "current": check.current,
        "counts": h.get("counts"),
        "usgs_huc_crosscheck": h.get("usgs_huc_crosscheck"),
        "usgs_huc_verdicts": h.get("usgs_huc_verdicts"),
        "usgs_retired_codes": h.get("usgs_retired_codes"),
        "usgs_huc_codes": sources.get("usgs_hydrologic_unit_codes"),
        "polygon_overlap": h.get("polygon_overlap"),
        "polygon_area_floor_m2": h.get("polygon_area_floor_m2"),
        "polygon_sources": {k: sources[k] for k in hw.POLYGON_SOURCES.values() if k in sources},
    }


def _usgs_huc_check(feature: dict[str, Any], check: hw.BoundaryCheck,
                    claims: dict[str, dict[str, Any]]) -> dict[str, Any] | None:
    """The check's verdict on the HUC USGS publishes for a placed feature; ``None`` without one.

    A listed feature's verdict is its row's. The ledger lists every verdict but ``agrees``, so
    an unlisted feature with a HUC8 or longer code agrees while the check is current; once an
    input changed it may be new to the inventory, and its verdict is ``None`` (not checked).
    """
    row = check.rows.get(feature["feature_id"])
    if row is not None:
        if not row.get("usgs_huc"):
            return None
        return {"usgs_huc": row["usgs_huc"], "usgs_level": row.get("usgs_level"),
                "usgs_verdict": row.get("usgs_verdict"), "usgs_distance_m": row.get("usgs_distance_m")}
    code = hw.usgs_site_huc(feature, claims)
    if not code:
        return None
    level = hw.usgs_huc_level(code)
    return {"usgs_huc": code, "usgs_level": level,
            "usgs_verdict": "agrees" if level is not None and check.current else None, "usgs_distance_m": None}


def _overlap_check(feature: dict[str, Any], check: hw.BoundaryCheck) -> dict[str, Any] | None:
    """The check's polygon-overlap verdict on a placed feature; ``None`` for one placed from a point.

    A listed feature's verdict is its row's. The ledger lists every polygon not wholly in one
    HUC10, so an unlisted polygon is ``one_huc10`` while the check is current; once an input
    changed it may be new to the inventory, and its verdict is ``None`` (not checked). A ledger
    that froze no polygons of the feature's source measured none: ``None`` too.
    """
    key = hw.polygon_source(feature)
    if key is None:
        return None
    row = check.rows.get(feature["feature_id"])
    if row is not None and row.get("overlap"):
        return {k: row.get(k) for k in OVERLAP_FIELDS}
    measured = key in (check.header.get("sources") or {})
    return {**dict.fromkeys(OVERLAP_FIELDS), "polygon_source": key,
            "overlap": "one_huc10" if measured and check.current else None}


def _feature_huc10_check(feature: dict[str, Any]) -> dict[str, Any] | None:
    """The check's verdict on one feature; ``None`` when unplaced or when there is no check."""
    check = _STORE.huc10_check(DATA_DIR)
    if check is None or feature.get("lat") is None or feature.get("feature_type") in hi.HUC10_UNPLACED_TYPES:
        return None
    verdict = dict(check.boundary(feature["feature_id"]))
    if feature["feature_id"] not in check.rows:
        verdict.update(_usgs_huc_check(feature, check, _claims()) or {})
    verdict.update(_overlap_check(feature, check) or {})
    codes = ((check.header.get("sources") or {}).get("coordinate_accuracy_codes") or {}).get("codes") or {}
    if verdict.get("accuracy_code"):
        verdict["accuracy_description"] = (codes.get(verdict["accuracy_code"]) or {}).get("description")
    return {**verdict, "band_m": check.band_m, "current": check.current, "generated_at": check.header.get("generated_at")}


def _data() -> dict[str, Any]:
    return _STORE.load(DATA_DIR)


def _claims() -> dict[str, dict[str, Any]]:
    hydro = DATA_DIR / hi.HYDRO_DIR
    paths = sorted(hydro.glob("claims_*.jsonl"))
    key = tuple((str(p), p.stat().st_mtime_ns) for p in paths)
    if key != _CLAIMS["key"]:
        by_id: dict[str, dict[str, Any]] = {}
        for p in paths:
            for c in hi.read_claims(p):
                by_id[c["claim_id"]] = c
        _CLAIMS.update(key=key, by_id=by_id)
    return _CLAIMS["by_id"]


def _row(feature: dict[str, Any], last_obs: dict[str, str] | None) -> dict[str, Any]:
    row = {k: feature.get(k) for k in ROW_FIELDS if feature.get(k) is not None}
    if feature["feature_type"] == "well":
        row["monitoring"] = hi.monitoring_state(feature, last_obs, _now().date())
    return row


@router.get("/hydro/inventory/summary")
def hydro_summary() -> JSONResponse:
    data = _data()
    receipt = data["receipt"]
    last_obs = _STORE.last_observations(DATA_DIR)
    states: dict[str, int] = {}
    for f in data["features"]:
        if f["feature_type"] == "well":
            s = hi.monitoring_state(f, last_obs, _now().date())["state"]
            states[s] = states.get(s, 0) + 1
    sources: dict[str, dict[str, Any]] = {}
    for m in (receipt or {}).get("manifestations", []):
        entry = sources.setdefault(m["source_key"], {"source_key": m["source_key"], "url": m["url"], "pages": 0,
                                                     "first_sha256": m["byte_sha256"], "pin_matches": m.get("pin_matches")})
        entry["pages"] += 1
    return JSONResponse({
        "scope": {"statement": SCOPE_STATEMENT, "completeness_claimed": False, "alerting": "not_applicable",
                  "monitored_now_days": hi.MONITORED_NOW_DAYS, "proximity_m": hi.WELL_PROXIMITY_M},
        "generated_at": (receipt or {}).get("generated_at"),
        "phase_scope": (receipt or {}).get("phase_scope"),
        "coverage": (receipt or {}).get("coverage"),
        "source_ledgers": (receipt or {}).get("source_ledgers"),
        "spatial": (receipt or {}).get("spatial"),
        "open_residue": (receipt or {}).get("open_residue", []),
        "datum": ((receipt or {}).get("stage_receipts", {}).get("aquifers") or {}).get("datum"),
        "monitoring": {"readings_present": last_obs is not None, "wells_by_state": states},
        "conflicts": len(data["conflicts"]),
        "sources": sorted(sources.values(), key=lambda s: s["source_key"]),
        "huc10_check": _huc10_check_summary(),
        "related": {"aquifer_bands": "/aquifer-bands", "water_use": "/water-use", "monitoring": "/monitoring"},
    })


@router.get("/hydro/features")
def hydro_features(
    type: str | None = Query(None, alias="type"),  # noqa: A002 - the public query name
    aquifer: str | None = None,
    include_polygon: bool = False,
    state: str | None = None,
    q: str | None = None,
    source: str | None = None,
    usgs_huc: str | None = None,
    overlap: str | None = None,
    limit: int = Query(200, ge=1, le=10000),
    offset: int = Query(0, ge=0),
) -> JSONResponse:
    data = _data()
    if type and type not in hi.FEATURE_TYPES:
        raise HTTPException(status_code=422, detail=f"type must be one of {', '.join(hi.FEATURE_TYPES)}")
    if usgs_huc and usgs_huc not in USGS_HUC_FILTERS:
        raise HTTPException(status_code=422, detail=f"usgs_huc must be one of {', '.join(USGS_HUC_FILTERS)}")
    if overlap and overlap not in OVERLAP_FILTERS:
        raise HTTPException(status_code=422, detail=f"overlap must be one of {', '.join(OVERLAP_FILTERS)}")
    check = _STORE.huc10_check(DATA_DIR) if usgs_huc or overlap else None
    for name, value in (("usgs_huc", usgs_huc), ("overlap", overlap)):
        if value and check is None:
            raise HTTPException(status_code=422, detail=f"{name} needs the HUC10 boundary check, and none is committed")
    items = data["features"]
    if type:
        items = [f for f in items if f["feature_type"] == type]
    if aquifer:
        if aquifer not in data["by_id"]:
            raise HTTPException(status_code=404, detail=f"unknown aquifer {aquifer}")
        members = set(hi.wells_in_aquifer(data, aquifer, include_polygon))
        items = [f for f in items if f["feature_id"] in members]
    if source:
        items = [f for f in items if source in f["sources"]]
    if q:
        needle = hi.normalize_name(q)
        items = [f for f in items if needle in hi.normalize_name(f.get("display_name"))
                 or needle in hi.normalize_name(f["feature_id"])]
    usgs_checks: dict[str, dict[str, Any]] = {}
    if usgs_huc and check is not None:
        claims = _claims()
        wanted = hw.USGS_HUC_DIFFERS if usgs_huc == "differs" else (usgs_huc,)
        for f in items:
            if f.get("lat") is None or f["feature_type"] in hi.HUC10_UNPLACED_TYPES:
                continue
            found = _usgs_huc_check(f, check, claims)
            if found and found["usgs_verdict"] in wanted:
                usgs_checks[f["feature_id"]] = found
        items = [f for f in items if f["feature_id"] in usgs_checks]
    overlap_checks: dict[str, dict[str, Any]] = {}
    if overlap and check is not None:
        wanted_overlap = OVERLAP_SPANS if overlap == "spans" else (overlap,)
        for f in items:
            measured = _overlap_check(f, check)
            if measured and measured["overlap"] in wanted_overlap:
                overlap_checks[f["feature_id"]] = measured
        items = [f for f in items if f["feature_id"] in overlap_checks]
    last_obs = _STORE.last_observations(DATA_DIR)
    rows = [_row(f, last_obs) for f in items]
    for r in rows:
        if r["feature_id"] in usgs_checks:
            r["usgs_huc_check"] = usgs_checks[r["feature_id"]]
        if r["feature_id"] in overlap_checks:
            r["overlap_check"] = overlap_checks[r["feature_id"]]
    if state:
        if state not in hi.MONITORING_STATES:
            raise HTTPException(status_code=422, detail=f"state must be one of {', '.join(hi.MONITORING_STATES)}")
        rows = [r for r in rows if (r.get("monitoring") or {}).get("state") == state]
    body: dict[str, Any] = {"total": len(rows), "offset": offset, "limit": limit, "items": rows[offset:offset + limit]}
    if check is not None:
        body["huc10_check_current"] = check.current
    return JSONResponse(body)


@router.get("/hydro/aquifer-wells")
def hydro_aquifer_wells(aquifer: str, include_polygon: bool = False) -> JSONResponse:
    """USGS site numbers of the wells in one aquifer, for filtering monitoring series."""
    data = _data()
    if aquifer not in data["by_id"]:
        raise HTTPException(status_code=404, detail=f"unknown aquifer {aquifer}")
    members = hi.wells_in_aquifer(data, aquifer, include_polygon)
    authoritative = set(hi.wells_in_aquifer(data, aquifer, False))
    sites = sorted({data["by_id"][m].get("site_no") for m in members if data["by_id"][m].get("site_no")})
    return JSONResponse({"aquifer": aquifer, "include_polygon": include_polygon, "site_nos": sites,
                         "wells": len(members), "authoritative": len(authoritative),
                         "polygon_only": len(set(members) - authoritative)})


@router.get("/hydro/aquifer-series")
def hydro_aquifer_series(aquifer: str, include_polygon: bool = False) -> JSONResponse:
    """Median per-well monthly depth anomaly for one aquifer, from the reading files on this server."""
    data = _data()
    feature = data["by_id"].get(aquifer)
    if feature is None or feature["feature_type"] != "aquifer":
        raise HTTPException(status_code=404, detail=f"unknown aquifer {aquifer}")
    members, excluded = hi.series_members(data, aquifer, include_polygon)
    readings_present = _STORE.last_observations(DATA_DIR) is not None
    monthly, skipped = hi.monthly_by_well(hi.iter_groundwater_rows(DATA_DIR) if readings_present else [], set(members))
    series = hi.aquifer_series(monthly, members)
    return JSONResponse({"aquifer": aquifer, "aquifer_name": feature.get("display_name"), "include_polygon": include_polygon,
                         "readings_present": readings_present, "excluded_wells": excluded, "skipped_rows": skipped,
                         **series})


@router.get("/hydro/features/{feature_id:path}")
def hydro_feature(feature_id: str) -> JSONResponse:
    data = _data()
    feature = data["by_id"].get(feature_id)
    if feature is None:
        raise HTTPException(status_code=404, detail=f"unknown feature {feature_id}")
    claims = _claims()
    links = data["links_by_feature"].get(feature_id, [])
    wells = [lk for lk in links if lk["link_type"] == "WELL_IN_AQUIFER" and lk["to"] == feature_id]
    springs = [lk for lk in links if lk["link_type"] == "SPRING_IN_AQUIFER" and lk["to"] == feature_id]
    return JSONResponse({
        "feature": {**feature, **({"monitoring": hi.monitoring_state(feature, _STORE.last_observations(DATA_DIR), _now().date())}
                                  if feature["feature_type"] == "well" else {})},
        "claims": [claims[c] for c in feature["claim_ids"] if c in claims],
        "links": [lk for lk in links if not (lk["link_type"] in ("WELL_IN_AQUIFER", "SPRING_IN_AQUIFER")
                                             and lk["to"] == feature_id)],
        "member_wells": {"authoritative": sum(1 for lk in wells if lk["edge_class"] == "AUTHORITATIVE"),
                         "polygon_only": sum(1 for lk in wells if lk["edge_class"] == "DERIVED_TOPOLOGICAL")},
        "member_springs": len(springs),
        "conflicts": [c for c in data["conflicts"] if feature_id in c.get("feature_ids", [])],
        "huc10_check": _feature_huc10_check(feature),
    })


@router.get("/hydro/huc10-check")
def hydro_huc10_check(ids: str = Query(..., description="comma-separated feature ids")) -> JSONResponse:
    """The full-resolution HUC10 check's verdict on each named feature, with the check's provenance.

    For the alert detail page, which marks each linked intake and plant the way the river-rise
    links on NWS Hydromet are marked. A verdict is ``null`` for an id the inventory does not
    hold or does not place; ``check`` is ``null`` when no check is committed.
    """
    wanted = list(dict.fromkeys(part.strip() for part in ids.split(",") if part.strip()))
    if not wanted or len(wanted) > HUC10_CHECK_MAX_IDS:
        raise HTTPException(status_code=422, detail=f"ids must name 1 to {HUC10_CHECK_MAX_IDS} feature ids")
    check = _STORE.huc10_check(DATA_DIR)
    if check is None:
        return JSONResponse({"check": None, "verdicts": {i: None for i in wanted}})
    by_id = _data()["by_id"]
    return JSONResponse({
        "check": {"path": f"data/{hi.HYDRO_DIR}/{hw.BOUNDARY_CHECK_FILE}", "byte_sha256": check.file.byte_sha256,
                  "generated_at": check.header.get("generated_at"), "band_m": check.band_m,
                  "current": check.current},
        "verdicts": {i: (_feature_huc10_check(by_id[i]) if i in by_id else None) for i in wanted},
    })


@router.get("/hydro/conflicts")
def hydro_conflicts(kind: str | None = None) -> JSONResponse:
    items = [c for c in _data()["conflicts"] if not kind or c["kind"] == kind]
    return JSONResponse({"total": len(items), "items": items})


@router.get("/hydro/candidates")
def hydro_candidates(type: str | None = Query(None, alias="type"), tier: str | None = None) -> JSONResponse:  # noqa: A002
    data = _data()
    items = [lk for lk in data["links"] if lk["link_type"] == "CANDIDATE_SAME_FEATURE"
             and (not tier or lk.get("identity_tier") == tier)
             and (not type or data["by_id"].get(lk["from"], {}).get("feature_type") == type)]
    named = [{**lk, "from_name": data["by_id"][lk["from"]].get("display_name"),
              "to_name": data["by_id"][lk["to"]].get("display_name")} for lk in items]
    return JSONResponse({"total": len(named), "items": named})


_GEO_FILES = {"waterbodies": "pr_waterbodies.geojson", "watersheds": "pr_watersheds.geojson"}
_POINT_TYPES = ("well", "spring", "gauge", "reservoir", "waterfall", "dam", "intake", "treatment_plant",
                "wastewater_plant", "pump_station", "tank", "water_system")


@router.get("/hydro/geo/{name}.geojson")
def hydro_geo(name: str) -> Response:
    """Committed geometry: ``waterbodies``, ``watersheds``, ``streams-<HUC8>`` or ``wetlands-<HUC8>``."""
    if name.startswith("streams-") and name[8:].isdigit():
        path = DATA_DIR / "geo" / "streams" / f"{name[8:]}.geojson"
    elif name.startswith("wetlands-") and name[9:].isdigit():
        path = DATA_DIR / "geo" / "wetlands" / f"{name[9:]}.geojson"
    elif name in _GEO_FILES:
        path = DATA_DIR / "geo" / _GEO_FILES[name]
    else:
        raise HTTPException(status_code=404, detail=f"unknown geometry {name}")
    if not path.is_file():
        return JSONResponse({"type": "FeatureCollection", "features": []})
    return Response(content=path.read_bytes(), media_type="application/geo+json")


@router.get("/hydro/stream-tiles")
def hydro_stream_tiles() -> JSONResponse:
    """HUC8 tiles of committed line and polygon geometry: stream reaches and NWI wetlands."""
    def listing(name: str) -> list[str]:
        folder = DATA_DIR / "geo" / name
        return sorted(p.stem for p in folder.glob("*.geojson")) if folder.is_dir() else []

    return JSONResponse({"tiles": listing("streams"), "wetland_tiles": listing("wetlands")})


@router.get("/hydro/points.geojson")
def hydro_points(type: str = Query(..., alias="type")) -> JSONResponse:  # noqa: A002
    """Placed features of one point type, with monitoring state for wells. Unplaced features are never drawn."""
    if type not in _POINT_TYPES:
        raise HTTPException(status_code=422, detail=f"type must be one of {', '.join(_POINT_TYPES)}")
    data = _data()
    last_obs = _STORE.last_observations(DATA_DIR) if type == "well" else None
    today = _now().date()
    features = []
    for f in data["features"]:
        if f["feature_type"] != type or f.get("lat") is None:
            continue
        props = {"id": f["feature_id"], "name": f.get("display_name"), "sources": len(f["sources"])}
        if type == "well":
            props["state"] = hi.monitoring_state(f, last_obs, today)["state"]
            props["coded"] = bool(f.get("aquifer_code"))
        features.append({"type": "Feature", "properties": props,
                         "geometry": {"type": "Point", "coordinates": [f["lon"], f["lat"]]}})
    return JSONResponse({"type": "FeatureCollection", "features": features})


@router.get("/hydro/aquifers.geojson")
def hydro_aquifers_geojson() -> Response:
    path = DATA_DIR / "geo" / hi.AQUIFER_GEOJSON
    if not path.is_file():
        return JSONResponse({"type": "FeatureCollection", "features": []})
    return Response(content=path.read_bytes(), media_type="application/geo+json")


