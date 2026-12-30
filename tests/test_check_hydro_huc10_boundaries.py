"""scripts/check_hydro_huc10_boundaries.py offline, on two synthetic HUC10s.

At full resolution the shared edge of the two HUC10s has a 0.0003° bump into the east one,
which the simplified copy straightens, as ``ingest_hydro_nhd.py``'s simplification does.
Points are placed to reach every state. A third HUC10, far to the east, sits in a second HUC8
so a USGS-published HUC8 can name another HUC8. Needs shapely; skipped where it is not installed.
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
NORTH = "2101000201"  # HUC8 21010002, ~37 km east of the other two
NORTH_RING = [(-65.80, 18.00), (-65.70, 18.00), (-65.70, 18.10), (-65.80, 18.10), (-65.80, 18.00)]
NOW = "2026-12-15T12:00:00Z"
# Full resolution: the shared edge bumps 0.0003° east at 18.05°N. Simplified: straight.
BUMP = [(-66.10, 18.04), (-66.0997, 18.05), (-66.10, 18.06)]
FULL = {
    WEST: [(-66.20, 18.00), (-66.10, 18.00), *BUMP, (-66.10, 18.10), (-66.20, 18.10), (-66.20, 18.00)],
    EAST: [(-66.10, 18.00), (-66.00, 18.00), (-66.00, 18.10), (-66.10, 18.10), *BUMP[::-1], (-66.10, 18.00)],
    NORTH: NORTH_RING,
}
SIMPLE = {
    WEST: [(-66.20, 18.00), (-66.10, 18.00), (-66.10, 18.10), (-66.20, 18.10), (-66.20, 18.00)],
    EAST: [(-66.10, 18.00), (-66.00, 18.00), (-66.00, 18.10), (-66.10, 18.10), (-66.10, 18.00)],
    NORTH: NORTH_RING,
}
#: USGS's current code table: exactly the WBD's HUC8s and HUC10s, plus the region, subregion
#: and a few HUC12s. 2101000202 and 21010009 are not in it, so a site carrying them is retired.
HUC_CODES = ["2101", "210100", "21010001", "21010002", WEST, EAST, NORTH, "210100010105", "210100010201",
             "210100010203", "210100020101"]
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
# Wells, all placed in WEST: (lon, lat, USGS accuracy code, USGS-published HUC, coordinates from USGS)
WELLS = {
    "WELL:USGS:2001": (-66.11, 18.06, "M", "210100010201", True),   # names EAST ~1.06 km away, ±1854 m
    "WELL:USGS:2002": (-66.15, 18.06, "S", "210100010201", True),   # names EAST ~5.3 km away, ±31 m
    "WELL:USGS:2003": (-66.15, 18.07, "S", "21010002", True),       # HUC8 only, names the other HUC8
    "WELL:USGS:2004": (-66.15, 18.08, "S", "21010001", True),       # HUC8 only, agrees
    "WELL:USGS:2005": (-66.15, 18.09, "S", "21010009", True),       # HUC8 only, not in USGS's table
    "WELL:USGS:2006": (-66.15, 18.03, "S", "2101", True),           # region only
    "WELL:USGS:2007": (-66.14, 18.04, "S", "210100010201", False),  # names EAST; coordinates from WQP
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
    write_huc_codes(src, HUC_CODES)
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
    wells = []
    for fid, (lon, lat, code, usgs, from_usgs) in WELLS.items():
        site = fid.rsplit(":", 1)[1]
        c = hi.claim(source_key="usgs_monitoring_locations", authority="USGS", feature_type="well", source_feature_id=site,
                     name_raw=f"well {site}", evidence_tier="T1", manifestation_sha256="0" * 64, retrieved_utc=NOW,
                     lat=lat if from_usgs else lat + 0.001, lon=lon,
                     attributes={"horizontal_positional_accuracy_code": code, "hydrologic_unit_code": usgs})
        claims.append(c)
        wells.append({"feature_id": fid, "feature_type": "well", "site_no": site, "lat": lat, "lon": lon, "huc10": WEST,
                      "location_source": "usgs_monitoring_locations" if from_usgs else "wqp_wells",
                      "claim_ids": [c["claim_id"]]})
    hi.write_claims(hydro / "claims_usgs_sites.jsonl", claims)
    hi.write_jsonl(hydro / "features_gauge.jsonl", gauges)
    hi.write_jsonl(hydro / "features_well.jsonl", wells)
    hi.write_jsonl(hydro / "features_treatment_plant.jsonl", [
        {"feature_id": fid, "feature_type": "treatment_plant", "lat": lat, "lon": lon, "location_source": "prasa_facilities",
         "claim_ids": [], **({"huc10": huc10} if huc10 else {})} for fid, (lon, lat, huc10) in PLANTS.items()])
    # Not placed: an unlocated intake, and a stream (streams are never placed in a HUC10).
    hi.write_jsonl(hydro / "features_intake.jsonl", [{"feature_id": "INTAKE:SDWIS:X:1", "feature_type": "intake", "lat": None, "lon": None}])
    hi.write_jsonl(hydro / "features_stream_21010001.jsonl", [{"feature_id": "STREAM:1", "feature_type": "stream", "lat": 18.02, "lon": -66.15}])
    return data, src


def write_huc_codes(src: Path, codes: list[str], **extra: object) -> None:
    (src / check.HUC_CODES_FILE).write_text(json.dumps({"type": "FeatureCollection", "numberMatched": len(codes), **extra,
                                                        "features": [{"type": "Feature", "id": c, "properties": {
                                                            "id": c, "hydrologic_unit_name": f"unit {c}"}}
                                                            for c in codes]}))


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
    assert set(counts) == {"gauge", "treatment_plant", "well"}  # the stream and the unlocated intake are not placed
    assert counts["well"] == {"located": 7, "AGREES": 6, "AGREES_NEAR_BOUNDARY": 1}
    assert out["counts"]["total"]["located"] == 16
    assert out["sources"]["wbd_huc10"]["matches_surface_receipt"] is True
    assert out["sources"]["coordinate_accuracy_codes"]["codes"]["M"]["radius_m"] == 1854.0
    assert out["sources"]["coordinate_accuracy_codes"]["codes"]["B"]["radius_m"] is None
    paths = [i["path"] for i in out["inputs"]]
    assert paths == ["data/geo/pr_watersheds.geojson", "data/hydro/ingest_surface_receipt.json",
                     "data/hydro/claims_usgs_sites.jsonl", "data/hydro/features_gauge.jsonl",
                     "data/hydro/features_treatment_plant.jsonl", "data/hydro/features_well.jsonl"]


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
    assert all(r["state"] == "AGREES" for fid, r in rows.items() if fid in ("WELL:USGS:2002", "WELL:USGS:2003"))


def test_each_usgs_published_huc_gets_one_measured_verdict(tmp_path):
    data, src = make_inventory(tmp_path)
    assert run(data, src) == 0
    out = ledger(data)
    rows = {r["feature_id"]: r for r in out["rows"]}
    # 2101000202 is not in USGS's own current table: retired, not compared, no distance.
    assert rows["GAUGE:USGS:1001"]["usgs_verdict"] == "retired_code" and rows["GAUGE:USGS:1001"]["usgs_distance_m"] is None
    assert rows["GAUGE:USGS:1001"]["usgs_level"] == 10
    # The code names a placement: agrees, at the level published.
    assert rows["GAUGE:USGS:1002"]["usgs_verdict"] == "agrees" and rows["GAUGE:USGS:1003"]["usgs_verdict"] == "agrees"
    assert rows["GAUGE:USGS:1004"]["usgs_verdict"] == "agrees" and rows["GAUGE:USGS:1004"]["usgs_level"] == 8
    assert rows["GAUGE:USGS:1005"]["usgs_verdict"] is None  # USGS publishes no HUC for it
    # A current code naming another HUC10 is measured against the published accuracy.
    w1, w2, w7 = rows["WELL:USGS:2001"], rows["WELL:USGS:2002"], rows["WELL:USGS:2007"]
    assert w1["usgs_verdict"] == "within_accuracy" and 1000 < w1["usgs_distance_m"] < 1100 and w1["accuracy_m"] == 1854.0
    assert w2["usgs_verdict"] == "beyond_accuracy" and 5000 < w2["usgs_distance_m"] < 5600 and w2["accuracy_m"] == 30.9
    assert w7["usgs_verdict"] == "no_accuracy" and w7["accuracy_m"] is None  # coordinates not USGS's
    # HUC8 only: compared at HUC8, against the union of that HUC8's HUC10s.
    assert rows["WELL:USGS:2003"]["usgs_verdict"] == "beyond_accuracy" and rows["WELL:USGS:2003"]["usgs_level"] == 8
    assert 35_000 < rows["WELL:USGS:2003"]["usgs_distance_m"] < 40_000
    assert rows["WELL:USGS:2005"]["usgs_verdict"] == "retired_code"
    # Agreeing and region-only codes with nothing else to report are left out.
    assert "WELL:USGS:2004" not in rows and "WELL:USGS:2006" not in rows
    assert out["usgs_huc_verdicts"] == {
        "gauge": {"huc10": {"agrees": 2, "retired_code": 1}, "huc8": {"agrees": 1}, "region_only": 0},
        "well": {"huc10": {"beyond_accuracy": 1, "no_accuracy": 1, "within_accuracy": 1},
                 "huc8": {"agrees": 1, "beyond_accuracy": 1, "retired_code": 1}, "region_only": 1},
    }
    # Where the sites carrying each retired code lie, as observed.
    assert out["usgs_retired_codes"] == [
        {"code": "2101000202", "level": 10, "sites": 1, "by_type": {"gauge": 1}, "full_huc10s": {WEST: 1}},
        {"code": "21010009", "level": 8, "sites": 1, "by_type": {"well": 1}, "full_huc10s": {WEST: 1}},
    ]
    table = out["sources"]["usgs_hydrologic_unit_codes"]
    assert table["codes"] == len(HUC_CODES) and table["evidence_tier"] == "T1" and table["matches_wbd_huc10_and_huc8"]
    payload = (src / check.HUC_CODES_FILE).read_bytes()
    assert table["byte_sha256"] == hashlib.sha256(payload).hexdigest() and table["bytes"] == len(payload)
    assert table["url"] == check.HUC_CODES_URL and table["codes_by_digits"] == {"4": 1, "6": 1, "8": 2, "10": 3, "12": 4}


def test_a_usgs_code_table_that_disagrees_with_the_wbd_fails_closed(tmp_path, capsys):
    data, src = make_inventory(tmp_path)
    write_huc_codes(src, [c for c in HUC_CODES if c != NORTH])  # a HUC10 the WBD holds is missing
    assert run(data, src) == 1
    assert "code table and the WBD layer differ" in capsys.readouterr().err
    write_huc_codes(src, [*HUC_CODES, "21010003"])  # a HUC8 the WBD does not hold
    assert run(data, src) == 1
    assert "HUC8 table-only ['21010003']" in capsys.readouterr().err
    assert not (data / hi.HYDRO_DIR / hw.BOUNDARY_CHECK_FILE).exists()


def test_a_short_or_foreign_usgs_code_table_fails_closed(tmp_path, capsys):
    data, src = make_inventory(tmp_path)
    write_huc_codes(src, HUC_CODES, numberMatched=len(HUC_CODES) + 1)  # a page dropped a code
    assert run(data, src) == 1
    assert "returned" in capsys.readouterr().err
    write_huc_codes(src, [*HUC_CODES, "2102"])
    assert run(data, src) == 1
    assert "outside region 2101" in capsys.readouterr().err
    write_huc_codes(src, [])
    assert run(data, src) == 1
    assert "empty" in capsys.readouterr().err
    (src / check.HUC_CODES_FILE).unlink()
    assert run(data, src) == 1
    assert not (data / hi.HYDRO_DIR / hw.BOUNDARY_CHECK_FILE).exists()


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


# Polygon features, as the NHD and NWI ingests place them: by representative_point().
# pid → (source, feature type, ring, simplified huc10 the inventory carries)
POLYGONS = {
    "NHD-A": ("nhd", "waterbody", [(-66.17, 18.07), (-66.16, 18.07), (-66.16, 18.08), (-66.17, 18.08)], WEST),
    # ~91 % in WEST, its point too, ~238 m from EAST: AGREES, listed for the span only.
    "NHD-B": ("nhd", "reservoir", [(-66.105, 18.02), (-66.0995, 18.02), (-66.0995, 18.025), (-66.105, 18.025)], WEST),
    # 10 % of it south of WEST, outside every HUC10.
    "NHD-E": ("nhd", "waterbody", [(-66.15, 17.999), (-66.14, 17.999), (-66.14, 18.009), (-66.15, 18.009)], WEST),
    # A strip whose midline puts its point in WEST, joined to a block in EAST that holds most of its area.
    "C0000000-0000-0000-0000-00000000000C": ("nwi", "waterbody", [
        (-66.108, 18.034), (-66.099, 18.034), (-66.099, 18.030), (-66.095, 18.030), (-66.095, 18.040),
        (-66.099, 18.040), (-66.099, 18.036), (-66.108, 18.036)], WEST),
    "D0000000-0000-0000-0000-00000000000D": ("nwi", "waterbody", [  # offshore
        (-65.51, 18.49), (-65.50, 18.49), (-65.50, 18.50), (-65.51, 18.50)], None),
}


def _page(features: list[dict]) -> bytes:
    return json.dumps({"type": "FeatureCollection", "features": features}).encode()


def add_polygons(data: Path, src: Path) -> dict[str, dict]:
    """Add NHD and NWI polygon features, their claims and pages, and the receipt's NHD pins."""
    from shapely.geometry import Polygon

    hydro = data / hi.HYDRO_DIR
    nhd = [_polygon([*ring, ring[0]], permanent_identifier=pid, ftype="436" if kind == "reservoir" else "390")
           for pid, (s, kind, ring, _) in POLYGONS.items() if s == "nhd"]
    nwi = [_polygon([*ring, ring[0]], GlobalID="{" + pid + "}", WETLAND_TYPE="Freshwater Pond")
           for pid, (s, kind, ring, _) in POLYGONS.items() if s == "nwi"]
    nhd_pages = [_page(nhd), _page([])]  # the NHD run ends on an empty page, which the receipt pins
    for i, payload in enumerate(nhd_pages):
        (src / "nhd_wb").mkdir(exist_ok=True)
        (src / "nhd_wb" / f"page_{i:03d}.json").write_bytes(payload)
    (src / "nwi_wb").mkdir(exist_ok=True)
    (src / "nwi_wb" / "page_000000.json").write_bytes(_page(nwi))
    receipt_path = hydro / "ingest_surface_receipt.json"
    receipt = json.loads(receipt_path.read_text())
    receipt["manifestations"] += [{"source_key": "usgs_nhd_waterbodies", "url": "nhd", "bytes": len(p),
                                   "byte_sha256": hashlib.sha256(p).hexdigest()} for p in nhd_pages]
    receipt_path.write_text(json.dumps(receipt))
    claims: dict[str, list] = {"nhd": [], "nwi": []}
    features: dict[str, list] = {"waterbody": [], "reservoir": []}
    out = {}
    for pid, (s, kind, ring, huc10) in POLYGONS.items():
        pt = Polygon(ring).representative_point()
        c = hi.claim(source_key="usgs_nhd_waterbodies" if s == "nhd" else "usfws_nwi",
                     authority="USGS_NHD" if s == "nhd" else "USFWS_NWI", feature_type=kind, source_feature_id=pid,
                     name_raw=None, evidence_tier="T1", manifestation_sha256="0" * 64, retrieved_utc=NOW,
                     lat=pt.y, lon=pt.x, attributes={"wetland_type": "Freshwater Pond"} if s == "nwi" else {})
        claims[s].append(c)
        fid = f"{kind.upper()}:{s.upper()}:{pid}"
        out[pid] = f = {"feature_id": fid, "feature_type": kind, "lat": c["lat"], "lon": c["lon"],
                        "location_source": c["source_key"], "claim_ids": [c["claim_id"]], **({"huc10": huc10} if huc10 else {})}
        features[kind].append(f)
    # A wetland claim of another NWI type: not a waterbody, so never checked here.
    claims["nwi"].append(hi.claim(source_key="usfws_nwi", authority="USFWS_NWI", feature_type="wetland",
                                  source_feature_id="E0000000-0000-0000-0000-00000000000E", name_raw=None,
                                  evidence_tier="T1", manifestation_sha256="0" * 64, retrieved_utc=NOW, lat=18.05,
                                  lon=-66.15, attributes={"wetland_type": "Freshwater Emergent Wetland"}))
    features["reservoir"].append({"feature_id": "RESERVOIR:REPO:R1", "feature_type": "reservoir", "lat": 18.06,
                                  "lon": -66.15, "huc10": WEST, "location_source": "repo_utility_assets", "claim_ids": []})
    hi.write_claims(hydro / "claims_nhd_waterbodies.jsonl", claims["nhd"])
    hi.write_claims(hydro / "claims_nwi.jsonl", claims["nwi"])
    for kind, rows in features.items():
        hi.write_jsonl(hydro / f"features_{kind}.jsonl", rows)
    return out


def test_each_polygon_feature_gets_one_overlap_verdict_and_the_counts_close(tmp_path):
    data, src = make_inventory(tmp_path)
    feats = add_polygons(data, src)
    # The fixture's points land where the comments say, or the verdicts below test nothing.
    assert feats["NHD-B"]["lon"] < -66.10 and feats["C0000000-0000-0000-0000-00000000000C"]["lon"] < -66.10
    assert run(data, src) == 0
    out = ledger(data)
    rows = {r["feature_id"]: r for r in out["rows"]}
    a, b, e = (rows.get(feats[k]["feature_id"]) for k in ("NHD-A", "NHD-B", "NHD-E"))
    c, d = rows[feats["C0000000-0000-0000-0000-00000000000C"]["feature_id"]], rows[feats["D0000000-0000-0000-0000-00000000000D"]["feature_id"]]
    assert a is None  # wholly in one HUC10 and AGREES: nothing to list
    assert b["state"] == "AGREES" and b["overlap"] == "spans_point_majority" and b["polygon_source"] == "nhd_waterbodies"
    assert [k for k, _ in b["area_shares"]] == [WEST, EAST] and 0.90 < b["area_shares"][0][1] < 0.92
    assert abs(sum(s for _, s in b["area_shares"]) - 1) < 1e-3 and 50 < b["outside_reach_m"] < 55
    assert c["overlap"] == "spans_point_minority" and c["full_huc10s"] == [WEST] and c["polygon_source"] == "nwi_waterbodies"
    assert [k for k, _ in c["area_shares"]] == [EAST, WEST] and 0.70 < c["area_shares"][0][1] < 0.75
    assert d["state"] == "OUTSIDE_BOTH" and d["overlap"] == "outside_huc10s" and d["area_shares"] == []
    assert d["outside_share"] == 1.0 and d["outside_reach_m"] is None
    assert e["state"] == "AGREES" and e["overlap"] == "one_huc10" and 0.09 < e["outside_share"] < 0.11
    assert 100 < e["outside_reach_m"] < 120 and e["area_shares"][0][0] == WEST
    assert "RESERVOIR:REPO:R1" not in rows  # placed from a point: no polygon to measure
    assert out["polygon_overlap"] == {
        "reservoir": {"polygon": 1, "point_only": 1, "verdicts": {"spans_point_majority": 1},
                      "slivers_below_floor": 0, "with_outside_share": 0},
        "waterbody": {"polygon": 4, "point_only": 0,
                      "verdicts": {"one_huc10": 2, "spans_point_minority": 1, "outside_huc10s": 1},
                      "slivers_below_floor": 0, "with_outside_share": 2},
    }
    assert out["counts"]["by_type"]["waterbody"]["located"] == 4 and out["counts"]["by_type"]["reservoir"]["located"] == 2
    nhd, nwi = out["sources"]["nhd_waterbodies"], out["sources"]["nwi_waterbodies"]
    assert nhd["matches_surface_receipt"] and nhd["polygons"] == nhd["features_checked"] == 3 and len(nhd["pages"]) == 2
    assert nwi["polygons"] == nwi["claims"] == nwi["points_reproduced"] == 2  # the wetland claim is not a waterbody
    assert nwi["where"] == "WETLAND_TYPE IN ('Freshwater Pond','Lake')" and "Freshwater%20Pond" in nwi["url"]
    assert {nhd["evidence_tier"], nwi["evidence_tier"]} == {"T1"} and out["polygon_area_floor_m2"] == check.AREA_FLOOR_M2
    paths = [i["path"] for i in out["inputs"]]
    assert paths[2:5] == ["data/hydro/claims_usgs_sites.jsonl", "data/hydro/claims_nhd_waterbodies.jsonl",
                          "data/hydro/claims_nwi.jsonl"]
    assert "data/hydro/features_waterbody.jsonl" in paths and "data/hydro/features_reservoir.jsonl" in paths
    # The states stay point-based: the overlap never moves a placement.
    assert c["state"] == "AGREES" and c["simplified_huc10"] == WEST


def test_polygon_sources_that_do_not_match_their_pins_or_claims_fail_closed(tmp_path, capsys):
    data, src = make_inventory(tmp_path)
    add_polygons(data, src)
    page = src / "nhd_wb" / "page_000.json"
    original = page.read_bytes()
    page.write_bytes(original + b"\n")  # not the bytes the receipt pinned
    assert run(data, src) == 1
    assert "do not hash to the surface receipt's pins" in capsys.readouterr().err
    page.write_bytes(original)
    nwi = src / "nwi_wb" / "page_000000.json"
    doc = json.loads(nwi.read_text())
    doc["features"].append(_polygon([(-66.17, 18.01), (-66.16, 18.01), (-66.16, 18.02), (-66.17, 18.01)],
                                    GlobalID="{F0000000-0000-0000-0000-00000000000F}"))
    nwi.write_text(json.dumps(doc))  # a polygon no claim was made from
    assert run(data, src) == 1
    assert "1 source-only, 0 claims-only" in capsys.readouterr().err
    doc["features"] = doc["features"][:-1]
    ring = doc["features"][0]["geometry"]["coordinates"][0]
    doc["features"][0]["geometry"]["coordinates"][0] = [[x + 0.001, y] for x, y in ring]  # the polygon moved
    nwi.write_text(json.dumps(doc))
    assert run(data, src) == 1
    assert "representative point" in capsys.readouterr().err
    for path in (src / "nwi_wb").glob("*.json"):
        path.unlink()  # its claims are there, its pages are not
    assert run(data, src) == 1
    assert "no nwi_waterbodies pages were given" in capsys.readouterr().err
    assert not (data / hi.HYDRO_DIR / hw.BOUNDARY_CHECK_FILE).exists()


def test_a_polygon_feature_without_its_one_claim_fails_closed(tmp_path, capsys):
    data, src = make_inventory(tmp_path)
    add_polygons(data, src)
    path = data / hi.HYDRO_DIR / "features_waterbody.jsonl"
    rows = hi.read_jsonl(path)
    rows[0]["claim_ids"] = []
    hi.write_jsonl(path, rows)
    assert run(data, src) == 1
    assert "expected one nhd_waterbodies claim, found 0" in capsys.readouterr().err
    rows[0]["claim_ids"] = rows[1]["claim_ids"]  # two features placed from one polygon
    rows[0]["lat"], rows[0]["lon"] = rows[1]["lat"], rows[1]["lon"]
    hi.write_jsonl(path, rows)
    assert run(data, src) == 1
    assert "placed two features" in capsys.readouterr().err


def test_an_invalid_polygon_is_repaired_without_losing_area():
    from shapely.geometry import Polygon

    bowtie = Polygon([(0, 0), (2, 2), (2, 0), (0, 2)])
    assert not bowtie.is_valid and bowtie.buffer(0).area == 1.0  # buffer(0) drops a lobe
    fixed = check._polygonal(bowtie)
    assert fixed.is_valid and fixed.area == 2.0
