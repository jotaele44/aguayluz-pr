"""scripts/check_hydro_huc10_boundaries.py offline, on two synthetic HUC10s.

At full resolution the shared edge of the two HUC10s has a 0.0003° bump into the east one,
which the simplified copy straightens, as ``ingest_hydro_nhd.py``'s simplification does.
Points are placed to reach every state. Needs shapely; skipped where it is not installed.
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import sys
from pathlib import Path

import pytest

pytest.importorskip("shapely")

from aguayluz import CONFIG_DIR  # noqa: E402
from aguayluz import hydro_inventory as hi  # noqa: E402
from aguayluz import hydro_watershed as hw  # noqa: E402

REPO = Path(__file__).resolve().parent.parent
_SPEC = importlib.util.spec_from_file_location("check_hydro_huc10_boundaries",
                                               REPO / "scripts" / "check_hydro_huc10_boundaries.py")
check = importlib.util.module_from_spec(_SPEC)
sys.modules[_SPEC.name] = check
_SPEC.loader.exec_module(check)

WEST, EAST = "2101000101", "2101000102"
NOW = "2026-12-15T12:00:00Z"
# Full resolution: the shared edge bumps 0.0003° east at 18.05°N. Simplified: straight.
BUMP = [(-66.10, 18.04), (-66.0997, 18.05), (-66.10, 18.06)]
FULL = {
    WEST: [(-66.20, 18.00), (-66.10, 18.00), *BUMP, (-66.10, 18.10), (-66.20, 18.10), (-66.20, 18.00)],
    EAST: [(-66.10, 18.00), (-66.00, 18.00), (-66.00, 18.10), (-66.10, 18.10), *BUMP[::-1], (-66.10, 18.00)],
}
SIMPLE = {
    WEST: [(-66.20, 18.00), (-66.10, 18.00), (-66.10, 18.10), (-66.20, 18.10), (-66.20, 18.00)],
    EAST: [(-66.10, 18.00), (-66.00, 18.00), (-66.00, 18.10), (-66.10, 18.10), (-66.10, 18.00)],
}
CODES = {"H": "Accurate to + or - .01 sec (Differentially-Corrected GPS).", "5": "Accurate to + or - .5 sec (PLGR/PPS GPS).",
         "S": "Accurate to + or - 1 sec.", "M": "Accurate to + or - 1 min.", "B": "Level 1 survey-grade GPS",
         "U": "Unknown or unspecified."}
# feature id → (lon, lat, simplified huc10 the inventory carries, USGS accuracy code, USGS-published HUC)
GAUGES = {
    "GAUGE:USGS:1001": (-66.15, 18.02, WEST, "S", "210100020201"),    # far inside; USGS names another HUC10
    "GAUGE:USGS:1002": (-66.1002, 18.02, WEST, "5", "210100010105"),  # ~21 m from the edge
    "GAUGE:USGS:1003": (-66.0998, 18.05, EAST, "S", "210100010203"),  # in the bump, ±31 m
    "GAUGE:USGS:1004": (-66.0998, 18.05, EAST, "H", "21010001"),      # in the bump, ±0.3 m; HUC8 only
    "GAUGE:USGS:1005": (-66.10, 18.02, WEST, "S", None),              # on the shared edge
}
PLANTS = {
    "PLANT:PRASA:P1": (-65.50, 18.50, None),     # offshore
    "PLANT:PRASA:P2": (-66.15, 18.0005, None),   # only the full-resolution layer places it
    "PLANT:PRASA:P3": (-66.15, 17.9995, WEST),   # only the simplified layer places it
    "PLANT:PRASA:P4": (-66.03, 18.08, EAST),     # far inside, accuracy unpublished
}


def _polygon(ring: list[tuple[float, float]], **props: str) -> dict:
    return {"type": "Feature", "properties": {**props}, "geometry": {"type": "Polygon", "coordinates": [[list(p) for p in ring]]}}


def _wbd_url() -> str:
    config = json.loads((CONFIG_DIR / hi.SOURCES_CONFIG).read_text(encoding="utf-8"))
    wbd = next(s for s in config["live_sources"] if s["source_key"] == "usgs_wbd")
    return f"{wbd['url']}{wbd['layers']['huc10']}/query?where=1%3D1&f=geojson"


def make_inventory(tmp_path: Path) -> tuple[Path, Path]:
    data, src = tmp_path / "data", tmp_path / "raw"
    hydro = data / hi.HYDRO_DIR
    (data / "geo").mkdir(parents=True)
    (src / "wbd").mkdir(parents=True)
    hydro.mkdir()
    wbd = json.dumps({"type": "FeatureCollection", "features": [
        _polygon(ring, HUC10=code, NAME=code) for code, ring in FULL.items()]}).encode()
    (src / "wbd" / "huc10.json").write_bytes(wbd)
    (src / "coordinate_accuracy_codes.json").write_text(json.dumps({"type": "FeatureCollection", "features": [
        {"type": "Feature", "id": k, "properties": {"id": k, "coordinate_accuracy_description": v}} for k, v in CODES.items()]}))
    (data / "geo" / "pr_watersheds.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": [
        _polygon(ring, id=f"HUC10:{code}", level="huc10", name=code) for code, ring in SIMPLE.items()]}))
    (hydro / "ingest_surface_receipt.json").write_text(json.dumps({"stage": "surface", "status": "PASS", "manifestations": [
        {"source_key": "usgs_wbd", "url": _wbd_url(), "byte_sha256": hashlib.sha256(wbd).hexdigest(), "bytes": len(wbd)}]}))
    claims, gauges = [], []
    for fid, (lon, lat, huc10, code, usgs) in GAUGES.items():
        site = fid.rsplit(":", 1)[1]
        c = hi.claim(source_key="usgs_monitoring_locations", authority="USGS", feature_type="gauge", source_feature_id=site,
                     name_raw=f"site {site}", evidence_tier="T1", manifestation_sha256="0" * 64, retrieved_utc=NOW,
                     lat=lat, lon=lon, attributes={"horizontal_positional_accuracy_code": code, "hydrologic_unit_code": usgs})
        claims.append(c)
        gauges.append({"feature_id": fid, "feature_type": "gauge", "site_no": site, "lat": lat, "lon": lon, "huc10": huc10,
                       "location_source": "usgs_monitoring_locations", "claim_ids": [c["claim_id"]]})
    hi.write_claims(hydro / "claims_usgs_sites.jsonl", claims)
    hi.write_jsonl(hydro / "features_gauge.jsonl", gauges)
    hi.write_jsonl(hydro / "features_treatment_plant.jsonl", [
        {"feature_id": fid, "feature_type": "treatment_plant", "lat": lat, "lon": lon, "location_source": "prasa_facilities",
         "claim_ids": [], **({"huc10": huc10} if huc10 else {})} for fid, (lon, lat, huc10) in PLANTS.items()])
    # Not placed: an unlocated intake, and a stream (streams are never placed in a HUC10).
    hi.write_jsonl(hydro / "features_intake.jsonl", [{"feature_id": "INTAKE:SDWIS:X:1", "feature_type": "intake", "lat": None, "lon": None}])
    hi.write_jsonl(hydro / "features_stream_21010001.jsonl", [{"feature_id": "STREAM:1", "feature_type": "stream", "lat": 18.02, "lon": -66.15}])
    return data, src


def run(data: Path, src: Path) -> int:
    return check.main(["--src-dir", str(src), "--data-dir", str(data), "--now", NOW])


def ledger(data: Path) -> dict:
    return json.loads((data / hi.HYDRO_DIR / hw.BOUNDARY_CHECK_FILE).read_text())


def test_every_state_is_assigned_and_the_counts_close(tmp_path):
    data, src = make_inventory(tmp_path)
    assert run(data, src) == 0
    out = ledger(data)
    rows = {r["feature_id"]: r for r in out["rows"]}
    # The band is the bump, 0.0003° of longitude (~31.7 m), rounded up.
    assert 31.5 < out["band_m"] < 32.0 and out["band_m"] >= max(out["hausdorff_m_by_huc10"].values())
    assert rows["GAUGE:USGS:1002"]["state"] == "AGREES_NEAR_BOUNDARY"
    assert rows["GAUGE:USGS:1002"]["nearest_other_huc10"] == EAST and 18 < rows["GAUGE:USGS:1002"]["distance_m"] < 24
    # In the bump: full resolution says WEST, the simplified copy EAST. ±31 m does not settle
    # a ~10 m distance; ±0.3 m does.
    assert rows["GAUGE:USGS:1003"]["state"] == "DIFFERS_UNRESOLVED"
    assert rows["GAUGE:USGS:1004"]["state"] == "DIFFERS_SETTLED"
    for fid in ("GAUGE:USGS:1003", "GAUGE:USGS:1004"):
        r = rows[fid]
        assert r["full_huc10s"] == [WEST] and r["simplified_huc10"] == EAST
        assert r["distance_m"] <= out["band_m"]
    assert rows["GAUGE:USGS:1003"]["accuracy_m"] == 30.9 and rows["GAUGE:USGS:1004"]["accuracy_m"] == 0.3
    assert rows["GAUGE:USGS:1005"]["state"] == "ON_SHARED_EDGE" and rows["GAUGE:USGS:1005"]["full_huc10s"] == [WEST, EAST]
    assert rows["PLANT:PRASA:P1"]["state"] == "OUTSIDE_BOTH" and rows["PLANT:PRASA:P1"]["outline_m"] > 40_000
    assert rows["PLANT:PRASA:P2"]["state"] == "FULL_ONLY"
    assert rows["PLANT:PRASA:P3"]["state"] == "SIMPLIFIED_ONLY" and 50 < rows["PLANT:PRASA:P3"]["outline_m"] < 60
    assert "PLANT:PRASA:P4" not in rows  # AGREES with nothing to report is left out
    assert rows["PLANT:PRASA:P2"]["accuracy_m"] is None  # the facility layer states none
    counts = out["counts"]["by_type"]
    assert counts["gauge"] == {"located": 5, "AGREES": 1, "AGREES_NEAR_BOUNDARY": 1, "DIFFERS_SETTLED": 1,
                               "DIFFERS_UNRESOLVED": 1, "ON_SHARED_EDGE": 1}
    assert counts["treatment_plant"] == {"located": 4, "AGREES": 1, "FULL_ONLY": 1, "SIMPLIFIED_ONLY": 1, "OUTSIDE_BOTH": 1}
    assert set(counts) == {"gauge", "treatment_plant"}  # the stream and the unlocated intake are not placed
    assert out["counts"]["total"]["located"] == 9
    assert out["sources"]["wbd_huc10"]["matches_surface_receipt"] is True
    assert out["sources"]["coordinate_accuracy_codes"]["codes"]["M"]["radius_m"] == 1854.0
    assert out["sources"]["coordinate_accuracy_codes"]["codes"]["B"]["radius_m"] is None
    paths = [i["path"] for i in out["inputs"]]
    assert paths == ["data/geo/pr_watersheds.geojson", "data/hydro/ingest_surface_receipt.json",
                     "data/hydro/claims_usgs_sites.jsonl", "data/hydro/features_gauge.jsonl",
                     "data/hydro/features_treatment_plant.jsonl"]


def test_the_usgs_published_huc_is_compared_but_never_decides_a_state(tmp_path):
    data, src = make_inventory(tmp_path)
    assert run(data, src) == 0
    out = ledger(data)
    rows = {r["feature_id"]: r for r in out["rows"]}
    # Far inside WEST, but USGS publishes a HUC12 in another HUC10: listed, still AGREES.
    assert rows["GAUGE:USGS:1001"]["state"] == "AGREES" and rows["GAUGE:USGS:1001"]["usgs_agrees"] == "neither"
    assert rows["GAUGE:USGS:1002"]["usgs_agrees"] == "both"
    assert rows["GAUGE:USGS:1003"]["usgs_agrees"] == "simplified"
    assert rows["GAUGE:USGS:1004"]["usgs_agrees"] is None and rows["GAUGE:USGS:1004"]["usgs_huc"] == "21010001"
    assert out["usgs_huc_crosscheck"]["gauge"] == {"agrees_with_both": 1, "agrees_with_neither": 1,
                                                   "agrees_with_simplified": 1, "huc8_only": 1}


def test_a_wbd_layer_other_than_the_pinned_one_fails_closed(tmp_path, capsys):
    data, src = make_inventory(tmp_path)
    path = src / "wbd" / "huc10.json"
    path.write_bytes(path.read_bytes() + b"\n")
    assert run(data, src) == 1
    assert "re-run" in capsys.readouterr().err
    assert not (data / hi.HYDRO_DIR / hw.BOUNDARY_CHECK_FILE).exists()


def test_layers_with_different_huc10s_fail_closed(tmp_path, capsys):
    data, src = make_inventory(tmp_path)
    geo = data / "geo" / "pr_watersheds.geojson"
    doc = json.loads(geo.read_text())
    doc["features"] = doc["features"][:1]
    geo.write_text(json.dumps(doc))
    assert run(data, src) == 1
    assert "HUC10 codes differ" in capsys.readouterr().err
    assert not (data / hi.HYDRO_DIR / hw.BOUNDARY_CHECK_FILE).exists()


def test_the_ledger_is_byte_identical_on_a_rerun(tmp_path):
    data, src = make_inventory(tmp_path)
    assert run(data, src) == 0
    first = (data / hi.HYDRO_DIR / hw.BOUNDARY_CHECK_FILE).read_bytes()
    assert run(data, src) == 0
    assert (data / hi.HYDRO_DIR / hw.BOUNDARY_CHECK_FILE).read_bytes() == first


def test_verify_reports_a_ledger_whose_inputs_changed(tmp_path, capsys):
    data, src = make_inventory(tmp_path)
    assert check.main(["--verify", "--data-dir", str(data)]) == 1  # no ledger yet
    assert run(data, src) == 0
    assert check.main(["--verify", "--data-dir", str(data)]) == 0
    loaded = hw.load_boundary_check(data / hi.HYDRO_DIR)
    assert loaded.current and loaded.boundary("PLANT:PRASA:P4")["state"] == "AGREES"
    gauges = data / hi.HYDRO_DIR / "features_gauge.jsonl"
    gauges.write_text(gauges.read_text() + "\n")
    capsys.readouterr()
    assert check.main(["--verify", "--data-dir", str(data)]) == 1
    assert "data/hydro/features_gauge.jsonl" in capsys.readouterr().err
    stale = hw.load_boundary_check(data / hi.HYDRO_DIR)
    assert not stale.current
    # A listed feature keeps its row; an unlisted one can no longer be read as AGREES.
    assert stale.boundary("GAUGE:USGS:1003")["state"] == "DIFFERS_UNRESOLVED"
    assert stale.boundary("PLANT:PRASA:P4")["state"] == hw.NOT_CHECKED


def test_accuracy_radii_follow_the_usgs_descriptions():
    radii = check.accuracy_radii({"features": [
        {"properties": {"id": k, "coordinate_accuracy_description": v}} for k, v in CODES.items()]})
    assert radii["H"]["radius_m"] == 0.3 and radii["5"]["radius_m"] == 15.4 and radii["S"]["radius_m"] == 30.9
    assert radii["M"]["radius_m"] == 1854.0
    assert radii["B"]["radius_m"] is None and radii["U"]["radius_m"] is None
    with pytest.raises(check.CheckError):
        check.accuracy_radii({"features": []})
