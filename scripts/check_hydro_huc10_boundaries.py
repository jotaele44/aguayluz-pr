#!/usr/bin/env python3
"""Check every HUC10 placement in the hydro inventory against the full-resolution WBD.

The inventory places each located feature in a HUC10 by point-in-polygon against
``data/geo/pr_watersheds.geojson``: USGS WBD polygons that ``scripts/ingest_hydro_nhd.py``
simplified to 0.0003° so the file stays small. A feature near a boundary can land in the
wrong HUC10 that way. This check reads the full-resolution WBD HUC10 layer those polygons
were made from (its SHA-256 must equal the pin in ``data/hydro/ingest_surface_receipt.json``),
places every feature again, and measures how far each one is from another HUC10.

Two error sources are weighed, and neither is guessed:

* the simplification, as the largest Hausdorff distance between a simplified and a
  full-resolution HUC10 boundary (the band): a point farther than that from another HUC10
  gets the same HUC10 from both;
* the coordinates themselves, where the source publishes their accuracy: USGS monitoring
  locations carry a coordinate-accuracy code, read from USGS's own code table. PRASA, NHD and
  the other sources publish none, which is recorded as such.

States: ``AGREES`` (same HUC10, farther from another one than the band and the published
accuracy), ``AGREES_NEAR_BOUNDARY``, ``DIFFERS_SETTLED`` (the resolutions differ and the
published accuracy is finer than the distance, so the full-resolution HUC10 holds),
``DIFFERS_UNRESOLVED``, ``ON_SHARED_EDGE``, ``FULL_ONLY``, ``SIMPLIFIED_ONLY`` and
``OUTSIDE_BOTH``. USGS also publishes a HUC for each of its sites; that code is compared
too, as a separate source, and never used to decide a state. It is compared at the level USGS
published (HUC10, or HUC8 for an 8-digit code) and checked against USGS's own current table of
hydrologic-unit codes. A code that table no longer holds is ``retired_code`` and not compared. A
current code that names another HUC is measured: the full-resolution distance from the site to
that HUC, against the coordinates' published accuracy (``within_accuracy``,
``beyond_accuracy``, ``no_accuracy``).

Waterbodies and reservoirs placed from a polygon (NHD or NWI) were placed by its
``representative_point()``, so the check also measures the polygon itself: it reads the
full-resolution polygons the claims were made from (NHD pages whose SHA-256 must equal the
surface receipt's pins; NWI ponds and lakes, which no receipt pins, so every polygon id must
equal a claim's and every claim's point must be reproduced from its polygon), and intersects
each with the full-resolution HUC10s: ``one_huc10``, ``spans_point_majority``,
``spans_point_minority`` or ``outside_huc10s``. The area never changes a placement or a state.

The check changes no placement. It writes ``data/hydro/huc10_boundary_check.json``: the
frozen sources, the input files by SHA-256, counts by type and state that close against
the located total, the USGS verdict counts that close against the sites USGS coded, the
polygon-overlap counts that close against the located waterbodies and reservoirs, and one
row per feature that is not ``AGREES``, whose USGS-published HUC does not agree, or whose
polygon is not wholly in one HUC10. It fails closed when a source differs from its pin or
its claims, the two layers or USGS's code table hold different HUC10s or HUC8s, a count
does not close, or a placement differs farther from a boundary than the band allows.

Needs shapely. ``--verify`` needs nothing extra: it re-hashes the inputs and exits 1 when
the committed ledger no longer matches them.

    python scripts/check_hydro_huc10_boundaries.py --fetch
    python scripts/check_hydro_huc10_boundaries.py --src-dir /path/to/raw
        # wbd/huc10.json, coordinate_accuracy_codes.json, hydrologic_unit_codes.json,
        # nhd_wb/page_*.json, nwi_wb/page_*.json
    python scripts/check_hydro_huc10_boundaries.py --verify
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote

REPO = Path(__file__).resolve().parent.parent
if str(REPO / "src") not in sys.path:
    sys.path.insert(0, str(REPO / "src"))

from aguayluz import CONFIG_DIR, DATA_DIR  # noqa: E402
from aguayluz import hydro_inventory as hi  # noqa: E402
from aguayluz import hydro_watershed as hw  # noqa: E402

SCHEMA = hw.BOUNDARY_CHECK_SCHEMA
LEDGER_FILE = hw.BOUNDARY_CHECK_FILE
SURFACE_RECEIPT = "ingest_surface_receipt.json"
WATERSHED_GEOJSON = "pr_watersheds.geojson"
USGS_SITE_CLAIMS = "claims_usgs_sites.jsonl"
USGS_SITE_SOURCE = hw.USGS_SITE_SOURCE
ACCURACY_CODES_URL = ("https://api.waterdata.usgs.gov/ogcapi/v0/collections/coordinate-accuracy-codes/items"
                      "?f=json&limit=100")
#: USGS's own table of current hydrologic-unit codes, every code under region 2101 (Puerto Rico).
HUC_CODES_URL = ("https://api.waterdata.usgs.gov/ogcapi/v0/collections/hydrologic-unit-codes/items"
                 "?f=json&limit=2000&filter=id%20LIKE%20%272101%25%27&filter-lang=cql-text")
HUC_CODES_FILE = "hydrologic_unit_codes.json"
#: The polygon sources waterbodies and reservoirs were placed from: ledger key → the inventory's
#: source_key, its claims file, the polygon id property, the page size and the --src-dir folder.
#: NHD pages as ``scripts/ingest_hydro_nhd.py`` fetches them (the surface receipt pins each one);
#: NWI as ``scripts/ingest_hydro_wetlands.py`` does, narrowed to the types mapped to waterbody.
NHD_WB, NWI_WB = "nhd_waterbodies", "nwi_waterbodies"
POLYGON_SOURCE_SPECS: dict[str, dict[str, Any]] = {
    NHD_WB: {"source_key": "usgs_nhd_waterbodies", "claims": "claims_nhd_waterbodies.jsonl",
             "id_field": "permanent_identifier", "page": 1000, "dir": "nhd_wb"},
    NWI_WB: {"source_key": "usfws_nwi", "claims": "claims_nwi.jsonl", "id_field": "globalid", "page": 500,
             "dir": "nwi_wb"},
}
NWI_SMALLEST_PAGE = 4
#: An intersection counts toward a HUC10's share only from this area, far below what the
#: claims' 6-decimal coordinates (~0.1 m) can resolve; smaller ones are counted as slivers.
AREA_FLOOR_M2 = 0.01
#: Metres per degree on a local equirectangular projection at Puerto Rico's mid-latitude.
#: Over the island's 17.9–18.6°N the scale error stays under 0.3 %.
LAT0 = 18.2
_PHI = math.radians(LAT0)
M_PER_DEG_LAT = 111132.92 - 559.82 * math.cos(2 * _PHI) + 1.175 * math.cos(4 * _PHI)
M_PER_DEG_LON = 111412.84 * math.cos(_PHI) - 93.5 * math.cos(3 * _PHI)
#: An arc-second of latitude is at most 30.92 m anywhere, so this radius never understates.
ARC_SECOND_M = 30.9
#: Search radii (m) for the nearest other HUC10 when a row needs its distance.
_SEARCH_M = (2_000.0, 10_000.0, 60_000.0, 400_000.0)
LEDGER_BUDGET_BYTES = 1_000_000
STATEMENT = ("Placement check of the hydro inventory's HUC10s against the full-resolution WBD. "
             "A HUC10 is not a flow path, and SAME_WATERSHED is never exposure.")
_ACCURACY = re.compile(r"\+ or - ([0-9]*\.?[0-9]+) (sec|min)")


class CheckError(RuntimeError):
    """The inputs or the result failed an invariant; nothing is written."""


def _iso(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _get(url: str) -> bytes:
    import httpx

    from aguayluz.http_retry import get_with_retry
    from aguayluz.hydromet import USER_AGENT

    with httpx.Client(timeout=300, follow_redirects=True, headers={"User-Agent": USER_AGENT}) as client:
        response = get_with_retry(url, client=client)
    if response.status_code != 200 or b'"error"' in response.content[:200]:
        raise CheckError(f"HTTP {response.status_code} from {url}")
    return response.content


def data_path(path: Path, data_dir: Path) -> str:
    """How the ledger names an input: ``data/…`` relative to the data dir."""
    return (Path("data") / path.resolve().relative_to(data_dir.resolve())).as_posix()


def wbd_pin(data_dir: Path, config_dir: Path) -> dict[str, Any]:
    """The surface receipt's manifestation of the WBD HUC10 layer: url, byte_sha256, bytes."""
    config = json.loads((config_dir / hi.SOURCES_CONFIG).read_text(encoding="utf-8"))
    wbd = next(s for s in config["live_sources"] if s["source_key"] == "usgs_wbd")
    prefix = f"{wbd['url']}{wbd['layers']['huc10']}/query"
    receipt = json.loads((data_dir / hi.HYDRO_DIR / SURFACE_RECEIPT).read_text(encoding="utf-8"))
    pins = [m for m in receipt.get("manifestations", [])
            if m.get("source_key") == "usgs_wbd" and str(m.get("url", "")).startswith(prefix)]
    if len(pins) != 1:
        raise CheckError(f"{SURFACE_RECEIPT}: expected one WBD HUC10 manifestation, found {len(pins)}")
    return pins[0]


def accuracy_radii(doc: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """USGS coordinate-accuracy code → description and radius in metres (``None`` when unstated)."""
    out: dict[str, dict[str, Any]] = {}
    for f in doc.get("features", []):
        props = f.get("properties") or {}
        code, text = str(props.get("id") or f.get("id") or ""), str(props.get("coordinate_accuracy_description") or "")
        if not code:
            continue
        match = _ACCURACY.search(text)
        seconds = float(match.group(1)) * (60 if match and match.group(2) == "min" else 1) if match else None
        out[code] = {"description": text, "radius_m": round(seconds * ARC_SECOND_M, 1) if seconds is not None else None}
    if not out:
        raise CheckError("the USGS coordinate-accuracy code table is empty")
    return out


def huc_code_table(doc: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """USGS's current hydrologic-unit codes under 2101 → name and classification code.

    Fails closed on an empty table, a code outside 2101, or a page that holds fewer codes
    than USGS says matched, since a dropped code would read as retired.
    """
    out: dict[str, dict[str, Any]] = {}
    for f in doc.get("features", []):
        props = f.get("properties") or {}
        code = str(props.get("id") or f.get("id") or "")
        if not code.startswith("2101"):
            raise CheckError(f"the USGS hydrologic-unit code table holds {code!r}, outside region 2101")
        out[code] = {"name": props.get("hydrologic_unit_name"),
                     "classification": props.get("hydrologic_unit_classification_code")}
    if not out:
        raise CheckError("the USGS hydrologic-unit code table is empty")
    matched = doc.get("numberMatched")
    if matched is not None and int(matched) != len(out):
        raise CheckError(f"the USGS hydrologic-unit code table matched {matched} codes but returned {len(out)}")
    return out


def polygon_source_urls(config_dir: Path) -> dict[str, dict[str, Any]]:
    """Each polygon source's query URL from the sources config, never hard-coded.

    The NWI query is narrowed to the wetland types the config maps to ``waterbody``, so it
    returns the ponds and lakes the inventory placed and nothing else.
    """
    config = json.loads((config_dir / hi.SOURCES_CONFIG).read_text(encoding="utf-8"))
    live = {s["source_key"]: s for s in config["live_sources"]}
    nhd = live[POLYGON_SOURCE_SPECS[NHD_WB]["source_key"]]
    nwi = live[POLYGON_SOURCE_SPECS[NWI_WB]["source_key"]]
    types = sorted(t for t, kind in nwi["type_map"].items() if kind == "waterbody")
    if not types or "where=1%3D1" not in nwi["url"]:
        raise CheckError("the NWI source config maps no type to waterbody, or its URL has no where=1%3D1 to narrow")
    where = "WETLAND_TYPE IN (" + ",".join(f"'{t}'" for t in types) + ")"
    return {NHD_WB: {"url": nhd["url"], "where": None, "types": None},
            NWI_WB: {"url": nwi["url"].replace("where=1%3D1", "where=" + quote(where, safe="")), "where": where,
                     "types": types}}


def nhd_waterbody_pins(data_dir: Path) -> list[str]:
    """The surface receipt's byte SHA-256 of every NHD waterbody page, in fetch order."""
    receipt = json.loads((data_dir / hi.HYDRO_DIR / SURFACE_RECEIPT).read_text(encoding="utf-8"))
    return [str(m["byte_sha256"]) for m in receipt.get("manifestations", [])
            if m.get("source_key") == POLYGON_SOURCE_SPECS[NHD_WB]["source_key"]]


def fetch_polygon_pages(key: str, url: str) -> list[bytes]:
    """Page a polygon source as its ingest does. NHD keeps the empty page that ends the run,
    as the receipt pins it; NWI splits a page the server cannot render and keeps no empty page."""
    spec = POLYGON_SOURCE_SPECS[key]
    out: list[bytes] = []

    def one(offset: int, count: int) -> int:
        try:
            payload = _get(f"{url}&resultOffset={offset}&resultRecordCount={count}")
        except CheckError:
            if key != NWI_WB or count <= NWI_SMALLEST_PAGE:
                raise
            step = max(NWI_SMALLEST_PAGE, count // 5)
            return sum(one(o, min(step, offset + count - o)) for o in range(offset, offset + count, step))
        n = len(json.loads(payload).get("features") or [])
        if n or key == NHD_WB:
            out.append(payload)
        return n

    offset = 0
    while one(offset, spec["page"]):
        offset += spec["page"]
    return out


def _polygonal(geom: Any) -> Any:
    """A valid polygonal geometry with all of an invalid polygon's area (``make_valid``, not
    ``buffer(0)``, which can drop a self-intersecting polygon's lobes)."""
    import shapely

    if geom.is_valid:
        return geom
    parts = [p for p in shapely.get_parts(shapely.make_valid(geom)) if p.geom_type in ("Polygon", "MultiPolygon")]
    return shapely.union_all(parts)


def polygon_layer(key: str, pages: list[bytes], claims: list[dict[str, Any]]) -> tuple[dict[str, Any], dict[str, Any]]:
    """Each claimed polygon in metres, after the identity tests; and the source's summary.

    Fails closed unless the polygon ids equal the claims' ids exactly and every claim's point is
    reproduced from its polygon by ``representative_point()`` at the claims' 6-decimal rounding:
    NHD from the polygon as served, NWI after ``buffer(0)`` when invalid, as each ingest did.
    """
    from shapely.geometry import shape

    spec = POLYGON_SOURCE_SPECS[key]
    raw: dict[str, Any] = {}
    for payload in pages:
        for f in json.loads(payload).get("features") or []:
            props = {k.lower(): v for k, v in (f.get("properties") or {}).items()}
            pid = str(props.get(spec["id_field"]) or "")
            pid = pid.strip("{}") if key == NWI_WB else pid  # as each ingest keys its claims
            if not pid or not f.get("geometry"):
                raise CheckError(f"{key}: a polygon has no {spec['id_field']} or no geometry")
            raw.setdefault(pid, f["geometry"])  # the ingests keep a repeated id's first polygon
    by_id = {str(c["source_feature_id"]): c for c in claims}
    if set(raw) != set(by_id):
        raise CheckError(f"{key}: the polygon ids and the claims differ: {len(set(raw) - set(by_id))} source-only, "
                         f"{len(set(by_id) - set(raw))} claims-only")
    layer, repaired = {}, 0
    for pid in sorted(raw):
        geom = shape(raw[pid])
        anchor = geom.buffer(0) if key == NWI_WB and not geom.is_valid else geom
        pt = anchor.representative_point()
        claim = by_id[pid]
        if (round(pt.y, 6), round(pt.x, 6)) != (claim["lat"], claim["lon"]):
            raise CheckError(f"{key} {pid}: its polygon's representative point ({pt.y:.7f}, {pt.x:.7f}) is not the "
                             f"claim's ({claim['lat']}, {claim['lon']}): the polygon changed since the ingest")
        if not geom.is_valid:
            repaired += 1
        layer[pid] = _metres(_polygonal(geom))
    summary = {"pages": [{"byte_sha256": hashlib.sha256(p).hexdigest(), "bytes": len(p),
                          "features": len(json.loads(p).get("features") or [])} for p in pages],
               "polygons": len(raw), "claims": len(by_id), "points_reproduced": len(by_id),
               "repaired_geometries": repaired, "page_size": spec["page"], "evidence_tier": "T1"}
    return layer, summary


def _metres(geom: Any) -> Any:
    import numpy as np
    import shapely

    return shapely.transform(geom, lambda xy: xy * np.array([M_PER_DEG_LON, M_PER_DEG_LAT]))


def _huc10_layer(doc: dict[str, Any]) -> dict[str, Any]:
    from shapely.geometry import shape

    out = {}
    for f in doc.get("features", []):
        props = {k.lower(): v for k, v in (f.get("properties") or {}).items()}
        code = str(props.get("huc10") or "")
        if code.startswith("2101") and f.get("geometry"):
            out[code] = _metres(shape(f["geometry"]))
    return out


def _simplified_layer(path: Path) -> dict[str, Any]:
    from shapely.geometry import shape

    doc = json.loads(path.read_text(encoding="utf-8"))
    return {str(f["properties"]["id"]).split(":", 1)[1]: _metres(shape(f["geometry"]))
            for f in doc.get("features", []) if (f.get("properties") or {}).get("level") == "huc10"}


def _features(hydro: Path) -> tuple[list[dict[str, Any]], list[Path]]:
    """Every placed feature (located, of a type ``surface_links`` places), and the files read."""
    placed, files = [], []
    for path in sorted(hydro.glob(hi.FEATURES_FILE.format("*"))):
        rows = [f for f in hi.read_jsonl(path)
                if f.get("lat") is not None and f.get("feature_type") not in hi.HUC10_UNPLACED_TYPES]
        if rows:
            placed += rows
            files.append(path)
    return placed, files


def _usgs_claims(path: Path) -> dict[str, dict[str, Any]]:
    return {c["claim_id"]: c for c in hi.read_claims(path)} if path.is_file() else {}


def _anchor_accuracy(feature: dict[str, Any], claims: dict[str, dict[str, Any]]) -> str | None:
    """Accuracy code of the claim that supplied the feature's coordinates, if it was USGS's."""
    if feature.get("location_source") != USGS_SITE_SOURCE:
        return None
    for cid in sorted(feature.get("claim_ids", [])):
        c = claims.get(cid)
        if c and c.get("lat") == feature["lat"] and c.get("lon") == feature["lon"]:
            code = (c.get("attributes") or {}).get("horizontal_positional_accuracy_code")
            return str(code) if code else None
    return None


def polygon_claims(hydro: Path, key: str, config_dir: Path) -> list[dict[str, Any]] | None:
    """The claims a polygon source's features were placed from; ``None`` when the file is absent."""
    path = hydro / POLYGON_SOURCE_SPECS[key]["claims"]
    if not path.is_file():
        return None
    source_key = POLYGON_SOURCE_SPECS[key]["source_key"]
    claims = [c for c in hi.read_claims(path) if c.get("source_key") == source_key]
    if key == NWI_WB:
        types = set(polygon_source_urls(config_dir)[NWI_WB]["types"])
        claims = [c for c in claims if (c.get("attributes") or {}).get("wetland_type") in types]
    return claims


def check(*, data_dir: Path, config_dir: Path, wbd_payload: bytes, codes_payload: bytes, codes_url: str,
          huc_codes_payload: bytes, huc_codes_url: str, now: str,
          polygon_payloads: dict[str, list[bytes]] | None = None) -> dict[str, Any]:
    """Re-place every feature at full resolution and build the ledger. Pure apart from reads.

    ``polygon_payloads`` holds each polygon source's pages; a source is checked when its claims
    file exists, and then its pages are required.
    """
    import shapely
    from shapely.geometry import Point
    from shapely.strtree import STRtree

    hydro = data_dir / hi.HYDRO_DIR
    polygon_urls = polygon_source_urls(config_dir)
    layers: dict[str, dict[str, Any]] = {}
    polygon_sources: dict[str, dict[str, Any]] = {}
    anchors: dict[str, dict[str, tuple[str, Any, Any]]] = {}  # ledger key → claim id → (polygon id, lat, lon)
    used: dict[str, dict[str, str]] = {key: {} for key in POLYGON_SOURCE_SPECS}  # polygon id → feature id
    claim_files: list[Path] = []
    for key in POLYGON_SOURCE_SPECS:
        claims_ = polygon_claims(hydro, key, config_dir)
        if claims_ is None:
            continue
        pages = (polygon_payloads or {}).get(key)
        if not pages:
            raise CheckError(f"{POLYGON_SOURCE_SPECS[key]['claims']} is present but no {key} pages were given")
        digests = [hashlib.sha256(p).hexdigest() for p in pages]
        if key == NHD_WB and digests != nhd_waterbody_pins(data_dir):
            raise CheckError(f"the {len(pages)} NHD waterbody pages do not hash to the surface receipt's pins: the "
                             "layer changed since the inventory placed its waterbodies; re-run scripts/ingest_hydro_nhd.py")
        layers[key], summary = polygon_layer(key, pages, claims_)
        polygon_sources[key] = {"url": polygon_urls[key]["url"], **summary}
        if key == NHD_WB:
            polygon_sources[key]["matches_surface_receipt"] = True
        else:
            polygon_sources[key]["where"] = polygon_urls[key]["where"]
            polygon_sources[key]["identity"] = ("No receipt pins this query: the polygon ids equal the claims' "
                                                "GlobalIDs and every claim's point is reproduced from its polygon.")
        anchors[key] = {str(c["claim_id"]): (str(c["source_feature_id"]), c["lat"], c["lon"]) for c in claims_}
        claim_files.append(hydro / POLYGON_SOURCE_SPECS[key]["claims"])
    pin = wbd_pin(data_dir, config_dir)
    digest = hashlib.sha256(wbd_payload).hexdigest()
    if digest != pin["byte_sha256"]:
        raise CheckError(f"WBD HUC10 bytes hash to {digest}, not the surface receipt's {pin['byte_sha256']}: "
                         "the layer changed since the simplified polygons were made; re-run "
                         "scripts/ingest_hydro_nhd.py first")
    full = _huc10_layer(json.loads(wbd_payload))
    geojson = data_dir / "geo" / WATERSHED_GEOJSON
    simplified = _simplified_layer(geojson)
    if set(full) != set(simplified) or not full:
        raise CheckError(f"HUC10 codes differ: full resolution {sorted(set(full) - set(simplified))}, "
                         f"simplified {sorted(set(simplified) - set(full))}")
    raw = {k: float(full[k].boundary.hausdorff_distance(simplified[k].boundary)) for k in sorted(full)}
    hausdorff = {k: round(v, 1) for k, v in raw.items()}
    band = math.ceil(max(raw.values()) * 10) / 10  # rounded up, so the band never understates
    radii = accuracy_radii(json.loads(codes_payload))
    table = huc_code_table(json.loads(huc_codes_payload))
    table10 = {c for c in table if len(c) == 10}
    table8 = {c for c in table if len(c) == 8}
    wbd8 = {k[:8] for k in full}
    if table10 != set(full) or table8 != wbd8:
        raise CheckError(f"USGS's code table and the WBD layer differ: HUC10 table-only {sorted(table10 - set(full))}, "
                         f"WBD-only {sorted(set(full) - table10)}; HUC8 table-only {sorted(table8 - wbd8)}, "
                         f"WBD-only {sorted(wbd8 - table8)}")

    keys = sorted(full)
    polys = [full[k] for k in keys]
    for p in polys:
        shapely.prepare(p)
    tree = STRtree(polys)
    outline = shapely.union_all(polys).boundary
    huc8_polys = {h8: shapely.union_all([full[k] for k in keys if k[:8] == h8]) for h8 in sorted(wbd8)}
    named = {**{k: full[k] for k in keys}, **huc8_polys}

    def others_within(pt: Any, own: set[str], radius: float) -> list[tuple[float, str]]:
        hits = tree.query(pt, predicate="dwithin", distance=radius)
        return sorted((round(float(polys[i].distance(pt)), 1), keys[i]) for i in hits if keys[i] not in own)

    def nearest_other(pt: Any, own: set[str]) -> tuple[float, str] | None:
        for radius in _SEARCH_M:
            near = others_within(pt, own, radius)
            if near:
                return near[0]
        return None

    def overlap_of(f: dict[str, Any], inside: list[str]) -> tuple[dict[str, Any], int] | None:
        """How the feature's source polygon divides among the full-resolution HUC10s, and the
        number of slivers under the area floor; ``None`` for a feature placed from a point."""
        key = hw.polygon_source(f)
        if key is None:
            return None
        if key not in layers:
            raise CheckError(f"{f['feature_id']}: placed from {key} polygons, but "
                             f"{POLYGON_SOURCE_SPECS[key]['claims']} is absent")
        own_claims = [anchors[key][cid] for cid in f.get("claim_ids", []) if cid in anchors[key]]
        if len(own_claims) != 1:
            raise CheckError(f"{f['feature_id']}: expected one {key} claim, found {len(own_claims)}")
        pid, lat, lon = own_claims[0]
        if (lat, lon) != (f["lat"], f["lon"]):
            raise CheckError(f"{f['feature_id']}: its coordinates are not its {key} claim's representative point")
        if pid in used[key]:
            raise CheckError(f"{key} {pid}: placed two features ({used[key][pid]}, {f['feature_id']})")
        used[key][pid] = f["feature_id"]
        poly = layers[key][pid]
        area = float(poly.area)
        hits = [int(i) for i in tree.query(poly, predicate="intersects")]
        within = [i for i in hits if polys[i].contains(poly)]
        areas: dict[str, float] = {}
        slivers = 0
        if within:
            areas[keys[within[0]]] = area
        else:
            for i in hits:
                part = float(shapely.intersection(poly, polys[i]).area)
                if part >= AREA_FLOOR_M2:
                    areas[keys[i]] = part
                elif part > 0:
                    slivers += 1
        outside = max(area - sum(areas.values()), 0.0) if not within else 0.0
        own = set(inside)
        if not areas:
            verdict = "outside_huc10s"
        elif len(areas) == 1 and next(iter(areas)) in own:
            verdict = "one_huc10"
        else:
            top = max(areas.values())
            verdict = "spans_point_majority" if any(areas.get(k) == top for k in own) else "spans_point_minority"
        reach: float | None = None
        if own and (verdict != "one_huc10" or outside >= AREA_FLOOR_M2):
            own_poly = shapely.union_all([full[k] for k in sorted(own)])
            beyond = shapely.difference(poly, own_poly)
            if not beyond.is_empty:
                reach = round(float(shapely.distance(own_poly, shapely.points(shapely.get_coordinates(beyond))).max()), 1)
        shares = sorted(((k, round(v / area, 4)) for k, v in areas.items()), key=lambda kv: (-kv[1], kv[0]))
        return {"overlap": verdict, "area_shares": [list(s) for s in shares],
                "outside_share": round(outside / area, 4) if outside >= AREA_FLOOR_M2 else 0.0,
                "outside_reach_m": reach, "area_m2": round(area, 1), "polygon_source": key}, slivers

    usgs_claims_path = hydro / USGS_SITE_CLAIMS
    claims = _usgs_claims(usgs_claims_path)
    features, feature_files = _features(hydro)
    counts: dict[str, Counter[str]] = {}
    cross: dict[str, Counter[str]] = {}
    verdicts: dict[str, dict[str, Counter[str]]] = {}
    retired: dict[str, dict[str, Any]] = {}
    overlaps: dict[str, Counter[str]] = {}
    rows = []
    for f in sorted(features, key=lambda x: x["feature_id"]):
        kind = f["feature_type"]
        pt = _metres(Point(f["lon"], f["lat"]))
        inside = sorted(keys[i] for i in tree.query(pt, predicate="intersects"))
        simple = f.get("huc10")
        code = _anchor_accuracy(f, claims)
        accuracy = (radii.get(code) or {}).get("radius_m") if code else None
        threshold = max(band, accuracy or 0.0)
        near: tuple[float, str] | None
        if len(inside) > 1:
            state, near = "ON_SHARED_EDGE", (0.0, inside[1])
        elif not inside:
            state = "SIMPLIFIED_ONLY" if simple else "OUTSIDE_BOTH"
            near = nearest_other(pt, set())
        else:
            close = others_within(pt, set(inside), threshold)
            near = close[0] if close else None
            if not simple:
                state = "FULL_ONLY"
            elif simple == inside[0]:
                state = "AGREES_NEAR_BOUNDARY" if close else "AGREES"
            else:
                if not close or close[0][0] > band:
                    raise CheckError(f"{f['feature_id']}: placed in {simple} when simplified but {inside[0]} at full "
                                     f"resolution, farther from another HUC10 than the {band} m band allows")
                state = "DIFFERS_SETTLED" if accuracy is not None and close[0][0] > accuracy else "DIFFERS_UNRESOLVED"
        counts.setdefault(kind, Counter())["located"] += 1
        counts[kind][state] += 1

        usgs = hw.usgs_site_huc(f, claims)
        agrees: str | None = None
        if usgs and len(usgs) >= 10:
            full_code = inside[0] if len(inside) == 1 else None
            u10 = usgs[:10]
            agrees = ("both" if u10 == full_code == simple else "full" if u10 == full_code
                      else "simplified" if u10 == simple else "neither")
            cross.setdefault(kind, Counter())[f"agrees_with_{agrees}"] += 1
        elif usgs:
            cross.setdefault(kind, Counter())["huc8_only"] += 1
        level = hw.usgs_huc_level(usgs) if usgs else None
        verdict: str | None = None
        usgs_distance: float | None = None
        if usgs:
            tally = verdicts.setdefault(kind, {"huc10": Counter(), "huc8": Counter(), "region_only": Counter()})
            if level is None:
                tally["region_only"]["sites"] += 1
            else:
                code_at = usgs[:level]
                placed_at = {k[:level] for k in inside} | ({simple[:level]} if simple else set())
                if code_at in placed_at:
                    verdict = "agrees"
                elif code_at not in table:
                    verdict = "retired_code"
                    entry = retired.setdefault(code_at, {"code": code_at, "level": level, "sites": 0,
                                                         "by_type": Counter(), "full_huc10s": Counter()})
                    entry["sites"] += 1
                    entry["by_type"][kind] += 1
                    entry["full_huc10s"].update(inside or ["outside"])
                else:
                    usgs_distance = round(float(named[code_at].distance(pt)), 1)
                    verdict = ("no_accuracy" if accuracy is None
                               else "within_accuracy" if usgs_distance <= accuracy else "beyond_accuracy")
                tally[f"huc{level}"][verdict] += 1
        measured = overlap_of(f, inside)
        overlap = measured[0] if measured else None
        if kind in hw.OVERLAP_TYPES:
            tally_o = overlaps.setdefault(kind, Counter())
            if overlap is None:
                tally_o["point_only"] += 1
            else:
                tally_o["polygon"] += 1
                tally_o[overlap["overlap"]] += 1
                tally_o["slivers_below_floor"] += measured[1] if measured else 0
                tally_o["with_outside_share"] += 1 if overlap["outside_share"] else 0
        if (state == "AGREES" and verdict in (None, "agrees")
                and (overlap is None or (overlap["overlap"] == "one_huc10" and not overlap["outside_share"]))):
            continue
        if near is None:
            near = nearest_other(pt, set(inside))
        row: dict[str, Any] = {
            "feature_id": f["feature_id"], "feature_type": kind, "state": state,
            "simplified_huc10": simple, "full_huc10s": inside,
            "distance_m": near[0] if near else None, "nearest_other_huc10": near[1] if near else None,
            "accuracy_code": code, "accuracy_m": accuracy,
            "usgs_huc": usgs, "usgs_agrees": agrees,
            "usgs_level": level, "usgs_verdict": verdict, "usgs_distance_m": usgs_distance,
        }
        if state in ("FULL_ONLY", "SIMPLIFIED_ONLY", "OUTSIDE_BOTH"):
            row["outline_m"] = round(float(outline.distance(pt)), 1)
        if overlap is not None:
            row.update(overlap)
        rows.append(row)

    for kind, c in counts.items():
        if c["located"] != sum(c[s] for s in hw.BOUNDARY_STATES):
            raise CheckError(f"{kind}: {c['located']} located but the states sum to {sum(c[s] for s in hw.BOUNDARY_STATES)}")
    total: Counter[str] = Counter()
    for c in counts.values():
        total.update(c)
    if set(verdicts) != set(cross):
        raise CheckError(f"USGS verdicts cover {sorted(verdicts)} but the cross-check covers {sorted(cross)}")
    for kind, v in verdicts.items():
        coded10 = sum(n for k, n in cross[kind].items() if k.startswith("agrees_with_"))
        if sum(v["huc10"].values()) != coded10 or sum(v["huc8"].values()) + v["region_only"]["sites"] != cross[kind]["huc8_only"]:
            raise CheckError(f"{kind}: USGS verdicts do not close against the {sum(cross[kind].values())} coded sites")
    if sum(e["sites"] for e in retired.values()) != sum(v[f"huc{lv}"]["retired_code"] for v in verdicts.values() for lv in (10, 8)):
        raise CheckError("the retired-code summary does not close against the retired_code verdicts")
    for kind, o in overlaps.items():
        located = counts.get(kind, Counter())["located"]
        if o["polygon"] + o["point_only"] != located or sum(o[v] for v in hw.POLYGON_OVERLAP_VERDICTS) != o["polygon"]:
            raise CheckError(f"{kind}: {o['polygon']} polygon and {o['point_only']} point-only features do not close "
                             f"against {located} located, or their overlap verdicts do not sum to the polygons")
    for key in layers:
        polygon_sources[key]["features_checked"] = len(used[key])
        polygon_sources[key]["claims_without_feature"] = polygon_sources[key]["polygons"] - len(used[key])

    def sha(path: Path) -> dict[str, Any]:
        payload = path.read_bytes()
        rows_in = sum(1 for line in payload.splitlines() if line.strip()) if path.suffix == ".jsonl" else None
        item: dict[str, Any] = {"path": data_path(path, data_dir), "byte_sha256": hashlib.sha256(payload).hexdigest()}
        if rows_in is not None:
            item["rows"] = rows_in
        return item

    inputs = [sha(geojson), sha(hydro / SURFACE_RECEIPT)]
    inputs += [sha(usgs_claims_path)] if usgs_claims_path.is_file() else []
    inputs += [sha(p) for p in claim_files]
    inputs += [sha(p) for p in feature_files]
    return {
        "schema_version": SCHEMA,
        "generated_at": now,
        "statement": STATEMENT,
        "method": (f"Each located feature of a placed type is placed again by point-in-polygon in the full-resolution "
                   f"WBD HUC10 layer and compared with the simplified-polygon HUC10 the inventory carries. Distances "
                   f"are to the nearest other full-resolution HUC10, in metres on a local equirectangular projection "
                   f"at {LAT0}°N. The band is the largest Hausdorff distance between a simplified and a "
                   f"full-resolution HUC10 boundary. Coordinate accuracy comes from the USGS code on the claim that "
                   f"supplied the coordinates, at {ARC_SECOND_M} m per arc-second; other sources publish none. "
                   f"The HUC USGS publishes for a site is compared at the level published (the first 10 digits, or "
                   f"8 for an 8-digit code; shorter codes are region only) and never decides a state. A code USGS's "
                   f"current code table does not hold is a retired code and is not compared; usgs_retired_codes "
                   f"records where the sites carrying each one lie at full resolution, as observed, not as a "
                   f"crosswalk USGS publishes. A current code that names another HUC is measured as the "
                   f"full-resolution distance from the site to that HUC10 (or to the union of the HUC8's HUC10s), "
                   f"against the published coordinate accuracy. A waterbody or reservoir placed from an NHD or NWI "
                   f"polygon is also measured by area: its full-resolution source polygon (NHD pages pinned by the "
                   f"surface receipt; NWI ponds and lakes identified by GlobalID and by reproducing every claim's "
                   f"representative point) is intersected with each full-resolution HUC10, a share counting from "
                   f"{AREA_FLOOR_M2} m², and outside_reach_m is how far its farthest vertex beyond the point's "
                   f"HUC10 lies from that HUC10. The area is evidence and never changes a placement or a state."),
        "band_m": band,
        "hausdorff_m_by_huc10": hausdorff,
        "sources": {
            "wbd_huc10": {"url": pin["url"], "byte_sha256": digest, "bytes": len(wbd_payload),
                          "pinned_sha256": pin["byte_sha256"], "matches_surface_receipt": True,
                          "huc10s": len(full), "evidence_tier": "T1"},
            "coordinate_accuracy_codes": {"url": codes_url, "byte_sha256": hashlib.sha256(codes_payload).hexdigest(),
                                          "bytes": len(codes_payload), "codes": radii, "evidence_tier": "T1"},
            "usgs_hydrologic_unit_codes": {
                "url": huc_codes_url, "byte_sha256": hashlib.sha256(huc_codes_payload).hexdigest(),
                "bytes": len(huc_codes_payload), "codes": len(table),
                "codes_by_digits": {str(n): c for n, c in sorted(Counter(len(k) for k in table).items())},
                "matches_wbd_huc10_and_huc8": True, "evidence_tier": "T1"},
            **polygon_sources,
        },
        "inputs": inputs,
        "counts": {"by_type": {k: dict(sorted(v.items())) for k, v in sorted(counts.items())},
                   "total": dict(sorted(total.items()))},
        "usgs_huc_crosscheck": {k: dict(sorted(v.items())) for k, v in sorted(cross.items())},
        "usgs_huc_verdicts": {k: {"huc10": dict(sorted(v["huc10"].items())), "huc8": dict(sorted(v["huc8"].items())),
                                  "region_only": v["region_only"]["sites"]} for k, v in sorted(verdicts.items())},
        "polygon_area_floor_m2": AREA_FLOOR_M2,
        "polygon_overlap": {k: {"polygon": o["polygon"], "point_only": o["point_only"],
                                "verdicts": {v: o[v] for v in hw.POLYGON_OVERLAP_VERDICTS if o[v]},
                                "slivers_below_floor": o["slivers_below_floor"],
                                "with_outside_share": o["with_outside_share"]} for k, o in sorted(overlaps.items())},
        "usgs_retired_codes": [{**e, "by_type": dict(sorted(e["by_type"].items())),
                                "full_huc10s": dict(sorted(e["full_huc10s"].items()))}
                               for _, e in sorted(retired.items())],
        "rows": rows,
    }


def render(ledger: dict[str, Any]) -> str:
    """Header pretty-printed, then one compact row per line, so diffs stay readable."""
    head = dict(ledger)
    rows = head.pop("rows")
    text = json.dumps(head, indent=2, sort_keys=True, ensure_ascii=False, allow_nan=False)
    body = ",\n".join("    " + json.dumps(r, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
                      for r in rows)
    return text[:-2] + ',\n  "rows": [\n' + body + ("\n" if body else "") + "  ]\n}\n"


def verify(data_dir: Path) -> int:
    check_ = hw.load_boundary_check(data_dir / hi.HYDRO_DIR, data_dir=data_dir)
    if check_ is None:
        print(f"check_hydro_huc10_boundaries: no {LEDGER_FILE}", file=sys.stderr)
        return 1
    stale = [i["path"] for i in check_.inputs if i["matches_committed_file"] is not True]
    if stale:
        print("check_hydro_huc10_boundaries: STALE — changed since the check: " + ", ".join(stale), file=sys.stderr)
        return 1
    print(f"check_hydro_huc10_boundaries: current — {len(check_.inputs)} inputs match")
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--src-dir", type=Path,
                    help=f"raw sources: wbd/huc10.json, coordinate_accuracy_codes.json, {HUC_CODES_FILE}, "
                         "nhd_wb/page_*.json and nwi_wb/page_*.json")
    ap.add_argument("--fetch", action="store_true", help="fetch the sources live")
    ap.add_argument("--verify", action="store_true", help="only check the committed ledger still matches its inputs")
    ap.add_argument("--data-dir", type=Path, default=DATA_DIR)
    ap.add_argument("--config-dir", type=Path, default=CONFIG_DIR)
    ap.add_argument("--now")
    args = ap.parse_args(argv)
    if args.verify:
        return verify(args.data_dir)
    if not args.fetch and not args.src_dir:
        print("check_hydro_huc10_boundaries: pass --fetch, --src-dir or --verify", file=sys.stderr)
        return 2
    now = _iso(datetime.fromisoformat(args.now.replace("Z", "+00:00")) if args.now
               else datetime.now(timezone.utc).replace(microsecond=0))
    try:
        pin = wbd_pin(args.data_dir, args.config_dir)
        if args.fetch:
            wbd_payload, codes_payload = _get(pin["url"]), _get(ACCURACY_CODES_URL)
            huc_codes_payload = _get(HUC_CODES_URL)
        else:
            wbd_payload = (args.src_dir / "wbd" / "huc10.json").read_bytes()
            codes_payload = (args.src_dir / "coordinate_accuracy_codes.json").read_bytes()
            huc_codes_payload = (args.src_dir / HUC_CODES_FILE).read_bytes()
        polygon_payloads: dict[str, list[bytes]] = {}
        urls = polygon_source_urls(args.config_dir)
        for key, spec in POLYGON_SOURCE_SPECS.items():
            if not (args.data_dir / hi.HYDRO_DIR / spec["claims"]).is_file():
                continue
            polygon_payloads[key] = (fetch_polygon_pages(key, urls[key]["url"]) if args.fetch else
                                     [p.read_bytes() for p in sorted((args.src_dir / spec["dir"]).glob("page_*.json"))])
        ledger = check(data_dir=args.data_dir, config_dir=args.config_dir, wbd_payload=wbd_payload,
                       codes_payload=codes_payload, codes_url=ACCURACY_CODES_URL,
                       huc_codes_payload=huc_codes_payload, huc_codes_url=HUC_CODES_URL, now=now,
                       polygon_payloads=polygon_payloads)
        text = render(ledger)
        json.loads(text)  # the hand-joined rows must still be one JSON document
        if len(text.encode()) > LEDGER_BUDGET_BYTES:
            raise CheckError(f"ledger would be {len(text.encode())} bytes, over {LEDGER_BUDGET_BYTES}")
    except (CheckError, OSError, ValueError, KeyError, StopIteration) as exc:
        print(f"check_hydro_huc10_boundaries: FAIL — {exc}", file=sys.stderr)
        return 1
    hi.atomic_write(args.data_dir / hi.HYDRO_DIR / LEDGER_FILE, text)
    total = ledger["counts"]["total"]
    parts = ", ".join(f"{total.get(s, 0)} {s}" for s in hw.BOUNDARY_STATES if total.get(s))
    overlap: Counter[str] = Counter()
    for o in ledger["polygon_overlap"].values():
        overlap.update(o["verdicts"])
    usgs: Counter[str] = Counter()
    for v in ledger["usgs_huc_verdicts"].values():
        for level in ("huc10", "huc8"):
            usgs.update(v[level])
    print(f"check_hydro_huc10_boundaries: PASS — {total.get('located', 0)} located features: {parts}; "
          f"band {ledger['band_m']} m; USGS HUC: " + ", ".join(f"{usgs[k]} {k}" for k in hw.USGS_HUC_VERDICTS if usgs[k])
          + "; polygon overlap: " + (", ".join(f"{overlap[k]} {k}" for k in hw.POLYGON_OVERLAP_VERDICTS if overlap[k])
                                     or "no polygon sources")
          + f"; {len(ledger['rows'])} rows")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
