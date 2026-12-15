"""/pr-iom/* over the committed PR-IOM research package (research/pr_iom_v0_1)."""
from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

pytest.importorskip("fastapi")
pytest.importorskip("httpx")

import server.backend.pr_iom_api as api  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

REPO = Path(__file__).resolve().parent.parent
PACKAGE = REPO / "research" / "pr_iom_v0_1"
ENDPOINTS = (
    "/pr-iom/summary",
    "/pr-iom/components",
    "/pr-iom/replacement-status",
    "/pr-iom/sources",
    "/pr-iom/pw10710",
    "/pr-iom/manufacturer-candidates",
    "/pr-iom/binding-request",
)
LOCATION_KEYS = {"lat", "lon", "lng", "latitude", "longitude", "coordinates", "geometry"}


def _committed(name: str) -> dict:
    return json.loads((PACKAGE / f"{name}.json").read_text(encoding="utf-8"))


def client() -> TestClient:
    app = FastAPI()
    app.include_router(api.router)
    return TestClient(app)


def _keys(value, out: set[str]) -> set[str]:
    if isinstance(value, dict):
        for k, v in value.items():
            out.add(k.lower())
            _keys(v, out)
    elif isinstance(value, list):
        for v in value:
            _keys(v, out)
    return out


@pytest.fixture
def package(tmp_path, monkeypatch):
    target = tmp_path / "pr_iom_v0_1"
    shutil.copytree(PACKAGE, target)
    monkeypatch.setattr(api, "PACKAGE_DIR", target)
    return target


def test_every_endpoint_serves_the_committed_package():
    c = client()
    counts = {
        "/pr-iom/components": ("records", len(_committed("component_registry")["records"])),
        "/pr-iom/replacement-status": ("entries", len(_committed("replacement_status")["entries"])),
        "/pr-iom/sources": ("sources", len(_committed("public_source_receipts")["sources"])),
        "/pr-iom/pw10710": ("lines", len(_committed("pw10710_component_list_2024")["lines"])),
        "/pr-iom/manufacturer-candidates": ("candidates", len(_committed("manufacturer_candidates")["candidates"])),
        "/pr-iom/binding-request": ("requests", len(_committed("spatial_binding_request")["requests"])),
    }
    for path in ENDPOINTS:
        r = c.get(path)
        assert r.status_code == 200, path
        if path in counts:
            key, n = counts[path]
            assert len(r.json()[key]) == n, path


def test_summary_counts_and_pw10710_total():
    s = client().get("/pr-iom/summary").json()
    records = _committed("component_registry")["records"]
    assert s["records"]["total"] == len(records)
    assert s["records"]["by_obsolescence_status"] == {"O0_UNVERIFIED": len(records)}
    # A manufacturer named in a filing is an operator statement; it never makes the record verified.
    named = [r for r in records if r.get("manufacturer")]
    assert s["records"]["with_manufacturer"] == len(named)
    assert all(r["identity_verification_status"] != "VERIFIED" for r in named)
    assert s["completeness_claimed"] is False
    pw = s["pw10710"]
    assert pw["stated_total"] == pw["line_sum"] == 123716610
    assert pw["linked_value"] <= pw["line_sum"]
    assert s["binding_request"]["state"] == "REQUESTED_NOT_CERTIFIED"
    assert set(s["captured_at"]) >= {"component_registry", "public_source_receipts"}


def test_no_location_key_leaves_the_server():
    c = client()
    for path in ENDPOINTS:
        assert not (_keys(c.get(path).json(), set()) & LOCATION_KEYS), path


def test_location_keys_are_stripped_if_a_record_ever_carries_one(package):
    doc = json.loads((package / "spatial_binding_request.json").read_text())
    doc["requests"][0]["lat"] = 18.0
    doc["requests"][0]["geometry"] = {"type": "Point", "coordinates": [-66.0, 18.0]}
    (package / "spatial_binding_request.json").write_text(json.dumps(doc))
    body = client().get("/pr-iom/binding-request").json()
    assert not (_keys(body, set()) & LOCATION_KEYS)


def test_candidates_are_never_presented_as_verified():
    body = client().get("/pr-iom/manufacturer-candidates").json()
    assert body["candidates"]
    assert {c["identity_verification_status"] for c in body["candidates"]} == {"CANDIDATE"}
    assert all(c["fills_record_manufacturer"] is False for c in body["candidates"])


def test_absent_package_is_reported_not_emptied(tmp_path, monkeypatch):
    monkeypatch.setattr(api, "PACKAGE_DIR", tmp_path / "missing")
    c = client()
    for path in ENDPOINTS:
        r = c.get(path)
        assert r.status_code == 503, path
        assert r.json()["state"] == "PACKAGE_ABSENT_ON_SERVER"
        assert ".json" not in r.text


def test_a_record_past_o0_breaks_the_invariant(package):
    doc = json.loads((package / "component_registry.json").read_text())
    doc["records"][0]["obsolescence_status"] = "O1_DISCONTINUED"
    (package / "component_registry.json").write_text(json.dumps(doc))
    c = client()
    for path in ("/pr-iom/components", "/pr-iom/summary"):
        r = c.get(path)
        assert r.status_code == 500, path
        assert r.json()["state"] == "INVARIANT_BROKEN"
        # The exception's own text (component id, status) stays in the server log.
        assert doc["records"][0]["component_id"] not in r.text
        assert "O1_DISCONTINUED" not in r.text


def test_a_verified_candidate_breaks_the_invariant(package):
    doc = json.loads((package / "manufacturer_candidates.json").read_text())
    doc["candidates"][0]["fills_record_manufacturer"] = True
    (package / "manufacturer_candidates.json").write_text(json.dumps(doc))
    r = client().get("/pr-iom/manufacturer-candidates")
    assert r.status_code == 500
    assert r.json()["state"] == "INVARIANT_BROKEN"


def test_package_resolves_from_the_frozen_bundle_root(tmp_path, monkeypatch):
    # PyInstaller sets sys._MEIPASS; desktop/pyinstaller.spec puts the package under it.
    monkeypatch.setattr(sys, "_MEIPASS", str(tmp_path), raising=False)
    assert api._bundle_root() == tmp_path
    monkeypatch.delattr(sys, "_MEIPASS")
    assert api._bundle_root() == api.REPO_ROOT
    assert api.PACKAGE_DIR == api.REPO_ROOT / "research" / "pr_iom_v0_1"


def test_router_is_mounted_in_the_app():
    from server.backend.app import app

    c = TestClient(app)
    for path in ENDPOINTS:
        assert c.get(path).status_code == 200, path
