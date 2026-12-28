"""The GIS workspace library (aguayluz.gis_workspace) and config/gis_workspace_layers.json.

The server side, with the counts, is in tests/test_gis_workspace_api.py.
"""

from __future__ import annotations

import copy
import importlib.util
import json
import math
import re
from collections.abc import Callable
from functools import cache
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import pytest
import yaml

from aguayluz import gis_workspace as gw
from aguayluz.gis_catalog import build_gis_catalog

ROOT = Path(__file__).resolve().parents[1]


@cache
def _text(path: str) -> str:
    return (ROOT / path).read_text(encoding="utf-8")


def _json(path: str) -> Any:
    return json.loads(_text(path))


@cache
def _rows(path: str) -> list[dict[str, Any]]:
    return [json.loads(line) for line in _text(path).splitlines() if line.strip()]


CONFIG = _json("config/gis_workspace_layers.json")
LAYERS = {layer["layer_id"]: layer for layer in CONFIG["layers"]}
#: The layers, and what the municipios can be coloured by.
ITEMS = LAYERS | {f"municipio_status/{subject['subject_id']}": subject for subject in LAYERS["municipio_status"]["subjects"]}
CATALOG = build_gis_catalog(yaml.safe_load((ROOT / "config" / "gis_layer_catalog.yaml").read_text(encoding="utf-8")))

#: Layer -> group, subgroup and GIS catalog layer. The dashboard's registry follows the same table.
PLACES = {
    "municipios": ("administrative", None, "municipios"),
    "barrios": ("administrative", None, "barrios"),
    "municipio_status": ("administrative", None, None),
    "power_assets": ("power_assets", None, "power_assets"),
    "water_infrastructure": ("water_assets", "asset_file", "water_assets"),
    "water_monitoring_sites": ("water_assets", "asset_file", "water_assets"),
    "wastewater_assets": ("water_assets", "asset_file", "wastewater_assets"),
    "other_assets": ("operations", None, None),
    "service_events": ("operations", None, None),
    "hazard_alerts": ("operations", None, "alerts"),
    "other_alerts": ("operations", None, "alerts"),
    "river_gauges": ("hydromet", "observations", "river_gauges"),
    "drought_footprint": ("hydromet", "observations", None),
    "watersheds": ("hydrography", "surface_water", None),
    "waterbodies": ("hydrography", "surface_water", None),
    "streams_canals": ("hydrography", "surface_water", None),
    "ponds_lakes": ("hydrography", "surface_water", None),
    "aquifers": ("hydrography", "groundwater", None),
    "springs": ("hydrography", "groundwater", None),
    "wells": ("hydrography", "groundwater", None),
    "inventory_gauges": ("hydrography", "surface_water", None),
    "wetlands": ("ecology", None, None),
    "dams": ("water_assets", "inventory", None),
    "treatment_plants": ("water_assets", "inventory", None),
    "wastewater_plants": ("water_assets", "inventory", None),
    "pump_stations": ("water_assets", "inventory", None),
    "tanks": ("water_assets", "inventory", None),
    "intakes": ("water_assets", "inventory", None),
}

#: Mode -> layers that are on, layers that are off but part of it. The order is that of the mode menu.
MODES: dict[str, tuple[set[str], set[str]]] = {
    "overview": (
        {"municipios", "municipio_status", "power_assets", "water_infrastructure", "water_monitoring_sites",
         "wastewater_assets", "other_assets", "service_events"},
        {"barrios", "hazard_alerts", "other_alerts", "river_gauges"},
    ),
    "hydrology": (
        {"watersheds", "waterbodies", "streams_canals", "river_gauges"},
        {"aquifers", "wetlands", "ponds_lakes", "wells", "springs", "municipio_status", "drought_footprint"},
    ),
    "water_infrastructure": (
        {"water_infrastructure", "dams", "treatment_plants", "wastewater_plants", "pump_stations", "tanks", "watersheds"},
        {"water_monitoring_sites"},
    ),
    "energy": ({"power_assets", "municipios"}, set()),
    "hazards": (
        {"hazard_alerts", "river_gauges"},
        {"other_alerts", "municipio_status", "drought_footprint", "nws_radar", "nws_warnings"},
    ),
    "biodiversity": ({"wetlands", "waterbodies", "watersheds"}, {"ponds_lakes"}),
    "marine_coastal": ({"wetlands", "waterbodies"}, {"nws_warnings"}),
    "geology": ({"aquifers", "wells", "springs"}, set()),
    "terrain": ({"hillshade", "watersheds", "streams_canals"}, set()),
    "land_use": (set(), set()),
}


# --- The configuration ----------------------------------------------------------------------


def test_the_configuration_is_consistent_with_the_gis_catalog():
    gw.check_config(CONFIG, CATALOG)


def test_layers_have_the_agreed_ids_groups_and_catalog_layers():
    places = {i: (layer["group_id"], layer["subgroup"], layer["catalog_layer_id"]) for i, layer in LAYERS.items()}
    assert places == PLACES
    registry = {group["group_id"] for group in _json("config/master_gis_layer_registry.v1.json")["groups"]}
    # `context` holds tiles from other servers, which are not layers of the registry.
    assert {group["group_id"] for group in CONFIG["groups"]} <= registry | {"context"}


def test_modes_hold_the_agreed_layers():
    modes = {
        mode["mode_id"]: tuple({i for i, s in mode["layers"].items() if s["visible"] is on} for on in (True, False))
        for mode in CONFIG["modes"]
    }
    assert list(modes) == list(MODES)
    assert modes == MODES
    settings = {mode["mode_id"]: mode["layers"] for mode in CONFIG["modes"]}
    assert settings["overview"]["municipio_status"]["subject"] == "drought"
    assert settings["hydrology"]["municipio_status"]["subject"] == "rainfall"
    assert settings["marine_coastal"]["wetlands"]["filter"] == {"values": {"wetland_type": ["Estuarine and Marine Wetland"]}}
    assert [(m["mode_id"], m["reason"]) for m in CONFIG["modes"] if not m["selectable"]] == [
        ("land_use", "This repository holds no land use data.")
    ]


def _area_km2(geometry: dict[str, Any]) -> float:
    polygons = [geometry["coordinates"]] if geometry["type"] == "Polygon" else geometry["coordinates"]
    total = 0.0
    for rings in polygons:
        for sign, ring in zip([1, *[-1] * (len(rings) - 1)], rings, strict=True):
            twice = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:], strict=False))
            total += sign * abs(twice) / 2 * 111.32**2 * math.cos(math.radians(ring[0][1]))
    return total


def test_layers_are_listed_from_the_bottom_of_the_map_to_the_top():
    band = {"Polygon": 0, "LineString": 1, "Point": 2}
    bands = [band[layer["geometry_types"][0]] for layer in CONFIG["layers"]]
    assert bands == sorted(bands)
    assert CONFIG["layers"][-1]["layer_id"] == "hazard_alerts"

    def mean_area(paths: list[str], field: str = "", value: str = "") -> float:
        shapes = [shape for path in paths for shape in _json(path)["features"]]
        areas = [_area_km2(s["geometry"]) for s in shapes if not field or s["properties"][field] == value]
        return sum(areas) / len(areas)

    tiles = [path.relative_to(ROOT).as_posix() for path in (ROOT / "data" / "geo" / "wetlands").glob("*.geojson")]
    sizes = {
        "watersheds": mean_area(["data/geo/pr_watersheds.geojson"], "level", "huc10"),
        "municipios": mean_area(["data/geo/pr_municipios.geojson"]),
        "aquifers": mean_area(["data/geo/pr_aquifers.geojson"], "disposition", "RETAINED"),
        "barrios": mean_area(["data/geo/pr_barrios.geojson"]),
        "wetlands": mean_area(tiles, "kind", "wetland"),
        "waterbodies": mean_area(["data/geo/pr_waterbodies.geojson"]),
        "ponds_lakes": mean_area(tiles, "kind", "waterbody"),
    }
    assert [i for i in LAYERS if i in sizes] == sorted(sizes, key=sizes.__getitem__, reverse=True)


def _written_values() -> list[tuple[str, dict[str, Any], list[dict[str, Any]]]]:
    """Every hand-written value of a layer, a subject or a context source, with the evidence given for it."""
    names = ("source_authority", "source_url", "license", "refresh_policy", "access_class", "sensitivity_class", "evidence_class",
             "horizontal_accuracy_m", "resolution", "record_limit", "host", "attribution", "terms_url")
    items = [(layer["layer_id"], layer) for layer in CONFIG["layers"]]
    items += [(f"{i}/{s['subject_id']}", s) for i, layer in items for s in layer.get("subjects", [])]
    items += [(source["context_id"], source) for source in CONFIG["context_sources"]]
    found = []
    for item_id, item in items:
        values = {name: item[name] for name in names if name in item}
        for side in item.get("placement", {}).values():
            values.update({name: value for name, value in (side or {}).items() if value != gw.UNKNOWN})
        # Null and UNKNOWN say that there is no evidence; RESTRICTED is the value for that case.
        found.append((item_id, {k: v for k, v in values.items() if v not in (None, gw.UNKNOWN, "RESTRICTED")}, item["evidence"]))
    return found


def test_every_written_value_has_evidence_in_this_repository():
    for item_id, values, evidence in _written_values():
        assert all((ROOT / item["path"]).is_file() and item["fields"] and item["note"] for item in evidence), item_id
        missing = set(values) - {name for item in evidence for name in item["fields"]}
        assert not missing, (item_id, missing)


def test_addresses_and_licences_are_copied_from_their_evidence():
    literal = {"source_url", "license", "host", "attribution", "terms_url"}
    checked = 0
    for item_id, values, evidence in _written_values():
        for name in literal & set(values):
            texts = [(ROOT / item["path"]).read_text(encoding="utf-8") for item in evidence if name in item["fields"]]
            assert any(values[name].lower() in text.lower() for text in texts), (item_id, name)
            checked += 1
    assert checked


# What makes a layer public.


def test_a_public_layer_cites_its_source_and_not_this_server():
    """That this server answers without a key says nothing about the source."""
    for item_id, _, evidence in _written_values():
        for item in evidence:
            if {"access_class", "sensitivity_class"}.intersection(item["fields"]):
                assert not item["path"].startswith(("server/", "dashboard/", "desktop/")), (item_id, item["path"])


def _cited_for_access(layer_id: str) -> set[str]:
    return {item["path"] for item in LAYERS[layer_id]["evidence"] if "access_class" in item["fields"]}


@cache
def _plans() -> dict[str, list[tuple[str, str]]]:
    """The plans of scripts/refresh.py: label and script of each step."""
    spec = importlib.util.spec_from_file_location("refresh", ROOT / "scripts" / "refresh.py")
    assert spec and spec.loader
    refresh = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(refresh)
    return {plan: [(label, command[0]) for label, command, _ in steps] for plan, steps in refresh.PLANS.items()}


def _words(text: str) -> set[str]:
    return set(re.findall(r"\w+", text))


def test_service_events_name_and_cite_every_source_that_a_plan_fetches():
    names = [_words(name) for name in re.split("[;/]", LAYERS["service_events"]["source_authority"])]
    steps = {step for plan in _plans().values() for step in plan if step[0].endswith(("→ service_events", "→ aee_incidents"))}
    assert steps
    for label, script in steps:
        assert script in _cited_for_access("service_events"), label
        assert any(name <= _words(label) for name in names), label


INVENTORY = "config/hydro_inventory_sources.v1.json"
SOURCES = {source["source_key"]: source for part in ("static_sources", "live_sources") for source in _json(INVENTORY)[part]}


def _inventory_sources(layer_id: str) -> set[str]:
    files = [item["path"] for item in LAYERS[layer_id]["evidence"] if item["path"].startswith("data/hydro/features_")]
    return {key for file in files for record in _rows(file) for key in record["sources"]}


def test_an_inventory_source_without_a_public_address_needs_evidence_of_its_own():
    unproven = {
        layer_id for layer_id in LAYERS for key in _inventory_sources(layer_id)
        if not (SOURCES[key].get("url") or SOURCES[key].get("source_url") or "").startswith("https://")
    }
    assert "intakes" in unproven
    for layer_id in unproven:
        assert _cited_for_access(layer_id) - {INVENTORY}, layer_id


def test_intakes_that_only_the_asset_file_knows_are_rows_the_catalog_already_serves():
    own = {r["feature_id"].rsplit(":", 1)[1] for r in _rows("data/hydro/features_intake.jsonl") if r["sources"] == ["repo_utility_assets"]}
    assert own and own <= {row["asset_id"] for row in _rows("data/utility_assets.jsonl") if row["asset_type"] == "water"}
    assert next(entry["access_default"] for entry in CATALOG["layers"] if entry["layer_id"] == "water_assets") == "PUBLIC"


def _records_from(source: str) -> set[str]:
    """The layers with a record that this source gave its place."""
    return {
        layer_id
        for layer_id, layer in LAYERS.items()
        for item in layer["evidence"]
        if item["path"].startswith("data/hydro/features_")
        and any(record["location_source"] == source for record in _rows(item["path"]))
    }


def test_a_layer_is_as_sensitive_as_it_is_closed():
    """Nothing here is called sensitive although everyone sees it, or shown to everyone although it is sensitive.

    One source is both, and the owner has to decide about it: HORNE LLP published the places of PRASA's
    facilities for everyone, and the USGS keeps the same kind of places back because of restrictions. Every
    layer with a place from that source says so, and no other layer does.
    """
    access = {entry["layer_id"]: entry["access_default"] for entry in CATALOG["layers"]}
    undecided = {
        layer_id
        for layer_id, layer in LAYERS.items()
        if layer["sensitivity_class"] != (layer.get("access_class") or access[layer["catalog_layer_id"]])
    }
    assert undecided == _records_from("prasa_facilities") and undecided
    assert "restrictions (sensitivity concern)" in " ".join(_text("docs/PRASA_PRODUCTION_OSINT_LEDGER_2026-11-14.md").split())
    for layer_id in undecided:
        layer = LAYERS[layer_id]
        assert (layer["access_class"], layer["sensitivity_class"]) == ("PUBLIC", "SENSITIVE"), layer_id
        assert "HORNE LLP" in layer["source_authority"], layer_id
        (why,) = [item for item in layer["evidence"] if "sensitivity_class" in item["fields"]]
        assert why["path"] == "docs/PRASA_PRODUCTION_OSINT_LEDGER_2026-11-14.md", layer_id


# Whether the written values are true.


def test_values_taken_from_the_hydromet_sources_are_the_same_there():
    sources = {source["source_id"]: source for source in _json("config/hydromet_sources.v1.json")["sources"]}
    rainfall = next(s for s in LAYERS["municipio_status"]["subjects"] if s["subject_id"] == "rainfall")
    for item in (LAYERS["river_gauges"], rainfall):
        source = sources[item["dataset_id"]]
        assert item["source_authority"] == source["authority"]
        assert item["license"] == source["license"]


def test_inventory_layers_name_the_authority_of_every_source_in_their_records():
    config = _json("config/hydro_inventory_sources.v1.json")
    authorities = {s["source_key"]: s["authority"] for part in ("static_sources", "live_sources") for s in config[part]}
    checked = set()
    for layer_id, layer in LAYERS.items():
        for item in layer["evidence"]:
            if item["path"].startswith("data/hydro/features_"):
                checked.add(layer_id)
                lines = (ROOT / item["path"]).read_text(encoding="utf-8").splitlines()
                for authority in {authorities[key] for line in lines for key in json.loads(line)["sources"]}:
                    assert all(word in layer["source_authority"] for word in authority.split("_")), (layer_id, authority)
    assert checked == {i for i, layer in LAYERS.items() if layer["dataset_id"] == config["inventory_id"]} - {"aquifers"}


def test_power_assets_name_the_publishers_of_their_records():
    """These rows are written by hand, so no refresh brings in another publisher."""
    lines = (ROOT / "data" / "utility_assets.jsonl").read_text(encoding="utf-8").splitlines()
    rows = [json.loads(line) for line in lines]
    publishers = {row["source_ref"].split()[0] for row in rows if row["asset_type"] == "power"}
    named = LAYERS["power_assets"]["source_authority"]
    assert publishers and all(publisher in named for publisher in publishers), publishers
    assert len(named.split(";")) == len(publishers)


def test_asset_layers_name_the_publishers_of_their_records():
    """Each script always begins its source_ref with the same name, so a refresh brings in no other publisher."""
    for row in _rows("data/utility_assets.jsonl"):
        layer_id, ref = gw.asset_layer(row, LAYERS["water_infrastructure"]["asset_subtypes"]), row["source_ref"]
        if ref.endswith("(OSM)"):
            publisher = "OpenStreetMap"
        elif re.fullmatch(r"\S+\.(csv|geojson)", ref):
            publisher = "publisher is not recorded"
        else:
            publisher = ref.split()[0]
        assert publisher in LAYERS[layer_id]["source_authority"], (layer_id, ref)


def test_outlines_name_the_publisher_of_their_shapes():
    drawn = {layer_id for layer_id, layer in LAYERS.items() if layer["dataset_id"] in SOURCES}
    assert drawn == {"watersheds", "waterbodies", "streams_canals", "wetlands", "ponds_lakes"}
    for layer_id in drawn:
        layer = LAYERS[layer_id]
        assert _words(SOURCES[layer["dataset_id"]]["authority"].replace("_", " ")) <= _words(layer["source_authority"]), layer_id
    asked = re.findall(r"https://\S+", _text("scripts/build_pr_geo_boundaries.py"))
    assert {urlsplit(address).hostname for address in asked} == {"www2.census.gov"}
    for layer_id in ("municipios", "barrios", "municipio_status"):
        assert "Census Bureau" in LAYERS[layer_id]["source_authority"], layer_id
    for item_id in ("drought_footprint", "municipio_status/drought"):
        assert f'"authority": "{ITEMS[item_id]["source_authority"]}"' in _text("scripts/ingest_drought_usdm_footprint.py"), item_id


#: Module of the alert rules -> the agencies whose records it turns into alerts. NWPS is a service of the NWS.
ALERT_RULES = {
    "water_alerts": {"EPA", "USGS", "NOAA"}, "alert_promotion/seismic": {"USGS"}, "alert_promotion/weather": {"NWS"},
    "alert_promotion/nhc": {"NHC"}, "alert_promotion/osha": {"OSHA"}, "alert_promotion/neon": {"NEON"},
    "alert_promotion/drought": {"USDM", "NOAA"}, "alert_promotion/hydromet": {"NWS"}, "alert_promotion/outdoor": {"NWS"},
    "alert_promotion/river_rise": {"USGS"},
}


def test_alert_layers_name_the_agencies_whose_records_the_rules_read():
    package = ROOT / "src" / "aguayluz"
    modules = {f"alert_promotion/{path.stem}" for path in (package / "alert_promotion").glob("*.py")} - {"alert_promotion/__init__"}
    assert modules | {"water_alerts"} == set(ALERT_RULES)
    for layer_id in ("hazard_alerts", "other_alerts"):
        agencies = LAYERS[layer_id]["source_authority"].partition("(")[2]
        assert _words(agencies) == set().union(*ALERT_RULES.values()), layer_id


#: Layer or subject -> the script that writes most of its records, and what that script calls the file.
#: All other layers come from the hydrologic inventory.
WRITTEN_BY = {
    "municipios": ("build_pr_geo_boundaries", "pr_municipios.geojson"),
    "barrios": ("build_pr_geo_boundaries", "pr_barrios.geojson"),
    "drought_footprint": ("ingest_drought_usdm_footprint", "drought_usdm_footprint.json"),
    "water_infrastructure": ("import_local_hydro_assets", "utility_assets.jsonl"),
    "water_monitoring_sites": ("ingest_usgs_water_quality", "utility_assets.jsonl"),
    "wastewater_assets": ("ingest_water", "utility_assets.jsonl"),
    "power_assets": ("ingest_power", "utility_assets.jsonl"),
    "service_events": ("ingest_nws_alerts", "service_events.jsonl"),
    "river_gauges": ("ingest_nwps_gauges", "gauge_state"),
    "hazard_alerts": ("build_alerts", "alert_events.jsonl"),
    "other_alerts": ("build_alerts", "alert_events.jsonl"),
    "municipio_status/drought": ("ingest_drought_usdm", "drought_conditions.jsonl"),
    "municipio_status/event_density": ("ingest_nws_alerts", "service_events.jsonl"),
    "municipio_status/rainfall": ("ingest_stage_iv_pr", "hydromet"),
}


def test_the_refresh_policy_is_how_often_a_plan_runs_the_script():
    # The most frequent plan counts. "fast" runs every 15 minutes, and HOURLY is the nearest value there is.
    policies = {
        script: policy for plan, policy in (("weekly", "WEEKLY"), ("daily", "DAILY"), ("fast", "HOURLY")) for _, script in _plans()[plan]
    }
    for item_id, (script, file) in WRITTEN_BY.items():
        assert file in _text(f"scripts/{script}.py"), item_id
        assert ITEMS[item_id]["refresh_policy"] == policies.get(f"scripts/{script}.py", "MANUAL"), item_id

    inventory = {path.relative_to(ROOT).as_posix() for path in (ROOT / "scripts").glob("*_hydro_*.py")}
    assert "scripts/build_hydro_inventory.py" in inventory
    assert not inventory.intersection(policies)
    # The colours follow the chosen subject; nobody knows who writes other assets, since there are none.
    nobody = {"municipio_status", "other_assets"}
    for item_id in set(ITEMS) - set(WRITTEN_BY):
        assert ITEMS[item_id]["refresh_policy"] == (None if item_id in nobody else "MANUAL"), item_id


def test_a_resolution_repeats_the_numbers_of_its_evidence():
    simplified = set()
    for item_id, item in ITEMS.items():
        texts = [_text(evidence["path"]) for evidence in item["evidence"] if "resolution" in evidence["fields"]]
        for number in re.findall(r"\d+\.\d+|\d+k", item["resolution"] or ""):
            assert any(number in text for text in texts), (item_id, number)
        for evidence in item["evidence"]:
            if "resolution" in evidence["fields"] and evidence["path"].endswith("receipt.json"):
                tolerance = _json(evidence["path"])["simplification"]["tolerance_deg"]
            elif "resolution" in evidence["fields"] and evidence["path"] == "scripts/build_pr_geo_boundaries.py":
                tolerance = re.search(r'"--tolerance".*default=([\d.]+)', _text(evidence["path"]))[1]
            else:
                continue
            assert f"simplified with a tolerance of {tolerance} degrees" in item["resolution"], item_id
            simplified.add(item_id)
    outlines = {layer_id for layer_id, layer in LAYERS.items() if layer["geometry_types"] != ["Point"]}
    # The drought map is shown as it is published. The colours have one value per municipio, however its outline is drawn.
    assert simplified == outlines - {"drought_footprint", "municipio_status"}


def test_results_are_called_computed_and_records_that_wait_for_a_review_unresolved():
    computed = {item_id for item_id, item in ITEMS.items() if item["evidence_class"] == "COMPUTED"}
    assert computed == {"hazard_alerts", "other_alerts", *(item_id for item_id in ITEMS if item_id.startswith("municipio_status"))}
    rows = _rows("data/utility_assets.jsonl")
    for layer_id in (layer_id for layer_id, layer in LAYERS.items() if layer["dataset_id"] == "utility_assets"):
        mine = [row for row in rows if gw.asset_layer(row, LAYERS["water_infrastructure"]["asset_subtypes"]) == layer_id]
        reviewed = sum(row["review_status"] == "accepted" for row in mine)
        assert LAYERS[layer_id]["evidence_class"] == ("OBSERVED" if 2 * reviewed > len(mine) else "UNRESOLVED"), layer_id


def test_no_place_is_called_more_exact_than_its_source_says():
    for layer_id, layer in LAYERS.items():
        own, stand_in = layer["placement"]["own_location"], layer["placement"]["stand_in"]
        # The records do not say how their places were measured.
        assert own["coordinate_method"] not in ("EXACT", "SURVEYED"), layer_id
        assert own["coordinate_confidence"] == gw.UNKNOWN, layer_id
        if stand_in is not None:
            assert stand_in["coordinate_method"] in ("DERIVED_CENTROID", "DERIVED_AVERAGE", "LINKED_ASSET", "GEOCODED_LOCALITY"), layer_id
            assert stand_in["coordinate_confidence"] == "LOW", layer_id


def test_dataset_ids_are_identifiers_this_repository_already_has():
    """The identifier in use, or the name of the data file: the rule in docs/GIS_VIEWER_API.md."""
    inventory = _json("config/hydro_inventory_sources.v1.json")
    known = {inventory["inventory_id"], *(s["source_key"] for part in ("static_sources", "live_sources") for s in inventory[part])}
    known |= {source["source_id"] for source in _json("config/hydromet_sources.v1.json")["sources"]}
    known |= set(_json("federation.json")["source_truth"]["real_data_sources"])
    for item in [*CONFIG["layers"], *LAYERS["municipio_status"]["subjects"]]:
        if item["dataset_id"] not in known:
            texts = [(ROOT / e["path"]).read_text(encoding="utf-8") for e in item["evidence"] if e["path"].startswith("scripts/")]
            assert any(f"{item['dataset_id']}.json" in text for text in texts), item["dataset_id"]


def test_allowed_values_are_those_of_the_federation():
    layer = _json("schemas/federation_spatial_layer_v1.schema.json")["properties"]
    feature = _json("schemas/federation_spatial_feature_v1.schema.json")["properties"]
    planes = _json("config/master_gis_layer_registry.v1.json")["evidence_planes"]
    assert {name: list(values) for name, values in gw.ALLOWED_VALUES.items()} == {
        "refresh_policy": layer["refresh_policy"]["enum"],
        "access_class": layer["access_class"]["enum"],
        "sensitivity_class": layer["sensitivity_class"]["enum"],
        "coordinate_method": feature["coordinate_method"]["enum"],
        "coordinate_confidence": layer["coordinate_confidence"]["enum"],
        "evidence_class": planes,
        "geometry_types": layer["geometry_types"]["items"]["enum"],
    }
    assert gw.IDENTITY_SEMANTICS in layer["identity_semantics"]["enum"]
    assert gw.CERTIFICATION_STATE in layer["certification_state"]["enum"]


def _in(config: dict[str, Any], layer_id: str) -> dict[str, Any]:
    return next(layer for layer in config["layers"] if layer["layer_id"] == layer_id)


@pytest.mark.parametrize(("change", "fault"), [
    (lambda c: c.update(schema_version="aguayluz.gis-workspace-layers/2.0"), "schema_version is not"),
    (lambda c: _in(c, "wells").update(layer_id="Wells!"), "'Wells!' is not a valid id"),
    (lambda c: c["layers"].append(_in(c, "wells")), "wells is listed twice"),
    (lambda c: c["context_sources"][0].update(context_id="wells"), "wells is listed twice"),
    (lambda c: _in(c, "wells").update(group_id="space"), "wells has an unknown group or subgroup"),
    (lambda c: _in(c, "wells").update(subgroup="asset_file"), "wells has an unknown group or subgroup"),
    (lambda c: _in(c, "wells").update(group_id=None), "wells has no group"),
    (lambda c: _in(c, "wells").update(catalog_layer_id="no_such_layer"), "names the unknown catalog layer no_such_layer"),
    (lambda c: _in(c, "wells").update(layer_id="cave_karst"), "cave_karst is blocked in the GIS catalog"),
    (lambda c: _in(c, "wells").update(catalog_layer_id="cave_karst"), "wells is blocked in the GIS catalog"),
    (lambda c: _in(c, "wells").pop("access_class"), "wells has no access_class"),
    (lambda c: _in(c, "barrios").update(access_class="PUBLIC"), "barrios repeats the access class"),
    (lambda c: _in(c, "wells").update(refresh_policy="EVERY_15_MINUTES"), "refresh_policy 'EVERY_15_MINUTES' is not an allowed value"),
    (lambda c: _in(c, "wells")["placement"]["own_location"].update(coordinate_method="GUESSED"), "coordinate_method 'GUESSED'"),
    (lambda c: _in(c, "wells").update(geometry_types=["Circle"]), "geometry_types 'Circle'"),
    (lambda c: _in(c, "municipio_status")["subjects"][0].update(evidence_class="MODELLED"), "municipio_status/drought: evidence_class"),
    (lambda c: c["modes"][0]["layers"].update(no_such_layer={"visible": True}), "overview names the unknown layer no_such_layer"),
    (lambda c: c["modes"][0]["layers"]["municipio_status"].update(subject="heat"), "overview names an unknown subject"),
    (lambda c: c["modes"][1].update(mode_id="overview"), "mode overview is listed twice"),
    (lambda c: c["modes"][-1].pop("reason"), "mode land_use cannot be selected"),
    (lambda c: c["modes"][-1]["layers"].update(wells={"visible": True}), "mode land_use cannot be selected"),
])
def test_a_faulty_configuration_is_refused(change: Callable[[dict[str, Any]], Any], fault: str):
    config = copy.deepcopy(CONFIG)
    change(config)
    with pytest.raises(gw.WorkspaceConfigError, match=fault):
        gw.check_config(config, CATALOG)


def test_all_faults_are_reported_in_one_run():
    config = copy.deepcopy(CONFIG)
    _in(config, "wells")["group_id"] = None
    config["modes"][0]["layers"]["no_such_layer"] = {"visible": True}
    with pytest.raises(gw.WorkspaceConfigError, match="wells has no group.*no_such_layer"):
        gw.check_config(config, CATALOG)


# --- Placement and points ----------------------------------------------------------------------


@pytest.mark.parametrize("case", CONFIG["placement_cases"], ids=lambda c: f"{c['record_type']}-{c['expected']}")
def test_placement_of_a_record(case: dict[str, Any]):
    assert gw.placement_of(case["record"], case["record_type"]) == case["expected"]


def test_the_placement_cases_cover_every_record_type_and_both_answers():
    seen = {(case["record_type"], case["expected"]) for case in CONFIG["placement_cases"]}
    always_own = {(kind, "own_location") for kind in ("gauge", "municipio", "barrio", "hydro")}
    assert seen == always_own | {(kind, side) for kind in ("asset", "alert", "event") for side in ("own_location", "stand_in")}


@pytest.mark.parametrize(("record", "expected"), [
    ({"lon": -66.1, "lat": 18.4}, (-66.1, 18.4)),
    ({"lon": -66, "lat": 18}, (-66, 18)),
    ({"lon": None, "lat": None}, None),
    ({"lat": 18.4}, None),
    ({"lon": "-66.1", "lat": "18.4"}, None),
    ({"lon": True, "lat": 18.4}, None),
    ({"lon": math.nan, "lat": 18.4}, None),
])
def test_only_two_finite_numbers_are_a_point(record: dict[str, Any], expected: tuple[float, float] | None):
    assert gw.point_of(record) == expected


def test_events_are_placed_by_the_three_rules_of_the_map_in_their_order():
    assets = [
        {"asset_id": "A1", "municipality": "Ponce", "lon": -66.6, "lat": 18.0},
        {"asset_id": "A2", "municipality": "Ponce", "lon": -66.4, "lat": 18.2},
        {"asset_id": "A3", "municipality": "Ponce", "lon": None, "lat": None},
    ]
    events = [
        {"lon": -67.0, "lat": 18.3, "linked_asset_ids": ["A1"], "municipality": "Ponce"},
        {"linked_asset_ids": ["gone", "A3", "A2"], "municipality": "Ponce"},
        {"lon": None, "lat": None, "linked_asset_ids": None, "municipality": "Ponce"},
        {"linked_asset_ids": [], "municipality": "Culebra"},
    ]
    own, linked, average, nowhere = gw.event_points(events, assets)
    assert own == (-67.0, 18.3)
    assert linked == (-66.4, 18.2)
    assert average == pytest.approx((-66.5, 18.1))
    assert nowhere is None


@pytest.mark.parametrize(("geometry", "expected"), [
    ({"type": "Polygon", "coordinates": [[[0, 0], [4, 0], [4, 3], [0, 0]], [[1, 1], [2, 1], [2, 2], [1, 1]]]}, ("Polygon", [0, 0, 4, 3])),
    ({"type": "MultiPolygon", "coordinates": [[[[0, 0], [1, 0], [1, 1], [0, 0]]], [[[5, 5], [6, 5], [6, 7], [5, 5]]]]},
     ("MultiPolygon", [0, 0, 6, 7])),
    ({"type": "LineString", "coordinates": [[-1, 2, 30], [3, -4, 31]]}, ("LineString", [-1, -4, 3, 2])),
    ({"type": "Point", "coordinates": [7, 8]}, ("Point", [7, 8, 7, 8])),
    ({"type": "Polygon", "coordinates": []}, None),
    ({"type": "Polygon", "coordinates": [[[0, 0], [math.inf, 0], [4, 3], [0, 0]]]}, None),
    ({"type": "Point", "coordinates": [7, math.nan]}, None),
    ({"type": "GeometryCollection", "geometries": []}, None),
    (None, None),
])
def test_extent_of_a_shape(geometry: Any, expected: Any):
    assert gw.shape_extent(geometry) == expected


def test_a_shape_leads_to_its_record_by_the_first_prefix_that_fits():
    rules = LAYERS["waterbodies"]["shape_records"]["prefixes"]
    assert gw.shape_record_id(12, {"kind": "reservoir"}, rules) == "RESERVOIR:NHD:12"
    assert gw.shape_record_id("12", {"kind": "lake"}, rules) == "WATERBODY:NHD:12"
    with pytest.raises(gw.WorkspaceConfigError):
        gw.shape_record_id(12, {"kind": "lake"}, rules[:1])


# --- Dates --------------------------------------------------------------------------------------


def test_a_time_range_keeps_the_dates_as_the_data_writes_them():
    values = ["2026-10-21T09:00:00-04:00", None, "not a date", 20261020, "2026-10-20T00:00:00Z", "2026-10-22"]
    assert gw.time_range(values) == {"from": "2026-10-20T00:00:00Z", "to": "2026-10-22"}


def test_a_date_without_a_time_is_a_day_in_puerto_rico_not_midnight_utc():
    # 2026-10-22 starts there at 04:00 UTC, so 03:00 UTC still belongs to the day before.
    assert gw.time_range(["2026-10-22", "2026-10-22T03:00:00Z"]) == {"from": "2026-10-22T03:00:00Z", "to": "2026-10-22"}


def test_a_time_without_a_zone_is_utc():
    values = ["2026-10-22T03:00:00Z", "2026-10-22T03:30:00", "2026-10-22T04:00:00Z"]
    assert gw.time_range(values) == {"from": values[0], "to": values[2]}
    assert gw.time_range(values[:2]) == {"from": values[0], "to": values[1]}


def test_the_year_one_of_a_gauge_without_a_reading_is_no_date():
    assert gw.time_range(["0001-01-01T00:00:00Z", "2026-12-23T19:00:00Z"]) == dict.fromkeys(("from", "to"), "2026-12-23T19:00:00Z")
    assert gw.time_range(["0001-01-01T00:00:00Z", ""]) is None


# --- The manifest document -----------------------------------------------------------------------


def _manifest(readings: dict[str, gw.LayerReading] | None = None, catalog: dict[str, Any] = CATALOG) -> dict[str, Any]:
    return gw.build_manifest(CONFIG, catalog, readings or {})


def _layer(manifest: dict[str, Any], layer_id: str) -> dict[str, Any]:
    return next(layer for layer in manifest["layers"] if layer["layer_id"] == layer_id)


NUMBERS = ("feature_count", "located_count", "bbox")


def test_missing_data_and_empty_data_are_two_states():
    manifest = _manifest({"wells": gw.LayerReading(paths=["data/a.jsonl"]), "springs": gw.LayerReading(reason="data/b.jsonl is missing.")})
    empty, missing = _layer(manifest, "wells"), _layer(manifest, "springs")

    assert (empty["data_available"], empty["unavailable_reason"]) == (True, None)
    assert [empty[name] for name in NUMBERS] == [0, 0, None]
    assert empty["placement_counts"] == {"own_location": 0, "stand_in": 0}
    assert "bbox" in empty["contract_gaps"] and "feature_count" not in empty["contract_gaps"]

    assert (missing["data_available"], missing["unavailable_reason"]) == (False, "data/b.jsonl is missing.")
    assert [missing[name] for name in NUMBERS] == [None, None, None]
    assert missing["placement_counts"] == {"own_location": None, "stand_in": None}
    assert {*NUMBERS, "placement_counts"} <= set(missing["contract_gaps"])


def test_numbers_of_a_failed_reading_are_not_shown():
    reading = gw.LayerReading(reason="It broke half way.")
    reading.add({}, "hydro", ("Point", [1, 2, 1, 2]))
    layer = _layer(_manifest({"wells": reading}), "wells")
    assert [layer[name] for name in NUMBERS] == [None, None, None]


def test_a_layer_nobody_reads_is_unavailable():
    manifest = _manifest()
    assert not any(layer["data_available"] for layer in manifest["layers"])
    assert all(layer["unavailable_reason"] for layer in manifest["layers"])
    assert not any(subject["data_available"] for subject in _layer(manifest, "municipio_status")["subjects"])


@pytest.mark.parametrize(("own", "stand_in", "method"), [
    (3, 1, "SOURCE_REPORTED"), (2, 2, "DERIVED_AVERAGE"), (1, 3, "DERIVED_AVERAGE"), (0, 0, "SOURCE_REPORTED"),
])
def test_the_coordinate_method_is_that_of_the_larger_part(own: int, stand_in: int, method: str):
    reading = gw.LayerReading(records=own + stand_in, own_location=own, stand_in=stand_in)
    layer = _layer(_manifest({"service_events": reading}), "service_events")
    assert layer["coordinate_method"] == method
    assert layer["coordinate_confidence"] == ("LOW" if method == "DERIVED_AVERAGE" else "UNKNOWN")


def test_the_kind_of_a_file_is_told_by_its_place():
    paths = ["data/a.jsonl", "data/hydro/a_receipt.json", "src/aguayluz/a.py", "server/backend/a.py", "dashboard/src/a.jsx"]
    kinds = {i["path"]: i["kind"] for i in _layer(_manifest({"wells": gw.LayerReading(paths=paths)}), "wells")["provenance"]}
    assert [kinds[path] for path in paths] == ["data", "receipt", "code", "code", "code"]
    assert (kinds["config/hydro_inventory_sources.v1.json"], kinds["docs/HYDRO_FEATURE_INVENTORY.md"]) == ("config", "document")


def test_a_layer_without_a_known_access_class_is_neither_public_nor_exportable():
    catalog = copy.deepcopy(CATALOG)
    entry = next(entry for entry in catalog["layers"] if entry["layer_id"] == "barrios")
    entry.update(access_default=None, exportable=False)
    layer = _layer(_manifest(catalog=catalog), "barrios")
    assert (layer["access_class"], layer["exportable"]) == ("RESTRICTED", False)
    # Without a catalog entry nothing allows an export, whatever the access class says.
    assert (_layer(_manifest(), "wells")["access_class"], _layer(_manifest(), "wells")["exportable"]) == ("PUBLIC", False)


def test_the_fields_this_document_never_fills_are_named():
    layer = _json("schemas/federation_spatial_layer_v1.schema.json")["required"]
    registry = _json("config/master_gis_layer_registry.v1.json")["required_atomic_layer_fields"]
    renamed = {"manifestation_sha256": "source_manifestation_sha256", "geometry_type": "geometry_types"}
    manifest = _manifest()
    given = {*manifest["layers"][0], "contract_version"}
    assert set(manifest["contract_gaps"]) == {renamed.get(name, name) for name in [*layer, *registry]} - given


def test_counts_of_a_reading():
    reading = gw.LayerReading()
    reading.add({"coord_confidence": "exact"}, "alert", ("Point", [1, 2, 1, 2]))
    reading.add({"coord_confidence": "approximate"}, "alert", ("Point", [-1, 5, -1, 5]))
    reading.add({"coord_confidence": "exact"}, "alert", None)
    assert (reading.records, reading.own_location, reading.stand_in) == (3, 1, 1)
    assert reading.bbox == [-1, 2, 1, 5]
    reading.leave_out(0, "Nothing was left out, so nothing is said.")
    reading.leave_out(4, "Placeholders.")
    assert reading.left_out == [{"count": 4, "reason": "Placeholders."}]
    for no_time in (None, 5, "soon", {}, math.inf, "0001-01-01T00:00:00Z"):
        reading.refreshed(no_time, "data/no_time_receipt.json")
        assert (reading.last_refresh, reading.paths) == (None, [])
    reading.refreshed("2026-12-23T07:04:39Z", "data/receipt.json")
    assert (reading.last_refresh, reading.paths) == ("2026-12-23T07:04:39Z", ["data/receipt.json"])


# --- Saved view settings --------------------------------------------------------------------------

SETTINGS = {
    "version": 1, "mode": "hydrology", "overrides": {"hydrology": {"layers": {"wells": {"opacity": 0.5}}}},
    "camera": {"center": [-66.45, 18.2], "zoom": 8.4, "bearing": 0, "pitch": 0}, "customGroups": [{"id": "a", "name": "Mis capas: ríos"}],
}


def _body(preferences: Any = None, **envelope: Any) -> bytes:
    document = {"contract_version": gw.CONTRACT_PREFERENCES, "preferences": SETTINGS if preferences is None else preferences}
    return json.dumps(document | envelope).encode()


def _nested(levels: int) -> list[Any]:
    value: list[Any] = []
    for _ in range(levels - 1):
        value = [value]
    return value


def test_settings_survive_being_stored():
    text = gw.preferences_document(gw.parse_preferences(_body()), "2026-12-23T12:00:00.000Z")
    assert gw.stored_preferences(text.encode("utf-8")) == (SETTINGS, "2026-12-23T12:00:00.000Z")


def test_the_accepted_keys_are_the_parts_of_the_state_that_are_kept():
    kept = {"version", "mode", "overrides", "filters", "time", "camera", "panels", "docks", "rail", "favourites", "customGroups",
            "presets", "views"}
    assert set(gw.PREFERENCE_KEYS) == kept
    settings = {**dict.fromkeys(kept, {}), "version": 1}
    assert gw.parse_preferences(_body(settings)) == settings
    for left_out in ("selection", "group", "mapOnly", "statuses"):
        with pytest.raises(gw.PreferencesError):
            gw.parse_preferences(_body({**settings, left_out: {}}))


def test_settings_may_be_eight_levels_deep():
    # The settings object is the first level.
    assert gw.parse_preferences(_body({"version": 1, "filters": _nested(7)}))
    with pytest.raises(gw.PreferencesError, match="8 levels"):
        gw.parse_preferences(_body({"version": 1, "filters": _nested(8)}))


MARK = "Quebrada-Honda-4711"
REFUSED = {
    "empty": b"",
    "text": MARK.encode(),
    "cut off": f'{{"{MARK}": '.encode(),
    "not UTF-8": f'"{MARK}'.encode() + b'\xff"',
    "a list": json.dumps([MARK]).encode(),
    "no contract version": json.dumps({"preferences": {"version": 1, "mode": MARK}}).encode(),
    "another contract": _body(contract_version=f"{MARK}/1.0"),
    "a key beside the settings": _body(**{MARK: 1}),
    "settings are a list": _body([MARK]),
    "no version": _body({"mode": MARK}),
    "a later version": _body({"version": 2, "mode": MARK}),
    "version as text": _body({"version": "1", "mode": MARK}),
    "version as 1.0": _body({"version": 1.0, "mode": MARK}),
    "version as true": _body({"version": True, "mode": MARK}),
    "an unknown key": _body({"version": 1, MARK: 1}),
    "NaN": _body({"version": 1, "mode": MARK, "camera": {"zoom": math.nan}}),
    "Infinity": _body({"version": 1, "mode": MARK, "camera": {"zoom": math.inf}}),
    "-Infinity": _body({"version": 1, "mode": MARK, "camera": {"zoom": -math.inf}}),
    "a number too large": _body({"version": 1, "mode": MARK, "camera": {"zoom": 7}}).replace(b"7}", b"1e999}"),
    "a whole number too large": _body({"version": 1, "mode": MARK, "camera": {"zoom": 7}}).replace(b"7}", b"1" + b"0" * 400 + b"}"),
    "a whole number without end": _body({"version": 1, "mode": MARK, "camera": {"zoom": 7}}).replace(b"7}", b"-" + b"9" * 9000 + b"}"),
    "half a character": _body({"version": 1, "mode": f"{MARK} \ud800"}),
    "nested too deeply": _body({"version": 1, "mode": MARK, "filters": _nested(9)}),
    "nested without end": b'{"preferences": ' + b"[" * 100_000,
}


@pytest.mark.parametrize("name", REFUSED)
def test_other_documents_are_refused_and_the_message_repeats_nothing(name: str):
    with pytest.raises(gw.PreferencesError) as refusal:
        gw.parse_preferences(REFUSED[name])
    assert str(refusal.value) and MARK not in str(refusal.value)


def test_a_save_says_what_it_is_based_on_or_nothing():
    assert gw.parse_save(_body()) == (SETTINGS, gw.ANY_SAVED)
    assert gw.parse_save(_body(based_on=None)) == (SETTINGS, None)
    assert gw.parse_save(_body(based_on="2026-12-23T12:00:00.000Z")) == (SETTINGS, "2026-12-23T12:00:00.000Z")
    for wrong in (5, True, [], {}):
        with pytest.raises(gw.PreferencesError, match="based_on"):
            gw.parse_save(_body(based_on=wrong))


@pytest.mark.parametrize("name", REFUSED)
def test_a_save_is_refused_like_any_other_document(name: str):
    with pytest.raises(gw.PreferencesError) as refusal:
        gw.parse_save(REFUSED[name])
    assert str(refusal.value) and MARK not in str(refusal.value)


def test_a_reader_of_the_settings_alone_takes_no_other_key():
    with pytest.raises(gw.PreferencesError):
        gw.parse_preferences(_body(based_on=None))


def test_a_stored_file_needs_its_time():
    with pytest.raises(gw.PreferencesError):
        gw.stored_preferences(_body())
    with pytest.raises(gw.PreferencesError):
        gw.stored_preferences(_body(saved_at=5))
