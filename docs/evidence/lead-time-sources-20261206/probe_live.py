#!/usr/bin/env python3
"""Live probes for ADR-0005: lead-time sources for river flash-flood monitoring (#468).

Read-only requests to MRMS (NCEP and the NOAA Open Data mirror on AWS), NWPS and the
National Water Model (AWS and Google Cloud mirrors). Every response is SHA-256 hashed and
logged in ``receipt.json``. Small responses are kept under ``raw/``: text listings are
gzipped with a zero mtime so the stored bytes are reproducible, GRIB2 files are kept as
served. Nothing is written outside ``--out``.

    python probe_live.py snapshot --out DIR [--data-dir data]
    python probe_live.py poll-nwps-lag --out DIR [--minutes 360] [--every 300]
    python probe_live.py verify --out DIR

``snapshot`` needs httpx, numpy, pygrib and shapely (to decode the GRIB2 samples and mask
them to Puerto Rico land); ``poll-nwps-lag`` and ``verify`` need httpx only.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import re
import statistics
import sys
import tempfile
import time
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any
from xml.etree import ElementTree

import httpx

UA = "aguayluz-pr/0.1 (github.com/jotaele44/aguayluz-pr)"
NCEP = "https://mrms.ncep.noaa.gov/2D/CARIB/{product}/"
MRMS_S3 = "https://noaa-mrms-pds.s3.amazonaws.com/"
NWM_S3 = "https://noaa-nwm-pds.s3.amazonaws.com/"
GCS_LIST = "https://storage.googleapis.com/storage/v1/b/national-water-model/o"
NWPS = "https://api.water.noaa.gov/nwps/v1"
S3_NS = {"s3": "http://s3.amazonaws.com/doc/2006-03-01/"}

#: lon/lat box of the NWPS gauge ingest.
PR_BBOX = (-67.95, 17.85, -65.20, 18.55)
#: NEXRAD TJUA (San Juan radar, Cayey), lon/lat.
TJUA = (-66.0781, 18.1157)

#: CARIB products probed: name -> (AWS level suffix, nominal cadence in minutes).
MRMS_PRODUCTS: dict[str, tuple[str, int]] = {
    "RadarOnly_QPE_15M": ("00.00", 15),
    "RadarOnly_QPE_01H": ("00.00", 2),
    "MultiSensor_QPE_01H_Pass1": ("00.00", 60),
    "MultiSensor_QPE_01H_Pass2": ("00.00", 60),
    "PrecipRate": ("00.00", 2),
    "RadarQualityIndex": ("00.00", 2),
    "FLASH_CREST_MAXUNITSTREAMFLOW": ("00.00", 10),
    "FLASH_QPE_FFG01H": ("00.00", 2),
    "FLASH_QPE_ARI01H": ("00.00", 2),
}
#: Products whose archive completeness the backtest depends on.
ARCHIVE_PRODUCTS = ("RadarOnly_QPE_15M", "MultiSensor_QPE_01H_Pass2",
                    "FLASH_CREST_MAXUNITSTREAMFLOW", "FLASH_QPE_FFG01H")


def _days(start: str, end: str) -> list[str]:
    a, b = date.fromisoformat(start), date.fromisoformat(end)
    return [(a + timedelta(days=i)).strftime("%Y%m%d") for i in range((b - a).days + 1)]


#: UTC days the backtest windows touch.
EVENT_DAYS = (_days("2022-09-17", "2022-09-19") + ["20260809", "20260810", "20260919",
              "20260920", "20261119", "20261120"] + _days("2026-02-01", "2026-02-14"))

_ROW = re.compile(
    r'href="(MRMS_[A-Za-z0-9_.]+?_(\d{8}-\d{6})\.grib2\.gz)">[^<]*</a></td>'
    r'<td[^>]*>\s*(\d{2}-[A-Za-z]{3}-\d{4} \d{2}:\d{2})\s*</td><td[^>]*>\s*([^<]*?)\s*</td>')
_VALID = re.compile(r"_(\d{8}-\d{6})\.grib2\.gz$")
_NWM_FILE = re.compile(r"nwm\.t(\d{2})z\.(short_range|analysis_assim)\.channel_rt\.(f\d{3}|tm\d{2})\.")


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def iso(t: datetime | None) -> str | None:
    return t.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ") if t else None


def parse_iso(text: str) -> datetime:
    return datetime.fromisoformat(text.replace("Z", "+00:00")).astimezone(timezone.utc)


def stats(values: list[float]) -> dict[str, Any]:
    if not values:
        return {"n": 0}
    ordered = sorted(values)

    def q(p: float) -> float:
        return round(ordered[min(len(ordered) - 1, int(round(p * (len(ordered) - 1))))], 2)

    return {"n": len(ordered), "min": round(ordered[0], 2), "p50": round(statistics.median(ordered), 2),
            "p90": q(0.9), "max": round(ordered[-1], 2)}


# ------------------------------------------------------------------------ recording


class Recorder:
    """Issues requests and keeps a receipt entry per response."""

    def __init__(self, out: Path) -> None:
        self.out = out
        self.entries: list[dict[str, Any]] = []
        self.client = httpx.Client(timeout=180, headers={"User-Agent": UA})

    def close(self) -> None:
        self.client.close()

    def request(self, name: str, url: str, *, params: dict[str, Any] | None = None,
                method: str = "GET", keep: str | None = None, gzip_store: bool = False,
                attempts: int = 3) -> tuple[httpx.Response | None, bytes]:
        response: httpx.Response | None = None
        error: str | None = None
        retrieved = utcnow()
        t0 = time.monotonic()
        for attempt in range(attempts):
            retrieved = utcnow()
            t0 = time.monotonic()
            try:
                response = self.client.request(method, url, params=params)
                error = None
                if response.status_code < 500:
                    break
            except httpx.HTTPError as exc:
                response, error = None, f"{type(exc).__name__}: {exc}"
            time.sleep(2 * (attempt + 1))
        body = response.content if response is not None else b""
        entry: dict[str, Any] = {
            "name": name, "method": method,
            "url": str(response.request.url) if response is not None else url,
            "status": response.status_code if response is not None else None,
            "retrieved_at": iso(retrieved),
            "elapsed_ms": round((time.monotonic() - t0) * 1000),
            "headers": {k: response.headers[k] for k in
                        ("date", "last-modified", "etag", "content-length", "content-type")
                        if response is not None and k in response.headers},
            "size": len(body) if method == "GET" else None,
            "sha256": hashlib.sha256(body).hexdigest() if method == "GET" else None,
            "stored": None, "error": error,
        }
        if keep and response is not None and response.status_code == 200:
            path = self.out / "raw" / keep
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(gzip.compress(body, mtime=0) if gzip_store else body)
            entry["stored"] = f"raw/{keep}"
            entry["stored_encoding"] = "gzip(mtime=0) of the response body" if gzip_store else "as served"
        self.entries.append(entry)
        return response, body

    def ok(self, name: str, url: str, **kwargs: Any) -> bytes | None:
        response, body = self.request(name, url, **kwargs)
        return body if response is not None and response.status_code == 200 else None


def s3_list(rec: Recorder, base: str, name: str, *, prefix: str, delimiter: str | None = None,
            keep: str | None = None) -> tuple[list[dict[str, Any]], list[str]]:
    """Every object (key, last_modified, size) and common prefix under ``prefix``."""
    objects: list[dict[str, Any]] = []
    prefixes: list[str] = []
    token: str | None = None
    page = 1
    while True:
        params: dict[str, Any] = {"list-type": "2", "prefix": prefix}
        if delimiter:
            params["delimiter"] = delimiter
        if token:
            params["continuation-token"] = token
        body = rec.ok(f"{name}#p{page}", base, params=params,
                      keep=f"{keep}.p{page}.xml.gz" if keep else None, gzip_store=True)
        if body is None:
            break
        root = ElementTree.fromstring(body)
        for item in root.findall("s3:Contents", S3_NS):
            objects.append({"key": item.findtext("s3:Key", namespaces=S3_NS),
                            "last_modified": item.findtext("s3:LastModified", namespaces=S3_NS),
                            "size": int(item.findtext("s3:Size", default="0", namespaces=S3_NS))})
        prefixes += [p.findtext("s3:Prefix", namespaces=S3_NS) or ""
                     for p in root.findall("s3:CommonPrefixes", S3_NS)]
        token = root.findtext("s3:NextContinuationToken", namespaces=S3_NS)
        if not token:
            break
        page += 1
    return objects, prefixes


def gcs_list(rec: Recorder, name: str, prefix: str, keep: str | None = None) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    token: str | None = None
    page = 1
    while True:
        params = {"prefix": prefix, "fields": "items(name,size,updated),nextPageToken",
                  "maxResults": "1000"}
        if token:
            params["pageToken"] = token
        body = rec.ok(f"{name}#p{page}", GCS_LIST, params=params,
                      keep=f"{keep}.p{page}.json.gz" if keep else None, gzip_store=True)
        if body is None:
            break
        doc = json.loads(body)
        items += doc.get("items") or []
        token = doc.get("nextPageToken")
        if not token:
            break
        page += 1
    return items


# ----------------------------------------------------------------------------- MRMS


def parse_listing(html: str) -> list[dict[str, Any]]:
    rows = []
    for fname, stamp, mtime, size in _ROW.findall(html):
        valid = datetime.strptime(stamp, "%Y%m%d-%H%M%S").replace(tzinfo=timezone.utc)
        modified = datetime.strptime(mtime, "%d-%b-%Y %H:%M").replace(tzinfo=timezone.utc)
        rows.append({"file": fname, "valid": valid, "listed_minute": modified, "size": size})
    return sorted(rows, key=lambda r: r["valid"])


def land_geometry(data_dir: Path) -> Any:
    from shapely.geometry import shape
    from shapely.ops import unary_union

    doc = json.loads((data_dir / "geo" / "pr_municipios.geojson").read_text(encoding="utf-8"))
    return unary_union([shape(f["geometry"]) for f in doc["features"] if f.get("geometry")])


def decode_grib(gz: bytes, land: Any) -> dict[str, Any]:
    """Grid definition and value census of a gzipped MRMS GRIB2 message."""
    import numpy as np
    import pygrib
    import shapely

    with tempfile.NamedTemporaryFile(suffix=".grib2") as tmp:
        tmp.write(gzip.decompress(gz))
        tmp.flush()
        grbs = pygrib.open(tmp.name)
        messages = list(grbs)
        grbs.close()
    g = messages[0]
    values = np.ma.filled(g.values.astype("float64"), np.nan)
    lats, lons = g.latlons()
    lon360 = lons > 180
    lons = np.where(lon360, lons - 360.0, lons)
    in_box = ((lons >= PR_BBOX[0]) & (lons <= PR_BBOX[2]) & (lats >= PR_BBOX[1]) & (lats <= PR_BBOX[3]))
    on_land = np.zeros_like(in_box)
    on_land[in_box] = shapely.contains_xy(land, lons[in_box], lats[in_box])

    def census(mask: Any) -> dict[str, Any]:
        v = values[mask]
        finite = v[np.isfinite(v)]
        negative = finite[finite < 0]
        positive = finite[finite > 0]
        return {
            "cells": int(v.size), "nan": int(v.size - finite.size),
            "negative_codes": {str(k): int(c) for k, c in zip(*np.unique(negative, return_counts=True), strict=True)},
            "zero": int((finite == 0).sum()), "positive": int(positive.size),
            "positive_max": round(float(positive.max()), 3) if positive.size else None,
            "positive_mean": round(float(positive.mean()), 3) if positive.size else None,
        }

    def key(name: str) -> Any:
        try:
            value = g[name]
        except (KeyError, RuntimeError):
            return None
        return value if isinstance(value, (int, float, str)) else str(value)

    return {
        "messages": len(messages),
        "name": key("name"), "shortName": key("shortName"), "units": key("units"),
        "parameterCategory": key("parameterCategory"), "parameterNumber": key("parameterNumber"),
        "discipline": key("discipline"), "dataDate": key("dataDate"), "dataTime": key("dataTime"),
        "validDate": iso(g.validDate.replace(tzinfo=timezone.utc)) if key("validDate") else None,
        "grid": {"Nj": int(values.shape[0]), "Ni": int(values.shape[1]),
                 "lat_first": key("latitudeOfFirstGridPointInDegrees"),
                 "lon_first": key("longitudeOfFirstGridPointInDegrees"),
                 "lat_last": key("latitudeOfLastGridPointInDegrees"),
                 "lon_last": key("longitudeOfLastGridPointInDegrees"),
                 "dlat": key("jDirectionIncrementInDegrees"), "dlon": key("iDirectionIncrementInDegrees"),
                 "gridType": key("gridType"), "packingType": key("packingType")},
        "pr_bbox": census(in_box),
        "pr_land": census(on_land),
    }


def probe_mrms(rec: Recorder, data_dir: Path) -> dict[str, Any]:
    land = land_geometry(data_dir)
    out: dict[str, Any] = {"products": {}}
    for product, (level, cadence) in MRMS_PRODUCTS.items():
        url = NCEP.format(product=product)
        body = rec.ok(f"mrms.ncep.listing.{product}", url, keep=f"mrms/ncep_listing_{product}.html.gz",
                      gzip_store=True)
        result: dict[str, Any] = {"ncep_listing_url": url, "nominal_cadence_minutes": cadence}
        if body is None:
            result["error"] = "listing unavailable"
            out["products"][product] = result
            continue
        rows = parse_listing(body.decode("utf-8", "replace"))
        result["listed_files"] = len(rows)
        result["valid_first"] = iso(rows[0]["valid"]) if rows else None
        result["valid_last"] = iso(rows[-1]["valid"]) if rows else None
        steps = [(b["valid"] - a["valid"]).total_seconds() / 60 for a, b in zip(rows, rows[1:], strict=False)]
        result["cadence_minutes"] = stats(steps)
        result["latency_minutes_listing_floor"] = stats(
            [(r["listed_minute"] - r["valid"]).total_seconds() / 60 for r in rows])
        # Exact latency from Last-Modified on the newest files, and a check that the
        # listing's minute stamps are UTC (HEAD Last-Modified truncated must equal them).
        exact, tz_mismatch = [], 0
        for row in rows[-6:]:
            response, _ = rec.request(f"mrms.ncep.head.{row['file']}", url + row["file"], method="HEAD")
            if response is None or response.status_code != 200 or "last-modified" not in response.headers:
                continue
            modified = parsedate_to_datetime(response.headers["last-modified"]).astimezone(timezone.utc)
            exact.append((modified - row["valid"]).total_seconds() / 60)
            tz_mismatch += int(modified.replace(second=0) != row["listed_minute"])
        result["latency_minutes_head_exact"] = stats(exact)
        result["listing_minute_vs_head_mismatches"] = tz_mismatch
        # Newest file kept and decoded.
        if rows:
            newest = rows[-1]["file"]
            gz = rec.ok(f"mrms.ncep.file.{product}", url + newest, keep=f"mrms/{newest}")
            if gz is not None:
                result["sample_file"] = f"raw/mrms/{newest}"
                result["decode"] = decode_grib(gz, land)
        # AWS mirror: today's objects and their LastModified latency.
        today = rec.entries[-1]["retrieved_at"][:10].replace("-", "")
        objects, _ = s3_list(rec, MRMS_S3, f"mrms.s3.today.{product}",
                             prefix=f"CARIB/{product}_{level}/{today}/")
        lat = []
        for obj in objects:
            m = _VALID.search(obj["key"] or "")
            if m:
                valid = datetime.strptime(m.group(1), "%Y%m%d-%H%M%S").replace(tzinfo=timezone.utc)
                lat.append((parse_iso(obj["last_modified"]) - valid).total_seconds() / 60)
        result["aws_mirror_today"] = {"day": today, "objects": len(objects),
                                      "latency_minutes": stats(lat)}
        out["products"][product] = result
    return out


def probe_mrms_archive(rec: Recorder) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for product in ARCHIVE_PRODUCTS:
        level, cadence = MRMS_PRODUCTS[product]
        _, prefixes = s3_list(rec, MRMS_S3, f"mrms.s3.dates.{product}",
                              prefix=f"CARIB/{product}_{level}/", delimiter="/")
        dates = sorted(p.rstrip("/").rsplit("/", 1)[-1] for p in prefixes)
        expected = 24 * 60 // cadence
        per_day = {}
        for day in EVENT_DAYS:
            objects, _ = s3_list(rec, MRMS_S3, f"mrms.s3.day.{product}.{day}",
                                 prefix=f"CARIB/{product}_{level}/{day}/")
            files = [o for o in objects if _VALID.search(o["key"] or "")]
            per_day[day] = {"files": len(files), "expected": expected,
                            "bytes": sum(o["size"] for o in files)}
        out[product] = {"date_prefixes": len(dates), "first": dates[0] if dates else None,
                        "last": dates[-1] if dates else None, "event_days": per_day}
    return out


# ------------------------------------------------------------------------------ NWPS


def series_summary(block: dict[str, Any] | None) -> dict[str, Any] | None:
    series = (block or {}).get("series") if isinstance(block, dict) else None
    if not series or not series.get("data"):
        return None
    data = series["data"]
    flows = [d.get("flow") for d in data if isinstance(d.get("flow"), (int, float))]
    return {"referenceTime": series.get("referenceTime"), "units": series.get("units"),
            "points": len(data), "first_valid": data[0].get("validTime"),
            "last_valid": data[-1].get("validTime"),
            "flow_max": round(max(flows), 2) if flows else None}


def probe_nwps(rec: Recorder, data_dir: Path) -> dict[str, Any]:
    gauges = [json.loads(line) for line in (data_dir / "nwps_gauge_state.jsonl").read_text().splitlines()
              if line.strip()]
    reaches: dict[str, list[dict[str, Any]]] = {}
    for g in gauges:
        if g.get("reach_id"):
            reaches.setdefault(str(g["reach_id"]), []).append(
                {"lid": g["lid"], "usgs_id": g.get("usgs_id"),
                 "action_flow_cfs": ((g.get("thresholds") or {}).get("action") or {}).get("flow")})
    samples = {"800036908", "800027269"}
    rows = []
    for reach_id in sorted(reaches):
        keep = reach_id in samples
        meta = rec.ok(f"nwps.reach.{reach_id}", f"{NWPS}/reaches/{reach_id}",
                      keep=f"nwps/reach_{reach_id}.json" if keep else None)
        flow = rec.ok(f"nwps.streamflow.{reach_id}", f"{NWPS}/reaches/{reach_id}/streamflow",
                      keep=f"nwps/streamflow_{reach_id}.json" if keep else None)
        row: dict[str, Any] = {"reach_id": reach_id, "gauges": reaches[reach_id],
                               "retrieved_at": rec.entries[-1]["retrieved_at"],
                               "streamflow_sha256": rec.entries[-1]["sha256"]}
        if meta is None or flow is None:
            row["error"] = "reach or streamflow unavailable"
            rows.append(row)
            continue
        meta_doc, flow_doc = json.loads(meta), json.loads(flow)
        row["name"] = meta_doc.get("name")
        row["streamflow_offered"] = meta_doc.get("streamflow")
        for key in ("analysisAssimilation", "shortRange", "mediumRange", "mediumRangeBlend", "longRange"):
            row[key] = series_summary(flow_doc.get(key))
        rows.append(row)
    with_sr = [r for r in rows if r.get("shortRange")]
    errors = [r for r in rows if r.get("error")]
    stage = rec.ok("nwps.gauge.MOCP4.stageflow", f"{NWPS}/gauges/MOCP4/stageflow",
                   keep="nwps/gauge_MOCP4_stageflow.json")
    forecast = (json.loads(stage).get("forecast") or {}) if stage else {}
    return {
        "reaches": len(rows),
        "arithmetic": {"with_short_range": len(with_sr),
                       "without_short_range": len(rows) - len(with_sr) - len(errors),
                       "error": len(errors)},
        "reference_times_short_range": sorted({r["shortRange"]["referenceTime"] for r in with_sr}),
        "medium_or_long_range_nonempty": sum(1 for r in rows if r.get("mediumRange") or r.get("longRange")
                                             or r.get("mediumRangeBlend")),
        "gauge_MOCP4_stage_forecast_points": len(forecast.get("data") or []),
        "gauge_MOCP4_stage_forecast_issued": forecast.get("issuedTime"),
        "rows": rows,
    }


# ------------------------------------------------------------------------------- NWM


def cycles_from(entries: list[tuple[str, str]], day: str) -> dict[str, Any]:
    """Per cycle: channel_rt file count, horizon and publication latency."""
    by: dict[str, list[tuple[str, datetime]]] = {}
    for name, modified in entries:
        m = _NWM_FILE.search(name)
        if m:
            by.setdefault(m.group(1), []).append((m.group(3), parse_iso(modified)))
    out = {}
    for hour, files in sorted(by.items()):
        cycle = datetime.strptime(day + hour, "%Y%m%d%H").replace(tzinfo=timezone.utc)
        times = [t for _, t in files]
        steps = sorted(s for s, _ in files)
        out[f"{hour}z"] = {"channel_rt_files": len(files), "first_step": steps[0], "last_step": steps[-1],
                           "published_first": iso(min(times)), "published_last": iso(max(times)),
                           "latency_minutes_last": round((max(times) - cycle).total_seconds() / 60, 1)}
    return out


def probe_nwm(rec: Recorder) -> dict[str, Any]:
    now = utcnow()
    out: dict[str, Any] = {"aws": {}, "gcs": {}}
    for day in ((now - timedelta(days=1)).strftime("%Y%m%d"), now.strftime("%Y%m%d")):
        for config in ("short_range_puertorico", "analysis_assim_puertorico"):
            objects, _ = s3_list(rec, NWM_S3, f"nwm.s3.{day}.{config}", prefix=f"nwm.{day}/{config}/",
                                 keep=f"nwm/aws_{day}_{config}")
            out["aws"][f"{day}/{config}"] = {
                "objects": len(objects),
                "cycles": cycles_from([(o["key"], o["last_modified"]) for o in objects], day)}
    _, days = s3_list(rec, NWM_S3, "nwm.s3.days", prefix="nwm.", delimiter="/")
    days = sorted(d.strip("/") for d in days)
    out["aws_retention"] = {"days": len(days), "first": days[0] if days else None,
                            "last": days[-1] if days else None}
    for day in ("20220918", "20260919"):
        items = gcs_list(rec, f"nwm.gcs.{day}.short_range_puertorico",
                         f"nwm.{day}/short_range_puertorico/", keep=f"nwm/gcs_{day}_short_range_puertorico")
        out["gcs"][day] = {"objects": len(items),
                           "cycles": cycles_from([(i["name"], i["updated"]) for i in items], day)}
    # Is GCS `updated` a faithful availability time? Compare with AWS LastModified for one day.
    objects, _ = s3_list(rec, NWM_S3, "nwm.s3.20260919.short_range_puertorico",
                         prefix="nwm.20260919/short_range_puertorico/",
                         keep="nwm/aws_20260919_short_range_puertorico")
    aws = {o["key"]: parse_iso(o["last_modified"]) for o in objects if "channel_rt" in (o["key"] or "")}
    gcs = {i["name"]: parse_iso(i["updated"]) for i in
           gcs_list(rec, "nwm.gcs.20260919.again", "nwm.20260919/short_range_puertorico/")
           if "channel_rt" in i["name"]}
    common = sorted(set(aws) & set(gcs))
    out["gcs_vs_aws_20260919"] = {
        "common_channel_rt": len(common), "aws_only": len(set(aws) - set(gcs)),
        "gcs_only": len(set(gcs) - set(aws)),
        "gcs_minus_aws_minutes": stats([(gcs[k] - aws[k]).total_seconds() / 60 for k in common])}
    return out


# ------------------------------------------------------------------------- commands


def snapshot(args: argparse.Namespace) -> int:
    out: Path = args.out
    out.mkdir(parents=True, exist_ok=True)
    rec = Recorder(out)
    started = utcnow()
    try:
        summary = {"started_at": iso(started), "mrms": probe_mrms(rec, args.data_dir),
                   "mrms_archive": probe_mrms_archive(rec), "nwps": probe_nwps(rec, args.data_dir),
                   "nwm": probe_nwm(rec), "finished_at": iso(utcnow())}
    finally:
        rec.close()
    (out / "probe_summary.json").write_text(json.dumps(summary, indent=1, sort_keys=False) + "\n")
    (out / "receipt.json").write_text(json.dumps(
        {"tool": "probe_live.py snapshot", "user_agent": UA, "started_at": iso(started),
         "requests": len(rec.entries),
         "non_200": [e["name"] for e in rec.entries if e["status"] != 200],
         "entries": rec.entries}, indent=1) + "\n")
    print(f"{len(rec.entries)} requests; summary in {out / 'probe_summary.json'}")
    return 0


def newest_complete_cycle(rec: Recorder, now: datetime) -> tuple[str | None, str | None]:
    """Newest PR short-range cycle with all 48 channel_rt files on AWS, and when it completed."""
    best: tuple[str | None, str | None] = (None, None)
    for day in ((now - timedelta(days=1)).strftime("%Y%m%d"), now.strftime("%Y%m%d")):
        objects, _ = s3_list(rec, NWM_S3, f"poll.s3.{day}", prefix=f"nwm.{day}/short_range_puertorico/")
        cycles = cycles_from([(o["key"], o["last_modified"]) for o in objects], day)
        for hour, c in cycles.items():
            if c["channel_rt_files"] >= 48:
                best = (f"{day[:4]}-{day[4:6]}-{day[6:]}T{hour[:2]}:00:00Z", c["published_last"])
    return best


def poll_nwps_lag(args: argparse.Namespace) -> int:
    """Poll until NWPS serves a newer short-range cycle than at the start, or time runs out."""
    out: Path = args.out
    out.mkdir(parents=True, exist_ok=True)
    path = out / "nwps_lag_poll.jsonl"
    rec = Recorder(out)
    deadline = time.monotonic() + args.minutes * 60
    first_ref: str | None = None
    try:
        while True:
            now = utcnow()
            cycle, complete_at = newest_complete_cycle(rec, now)
            body = rec.ok("poll.nwps", f"{NWPS}/reaches/{args.reach}/streamflow")
            ref = (((json.loads(body).get("shortRange") or {}).get("series") or {}).get("referenceTime")
                   if body else None)
            line = {"polled_at": iso(now), "reach": args.reach, "nwps_short_range_reference": ref,
                    "nwps_sha256": rec.entries[-1]["sha256"], "aws_newest_complete_cycle": cycle,
                    "aws_cycle_completed_at": complete_at}
            with path.open("a") as fh:
                fh.write(json.dumps(line) + "\n")
            print(json.dumps(line), flush=True)
            first_ref = first_ref or ref
            if ref and first_ref and ref != first_ref:
                return 0
            if time.monotonic() > deadline:
                return 2
            time.sleep(args.every)
    finally:
        rec.close()


def verify(args: argparse.Namespace) -> int:
    receipt = json.loads((args.out / "receipt.json").read_text())
    bad, checked = [], 0
    for entry in receipt["entries"]:
        if not entry.get("stored"):
            continue
        data = (args.out / entry["stored"]).read_bytes()
        if entry.get("stored_encoding", "").startswith("gzip"):
            data = gzip.decompress(data)
        checked += 1
        if hashlib.sha256(data).hexdigest() != entry["sha256"]:
            bad.append(entry["stored"])
    print(f"verified {checked} stored responses; {len(bad)} mismatches")
    for b in bad:
        print("MISMATCH", b)
    return 1 if bad else 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="command", required=True)
    s = sub.add_parser("snapshot")
    s.add_argument("--out", type=Path, required=True)
    s.add_argument("--data-dir", type=Path, default=Path("data"))
    p = sub.add_parser("poll-nwps-lag")
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--reach", default="800036908")
    p.add_argument("--minutes", type=float, default=360)
    p.add_argument("--every", type=float, default=300)
    v = sub.add_parser("verify")
    v.add_argument("--out", type=Path, required=True)
    args = ap.parse_args(argv)
    return {"snapshot": snapshot, "poll-nwps-lag": poll_nwps_lag, "verify": verify}[args.command](args)


if __name__ == "__main__":
    sys.exit(main())
