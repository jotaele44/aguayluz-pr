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

The check changes no placement. It writes ``data/hydro/huc10_boundary_check.json``: the
frozen sources, the input files by SHA-256, counts by type and state that close against
the located total, the USGS verdict counts that close against the sites USGS coded, and one
row per feature that is not ``AGREES`` or whose USGS-published HUC does not agree. It fails
closed when the source differs from the pin, the two layers or USGS's code table hold
different HUC10s or HUC8s, a count does not close, or a placement differs farther from a
boundary than the band allows.

Needs shapely. ``--verify`` needs nothing extra: it re-hashes the inputs and exits 1 when
the committed ledger no longer matches them.

    python scripts/check_hydro_huc10_boundaries.py --fetch
    python scripts/check_hydro_huc10_boundaries.py --src-dir /path/to/raw
        # wbd/huc10.json, coordinate_accuracy_codes.json, hydrologic_unit_codes.json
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


def check(*, data_dir: Path, config_dir: Path, wbd_payload: bytes, codes_payload: bytes, codes_url: str,
          huc_codes_payload: bytes, huc_codes_url: str, now: str) -> dict[str, Any]:
    """Re-place every feature at full resolution and build the ledger. Pure apart from reads."""
    import shapely
    from shapely.geometry import Point
    from shapely.strtree import STRtree

    hydro = data_dir / hi.HYDRO_DIR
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

    usgs_claims_path = hydro / USGS_SITE_CLAIMS
    claims = _usgs_claims(usgs_claims_path)
    features, feature_files = _features(hydro)
    counts: dict[str, Counter[str]] = {}
    cross: dict[str, Counter[str]] = {}
    verdicts: dict[str, dict[str, Counter[str]]] = {}
    retired: dict[str, dict[str, Any]] = {}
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
        if state == "AGREES" and verdict in (None, "agrees"):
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

    def sha(path: Path) -> dict[str, Any]:
        payload = path.read_bytes()
        rows_in = sum(1 for line in payload.splitlines() if line.strip()) if path.suffix == ".jsonl" else None
        item: dict[str, Any] = {"path": data_path(path, data_dir), "byte_sha256": hashlib.sha256(payload).hexdigest()}
        if rows_in is not None:
            item["rows"] = rows_in
        return item

    inputs = [sha(geojson), sha(hydro / SURFACE_RECEIPT)]
    inputs += [sha(usgs_claims_path)] if usgs_claims_path.is_file() else []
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
                   f"against the published coordinate accuracy."),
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
        },
        "inputs": inputs,
        "counts": {"by_type": {k: dict(sorted(v.items())) for k, v in sorted(counts.items())},
                   "total": dict(sorted(total.items()))},
        "usgs_huc_crosscheck": {k: dict(sorted(v.items())) for k, v in sorted(cross.items())},
        "usgs_huc_verdicts": {k: {"huc10": dict(sorted(v["huc10"].items())), "huc8": dict(sorted(v["huc8"].items())),
                                  "region_only": v["region_only"]["sites"]} for k, v in sorted(verdicts.items())},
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
                    help=f"raw sources: wbd/huc10.json, coordinate_accuracy_codes.json and {HUC_CODES_FILE}")
    ap.add_argument("--fetch", action="store_true", help="fetch the three sources live")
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
        ledger = check(data_dir=args.data_dir, config_dir=args.config_dir, wbd_payload=wbd_payload,
                       codes_payload=codes_payload, codes_url=ACCURACY_CODES_URL,
                       huc_codes_payload=huc_codes_payload, huc_codes_url=HUC_CODES_URL, now=now)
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
    usgs: Counter[str] = Counter()
    for v in ledger["usgs_huc_verdicts"].values():
        for level in ("huc10", "huc8"):
            usgs.update(v[level])
    print(f"check_hydro_huc10_boundaries: PASS — {total.get('located', 0)} located features: {parts}; "
          f"band {ledger['band_m']} m; USGS HUC: " + ", ".join(f"{usgs[k]} {k}" for k in hw.USGS_HUC_VERDICTS if usgs[k])
          + f"; {len(ledger['rows'])} rows")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
