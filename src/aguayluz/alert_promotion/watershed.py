"""HUC10 index for same-watershed links on river-rise alerts.

Maps a USGS site number to its HUC10, and a HUC10 to the located intakes and treatment
plants placed in it, from the hydro feature inventory (``data/hydro/``).
:func:`build_watershed_index` builds it; ``scripts/build_alerts.py`` hands it to
:class:`~aguayluz.alert_promotion.hydromet.HydrometInputs`, and
:mod:`aguayluz.alert_promotion.river_rise` reads it.

Sharing a HUC10 says only that a gauge and a facility sit in the same watershed. A HUC10
is not a flow path: it can hold facilities above the gauge, below it and on other streams.

This module imports nothing else from the package, so ``hydromet`` and ``river_rise`` can
both depend on it without importing each other in a cycle.

Pure functions: no I/O.
"""
from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any

#: Hydro-inventory feature types linked to a rise by shared HUC10, and their sector key.
#: Both are PRASA drinking-water facilities, so both map to ``water``.
WATERSHED_FACILITY_SECTORS: dict[str, str] = {"intake": "water", "treatment_plant": "water"}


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


__all__ = [
    "WATERSHED_FACILITY_SECTORS",
    "WatershedFacility",
    "WatershedIndex",
    "build_watershed_index",
]
