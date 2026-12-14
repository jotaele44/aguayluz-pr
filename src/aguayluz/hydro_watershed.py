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


@dataclass(frozen=True)
class WatershedInputs:
    """The HUC10 index plus the inventory files it was built from, by feature type."""

    index: WatershedIndex
    files: dict[str, InventoryFile]


def _read_inventory_file(feature_type: str, path: Path) -> tuple[InventoryFile, list[dict[str, Any]]]:
    payload = path.read_bytes() if path.is_file() else b""
    rows = [json.loads(line) for line in payload.decode("utf-8").splitlines() if line.strip()]
    return InventoryFile(feature_type, path, sha256(payload).hexdigest(), len(rows), payload), rows


def load_watershed_index(hydro_dir: Path) -> WatershedInputs | None:
    """Read the gauge, intake and treatment-plant files of ``hydro_dir`` into a HUC10 index.

    ``None`` when ``features_gauge.jsonl`` is absent: without gauges the inventory is not
    there, and every site would otherwise read as unresolved. A missing intake or plant
    file counts as empty. Each file is read once; its hash is of the bytes that were parsed.
    """
    if not (hydro_dir / INVENTORY_FILES["gauge"]).is_file():
        return None
    files: dict[str, InventoryFile] = {}
    rows: dict[str, list[dict[str, Any]]] = {}
    for feature_type, name in INVENTORY_FILES.items():
        files[feature_type], rows[feature_type] = _read_inventory_file(feature_type, hydro_dir / name)
    index = build_watershed_index(rows["gauge"], rows["intake"] + rows["treatment_plant"])
    return WatershedInputs(index, files)


__all__ = [
    "INVENTORY_FILES",
    "SOURCE_SYSTEM",
    "WATERSHED_FACILITY_SECTORS",
    "InventoryFile",
    "WatershedFacility",
    "WatershedIndex",
    "WatershedInputs",
    "build_watershed_index",
    "load_watershed_index",
]
