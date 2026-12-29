"""Point-based watershed scope, exact receipts, and fail-closed access/identity."""
from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

from aguayluz import gis_workspace_watershed as ws
from aguayluz import hydro_inventory as hi


def polygon(name, west, east):
    return {"type": "Feature", "properties": {"id": name},
            "geometry": {"type": "Polygon", "coordinates": [[[west, 0], [east, 0], [east, 3], [west, 3], [west, 0]]]}}


IDS = {"HUC10:0000000001", "HUC10:0000000002"}
A, B = sorted(IDS)
INDEX = hi.PolygonIndex([polygon(A, 0, 2), polygon(B, 1, 3)])


def sample(**overrides):
    return {"feature_id": "public-a", "huc10": A[6:], "location_source": "usgs_nhd_flowlines", **overrides}


def summarize(rows, points, *, method="point_in_polygon", kind="hydro", boundary=None, inventory_kind=None, permit=None):
    return ws.summarize(
        source="test", method=method, kind=kind, rows=rows, points=points, index=INDEX, watershed_ids=IDS,
        inputs=[], boundary=boundary, inventory_kind=inventory_kind,
        allowed_record=permit or (lambda _: ws.Record("streams_canals", {"flow_type": "canal/ditch"}, "canal")),
    )


def test_overlap_closes_source_ledger_and_records_each_other_huc():
    result = summarize([sample(), sample(feature_id="public-b"), sample(feature_id="public-c")],
                       [(1.5, 1), (0.5, 1), (9, 9)])
    assert result["counts"]["in_two"] == result["counts"]["in_one"] == result["counts"]["in_none"] == 1
    assert result["ledger"]["source"] == result["ledger"]["accounted"] == 3
    alpha, beta = ws.answer_for([result], A)[0], ws.answer_for([result], B)[0]
    assert alpha["inside"]["count"] == 2 and beta["inside"]["count"] == 1
    assert alpha["inside"]["records"][0]["also_in"] == [B]
    assert beta["inside"]["records"][0]["also_in"] == [A]


def test_duplicate_missing_and_withheld_identities_never_leave_source():
    result = summarize([sample(feature_id="dupe"), sample(feature_id="dupe"), sample(feature_id=None),
                        sample(feature_id="blocked"), sample(feature_id="safe")], [(0.5, 1)] * 5,
                       permit=lambda r: None if r["feature_id"] == "blocked" else ws.Record("dams", {}, "dam"))
    answer = ws.answer_for([result], A)[0]
    assert result["counts"]["unresolved"] == 3 and result["counts"]["withheld"] == 1
    assert answer["inside"]["count"] == 1
    assert answer["inside"]["records"][0]["record_id"] == "safe"
    assert answer["inside"]["records"][0]["point_sha256"] == ws.point_binding((0.5, 1))
    assert "blocked" not in str(answer["inside"])
    assert result["ledger"]["delta"] == 0


def test_stale_or_conflicted_stored_placement_is_never_inside():
    good = SimpleNamespace(current=True, boundary=lambda _: {"state": "AGREES"})
    conflict = SimpleNamespace(current=True, boundary=lambda _: {"state": "DIFFERS_UNRESOLVED"})
    stale = SimpleNamespace(current=False, boundary=lambda _: {"state": "AGREES"})
    for check in (None, stale, conflict):
        result = summarize([sample()], [(0.5, 1)], method="stored_huc10", boundary=check)
        assert result["counts"]["unresolved"] == 1
        assert not result["by_watershed"]
    assert ws.answer_for([summarize([sample()], [(0.5, 1)], method="stored_huc10", boundary=stale)], A)[0]["inside"] is None
    assert summarize([sample(huc10=B[6:])], [(0.5, 1)], method="stored_huc10", boundary=good)["counts"]["unresolved"] == 1
    assert summarize([sample()], [(0.5, 1)], method="stored_huc10", boundary=good)["counts"]["in_one"] == 1


def test_point_on_shape_requires_the_existing_ingest_location_source():
    rows = [sample(feature_id="verified"), sample(feature_id="unverified", location_source="other")]
    result = summarize(rows, [(0.5, 1)] * 2, method="point_on_shape", inventory_kind="stream")
    assert result["counts"]["in_one"] == result["counts"]["unresolved"] == 1
    assert ws.answer_for([result], A)[0]["inside"]["records"][0]["record_id"] == "verified"


def test_approximate_alert_and_event_are_not_inside():
    alert = {"alert_id": "alert", "coord_confidence": "approximate"}
    result = summarize([alert], [(0.5, 1)], kind="alert")
    assert result["counts"]["undetermined"] == 1 and not result["by_watershed"]
    event = {"event_id": "event"}
    result = summarize([event], [(0.5, 1)], kind="event")
    assert result["counts"]["undetermined"] == 1 and not result["by_watershed"]


def test_access_inheritance_never_treats_blocked_or_unknown_as_public():
    config = {"layers": [
        {"layer_id": "active", "catalog_layer_id": "active", "sensitivity_class": "PUBLIC"},
        {"layer_id": "blocked", "catalog_layer_id": "blocked", "sensitivity_class": "PUBLIC"},
        {"layer_id": "missing", "catalog_layer_id": "missing", "sensitivity_class": "PUBLIC"},
        {"layer_id": "protected", "sensitivity_class": "SENSITIVE", "access_class": "PUBLIC"},
        {"layer_id": "local", "sensitivity_class": "PUBLIC", "access_class": "PUBLIC"},
    ]}
    catalog = {"layers": [
        {"layer_id": "active", "status": "active", "access_default": "PUBLIC"},
        {"layer_id": "blocked", "status": "blocked", "access_default": "PUBLIC"},
    ]}
    assert ws.public_layers(config, catalog) == {"active", "local"}


def test_shared_class_artifact_is_the_only_definition_and_unknown_is_not_zero():
    document = json.loads((Path(__file__).resolve().parents[1] / "config/gis_workspace_watershed_classes.json").read_text())
    ws.validate_classes(document)
    for layer, definition_id in document["layer_sets"].items():
        definition = document["sets"][definition_id]
        for item in definition["items"]:
            properties = {definition["field"]: item.get("value")} if definition["field"] else {}
            assert ws.class_id_of(document, layer, properties) == item["id"]
        if definition["fallback"]:
            assert ws.class_id_of(document, layer, {}) == definition["fallback"]["id"]
    source = summarize([sample()], [(0.5, 1)])
    assert ws.answer_for([source], A, document)[0]["inside"]["class_counts"] == {"streams_canals": {"canal": 1}}
    assert ws.answer_for([source], A)[0]["inside"]["class_counts"] is None
    assert ws.answer_for([source], B, document)[0]["inside"]["class_counts"] == {}


def test_a_further_value_of_a_class_is_classed_as_the_map_classes_it():
    """`also` in the shared file: the map reads it (registry/classes.js), so the server has to, or the two disagree."""
    document = json.loads((Path(__file__).resolve().parents[1] / "config/gis_workspace_watershed_classes.json").read_text())
    further = [(layer, document["sets"][name]["field"], item["id"], value)
               for layer, name in document["layer_sets"].items()
               for item in document["sets"][name]["items"] for value in item.get("also", [])]
    assert ("power_assets", "asset_subtype", "solar", "Generation (Solar+Battery)") in further
    for layer, field, class_id, value in further:
        assert ws.class_id_of(document, layer, {field: value}) == class_id
    assert ws.class_id_of(document, "power_assets", {"asset_subtype": "Generation (Fuel Oil/Gas)"}) == "fuel_oil_gas"

    def with_also(set_id, index, also):
        changed = json.loads(json.dumps(document))
        changed["sets"][set_id]["items"][index]["also"] = also
        return changed

    # A value that two classes claim, an empty list, and a set that the map does not read `also` of.
    prefix = next(name for name, definition in document["sets"].items() if definition["type"] == "prefix")
    for broken in (with_also("power_assets", 0, ["Generation (Solar+Battery)"]), with_also("power_assets", 0, []),
                   with_also("power_assets", 0, "Substation 2"), with_also(prefix, 0, ["x"])):
        try:
            ws.validate_classes(broken)
        except ValueError:
            continue
        raise AssertionError("A class file that the map and the server would read differently was accepted.")
