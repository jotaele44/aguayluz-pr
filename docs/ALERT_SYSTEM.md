# AguaYLuz-PR Operational Alert System

A permanent, multi-sector operational-alert framework tied to hydro continuity,
infrastructure dependencies, GIS events, and source-preserved evidence. Claude
performs extraction, classification, and schema-constrained generation; **the
AguaYLuz-PR database remains the system of record**.

This is the harmonized build of the *AguaYLuz-PR Alert System Skeleton v0.2*
workbook: it keeps the workbook's operational semantics (10 sector modules,
severity floor `0–5`, `gap_status`, structural covert flags, the VAL-001..010
acceptance rules, the dependency graph, and the MCP tool contract) while
adopting the repo's data idioms (confidence `0–100`, evidence tiers `T1–T4`,
`AYL_` ids, JSON-Schema + Pydantic, and the federation export).

## Modules

Ten sector modules are defined in [`config/alert_modules.yaml`](../config/alert_modules.yaml).
Five sector modules are activated immediately (plus the always-on
`PUBLIC_NOTICE` evidence layer); the rest are seeded dormant and enabled by
relevance.

| Activation | Modules |
|---|---|
| `active` | HYDRO_OPS, POWER_OPS, WEATHER_HAZARD, CONTAMINATION, DAM_SAFETY, SEISMIC_GEO, PUBLIC_NOTICE |
| `dormant` | TRANSPORT_ACCESS, TELECOM_SCADA, INDUSTRIAL |

Modules with a **data-driven generator** (real ingested signals promoted to `AlertEvent`s
by `scripts/build_alerts.py`, see [`src/aguayluz/alert_promotion/`](../src/aguayluz/alert_promotion/)):

| Module | Source | Promoter |
|---|---|---|
| `CONTAMINATION` | EPA SDWIS health-based violations; explicitly sourced boil-water advisories | `water_alerts.contamination_alert` |
| `HYDRO_OPS` | USGS reservoir levels (statistical low proxy, T2) | `water_alerts.reservoir_alerts` |
| `SEISMIC_GEO` | USGS FDSN earthquakes (severity from magnitude) | `alert_promotion.seismic` |
| `WEATHER_HAZARD` | NWS active hazard alerts (severity from hazard type + urgency; a county-based product such as a Flood Advisory or Flash Flood Warning binds every municipio it names, with the `, PR` suffix stripped and USVI counties set aside; a zone-based product such as a Heat Advisory stays `(unscoped)` unless its first zone is a municipio) | `alert_promotion.weather` |
| `WEATHER_HAZARD` | NWS NWPS gauge flood episodes (severity from the peak NWS flood category; closed on recession) | `alert_promotion.hydromet` |
| `WEATHER_HAZARD` | NWS Stage IV heavy-rain days per municipio (1-day mean ≥ 3 in → 2, any cell ≥ 6 in → 3; active 72 h after the 12Z day, then closed) | `alert_promotion.hydromet` |
| `WEATHER_HAZARD` | NWS Surf Zone Forecast rip current risk High per beach zone-day (3; closed when the day ends or a later forecast lowers the risk) | `alert_promotion.outdoor` |
| `WEATHER_HAZARD` | NWS marine-zone alerts for Puerto Rico waters, one per VTEC event (advisory/watch 2, warning 3; closed when it leaves the active set) | `alert_promotion.outdoor` |
| `WEATHER_HAZARD` | USGS river stage rate-of-rise episodes, one per stream gauge and onset (rapid 2, flash 3, +1 when an NWS Flash Flood Warning in the municipio, an NWPS flood category at minor or higher, or a minor-stage projection within 60 min corroborates it, capped at 4; uncorroborated ones are `needs_review`; raised only once `config/river_rise_thresholds.v1.json` enables promotion; linked to the located PRASA intakes and filtration plants in the gauge's HUC10 — same watershed, not a flow path — with `intake_dependency` only when an intake shares that HUC10; the alert page opens each intake and plant on the Hydro Inventory page, and the ingest records the same relationship as `SAME_WATERSHED` edges on the hydromet plane; [`RIVER_RISE_MONITORING.md`](RIVER_RISE_MONITORING.md#alerts-same-watershed-huc10-links)) | `alert_promotion.river_rise` |

`POWER_OPS` and `INDUSTRIAL` promoters are ready in the registry but gated on their
sources (live outage feed / EPA ECHO), which are currently unavailable. Every alert with
operational severity ≥ 4 that is still actionable is flagged `is_critical` in the exported
`alerts` stream, driving the Hub's push / SMS fan-out.

## Data model

| Artifact | Where |
|---|---|
| Alert event schema | [`schemas/alert_event.schema.json`](../schemas/alert_event.schema.json) |
| Module registry schema | [`schemas/alert_module.schema.json`](../schemas/alert_module.schema.json) |
| Dependency edge schema | [`schemas/alert_dependency_edge.schema.json`](../schemas/alert_dependency_edge.schema.json) |
| Gap log schema | [`schemas/alert_gap.schema.json`](../schemas/alert_gap.schema.json) |
| Pydantic models | [`src/aguayluz/alerts.py`](../src/aguayluz/alerts.py) |
| SQLite/PostGIS DDL | [`schemas/sql/alert_system.sql`](../schemas/sql/alert_system.sql) |
| Seed events / edges / gaps | `data/alert_events.jsonl`, `data/alert_dependency_edges.jsonl`, `data/alert_gaps.jsonl` |

`alert_id` follows `AYL_ALR_<YYYYMMDD>_<slug>`. `severity` is the workbook's
`0–5` operational floor; `confidence` is the repo's `0–100` analyst score. Both
`gap_status` (`none|minor|major|blocking`) and `review_status`
(`accepted|needs_review|rejected|blocked`) are carried so low-confidence or
incomplete records route to review.

## Validation pipeline (VAL-001..010)

[`src/aguayluz/alert_validation.py`](../src/aguayluz/alert_validation.py)
implements the workbook's acceptance rules. JSON Schema owns type/enum/range;
these rules add the cross-field and contextual logic.

| Rule | Scope | Rejects? | Check |
|---|---|---|---|
| VAL-001 | event | yes | `alert_id` unique and non-empty |
| VAL-002 | event | yes | `module_id` exists in the registry |
| VAL-003 | event | yes | `start_at <= end_at` when `end_at` is set |
| VAL-004 | event | yes | `source_ref` or `source_hash` present (no source-less alert) |
| VAL-005 | geo | yes | `latitude`/`longitude` both set or both null |
| VAL-006 | geo | yes | `coord_confidence: exact` requires source-backed coordinates |
| VAL-007 | classification | yes | `event_type` in the controlled vocabulary |
| VAL-008 | dependency | no (advisory) | `asset_id` present before production linking |
| VAL-009 | confidence | yes | confidence ≤ 40 forces a non-`none` `gap_status` |
| VAL-010 | safety | yes | only structural `covert_flags` (no unsupported interpretation) |

## Dependency graph

Directed, evidence-gated edges link infrastructure nodes (e.g. a power node
`energizes` a hydro asset; a hazard area `hydrologically_affects` a reservoir).
Seed edges live in `data/alert_dependency_edges.jsonl`.

## Claude MCP tool contract

[`config/alert_mcp_tools.json`](../config/alert_mcp_tools.json) defines the six
tools (`ingest_alert_source`, `validate_alert`, `upsert_alert`, `link_asset`,
`write_geo_event`, `add_gap`) and the guardrails. `validate_alert` is backed by
the VAL pipeline above; the guardrails restate VAL-004/009/010 plus the
system-of-record rule.

## Data-driven alert generation

The alert layer is no longer seed-only. Two builders project the producer's real,
already-ingested corpus into the alert/dependency layer (run automatically by
`scripts/refresh.py` after ingest, before export):

```bash
# EPA SDWIS health-based quality violations -> CONTAMINATION alerts;
# USGS reservoir readings -> HYDRO_OPS reservoir-low alerts (statistical proxy).
python scripts/build_water_alerts.py

# Nearest-power-asset spatial proxy -> water -[energizes]-> power dependency edges
# (closes GAP-003; replaces the null EDGE-POWER-PUMP-SEED placeholder).
python scripts/build_water_power_crosswalk.py
```

Provenance rules the builders honor:

- SDWIS-derived CONTAMINATION alerts inherit the source event's **T1** tier and
  confidence. Only **health-based** quality violations are promoted; non-health
  monitoring/reporting violations stay in the service-event stream. A health-based
  Tier-1 microbial violation is graded acute (severity 4) as "Tier-1 acute microbial
  violation (public notice required)". It is never reported as a boil-water advisory,
  because a Tier-1 public-notice requirement does not by itself show that one was
  issued. `boil_water` events come only from sources that name an advisory.
- Reservoir-low alerts are a **statistical proxy** stamped **T2 / needs_review**
  (a reading in the site's own lower percentile), not an official AAA operating
  level. `validation_notes` records the disclaimer and the T1 unblock.
- Crosswalk edges are **proximity inferences** (`evidence_required=true`,
  sub-T1 confidence), not verified circuits.

`aguayluz.water_alerts` holds the pure logic; the pydantic `AlertEvent` model
validates every generated row, and gate G01 re-validates them at export.

## Build & run

```bash
# Build the SQLite DB from the DDL, load seeds+generated rows, run VAL-001..010
python scripts/build_alert_system.py            # writes outputs/alert_system.sqlite + outputs/alert_events.geojson
aguayluz alerts build                            # same, via the CLI
aguayluz alerts validate                         # run VAL-001..010

# Project alerts into the federation `alerts` stream (+ outputs/alert_events.json)
python scripts/federation_export.py --mode test
```

## Federation

`scripts/federation_export.py` projects each alert into the Hub's canonical
`alerts` stream (deterministic `alrt_` id, confidence rescaled to `0–1`,
`location` for spatial joins, `attributes` carrying module/coords/evidence).
The Hub (`thehub-pr`) validates the stream against
`schemas/federation_alert.schema.json`, aggregates it across producers, and
correlates alerts to entities by municipality/location.

Seeded alerts (`source_ref` starting `seed://`) are exported with
`synthetic: true`. `--mode test` exports them; `--mode production` refuses the
whole export (exit 1, nothing written) while any synthetic row is present.
