#!/usr/bin/env python3
"""Backtest of river flash-flood lead-time sources for ADR-0005 (#468).

Three candidate sources are replayed against the river rate-of-rise detector's own USGS
replay (``scripts/calibrate_river_rise.py``, imported and used unchanged):

* MRMS radar-only QPE, CARIB domain, 15-minute accumulations: basin-mean 1-hour depth;
* MRMS FLASH CREST maximum unit streamflow, CARIB domain: basin maximum;
* MRMS FLASH 1-hour QPE-to-FFG ratio, CARIB domain: basin maximum;
* NWM short-range streamflow for Puerto Rico, at the reaches NWPS links to gauges.

Subcommands, in order. Each reads public archives, keeps raw bytes and intermediate series
under ``--cache`` (never committed) and writes small derived JSON under ``--out``:

    usgs     detector replay: episodes and action-stage crossings per event
    basins   StreamStats basin per stream gauge, area-checked against the USGS drainage area
    grid     basin series from the MRMS archive on AWS (--product qpe15 | ms01h | flash | ffg)
    ffgunits FLASH_QPE_FFG01H units: implied 1-hour FFG from co-located radar-only 1-hour QPE
    nwm      reach forecasts from the NWM archive on Google Cloud
    stageiv  Fiona 24-hour coherence: MRMS radar-only and Pass2 vs Stage IV, per basin
    score    lead-time metrics -> backtest_results.json (deterministic: no run timestamps)

Needs httpx, pydantic, numpy, shapely, pygrib, netCDF4 and rasterio.
"""

from __future__ import annotations

import argparse
import bisect
import gzip
import hashlib
import json
import math
import re
import statistics
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from xml.etree import ElementTree

import httpx

REPO = Path(__file__).resolve().parents[3]
DATA = REPO / "data"
UA = "aguayluz-pr/0.1 (github.com/jotaele44/aguayluz-pr)"
MRMS_S3 = "https://noaa-mrms-pds.s3.amazonaws.com/"
S3_NS = {"s3": "http://s3.amazonaws.com/doc/2006-03-01/"}
GCS_OBJ = "https://storage.googleapis.com/national-water-model/"
GCS_LIST = "https://storage.googleapis.com/storage/v1/b/national-water-model/o"
STREAMSTATS = "https://streamstats.usgs.gov/ss-delineate/v1/delineate/sshydro/PR"
USGS_ML_ITEMS = "https://api.waterdata.usgs.gov/ogcapi/v0/collections/monitoring-locations/items"
#: StreamStats str900 stream-grid snap (bulk), and the search used when the default basin fails.
SNAP_BULK = "https://streamstats.usgs.gov/pourpoint/v1/snap/str900"
SNAP_STEP_M, SNAP_REACH_M, SNAP_MAX_TRIES = 90, 600, 6
USGS_ML_QUERY = {"f": "json", "bbox": "-67.95,17.85,-65.20,18.55", "site_type_code": "ST", "limit": "10000",
                 "skipGeometry": "true", "properties": "monitoring_location_number,drainage_area"}
STAGE_IV = ("https://water.noaa.gov/resources/downloads/precip/stageIV/{d:%Y}/{d:%m}/{d:%d}/"
            "nws_precip_1day_{d:%Y%m%d}_pr.tif")
#: NEXRAD TJUA (San Juan radar, Cayey), lon/lat.
TJUA = (-66.0781, 18.1157)
#: Equal-area projection for basin areas (Albers, standard parallels across Puerto Rico).
AEA = "+proj=aea +lat_1=17.9 +lat_2=18.5 +lat_0=18.2 +lon_0=-66.45 +datum=WGS84 +units=m +no_defs"
SQMI_KM2 = 2.589988110336
#: Delineated basin area must be within this fraction of the USGS drainage area.
AREA_TOLERANCE = 0.25
CFS_PER_CMS = 35.3146667

#: The detector replay's constant feed latency (scripts/calibrate_river_rise.py default).
DETECTOR_LATENCY = timedelta(minutes=45)
STEP = timedelta(minutes=15)

#: MRMS products replayed: key -> (AWS prefix, basin reducer, probe product name for latency).
GRID_PRODUCTS = {
    "qpe15": ("RadarOnly_QPE_15M_00.00", "mean", "RadarOnly_QPE_15M"),
    "ms01h": ("MultiSensor_QPE_01H_Pass2_00.00", "mean", "MultiSensor_QPE_01H_Pass2"),
    "flash": ("FLASH_CREST_MAXUNITSTREAMFLOW_00.00", "max", "FLASH_CREST_MAXUNITSTREAMFLOW"),
    "ffg": ("FLASH_QPE_FFG01H_00.00", "max", "FLASH_QPE_FFG01H"),
}
#: Events each grid product is extracted for. ms01h only feeds the Fiona coherence check.
GRID_EVENTS = {
    "qpe15": ("fiona-2022", "ffw", "dry-2026-02"),
    "ms01h": ("fiona-24h",),
    "flash": ("fiona-2022", "ffw", "dry-2026-02"),
    "ffg": ("fiona-2022", "ffw", "dry-2026-02"),
}
#: Files kept per product, as minutes between kept valid times: (storm and warning windows, dry
#: fortnight). Native cadences are 15 (qpe15), 60 (ms01h), 10 (flash) and 2 (ffg) minutes; the
#: subsampling bounds download volume and is a declared blind spot of the backtest.
SAMPLE_MINUTES = {"qpe15": (15, 15), "ms01h": (60, 60), "flash": (10, 30), "ffg": (10, 30)}
#: FLASH_QPE_FFG01H is published in percent (QPE as a share of flash flood guidance).
FFG_PERCENT = 100.0
#: Fiona 24-hour coherence window (the Stage IV 1-day file for 2022-09-19 closes at 12Z).
FIONA_24H = ("2022-09-18T12:00:00Z", "2022-09-19T12:00:00Z")

#: Pre-registered trigger thresholds (ADR-0005, fixed before scoring). FLASH: 2 is the NWS
#: lower bound for a warning at zero lead and 6 the "significant" bound (CONUS guidance, T2);
#: 1 is a sensitivity floor. FFG: QPE/FFG ratio (not percent).
QPE_THRESHOLDS_MM = (10.0, 20.0, 30.0)
FLASH_THRESHOLDS = (1.0, 2.0, 6.0)
FFG_THRESHOLDS = (0.5, 1.0)
#: Short-range steps per NWM Puerto Rico cycle (f001-f048); a cycle missing any is not scored.
NWM_STEPS = 48
#: Look-back from a crossing for a trigger, matching score_storm's 12-hour look-back.
LOOKBACK = timedelta(hours=12)
#: A trigger counts toward a crossing up to this long after it (so late triggers score < 0).
LOOKAHEAD = timedelta(hours=3)
#: A detector episode is "preceded" by a trigger available within this long before it opens.
EPISODE_LOOKBACK = timedelta(hours=6)
#: Trigger onsets re-arm after this long below threshold.
REARM = timedelta(hours=6)
#: A dry-season trigger is associated with an episode opening in [avail - 3 h, avail + 6 h].
ASSOC_BEFORE, ASSOC_AFTER = timedelta(hours=3), timedelta(hours=6)
#: NWM: a forecast "exceeds" if it reaches action flow within ±6 h of the crossing.
NWM_WINDOW = timedelta(hours=6)

_VALID = re.compile(r"_(\d{8}-\d{6})\.grib2\.gz$")
_NWM = re.compile(r"nwm\.t(\d{2})z\.short_range\.channel_rt\.f(\d{3})\.puertorico\.nc$")


# ---------------------------------------------------------------------------- helpers


def parse_iso(text: str) -> datetime:
    return datetime.fromisoformat(text.replace("Z", "+00:00")).astimezone(timezone.utc)


def iso(t: datetime | None) -> str | None:
    return t.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ") if t else None


def minutes(delta: timedelta) -> float:
    return round(delta.total_seconds() / 60, 1)


def med(values: list[float]) -> float | None:
    return round(statistics.median(values), 1) if values else None


def quartiles(values: list[float]) -> list[float] | None:
    if len(values) < 2:
        return None
    q = statistics.quantiles(values, n=4, method="inclusive")
    return [round(q[0], 1), round(q[2], 1)]


def share(num: int, den: int) -> float | None:
    return round(num / den, 3) if den else None


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=1, sort_keys=True, ensure_ascii=False) + "\n")


def read_jsonl(path: Path) -> list[dict[str, Any]]:
    if not path.is_file():
        return []
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def client() -> httpx.Client:
    return httpx.Client(timeout=180, headers={"User-Agent": UA}, follow_redirects=True)


def get(http: httpx.Client, url: str, params: dict[str, Any] | None = None, attempts: int = 4) -> bytes:
    error: Exception | None = None
    for attempt in range(attempts):
        try:
            response = http.get(url, params=params)
            if response.status_code == 200:
                return response.content
            if response.status_code < 500 and response.status_code != 429:
                response.raise_for_status()
            error = httpx.HTTPStatusError(f"HTTP {response.status_code}", request=response.request,
                                          response=response)
        except httpx.HTTPError as exc:
            error = exc
        time.sleep(3 * (attempt + 1))
    raise RuntimeError(f"GET {url} failed: {error}")


def s3_objects(http: httpx.Client, prefix: str) -> list[dict[str, Any]]:
    objects: list[dict[str, Any]] = []
    token: str | None = None
    while True:
        params: dict[str, Any] = {"list-type": "2", "prefix": prefix}
        if token:
            params["continuation-token"] = token
        root = ElementTree.fromstring(get(http, MRMS_S3, params))
        for item in root.findall("s3:Contents", S3_NS):
            objects.append({"key": item.findtext("s3:Key", namespaces=S3_NS) or "",
                            "size": int(item.findtext("s3:Size", default="0", namespaces=S3_NS))})
        token = root.findtext("s3:NextContinuationToken", namespaces=S3_NS)
        if not token:
            return objects


def gcs_items(http: httpx.Client, prefix: str) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    token: str | None = None
    while True:
        params = {"prefix": prefix, "fields": "items(name,size,updated),nextPageToken", "maxResults": "1000"}
        if token:
            params["pageToken"] = token
        doc = json.loads(get(http, GCS_LIST, params))
        items += doc.get("items") or []
        token = doc.get("nextPageToken")
        if not token:
            return items


def _cal() -> Any:
    sys.path[:0] = [str(REPO / "src"), str(REPO / "scripts")]
    import calibrate_river_rise as cal

    return cal


# ------------------------------------------------------------------------------- usgs


def event_specs(cal: Any, config: dict[str, Any]) -> dict[str, dict[str, Any]]:
    rr = cal.rr
    specs = {k: dict(cal.EVENTS[k]) for k in ("fiona-2022", "maria-2017", "dry-2026-02")}
    service = [json.loads(line) for line in (DATA / "service_events.jsonl").read_text().splitlines()
               if line.strip()]
    window = timedelta(hours=float(config["defaults"]["window_hours"]))
    for w in cal.flash_flood_warnings(service):
        specs[f"ffw-{w['start']:%Y%m%dT%H%MZ}"] = {
            "kind": "warning", "params": ["00065", "00060"],
            "start": rr.iso(w["start"] - window - timedelta(hours=3)),
            "end": rr.iso(w["end"] + timedelta(hours=3)), "warning": w,
            "note": ", ".join(w["municipios"])}
    return specs


def cmd_usgs(args: argparse.Namespace) -> int:
    """Replay the detector exactly as its calibration does, keeping every episode."""
    cal = _cal()
    rr = cal.rr
    config = rr.load_thresholds()
    defaults = config["defaults"]
    window = timedelta(hours=float(defaults["window_hours"]))
    contexts, stream, municipio_of = cal.load_contexts(DATA / "utility_assets.jsonl",
                                                       DATA / "nwps_gauge_state.jsonl")
    datum = cal.load_datum(DATA / "river_rise_state.jsonl")
    events: dict[str, Any] = {}
    for eid, spec in event_specs(cal, config).items():
        start, end = rr.parse_time(spec["start"]), rr.parse_time(spec["end"])
        documents: list[dict] = []
        for pcode in spec.get("params", ["00065"]):
            documents += cal.fetch_window(pcode, start, end, args.cache / "usgs" / eid)
        collected = rr.collect(rr.features_of(documents), stream, defaults["excluded_qualifiers"],
                               float(defaults["spike_ft"]))
        result = cal.replay(collected, start, end, config, contexts, datum, latency=DETECTOR_LATENCY)
        ev: dict[str, Any] = {
            "kind": spec["kind"], "start": iso(start), "end": iso(end), "note": spec.get("note"),
            "features": collected.source, "outcomes": collected.outcomes,
            "stream_sites_with_stage": len(collected.stage),
            "stream_sites_with_discharge": len(collected.discharge), "runs": result.runs,
            "episodes": [{"site": e.site, "onset": iso(e.onset), "opened_run": iso(e.opened_run),
                          "peak": e.peak_class, "closed_run": iso(e.closed_run), "end": iso(e.end)}
                         for e in sorted(result.episodes, key=lambda e: (e.opened_run, e.site))],
        }
        first_run = start + window
        if spec["kind"] == "storm":
            score = cal.score_storm(result, collected, contexts, datum, start, latency=DETECTOR_LATENCY,
                                    window=window, config=config)
            for c in score["detail"]:
                crossing = parse_iso(c["crossing"])
                runs = max(0, -(-int((crossing + DETECTOR_LATENCY - first_run).total_seconds())
                                // int(STEP.total_seconds())))
                visible = first_run + runs * STEP
                # The episode score_storm credits (same selection rule as score_storm).
                active = [e for e in result.episodes if e.site == c["site"] and e.opened_run <= visible
                          and (e.closed_run is None or (e.end or e.closed_run) >= crossing)]
                first = max(active, key=lambda e: e.opened_run) if active else None
                assert bool(first) == c["hit"], c
                c["nwps_visible_run"] = iso(visible)
                c["detector_opened_run"] = iso(first.opened_run) if first else None
            ev["crossings"] = score["detail"]
            ev["score"] = {k: v for k, v in score.items() if k != "detail"}
        elif spec["kind"] == "warning":
            ev["warning"] = cal.score_warning(result, spec["warning"], municipio_of)
        else:
            ev["quiet"] = {k: v for k, v in cal.score_quiet(result, municipio_of=municipio_of).items()
                           if k != "detail"}
        events[eid] = ev
        if eid != "maria-2017":
            series = {kind: {site: [[iso(o.time), o.value] for o in obs] for site, obs in table.items()}
                      for kind, table in (("stage", collected.stage), ("discharge", collected.discharge))}
            write_json(args.cache / "usgs" / f"{eid}.series.json", series)
        print(eid, ev["stream_sites_with_stage"], "sites,", len(ev["episodes"]), "episodes", flush=True)
    # Reproduction check against the committed calibration (Fiona + María combined).
    committed = json.loads((REPO / "config" / "river_rise_thresholds.v1.json").read_text())
    committed_storm = committed["calibration"]["metrics"]["storm"]
    storms = [events["fiona-2022"]["score"], events["maria-2017"]["score"]]
    leads = [c["lead_over_nwps_minutes"] for eid in ("fiona-2022", "maria-2017")
             for c in events[eid]["crossings"]
             if c["kind"] == "rising_limb" and c["lead_over_nwps_minutes"] is not None]
    reproduced = {"rising_limb_crossings": sum(s["rising_limb_crossings"] for s in storms),
                  "rising_limb_hits": sum(s["rising_limb_hits"] for s in storms),
                  "rising_limb_ahead_of_nwps": sum(s["rising_limb_ahead_of_nwps"] for s in storms),
                  "lead_over_nwps_minutes_median": statistics.median(leads) if leads else None}
    payload = {
        "method": "scripts/calibrate_river_rise.py functions (fetch_window, replay, score_storm, "
                  "score_warning, score_quiet) imported unchanged; 45-minute replay latency; datum "
                  "checks from data/river_rise_state.jsonl at run time",
        "municipio_of_stream_site": municipio_of,
        "reproduction_vs_committed_calibration": {
            "committed": {k: committed_storm[k] for k in reproduced},
            "reproduced": reproduced, "committed_run_at": committed["calibration"]["run_at"]},
        "events": events,
    }
    write_json(args.out / "usgs_reference.json", payload)
    print(json.dumps(payload["reproduction_vs_committed_calibration"], indent=1))
    return 0


# ----------------------------------------------------------------------------- basins


def _watershed(doc: Any) -> dict[str, Any] | None:
    """The 'globalwatershed' polygon anywhere in a StreamStats delineation response."""
    if isinstance(doc, dict):
        if doc.get("name") == "globalwatershed":
            features = ((doc.get("feature") or {}).get("features") or [])
            return features[0].get("geometry") if features else None
        for value in doc.values():
            found = _watershed(value)
            if found:
                return found
    elif isinstance(doc, list):
        for value in doc:
            found = _watershed(value)
            if found:
                return found
    return None


def area_km2(geometry: dict[str, Any]) -> float:
    from rasterio.warp import transform_geom
    from shapely.geometry import shape

    return shape(transform_geom("EPSG:4326", AEA, geometry)).area / 1e6


def haversine_km(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = (math.sin((p2 - p1) / 2) ** 2
         + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2)
    return 2 * 6371.0088 * math.asin(math.sqrt(a))


def usgs_drainage(cache: Path) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """USGS drainage area (sq mi) per stream site in the PR bbox, from one paged query."""
    areas: dict[str, Any] = {}
    pages: list[dict[str, Any]] = []
    url: str | None = str(httpx.URL(USGS_ML_ITEMS, params=USGS_ML_QUERY))
    with client() as http:
        while url:
            path = cache / f"monitoring_locations_page{len(pages)}.json"
            if not path.is_file():
                path.write_bytes(get(http, url))
            body = path.read_bytes()
            doc = json.loads(body)
            features = doc.get("features") or []
            pages.append({"url": url, "sha256": sha256(body), "features": len(features)})
            for f in features:
                props = f.get("properties") or {}
                areas[str(props.get("monitoring_location_number"))] = props.get("drainage_area")
            nxt = [link["href"] for link in doc.get("links") or [] if link.get("rel") == "next"]
            url = nxt[0] if nxt and features else None
    return areas, pages


def _delineate(cache: Path, name: str, lat: float, lon: float) -> tuple[dict[str, Any] | None, str]:
    """StreamStats delineation at one point (cached): (globalwatershed geometry, response sha256)."""
    path = cache / f"{name}.streamstats.json"
    if not path.is_file():
        with client() as http:
            path.write_bytes(get(http, STREAMSTATS, {"lat": f"{lat:.7f}", "lon": f"{lon:.7f}"}))
    raw = path.read_bytes()
    return _watershed(json.loads(raw)), sha256(raw)


def _snap_candidates(cache: Path, site: str, lat: float, lon: float) -> tuple[list[dict[str, Any]], dict]:
    """Distinct str900 stream pixels that a 90 m lattice of points within 600 m snaps to, nearest first."""
    path = cache / f"{site}.snap.json"
    mlat, mlon = 111320.0, 111320.0 * math.cos(math.radians(lat))
    if not path.is_file():
        points = [{"lat": round(lat + dy / mlat, 6), "lon": round(lon + dx / mlon, 6)}
                  for dy in range(-SNAP_REACH_M, SNAP_REACH_M + 1, SNAP_STEP_M)
                  for dx in range(-SNAP_REACH_M, SNAP_REACH_M + 1, SNAP_STEP_M)
                  if dx * dx + dy * dy <= SNAP_REACH_M ** 2]
        with client() as http:
            response = http.post(SNAP_BULK, json={"region": "PR", "points": points})
            response.raise_for_status()
            path.write_bytes(response.content)
    raw = path.read_bytes()
    pixels: dict[tuple[float, float], float] = {}
    answers = json.loads(raw)
    for answer in answers:
        if answer.get("couldSnap"):
            x, y = answer["output"]["coordinates"]
            pixels[(round(x, 7), round(y, 7))] = math.hypot((x - lon) * mlon, (y - lat) * mlat)
    ranked = sorted(pixels.items(), key=lambda kv: (kv[1], kv[0]))
    return ([{"lon": x, "lat": y, "distance_m": round(d)} for (x, y), d in ranked],
            {"sha256": sha256(raw), "points": len(answers), "snapped": sum(1 for a in answers if a.get("couldSnap")),
             "distinct_pixels": len(ranked)})


def cmd_basins(args: argparse.Namespace) -> int:
    """StreamStats basin per stream gauge, accepted only when its area agrees with USGS.

    The default delineation (StreamStats' own 120 m snap at the published coordinates) is tried
    first. USGS positions are map-interpolated (about one arc-second), so when that basin fails the
    area gate, a 90 m lattice of points within 600 m is snapped to the str900 stream grid in one
    bulk request and the distinct pixels are delineated nearest first (at most SNAP_MAX_TRIES); the
    first whose area is within the tolerance of the USGS drainage area is accepted.
    """
    from shapely.geometry import shape

    sites = read_jsonl(DATA / "river_rise_state.jsonl")
    cache = args.cache / "basins"
    cache.mkdir(parents=True, exist_ok=True)
    areas, pages = usgs_drainage(cache)

    def work(row: dict[str, Any]) -> dict[str, Any]:
        site = str(row["site_no"])
        lat, lon = float(row["latitude"]), float(row["longitude"])
        out: dict[str, Any] = {"site": site, "name": row.get("name"), "municipio": row.get("municipio"),
                               "lat": lat, "lon": lon,
                               "distance_tjua_km": round(haversine_km(lon, lat, *TJUA), 1)}
        drainage = areas.get(site)
        if site not in areas:  # not a stream site in the bbox query: ask for the site itself
            ml_path = cache / f"{site}.monitoring_location.json"
            try:
                if not ml_path.is_file():
                    with client() as http:
                        ml_path.write_bytes(get(http, f"{USGS_ML_ITEMS}/USGS-{site}", {"f": "json"}))
                drainage = (json.loads(ml_path.read_bytes()).get("properties") or {}).get("drainage_area")
                out["drainage_area_from"] = "site request"
            except RuntimeError as exc:
                out["drainage_area_from"] = f"site request failed: {str(exc)[:120]}"
        usgs_km2 = round(float(drainage) * SQMI_KM2, 2) if drainage else None
        out["usgs_drainage_area_km2"] = usgs_km2
        tries: list[dict[str, Any]] = []
        try:
            geometry, digest = _delineate(cache, site, lat, lon)
            if geometry:
                tries.append({"point": "published", "distance_m": 0, "sha256": digest,
                              "area_km2": round(area_km2(geometry), 2), "geometry": geometry})
            if usgs_km2 and not (tries and abs(tries[0]["area_km2"] / usgs_km2 - 1) <= AREA_TOLERANCE):
                candidates, snap = _snap_candidates(cache, site, lat, lon)
                out["snap_search"] = snap
                for i, c in enumerate(candidates[:SNAP_MAX_TRIES]):
                    geometry, digest = _delineate(cache, f"{site}.snap{i}", c["lat"], c["lon"])
                    if not geometry:
                        continue
                    tries.append({"point": f"snap{i}", "distance_m": c["distance_m"], "sha256": digest,
                                  "area_km2": round(area_km2(geometry), 2), "geometry": geometry})
                    if abs(tries[-1]["area_km2"] / usgs_km2 - 1) <= AREA_TOLERANCE:
                        break
        except (RuntimeError, httpx.HTTPError) as exc:
            return {**out, "status": "FAILED", "reason": str(exc)[:200]}
        out["delineations"] = [{k: v for k, v in t.items() if k != "geometry"} for t in tries]
        if not tries:
            return {**out, "status": "FAILED", "reason": "no globalwatershed polygon in any response"}
        if not usgs_km2:
            return {**out, "status": "UNRESOLVED", "reason": "USGS publishes no drainage area"}
        passing = [t for t in tries if abs(t["area_km2"] / usgs_km2 - 1) <= AREA_TOLERANCE]
        chosen = passing[0] if passing else min(tries, key=lambda t: abs(t["area_km2"] / usgs_km2 - 1))
        out.update({"streamstats_area_km2": chosen["area_km2"], "area_ratio": round(chosen["area_km2"] / usgs_km2, 3),
                    "pour_point": chosen["point"], "snap_distance_m": chosen["distance_m"]})
        poly = shape(chosen["geometry"])
        out["centroid"] = [round(poly.centroid.x, 5), round(poly.centroid.y, 5)]
        if not passing:
            return {**out, "status": "UNRESOLVED",
                    "reason": f"best area ratio {out['area_ratio']:.2f} outside ±{AREA_TOLERANCE} "
                              f"after {len(tries)} delineations"}
        (cache / f"{site}.basin.geojson").write_text(json.dumps(chosen["geometry"]))
        return {**out, "status": "ACCEPTED"}

    with ThreadPoolExecutor(max_workers=3) as pool:
        rows = sorted(pool.map(work, sites), key=lambda r: r["site"])
    counts = {s: sum(1 for r in rows if r["status"] == s) for s in ("ACCEPTED", "UNRESOLVED", "FAILED")}
    accepted = [r for r in rows if r["status"] == "ACCEPTED"]
    payload = {
        "method": "StreamStats PR delineation at the USGS site coordinates in data/river_rise_state.jsonl, "
                  "then (if that basin fails the gate) at the nearest str900 stream pixels found by a bulk snap "
                  f"of a {SNAP_STEP_M} m lattice within {SNAP_REACH_M} m, at most {SNAP_MAX_TRIES} tried; area "
                  f"(Albers equal-area) accepted within ±{AREA_TOLERANCE:.0%} of the USGS monitoring-location "
                  "drainage_area",
        "streamstats": STREAMSTATS, "snap_service": SNAP_BULK, "usgs_monitoring_locations_pages": pages,
        "arithmetic": {"sites": len(rows), **{k.lower(): v for k, v in counts.items()},
                       "accepted_at_published_point": sum(1 for r in accepted if r["pour_point"] == "published"),
                       "accepted_after_snap_search": sum(1 for r in accepted if r["pour_point"] != "published")},
        "rows": rows,
    }
    write_json(args.out / "basins.json", payload)
    print(json.dumps(payload["arithmetic"]))
    return 0


def load_polygons(args: argparse.Namespace) -> dict[str, Any]:
    from shapely.geometry import shape

    basins = json.loads((args.out / "basins.json").read_text())
    return {r["site"]: shape(json.loads((args.cache / "basins" / f"{r['site']}.basin.geojson").read_text()))
            for r in basins["rows"] if r["status"] == "ACCEPTED"}


# ------------------------------------------------------------------------------- grid


class CellMap:
    """Basin -> flat grid-cell indices, computed once per distinct grid definition."""

    def __init__(self, polygons: dict[str, Any]) -> None:
        self.polygons = polygons
        self.maps: dict[str, dict[str, Any]] = {}

    def get(self, key: str, grib: Any) -> dict[str, Any]:
        if key in self.maps:
            return self.maps[key]
        import numpy as np
        import shapely

        lats, lons = grib.latlons()
        lat1 = lats[:, 0]
        lon1 = np.where(lons[0, :] > 180, lons[0, :] - 360, lons[0, :])
        ni = lon1.size
        out: dict[str, Any] = {}
        for site, poly in self.polygons.items():
            minx, miny, maxx, maxy = poly.bounds
            ii = np.nonzero((lat1 >= miny - 0.02) & (lat1 <= maxy + 0.02))[0]
            jj = np.nonzero((lon1 >= minx - 0.02) & (lon1 <= maxx + 0.02))[0]
            flat = np.array([], dtype=np.int64)
            mode = "centre_inside"
            if ii.size and jj.size:
                la, lo = np.meshgrid(lat1[ii], lon1[jj], indexing="ij")
                inside = shapely.contains_xy(poly, lo, la)
                flat = (ii[:, None] * ni + jj[None, :])[inside].astype(np.int64)
            if flat.size == 0:
                p = poly.representative_point()
                i = int(np.abs(lat1 - p.y).argmin())
                j = int(np.abs(lon1 - p.x).argmin())
                flat, mode = np.array([i * ni + j], dtype=np.int64), "nearest_cell"
            out[site] = {"idx": flat, "mode": mode}
        self.maps[key] = out
        return out


def grid_key(g: Any) -> str:
    keys = ("Nj", "Ni", "latitudeOfFirstGridPointInDegrees", "longitudeOfFirstGridPointInDegrees",
            "jDirectionIncrementInDegrees", "iDirectionIncrementInDegrees")
    return "|".join(str(round(float(g[k]), 5)) for k in keys)


def grid_windows(product: str, usgs: dict[str, Any]) -> dict[str, tuple[datetime, datetime]]:
    out: dict[str, tuple[datetime, datetime]] = {}
    for name in GRID_EVENTS[product]:
        if name == "fiona-24h":
            out[name] = (parse_iso(FIONA_24H[0]), parse_iso(FIONA_24H[1]))
        elif name == "ffw":
            for eid, ev in usgs["events"].items():
                if ev["kind"] == "warning":
                    out[eid] = (parse_iso(ev["start"]) - timedelta(hours=1), parse_iso(ev["end"]))
        else:
            ev = usgs["events"][name]
            out[name] = (parse_iso(ev["start"]) - timedelta(hours=1), parse_iso(ev["end"]))
    return out


def cmd_grid(args: argparse.Namespace) -> int:
    import numpy as np
    import pygrib

    prefix, reducer, _ = GRID_PRODUCTS[args.product]
    usgs = json.loads((args.out / "usgs_reference.json").read_text())
    cells = CellMap(load_polygons(args))
    tmpdir = args.cache / "tmp"
    tmpdir.mkdir(parents=True, exist_ok=True)
    for event, (lo, hi) in grid_windows(args.product, usgs).items():
        path = args.cache / "grid" / f"{args.product}.{event}.jsonl"
        path.parent.mkdir(parents=True, exist_ok=True)
        done = {r["key"] for r in read_jsonl(path)}
        with client() as http:
            day, objects = lo.replace(hour=0, minute=0, second=0), []
            while day <= hi:
                objects += s3_objects(http, f"CARIB/{prefix}/{day:%Y%m%d}/")
                day += timedelta(days=1)
        every = SAMPLE_MINUTES[args.product][1 if event.startswith("dry") else 0]
        wanted = []
        for obj in objects:
            m = _VALID.search(obj["key"])
            if not m:
                continue
            valid = datetime.strptime(m.group(1), "%Y%m%d-%H%M%S").replace(tzinfo=timezone.utc)
            if not lo < valid <= hi or valid.second or (valid.hour * 60 + valid.minute) % every:
                continue
            wanted.append((valid, obj))
        todo = [(v, o) for v, o in sorted(wanted, key=lambda x: x[0]) if o["key"] not in done]
        print(f"{args.product} {event}: {len(wanted)} files in window, {len(todo)} to fetch", flush=True)

        def fetch(item: tuple[datetime, dict[str, Any]]) -> tuple[datetime, dict[str, Any], bytes | None, str]:
            valid, obj = item
            try:
                with client() as http:
                    return valid, obj, get(http, MRMS_S3 + obj["key"]), ""
            except RuntimeError as exc:
                return valid, obj, None, str(exc)[:200]

        with ThreadPoolExecutor(max_workers=8) as pool, path.open("a") as fh:
            for valid, obj, body, error in pool.map(fetch, todo):
                line: dict[str, Any] = {"key": obj["key"], "valid": iso(valid), "size": obj["size"]}
                if body is None:
                    fh.write(json.dumps({**line, "error": error}) + "\n")
                    continue
                line["sha256"] = sha256(body)
                with tempfile.NamedTemporaryFile(dir=tmpdir, suffix=".grib2") as tmp:
                    tmp.write(gzip.decompress(body))
                    tmp.flush()
                    grbs = pygrib.open(tmp.name)
                    g = grbs.message(1)
                    values = np.ma.filled(g.values.astype("float64"), np.nan).ravel()
                    key = grid_key(g)
                    table = cells.get(key, g)
                    grbs.close()
                line["grid"] = key
                vals, valid_share = {}, {}
                for site, entry in table.items():
                    v = values[entry["idx"]]
                    ok = v[np.isfinite(v) & (v >= 0)]
                    valid_share[site] = round(ok.size / v.size, 3)
                    if ok.size == 0 or ok.size / v.size < 0.5:
                        vals[site] = None
                    else:
                        vals[site] = round(float(ok.mean() if reducer == "mean" else ok.max()), 3)
                line["values"] = vals
                line["valid_share"] = valid_share
                fh.write(json.dumps(line) + "\n")
                fh.flush()
    # Cell counts per grid definition, for the record.
    summary = {key: {site: {"cells": int(e["idx"].size), "mode": e["mode"]} for site, e in table.items()}
               for key, table in cells.maps.items()}
    write_json(args.cache / "grid" / f"{args.product}.cells.json", summary)
    return 0


# -------------------------------------------------------------------------------- nwm


def gauge_reaches() -> dict[str, dict[str, Any]]:
    """USGS site -> NWPS reach and action flow (cfs)."""
    out = {}
    for g in read_jsonl(DATA / "nwps_gauge_state.jsonl"):
        if g.get("usgs_id") and g.get("reach_id"):
            flow = ((g.get("thresholds") or {}).get("action") or {}).get("flow")
            out[str(g["usgs_id"])] = {"reach": str(g["reach_id"]), "lid": g["lid"],
                                      "action_flow_cfs": flow if isinstance(flow, (int, float)) and flow > 0
                                      else None}
    return out


def nwm_windows(usgs: dict[str, Any]) -> dict[str, tuple[datetime, datetime]]:
    """Fiona, the warnings and the dry fortnight (María 2017 predates NWM coverage of Puerto Rico)."""
    out = {}
    for eid, ev in usgs["events"].items():
        if eid == "fiona-2022" or ev["kind"] in ("warning", "quiet"):
            out[eid] = (parse_iso(ev["start"]), parse_iso(ev["end"]))
    return out


def dry_stage_sites(args: argparse.Namespace, event: str) -> set[str]:
    """Sites with stage readings in a dry window: only there could the detector open an episode,
    so only there can a trigger without one count against a source."""
    stage = json.loads((args.cache / "usgs" / f"{event}.series.json").read_text())["stage"]
    return {site for site, series in stage.items() if series}


def cmd_nwm(args: argparse.Namespace) -> int:
    import netCDF4
    import numpy as np

    usgs = json.loads((args.out / "usgs_reference.json").read_text())
    reaches = sorted({v["reach"] for v in gauge_reaches().values()})
    wanted_ids = np.array([int(r) for r in reaches])
    for event, (lo, hi) in nwm_windows(usgs).items():
        path = args.cache / "nwm" / f"{event}.jsonl"
        path.parent.mkdir(parents=True, exist_ok=True)
        done = {r["name"] for r in read_jsonl(path)}
        items: list[dict[str, Any]] = []
        with client() as http:
            day = (lo - timedelta(days=1)).replace(hour=0, minute=0, second=0)
            while day <= hi:
                items += gcs_items(http, f"nwm.{day:%Y%m%d}/short_range_puertorico/")
                day += timedelta(days=1)
        files = []
        for item in items:
            m = _NWM.search(item["name"])
            if not m:
                continue
            cycle = datetime.strptime(item["name"][4:12] + m.group(1), "%Y%m%d%H").replace(tzinfo=timezone.utc)
            if lo - timedelta(hours=24) <= cycle <= hi - timedelta(hours=1):
                files.append((cycle, int(m.group(2)), item))
        todo = [f for f in sorted(files, key=lambda f: (f[0], f[1])) if f[2]["name"] not in done]
        print(f"nwm {event}: {len(files)} channel_rt files, {len(todo)} to fetch", flush=True)

        def fetch(f: tuple[datetime, int, dict[str, Any]]) -> tuple[datetime, int, dict[str, Any], bytes | None]:
            try:
                with client() as http:
                    return f[0], f[1], f[2], get(http, GCS_OBJ + f[2]["name"])
            except RuntimeError:
                return f[0], f[1], f[2], None

        with ThreadPoolExecutor(max_workers=8) as pool, path.open("a") as fh:
            for cycle, step, item, body in pool.map(fetch, todo):
                line: dict[str, Any] = {"name": item["name"], "cycle": iso(cycle), "step": step,
                                        "valid": iso(cycle + timedelta(hours=step)),
                                        "gcs_updated": item["updated"], "size": int(item["size"])}
                if body is None:
                    fh.write(json.dumps({**line, "error": "download failed"}) + "\n")
                    continue
                line["sha256"] = sha256(body)
                with netCDF4.Dataset("inmemory.nc", memory=body) as ds:
                    fid = np.asarray(ds.variables["feature_id"][:]).astype(np.int64)
                    flow = np.ma.filled(ds.variables["streamflow"][:].astype("float64"), np.nan)
                hit = np.isin(fid, wanted_ids)
                flows = {str(int(f)): (round(float(q) * CFS_PER_CMS, 2) if np.isfinite(q) else None)
                         for f, q in zip(fid[hit], flow[hit], strict=True)}
                line["features_in_file"] = int(fid.size)
                line["flows_cfs"] = flows
                line["reaches_missing"] = sorted(set(reaches) - set(flows))
                fh.write(json.dumps(line) + "\n")
                fh.flush()
    return 0


# ---------------------------------------------------------------------------- stageiv


def grid_series(args: argparse.Namespace, product: str, event: str) -> dict[str, list[tuple[datetime, float]]]:
    """site -> sorted [(valid, value)] with missing values dropped."""
    rows = sorted((r for r in read_jsonl(args.cache / "grid" / f"{product}.{event}.jsonl") if "values" in r),
                  key=lambda r: r["valid"])
    out: dict[str, list[tuple[datetime, float]]] = {}
    for r in rows:
        t = parse_iso(r["valid"])
        for site, v in r["values"].items():
            if v is not None:
                out.setdefault(site, []).append((t, float(v)))
    return out


def cmd_stageiv(args: argparse.Namespace) -> int:
    import numpy as np
    import rasterio
    from rasterio.features import geometry_mask
    from rasterio.warp import transform_geom
    from shapely.geometry import mapping

    lo, hi = parse_iso(FIONA_24H[0]), parse_iso(FIONA_24H[1])
    url = STAGE_IV.format(d=hi)
    raw_path = args.cache / "stageiv" / f"{hi:%Y%m%d}.tif"
    raw_path.parent.mkdir(parents=True, exist_ok=True)
    if not raw_path.is_file():
        with client() as http:
            raw_path.write_bytes(get(http, url))
    raw = raw_path.read_bytes()
    polygons = load_polygons(args)
    basins = {r["site"]: r for r in json.loads((args.out / "basins.json").read_text())["rows"]}
    ro = grid_series(args, "qpe15", "fiona-2022")
    ms = grid_series(args, "ms01h", "fiona-24h")
    rows = []
    with rasterio.MemoryFile(raw) as mem, mem.open() as ds:
        tags = ds.tags()
        obs = ds.read(1, masked=True)
        for site, poly in sorted(polygons.items()):
            geom = transform_geom("EPSG:4326", ds.crs, mapping(poly))
            mask = geometry_mask([geom], out_shape=ds.shape, transform=ds.transform, invert=True)
            if not mask.any():
                mask = geometry_mask([geom], out_shape=ds.shape, transform=ds.transform, invert=True,
                                     all_touched=True)
            vals = obs[mask]
            vals = vals[~np.ma.getmaskarray(vals)]
            s4 = float(vals.mean()) * 25.4 if vals.size else None
            ro_vals = [v for t, v in ro.get(site, []) if lo < t <= hi]
            ms_vals = [v for t, v in ms.get(site, []) if lo < t <= hi]
            row = {"site": site, "distance_tjua_km": basins[site]["distance_tjua_km"],
                   "stageiv_cells": int(vals.size), "stageiv_mm": round(s4, 1) if s4 is not None else None,
                   "radar_only_mm": round(sum(ro_vals), 1) if len(ro_vals) == 96 else None,
                   "radar_only_files": len(ro_vals),
                   "pass2_mm": round(sum(ms_vals), 1) if len(ms_vals) == 24 else None,
                   "pass2_files": len(ms_vals)}
            # Radar-only files with no valid cell in any basin (outages) make the complete sum
            # impossible; the sum over the files present is kept separately as a lower bound.
            row["radar_only_available_files_mm"] = round(sum(ro_vals), 1) if ro_vals else None
            for k in ("radar_only", "pass2", "radar_only_available_files"):
                if row[f"{k}_mm"] is not None and s4:
                    row[f"{k}_over_stageiv"] = round(row[f"{k}_mm"] / s4, 3)
            rows.append(row)

    def band(lo_km: float, hi_km: float, key: str) -> dict[str, Any]:
        v = [r[key] for r in rows if key in r and lo_km <= r["distance_tjua_km"] < hi_km]
        return {"basins": len(v), "median": round(statistics.median(v), 3) if v else None,
                "iqr": [round(x, 3) for x in statistics.quantiles(v, n=4, method="inclusive")][::2]
                if len(v) > 1 else None}

    bands = [(0, 50), (50, 100), (100, 400)]
    payload = {
        "window": {"start": FIONA_24H[0], "end": FIONA_24H[1]},
        "stage_iv": {"url": url, "sha256": sha256(raw), "data_time_tag": tags.get("data_time")},
        "summary": {key: {f"{a}-{b}km": band(a, b, key) for a, b in bands} | {"all": band(0, 1000, key)}
                    for key in ("radar_only_over_stageiv", "radar_only_available_files_over_stageiv",
                                "pass2_over_stageiv")},
        "radar_only_files_without_basin_coverage": sorted(
            r["valid"] for r in read_jsonl(args.cache / "grid" / "qpe15.fiona-2022.jsonl")
            if "values" in r and lo < parse_iso(r["valid"]) <= hi and all(v is None for v in r["values"].values())),
        "rows": rows,
    }
    write_json(args.out / "coherence_fiona_24h.json", payload)
    print(json.dumps(payload["summary"], indent=1))
    return 0


# ------------------------------------------------------------------------------ score


def rolling_hour(series: list[tuple[datetime, float]], cadence: int) -> list[tuple[datetime, float]]:
    """Sum of the 60/cadence values ending at each time; only where all of them exist."""
    n = 60 // cadence
    by_time = dict(series)
    out = []
    for t, _ in series:
        parts = [by_time.get(t - timedelta(minutes=cadence * k)) for k in range(n)]
        if all(p is not None for p in parts):
            out.append((t, round(sum(parts), 3)))
    return out


def first_at_or_above(series: list[tuple[datetime, float]], times: list[datetime], threshold: float,
                      lo: datetime, hi: datetime) -> datetime | None:
    for t, v in series[bisect.bisect_left(times, lo):bisect.bisect_right(times, hi)]:
        if v >= threshold:
            return t
    return None


def coverage(times: list[datetime], lo: datetime, hi: datetime, cadence: int) -> float:
    expected = max(1, int((hi - lo).total_seconds() // (cadence * 60)))
    return (bisect.bisect_right(times, hi) - bisect.bisect_left(times, lo)) / expected


def onsets(series: list[tuple[datetime, float]], threshold: float) -> list[datetime]:
    out: list[datetime] = []
    last_above: datetime | None = None
    for t, v in series:
        if v >= threshold:
            if last_above is None or t - last_above >= REARM:
                out.append(t)
            last_above = t
    return out


def score_gridded(event_series: dict[str, Any], thresholds: tuple[float, ...], latency: timedelta,
                  cadence: int, usgs: dict[str, Any], basin_sites: set[str], dry_cadence: int,
                  dry_sites: dict[str, set[str]]) -> dict[str, Any]:
    """Lead-time metrics for one gridded source over every event (see module docstring)."""
    out: dict[str, Any] = {"latency_minutes_applied": minutes(latency), "thresholds": {}}
    for thr in thresholds:
        res: dict[str, Any] = {}
        # (1) Fiona action-stage crossings.
        fiona = usgs["events"]["fiona-2022"]
        ser = event_series["fiona-2022"]
        rows, unscored = [], {"no_basin": 0, "no_series": 0}
        for c in fiona["crossings"]:
            site = c["site"]
            if site not in basin_sites:
                unscored["no_basin"] += 1
                continue
            s = ser.get(site, [])
            times = [t for t, _ in s]
            crossing = parse_iso(c["crossing"])
            if coverage(times, crossing - LOOKBACK, crossing, cadence) < 0.8:
                unscored["no_series"] += 1
                continue
            t = first_at_or_above(s, times, thr, crossing - LOOKBACK, crossing + LOOKAHEAD)
            avail = t + latency if t else None
            det = parse_iso(c["detector_opened_run"]) if c["detector_opened_run"] else None
            nwps = parse_iso(c["nwps_visible_run"])
            ref = det or nwps
            rows.append({"site": site, "crossing": c["crossing"], "kind": c["kind"],
                         "trigger_available": iso(avail),
                         "lead_vs_detector_min": minutes(det - avail) if det and avail else None,
                         "lead_vs_nwps_min": minutes(nwps - avail) if avail else None,
                         "lead_vs_crossing_min": minutes(crossing - avail) if avail else None,
                         "lead_vs_reference_min": minutes(ref - avail) if avail else None,
                         "ahead_of_reference": bool(avail and avail <= ref),
                         "reference": "detector" if det else "nwps"})
        res["fiona_crossings"] = summarise_crossings(rows, unscored)
        # (2) Detector episodes preceded by a trigger, (3) warnings, (4) dry-season specificity.
        res["episodes"] = {}
        res["warnings"] = {}
        for eid, ev in usgs["events"].items():
            if eid == "maria-2017" or eid not in event_series:
                continue
            ser = event_series[eid]
            eps = [e for e in ev["episodes"] if e["site"] in basin_sites and ser.get(e["site"])]
            leads = []
            for e in eps:
                opened = parse_iso(e["opened_run"])
                s = ser[e["site"]]
                times = [t for t, _ in s]
                t = first_at_or_above(s, times, thr, opened - EPISODE_LOOKBACK - latency, opened - latency)
                if t is not None:
                    leads.append(minutes(opened - (t + latency)))
            res["episodes"][eid] = {"episodes": len(eps), "preceded": len(leads),
                                    "share": share(len(leads), len(eps)),
                                    "lead_min_median": med(leads), "lead_min_iqr": quartiles(leads)}
            if ev["kind"] == "warning":
                w = ev["warning"]
                start = parse_iso(w["start"])
                firsts = []
                for site in w["stream_sites_in_area"]:
                    if site in basin_sites and ser.get(site):
                        s = ser[site]
                        times = [t for t, _ in s]
                        t = first_at_or_above(s, times, thr, start - EPISODE_LOOKBACK, parse_iso(w["end"]))
                        if t is not None:
                            firsts.append(t + latency)
                first = min(firsts) if firsts else None
                det = [parse_iso(e["opened_run"]) for e in w["episodes"]]
                res["warnings"][eid] = {
                    "warned_municipios": w["municipios"],
                    "basins_scored": sum(1 for s in w["stream_sites_in_area"] if s in basin_sites and ser.get(s)),
                    "first_trigger_available": iso(first),
                    "lead_vs_warning_issue_min": minutes(start - first) if first else None,
                    "detector_first_open": iso(min(det)) if det else None,
                    "lead_vs_detector_min": minutes(min(det) - first) if first and det else None}
            if ev["kind"] == "quiet":
                eps_by_site: dict[str, list[datetime]] = {}
                for e in ev["episodes"]:
                    eps_by_site.setdefault(e["site"], []).append(parse_iso(e["opened_run"]))
                scored = sorted(s for s in basin_sites if ser.get(s) and s in dry_sites[eid])
                total = false = 0
                for site in scored:
                    for t in onsets(ser[site], thr):
                        avail = t + latency
                        total += 1
                        if not any(avail - ASSOC_BEFORE <= o <= avail + ASSOC_AFTER
                                   for o in eps_by_site.get(site, [])):
                            false += 1
                days = (parse_iso(ev["end"]) - parse_iso(ev["start"])).total_seconds() / 86400
                per = len(scored) * days / 30
                res["dry_season"] = {"basins": len(scored),
                                     "basins_without_stage_readings": sorted(
                                         s for s in basin_sites if ser.get(s) and s not in dry_sites[eid]),
                                     "days": days,
                                     "sampling_minutes": dry_cadence,
                                     "trigger_onsets": total, "without_episode": false,
                                     "onsets_per_basin_30d": round(total / per, 3) if per else None,
                                     "false_per_basin_30d": round(false / per, 3) if per else None}
        out["thresholds"][str(thr)] = res
    return out


def summarise_crossings(rows: list[dict[str, Any]], unscored: dict[str, int]) -> dict[str, Any]:
    limb = [r for r in rows if r["kind"] == "rising_limb"]
    ahead = [r for r in limb if r["ahead_of_reference"]]
    # Criterion: at least 30 minutes ahead of the reference (the detector's opening run, or the
    # NWPS-visible run where the detector did not open). A crossing with no trigger counts against.
    ahead30 = [r for r in limb if r["lead_vs_reference_min"] is not None and r["lead_vs_reference_min"] >= 30]
    lead_det = [r["lead_vs_detector_min"] for r in limb if r["lead_vs_detector_min"] is not None]
    return {
        "unscored": unscored, "scored_all_kinds": len(rows),
        "rising_limb_scored": len(limb), "rising_limb_ahead": len(ahead),
        "rising_limb_ahead_share": share(len(ahead), len(limb)),
        "rising_limb_ahead_30min": len(ahead30), "rising_limb_ahead_30min_share": share(len(ahead30), len(limb)),
        "lead_vs_detector_min_median": med(lead_det), "lead_vs_detector_min_iqr": quartiles(lead_det),
        "lead_vs_nwps_min_median": med([r["lead_vs_nwps_min"] for r in limb if r["lead_vs_nwps_min"] is not None]),
        "lead_vs_crossing_min_median": med([r["lead_vs_crossing_min"] for r in limb
                                            if r["lead_vs_crossing_min"] is not None]),
        "detail": rows,
    }


def load_nwm(args: argparse.Namespace, event: str) -> tuple[dict[str, datetime], dict[str, dict[str, list]], dict]:
    """Cycle availability (latest GCS update of its 48 files), reach forecasts per complete cycle,
    and the bookkeeping: files read, failed downloads, incomplete cycles, reaches absent from files."""
    every = read_jsonl(args.cache / "nwm" / f"{event}.jsonl")
    rows = [r for r in every if "flows_cfs" in r]
    missing = sorted({reach for r in rows for reach in r.get("reaches_missing", [])})
    avail: dict[str, datetime] = {}
    counts: dict[str, int] = {}
    fc: dict[str, dict[str, list]] = {}
    for r in rows:
        cyc = r["cycle"]
        counts[cyc] = counts.get(cyc, 0) + 1
        updated = parse_iso(r["gcs_updated"])
        avail[cyc] = max(avail.get(cyc, updated), updated)
        for reach, q in r["flows_cfs"].items():
            if q is not None:
                fc.setdefault(cyc, {}).setdefault(reach, []).append((parse_iso(r["valid"]), q))
    complete = {c for c, n in counts.items() if n >= NWM_STEPS}
    books = {"files_read": len(rows), "files_failed": len(every) - len(rows),
             "cycles_complete": len(complete), "cycles_incomplete": sorted(set(counts) - complete),
             "reaches_absent_from_files": missing}
    return ({c: t for c, t in avail.items() if c in complete},
            {c: {k: sorted(v) for k, v in reach.items()} for c, reach in fc.items() if c in complete}, books)


def issued(fc: dict[str, dict[str, list]], avail: dict[str, datetime], cycle: str, reach: str) -> list:
    """A cycle's forecast for a reach without the points already past when the cycle became
    available (about f001-f003): a trigger can act only on the points still ahead of it."""
    return [(t, v) for t, v in fc.get(cycle, {}).get(reach, []) if t >= avail[cycle]]


def score_nwm_dry(args: argparse.Namespace, eid: str, ev: dict[str, Any], links: dict[str, Any],
                  avail: dict[str, datetime], fc: dict[str, dict[str, list]]) -> dict[str, Any]:
    """Dry-season specificity, as for the gridded sources: a trigger is a forecast valid time at or
    above the NWPS action flow (from any complete cycle, counting only points valid at or after the
    cycle became available); onsets re-arm after REARM; an onset counts
    against NWM when no detector episode opened at the site within ASSOC of it. Scored at linked
    sites with an action flow and stage readings in the window. No discharge was read in this window,
    so no contingency or peak skill is computed."""
    lo, hi = parse_iso(ev["start"]), parse_iso(ev["end"])
    staged = dry_stage_sites(args, eid)
    eps_by_site: dict[str, list[datetime]] = {}
    for e in ev["episodes"]:
        eps_by_site.setdefault(e["site"], []).append(parse_iso(e["opened_run"]))
    scored = sorted(s for s, link in links.items() if link["action_flow_cfs"] is not None and s in staged
                    and any(fc.get(c, {}).get(link["reach"]) for c in avail))
    days = (hi - lo).total_seconds() / 86400
    per = len(scored) * days / 30

    def rate(max_lead: timedelta, before: timedelta, after: timedelta) -> dict[str, Any]:
        total = false = reach_cycles = 0
        for site in scored:
            link = links[site]
            above: set[datetime] = set()
            for c in avail:
                start = parse_iso(c)
                hits = [t for t, v in issued(fc, avail, c, link["reach"]) if lo <= t <= hi
                        and v >= link["action_flow_cfs"] and t - start <= max_lead]
                reach_cycles += bool(hits)
                above.update(hits)
            for t in onsets([(t, 1.0) for t in sorted(above)], 1.0):
                total += 1
                if not any(t - before <= o <= t + after for o in eps_by_site.get(site, [])):
                    false += 1
        return {"reach_cycles_forecasting_action_flow": reach_cycles,
                "trigger_onsets": total, "without_episode": false,
                "onsets_per_basin_30d": round(total / per, 3) if per else None,
                "false_per_basin_30d": round(false / per, 3) if per else None}

    # Post-hoc sensitivity (not used for the decision): shorter forecast leads, wider association.
    sensitivity = {f"leads_le_{h}h_assoc_{int(b.total_seconds() // 3600)}h_{int(a.total_seconds() // 3600)}h":
                   rate(timedelta(hours=h), b, a)
                   for h in (12, 6) for b, a in ((ASSOC_BEFORE, ASSOC_AFTER), (timedelta(hours=24), timedelta(hours=24)))}
    sensitivity["leads_le_48h_assoc_24h_24h"] = rate(timedelta(hours=NWM_STEPS), timedelta(hours=24),
                                                     timedelta(hours=24))
    return {"dry_season": {"reaches": len(scored), "days": days, "cycles": len(avail),
                           **rate(timedelta(hours=NWM_STEPS), ASSOC_BEFORE, ASSOC_AFTER),
                           "sensitivity_post_hoc": dict(sorted(sensitivity.items()))}}


def score_nwm(args: argparse.Namespace, usgs: dict[str, Any]) -> dict[str, Any]:
    links = gauge_reaches()
    out: dict[str, Any] = {"events": {}}
    for eid in nwm_windows(usgs):
        ev = usgs["events"][eid]
        avail, fc, books = load_nwm(args, eid)
        if ev["kind"] == "quiet":
            out["events"][eid] = {"files": books, **score_nwm_dry(args, eid, ev, links, avail, fc)}
            continue
        obs = json.loads((args.cache / "usgs" / f"{eid}.series.json").read_text())["discharge"]
        obs_s = {site: sorted((parse_iso(t), v) for t, v in s) for site, s in obs.items()}
        lo, hi = parse_iso(ev["start"]), parse_iso(ev["end"])
        cycles = sorted(avail)
        res: dict[str, Any] = {"files": books, "cycles": [{"cycle": c, "available": iso(avail[c]),
                                           "latency_min": minutes(avail[c] - parse_iso(c))} for c in cycles]}
        # Reach-level contingency over the event window, against NWPS action flow; forecasts count
        # only from points still ahead when their cycle became available.
        table = {"hit": 0, "miss": 0, "false_alarm": 0, "correct_negative": 0, "no_observation": 0}
        for site, link in sorted(links.items()):
            if link["action_flow_cfs"] is None:
                continue
            q = [v for t, v in obs_s.get(site, []) if lo <= t <= hi]
            f = [v for c in cycles for t, v in issued(fc, avail, c, link["reach"]) if lo <= t <= hi]
            if not q:
                table["no_observation"] += 1
                continue
            o, p = max(q) >= link["action_flow_cfs"], bool(f) and max(f) >= link["action_flow_cfs"]
            table["hit" if o and p else "miss" if o else "false_alarm" if p else "correct_negative"] += 1
        res["action_flow_contingency"] = table
        res["pod"] = share(table["hit"], table["hit"] + table["miss"])
        res["far"] = share(table["false_alarm"], table["hit"] + table["false_alarm"])
        # Peak magnitude and timing by lead bucket.
        buckets: dict[str, dict[str, list[float]]] = {}
        for site, link in sorted(links.items()):
            q_s = obs_s.get(site, [])
            for c in cycles:
                f_s = fc.get(c, {}).get(link["reach"], [])
                if not f_s or not q_s:
                    continue
                p_lo, p_hi = max(lo, f_s[0][0]), min(hi, f_s[-1][0])
                q_win = [(t, v) for t, v in q_s if p_lo <= t <= p_hi]
                f_win = [(t, v) for t, v in f_s if p_lo <= t <= p_hi]
                hours = (p_hi - p_lo).total_seconds() / 3600
                if hours < 6 or len(q_win) < 0.8 * hours or not f_win:
                    continue
                tq, vq = max(q_win, key=lambda x: x[1])
                tf, vf = max(f_win, key=lambda x: x[1])
                if vq < 10:
                    continue  # base flow: a ratio says nothing about flood skill
                lead = (tq - avail[c]).total_seconds() / 3600
                b = "peak_before_available" if lead < 0 else "0-12h" if lead < 12 else "12-24h" if lead < 24 \
                    else "24-48h"
                bucket = buckets.setdefault(b, {"ratio": [], "timing_h": []})
                bucket["ratio"].append(vf / vq)
                bucket["timing_h"].append((tf - tq).total_seconds() / 3600)
        res["peak_skill"] = {
            b: {"reach_cycles": len(v["ratio"]),
                "peak_ratio_median": round(statistics.median(v["ratio"]), 3),
                "peak_ratio_within_0.5_2_share": share(sum(1 for r in v["ratio"] if 0.5 <= r <= 2), len(v["ratio"])),
                "timing_error_h_median": round(statistics.median(v["timing_h"]), 1),
                "abs_timing_error_h_median": round(statistics.median([abs(x) for x in v["timing_h"]]), 1)}
            for b, v in sorted(buckets.items())}
        # Crossing lead (Fiona only): earliest available cycle forecasting action flow near it, from
        # points still ahead when the cycle became available.
        if ev["kind"] == "storm":
            rows, unscored = [], {"no_reach_or_action_flow": 0, "no_forecast": 0}
            for c in ev["crossings"]:
                link = links.get(c["site"])
                if not link or link["action_flow_cfs"] is None:
                    unscored["no_reach_or_action_flow"] += 1
                    continue
                crossing = parse_iso(c["crossing"])
                usable = [cy for cy in cycles if fc.get(cy, {}).get(link["reach"])]
                if not usable:
                    unscored["no_forecast"] += 1
                    continue
                first = None
                for cy in sorted(usable, key=lambda cy: avail[cy]):
                    if avail[cy] > crossing + LOOKAHEAD:
                        break
                    near = [v for t, v in issued(fc, avail, cy, link["reach"]) if abs(t - crossing) <= NWM_WINDOW]
                    if near and max(near) >= link["action_flow_cfs"]:
                        first = avail[cy]
                        break
                det = parse_iso(c["detector_opened_run"]) if c["detector_opened_run"] else None
                nwps = parse_iso(c["nwps_visible_run"])
                rows.append({"site": c["site"], "crossing": c["crossing"], "kind": c["kind"],
                             "trigger_available": iso(first),
                             "lead_vs_detector_min": minutes(det - first) if det and first else None,
                             "lead_vs_nwps_min": minutes(nwps - first) if first else None,
                             "lead_vs_crossing_min": minutes(crossing - first) if first else None,
                             "lead_vs_reference_min": minutes((det or nwps) - first) if first else None,
                             "ahead_of_reference": bool(first and first <= (det or nwps)),
                             "reference": "detector" if det else "nwps"})
            res["fiona_crossings"] = summarise_crossings(rows, unscored)
        if ev["kind"] == "warning":
            w = ev["warning"]
            sites = [s for s in w["stream_sites_in_area"] if s in links]
            res["warned_reaches"] = [
                {"site": s, "reach": links[s]["reach"], "action_flow_cfs": links[s]["action_flow_cfs"],
                 "forecast_max_cfs": max((v for c in cycles for t, v in issued(fc, avail, c, links[s]["reach"])
                                          if lo <= t <= hi), default=None),
                 "observed_max_cfs": max((v for t, v in obs_s.get(s, []) if lo <= t <= hi), default=None)}
                for s in sites]
        out["events"][eid] = res
    return out


def cmd_score(args: argparse.Namespace) -> int:
    usgs = json.loads((args.out / "usgs_reference.json").read_text())
    probe = json.loads((args.out / "probe_summary.json").read_text())
    basin_sites = set(load_polygons(args))

    def latency(product: str) -> timedelta:
        p = probe["mrms"]["products"][GRID_PRODUCTS[product][2]]["latency_minutes_listing_floor"]["p90"]
        return timedelta(minutes=float(p) + 1)  # listing stamps are floored to the minute

    def transform(product: str, raw: dict[str, list[tuple[datetime, float]]]) -> dict[str, Any]:
        if product == "qpe15":  # basin-mean 1-hour depth from four 15-minute files
            return {s: rolling_hour(v, 15) for s, v in raw.items()}
        if product == "ffg":  # percent -> ratio
            return {s: [(t, round(x / FFG_PERCENT, 4)) for t, x in v] for s, v in raw.items()}
        return raw

    sources: dict[str, Any] = {}
    events = ["fiona-2022", "dry-2026-02"] + [e for e, ev in usgs["events"].items() if ev["kind"] == "warning"]
    dry_sites = {e: dry_stage_sites(args, e) for e, ev in usgs["events"].items() if ev["kind"] == "quiet"}
    for key, product, thresholds in (
            ("mrms_radar_only_qpe", "qpe15", QPE_THRESHOLDS_MM),
            ("mrms_flash_crest_max_unit_streamflow", "flash", FLASH_THRESHOLDS),
            ("mrms_flash_qpe_to_ffg_ratio_01h", "ffg", FFG_THRESHOLDS)):
        series = {e: transform(product, grid_series(args, product, e)) for e in events}
        cadence, dry = SAMPLE_MINUTES[product]
        sources[key] = score_gridded(series, thresholds, latency(product), cadence, usgs, basin_sites, dry,
                                     dry_sites)
        inputs = {}
        for e in events:
            path = args.cache / "grid" / f"{product}.{e}.jsonl"
            rows = read_jsonl(path)
            inputs[e] = {"files": len(rows), "failed": sum(1 for r in rows if "error" in r),
                         "sha256": sha256(path.read_bytes())}
        sources[key]["inputs"] = inputs
    sources["nwm_short_range"] = score_nwm(args, usgs)
    sources["nwm_short_range"]["inputs"] = {
        e: sha256((args.cache / "nwm" / f"{e}.jsonl").read_bytes()) for e in nwm_windows(usgs)}
    payload = {
        "definitions": {
            "lookback_h": LOOKBACK.total_seconds() / 3600, "lookahead_h": LOOKAHEAD.total_seconds() / 3600,
            "episode_lookback_h": EPISODE_LOOKBACK.total_seconds() / 3600, "rearm_h": REARM.total_seconds() / 3600,
            "dry_association_h": [-ASSOC_BEFORE.total_seconds() / 3600, ASSOC_AFTER.total_seconds() / 3600],
            "nwm_window_h": NWM_WINDOW.total_seconds() / 3600,
            "detector_replay_latency_min": minutes(DETECTOR_LATENCY),
            "qpe_trigger": "basin-mean radar-only 1-hour depth (sum of four 15-minute files) >= threshold mm",
            "flash_trigger": "basin maximum CREST max unit streamflow >= threshold m3 s-1 km-2",
            "ffg_trigger": "basin maximum 1-hour QPE-to-FFG ratio (published percent / 100) >= threshold",
            "sample_minutes_event_dry": SAMPLE_MINUTES,
            "nwm_trigger": "any available short-range cycle forecasting >= NWPS action flow within ±6 h, "
                           "from points valid at or after the cycle became available",
        },
        "basins_scored": len(basin_sites),
        "sources": sources,
    }
    write_json(args.out / "backtest_results.json", payload)
    print("wrote", args.out / "backtest_results.json")
    return 0


#: Co-located files for the FFG units check: a rainy Fiona time, same valid minute.
FFG_CHECK = ("CARIB/RadarOnly_QPE_01H_00.00/20220918/MRMS_RadarOnly_QPE_01H_00.00_20220918-180000.grib2.gz",
             "CARIB/FLASH_QPE_FFG01H_00.00/20220918/MRMS_FLASH_QPE_FFG01H_00.00_20220918-180000.grib2.gz")


def cmd_ffgunits(args: argparse.Namespace) -> int:
    """Implied 1-hour FFG = radar-only 1-h QPE / FFG01H value, read as percent or as ratio."""
    import numpy as np
    import pygrib

    fields, inputs = [], []
    with client() as http:
        for key in FFG_CHECK:
            path = args.cache / "ffgunits" / Path(key).name
            path.parent.mkdir(parents=True, exist_ok=True)
            if not path.is_file():
                path.write_bytes(get(http, MRMS_S3 + key))
            body = path.read_bytes()
            inputs.append({"url": MRMS_S3 + key, "sha256": sha256(body), "size": len(body)})
            with tempfile.NamedTemporaryFile(suffix=".grib2") as tmp:
                tmp.write(gzip.decompress(body))
                tmp.flush()
                grbs = pygrib.open(tmp.name)
                g = grbs.message(1)
                lats, lons = g.latlons()
                fields.append((np.ma.filled(g.values.astype("float64"), np.nan), lats,
                               np.where(lons > 180, lons - 360, lons),
                               [g["discipline"], g["parameterCategory"], g["parameterNumber"]]))
                grbs.close()
    (qpe, lat, lon, qid), (ffg, lat2, lon2, fid) = fields
    assert qpe.shape == ffg.shape and np.allclose(lat, lat2) and np.allclose(lon, lon2)
    box = (lon >= -67.95) & (lon <= -65.20) & (lat >= 17.85) & (lat <= 18.55)
    ok = box & (qpe >= 5) & (ffg > 0)
    implied = qpe[ok] / (ffg[ok] / FFG_PERCENT)
    payload = {
        "method": "cells in the PR bbox with radar-only 1-h QPE >= 5 mm and FFG01H > 0; implied 1-h FFG "
                  "= QPE / (value / 100) if the field is percent, QPE / value if it is a ratio",
        "inputs": inputs, "grib_ids_qpe_ffg": [qid, fid], "cells": int(ok.sum()),
        "qpe_mm_max": round(float(np.nanmax(qpe[box])), 1),
        "ffg_value_max": round(float(np.nanmax(ffg[box])), 1),
        "implied_ffg_mm_if_percent_p10_p50_p90": [round(float(x), 1) for x in np.percentile(implied, [10, 50, 90])],
        "implied_ffg_mm_if_ratio_p50": round(float(np.median(qpe[ok] / ffg[ok])), 2),
        "reference": "SERFC FFGSJU county 1-h FFG, 2026-12-06: 0.8-1.7 in (20-43 mm)",
    }
    write_json(args.out / "ffg_units_check.json", payload)
    print(json.dumps(payload, indent=1))
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("command", choices=["usgs", "basins", "grid", "ffgunits", "nwm", "stageiv", "score"])
    ap.add_argument("--out", type=Path, default=Path(__file__).resolve().parent)
    ap.add_argument("--cache", type=Path, required=True)
    ap.add_argument("--product", choices=sorted(GRID_PRODUCTS))
    args = ap.parse_args(argv)
    if args.command == "grid" and not args.product:
        ap.error("grid needs --product")
    commands = {"usgs": cmd_usgs, "basins": cmd_basins, "grid": cmd_grid, "ffgunits": cmd_ffgunits, "nwm": cmd_nwm,
                "stageiv": cmd_stageiv, "score": cmd_score}
    return commands[args.command](args)


if __name__ == "__main__":
    sys.exit(main())
