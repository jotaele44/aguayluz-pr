"""HUC10 index of the hydro feature inventory: which intakes and plants share a gauge's watershed.

Maps a USGS site number to its HUC10, and a HUC10 to the located intakes and treatment
plants placed in it, from the hydro feature inventory (``data/hydro/``). Two consumers:

* ``scripts/build_alerts.py`` hands the index to
  :class:`~aguayluz.alert_promotion.hydromet.HydrometInputs`, and
  :mod:`aguayluz.alert_promotion.river_rise` links each rise alert to those facilities;
* ``scripts/ingest_usgs_river_rise.py`` records each rise episode's ``SAME_WATERSHED``
  edges on the hydromet plane, citing the inventory files by their byte SHA-256.

Sharing a HUC10 says only that a gauge and a facility sit in the same watershed. A HUC10
is not a flow path: it can hold facilities above the gauge, below it and on other streams.

:func:`build_watershed_index` is pure. :func:`load_watershed_index` reads the three
inventory files once and hashes the exact bytes it parses, so a citation names what was
read. Standard library only: no package import, so the alert promoters and the ingest can
both depend on it without importing each other.

Those placements use simplified HUC10 polygons. :func:`load_boundary_check` reads
``huc10_boundary_check.json``, which ``scripts/check_hydro_huc10_boundaries.py`` writes after
re-checking every placement against the full-resolution WBD. It re-hashes each input the check
read, so :attr:`BoundaryCheck.current` says whether the check still describes the inventory.
:func:`usgs_site_huc` reads the HUC USGS publishes for a site, which the check compares with the
placement and the API filters on. :func:`polygon_source` says which full-resolution polygon source
a waterbody or reservoir was placed from, so the check and the API agree on which features carry a
polygon-overlap verdict.
"""
from __future__ import annotations

import json
from collections.abc import Iterable
from dataclasses import dataclass, field
from hashlib import sha256
from pathlib import Path
from typing import Any

#: Hydro-inventory feature types linked to a rise by shared HUC10, and their sector key.
#: Both are PRASA drinking-water facilities, so both map to ``water``.
WATERSHED_FACILITY_SECTORS: dict[str, str] = {"intake": "water", "treatment_plant": "water"}

#: ``source_system`` of the hydromet-plane manifestations that cite these inventory files.
#: Derived repository data, not a monitored source: ``scripts/federation_export.py`` lists it
#: in ``HYDROMET_DERIVED_SYSTEMS`` so it never becomes a source-monitor row.
SOURCE_SYSTEM = "Hydro feature inventory (data/hydro)"

#: Inventory file per feature type, as ``hydro_inventory.FEATURES_FILE`` names them.
INVENTORY_FILES: dict[str, str] = {
    "gauge": "features_gauge.jsonl",
    "intake": "features_intake.jsonl",
    "treatment_plant": "features_treatment_plant.jsonl",
}

#: Ledger of ``scripts/check_hydro_huc10_boundaries.py``: every placement re-checked against
#: the full-resolution WBD HUC10 layer, in the same ``data/hydro/`` directory.
BOUNDARY_CHECK_FILE = "huc10_boundary_check.json"
BOUNDARY_CHECK_SCHEMA = "aguayluz.hydro-huc10-boundary-check/v1"
#: Placement states of the check. Only ``AGREES`` is clear of every other HUC10: the two
#: resolutions agree and the point is farther from another HUC10 than both the simplification
#: band and the coordinates' published accuracy.
BOUNDARY_STATES: tuple[str, ...] = (
    "AGREES", "AGREES_NEAR_BOUNDARY", "DIFFERS_SETTLED", "DIFFERS_UNRESOLVED",
    "ON_SHARED_EDGE", "FULL_ONLY", "SIMPLIFIED_ONLY", "OUTSIDE_BOTH",
)
#: A placed feature the ledger does not list, read while one of its inputs has changed since.
NOT_CHECKED = "NOT_CHECKED"
#: What the check finds when it compares the HUC USGS publishes for a site with the site's
#: placement, at the level USGS published (HUC10, or HUC8 for an 8-digit code). ``agrees``:
#: the code names a HUC the site is placed in. ``retired_code``: USGS's own current code
#: table no longer holds the code, so it is not compared. Otherwise the code is current and
#: names another HUC, and the full-resolution distance from the site to it is weighed against
#: the coordinates' published accuracy. The USGS HUC never places a feature or decides a state.
USGS_HUC_VERDICTS: tuple[str, ...] = ("agrees", "within_accuracy", "beyond_accuracy", "no_accuracy", "retired_code")
#: The verdicts of a current code that names another HUC.
USGS_HUC_DIFFERS: tuple[str, ...] = ("within_accuracy", "beyond_accuracy", "no_accuracy")
#: ``source_key`` of the USGS monitoring-location claims, which carry ``hydrologic_unit_code``.
USGS_SITE_SOURCE = "usgs_monitoring_locations"
#: Feature types whose features can carry a source polygon.
OVERLAP_TYPES: tuple[str, ...] = ("waterbody", "reservoir")
#: ``location_source`` of a feature placed by a polygon's representative point → the ledger's
#: key for the frozen full-resolution polygons it is checked against.
POLYGON_SOURCES: dict[str, str] = {"usgs_nhd_waterbodies": "nhd_waterbodies", "usfws_nwi": "nwi_waterbodies"}
#: What the check finds when it measures how much of a feature's source polygon lies in each
#: full-resolution HUC10. ``one_huc10``: one HUC10 holds all of it (or all of it but what lies
#: outside every HUC10), and that HUC10 holds the representative point the feature was placed by.
#: ``spans_point_majority``: two or more HUC10s hold some, and the point's HUC10 holds the most.
#: ``spans_point_minority``: the point's HUC10 does not hold the most. ``outside_huc10s``: no
#: HUC10 holds any. A share counts only from 0.01 m². The area is evidence, never a placement.
POLYGON_OVERLAP_VERDICTS: tuple[str, ...] = ("one_huc10", "spans_point_majority", "spans_point_minority",
                                             "outside_huc10s")


def polygon_source(feature: dict[str, Any]) -> str | None:
    """The ledger key of the polygon source a located feature was placed from, ``None`` for a point."""
    if feature.get("lat") is None or feature.get("feature_type") not in OVERLAP_TYPES:
        return None
    return POLYGON_SOURCES.get(str(feature.get("location_source") or ""))


def usgs_site_huc(feature: dict[str, Any], claims: dict[str, dict[str, Any]]) -> str | None:
    """The HUC USGS publishes for a feature's site, or ``None`` when no USGS claim carries one.

    ``claims`` maps claim id to claim. The claim that supplied the feature's coordinates is
    read first; otherwise the feature's claims in id order.
    """
    own = [claims[cid] for cid in sorted(feature.get("claim_ids", [])) if cid in claims]
    own.sort(key=lambda c: (not (c.get("lat") == feature.get("lat") and c.get("lon") == feature.get("lon")),
                            str(c.get("claim_id"))))
    for c in own:
        code = str((c.get("attributes") or {}).get("hydrologic_unit_code") or "")
        if code:
            return code
    return None


def usgs_huc_level(code: str) -> int | None:
    """The level a USGS-published HUC is compared at: 10 or 8 digits, ``None`` when shorter."""
    return 10 if len(code) >= 10 else 8 if len(code) >= 8 else None


def usgs_gauge_feature_id(site: str) -> str:
    """The inventory's feature id for a USGS site (``hydro_inventory.build_surface``)."""
    return f"GAUGE:USGS:{site}"


@dataclass(frozen=True)
class WatershedFacility:
    """A located intake or treatment plant from the hydro feature inventory."""

    feature_id: str
    feature_type: str
    name: str
    huc10: str


@dataclass(frozen=True)
class WatershedIndex:
    """USGS site number → HUC10, and HUC10 → the located intakes and plants placed in it."""

    huc10_by_site: dict[str, str] = field(default_factory=dict)
    facilities_by_huc10: dict[str, tuple[WatershedFacility, ...]] = field(default_factory=dict)

    def resolve(self, site: str) -> tuple[str | None, tuple[WatershedFacility, ...]]:
        """The site's HUC10 (``None`` when unresolved) and the facilities that share it."""
        huc10 = self.huc10_by_site.get(site)
        return huc10, (self.facilities_by_huc10.get(huc10, ()) if huc10 else ())


def build_watershed_index(
    gauges: Iterable[dict[str, Any]],
    facilities: Iterable[dict[str, Any]],
) -> WatershedIndex:
    """Index ``features_gauge`` rows by ``site_no`` and intake/plant rows by ``huc10``.

    Only rows the inventory placed in a HUC10 carry ``huc10``; unlocated facilities (every
    SDWIS intake and plant) and gauges outside every HUC10 polygon are left out.
    """
    huc10_by_site = {str(g["site_no"]): str(g["huc10"])
                     for g in gauges if g.get("site_no") and g.get("huc10")}
    by_huc10: dict[str, list[WatershedFacility]] = {}
    for row in facilities:
        kind, huc10, feature_id = row.get("feature_type"), row.get("huc10"), row.get("feature_id")
        if kind not in WATERSHED_FACILITY_SECTORS or not huc10 or not feature_id:
            continue
        by_huc10.setdefault(str(huc10), []).append(WatershedFacility(
            str(feature_id), str(kind), str(row.get("display_name") or feature_id), str(huc10)))
    return WatershedIndex(
        huc10_by_site,
        {h: tuple(sorted(items, key=lambda f: f.feature_id)) for h, items in by_huc10.items()},
    )


@dataclass(frozen=True)
class InventoryFile:
    """One inventory file the index was built from: the exact bytes read, by SHA-256."""

    feature_type: str
    path: Path
    byte_sha256: str
    rows: int
    payload: bytes = field(repr=False, compare=False)


def file_sha256(path: Path) -> str | None:
    """SHA-256 of a file's bytes, or ``None`` when it is not there."""
    if not path.is_file():
        return None
    digest = sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def resolve_data_path(data_dir: Path, recorded: str) -> Path:
    """The file a ledger input names: ``data/…`` is ``data_dir``; anything else as written."""
    path = Path(recorded)
    if path.is_absolute():
        return path
    return data_dir.joinpath(*path.parts[1:]) if path.parts[:1] == ("data",) else data_dir.parent / path


@dataclass(frozen=True)
class BoundaryCheck:
    """The committed HUC10 boundary check, read as exact bytes, with each input re-hashed.

    ``inputs`` are the ledger's input files, each with ``matches_committed_file``: ``True``
    when the file on disk still hashes to what the check read, ``False`` when it changed,
    ``None`` when it is gone. The check is ``current`` only when every input matches.
    """

    file: InventoryFile
    header: dict[str, Any]
    rows: dict[str, dict[str, Any]]
    inputs: tuple[dict[str, Any], ...]

    @property
    def current(self) -> bool:
        return all(i.get("matches_committed_file") is True for i in self.inputs)

    @property
    def band_m(self) -> float:
        return float(self.header.get("band_m") or 0.0)

    def boundary(self, feature_id: str) -> dict[str, Any]:
        """The check's verdict on a *placed* feature.

        The ledger lists every placed feature that is not ``AGREES``, so an unlisted one is
        ``AGREES`` while the check is current. Once an input changed, an unlisted feature may
        be new to the inventory, so it reads ``NOT_CHECKED`` instead.
        """
        row = self.rows.get(feature_id)
        if row is not None:
            return row
        return {"feature_id": feature_id, "state": "AGREES" if self.current else NOT_CHECKED}


def load_boundary_check(hydro_dir: Path, *, data_dir: Path | None = None,
                        sha256_of: Any = None) -> BoundaryCheck | None:
    """Read ``huc10_boundary_check.json`` from ``hydro_dir``; ``None`` when it is absent.

    Inputs recorded as ``data/…`` resolve against ``data_dir`` (default: the parent of
    ``hydro_dir``). ``sha256_of`` hashes a path (default :func:`file_sha256`); the API
    passes a cached one so a page load re-hashes only files that changed.
    """
    path = hydro_dir / BOUNDARY_CHECK_FILE
    if not path.is_file():
        return None
    payload = path.read_bytes()
    doc = json.loads(payload)
    if doc.get("schema_version") != BOUNDARY_CHECK_SCHEMA:
        raise ValueError(f"{path}: schema {doc.get('schema_version')!r}, expected {BOUNDARY_CHECK_SCHEMA}")
    rows = {str(r["feature_id"]): r for r in doc.get("rows", [])}
    base = data_dir if data_dir is not None else hydro_dir.parent
    hasher = sha256_of or file_sha256
    inputs = []
    for item in doc.get("inputs", []):
        actual = hasher(resolve_data_path(base, str(item["path"])))
        inputs.append({**item, "matches_committed_file": None if actual is None else actual == item["byte_sha256"]})
    header = {k: v for k, v in doc.items() if k not in ("rows", "inputs")}
    file = InventoryFile("huc10_boundary_check", path, sha256(payload).hexdigest(), len(rows), payload)
    return BoundaryCheck(file, header, rows, tuple(inputs))


def boundary_phrase(verdict: dict[str, Any], band_m: float) -> str:
    """How far a placement is from another HUC10, as the full-resolution check found it.

    Shared by the ``SAME_WATERSHED`` edge method and the river-rise alert note, so both
    word a verdict the same way.
    """
    if verdict.get("distance_m") is None:
        return f"farther than {band_m} m from another HUC10"
    phrase = f"{verdict['state']}, {verdict['distance_m']} m from HUC10 {verdict['nearest_other_huc10']}"
    if verdict.get("accuracy_m") is not None:
        phrase += f", coordinates ±{verdict['accuracy_m']} m"
    return phrase


@dataclass(frozen=True)
class WatershedInputs:
    """The HUC10 index plus the inventory files it was built from, by feature type.

    ``boundary`` is the full-resolution boundary check, when the inventory has one.
    """

    index: WatershedIndex
    files: dict[str, InventoryFile]
    boundary: BoundaryCheck | None = None


def _read_inventory_file(feature_type: str, path: Path) -> tuple[InventoryFile, list[dict[str, Any]]]:
    payload = path.read_bytes() if path.is_file() else b""
    rows = [json.loads(line) for line in payload.decode("utf-8").splitlines() if line.strip()]
    return InventoryFile(feature_type, path, sha256(payload).hexdigest(), len(rows), payload), rows


def load_watershed_index(hydro_dir: Path) -> WatershedInputs | None:
    """Read the gauge, intake and treatment-plant files of ``hydro_dir`` into a HUC10 index.

    ``None`` when ``features_gauge.jsonl`` is absent: without gauges the inventory is not
    there, and every site would otherwise read as unresolved. A missing intake or plant
    file counts as empty. Each file is read once; its hash is of the bytes that were parsed.
    The boundary check is read alongside when ``hydro_dir`` holds one.
    """
    if not (hydro_dir / INVENTORY_FILES["gauge"]).is_file():
        return None
    files: dict[str, InventoryFile] = {}
    rows: dict[str, list[dict[str, Any]]] = {}
    for feature_type, name in INVENTORY_FILES.items():
        files[feature_type], rows[feature_type] = _read_inventory_file(feature_type, hydro_dir / name)
    index = build_watershed_index(rows["gauge"], rows["intake"] + rows["treatment_plant"])
    return WatershedInputs(index, files, load_boundary_check(hydro_dir))


__all__ = [
    "BOUNDARY_CHECK_FILE",
    "BOUNDARY_CHECK_SCHEMA",
    "BOUNDARY_STATES",
    "INVENTORY_FILES",
    "NOT_CHECKED",
    "OVERLAP_TYPES",
    "POLYGON_OVERLAP_VERDICTS",
    "POLYGON_SOURCES",
    "SOURCE_SYSTEM",
    "USGS_HUC_DIFFERS",
    "USGS_HUC_VERDICTS",
    "USGS_SITE_SOURCE",
    "WATERSHED_FACILITY_SECTORS",
    "BoundaryCheck",
    "InventoryFile",
    "WatershedFacility",
    "WatershedIndex",
    "WatershedInputs",
    "boundary_phrase",
    "build_watershed_index",
    "file_sha256",
    "load_boundary_check",
    "load_watershed_index",
    "polygon_source",
    "resolve_data_path",
    "usgs_gauge_feature_id",
    "usgs_huc_level",
    "usgs_site_huc",
]
