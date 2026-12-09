import server.backend.hazard_advisory_api as hazard_api
from fastapi import FastAPI
from fastapi.testclient import TestClient


def client() -> TestClient:
    app = FastAPI()
    app.include_router(hazard_api.router)
    return TestClient(app)


def test_summary_exposes_causality_and_source_universe_guards(monkeypatch):
    monkeypatch.setattr(hazard_api, "load_records", lambda: [])
    monkeypatch.setattr(hazard_api, "load_relationships", lambda: [])
    monkeypatch.setattr(hazard_api, "load_manifestations", lambda: [])
    monkeypatch.setattr(hazard_api, "graph_integrity", lambda: {"state": "PASS", "unresolved": []})

    response = client().get("/hazards/summary")
    assert response.status_code == 200
    body = response.json()
    assert "is not causation" in body["scope"]["statement"]
    assert body["source_universe"]["completeness_claimed"] is False
    assert any("Causal confirmation" in guard for guard in body["semantic_guards"])


def test_empty_materialization_is_not_promoted_to_complete(monkeypatch):
    monkeypatch.setattr(hazard_api, "load_records", lambda: [])
    response = client().get("/hazards/events")
    assert response.status_code == 200
    assert response.json() == {"total": 0, "items": []}


def test_sources_endpoint_preserves_open_denominator():
    response = client().get("/hazards/sources")
    assert response.status_code == 200
    body = response.json()
    assert body["certification_state"] == "OPEN"
    assert body["completeness_claimed"] is False
    assert body["unresolved_material"]


def _registry() -> dict:
    import json

    return json.loads(hazard_api.SOURCE_CONFIG.read_text(encoding="utf-8"))


def test_source_registry_families_are_well_formed_and_unique():
    from aguayluz.hazard_plane import HazardFamily

    valid = {member.value for member in HazardFamily}
    names = []
    for family in _registry()["families"]:
        for key in ("family", "authority", "hazard_family", "url", "status"):
            assert family.get(key), (family.get("family"), key)
        assert family["hazard_family"] in valid, family["family"]
        names.append(family["family"])
    assert len(names) == len(set(names))


def test_unauthorized_sources_are_never_certified():
    for family in _registry()["families"]:
        if family.get("access_authorization") == "NOT_GRANTED":
            assert not family["status"].startswith("CERTIFIED"), family["family"]
            assert "AUTHORIZATION_OPEN" in family["status"], family["family"]


def test_disease_families_are_enumerated_and_nwss_pr_denominator_is_empty():
    families = {family["family"]: family for family in _registry()["families"]}
    for name in (
        "PRDOH_ARBOVIRAL",
        "PRDOH_INFLUENZA",
        "PRDOH_LEPTOSPIROSIS",
        "PRDOH_FOOD_WATERBORNE_ETAA",
        "PRDOH_WASTEWATER",
    ):
        assert families[name]["url"].startswith("https://www.salud.pr.gov/CMS/"), name
        assert families[name]["publication_page"].startswith("https://datos.salud.pr.gov/"), name
        assert families[name]["access_authorization"] == "NOT_GRANTED", name
    nwss = families["CDC_NWSS"]
    assert nwss["bounded_scope"]["retained"] == 0
    assert len(nwss["bounded_scope"]["datasets"]) == 9
    unresolved = _registry()["unresolved_material"]
    assert "PRDOH_BIODATA_MACHINE_READABLE_ACCESS_AUTHORIZATION" in unresolved
    assert "PRDOH_WASTEWATER_SITE_DENOMINATOR" in unresolved


def test_enumeration_evidence_file_exists_for_referencing_families():
    root = hazard_api.ROOT
    for family in _registry()["families"]:
        evidence = family.get("enumeration_evidence")
        if evidence:
            assert (root / evidence).is_file(), evidence
