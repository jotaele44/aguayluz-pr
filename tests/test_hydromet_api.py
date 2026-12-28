"""/hydromet/* API over an offline NWPS run (real captures in tests/fixtures/)."""
import hashlib
import importlib.util
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
import server.backend.hydromet_api as hydromet_api
from fastapi import FastAPI
from fastapi.testclient import TestClient
from server.backend import main as legacy

REPO = Path(__file__).resolve().parent.parent
FIXTURES = REPO / "tests" / "fixtures"


def client() -> TestClient:
    app = FastAPI()
    app.include_router(hydromet_api.router)
    return TestClient(app)


@pytest.fixture
def populated(tmp_path, monkeypatch):
    pytest.importorskip("shapely")
    spec = importlib.util.spec_from_file_location("ingest_nwps_gauges_api", REPO / "scripts" / "ingest_nwps_gauges.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    assert module.main([
        "--src", str(FIXTURES / "nwps_pr_gauges_sample.json"),
        "--details-src", str(FIXTURES / "nwps_gauge_details"),
        "--data-dir", str(tmp_path), "--assets", str(REPO / "data" / "utility_assets.jsonl"),
    ]) == 0
    monkeypatch.setattr(hydromet_api, "DATA_DIR", tmp_path)
    return tmp_path


def test_empty_plane_reports_never_not_healthy(tmp_path, monkeypatch):
    monkeypatch.setattr(hydromet_api, "DATA_DIR", tmp_path)
    body = client().get("/hydromet/summary").json()
    assert body["counts"]["gauges"] == 0
    assert body["scope"]["completeness_claimed"] is False
    assert {s["freshness"]["state"] for s in body["sources"]} == {"NEVER"}
    assert client().get("/hydromet/gauges").json() == {"total": 0, "items": []}


def test_summary_and_sources_expose_freshness_and_provenance(populated):
    body = client().get("/hydromet/summary").json()
    assert body["counts"]["gauges"] == 6 and body["counts"]["gauges_in_flood"] == 1
    assert body["integrity"]["state"] == "PASS"
    assert "not confirmed damage" in body["scope"]["statement"]
    sources = client().get("/hydromet/sources").json()
    nwps = next(s for s in sources["sources"] if s["source_id"] == "nwps_gauges")
    assert nwps["receipt"]["last_status"] == "PASS"
    assert len(nwps["receipt"]["last_success"]["byte_sha256"]) == 64
    assert sources["legacy_catalog"]["url"].endswith("IDP-GISRestMetadata")


def test_gauges_filter_and_geojson(populated):
    flooding = client().get("/hydromet/gauges", params={"flooding_only": "true"}).json()
    assert [g["lid"] for g in flooding["items"]] == ["QUEP4"]
    assert "detail" not in flooding["items"][0]
    everything = client().get("/hydromet/gauges").json()
    assert everything["items"][0]["lid"] == "QUEP4"  # in-flood gauges sort first
    by_town = client().get("/hydromet/gauges", params={"municipio": "aibonito"}).json()
    assert [g["lid"] for g in by_town["items"]] == ["AIBP4"]
    fc = client().get("/hydromet/gauges.geojson").json()
    assert fc["type"] == "FeatureCollection" and len(fc["features"]) == 6
    props = next(f["properties"] for f in fc["features"] if f["properties"]["lid"] == "QUEP4")
    assert props["flooding"] is True and props["asset_id"] == "USGS_50010800"


def test_refresh_unknown_source_is_404(tmp_path, monkeypatch):
    monkeypatch.setattr(hydromet_api, "DATA_DIR", tmp_path)
    assert client().post("/hydromet/refresh/nope").status_code == 404


def test_refresh_runs_ingest_then_alerts(tmp_path, monkeypatch):
    monkeypatch.setattr(hydromet_api, "DATA_DIR", tmp_path)
    calls = []

    def fake_run(script, argv):
        calls.append((script.name, argv))
        return {"script": f"scripts/{script.name}", "return_code": 0, "stdout_tail": "", "stderr_tail": ""}

    monkeypatch.setattr(hydromet_api, "_run_script", fake_run)
    response = client().post("/hydromet/refresh/nwps_gauges")
    assert response.status_code == 200 and response.json()["ok"] is True
    assert [name for name, _ in calls] == ["ingest_nwps_gauges.py", "build_alerts.py", "build_alert_system.py"]
    assert calls[0][1] == ["--data-dir", str(tmp_path)]
    status = client().get("/hydromet/refresh/status").json()
    assert status["running"] is False and status["last_result"]["source_id"] == "nwps_gauges"


def test_failed_ingest_stops_and_reports(tmp_path, monkeypatch):
    monkeypatch.setattr(hydromet_api, "DATA_DIR", tmp_path)
    calls = []

    def failing(script, argv):
        calls.append(script.name)
        return {"script": script.name, "return_code": 1, "stdout_tail": "", "stderr_tail": "bulk fetch failed"}

    monkeypatch.setattr(hydromet_api, "_run_script", failing)
    response = client().post("/hydromet/refresh/nwps_gauges")
    assert response.status_code == 502 and response.json()["ok"] is False
    assert calls == ["ingest_nwps_gauges.py"]


def test_refresh_is_single_flight(tmp_path, monkeypatch):
    monkeypatch.setattr(hydromet_api, "DATA_DIR", tmp_path)
    assert hydromet_api._refresh_lock.acquire(blocking=False)
    try:
        assert client().post("/hydromet/refresh/nwps_gauges").status_code == 409
    finally:
        hydromet_api._refresh_lock.release()


def test_refresh_requires_key_when_auth_enabled(tmp_path, monkeypatch):
    monkeypatch.setattr(hydromet_api, "DATA_DIR", tmp_path)
    monkeypatch.setattr(legacy, "_API_KEY", "s3cret-value")
    assert client().post("/hydromet/refresh/nwps_gauges").status_code == 401


def test_run_script_captures_output_and_exit(tmp_path):
    script = tmp_path / "probe.py"
    script.write_text(
        "import sys\n"
        "def main():\n"
        "    print('argv', sys.argv[1:])\n"
        "    return 3\n"
    )
    result = hydromet_api._run_script(script, ["--x", "1"])
    assert result["return_code"] == 3 and "--x" in result["stdout_tail"]
    crashing = tmp_path / "crash.py"
    crashing.write_text("def main():\n    raise RuntimeError('boom')\n")
    assert "boom" in hydromet_api._run_script(crashing, [])["stderr_tail"]


@pytest.fixture
def rainfall(tmp_path, monkeypatch):
    """Two 1-day data days and one 7-day window, CONSTRUCTED with the Stage IV adapter
    (values only); the manifestation hashes the real fixture grid's bytes."""
    from datetime import datetime, timezone

    from aguayluz.hazard_adapters import stage_iv_qpe
    from aguayluz.hydromet import store

    payload = (FIXTURES / "stage_iv_pr" / "nws_precip_1day_20261009_pr.tif").read_bytes()
    url = "https://water.noaa.gov/resources/downloads/precip/stageIV/2026/10/09/nws_precip_1day_20261009_pr.tif"
    man = store.freeze_bytes(
        "stage_iv_pr", payload, source_authority=stage_iv_qpe.SOURCE_AUTHORITY,
        source_system="test", source_record_id="nws_precip_1day_20261009_pr.tif",
        source_url=url, retrieved_at=datetime(2026, 10, 11, 4, tzinfo=timezone.utc), extension="tif",
    )
    records = []
    for day, window, town, geoid, mean, peak in [
        (9, "1day", "Aguada", "72003", 1.064, 1.606),
        (9, "1day", "Mayagüez", "72097", 3.4, 4.2),
        (9, "1day", "Añasco", "72011", 2.1, 6.4),
        (8, "1day", "Aguada", "72003", 0.2, 0.4),
        (9, "last7days", "Aguada", "72003", 2.5, 3.9),
    ]:
        values = stage_iv_qpe.zone_values(obs_mean=mean, obs_max=peak, cell_count=9,
                                          obs_mean_paired=mean, normal_mean_paired=0.3, paired_cell_count=9)
        records.append(stage_iv_qpe.normalize(
            values, man.manifestation_id, window=window, geoid=geoid, municipio=town,
            data_time=datetime(2026, 10, day, 12, tzinfo=timezone.utc),
            source_file=f"nws_precip_{window}_202610{day:02d}_pr.tif",
            method="raster_cell_centres_in_polygon", source_url=url,
        ))
    store.apply_source_run(store.SourceRun("stage_iv_pr", manifestations=[man], records=records), tmp_path)
    monkeypatch.setattr(hydromet_api, "DATA_DIR", tmp_path)
    return tmp_path


def test_rainfall_latest_day_ranked_with_heavy_rain_flags_and_provenance(rainfall):
    body = client().get("/hydromet/rainfall").json()
    assert body["window"] == "1day" and body["data_date"] == "2026-10-09"
    assert body["available_dates"] == ["2026-10-09", "2026-10-08"]
    assert body["windows"] == ["1day", "last7days", "last30days"]
    assert body["thresholds"] == {"mean_in": 3.0, "cell_max_in": 6.0, "applies_to": "1day"}
    assert [r["municipio"] for r in body["items"]] == ["Mayagüez", "Añasco", "Aguada"]
    sev = {r["municipio"]: r["heavy_rain_severity"] for r in body["items"]}
    assert sev == {"Mayagüez": 2, "Añasco": 3, "Aguada": None}
    assert body["items"][0]["geoid"] == "72097" and body["items"][0]["status"] == "PROVISIONAL"
    (file,) = body["files"]
    assert len(file["byte_sha256"]) == 64 and file["source_url"].endswith("_pr.tif")


def test_rainfall_window_and_date_selection(rainfall):
    older = client().get("/hydromet/rainfall", params={"date": "2026-10-08"}).json()
    assert [r["obs_mean_in"] for r in older["items"]] == [0.2]
    seven = client().get("/hydromet/rainfall", params={"window": "last7days"}).json()
    assert seven["window_days"] == 7 and seven["items"][0]["heavy_rain_severity"] is None
    assert client().get("/hydromet/rainfall", params={"window": "hourly"}).status_code == 422
    assert client().get("/hydromet/rainfall", params={"date": "2026-01-01"}).status_code == 404


def test_rainfall_counts_in_summary(rainfall):
    body = client().get("/hydromet/summary").json()
    assert body["rainfall_latest_date"] == "2026-10-09"
    assert body["counts"]["rainfall_zones"] == 3 and body["counts"]["rainfall_heavy"] == 2
    assert body["integrity"]["state"] == "PASS"


def test_empty_rainfall_is_empty_not_an_error(tmp_path, monkeypatch):
    monkeypatch.setattr(hydromet_api, "DATA_DIR", tmp_path)
    body = client().get("/hydromet/rainfall").json()
    assert body["data_date"] is None and body["items"] == [] and body["available_dates"] == []
    assert client().get("/hydromet/summary").json()["rainfall_latest_date"] is None


# ------------------------------------------------------------ USGS river rise

def _load_rise_ingest():
    spec = importlib.util.spec_from_file_location("ingest_usgs_river_rise_api",
                                                  REPO / "scripts" / "ingest_usgs_river_rise.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def test_river_rise_is_empty_before_the_first_run(tmp_path, monkeypatch):
    monkeypatch.setattr(hydromet_api, "DATA_DIR", tmp_path)
    body = client().get("/hydromet/river-rise").json()
    assert body["total"] == 0 and body["items"] == [] and body["episodes"] == []
    assert body["source"]["freshness"]["state"] == "NEVER"
    assert body["calibration"]["status"]
    assert "not a flood warning" in body["scope"]["statement"]
    summary = client().get("/hydromet/summary").json()
    assert summary["counts"]["river_rise_sites"] == 0 and summary["counts"]["river_rising"] == 0


RISE_HYDRO = FIXTURES / "usgs_river_rise" / "hydro"


def _run_rise(tmp_path, monkeypatch, *extra):
    """A real offline run (trimmed capture) plus one CONSTRUCTED rising site."""
    pytest.importorskip("shapely")
    import json
    import shutil

    fixtures = FIXTURES / "usgs_river_rise"
    shutil.copy(fixtures / "nwps_gauge_state.jsonl", tmp_path / "nwps_gauge_state.jsonl")
    src = tmp_path / "src"
    src.mkdir()
    stage = json.loads((fixtures / "continuous_00065.json").read_text())
    # Constructed: Río Jacaguas (50111315) climbs 2.4 ft in its last hour of readings.
    jacaguas = sorted((f for f in stage["features"]
                       if f["properties"]["monitoring_location_id"] == "USGS-50111315"),
                      key=lambda f: f["properties"]["time"])
    for i, feature in enumerate(jacaguas[-4:], start=1):
        feature["properties"]["value"] = str(round(float(feature["properties"]["value"]) + 0.6 * i, 2))
    (src / "continuous_00065.json").write_text(json.dumps(stage))
    shutil.copy(fixtures / "continuous_00060.json", src / "continuous_00060.json")
    ingest = _load_rise_ingest()
    assert ingest.main(["--src", str(src), "--data-dir", str(tmp_path),
                        "--assets", str(fixtures / "utility_assets.jsonl"),
                        "--now", "2026-11-27T00:03:36Z", *extra]) == 0
    monkeypatch.setattr(hydromet_api, "DATA_DIR", tmp_path)
    return tmp_path


@pytest.fixture
def rise_populated(tmp_path, monkeypatch):
    """The offline run with the hydro inventory fixture, so episodes get SAME_WATERSHED edges."""
    return _run_rise(tmp_path, monkeypatch, "--hydro-dir", str(RISE_HYDRO))


def test_river_rise_lists_sites_rising_first_with_episode_and_provenance(rise_populated):
    body = client().get("/hydromet/river-rise").json()
    assert body["total"] == 4 and body["counts"]["sites"] == 4
    top = body["items"][0]
    assert top["site_no"] == "50111315" and top["rise_class"] == "RAPID_RISE" and top["rising"]
    assert top["episode"]["status"] == "open" and "manifestation_ids" not in top
    assert len(top["series"]["stage_ft"]) == 25
    assert body["counts"]["rising"] == 1 and body["counts"]["open_episodes"] == 1
    assert body["episodes"][0]["site_no"] == "50111315" and body["episodes"][0]["status"] == "open"
    assert body["source"]["last_status"] == "PASS" and body["source"]["arithmetic"]["state"] == "PASS"
    assert body["source"]["latency_minutes_p50"] is not None
    assert body["classes"]["RAPID_RISE"]["rise_1h_ft"] == 2.0
    assert body["promotion_enabled"] in (True, False)

    rising = client().get("/hydromet/river-rise", params={"rising_only": "true"}).json()
    assert [r["site_no"] for r in rising["items"]] == ["50111315"]
    town = client().get("/hydromet/river-rise", params={"municipio": "aibonito"}).json()
    assert [r["site_no"] for r in town["items"]] == ["50043000"]
    summary = client().get("/hydromet/summary").json()
    assert summary["counts"]["river_rise_sites"] == 4 and summary["counts"]["river_rising"] == 1
    sources = client().get("/hydromet/sources").json()
    rise = next(s for s in sources["sources"] if s["source_id"] == "usgs_river_rise")
    assert rise["receipt"]["last_status"] == "PASS"


def test_river_rise_episodes_show_their_recorded_watershed_edges_and_cited_files(rise_populated):
    body = client().get("/hydromet/river-rise").json()
    episode = next(e for e in body["episodes"] if e["site_no"] == "50111315")
    shed = episode["watershed"]
    assert shed["huc10"] == "2101000403"
    assert [i["id"] for i in shed["intakes"]] == ["INTAKE:PRASA:WI0000003AAA0701",
                                                  "INTAKE:PRASA:WI0000981MCS1209"]
    assert [p["id"] for p in shed["plants"]] == ["PLANT:PRASA:WTP0000004CDM0701"]
    for item in shed["intakes"] + shed["plants"]:
        assert item["relationship_id"].startswith("HYDROMET_REL:")
        assert "not a flow path" in item["method"] and "HUC10 2101000403" in item["method"]
    # The unlocated SDWIS intake and the other HUC10's intake are not linked.
    ids = {i["id"] for i in shed["intakes"]}
    assert "INTAKE:PRASA:WI0000067AAA0701" not in ids and not any(":SDWIS:" in i for i in ids)

    watershed = body["watershed"]
    assert "never exposure" in watershed["statement"]
    assert watershed["edges_recorded"] == 3
    assert watershed["run"]["inventory"] == "present" and watershed["run"]["edges_added"] == 3
    assert watershed["run"]["sites_unresolved"] == []
    files = {f["source_record_id"]: f for f in watershed["inventory_files"]}
    assert set(files) == {"features_gauge.jsonl", "features_intake.jsonl", "features_treatment_plant.jsonl"}
    for name, entry in files.items():
        assert entry["byte_sha256"] == hashlib.sha256((RISE_HYDRO / name).read_bytes()).hexdigest()
        assert entry["matches_committed_file"] is True
        assert entry["manifestation_id"] in shed["manifestation_ids"]


def test_a_cited_file_that_changed_since_is_flagged(rise_populated, monkeypatch, tmp_path_factory):
    moved = tmp_path_factory.mktemp("repo")
    monkeypatch.setattr(legacy, "REPO_ROOT", moved)  # the cited paths no longer resolve
    files = client().get("/hydromet/river-rise").json()["watershed"]["inventory_files"]
    assert files and all(f["matches_committed_file"] is None for f in files)

    for name in ("features_gauge.jsonl", "features_intake.jsonl", "features_treatment_plant.jsonl"):
        target = moved / RISE_HYDRO.relative_to(REPO) / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes((RISE_HYDRO / name).read_bytes() + b"\n")  # a later inventory version
    files = client().get("/hydromet/river-rise").json()["watershed"]["inventory_files"]
    assert all(f["matches_committed_file"] is False for f in files)


def test_without_the_inventory_episodes_have_no_watershed_edges(tmp_path, monkeypatch):
    _run_rise(tmp_path, monkeypatch)  # <data-dir>/hydro does not exist
    body = client().get("/hydromet/river-rise").json()
    assert body["episodes"]
    for episode in body["episodes"]:
        assert episode["watershed"] == {"huc10": None, "intakes": [], "plants": [], "manifestation_ids": [],
                                        "gauge_boundary": None}
    assert body["watershed"]["run"]["inventory"] == "absent"
    assert body["watershed"]["edges_recorded"] == 0 and body["watershed"]["inventory_files"] == []
    assert body["watershed"]["boundary_check"] is None


def test_before_the_first_run_the_watershed_block_is_empty(tmp_path, monkeypatch):
    monkeypatch.setattr(hydromet_api, "DATA_DIR", tmp_path)
    watershed = client().get("/hydromet/river-rise").json()["watershed"]
    assert watershed["run"] is None and watershed["edges_recorded"] == 0 and watershed["inventory_files"] == []


#: CONSTRUCTED verdict: the committed check lists none of the fixture features (all AGREES),
#: so this row puts the fixture plant near a boundary.
NEAR_PLANT = {"feature_id": "PLANT:PRASA:WTP0000004CDM0701", "feature_type": "treatment_plant",
              "state": "AGREES_NEAR_BOUNDARY", "simplified_huc10": "2101000403", "full_huc10s": ["2101000403"],
              "distance_m": 12.5, "nearest_other_huc10": "2101000404", "accuracy_code": None,
              "accuracy_m": None, "usgs_huc": None, "usgs_agrees": None}


@pytest.fixture
def rise_with_check(tmp_path, monkeypatch):
    """<data-dir>/hydro holds the fixture inventory and a boundary check over its three files."""
    import json
    import shutil

    hydro = tmp_path / "hydro"
    shutil.copytree(RISE_HYDRO, hydro)
    committed = json.loads((REPO / "data" / "hydro" / "huc10_boundary_check.json").read_text())
    inputs = [{"path": f"data/hydro/{name}", "byte_sha256": hashlib.sha256((hydro / name).read_bytes()).hexdigest()}
              for name in ("features_gauge.jsonl", "features_intake.jsonl", "features_treatment_plant.jsonl")]
    header = {k: committed[k] for k in ("schema_version", "generated_at", "statement", "method", "band_m")}
    (hydro / "huc10_boundary_check.json").write_text(json.dumps({**header, "inputs": inputs, "rows": [NEAR_PLANT]}))
    return _run_rise(tmp_path, monkeypatch, "--hydro-dir", str(hydro))


def test_river_rise_links_show_the_boundary_check_and_the_recorded_spatial_state(rise_with_check):
    body = client().get("/hydromet/river-rise").json()
    shed = next(e for e in body["episodes"] if e["site_no"] == "50111315")["watershed"]
    assert shed["gauge_boundary"] == {"state": "AGREES", "distance_m": None, "nearest_other_huc10": None,
                                      "accuracy_m": None, "accuracy_code": None}
    (plant,) = shed["plants"]
    assert plant["spatial_state"] == "UNRESOLVED"
    assert plant["boundary"] == {"state": "AGREES_NEAR_BOUNDARY", "distance_m": 12.5,
                                 "nearest_other_huc10": "2101000404", "accuracy_m": None, "accuracy_code": None}
    assert {i["spatial_state"] for i in shed["intakes"]} == {"FULLY_WITHIN"}
    assert {i["boundary"]["state"] for i in shed["intakes"]} == {"AGREES"}
    ledger = rise_with_check / "hydro" / "huc10_boundary_check.json"
    check = body["watershed"]["boundary_check"]
    assert check["current"] is True and check["changed_inputs"] == [] and check["band_m"] == 41.9
    assert check["byte_sha256"] == hashlib.sha256(ledger.read_bytes()).hexdigest()
    files = {f["source_record_id"]: f for f in body["watershed"]["inventory_files"]}
    assert files["huc10_boundary_check.json"]["matches_committed_file"] is True
    assert files["huc10_boundary_check.json"]["manifestation_id"] in shed["manifestation_ids"]


def test_after_the_inventory_changes_the_links_say_not_checked_and_keep_what_was_recorded(rise_with_check):
    gauges = rise_with_check / "hydro" / "features_gauge.jsonl"
    gauges.write_bytes(gauges.read_bytes() + b"\n")  # a later inventory version
    body = client().get("/hydromet/river-rise").json()
    check = body["watershed"]["boundary_check"]
    assert check["current"] is False and check["changed_inputs"] == ["data/hydro/features_gauge.jsonl"]
    shed = next(e for e in body["episodes"] if e["site_no"] == "50111315")["watershed"]
    assert shed["gauge_boundary"]["state"] == "NOT_CHECKED"
    assert {i["boundary"]["state"] for i in shed["intakes"]} == {"NOT_CHECKED"}
    assert {i["spatial_state"] for i in shed["intakes"]} == {"FULLY_WITHIN"}  # the plane keeps its record
    assert shed["plants"][0]["boundary"]["state"] == "AGREES_NEAR_BOUNDARY"  # a listed row stays listed


# --- parsed store cache -----------------------------------------------------------------

PLANE_PAGES = ("/hydromet/river-rise", "/hydromet/summary", "/hydromet/rainfall")


@pytest.fixture
def store_reads(monkeypatch):
    """Names of the plane loaders the API actually ran, in order."""
    reads = []
    for name in ("load_records", "load_relationships", "load_manifestations", "integrity"):
        real = getattr(hydromet_api.store, name)

        def counted(*args, _name=name, _real=real):
            reads.append(_name)
            return _real(*args)

        monkeypatch.setattr(hydromet_api.store, name, counted)
    return reads


def test_an_unchanged_plane_is_read_once_and_answers_the_same(rise_populated, monkeypatch, store_reads):
    now = hydromet_api._now()
    monkeypatch.setattr(hydromet_api, "_now", lambda: now)
    first = [client().get(page).json() for page in PLANE_PAGES]
    assert store_reads
    store_reads.clear()
    assert [client().get(page).json() for page in PLANE_PAGES] == first
    assert store_reads == []


def test_a_rewritten_plane_file_is_read_again(rise_populated):
    before = client().get("/hydromet/summary").json()
    assert before["counts"]["relationships"] > 0 and before["integrity"]["state"] == "PASS"
    assert client().get("/hydromet/river-rise").json()["watershed"]["edges_recorded"] > 0
    paths = hydromet_api.store.hydromet_paths(rise_populated)
    hydromet_api.store.write_jsonl(paths.relationships, [])
    hydromet_api.store.write_jsonl(paths.manifestations, [])
    after = client().get("/hydromet/summary").json()
    assert after["counts"]["relationships"] == 0 and after["integrity"]["state"] != "PASS"
    assert client().get("/hydromet/river-rise").json()["watershed"]["edges_recorded"] == 0
    paths.records.unlink()
    assert client().get("/hydromet/summary").json()["counts"]["records"] == 0


def test_simultaneous_first_requests_share_one_read(rise_populated, monkeypatch):
    calls = []
    real = hydromet_api.store.load_relationships

    def slow(data_dir):
        calls.append(data_dir)
        time.sleep(0.2)
        return real(data_dir)

    monkeypatch.setattr(hydromet_api.store, "load_relationships", slow)
    with ThreadPoolExecutor(4) as pool:
        bodies = list(pool.map(lambda _: hydromet_api.hydromet_river_rise(False, None).body, range(4)))
    assert len(calls) == 1
    assert len({json.loads(body)["watershed"]["edges_recorded"] for body in bodies}) == 1
