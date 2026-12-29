import json
import os
import subprocess
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import jsonschema
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import ingest_usgs_water as station  # noqa: E402


@pytest.mark.parametrize("candidate", [[], [{"asset_id":"USGS_2"}], [{"asset_id":"USGS_1"}, {"asset_id":"USGS_1"}]])
def test_reject_empty_partial_or_duplicate(candidate):
    existing = [{"asset_id":"USGS_1"}, {"asset_id":"OTHER_1"}]
    with pytest.raises(ValueError):
        station.merge(existing, candidate)


SNAPSHOT = Path(os.environ["USGS_CUTOVER_SNAPSHOT"]) if "USGS_CUTOVER_SNAPSHOT" in os.environ else None
BASE = Path(os.environ["USGS_LAST_GOOD"]) if "USGS_LAST_GOOD" in os.environ else None
SOURCE = Path(__file__).resolve().parents[1]


def sample(site, kind):
    return {"type":"Feature", "id":"USGS-"+site, "properties":{
        "id":"USGS-"+site, "monitoring_location_number":site,
        "monitoring_location_name":"Test fixture", "agency_code":"USGS",
        "state_code":"72", "site_type_code":kind},
        "geometry":{"type":"Point","coordinates":[-66.0,18.2]}}


def fixture_fetch(modifier=lambda page,kind:page):
    def fetch(url):
        kind=parse_qs(urlsplit(url).query)["site_type_code"][0]
        x=sample({"LK":"50000001","ST":"50000002","ST-CA":"50000003"}[kind],kind)
        return modifier({"type":"FeatureCollection","numberReturned":1,
                         "features":[x],"links":[]},kind)
    return fetch


def test_bounded_scope_success():
    f,c=station._enumerate_scope(fixture_fetch())
    assert len(f)==3 and all(x["count"]==1 and x["publisher_denominator"] is None for x in c.values())


@pytest.mark.parametrize("mutation",["empty","count","scope","duplicate","bad_id","bad_geometry","bad_url","changed_filter","loop","matched","malformed_links"])
def test_reject_invalid_collection(mutation):
    def modify(page,kind):
        if kind!="LK":
            return page
        if mutation=="empty":
            page["features"]=[]
            page["numberReturned"]=0
        if mutation=="count":
            page["numberReturned"]=2
        if mutation=="scope":
            page["features"][0]["properties"]["state_code"]="78"
        if mutation=="duplicate":
            page["features"]*=2
            page["numberReturned"]=2
        if mutation=="bad_id":
            page["features"][0]["id"]="USGS-50000099"
        if mutation=="bad_geometry":
            page["features"][0]["geometry"]["coordinates"]=["x",18.2]
        if mutation=="bad_url":
            page["links"]=[{"rel":"next","href":"https://example.invalid/?cursor=x"}]
        if mutation=="changed_filter":
            page["links"]=[{"rel":"next","href":station._collection_url("ST")}]
        if mutation=="loop":
            page["links"]=[{"rel":"next","href":station._collection_url("LK")}]
        if mutation=="matched":
            page["numberMatched"]=2
        if mutation=="malformed_links":
            page["links"]="bad"
        return page
    with pytest.raises(station.ContractError):
        station._enumerate_scope(fixture_fetch(modify))


def test_missing_legacy_station_fails():
    with pytest.raises(station.ContractError,match="unexplained"):
        station._modern_rows(fixture_fetch(),[{"asset_id":"USGS_50000999"}],[])


def test_explicit_reclassification_verified_and_preserved():
    old={"asset_id":"USGS_50049855","asset_name":"old"}
    def get(url):
        if "/USGS-50049855?" in url:
            return sample("50049855","ST-TS")
        return fixture_fetch()(url)
    rows,receipt=station._modern_rows(get,[old],[])
    assert old in rows
    assert receipt["reclassified"]["50049855"]["publisher_site_type"]=="ST-TS"
    assert all(r.get("status")=="unknown" for r in rows if r["asset_id"]!=old["asset_id"])


def test_reclassification_cannot_mask_mismatched_source():
    def get(url):
        if "/USGS-50049855?" in url:
            return sample("50049856","ST-TS")
        return fixture_fetch()(url)
    with pytest.raises(station.ContractError,match="identifier mismatch"):
        station._modern_rows(get,[{"asset_id":"USGS_50049855"}],[])


def test_existing_coordinate_loss_fails():
    def mod(page,kind):
        if kind=="LK":
            page["features"][0]["geometry"]=None
        return page
    with pytest.raises(station.ContractError,match="lost valid coordinates"):
        station._modern_rows(fixture_fetch(mod),[{"asset_id":"USGS_50000001","lat":18.2,"lon":-66.0}],[])


def test_bad_snapshot_does_not_modify_last_good(tmp_path):
    out=tmp_path/"assets.jsonl"
    payload=b'{"asset_id":"USGS_50000001","asset_type":"water"}\n'
    out.write_bytes(payload)
    result=subprocess.run([sys.executable,str(SOURCE/"scripts/ingest_usgs_water.py"),
                           "--modern-snapshot",str(tmp_path),"--out",str(out)],capture_output=True)
    assert result.returncode==1 and out.read_bytes()==payload


@pytest.mark.skipif(SNAPSHOT is None or BASE is None, reason="exact external evidence snapshot not supplied")
def test_frozen_public_replay():
    old=list(map(json.loads,BASE.read_text().splitlines()))
    rows,rc=station._modern_rows(station._snapshot_fetch(SNAPSHOT),old,station.load_municipios(SOURCE/"data/geo/pr_municipios.geojson"))
    new=station.merge(old,rows)
    before={r["asset_id"]:r for r in old}
    after={r["asset_id"]:r for r in new}
    assert len(before)==len(after)==19757 and before.keys()==after.keys()
    assert rc["modern_scoped_count"]==1265 and rc["legacy_count"]==1267
    assert rc["new_count"]==0 and set(rc["reclassified"])=={"50049855","50072975"}
    assert all(before[k]==after[k] for k in before if not k.startswith("USGS_"))
    assert all(before["USGS_"+k]==after["USGS_"+k] for k in rc["reclassified"])
    schema=json.loads((SOURCE/"schemas/utility_asset.schema.json").read_text())
    validator=jsonschema.Draft202012Validator(schema)
    for row in rows:
        validator.validate(row)
        assert row["geometry_type"]=="point"
    assert sum((before[k].get("lat"),before[k].get("lon"))!=(after[k].get("lat"),after[k].get("lon")) for k in before)==9


def test_osm_water_refresh_preserves_usgs_last_good():
    from ingest_water import merge as merge_osm
    station={"asset_id":"USGS_50000001","asset_type":"water"}
    osm_old={"asset_id":"WTR_old","asset_type":"water"}
    osm_new={"asset_id":"WTR_new","asset_type":"water"}
    assert station in merge_osm([station,osm_old],[osm_new])
    assert osm_old not in merge_osm([station,osm_old],[osm_new])
    with pytest.raises(ValueError):
        merge_osm([station],[{**station,"status":"damaged"}])


def test_default_refresh_uses_modern_only(monkeypatch, tmp_path):
    import httpx
    out=tmp_path/"assets.jsonl"
    out.write_text(json.dumps({"asset_id":"USGS_50000001","asset_type":"water","status":"active"})+"\n")
    seen=[]
    def reply(request):
        url=str(request.url)
        seen.append(url)
        assert url.startswith(station.MODERN_ITEMS+"?")
        return httpx.Response(200,request=request,json=fixture_fetch()(url))
    orig=httpx.Client
    def client(**kwargs):
        assert kwargs["follow_redirects"] is False
        return orig(transport=httpx.MockTransport(reply),**kwargs)
    monkeypatch.setattr(httpx,"Client",client)
    monkeypatch.setattr(sys,"argv",["ingest_usgs_water.py","--out",str(out)])
    assert station.main()==0
    assert len(seen)==3
    rows={r["asset_id"]:r for r in map(json.loads,out.read_text().splitlines())}
    assert set(rows)=={"USGS_50000001","USGS_50000002","USGS_50000003"}
    assert rows["USGS_50000001"]["status"]=="active"
    assert rows["USGS_50000002"]["status"]=="unknown"


def test_bootstrap_must_be_explicit(monkeypatch,tmp_path):
    out=tmp_path/"empty.jsonl"
    monkeypatch.setattr(sys,"argv",["ingest_usgs_water.py","--out",str(out)])
    assert station.main()==1 and not out.exists()

@pytest.mark.parametrize("owner", ["USGSGW", "USGSWQ", "WQP", "LOCAL", "NEON"])
def test_osm_refresh_preserves_independent_water_producer(owner):
    from ingest_water import merge
    retained = {"asset_id": owner+"_1", "asset_type": "water"}
    replacement = {"asset_id": "WTR_1", "asset_type": "water"}
    assert retained in merge([retained], [replacement])

@pytest.mark.parametrize("candidate", [
    [],
    [{"asset_id":"USGSGW_1", "asset_type":"water"}],
    [{"asset_id":"PWR_1", "asset_type":"water"}],
    [{"asset_id":"WTR_1", "asset_type":"water"}]*2,
    [{"asset_id":"WTR_1", "asset_type":"power"}],
])
def test_osm_refresh_rejects_invalid_replacement(candidate):
    from ingest_water import merge
    with pytest.raises(ValueError):
        merge([{"asset_id":"WTR_old", "asset_type":"water"}], candidate)

@pytest.mark.skipif(BASE is None, reason="exact external baseline not supplied")
def test_osm_owner_boundary_exact_inventory():
    from ingest_water import merge
    old = list(map(json.loads, BASE.read_text().splitlines()))
    owned = [r for r in old if r["asset_id"].split("_")[0] in {"WTR", "WWT", "PMP", "RSV"}]
    restored = merge(old, owned)
    assert len(restored) == len(old)
    assert {r["asset_id"]:r for r in restored} == {r["asset_id"]:r for r in old}
