"""The GIS workspace: its layer manifest and the rules for the saved view settings.

Pure: no web framework, no files, no globals that change. ``config/gis_workspace_layers.json``
holds what a person wrote about each layer. ``server/backend/gis_workspace_api.py`` reads the
data the map is drawn from and hands over what it found as a ``LayerReading`` per layer. This
module checks the first and joins the two into the ``gis-workspace-manifest/1.0`` document.

The document is this repository's own. It borrows field names and allowed values from
``schemas/federation_spatial_layer_v1.schema.json`` and ``config/master_gis_layer_registry.v1.json``
and claims to satisfy neither: what it leaves out is named in ``contract_gaps``.
See docs/GIS_VIEWER_API.md, "GIS workspace".
"""

from __future__ import annotations

import json
import math
import re
from collections.abc import Collection, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any

from aguayluz.gis_catalog import PRODUCER_REPO

CONFIG_SCHEMA = "aguayluz.gis-workspace-layers/1.0"
CONTRACT_MANIFEST = "gis-workspace-manifest/1.0"
CONTRACT_PREFERENCES = "aguayluz.gis-workspace-preferences/1.0"

CRS = "EPSG:4326"
IDENTITY_SEMANTICS = "CANDIDATE_NOT_IDENTITY"
CERTIFICATION_STATE = "OPEN"
UNKNOWN = "UNKNOWN"
OWN_LOCATION = "own_location"
STAND_IN = "stand_in"

#: The federation's allowed values; tests compare them with the schema and the registry.
ALLOWED_VALUES: dict[str, tuple[str, ...]] = {
    "refresh_policy": ("STATIC", "ON_CHANGE", "HOURLY", "DAILY", "WEEKLY", "MONTHLY", "ANNUAL", "MANUAL"),
    "access_class": ("PUBLIC", "AUTHENTICATED", "RESTRICTED", "ADMIN"),
    "sensitivity_class": ("PUBLIC", "INTERNAL", "SENSITIVE", "RESTRICTED"),
    "coordinate_method": (
        "EXACT", "SURVEYED", "AUTHORITATIVE", "SOURCE_REPORTED", "GEOCODED_ROOFTOP", "GEOCODED_PARCEL",
        "GEOCODED_STREET", "GEOCODED_LOCALITY", "LINKED_ASSET", "DERIVED_CENTROID", "DERIVED_AVERAGE",
        "INTERPOLATED", "INFERRED", UNKNOWN,
    ),
    "coordinate_confidence": ("HIGH", "MEDIUM", "LOW", UNKNOWN),
    "evidence_class": ("OBSERVED", "COMPUTED", "HYPOTHETICAL", "UNRESOLVED"),
    "geometry_types": (
        "Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon", "Raster", "Trajectory4D",
    ),
}

#: Fields the two borrowed vocabularies ask of a layer and this document never fills.
UNFILLED_FIELDS = (
    "domain", "logical_sha256", "status", "source_record_id", "coverage_scope",
    "valid_from", "valid_to", "retrieved_at_utc", "render_style", "interaction_contract",
)

_ID = re.compile(r"[a-z0-9_]+")
#: Not facts about the layer's data, so they are neither gaps nor counted in ``field_shares``.
_NOT_SHARED = ("unavailable_reason", "left_out", "contract_gaps")
#: The asset subtype that stands for a whole municipio (scripts/ingest_drought_usdm.py).
_DROUGHT_AREA = "drought_monitoring_area"
#: Puerto Rico keeps UTC-4 all year. A date without a time is a day there, never midnight UTC.
_PUERTO_RICO = timezone(timedelta(hours=-4))

Point = tuple[float, float]
#: Geometry type and bounding box (west, south, east, north) of something the map draws.
Extent = tuple[str, list[float]]


class WorkspaceConfigError(ValueError):
    """``config/gis_workspace_layers.json`` contradicts itself or the GIS catalog."""


@dataclass
class LayerReading:
    """What the server found for one layer.

    ``reason`` is set when the data is missing or could not be read: the layer then has no
    numbers at all. Data that was read and holds nothing has no reason and counts 0.
    """

    paths: list[str] = field(default_factory=list)
    reason: str | None = None
    records: int = 0
    own_location: int = 0
    stand_in: int = 0
    bbox: list[float] | None = None
    geometry_types: set[str] = field(default_factory=set)
    temporal_extent: dict[str, str] | None = None
    last_refresh: str | None = None
    sha256: str | None = None
    left_out: list[dict[str, Any]] = field(default_factory=list)
    #: Drawn shapes, for a layer whose records can have several.
    shape_count: int | None = None
    #: Shape id -> record id where the prefix rule of the config does not lead to the record.
    exceptions: dict[str, str | None] | None = None
    #: The values a layer can be coloured by, each with data of its own (``municipio_status``).
    subjects: dict[str, LayerReading] = field(default_factory=dict)

    def add(self, record: Mapping[str, Any], record_type: str | None, extent: Extent | None) -> None:
        """Count a record, and how it is placed; ``extent`` is None when the map cannot draw it."""
        self.records += 1
        if extent is None:
            return
        if placement_of(record, record_type) == STAND_IN:
            self.stand_in += 1
        else:
            self.own_location += 1
        self.widen(extent)

    def widen(self, extent: Extent) -> None:
        """Take something the map draws into the extent of the layer."""
        geometry_type, box = extent
        self.geometry_types.add(geometry_type)
        held = self.bbox or box
        self.bbox = [min(held[0], box[0]), min(held[1], box[1]), max(held[2], box[2]), max(held[3], box[3])]

    def refreshed(self, moment: Any, receipt: str) -> None:
        """When the data was last fetched, and the file that says so. What cannot be read as a time is not shown as one."""
        if _moment(moment) is not None:
            self.last_refresh = moment
            self.paths = [*self.paths, receipt]

    def leave_out(self, count: int, reason: str) -> None:
        """Say how many entries of the same data the counts do not include, and why."""
        if count:
            self.left_out.append({"count": count, "reason": reason})


# --- Which layer a record belongs to, and where it is drawn -------------------------------


def asset_layer(asset: Mapping[str, Any], infrastructure: Collection[str]) -> str:
    """The one workspace layer an asset belongs to; ``infrastructure`` lists the water subtypes that are built things."""
    kind = asset.get("asset_type")
    if kind == "water":
        return "water_infrastructure" if asset.get("asset_subtype") in infrastructure else "water_monitoring_sites"
    return {"power": "power_assets", "wastewater": "wastewater_assets"}.get(str(kind), "other_assets")


def alert_layer(alert: Mapping[str, Any]) -> str:
    return "hazard_alerts" if alert.get("event_type") == "hazard" else "other_alerts"


def is_placeholder_alert(alert: Mapping[str, Any]) -> bool:
    """An example row, not an alert: the rule scripts/federation_export.py uses for ``synthetic``."""
    return str(alert.get("source_ref", "")).startswith("seed://")


def placement_of(record: Mapping[str, Any], record_type: str | None) -> str:
    """Whether a located record is drawn at its own place or at a point that stands in for it.

    A stand-in only says "somewhere in this municipio" or "near this asset": an alert without an
    exact place, an event without coordinates of its own, the drought area of a municipio. The
    same cases test the client's rule: ``placement_cases`` in config/gis_workspace_layers.json.
    """
    if record_type == "asset":
        own = record.get("asset_subtype") != _DROUGHT_AREA
    elif record_type == "alert":
        own = record.get("coord_confidence") == "exact"
    elif record_type == "event":
        # The first test is for a feature the client has already placed: it says how.
        own = record.get("coordinate_source") == "direct_event_coordinates" or point_of(record) is not None
    else:
        own = True
    return OWN_LOCATION if own else STAND_IN


def point_of(record: Mapping[str, Any], lon: str = "lon", lat: str = "lat") -> Point | None:
    """The record's own coordinates, or None. A null is no coordinate; it is not 0."""
    x: Any = record.get(lon)
    y: Any = record.get(lat)
    for value in (x, y):
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
            return None
    return x, y


def point_extent(point: Point | None) -> Extent | None:
    return None if point is None else ("Point", [*point, *point])


def event_points(events: Iterable[Mapping[str, Any]], assets: Iterable[Mapping[str, Any]]) -> Iterator[Point | None]:
    """Where the map draws each event, or None: its own point, a linked asset, the municipality's average.

    The three rules of ``placeEvents`` in dashboard/src/components/gis-workspace/data/eventFeatures.js, in
    the same order, so that the manifest counts what the map can show.
    """
    by_asset: dict[Any, Point] = {}
    members: dict[Any, list[Point]] = {}
    for asset in assets:
        point = point_of(asset)
        if point is not None:
            by_asset[asset.get("asset_id")] = point
            if asset.get("municipality"):
                members.setdefault(asset["municipality"], []).append(point)
    averages = {
        name: (sum(p[0] for p in points) / len(points), sum(p[1] for p in points) / len(points))
        for name, points in members.items()
    }
    for event in events:
        linked = next((by_asset[i] for i in event.get("linked_asset_ids") or [] if i in by_asset), None)
        yield point_of(event) or linked or averages.get(event.get("municipality"))


def shape_extent(geometry: Any) -> Extent | None:
    """The extent of a GeoJSON geometry, or None when the map cannot draw it: no coordinates, or one that is not finite."""
    if not isinstance(geometry, Mapping):
        return None
    xs: list[float] = []
    ys: list[float] = []
    stack = [geometry.get("coordinates")]
    while stack:
        item = stack.pop()
        if not isinstance(item, list) or not item:
            continue
        if isinstance(item[0], (int, float)):
            xs.append(item[0])
            ys.append(item[1])
        elif isinstance(item[0], list) and item[0] and isinstance(item[0][0], (int, float)):
            xs.extend(p[0] for p in item)
            ys.extend(p[1] for p in item)
        else:
            stack.extend(item)
    if not xs or not all(map(math.isfinite, (*xs, *ys))):
        return None
    return str(geometry.get("type")), [min(xs), min(ys), max(xs), max(ys)]


def shape_record_id(shape_id: Any, properties: Mapping[str, Any], prefixes: Iterable[Mapping[str, Any]]) -> str:
    """The inventory record a shape belongs to, by the first prefix whose condition holds."""
    for rule in prefixes:
        when = rule.get("when")
        if when is None or properties.get(when["field"]) == when["value"]:
            return f"{rule['prefix']}{shape_id}"
    raise WorkspaceConfigError("a shape matches no prefix rule")


# --- Dates --------------------------------------------------------------------------------


def _moment(value: Any) -> datetime | None:
    text = value.strip() if isinstance(value, str) else ""
    # NWPS writes year 1 for a gauge without a reading.
    if not text or text.startswith("0001-"):
        return None
    if text[-1] in "Zz":
        text = f"{text[:-1]}+00:00"
    try:
        moment = datetime.fromisoformat(text)
    except ValueError:
        return None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=_PUERTO_RICO if len(text) == 10 else timezone.utc)
    return moment


def time_range(values: Iterable[Any]) -> dict[str, str] | None:
    """First and last of these times exactly as the data writes them, or None when none can be read."""
    first: tuple[datetime, str] | None = None
    last: tuple[datetime, str] | None = None
    for value in values:
        moment = _moment(value)
        if moment is None:
            continue
        if first is None or moment < first[0]:
            first = (moment, value)
        if last is None or moment > last[0]:
            last = (moment, value)
    return None if first is None or last is None else {"from": first[1], "to": last[1]}


# --- The hand-written configuration ---------------------------------------------------------


def check_config(config: Mapping[str, Any], catalog: Mapping[str, Any]) -> None:
    """Raise ``WorkspaceConfigError`` with every fault found, so that one run shows them all."""
    faults: list[str] = []
    if config.get("schema_version") != CONFIG_SCHEMA:
        faults.append(f"schema_version is not {CONFIG_SCHEMA}")
    entries = {entry["layer_id"]: entry for entry in catalog.get("layers") or []}
    blocked = {layer_id for layer_id, entry in entries.items() if entry.get("status") == "blocked"}
    groups = {group["group_id"]: group["subgroups"] for group in config["groups"]}
    sources = [(source["context_id"], source) for source in config["context_sources"]]
    layers = [(layer["layer_id"], layer) for layer in config["layers"]]

    seen: set[str] = set()
    for item_id, item in layers + sources:
        if not _ID.fullmatch(item_id):
            faults.append(f"{item_id!r} is not a valid id")
        if item_id in seen:
            faults.append(f"{item_id} is listed twice")
        seen.add(item_id)
        group = item.get("group_id")
        if group is not None and (group not in groups or item.get("subgroup") not in (None, *groups[group])):
            faults.append(f"{item_id} has an unknown group or subgroup")

    for layer_id, layer in layers:
        catalog_id = layer["catalog_layer_id"]
        if layer.get("group_id") is None:
            faults.append(f"{layer_id} has no group")
        if layer_id in blocked or catalog_id in blocked:
            faults.append(f"{layer_id} is blocked in the GIS catalog and must not be shown")
        if catalog_id is None:
            if "access_class" not in layer:
                faults.append(f"{layer_id} has no access_class and no catalog entry to take it from")
        elif catalog_id not in entries:
            faults.append(f"{layer_id} names the unknown catalog layer {catalog_id}")
        elif "access_class" in layer:
            faults.append(f"{layer_id} repeats the access class of its catalog entry")
        faults += [f"{layer_id}: {fault}" for fault in _value_faults(layer)]
        for subject in layer.get("subjects") or []:
            faults += [f"{layer_id}/{subject['subject_id']}: {fault}" for fault in _value_faults(subject)]

    subjects = {layer_id: [s["subject_id"] for s in layer.get("subjects") or []] for layer_id, layer in layers}
    modes: set[str] = set()
    for mode in config["modes"]:
        mode_id = mode["mode_id"]
        if mode_id in modes:
            faults.append(f"mode {mode_id} is listed twice")
        modes.add(mode_id)
        if not mode["selectable"] and (mode["layers"] or not mode.get("reason")):
            faults.append(f"mode {mode_id} cannot be selected, so it needs a reason and no layers")
        for item_id, settings in mode["layers"].items():
            if item_id not in seen:
                faults.append(f"mode {mode_id} names the unknown layer {item_id}")
            elif settings.get("subject") not in (None, *subjects.get(item_id, ())):
                faults.append(f"mode {mode_id} names an unknown subject of {item_id}")
    if faults:
        raise WorkspaceConfigError("; ".join(faults))


def _value_faults(item: Mapping[str, Any]) -> list[str]:
    """Values outside the federation's lists; null means "not known" and is always allowed."""
    given = [(name, item[name]) for name in ALLOWED_VALUES if name in item and name != "geometry_types"]
    given += [("geometry_types", kind) for kind in item.get("geometry_types", ())]
    for side in (item.get("placement") or {}).values():
        given += list((side or {}).items())
    return [f"{name} {value!r} is not an allowed value" for name, value in given
            if value is not None and value not in ALLOWED_VALUES[name]]


# --- The manifest ----------------------------------------------------------------------------

_UNREAD = LayerReading(reason="This server has no reader for this data.")


def build_manifest(
    config: Mapping[str, Any], catalog: Mapping[str, Any], readings: Mapping[str, LayerReading]
) -> dict[str, Any]:
    """The ``gis-workspace-manifest/1.0`` document: layers in draw order, the lowest first."""
    entries = {entry["layer_id"]: entry for entry in catalog.get("layers") or []}
    modes = config["modes"]
    layers = [
        _layer_document(entry, entries.get(entry["catalog_layer_id"]), modes, readings.get(entry["layer_id"], _UNREAD))
        for entry in config["layers"]
    ]
    shared = [name for name in layers[0] if name not in _NOT_SHARED and all(name in layer for layer in layers)]
    return {
        "contract_version": CONTRACT_MANIFEST,
        "producer_repo": PRODUCER_REPO,
        "certification_state": CERTIFICATION_STATE,
        "layers": layers,
        "context_sources": [_context_document(source, modes) for source in config["context_sources"]],
        "modes": [{"mode_id": m["mode_id"], "selectable": m["selectable"], "reason": m.get("reason")} for m in modes],
        "field_shares": {
            name: {"filled": sum(name not in layer["contract_gaps"] for layer in layers), "total": len(layers)}
            for name in shared
        },
        "contract_gaps": list(UNFILLED_FIELDS),
    }


def _layer_document(
    entry: Mapping[str, Any],
    catalog_entry: Mapping[str, Any] | None,
    modes: Sequence[Mapping[str, Any]],
    reading: LayerReading,
) -> dict[str, Any]:
    read = reading.reason is None
    # One word has to describe a layer whose records are placed in two ways: it is the way of the
    # larger part, and of the stand-ins on a tie. placement_counts gives both parts.
    side = STAND_IN if reading.stand_in and reading.stand_in >= reading.own_location else OWN_LOCATION
    placed = entry["placement"][side] or entry["placement"][OWN_LOCATION]
    access = catalog_entry["access_default"] if catalog_entry else entry["access_class"]
    document: dict[str, Any] = {
        "layer_id": entry["layer_id"],
        "layer_version": entry["layer_version"],
        "group_id": entry["group_id"],
        "dataset_id": entry["dataset_id"],
        "catalog_layer_id": entry["catalog_layer_id"],
        "title": entry["title"],
        "source_authority": entry["source_authority"],
        "source_url": entry["source_url"],
        "provenance": _provenance(reading.paths, entry["evidence"]),
        "producer_repo": PRODUCER_REPO,
        "identity_semantics": IDENTITY_SEMANTICS,
        "geometry_types": sorted(reading.geometry_types) or list(entry["geometry_types"]),
        "crs": CRS,
        "bbox": reading.bbox if read else None,
        "feature_count": reading.records if read else None,
        "located_count": reading.own_location + reading.stand_in if read else None,
        "placement_counts": {
            OWN_LOCATION: reading.own_location if read else None,
            STAND_IN: reading.stand_in if read else None,
        },
        "left_out": reading.left_out,
        "temporal_extent": reading.temporal_extent,
        "last_refresh": reading.last_refresh,
        "refresh_policy": entry["refresh_policy"],
        "data_available": read,
        "unavailable_reason": reading.reason,
        # Every layer is read from local files; what needs the network is a context source.
        "requires_network": False,
        "sensitivity_class": entry["sensitivity_class"],
        "access_class": access or "RESTRICTED",
        "exportable": bool(catalog_entry and catalog_entry["exportable"]),
        "evidence_class": entry["evidence_class"],
        "coordinate_method": placed["coordinate_method"],
        "coordinate_confidence": placed["coordinate_confidence"],
        "horizontal_accuracy_m": entry["horizontal_accuracy_m"],
        "resolution": entry["resolution"],
        "license": entry["license"],
        "source_manifestation_sha256": reading.sha256,
        "applicable_modes": _modes_with(entry["layer_id"], modes),
        "certification_state": CERTIFICATION_STATE,
    }
    if "record_limit" in entry:
        document["record_limit"] = entry["record_limit"]
    if reading.shape_count is not None:
        document["shape_count"] = reading.shape_count
    if "shape_records" in entry:
        document["shape_records"] = {**entry["shape_records"], "exceptions": reading.exceptions}
    if "subjects" in entry:
        document["subjects"] = [
            _subject_document(subject, reading.subjects.get(subject["subject_id"], _UNREAD)) for subject in entry["subjects"]
        ]
    document["contract_gaps"] = _gaps(document)
    if catalog_entry and catalog_entry.get("precision_field") and catalog_entry.get("precision_max_zoom") is None:
        # The catalog says the place can be approximate but not up to which zoom it may be trusted.
        document["contract_gaps"].append("precision_max_zoom")
    return document


def _subject_document(entry: Mapping[str, Any], reading: LayerReading) -> dict[str, Any]:
    """One subject of ``municipio_status``. ``reading.records`` counts the municipios with a value."""
    read = reading.reason is None
    document: dict[str, Any] = {
        "subject_id": entry["subject_id"],
        "title": entry["title"],
        "dataset_id": entry["dataset_id"],
        "source_authority": entry["source_authority"],
        "source_url": entry["source_url"],
        "provenance": _provenance(reading.paths, entry["evidence"]),
        "data_available": read,
        "unavailable_reason": reading.reason,
        "municipio_count": reading.records if read else None,
        "left_out": reading.left_out,
        "temporal_extent": reading.temporal_extent,
        "last_refresh": reading.last_refresh,
        "refresh_policy": entry["refresh_policy"],
        "evidence_class": entry["evidence_class"],
        "resolution": entry["resolution"],
        "license": entry["license"],
    }
    document["contract_gaps"] = _gaps(document)
    return document


def _context_document(source: Mapping[str, Any], modes: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    document: dict[str, Any] = {name: source[name] for name in ("context_id", "title", "host", "attribution", "terms_url")}
    # A basemap lies under every mode, so no mode has to list it.
    document["applicable_modes"] = (
        [mode["mode_id"] for mode in modes if mode["selectable"]]
        if source["role"] == "basemap" else _modes_with(source["context_id"], modes)
    )
    document["contract_gaps"] = _gaps(document)
    return document


def _modes_with(item_id: str, modes: Iterable[Mapping[str, Any]]) -> list[str]:
    return [mode["mode_id"] for mode in modes if item_id in mode["layers"]]


def _gaps(document: Mapping[str, Any]) -> list[str]:
    return [name for name, value in document.items() if name not in _NOT_SHARED and _not_known(value)]


def _not_known(value: Any) -> bool:
    """Null, UNKNOWN, or an object that holds one of them."""
    if isinstance(value, dict):
        return any(_not_known(item) for item in value.values())
    return value is None or value == UNKNOWN


def _provenance(paths: Iterable[str], evidence: Iterable[Mapping[str, Any]]) -> list[dict[str, str]]:
    """The data files first, then the files that support the hand-written values; each file once."""
    unique = dict.fromkeys([*paths, *(item["path"] for item in evidence)])
    return [{"path": path, "kind": _kind(path)} for path in unique]


def _kind(path: str) -> str:
    folder, _, name = path.partition("/")
    if folder == "data":
        return "receipt" if "receipt" in name else "data"
    return {
        "config": "config", "federation.json": "config", "schemas": "schema", "scripts": "script", "docs": "document",
    }.get(folder, "code")


# --- Saved view settings -----------------------------------------------------------------------

PREFERENCES_VERSION = 1
MAX_PREFERENCES_BYTES = 256 * 1024
#: Levels of objects and lists, the settings object itself being the first.
MAX_PREFERENCES_DEPTH = 8
#: What a person's layout and view choices consist of; anything else has no business in the file.
PREFERENCE_KEYS = frozenset({
    "version", "mode", "overrides", "filters", "time", "camera", "panels", "docks", "rail",
    "favourites", "customGroups", "presets", "views",
})


class PreferencesError(ValueError):
    """The settings cannot be accepted. The message never repeats any part of them."""


def parse_preferences(body: bytes) -> dict[str, Any]:
    """The settings in a request body, checked, or ``PreferencesError``."""
    return _checked_document(body, {"contract_version", "preferences"})["preferences"]


#: The key of a request body that names the stored settings a save was worked out from.
BASED_ON = "based_on"


class _Whatever:
    def __repr__(self) -> str:
        return "ANY_SAVED"


#: In place of a ``saved_at``: the save does not depend on what is stored.
ANY_SAVED: Any = _Whatever()


def parse_save(body: bytes) -> tuple[dict[str, Any], Any]:
    """Settings to save and what they are based on, checked, or ``PreferencesError``.

    The second value is the ``saved_at`` the sender read before it worked out these settings, None when it found
    nothing stored, and ``ANY_SAVED`` when the body does not say. Two windows that read the same file would otherwise
    each put back what they read, and the later one would take away what the earlier one added.
    """
    document = _checked_document(body, {"contract_version", "preferences"}, {BASED_ON})
    based_on = document.get(BASED_ON, ANY_SAVED)
    if based_on is not ANY_SAVED and based_on is not None and not isinstance(based_on, str):
        raise PreferencesError(f"{BASED_ON} must be a time or null.")
    return document["preferences"], based_on


def stored_preferences(raw: bytes) -> tuple[dict[str, Any], str]:
    """Settings and time of saving from the stored file, or ``PreferencesError``."""
    document = _checked_document(raw, {"contract_version", "saved_at", "preferences"})
    if not isinstance(document["saved_at"], str):
        raise PreferencesError("saved_at must be a time.")
    return document["preferences"], document["saved_at"]


def preferences_document(preferences: Mapping[str, Any], saved_at: str) -> str:
    """The text to store. ``allow_nan`` stays off so that no reader meets a value JSON does not have."""
    document = {"contract_version": CONTRACT_PREFERENCES, "saved_at": saved_at, "preferences": preferences}
    return json.dumps(document, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n"


def _refuse_constant(_: str) -> Any:
    raise PreferencesError("NaN and Infinity are not allowed.")


def _finite(text: str) -> float:
    number = float(text)
    # 1e999 is valid JSON and becomes infinity in Python.
    return number if math.isfinite(number) else _refuse_constant(text)


def _whole(text: str) -> int:
    # The browser keeps every number as a float. There a 1 with 400 zeros would become Infinity.
    _finite(text)
    return int(text)


def _checked_document(raw: bytes, names: set[str], optional: frozenset[str] | set[str] = frozenset()) -> dict[str, Any]:
    try:
        document = json.loads(raw.decode("utf-8"), parse_constant=_refuse_constant, parse_float=_finite, parse_int=_whole)
        # A lone surrogate survives parsing but can be neither stored nor sent.
        json.dumps(document, ensure_ascii=False).encode("utf-8")
    except PreferencesError:
        raise
    except RecursionError:
        raise PreferencesError("The document is nested too deeply.") from None
    except ValueError:
        raise PreferencesError("The document is not valid JSON in UTF-8.") from None
    if not isinstance(document, dict) or set(document) - optional != names:
        raise PreferencesError("The document must be an object with contract_version and preferences, and nothing else.")
    if document["contract_version"] != CONTRACT_PREFERENCES:
        raise PreferencesError(f"contract_version must be {CONTRACT_PREFERENCES}.")
    preferences = document["preferences"]
    if not isinstance(preferences, dict):
        raise PreferencesError("preferences must be an object.")
    # `type`, not `==`: true and 1.0 also equal 1.
    if type(preferences.get("version")) is not int or preferences["version"] != PREFERENCES_VERSION:
        raise PreferencesError(f"preferences.version must be {PREFERENCES_VERSION}.")
    if not PREFERENCE_KEYS.issuperset(preferences):
        raise PreferencesError("preferences has a key this version does not know.")
    if _depth_exceeds(preferences, MAX_PREFERENCES_DEPTH):
        raise PreferencesError(f"preferences is nested more than {MAX_PREFERENCES_DEPTH} levels deep.")
    return document


def _depth_exceeds(value: Any, limit: int) -> bool:
    level = [value]
    for _ in range(limit):
        level = [
            child for item in level for child in (item.values() if isinstance(item, dict) else item)
            if isinstance(child, (dict, list))
        ]
        if not level:
            return False
    return True
