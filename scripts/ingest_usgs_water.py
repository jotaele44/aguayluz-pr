#!/usr/bin/env python3
"""Ingest the USGS NWIS surface-water network for Puerto Rico into utility_assets.jsonl.

This is the authoritative water-monitoring backbone the OSM-derived ``ingest_water``
layer lacks. Source: modern USGS Water Data API v1 monitoring locations; legacy RDB remains offline-only. The scoped source includes LK/ST/ST-CA, with explicit historical exceptions.

Why it matters for AguaYLuz: the reservoir/lake stations are the cross-domain
keystone of the water+power nexus — Lago Guajataca, Caonillas, Dos Bocas, La Plata,
Carraízo (Loíza), Patillas, Guayabal, Toa Vaca, Cerrillos, Cidra, Carite, Lucchetti
each feed BOTH the grid's hydroelectric plants AND the PRASA/AAA public water supply.
(The water↔power dependency itself is an analysis-layer relationship, not an asset
attribute, so it is intentionally NOT stamped on these schema-pure rows.)

Mapping → ``schemas/utility_asset.schema.json`` (additionalProperties=false):
  site type  LK            -> asset_type=water, subtype=reservoir | lake
  site type  ST-CA         -> asset_type=water, subtype=irrigation_canal
  site type  ST            -> asset_type=water, subtype=stream_gage
All rows: evidence_tier=T1 (authoritative USGS), review_status=accepted,
confidence via ``aguayluz.confidence.score`` (T1 + coords = 80). Municipality is
resolved by point-in-polygon against ``data/geo/pr_municipios.geojson`` — no
name-string guessing (skill-spec rule 8: no silent substitution).

asset_id = ``USGS_<site_no>`` so rows never collide with power (PWR*) or the OSM
water layer (WTR/WWT/PMP/RSV*). MERGE preserves every non-USGS row and rejects a candidate that would drop any accepted USGS_* ID. Run after the OSM ingesters; ``ingest_water`` now preserves the separately owned USGS rows:

    python scripts/ingest_power.py
    python scripts/ingest_water.py
    python scripts/ingest_usgs_water.py            # live fetch (needs network)
    python scripts/ingest_usgs_water.py --src usgs_pr_sites.rdb   # offline cache
    # Explicitly add --allow-bootstrap only for a first inventory with no prior USGS records.

Then ``scripts/ingest_usgs_levels.py`` adds the daily time-series for these sites.
The materialized ``data/utility_assets.jsonl`` is committed (small, public-derived).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import sys
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlencode, urlsplit

SITE_TYPES = "LK,ST,ST-CA"
# PR bounds per utility_asset.schema.json (mainland + Vieques + Culebra + Mona).
LAT_MIN, LAT_MAX = 17.7, 18.7
LON_MIN, LON_MAX = -67.95, -65.2

REPO = Path(__file__).resolve().parent.parent
MUNI_GEOJSON = REPO / "data" / "geo" / "pr_municipios.geojson"
sys.path.insert(0, str(REPO / "src"))
from aguayluz.http_retry import request_with_retry  # noqa: E402
from aguayluz.usgs_water_api import ContractError, api_headers, write_jsonl  # noqa: E402

MODERN_ITEMS = "https://api.waterdata.usgs.gov/ogcapi/v1/collections/monitoring-locations/items"
# Explicit historical identity exceptions; do not expand the scoped inventory to all tidal streams/ditches.
RECLASSIFIED = {"50049855": "ST-TS", "50072975": "ST-DCH"}
PAGE_SIZE = 500
MAX_PAGES = 200


def _collection_url(site_type: str) -> str:
    return MODERN_ITEMS + "?" + urlencode({"f": "json", "state_code": "72", "site_type_code": site_type, "limit": PAGE_SIZE})


def _cursor_key(url: str, site_type: str) -> str:
    parsed = urlsplit(url)
    if (parsed.scheme, parsed.netloc, parsed.path) != ("https", "api.waterdata.usgs.gov", urlsplit(MODERN_ITEMS).path) or parsed.fragment:
        raise ContractError("unexpected pagination destination")
    query = parse_qs(parsed.query, keep_blank_values=True)
    expected = {"f": ["json"], "state_code": ["72"], "site_type_code": [site_type], "limit": [str(PAGE_SIZE)]}
    if any(query.get(k) != v for k, v in expected.items()) or set(query) - set(expected) - {"cursor"}:
        raise ContractError("pagination scope changed")
    if "cursor" in query and (len(query["cursor"]) != 1 or not query["cursor"][0]):
        raise ContractError("invalid cursor")
    return query.get("cursor", [""])[0]


def _validate_feature(feature: Any, site_type: str, site: str | None = None) -> dict:
    if not isinstance(feature, dict) or feature.get("type") != "Feature":
        raise ContractError("invalid monitoring-location feature")
    props = feature.get("properties")
    if not isinstance(props, dict):
        raise ContractError("missing properties")
    number = props.get("monitoring_location_number")
    if not isinstance(number, str) or not re.fullmatch(r"[0-9]{8,15}", number):
        raise ContractError("invalid station identifier")
    expected_id = "USGS-" + number
    if feature.get("id") != expected_id or props.get("id") != expected_id or (site is not None and number != site):
        raise ContractError("station identifier mismatch")
    if props.get("agency_code") != "USGS" or props.get("state_code") != "72" or props.get("site_type_code") != site_type:
        raise ContractError("station outside requested scope")
    if not isinstance(props.get("monitoring_location_name"), str) or not props["monitoring_location_name"].strip():
        raise ContractError("missing station name")
    geom = feature.get("geometry")
    if geom is not None:
        coords = geom.get("coordinates") if isinstance(geom, dict) and geom.get("type") == "Point" else None
        if not isinstance(coords, list) or len(coords) < 2 or any(type(v) not in (int,float) or not math.isfinite(v) for v in coords[:2]):
            raise ContractError("malformed station geometry")
    return feature


def _enumerate_scope(fetch) -> tuple[dict[str, dict], dict]:
    features: dict[str, dict] = {}
    counts = {}
    for site_type in SITE_TYPES.split(","):
        url = _collection_url(site_type)
        seen_cursor = set()
        total = 0
        matched = None
        for _ in range(MAX_PAGES):
            key = _cursor_key(url, site_type)
            if key in seen_cursor:
                raise ContractError("repeated pagination cursor")
            seen_cursor.add(key)
            page = fetch(url)
            rows = page.get("features") if isinstance(page, dict) and page.get("type") == "FeatureCollection" else None
            if not isinstance(rows, list) or not rows or type(page.get("numberReturned")) is not int or page["numberReturned"] != len(rows) or len(rows) > PAGE_SIZE:
                raise ContractError("empty, malformed or inconsistent page")
            if "numberMatched" in page:
                value = page["numberMatched"]
                if type(value) is not int or value < 0 or (matched is not None and matched != value):
                    raise ContractError("inconsistent publisher denominator")
                matched = value
            for item in rows:
                feat = _validate_feature(item, site_type)
                site = feat["properties"]["monitoring_location_number"]
                if site in features:
                    raise ContractError("duplicate monitoring location")
                features[site] = feat
            total += len(rows)
            links = page.get("links")
            if not isinstance(links, list) or any(not isinstance(link, dict) for link in links):
                raise ContractError("invalid pagination links")
            nexts = [link.get("href") for link in links if link.get("rel") == "next"]
            if not nexts:
                if len(rows) == PAGE_SIZE and matched is None:
                    raise ContractError("full terminal page without a confirmed denominator")
                if matched is not None and matched != total:
                    raise ContractError("publisher denominator not reconciled")
                break
            if len(nexts) != 1 or not isinstance(nexts[0], str):
                raise ContractError("ambiguous next page")
            url = nexts[0]
        else:
            raise ContractError("pagination exceeded limit")
        counts[site_type] = {"count": total, "pages": len(seen_cursor), "publisher_denominator": matched}
    return features, counts


def _snapshot_fetch(directory: Path):
    # Captured URL + SHA-256 bind each page to the exact request used in the evidence audit.
    manifest = json.loads((directory / "modern-scope.json").read_text())
    files = {}
    for entry in manifest.values():
        for page in entry["pages"]:
            url = page["url"]
            if url in files:
                raise ContractError("duplicate snapshot URL")
            files[url] = (page["file"], page["sha256"])
    checks = {line.split()[1].lstrip("*"): line.split()[0] for line in (directory / "SHA256SUMS").read_text().splitlines() if line.strip()}
    for site in RECLASSIFIED:
        name = site + ".json"
        files[MODERN_ITEMS + "/USGS-" + site + "?f=json"] = (name, checks[name])

    def fetch(url):
        # The captured initial query order can differ; comparison is exact by parsed query.
        key = urlsplit(url)
        matches = [v for k, v in files.items() if urlsplit(k)[:3] == key[:3] and parse_qs(urlsplit(k).query) == parse_qs(key.query)]
        if len(matches) != 1:
            raise ContractError("snapshot missing or ambiguous requested page")
        name, digest = matches[0]
        if Path(name).name != name:
            raise ContractError("invalid snapshot filename")
        raw = (directory / name).read_bytes()
        if hashlib.sha256(raw).hexdigest() != digest:
            raise ContractError("snapshot digest mismatch")
        return json.loads(raw)
    return fetch


def _modern_rows(fetch, existing: list[dict], munis) -> tuple[list[dict], dict]:
    features, coverage = _enumerate_scope(fetch)
    old = {r["asset_id"].removeprefix("USGS_"): r for r in existing if r["asset_id"].startswith("USGS_")}
    missing = set(old) - set(features)
    if missing - RECLASSIFIED.keys():
        raise ContractError("unexplained legacy stations missing; preserve last-good inventory")
    rows = []
    reclassified = {}
    for site in sorted(missing):
        kind = RECLASSIFIED[site]
        _validate_feature(fetch(MODERN_ITEMS + "/USGS-" + site + "?f=json"), kind, site)
        # Explicitly retain the previously accepted row unchanged; current source type is documented separately.
        rows.append(old[site].copy())
        reclassified[site] = {"publisher_site_type": kind, "source_ref": MODERN_ITEMS + "/USGS-" + site, "disposition": "retained_legacy_row_pending_classification_review"}
    for site, feat in features.items():
        props = feat["properties"]
        point = feat.get("geometry")
        coords = point["coordinates"] if point else [None, None]
        site_fields = {"site_no": site, "station_nm": props["monitoring_location_name"],
                       "site_tp_cd": props["site_type_code"], "dec_lat_va": coords[1], "dec_long_va": coords[0]}
        row = build_rows([site_fields], munis)[0]
        prior = old.get(site, {})
        if prior.get("lat") is not None and "lat" not in row:
            raise ContractError("existing station lost valid coordinates; preserve last-good inventory")
        # Retain existing operational status; the modern metadata endpoint is not a status feed.
        row["status"] = prior.get("status", "unknown")
        row["source_ref"] = MODERN_ITEMS + "/USGS-" + site
        # Retain non-source fields only when coordinates are unchanged, as they can describe spatial enrichment.
        if prior and (prior.get("lat"), prior.get("lon")) == (row.get("lat"), row.get("lon")):
            row = {**prior, **row}
        rows.append(row)
    return rows, {"scope": coverage, "reclassified": reclassified, "legacy_count": len(old),
                  "modern_scoped_count": len(features), "new_count": len(set(features)-set(old)),
                  "operational_status": "legacy carried forward; new status unknown", "source_url": MODERN_ITEMS}



# ── source acquisition ────────────────────────────────────────────────────────
def read_rdb_files(paths: list[Path]) -> str:
    return "\n".join(p.read_text() for p in paths)


# ── RDB parsing ───────────────────────────────────────────────────────────────
def parse_rdb(text: str) -> list[dict[str, str]]:
    """Parse USGS tab-delimited RDB into dict rows (skips #comments + format line)."""
    header: list[str] | None = None
    rows: list[dict[str, str]] = []
    for line in text.splitlines():
        if not line or line.startswith("#"):
            continue
        cols = line.split("\t")
        if header is None:
            header = cols
            continue
        if cols and cols[0].endswith("s") and len(cols[0]) <= 4 and not cols[0].isalpha():
            continue  # the "5s 15s 50s ..." field-width line
        if len(cols) < len(header):
            continue
        rows.append(dict(zip(header, cols, strict=False)))
    return rows


# ── municipality by point-in-polygon ──────────────────────────────────────────
def _point_in_ring(lon: float, lat: float, ring: list) -> bool:
    inside = False
    n = len(ring)
    j = n - 1
    for i in range(n):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if ((yi > lat) != (yj > lat)) and (
            lon < (xj - xi) * (lat - yi) / ((yj - yi) or 1e-12) + xi
        ):
            inside = not inside
        j = i
    return inside


def _polys(geom: dict[str, Any]) -> list[list]:
    t = geom.get("type")
    c = geom.get("coordinates") or []
    if t == "Polygon":
        return [c[0]] if c else []
    if t == "MultiPolygon":
        return [poly[0] for poly in c if poly]
    return []


def load_municipios(path: Path) -> list[tuple[str, list[list]]]:
    if not path.is_file():
        return []
    doc = json.loads(path.read_text())
    out: list[tuple[str, list[list]]] = []
    for feat in doc.get("features", []):
        name = (feat.get("properties") or {}).get("name")
        if name:
            out.append((name, _polys(feat.get("geometry") or {})))
    return out


def municipality_for(lat: float, lon: float, munis: list[tuple[str, list[list]]]) -> str:
    for name, rings in munis:
        for ring in rings:
            if _point_in_ring(lon, lat, ring):
                return name
    return "unknown"


# ── classification ────────────────────────────────────────────────────────────
def classify(site_tp: str, name: str) -> tuple[str, str]:
    """(asset_subtype, geometry_type) from NWIS site type + station name."""
    up = name.upper()
    if site_tp == "LK":
        if any(k in up for k in ("LAGO", "LAGUNA", "REPRESA", "RESERVOIR", "DAM")):
            return "reservoir", "point"
        return "lake", "point"
    if site_tp == "ST-CA":
        return "irrigation_canal", "point"
    return "stream_gage", "point"


# ── build rows ────────────────────────────────────────────────────────────────
def build_rows(sites: list[dict[str, str]], munis: list[tuple[str, list[list]]]) -> list[dict]:
    try:
        sys.path.insert(0, str(REPO / "src"))
        from aguayluz.confidence import score
    except Exception:
        def score(tier: str, has_coords: bool = True, **_: Any) -> int:  # fallback
            return {"T1": 80, "T2": 60, "T3": 45, "T4": 30}[tier] - (0 if has_coords else 15)

    rows: list[dict] = []
    for s in sites:
        site_no = (s.get("site_no") or "").strip()
        name = (s.get("station_nm") or "").strip()
        site_tp = (s.get("site_tp_cd") or "").strip()
        if not site_no or not name:
            continue
        lat = lon = None
        try:
            la, lo = float(s["dec_lat_va"]), float(s["dec_long_va"])
            if LAT_MIN <= la <= LAT_MAX and LON_MIN <= lo <= LON_MAX:
                lat, lon = round(la, 6), round(lo, 6)
        except (KeyError, ValueError, TypeError):
            pass
        subtype, geom = classify(site_tp, name)
        muni = municipality_for(lat, lon, munis) if (lat is not None and munis) else "unknown"
        row = {
            "asset_id": f"USGS_{site_no}",
            "asset_name": name.title(),
            "asset_type": "water",
            "asset_subtype": subtype,
            "operator": "USGS",
            "municipality": muni,
            "geometry_type": geom if lat is not None else "unknown",
            "status": "active",
            "source_ref": f"USGS NWIS Site Service, site {site_no}",
            "evidence_tier": "T1",
            "confidence": int(score("T1", has_coords=lat is not None)),
            "review_status": "accepted",
        }
        if lat is not None:
            row["lat"], row["lon"] = lat, lon
        rows.append(row)
    return rows


# ── merge + write ─────────────────────────────────────────────────────────────
def _read_jsonl(path: Path) -> list[dict]:
    if not path.is_file():
        return []
    return [json.loads(ln) for ln in path.read_text().splitlines() if ln.strip()]


def merge(existing: list[dict], usgs: list[dict]) -> list[dict]:
    """Reject empty, partial or duplicate replacements before touching the last-good inventory."""
    old_ids = [r["asset_id"] for r in existing]
    new_ids = [r["asset_id"] for r in usgs]
    if not new_ids or len(set(old_ids)) != len(old_ids) or len(set(new_ids)) != len(new_ids):
        raise ContractError("empty station candidate or duplicate asset IDs")
    if any(not re.fullmatch(r"USGS_[0-9]{1,15}", k) for k in new_ids):
        raise ContractError("invalid replacement identity")
    if {k for k in old_ids if k.startswith("USGS_")} - set(new_ids):
        raise ContractError("candidate would drop previously accepted station IDs")
    by_id = {r["asset_id"]: r for r in existing}
    for r in usgs:
        by_id[r["asset_id"]] = r
    return list(by_id.values())


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--src", nargs="+", type=Path,
                    help="Local NWIS RDB file(s) to read instead of live fetch.")
    ap.add_argument("--modern-snapshot", type=Path, help="Replay a frozen modern-scope manifest and SHA256SUMS offline.")
    ap.add_argument("--allow-bootstrap", action="store_true", help="Explicitly allow a first inventory without prior USGS IDs.")
    ap.add_argument("--out", default="data/utility_assets.jsonl")
    ap.add_argument("--muni-geojson", default=str(MUNI_GEOJSON))
    args = ap.parse_args()
    if args.src is not None and args.modern_snapshot is not None:
        ap.error("--src and --modern-snapshot are mutually exclusive")

    out = Path(args.out)
    try:
        existing = _read_jsonl(out)
        if not args.allow_bootstrap and not any(str(r.get("asset_id", "")).startswith("USGS_") for r in existing):
            raise ContractError("no prior USGS inventory; explicit bootstrap required")
        munis = load_municipios(Path(args.muni_geojson))
        if not munis:
            raise ContractError("municipality geometry unavailable")
        if args.src:
            text = read_rdb_files(args.src)
            sites = parse_rdb(text)
            if any(not s.get("site_no") or not s.get("station_nm") or s.get("site_tp_cd") not in SITE_TYPES.split(",") for s in sites):
                raise ContractError("invalid legacy station row")
            rows = build_rows(sites, munis)
            origin = "offline legacy RDB"
            receipt = {"source": origin, "parsed_count": len(sites)}
        elif args.modern_snapshot:
            rows, receipt = _modern_rows(_snapshot_fetch(args.modern_snapshot), existing, munis)
            origin = "verified offline modern snapshot"
        else:
            import httpx
            with httpx.Client(timeout=120, follow_redirects=False) as client:
                def fetch(url):
                    response = request_with_retry(client, "GET", url, headers=api_headers())
                    response.raise_for_status()
                    return response.json()
                rows, receipt = _modern_rows(fetch, existing, munis)
            origin = "modern USGS monitoring-locations API"
        combined = merge(existing, rows)
        print(json.dumps(receipt, sort_keys=True))
        write_jsonl(out, combined)
    except Exception as exc:
        print(f"USGS station refresh rejected (last-good inventory retained): {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1

    sub: dict[str, int] = {}
    for r in rows:
        sub[r["asset_subtype"]] = sub.get(r["asset_subtype"], 0) + 1
    located = sum(1 for r in rows if "lat" in r)
    print(f"source: {origin}")
    print(f"wrote {len(rows)} USGS water assets ({located} geolocated) -> {out}")
    print(f"  by subtype: {sub}")
    print(f"  total assets in file: {len(combined)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
