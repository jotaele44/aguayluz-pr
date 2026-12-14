"""GET /environmental-exposure/solid-waste-closure: the closure comparison, read-only and fail-closed."""
from __future__ import annotations

import copy
import hashlib
import json
from pathlib import Path
from typing import Any

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")

import server.backend.environmental_exposure_api as exposure_api  # noqa: E402
from server.backend.app import app  # noqa: E402
from starlette.testclient import TestClient  # noqa: E402

from aguayluz.solid_waste_closure_view import build_closure_view  # noqa: E402

DATA = Path(__file__).resolve().parents[1] / "data" / exposure_api.CLOSURE_FILE
COMMITTED: dict[str, Any] = json.loads(DATA.read_text(encoding="utf-8"))
PATH = "/environmental-exposure/solid-waste-closure"


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


def _json_round_trip(value: Any) -> Any:
    return json.loads(json.dumps(value))


def test_serves_the_committed_document_re_verified(client):
    response = client.get(PATH)
    assert response.status_code == 200
    body = response.json()
    assert body == _json_round_trip(build_closure_view(copy.deepcopy(COMMITTED)))
    assert body["result"] == "OPEN"
    assert len(body["rows"]) == len(COMMITTED["comparison"])
    assert body["integrity"]["ledger_closes"] is True
    assert body["integrity"]["readings_ledger_closes"] is True


def test_keeps_every_committed_category_and_contradiction(client):
    rows = client.get(PATH).json()["rows"]
    assert {row["municipality"]: row["category"] for row in rows} == {
        row["municipality"]: row["category"] for row in COMMITTED["comparison"]
    }


@pytest.mark.parametrize("method", ["post", "put", "patch", "delete"])
def test_is_read_only(client, method):
    assert getattr(client, method)(PATH).status_code == 405


def test_the_entity_detail_route_does_not_shadow_it(client):
    # The closure path is its own segment, not an entity id: an entity id lookup of that name is a 404.
    assert client.get("/environmental-exposure/entities/solid-waste-closure").status_code == 404


def _unavailable(response, reason: str) -> None:
    assert response.status_code == 503
    body = response.json()
    assert body["detail"] == {"error": "solid_waste_closure_unavailable", "reason": reason}
    # Never an empty 200 and never a partial table.
    assert "rows" not in body


def test_a_missing_file_is_a_503_that_says_why(client, tmp_path, monkeypatch):
    monkeypatch.setattr(exposure_api, "DATA_DIR", tmp_path)
    _unavailable(client.get(PATH), "file_missing_or_unreadable")


def test_a_file_that_is_not_json_is_a_503(client, tmp_path, monkeypatch):
    (tmp_path / exposure_api.CLOSURE_FILE).write_text("{not json", encoding="utf-8")
    monkeypatch.setattr(exposure_api, "DATA_DIR", tmp_path)
    _unavailable(client.get(PATH), "file_missing_or_unreadable")


def test_a_file_that_is_not_utf8_is_a_503_not_a_crash(client, tmp_path, monkeypatch):
    (tmp_path / exposure_api.CLOSURE_FILE).write_bytes(b"\xff\xfe\x00{")
    monkeypatch.setattr(exposure_api, "DATA_DIR", tmp_path)
    _unavailable(client.get(PATH), "file_unreadable")


def test_a_json_value_that_is_not_an_object_is_a_503(client, tmp_path, monkeypatch):
    (tmp_path / exposure_api.CLOSURE_FILE).write_text("[1, 2, 3]", encoding="utf-8")
    monkeypatch.setattr(exposure_api, "DATA_DIR", tmp_path)
    _unavailable(client.get(PATH), "file_missing_or_unreadable")


def test_an_inconsistent_file_is_a_503_naming_the_inconsistency(client, tmp_path, monkeypatch):
    broken = copy.deepcopy(COMMITTED)
    broken["comparison"].pop()
    (tmp_path / exposure_api.CLOSURE_FILE).write_text(json.dumps(broken), encoding="utf-8")
    monkeypatch.setattr(exposure_api, "DATA_DIR", tmp_path)
    _unavailable(client.get(PATH), "row_count")


def test_a_ledger_that_no_longer_matches_its_rows_is_a_503(client, tmp_path, monkeypatch):
    broken = copy.deepcopy(COMMITTED)
    broken["ledger"]["epa_rows"] += 1
    (tmp_path / exposure_api.CLOSURE_FILE).write_text(json.dumps(broken), encoding="utf-8")
    monkeypatch.setattr(exposure_api, "DATA_DIR", tmp_path)
    _unavailable(client.get(PATH), "ledger_mismatch")


def test_reading_it_never_writes(client, tmp_path, monkeypatch):
    target = tmp_path / exposure_api.CLOSURE_FILE
    target.write_bytes(DATA.read_bytes())
    monkeypatch.setattr(exposure_api, "DATA_DIR", tmp_path)
    before = hashlib.sha256(target.read_bytes()).hexdigest()
    assert client.get(PATH).status_code == 200
    assert client.get(PATH).status_code == 200
    assert hashlib.sha256(target.read_bytes()).hexdigest() == before
    assert sorted(path.name for path in tmp_path.iterdir()) == [exposure_api.CLOSURE_FILE]
