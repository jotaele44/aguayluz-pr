"""scripts/ingest_usgs_river_rise.py — offline runs through the hydromet plane.

``tests/fixtures/usgs_river_rise/continuous_*.json`` are **real** trimmed captures (see
``test_hazard_adapter_river_rise.py``). The episode lifecycle below is **constructed**:
a synthetic stage history for site 50111315 (a real stream gauge with no NWPS gauge, so
no datum check intervenes) replayed as successive 15-minute runs, each seeing only
readings at least 45 minutes old, like the GOES-relayed live feed.

``tests/fixtures/usgs_river_rise/hydro/`` holds rows copied verbatim from the hydro feature
inventory (``data/hydro/``): gauges 50111315 (HUC10 2101000403) and 50043000, two PRASA
intakes and one PRASA plant in 2101000403, one PRASA intake in another HUC10 and one
unlocated SDWIS intake.
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import shutil
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

pytest.importorskip("shapely")

REPO = Path(__file__).resolve().parents[1]
FIX = REPO / "tests" / "fixtures" / "usgs_river_rise"
ASSETS = FIX / "utility_assets.jsonl"
HYDRO = FIX / "hydro"
CAPTURE_END = "2026-11-27T00:03:36Z"


def _load():
    spec = importlib.util.spec_from_file_location(
        "ingest_usgs_river_rise", REPO / "scripts" / "ingest_usgs_river_rise.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules["ingest_usgs_river_rise"] = module
    spec.loader.exec_module(module)
    return module


ingest = _load()


def _iso(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def run(data_dir: Path, src: Path, now: str, *extra: str) -> int:
    return ingest.main(["--src", str(src), "--data-dir", str(data_dir), "--assets", str(ASSETS),
                        "--now", now, *extra])


def state(data_dir: Path) -> dict[str, dict]:
    rows = [json.loads(line) for line in (data_dir / "river_rise_state.jsonl").read_text().splitlines()]
    return {r["site_no"]: r for r in rows}


def records(data_dir: Path) -> list[dict]:
    path = data_dir / "hydromet_records.jsonl"
    if not path.is_file():
        return []
    return [json.loads(line) for line in path.read_text().splitlines() if "USGS_RISE:" in line]


def receipt(data_dir: Path) -> dict:
    return json.loads((data_dir / "hydromet_receipts.json").read_text())["sources"]["usgs_river_rise"]


@pytest.fixture()
def data_dir(tmp_path: Path) -> Path:
    target = tmp_path / "data"
    target.mkdir()
    shutil.copy(FIX / "nwps_gauge_state.jsonl", target / "nwps_gauge_state.jsonl")
    return target


def test_real_capture_runs_offline_and_closes_the_arithmetic(data_dir):
    assert run(data_dir, FIX, CAPTURE_END) == 0
    rows = state(data_dir)
    assert sorted(rows) == ["50043000", "50055000", "50059050", "50111315"]
    la_plata = rows["50043000"]
    assert la_plata["asset_id"] == "USGS_50043000"
    assert la_plata["municipio"] == "Aibonito"
    assert la_plata["binding_evidence"] == "POINT_IN_POLYGON_WITH_ALIAS"
    assert la_plata["nwps"]["lid"] == "AIBP4" and la_plata["nwps"]["thresholds"]["action"] == 15.0
    assert la_plata["datum_check"] == "PASS"
    assert la_plata["rise_class"] == "NONE" and la_plata["data_state"] == "OK"
    assert len(la_plata["series"]["stage_ft"]) == 25
    assert rows["50111315"]["nwps"] is None
    assert rows["50059050"]["site_note"]  # below Carraizo dam
    last = receipt(data_dir)["last_success"]
    assert last["arithmetic"]["state"] == "PASS"
    assert last["outcomes"]["excluded:not_a_stream_site"] > 0  # reservoir + canal
    assert last["integrity"] == "PASS"
    assert last["latency_minutes_p50"] is not None
    assert records(data_dir) == []  # nothing rising, no episode
    snapshots = list((data_dir / "hydromet_snapshots" / "usgs_river_rise").iterdir())
    assert len(snapshots) == 2


def test_dry_run_writes_nothing(data_dir):
    assert run(data_dir, FIX, CAPTURE_END, "--dry-run") == 0
    assert not (data_dir / "river_rise_state.jsonl").exists()
    assert not (data_dir / "hydromet_receipts.json").exists()


def test_missing_response_is_a_fail_receipt_that_keeps_the_last_success(data_dir, tmp_path):
    assert run(data_dir, FIX, CAPTURE_END) == 0
    broken = tmp_path / "broken"
    broken.mkdir()
    shutil.copy(FIX / "continuous_00065.json", broken / "continuous_00065.json")
    assert run(data_dir, broken, "2026-11-27T00:18:36Z") == 1
    entry = receipt(data_dir)
    assert entry["last_status"] == "FAIL" and "continuous_00060.json" in entry["last_error"]
    assert entry["last_success_utc"] == CAPTURE_END


def test_unparseable_response_fails_closed(data_dir, tmp_path):
    bad = tmp_path / "bad"
    bad.mkdir()
    (bad / "continuous_00065.json").write_text(json.dumps({"type": "FeatureCollection"}))
    shutil.copy(FIX / "continuous_00060.json", bad / "continuous_00060.json")
    assert run(data_dir, bad, CAPTURE_END) == 1
    assert receipt(data_dir)["last_status"] == "FAIL"
    assert not (data_dir / "river_rise_state.jsonl").exists()


def test_stale_snapshots_are_pruned(data_dir):
    folder = data_dir / "hydromet_snapshots" / "usgs_river_rise"
    folder.mkdir(parents=True)
    (folder / ("0" * 64 + ".json")).write_text("{}")
    assert run(data_dir, FIX, CAPTURE_END) == 0
    assert run(data_dir, FIX, "2026-11-27T00:18:36Z") == 0
    names = {p.name.split(".")[0] for p in folder.iterdir()}
    assert "0" * 64 not in names and len(names) == 2


# ----------------------------------------------------------- episode lifecycle

SITE = "50111315"
H0 = datetime(2026, 9, 1, 0, 0, tzinfo=timezone.utc)


def history() -> list[tuple[datetime, float]]:
    """Constructed: 6 h flat at 3.0 ft, +2.4 ft in 1 h, +4.8 ft in the next, then flat."""
    points: list[tuple[datetime, float]] = []
    stage = 3.0
    for i in range(24 * 4):
        t = H0 + timedelta(minutes=15 * i)
        if 24 < i <= 28:
            stage += 0.6
        elif 28 < i <= 32:
            stage += 1.2
        points.append((t, round(stage, 2)))
    return points


def write_src(folder: Path, now: datetime, points: list[tuple[datetime, float]]) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    visible = [(t, v) for t, v in points if now - timedelta(hours=6) <= t <= now - timedelta(minutes=45)]
    features = [{"type": "Feature", "geometry": None, "properties": {
        "monitoring_location_id": f"USGS-{SITE}", "parameter_code": "00065", "statistic_id": "00011",
        "time": t.isoformat(), "value": str(v), "unit_of_measure": "ft",
        "approval_status": "Provisional", "qualifier": None, "time_series_id": "constructed"}}
        for t, v in visible]
    (folder / "continuous_00065.json").write_text(json.dumps({"type": "FeatureCollection", "features": features}))
    (folder / "continuous_00060.json").write_text(json.dumps({"type": "FeatureCollection", "features": []}))
    return folder


def replay(data_dir: Path, tmp_path: Path, visible_hours: list[float], *extra: str) -> list[dict]:
    """One run per visible-data hour; returns each run's state row for SITE."""
    out = []
    points = history()
    for n, hours in enumerate(visible_hours):
        now = H0 + timedelta(hours=hours, minutes=45)
        src = write_src(tmp_path / f"run{n}", now, points)
        assert run(data_dir, src, _iso(now), *extra) == 0
        out.append(state(data_dir)[SITE])
    return out


def relationships(data_dir: Path) -> list[dict]:
    path = data_dir / "hydromet_relationships.jsonl"
    return [json.loads(line) for line in path.read_text().splitlines()] if path.is_file() else []


def manifestations(data_dir: Path) -> dict[str, dict]:
    rows = [json.loads(line) for line in (data_dir / "hydromet_manifestations.jsonl").read_text().splitlines()]
    return {r["manifestation_id"]: r for r in rows}


def watershed_edges(data_dir: Path) -> list[dict]:
    return [r for r in relationships(data_dir) if r["predicate"] == "SAME_WATERSHED"]


def test_rise_opens_escalates_and_closes_one_episode(data_dir, tmp_path):
    rows = replay(data_dir, tmp_path, [6, 7, 7, 8, 9, 10, 11, 11.5, 12, 12.5])
    assert [r["rise_class"] for r in rows[:4]] == ["NONE", "RAPID_RISE", "RAPID_RISE", "FLASH_RISE"]
    revisions = records(data_dir)
    events = {r["canonical_event_id"] for r in revisions}
    assert len(events) == 1
    (event_id,) = events
    assert event_id == "USGS_RISE:50111315:20260901T0600Z"  # the low point before the rise
    # open (RAPID) → escalate (FLASH) → close; the repeated hour-7 run added nothing.
    kinds = [(r["normalized_values"]["peak_class"], r["status"]) for r in revisions]
    assert kinds == [("RAPID_RISE", "ACTIVE"), ("FLASH_RISE", "ACTIVE"), ("FLASH_RISE", "TERMINATED")]
    opened, escalated, closed = revisions
    assert escalated["supersedes_record_id"] == opened["record_id"]
    assert closed["supersedes_record_id"] == escalated["record_id"]
    assert closed["normalized_values"]["closed_reason"] == "receded"
    assert closed["effective_to"] is not None
    assert opened["normalized_values"]["series"]["stage_ft"][-1] is not None
    assert "series" not in escalated["normalized_values"]
    assert opened["municipality_id"] and opened["facility_id"] == "USGS_50111315"
    # While open, the state row names the episode; the quiet clock starts at hour 11.
    assert rows[3]["episode"]["peak_class"] == "FLASH_RISE"
    assert rows[6]["quiet_since"] == "2026-09-01T11:00:00Z"
    assert rows[-1]["episode"] is None and rows[-1]["quiet_since"] is None
    rels = [json.loads(line) for line in (data_dir / "hydromet_relationships.jsonl").read_text().splitlines()]
    preds = {(r["predicate"], r["object_kind"]) for r in rels if r["subject_id"] == opened["record_id"]}
    assert preds == {("SAME_LOCATION", "FACILITY"), ("SPATIALLY_INTERSECTS", "MUNICIPALITY")}


def test_closed_episodes_are_pruned_after_retention(data_dir, tmp_path):
    replay(data_dir, tmp_path, [6, 7, 8, 9, 10, 11, 11.5, 12, 12.5])
    assert records(data_dir)
    later = H0 + timedelta(days=40)
    flat = [(later - timedelta(minutes=15 * i), 3.0) for i in range(30)]
    assert run(data_dir, write_src(tmp_path / "later", later, flat), _iso(later)) == 0
    assert records(data_dir) == []
    assert receipt(data_dir)["last_success"]["events_pruned"] == 1


def test_offline_multi_page_responses_are_all_read(data_dir, tmp_path):
    src = tmp_path / "paged"
    src.mkdir()
    doc = json.loads((FIX / "continuous_00065.json").read_text())
    half = len(doc["features"]) // 2
    (src / "continuous_00065.json").write_text(json.dumps({**doc, "features": doc["features"][:half]}))
    (src / "continuous_00065_p2.json").write_text(json.dumps({**doc, "features": doc["features"][half:]}))
    shutil.copy(FIX / "continuous_00060.json", src / "continuous_00060.json")
    assert run(data_dir, src, CAPTURE_END) == 0
    last = receipt(data_dir)["last_success"]
    assert [r["key"] for r in last["responses"]] == [
        "continuous_00065.json", "continuous_00065_p2.json", "continuous_00060.json"]
    paged = state(data_dir)["50043000"]["metrics"]

    other = tmp_path / "other"
    other.mkdir()
    assert run(other, FIX, CAPTURE_END) == 0
    assert state(other)["50043000"]["metrics"] == paged


# ------------------------------------------------------ same watershed (HUC10)

SHED = {"INTAKE:PRASA:WI0000003AAA0701", "INTAKE:PRASA:WI0000981MCS1209", "PLANT:PRASA:WTP0000004CDM0701"}


def test_each_revision_gets_same_watershed_edges_citing_the_inventory_files(data_dir, tmp_path):
    replay(data_dir, tmp_path, [6, 7, 7, 8, 9, 10, 11, 11.5, 12, 12.5], "--hydro-dir", str(HYDRO))
    revisions = records(data_dir)
    assert len(revisions) == 3
    edges = watershed_edges(data_dir)
    # Every revision links the two intakes and the plant in HUC10 2101000403; the intake in
    # another HUC10 and the unlocated SDWIS intake are never linked.
    assert {(e["subject_id"], e["object_id"]) for e in edges} == {
        (r["record_id"], f) for r in revisions for f in SHED}
    assert len(edges) == 9
    men = manifestations(data_dir)
    for edge in edges:
        assert edge["object_kind"] == "FACILITY" and edge["evidence_class"] == "POINT_IN_POLYGON"
        assert "HUC10 2101000403" in edge["method"] and "not a flow path" in edge["method"]
        gauge_man, facility_man = edge["source_manifestation_ids"]
        kind = "intake" if edge["object_id"].startswith("INTAKE:") else "treatment_plant"
        for man_id, name in ((gauge_man, "features_gauge.jsonl"), (facility_man, f"features_{kind}.jsonl")):
            man = men[man_id]
            assert man_id.startswith("HYDROMET:hydro_inventory:")
            assert man["source_system"] == "Hydro feature inventory (data/hydro)"
            assert man["source_url"] == f"tests/fixtures/usgs_river_rise/hydro/{name}"
            assert man["byte_sha256"] == hashlib.sha256((HYDRO / name).read_bytes()).hexdigest()
    last = receipt(data_dir)["last_success"]
    assert last["integrity"] == "PASS"
    assert last["watershed"]["inventory"] == "present" and last["watershed"]["sites_unresolved"] == []
    # The plane says same watershed only; the location edges are unchanged.
    opened = revisions[0]["record_id"]
    assert {r["predicate"] for r in relationships(data_dir) if r["subject_id"] == opened} == {
        "SAME_LOCATION", "SPATIALLY_INTERSECTS", "SAME_WATERSHED"}


def test_revisions_written_without_the_inventory_are_backfilled_once(data_dir, tmp_path):
    replay(data_dir, tmp_path, [6, 7])  # opens the episode with no inventory present
    (opened,) = records(data_dir)
    assert watershed_edges(data_dir) == []
    assert receipt(data_dir)["last_success"]["watershed"]["inventory"] == "absent"

    replay(data_dir, tmp_path / "with", [7], "--hydro-dir", str(HYDRO))  # same data: no new revision
    assert len(records(data_dir)) == 1
    assert {(e["subject_id"], e["object_id"]) for e in watershed_edges(data_dir)} == {
        (opened["record_id"], f) for f in SHED}
    watershed = receipt(data_dir)["last_success"]["watershed"]
    assert watershed["edges_added"] == 3 and watershed["backfilled"] == 3
    before = (data_dir / "hydromet_relationships.jsonl").read_text()

    replay(data_dir, tmp_path / "again", [7], "--hydro-dir", str(HYDRO))
    assert receipt(data_dir)["last_success"]["watershed"]["edges_added"] == 0
    assert (data_dir / "hydromet_relationships.jsonl").read_text() == before


def test_a_gauge_with_no_huc10_in_the_inventory_gets_no_watershed_edge(data_dir, tmp_path):
    hydro = tmp_path / "hydro"
    hydro.mkdir()
    for name in ("features_intake.jsonl", "features_treatment_plant.jsonl"):
        shutil.copy(HYDRO / name, hydro / name)
    (hydro / "features_gauge.jsonl").write_text(
        "".join(line + "\n" for line in (HYDRO / "features_gauge.jsonl").read_text().splitlines()
                if '"site_no":"50111315"' not in line))
    replay(data_dir, tmp_path, [6, 7], "--hydro-dir", str(hydro))
    assert len(records(data_dir)) == 1
    assert watershed_edges(data_dir) == []
    watershed = receipt(data_dir)["last_success"]["watershed"]
    assert watershed["sites_unresolved"] == [SITE] and watershed["edges_added"] == 0
    assert not any(m.startswith("HYDROMET:hydro_inventory:") for m in manifestations(data_dir))


# ------------------------------------------- full-resolution HUC10 boundary check

PLANT = "PLANT:PRASA:WTP0000004CDM0701"
BOUNDARY = ingest.BOUNDARY_KEY + ".json"
#: The committed check lists none of the fixture features, so all of them are AGREES. This
#: row is CONSTRUCTED: it puts the fixture plant near a boundary to exercise UNRESOLVED.
NEAR_PLANT = {"feature_id": PLANT, "feature_type": "treatment_plant", "state": "AGREES_NEAR_BOUNDARY",
              "simplified_huc10": "2101000403", "full_huc10s": ["2101000403"], "distance_m": 12.5,
              "nearest_other_huc10": "2101000404", "accuracy_code": None, "accuracy_m": None,
              "usgs_huc": None, "usgs_agrees": None}


def hydro_with_check(tmp_path: Path, rows: list[dict], *, stale: bool = False) -> Path:
    """The fixture inventory plus a boundary check over its three files (header as committed)."""
    hydro = tmp_path / "hydro"
    shutil.copytree(HYDRO, hydro)
    committed = json.loads((REPO / "data" / "hydro" / BOUNDARY).read_text())
    inputs = [{"path": f"data/hydro/{name}", "byte_sha256": hashlib.sha256((hydro / name).read_bytes()).hexdigest()}
              for name in ("features_gauge.jsonl", "features_intake.jsonl", "features_treatment_plant.jsonl")]
    if stale:
        inputs[0]["byte_sha256"] = "0" * 64
    ledger = {k: committed[k] for k in ("schema_version", "generated_at", "statement", "method", "band_m")}
    (hydro / BOUNDARY).write_text(json.dumps({**ledger, "inputs": inputs, "rows": rows}))
    return hydro


def test_a_current_boundary_check_is_recorded_on_new_edges_and_cited(data_dir, tmp_path):
    hydro = hydro_with_check(tmp_path, [NEAR_PLANT])
    replay(data_dir, tmp_path, [6, 7], "--hydro-dir", str(hydro))
    edges = {e["object_id"]: e for e in watershed_edges(data_dir)}
    assert set(edges) == SHED
    # Both ends clear of every other HUC10 → FULLY_WITHIN; the plant near a boundary → UNRESOLVED.
    assert {k: e["spatial_state"] for k, e in edges.items()} == {
        "INTAKE:PRASA:WI0000003AAA0701": "FULLY_WITHIN", "INTAKE:PRASA:WI0000981MCS1209": "FULLY_WITHIN",
        PLANT: "UNRESOLVED"}
    plant = edges[PLANT]["method"]
    assert "full-resolution WBD check: gauge farther than 41.9 m from another HUC10" in plant
    assert plant.endswith("treatment_plant AGREES_NEAR_BOUNDARY, 12.5 m from HUC10 2101000404")
    # The HUC10 the API reads from the method is still the placement, not the check's neighbour.
    assert ingest_huc10(plant) == "2101000403"
    men = manifestations(data_dir)
    for edge in edges.values():
        *_, check_man = edge["source_manifestation_ids"]
        assert len(edge["source_manifestation_ids"]) == 3
        assert men[check_man]["source_record_id"] == BOUNDARY
        assert men[check_man]["byte_sha256"] == hashlib.sha256((hydro / BOUNDARY).read_bytes()).hexdigest()
    assert receipt(data_dir)["last_success"]["watershed"]["boundary_check"] == "current"


def ingest_huc10(method: str) -> str | None:
    hydromet_api = pytest.importorskip("server.backend.hydromet_api")
    match = hydromet_api._HUC10_IN_METHOD.search(method)
    return match.group(1) if match else None


def test_a_stale_boundary_check_is_not_recorded(data_dir, tmp_path):
    replay(data_dir, tmp_path, [6, 7], "--hydro-dir", str(hydro_with_check(tmp_path, [NEAR_PLANT], stale=True)))
    edges = watershed_edges(data_dir)
    assert len(edges) == 3
    # The store omits unset fields, so these rows have no spatial_state key at all.
    assert all("spatial_state" not in e and len(e["source_manifestation_ids"]) == 2 for e in edges)
    assert all("full-resolution" not in e["method"] for e in edges)
    assert not any(m["source_record_id"] == BOUNDARY for m in manifestations(data_dir).values())
    assert receipt(data_dir)["last_success"]["watershed"]["boundary_check"] == "stale"


def test_edges_already_on_the_plane_are_not_rewritten_when_a_check_appears(data_dir, tmp_path):
    replay(data_dir, tmp_path / "before", [6, 7], "--hydro-dir", str(HYDRO))
    assert receipt(data_dir)["last_success"]["watershed"]["boundary_check"] == "absent"
    before = (data_dir / "hydromet_relationships.jsonl").read_bytes()
    replay(data_dir, tmp_path / "after", [7], "--hydro-dir", str(hydro_with_check(tmp_path, [NEAR_PLANT])))
    assert receipt(data_dir)["last_success"]["watershed"]["edges_added"] == 0
    assert (data_dir / "hydromet_relationships.jsonl").read_bytes() == before
