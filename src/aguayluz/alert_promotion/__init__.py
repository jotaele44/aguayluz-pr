"""Domain-agnostic alert-promotion engine.

The multi-sector alert framework (:mod:`aguayluz.alerts`) ships ten modules, but for
a long time only the water modules had a *generator* turning real ingested signals
into ``AlertEvent`` rows — every other module (SEISMIC_GEO, WEATHER_HAZARD, …) held
only a hand-authored, dormant seed. This package generalises the water pattern in
:mod:`aguayluz.water_alerts` into a registry of per-domain **promoters**, each mapping
already-ingested ``service_events`` / readings into validated ``AlertEvent`` objects.

Promoters (all pure — no I/O, no wall-clock; the CLI ``scripts/build_alerts.py`` does
the I/O):

* water     — :func:`aguayluz.water_alerts.build_water_alerts`  (CONTAMINATION + HYDRO_OPS)
* seismic   — :func:`aguayluz.alert_promotion.seismic.seismic_alerts`   (SEISMIC_GEO)
* weather   — :func:`aguayluz.alert_promotion.weather.weather_alerts`   (WEATHER_HAZARD)
* osha      — :func:`aguayluz.alert_promotion.osha.osha_alerts`         (INDUSTRIAL)
* neon      — :func:`aguayluz.alert_promotion.neon.neon_alerts`         (CONTAMINATION /
  HYDRO_OPS / WEATHER_HAZARD / TELECOM_SCADA, routed by what the product measures)
* hydromet  — :func:`aguayluz.alert_promotion.hydromet.hydromet_alerts` (WEATHER_HAZARD;
  NWPS river/reservoir gauge flood episodes and Stage IV heavy-rain days from the NWS
  hydromet plane)
* river rise — :func:`aguayluz.alert_promotion.river_rise.river_rise_alerts` (WEATHER_HAZARD;
  USGS stage rate-of-rise episodes from the hydromet plane, severity 2-3 on their own and
  at most 4 when an NWS flash-flood warning, an NWPS flood category or a minor-stage
  projection corroborates them; off until calibration passes; each linked to the located
  PRASA intakes and filtration plants in the gauge's HUC10 — same watershed, not a flow path)
* outdoor   — :func:`aguayluz.alert_promotion.outdoor.outdoor_alerts` (WEATHER_HAZARD;
  NWS Surf Zone Forecast rip current risk High and NWS marine-zone alerts for Puerto Rico
  waters, from the outdoor-conditions records on the hydromet plane)
* drought   — :func:`aguayluz.alert_promotion.drought.drought_alerts` /
  :func:`aguayluz.alert_promotion.drought.precipitation_shortfall_alerts` (WEATHER_HAZARD;
  USDM classification-band + NCEI percent-of-normal precipitation, kept as two
  independent signals rather than fused into one condition)

Each promoter stamps a distinct ``alert_id`` marker (``_sdwis_`` / ``_resvlow_`` /
``_seismic_`` / ``_weather_`` / ``_osha_`` / ``_neonpub_`` / ``_drought_`` /
``_precipshort_`` / ``_nwpsflood_`` / ``_qpeheavy_`` / ``_ripcurrent_`` / ``_marine_`` /
``_riverrise_``) so
the idempotent merge in
the CLI can replace only its own previously-generated rows while preserving seeds and
manual entries.

Every promoter takes already-ingested signals; ``neon`` is the one that reads a
dedicated stream (``data/neon_publication_events.jsonl``) rather than
``service_events``, because a publication event is metadata about a feed, not a
service interruption.
"""

from __future__ import annotations

from typing import Any

from ..alerts import AlertEvent
from ..impact import AssetIndex, build_asset_index
from ..water_alerts import build_water_alerts, load_geo
from .drought import (
    DROUGHT_MARKER,
    PRECIP_MARKER,
    drought_alerts,
    precipitation_shortfall_alerts,
)
from .hydromet import HEAVY_RAIN_MARKER, NWPS_FLOOD_MARKER, HydrometInputs, hydromet_alerts
from .neon import NEON_MARKER, neon_alerts
from .nhc import NHC_MARKER, nhc_alerts
from .osha import OSHA_MARKER, osha_alerts
from .outdoor import MARINE_MARKER, RIP_CURRENT_MARKER, outdoor_alerts
from .river_rise import RIVER_RISE_MARKER, river_rise_alerts
from .seismic import SEISMIC_MARKER, seismic_alerts
from .weather import WEATHER_MARKER, weather_alerts

#: Every alert_id substring that marks a row as machine-generated (safe to replace).
GENERATED_MARKERS: tuple[str, ...] = (
    "_sdwis_", "_resvlow_", "_gwlow_", "_coasthi_",
    SEISMIC_MARKER, WEATHER_MARKER, OSHA_MARKER, NEON_MARKER, NHC_MARKER,
    DROUGHT_MARKER, PRECIP_MARKER, NWPS_FLOOD_MARKER, HEAVY_RAIN_MARKER,
    RIP_CURRENT_MARKER, MARINE_MARKER, RIVER_RISE_MARKER,
)

#: Operational-severity floor (0-5 scale) at or above which an alert is life-safety
#: critical and eligible for push / SMS fan-out. Boil-water acute (4), major quake
#: (M5+ -> 4/5) and hurricane/tsunami/tornado warnings (4/5) clear this bar.
CRITICAL_SEVERITY = 4
#: Alert statuses that are no longer actionable (never critical regardless of severity).
_INACTIVE_STATUS = frozenset({"closed", "rejected"})


def is_critical(severity: Any, status: Any = None) -> bool:
    """True when an alert is life-safety critical (drives push/SMS)."""
    try:
        sev = int(severity)
    except (TypeError, ValueError):
        return False
    if status is not None and str(status) in _INACTIVE_STATUS:
        return False
    return sev >= CRITICAL_SEVERITY


def build_all_alerts(
    events: list[dict[str, Any]],
    readings: list[dict[str, Any]] | None,
    geo: dict[str, dict[str, Any]],
    assets: list[dict[str, Any]] | None = None,
    *,
    reservoir_percentile: float = 10.0,
    neon_events: list[dict[str, Any]] | None = None,
    hydromet: HydrometInputs | None = None,
) -> list[AlertEvent]:
    """Run every registered promoter over the ingested signals.

    ``events`` is the full ``data/service_events.jsonl`` set — each promoter filters
    to the event types it owns, so the streams stay decoupled. ``assets`` is
    ``data/utility_assets.jsonl``; it is indexed once and threaded into every promoter so
    each alert names the infrastructure it affects (``sectors_impacted`` /
    ``linked_asset_ids``). Omitting it yields empty linkage, preserving prior behaviour.

    ``neon_events`` is ``data/neon_publication_events.jsonl`` — NEON publication
    changes, which are metadata about a feed rather than service events, so they
    arrive on their own keyword-only argument. Omitting it yields no NEON alerts,
    preserving prior behaviour for existing callers.

    ``hydromet`` carries the NWS hydromet plane (``data/hydromet_records.jsonl`` —
    NWPS gauge and Stage IV rainfall records — + ``data/nwps_gauge_state.jsonl``);
    omitting it yields no hydromet alerts. The same records carry the outdoor-condition
    sources' NWS Surf Zone Forecast and marine-zone alerts, which promote too, and the USGS
    river rate-of-rise episodes (with ``hydromet.river_rise_state``), which promote once
    ``hydromet.river_rise_promotion`` is set. River-rise alerts read ``events`` for NWS
    flash-flood warnings that corroborate them, and ``hydromet.watershed`` (the hydro feature
    inventory's HUC10 index) for the intakes and plants in the gauge's HUC10; leaving it
    ``None`` yields no same-watershed links.
    """
    index = build_asset_index(assets or [])
    alerts: list[AlertEvent] = []
    alerts.extend(
        build_water_alerts(
            events, readings, geo, index, reservoir_percentile=reservoir_percentile
        )
    )
    alerts.extend(seismic_alerts(events, geo, index))
    alerts.extend(weather_alerts(events, geo, index))
    alerts.extend(nhc_alerts(events, geo, index))
    alerts.extend(osha_alerts(events, geo, index))
    alerts.extend(neon_alerts(neon_events or [], geo, index))
    alerts.extend(drought_alerts(readings or [], geo, index, assets))
    alerts.extend(precipitation_shortfall_alerts(readings or [], geo, index, assets))
    alerts.extend(hydromet_alerts(hydromet, geo, index))
    alerts.extend(outdoor_alerts(hydromet, geo, index))
    alerts.extend(river_rise_alerts(hydromet, events, geo, index))
    return alerts


__all__ = [
    "GENERATED_MARKERS",
    "CRITICAL_SEVERITY",
    "is_critical",
    "build_all_alerts",
    "build_water_alerts",
    "seismic_alerts",
    "weather_alerts",
    "osha_alerts",
    "neon_alerts",
    "nhc_alerts",
    "NHC_MARKER",
    "drought_alerts",
    "precipitation_shortfall_alerts",
    "DROUGHT_MARKER",
    "PRECIP_MARKER",
    "HydrometInputs",
    "hydromet_alerts",
    "NWPS_FLOOD_MARKER",
    "HEAVY_RAIN_MARKER",
    "outdoor_alerts",
    "RIP_CURRENT_MARKER",
    "MARINE_MARKER",
    "RIVER_RISE_MARKER",
    "river_rise_alerts",
    "load_geo",
    "AssetIndex",
    "build_asset_index",
]
