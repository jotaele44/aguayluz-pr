#!/usr/bin/env python3
"""Refresh the AguaYLuz live corpus and rebuild derived/exported outputs.

Every networked producer is explicit in ``PLANS``. New USGS modern-API vectors are
optional at runtime but are not allowed to disappear from the machine-readable
coverage matrix; ``validate_usgs_api_coverage.py`` fails closed on missing producers
or unscheduled categories.
"""
from __future__ import annotations

import argparse
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
PY = sys.executable
_NOW_TS = "__NOW_ISO__"

STEP_NWS = ("NWS active alerts → service_events", ["scripts/ingest_nws_alerts.py"], False)
STEP_NHC = (
    "NHC Atlantic tropical cyclones → service_events",
    ["scripts/ingest_nhc_storms.py"],
    True,
)
# NWS NWPS river/reservoir gauges → NWS hydromet plane. Optional: an NWPS outage writes
# a FAIL receipt (shown on the dashboard's NWS Hydromet page) and the run continues.
STEP_NWPS_GAUGES = (
    "NWS NWPS river gauges → hydromet plane",
    ["scripts/ingest_nwps_gauges.py"],
    True,
)
# USGS river stage rate of rise → hydromet plane. Right after the NWPS gauges, whose
# state file it reads for flood thresholds and the datum check. Optional: a USGS outage or
# rate limit writes a FAIL receipt and the run continues.
STEP_USGS_RIVER_RISE = (
    "USGS river stage rate of rise → hydromet plane",
    ["scripts/ingest_usgs_river_rise.py"],
    True,
)
STEP_STAGE_IV = (
    "NWS Stage IV PR rainfall → hydromet plane",
    ["scripts/ingest_stage_iv_pr.py"],
    True,
)
# Outdoor-conditions sources (aguayluz.outdoor) → hydromet plane. All optional: a source
# outage writes a FAIL receipt (NWS Hydromet page) and the run continues. The NWS products,
# buoys and AirNow move on a minutes-to-hours timescale and run in the 15-minute cadence;
# the UV and gridded heat-index forecasts are daily products (78 requests each).
STEP_SURF_ZONE = (
    "NWS Surf Zone Forecast → outdoor conditions (hydromet plane)",
    ["scripts/ingest_nws_surf_zone.py"],
    True,
)
STEP_MARINE_ALERTS = (
    "NWS marine-zone alerts (PR waters) → outdoor conditions",
    ["scripts/ingest_nws_marine_alerts.py"],
    True,
)
STEP_BUOYS = (
    "NDBC/CARICOOS buoys → outdoor conditions",
    ["scripts/ingest_ndbc_buoys.py"],
    True,
)
# Skips (exit 0, no receipt) without AIRNOW_API_KEY in the environment; the scheduled
# refresh workflow passes no credentials, so it skips there.
STEP_AIRNOW = (
    "AirNow air quality → outdoor conditions (needs AIRNOW_API_KEY)",
    ["scripts/ingest_airnow.py"],
    True,
)
STEP_EPA_UV = (
    "EPA UV index forecast per municipio → outdoor conditions",
    ["scripts/ingest_epa_uv.py"],
    True,
)
STEP_NWS_HEAT = (
    "NWS gridded heat index per municipio → outdoor conditions",
    ["scripts/ingest_nws_gridpoint_heat.py"],
    True,
)
# Composes data/outdoor_conditions.jsonl from everything above plus NWPS, Stage IV, NWS
# land alerts, NHC, quakes, DRNA and El Yunque. Runs after every ingest and before the
# derived alert layers; optional so a composition bug never blocks the hazard refresh.
STEP_OUTDOOR_COMPOSE = (
    "outdoor conditions per municipio → data/outdoor_conditions.jsonl",
    ["scripts/build_outdoor_conditions.py"],
    True,
)
STEP_USGS_QUAKES = (
    "USGS earthquakes → service_events",
    ["scripts/ingest_usgs_quakes.py"],
    False,
)
STEP_USGS_ASSETS = (
    "USGS site network → utility_assets",
    ["scripts/ingest_usgs_water.py"],
    False,
)
STEP_USGS_LEVELS = (
    "USGS daily levels → reservoir_levels",
    ["scripts/ingest_usgs_levels.py", "--days", "14"],
    False,
)
STEP_USGS_GW = (
    "USGS groundwater daily values → groundwater_levels",
    ["scripts/ingest_usgs_groundwater.py", "--days", "365"],
    True,
)
STEP_USGS_CONTINUOUS = (
    "USGS modern continuous values → usgs_continuous_readings",
    ["scripts/ingest_usgs_continuous.py"],
    True,
)
STEP_USGS_FIELD_MEASUREMENTS = (
    "USGS OGC field measurements → usgs_field_measurements_readings",
    ["scripts/ingest_usgs_field_measurements.py"],
    True,
)
# Backward-compatible name used by the Laguna/GUI-facing refresh-plan regressions.
STEP_USGS_FIELD_MEAS = STEP_USGS_FIELD_MEASUREMENTS
STEP_USGS_PEAKS = (
    "USGS OGC annual peaks → usgs_peaks_readings",
    ["scripts/ingest_usgs_peaks.py"],
    True,
)
STEP_USGS_METADATA = (
    "USGS monitoring locations + time-series metadata registries",
    ["scripts/ingest_usgs_time_series_metadata.py"],
    True,
)
STEP_GRID_V2_USGS_SOURCE_COORDINATES = (
    "USGS monitoring locations → Grid V2 source-coordinate candidates",
    ["scripts/export_pr_grid_v2_source_coordinate_candidates.py"],
    True,
)
STEP_USGS_WATER_QUALITY = (
    "WQP + USGS Samples statewide discovery",
    ["scripts/ingest_usgs_water_quality.py"],
    True,
)
STEP_USGS_STATISTICS = (
    "USGS statistics baselines",
    ["scripts/ingest_usgs_statistics.py"],
    True,
)
# PRDNER condition bands for the five south-coast wells, read from a USGS page's inline JS.
# Constants on a static page: weekly/all only. Optional, so a page change or outage writes a
# FAIL receipt (shown on the dashboard) and the run continues. Must follow STEP_USGS_GW,
# which creates the USGSGW_ assets this step binds to by stable id.
STEP_AQUIFER_BANDS = (
    "PRDNER aquifer bands (USGS page) → aquifer_band_registry",
    ["scripts/ingest_prdner_well_bands.py"],
    True,
)
STEP_USGS_RTFI = (
    "USGS real-time flood impacts",
    ["scripts/ingest_usgs_rtfi.py"],
    True,
)
STEP_USGS_NIMS = (
    "USGS NIMS camera metadata + image listings",
    ["scripts/ingest_usgs_nims.py"],
    True,
)
STEP_USGS_SAMPLES = (
    "USGS discrete samples (Laguna Cartagena) → usgs_samples_readings",
    ["scripts/ingest_usgs_samples.py"],
    True,
)
STEP_REGULATORY_USGS = (
    "USGS monitoring-location metadata → regulatory_observations (regulatory framework)",
    ["scripts/ingest_regulatory_usgs.py"],
    True,
)
STEP_REGULATORY_LINKS = (
    "regulatory observations → entity-link candidates (never overwrites a decision)",
    ["scripts/build_regulatory_links.py"],
    True,
)
STEP_REGULATORY_RECHECK = (
    "regulatory observations freshness recheck (reconfirms stale USGS sites only)",
    ["scripts/ingest_regulatory_usgs.py", "--recheck-stale"],
    True,
)
STEP_REGULATORY_PROMOTE = (
    "approved regulatory entity links → crosswalk (consumes decisions, never writes approved)",
    ["scripts/promote_regulatory_links.py"],
    True,
)
STEP_NOAA_TIDES = (
    "NOAA CO-OPS tides → coastal_levels",
    ["scripts/ingest_noaa_tides.py", "--days", "90"],
    True,
)
STEP_DROUGHT_USDM = (
    "USDM weekly drought classification → drought_conditions",
    ["scripts/ingest_drought_usdm.py", "--weeks", "52"],
    True,
)
STEP_DROUGHT_USDM_FOOTPRINT = (
    "USDM weekly vector footprint + PR statistics → drought_usdm_footprint",
    ["scripts/ingest_drought_usdm_footprint.py", "--weeks", "12"],
    True,
)
STEP_SOIL_ENRICH = (
    "NRCS Soil Data Access → drought-monitoring-area soil enrichment",
    ["scripts/enrich_drought_soil.py"],
    True,
)
STEP_PRECIP_NCEI = (
    "NCEI precipitation percent-of-normal → precipitation_conditions",
    ["scripts/ingest_precip_ncei.py", "--days", "120"],
    True,
)
STEP_NEON = (
    "NEON D04 availability → neon_availability + utility_assets",
    ["scripts/ingest_neon.py"],
    True,
)
STEP_NEON_PRODUCTS = (
    "NEON water products → neon_readings",
    ["scripts/ingest_neon_products.py"],
    True,
)
STEP_SDWIS = (
    "EPA SDWIS violations → service_events",
    ["scripts/ingest_sdwis_violations.py"],
    False,
)
STEP_DRNA_BEACH = (
    "DRNA beach monitoring → canonical hazard plane",
    ["scripts/ingest_drna_beach_monitoring.py", "--year", "2026"],
    True,
)
STEP_ECHO = ("EPA ECHO CWA enforcement → service_events", ["scripts/ingest_echo.py"], True)
STEP_FEMA = ("FEMA disaster declarations → service_events", ["scripts/ingest_fema.py"], True)
STEP_OSHA = (
    "OSHA enforcement → service_events",
    ["scripts/ingest_osha.py"],
    True,
)
STEP_AEE_FETCH = (
    "MiLUMA live fetch → town + regional status raw manifestations",
    [
        "scripts/fetch_luma_live.py",
        "--out",
        "/tmp/outages_by_town.json",
        "--status-out",
        "/tmp/luma_regions_without_service.json",
        "--manifest-out",
        "/tmp/luma_snapshot_manifest.json",
    ],
    True,
)
STEP_LUMA_STATUS_INGEST = (
    "MiLUMA regional status snapshot → append-only history",
    [
        "scripts/ingest_luma_status.py",
        "--src",
        "/tmp/luma_regions_without_service.json",
        "--snapshot-meta",
        "/tmp/luma_snapshot_manifest.json",
    ],
    True,
)
STEP_LUMA_STATUS_CHANGES = (
    "MiLUMA adjacent snapshots → conservative source-state changes",
    ["scripts/derive_luma_status_changes.py"],
    True,
)
STEP_AEE_INGEST = (
    "AEE snapshot ingest → aee_incidents",
    [
        "scripts/ingest_aee.py",
        "--src",
        "/tmp/outages_by_town.json",
        "--snapshot-meta",
        "/tmp/luma_snapshot_manifest.json",
        "--out",
        "data/luma_live_incidents.jsonl",
    ],
    True,
)
STEP_WATERS_ENRICH = (
    "EPA WATERS/NHDPlus asset enrichment",
    ["scripts/enrich_waters_nhd.py"],
    True,
)
STEP_USGS_COVERAGE_GATE = (
    "USGS 10-category coverage matrix validation",
    ["scripts/validate_usgs_api_coverage.py"],
    False,
)
STEP_WATER_POWER = (
    "water↔power dependency crosswalk",
    ["scripts/build_water_power_crosswalk.py"],
    False,
)
STEP_ALERTS = (
    "signals → AlertEvents",
    ["scripts/build_alerts.py"],
    False,
)
STEP_ALERT_SYSTEM = (
    "alert system build + VAL validation",
    ["scripts/build_alert_system.py"],
    False,
)
STEP_EXPORT = (
    "federation + outputs rebuild",
    ["scripts/federation_export.py"],
    False,
)

_DERIVE = [STEP_WATER_POWER, STEP_ALERTS, STEP_ALERT_SYSTEM]
_OUTDOOR_FAST = [STEP_SURF_ZONE, STEP_MARINE_ALERTS, STEP_BUOYS, STEP_AIRNOW]
_OUTDOOR_DAILY = [*_OUTDOOR_FAST, STEP_EPA_UV, STEP_NWS_HEAT]

PLANS: dict[str, list[tuple]] = {
    "fast": [
        STEP_NWS,
        STEP_NHC,
        STEP_NWPS_GAUGES,
        STEP_USGS_RIVER_RISE,
        STEP_USGS_QUAKES,
        STEP_USGS_CONTINUOUS,
        STEP_USGS_RTFI,
        STEP_NOAA_TIDES,
        # LUMA live outages are the single most volatile source in the corpus —
        # power restoration status changes on a minutes timescale, not hours —
        # so it belongs in the 15-minute cadence, not only the manual --all
        # dispatch. All four steps are optional=True (WAF blocks are routine),
        # so a failure here warns and continues rather than failing the run.
        STEP_AEE_FETCH,
        STEP_LUMA_STATUS_INGEST,
        STEP_LUMA_STATUS_CHANGES,
        STEP_AEE_INGEST,
        *_OUTDOOR_FAST,
        STEP_USGS_COVERAGE_GATE,
        STEP_OUTDOOR_COMPOSE,
        *_DERIVE,
    ],
    "daily": [
        STEP_NWS,
        STEP_NHC,
        STEP_NWPS_GAUGES,
        STEP_USGS_RIVER_RISE,
        STEP_STAGE_IV,
        STEP_USGS_QUAKES,
        STEP_USGS_LEVELS,
        STEP_USGS_GW,
        STEP_USGS_CONTINUOUS,
        STEP_USGS_FIELD_MEASUREMENTS,
        STEP_USGS_METADATA,
        STEP_GRID_V2_USGS_SOURCE_COORDINATES,
        STEP_USGS_RTFI,
        STEP_USGS_NIMS,
        STEP_NOAA_TIDES,
        STEP_NEON,
        STEP_USGS_SAMPLES,
        *_OUTDOOR_DAILY,
        STEP_USGS_COVERAGE_GATE,
        STEP_OUTDOOR_COMPOSE,
        *_DERIVE,
    ],
    "weekly": [
        STEP_NWS,
        STEP_NHC,
        STEP_NWPS_GAUGES,
        STEP_USGS_RIVER_RISE,
        STEP_STAGE_IV,
        STEP_USGS_QUAKES,
        STEP_USGS_ASSETS,
        STEP_USGS_LEVELS,
        STEP_USGS_GW,
        STEP_USGS_CONTINUOUS,
        STEP_USGS_FIELD_MEASUREMENTS,
        STEP_USGS_PEAKS,
        STEP_USGS_METADATA,
        STEP_GRID_V2_USGS_SOURCE_COORDINATES,
        STEP_USGS_WATER_QUALITY,
        STEP_USGS_STATISTICS,
        STEP_AQUIFER_BANDS,
        STEP_USGS_RTFI,
        STEP_USGS_NIMS,
        STEP_NOAA_TIDES,
        STEP_NEON,
        STEP_NEON_PRODUCTS,
        STEP_USGS_SAMPLES,
        STEP_REGULATORY_USGS,
        STEP_REGULATORY_LINKS,
        STEP_REGULATORY_RECHECK,
        STEP_REGULATORY_PROMOTE,
        STEP_DROUGHT_USDM,
        STEP_DROUGHT_USDM_FOOTPRINT,
        STEP_PRECIP_NCEI,
        STEP_SOIL_ENRICH,
        STEP_SDWIS,
        STEP_DRNA_BEACH,
        STEP_ECHO,
        STEP_FEMA,
        STEP_OSHA,
        STEP_WATERS_ENRICH,
        *_OUTDOOR_DAILY,
        STEP_USGS_COVERAGE_GATE,
        STEP_OUTDOOR_COMPOSE,
        *_DERIVE,
    ],
    "all": [
        STEP_NWS,
        STEP_NHC,
        STEP_NWPS_GAUGES,
        STEP_USGS_RIVER_RISE,
        STEP_STAGE_IV,
        STEP_USGS_QUAKES,
        STEP_USGS_ASSETS,
        STEP_USGS_LEVELS,
        STEP_USGS_GW,
        STEP_USGS_CONTINUOUS,
        STEP_USGS_FIELD_MEASUREMENTS,
        STEP_USGS_PEAKS,
        STEP_USGS_METADATA,
        STEP_GRID_V2_USGS_SOURCE_COORDINATES,
        STEP_USGS_WATER_QUALITY,
        STEP_USGS_STATISTICS,
        STEP_AQUIFER_BANDS,
        STEP_USGS_RTFI,
        STEP_USGS_NIMS,
        STEP_NOAA_TIDES,
        STEP_NEON,
        STEP_NEON_PRODUCTS,
        STEP_USGS_SAMPLES,
        STEP_REGULATORY_USGS,
        STEP_REGULATORY_LINKS,
        STEP_REGULATORY_RECHECK,
        STEP_REGULATORY_PROMOTE,
        STEP_DROUGHT_USDM,
        STEP_DROUGHT_USDM_FOOTPRINT,
        STEP_PRECIP_NCEI,
        STEP_SOIL_ENRICH,
        STEP_SDWIS,
        STEP_DRNA_BEACH,
        STEP_ECHO,
        STEP_FEMA,
        STEP_OSHA,
        STEP_AEE_FETCH,
        STEP_LUMA_STATUS_INGEST,
        STEP_LUMA_STATUS_CHANGES,
        STEP_AEE_INGEST,
        STEP_WATERS_ENRICH,
        *_OUTDOOR_DAILY,
        STEP_USGS_COVERAGE_GATE,
        STEP_OUTDOOR_COMPOSE,
        *_DERIVE,
    ],
}


def run_step(label: str, argv: list[str], dry_run: bool, optional: bool = False) -> bool:
    now_iso = datetime.now(timezone.utc).isoformat()
    argv = [now_iso if value == _NOW_TS else value for value in argv]
    printable = "python " + " ".join(argv)
    if dry_run:
        flag = "[optional] " if optional else ""
        print(f"  [dry-run] {flag}{label}: {printable}")
        return True
    print(f"\n▶ {label}\n  $ {printable}", flush=True)
    started = time.time()
    process = subprocess.run([PY, *argv], cwd=REPO)
    elapsed = f"{time.time() - started:.1f}s"
    if process.returncode == 0:
        print(f"  ✓ {label} ({elapsed})")
        return True
    if optional:
        print(f"  ⚠ {label} failed (optional; continuing) exit={process.returncode} ({elapsed})")
        return True
    print(f"  ✗ {label} ({elapsed}, exit {process.returncode})")
    return False


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--fast", action="store_true")
    group.add_argument("--daily", action="store_true")
    group.add_argument("--weekly", action="store_true")
    group.add_argument("--all", action="store_true")
    parser.add_argument("--no-export", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    cadence = (
        "fast"
        if args.fast
        else "weekly"
        if args.weekly
        else "all"
        if args.all
        else "daily"
    )
    steps = list(PLANS[cadence])
    if not args.no_export:
        steps.append(STEP_EXPORT)
    print(f"AguaYLuz refresh — cadence={cadence}, {len(steps)} step(s), repo={REPO}")
    for step in steps:
        label, argv = step[0], step[1]
        optional = step[2] if len(step) > 2 else False
        if not run_step(label, argv, args.dry_run, optional=optional):
            print(f"\nFAILED at: {label} — corpus left as-is, no export.", file=sys.stderr)
            return 1
    print(f"\n✓ refresh complete ({cadence}).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
