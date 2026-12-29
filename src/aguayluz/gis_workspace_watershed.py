"""Repository-local point-based watershed evidence: no geometry or access promotion.

Only permitted canonical identities and class inputs are returned, never coordinates
or raw source records. Unresolved placement, access or identity cannot enter inside.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from hashlib import sha256
from struct import pack
from typing import Any

from aguayluz import gis_workspace as gw
from aguayluz import hydro_inventory as hi
from aguayluz import hydro_watershed as hw

CONTRACT = "gis-workspace-watershed/1.0"
CLASS_CONTRACT = "aguayluz.gis-workspace-classes/1.0"
STATEMENT = ("Records are assigned by point, not by clipped area. A HUC10 is not a flow path, "
             "and being in the same watershed is never exposure.")
METHODS = {
    "point_in_polygon": "Not checked against the full-resolution boundary.",
    "point_on_shape": "Stored ingest point on the source shape; not checked against the full-resolution boundary.",
    "stored_huc10": "Original stored HUC10; full-resolution boundary check must be current and consistent.",
    "not_assigned": "No point-based watershed assignment is made for aquifers.",
}
# Four committed corpus sources and 18 inventory types (stream tiles are one type).
INVENTORY_TYPES = (
    "aquifer", "canal", "dam", "gauge", "intake", "pump_station", "reservoir", "spring",
    "stream", "tank", "treatment_plant", "wastewater_plant", "water_system", "waterbody",
    "watercourse", "waterfall", "well", "wetland",
)
INVENTORY_LAYER = {
    "canal": "streams_canals", "stream": "streams_canals", "dam": "dams",
    "gauge": "inventory_gauges", "spring": "springs", "wetland": "wetlands",
    "reservoir": "waterbodies", "waterbody": "waterbodies", "aquifer": "aquifers",
    "tank": "tanks", "pump_station": "pump_stations", "well": "wells", "intake": "intakes",
    "treatment_plant": "treatment_plants", "wastewater_plant": "wastewater_plants",
}
# A public asset catalogue label is not a release ruling for facility locations that
# may overlap an unresolved sensitive inventory layer (GIS-16).
FACILITY_SUBTYPES = frozenset({
    "waterworks", "pumping_station", "groundwater_well", "treatment", "intake_outfall",
    "wastewater_treatment",
})
PROTECTED_INVENTORY = frozenset({"tank", "pump_station", "well", "intake",
                                 "treatment_plant", "wastewater_plant", "water_system"})
SHAPE_SOURCE = {"stream": "usgs_nhd_flowlines", "canal": "usgs_nhd_flowlines", "wetland": "usfws_nwi"}
ID_FIELD = {"asset": "asset_id", "alert": "alert_id", "event": "event_id", "hydro": "feature_id"}
COUNT_KEYS = ("in_one", "in_two", "in_none", "undetermined", "no_location", "unresolved", "withheld")
# Only these public point layers have a single canonical source manifestation
# that the existing map manifest can reconcile. No facility or shape scope.
POINT_FILTER_LAYERS = frozenset({"power_assets", "water_monitoring_sites", "hazard_alerts",
                                 "other_alerts", "springs", "dams", "inventory_gauges"})


def point_binding(point: gw.Point) -> str:
    """Exact two binary64 coordinates, big endian; never send raw coordinates."""
    return sha256(pack(">dd", *point)).hexdigest()


@dataclass(frozen=True)
class Record:
    """A scoped identity and canonical class input, never a source row."""
    layer_id: str
    class_input: dict[str, Any]
    source_category: str


def public_layers(config: Mapping[str, Any], catalog: Mapping[str, Any]) -> set[str]:
    """Same access inheritance as the manifest; missing or unknown is not public."""
    entries = {r["layer_id"]: r for r in catalog.get("layers", [])}
    return {
        layer["layer_id"] for layer in config["layers"]
        if layer.get("sensitivity_class") == "PUBLIC"
        and (not layer.get("catalog_layer_id") or entries.get(layer["catalog_layer_id"], {}).get("status") == "active")
        and (entries.get(layer.get("catalog_layer_id"), {}).get("access_default")
             if layer.get("catalog_layer_id") else layer.get("access_class")) == "PUBLIC"
    }


def _value(record: Mapping[str, Any], field: str) -> Any:
    value = record.get(field)
    return value if isinstance(value, (str, int, float)) and not isinstance(value, bool) else None


def _explicitly_protected(row: Mapping[str, Any]) -> bool:
    return any(field in row and row[field] != "PUBLIC" for field in ("sensitivity_class", "access_class"))


def asset_records(config: Mapping[str, Any], allowed: set[str]) -> Callable[[Mapping[str, Any]], Record | None]:
    infrastructure = next(entry["asset_subtypes"] for entry in config["layers"] if entry["layer_id"] == "water_infrastructure")

    def permitted(row: Mapping[str, Any]) -> Record | None:
        layer = gw.asset_layer(row, infrastructure)
        if layer not in allowed or row.get("asset_subtype") in FACILITY_SUBTYPES or _explicitly_protected(row):
            return None
        field = "asset_type" if layer == "other_assets" else "asset_subtype"
        return Record(layer, {field: _value(row, field)}, layer)
    return permitted


def linked_records(kind: str, allowed: set[str], allowed_assets: set[str]) -> Callable[[Mapping[str, Any]], Record | None]:
    def permitted(row: Mapping[str, Any]) -> Record | None:
        layer = gw.alert_layer(row) if kind == "alert" else "service_events"
        links = row.get("linked_asset_ids") or []
        if (layer not in allowed or _explicitly_protected(row) or row.get("covert_flags")
                or (row.get("asset_id") and row["asset_id"] not in allowed_assets)
                or any(i not in allowed_assets for i in links)):
            return None
        if kind == "alert":
            return Record(layer, {"severity": _value(row, "severity")}, layer)
        # The renderer only uses this prefix. Never return the source ref itself.
        earthquake = str(row.get("source_ref", "")).startswith("USGS-EQ:")
        return Record(layer, {"source_ref": "USGS-EQ:" if earthquake else ""}, "earthquake" if earthquake else "other_event")
    return permitted


def inventory_records(kind: str, allowed: set[str]) -> Callable[[Mapping[str, Any]], Record | None]:
    def permitted(row: Mapping[str, Any]) -> Record | None:
        layer = INVENTORY_LAYER.get(kind)
        if kind == "waterbody" and row.get("location_source") == "usfws_nwi":
            layer = "ponds_lakes"
        # A named but unregistered inventory record is not an authorization to
        # create a new map identity or expose a new location by watershed.
        if (kind in PROTECTED_INVENTORY or layer not in allowed or _explicitly_protected(row)
                or set(row.get("sources") or []).intersection({"prasa_facilities", "repo_utility_assets"})):
            return None
        if kind in ("stream", "canal"):
            fields = {"flow_type": _value(row, "flow_type")}
        elif kind == "wetland":
            fields = {"wetland_type": _value(row, "wetland_type")}
        elif kind in ("waterbody", "reservoir"):
            fields = {"kind": kind}
        else:
            fields = {}
        return Record(layer, fields, kind)
    return permitted


def inventory_method(kind: str) -> str:
    return "not_assigned" if kind == "aquifer" else "point_on_shape" if kind in SHAPE_SOURCE else "stored_huc10"


def unavailable(source: str, method: str, kind: str, reason: str) -> dict[str, Any]:
    return {"source": source, "method": method, "record_type": kind, "status": "unavailable",
            "reason": reason, "boundary_scope": METHODS[method], "inputs": [], "counts": None, "ledger": None,
            "by_watershed": {}, "boundary_states": None, "placement_classes": None, "geometry_type": None}


def summarize(
    *, source: str, method: str, kind: str, rows: list[dict[str, Any]],
    points: Iterable[gw.Point | None], allowed_record: Callable[[Mapping[str, Any]], Record | None],
    index: hi.PolygonIndex, watershed_ids: set[str], inputs: list[dict[str, Any]],
    boundary: hw.BoundaryCheck | None = None, inventory_kind: str | None = None,
    seed_rows_excluded: int = 0, ambiguous_ids: frozenset[str] = frozenset(),
) -> dict[str, Any]:
    """Close arithmetic; point_on_shape is the committed ingest point, not a new centroid.

    Stale/missing or contradicted stored placements remain unresolved. We never
    promote them using the simplified index alone.
    """
    counts = Counter({k: 0 for k in COUNT_KEYS})
    reasons: Counter[str] = Counter()
    placement: Counter[str] = Counter()
    verdicts: Counter[str] = Counter()
    by_watershed: dict[str, list[dict[str, Any]]] = defaultdict(list)
    identities = Counter(row.get(ID_FIELD[kind]) for row in rows if isinstance(row.get(ID_FIELD[kind]), str))
    mona_approximate = 0
    for row, point in zip(rows, points, strict=True):
        rid = row.get(ID_FIELD[kind])
        # This specifically identifies the historical artificial-point false positive,
        # not locations of any source or linked facility; report only an aggregate.
        stand_in = gw.placement_of(row, kind) == gw.STAND_IN or (kind == "event" and gw.point_of(row) is None)
        if (kind == "alert" and stand_in and row.get("municipalities") == ["Mayagüez"] and point is not None
                and any(h.get("id") == "HUC10:2101000701" for h in index.containing(*point))):
            mona_approximate += 1
        if not isinstance(rid, str) or not rid.strip() or identities[rid] != 1 or rid in ambiguous_ids:
            counts["unresolved"] += 1
            reasons["missing_or_duplicate_identity"] += 1
            continue
        # Deny the row before interpreting its own location.
        record = allowed_record(row)
        if record is None:
            counts["withheld"] += 1
            reasons["access_or_sensitivity_not_cleared"] += 1
            continue
        if method == "not_assigned":
            counts["no_location" if point is None else "undetermined"] += 1
            reasons["not_assigned_by_method"] += 1
            continue
        if point is None:
            counts["no_location"] += 1
            placement["no_location"] += 1
            continue
        if stand_in:
            counts["undetermined"] += 1
            placement[gw.STAND_IN] += 1
            continue
        placement[gw.OWN_LOCATION] += 1
        if method == "point_on_shape" and row.get("location_source") != SHAPE_SOURCE.get(inventory_kind or ""):
            counts["unresolved"] += 1
            reasons["point_on_shape_provenance_unverified"] += 1
            continue
        hits = sorted({h["id"] for h in index.containing(*point) if h.get("id") in watershed_ids})
        state = None
        if method == "stored_huc10":
            if boundary is None or not boundary.current:
                counts["unresolved"] += 1
                reasons["boundary_check_missing_or_stale"] += 1
                verdicts[hw.NOT_CHECKED] += 1
                continue
            state = boundary.boundary(rid).get("state", hw.NOT_CHECKED)
            verdicts[state] += 1
            stored = row.get("huc10")
            stored_id = f"HUC10:{stored}" if stored else None
            if state == "OUTSIDE_BOTH" and not stored_id and not hits:
                counts["in_none"] += 1
                reasons["outside_both"] += 1
                continue
            if state == "FULL_ONLY":
                reasons["outside_only_simplified"] += 1
            if state not in ("AGREES", "AGREES_NEAR_BOUNDARY") or stored_id not in hits:
                counts["unresolved"] += 1
                reasons["boundary_disagreement_or_unconfirmed_stored_huc10"] += 1
                continue
        if not hits:
            counts["in_none"] += 1
            continue
        counts["in_two" if len(hits) > 1 else "in_one"] += 1
        if len(hits) > 2:
            reasons["overlap_more_than_two"] += 1
        for hit in hits:
            item = {"record_id": rid, "record_type": kind, "layer_id": record.layer_id,
                    "class_input": record.class_input, "source_category": record.source_category,
                    "also_in": [other for other in hits if other != hit]}
            if state is not None:
                item["boundary_state"] = state
            # Scope bindings are emitted only after identity, sensitivity and
            # location admission. A source point-on-shape is NOT a map point.
            if record.layer_id in POINT_FILTER_LAYERS and method in ("point_in_polygon", "stored_huc10"):
                item["point_sha256"] = point_binding(point)
            by_watershed[hit].append(item)
    ledger = hi.close_ledger(
        source_rows=len(rows), retained=counts["in_one"] + counts["in_two"],
        excluded={key: counts[key] for key in ("in_none", "no_location", "withheld")},
        unresolved=counts["undetermined"] + counts["unresolved"],
    )
    fully_withheld = (inventory_kind in PROTECTED_INVENTORY
                      or (inventory_kind is not None and inventory_kind not in INVENTORY_LAYER)
                      or (bool(rows) and counts["withheld"] == len(rows)))
    status = "withheld" if fully_withheld else "partial" if counts["withheld"] or counts["unresolved"] else "ready"
    if method == "not_assigned":
        status = "not_assigned"
    elif status != "withheld" and method == "stored_huc10" and (boundary is None or not boundary.current):
        status = "unresolved"
    return {
        "source": source, "method": method, "record_type": kind, "status": status,
        "boundary_scope": METHODS[method], "inputs": inputs, "counts": dict(counts), "ledger": ledger,
        "reason_counts": dict(reasons), "placement_classes": dict(placement),
        "geometry_type": "Point" if method in ("point_in_polygon", "stored_huc10") else
        ("LineString" if inventory_kind in ("stream", "canal") else "Polygon") if method == "point_on_shape" else None,
        "boundary_states": dict(verdicts) if method == "stored_huc10" and not fully_withheld else None,
        "boundary_current": boundary.current if method == "stored_huc10" and boundary is not None else None,
        "seed_rows_excluded_before_denominator": seed_rows_excluded,
        "mona_monito_approximate_alerts_excluded": mona_approximate if kind == "alert" else None,
        "by_watershed": dict(by_watershed),
    }


def _class_string(value: Any) -> str:
    """The string comparison used by the JS registry's static match/prefix sets."""
    if value is None:
        return "null"
    if isinstance(value, bool):
        return str(value).lower()
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def _class_values(item: Mapping[str, Any]) -> list[Any]:
    """The value a class stands for and its further values (`also`), in the order the JS registry reads them."""
    return [item["value"], *item.get("also", [])]


def validate_classes(document: Mapping[str, Any]) -> None:
    """Only the existing static match/prefix/single sets are used for this answer."""
    if document.get("contract_version") != CLASS_CONTRACT:
        raise ValueError("Unexpected watershed class registry version.")
    sets, layer_sets = document["sets"], document["layer_sets"]
    if not isinstance(sets, dict) or not isinstance(layer_sets, dict) or not sets or not layer_sets:
        raise ValueError("Missing static class definitions.")
    if set(layer_sets.values()) != set(sets):
        raise ValueError("Layer class references do not reconcile.")
    for definition in sets.values():
        kind, field, items = definition["type"], definition["field"], definition["items"]
        fallback = definition.get("fallback")
        if kind not in ("single", "match", "prefix") or not isinstance(items, list) or not items:
            raise ValueError("Unsupported or empty watershed class set.")
        ids = [item["id"] for item in items]
        if not all(isinstance(key, str) and key for key in ids) or len(set(ids)) != len(ids):
            raise ValueError("Invalid or duplicate class identity.")
        if kind == "single":
            if len(items) != 1 or field is not None or fallback is not None:
                raise ValueError("Invalid single class.")
        else:
            if (not isinstance(field, str) or not field or not isinstance(fallback, dict)
                    or not isinstance(fallback.get("id"), str) or not fallback["id"] or fallback["id"] in ids):
                raise ValueError("Missing class field or fallback.")
            # `also`: further values of a class, as in the JS registry. Only a match set reads them there.
            if any("also" in item and (kind != "match" or not isinstance(item["also"], list) or not item["also"])
                   for item in items):
                raise ValueError("Unsupported further class values.")
            values = [value for item in items for value in _class_values(item)]
            if any(not isinstance(v, (str, int, float)) or isinstance(v, bool) for v in values):
                raise ValueError("Unsupported class input.")
            if len({_class_string(v) for v in values}) != len(values):
                raise ValueError("Duplicate class values.")


def class_id_of(document: Mapping[str, Any], layer_id: str, properties: Mapping[str, Any]) -> str | None:
    """No second class table: map and API read the same source definitions."""
    key = document["layer_sets"].get(layer_id)
    definition = document["sets"].get(key)
    if definition is None:
        return None
    items, kind = definition["items"], definition["type"]
    if kind == "single":
        return items[0]["id"]
    value = properties.get(definition["field"])
    if kind == "match":
        wanted = _class_string(value)
        found = next((item["id"] for item in items if wanted in map(_class_string, _class_values(item))), None)
    else:
        text = "" if value is None else _class_string(value)
        found = next((item["id"] for item in items if text.startswith(_class_string(item["value"]))), None)
    return found or definition["fallback"]["id"]


def _classified(records: list[dict[str, Any]], classes: Mapping[str, Any] | None) -> dict[str, Any]:
    """Count scoped source-record classes; a missing registry is never a class zero."""
    rows = [{**row, "class_id": class_id_of(classes, row["layer_id"], row["class_input"]) if classes else None}
            for row in records]
    known = classes is not None and all(row["class_id"] is not None for row in rows)
    counts: dict[str, Counter] = defaultdict(Counter)
    if known:
        for row in rows:
            counts[row["layer_id"]][row["class_id"]] += 1
    return {
        "count": len(rows), "source_categories": dict(Counter(r["source_category"] for r in rows)),
        "class_status": "ready" if known else "unavailable",
        "class_counts": {layer: dict(values) for layer, values in counts.items()} if known else None,
        "records": rows,
    }


def answer_for(sources: Iterable[dict[str, Any]], watershed_id: str,
               classes: Mapping[str, Any] | None = None) -> list[dict[str, Any]]:
    """Return only the requested HUC's scoped result; no unapproved identities."""
    out = []
    for source in sources:
        records = source["by_watershed"].get(watershed_id, [])
        status = source["status"]
        inside = None if status in ("unavailable", "withheld", "not_assigned", "unresolved") else _classified(records, classes)
        out.append({**{k: v for k, v in source.items() if k != "by_watershed"}, "inside": inside})
    return out
