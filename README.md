# AguaYLuz — Puerto Rico Water & Power Infrastructure Producer (PRII federation)

`AguaYLuz` is the water/wastewater/power/outage monitoring node of the Puerto
Rico Integrated Intelligence (PRII) federation.

Its federation alias is `aguayluz-pr`. It owns water and wastewater assets,
power generation/grid infrastructure, outage and service-interruption events,
and utility geospatial summaries, exporting them as canonical streams for
downstream correlation in [`thehub-pr`](https://github.com/jotaele44/thehub-pr).
Ownership of the Puerto Rico solid-waste (vertedero/landfill) site registry is
proposed in [`docs/adr/ADR-0004-solid-waste-registry-ownership.md`](docs/adr/ADR-0004-solid-waste-registry-ownership.md).
The registry is populated from EPA sources (see *Real-data status*); its source denominator is
still **OPEN**.

> **Complete application for its own domain (ADR 0014).** This repo's dashboard is
> the supported application for water, wastewater, power and outage monitoring, and
> it works without the hub. Views that combine several producers live in the hub app
> (`thehub-pr/server/frontend`). See
> `thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md`.

## Federation role

| Field | Value |
|---|---|
| Repository | `jotaele44/aguayluz-pr` |
| Federation alias | `aguayluz-pr` |
| Parent hub | [`thehub-pr`](https://github.com/jotaele44/thehub-pr) |
| Primary function | Water/wastewater/power asset registry, outage and service-event monitoring; solid-waste site registry (proposed, ADR-0004) |
| Jurisdiction focus | Puerto Rico |
| Upstream signal source | `centinelas-pr` (news/regulatory signals via `scripts/ingest_news_event.py`) |

## Real-data status

Production status is `PRODUCTION_REAL_DATA_PARTIAL` (`federation.json`): the
corpus is real public data, with some sources external or point-in-time.

- 273 utility assets from public ingests — 39 power generation/substation/
  transmission nodes (`scripts/ingest_power.py`, EIA-860 + OSM derived) and 234
  OSM-derived water/wastewater treatment/pumping/reservoir nodes
  (`scripts/ingest_water.py`, `review_status=needs_review`). Locally imported
  historical hydro registers (`scripts/import_local_hydro_assets.py`) grow
  `data/utility_assets.jsonl` beyond that core.
- PREPS island-wide service events (`scripts/ingest_preps.py`) plus
  per-municipio AEE/LUMA outage incidents (`scripts/ingest_aee.py`, tier
  T2/needs_review point-in-time snapshot).
- PR-region seismic events (`scripts/ingest_usgs_quakes.py`, keyless USGS FDSN
  earthquake feed) into `data/service_events.jsonl`, backing the `SEISMIC_GEO`
  alert module.
- NSF NEON Domain D04 — the four Puerto Rico sites (`CUPE` Río Cupeyes, `GUAN`
  Guánica Forest, `GUIL` Río Yahuecas, `LAJA` Lajas Experimental Station) as
  `NEON_*` assets, plus 328 site×product publication-state rows in
  `data/neon_availability.jsonl` (`scripts/ingest_neon.py`, keyless). Publication
  changes promote to alerts and activate the `TELECOM_SCADA` module. Stream
  discharge / surface-water chemistry readings
  (`scripts/ingest_neon_products.py`) need a NEON token, which this repo does not
  configure — NEON's `/api/v0/data` endpoint returns 403 anonymously, so that step skips
  and exits 0.
  See [`docs/NEON_INTEGRATION.md`](docs/NEON_INTEGRATION.md).
- USGS discrete water-quality samples for the Laguna Cartagena basin
  (`scripts/ingest_usgs_samples.py`, keyless) — 120 results across the lake, its outflow
  and the Lajas well, recovered from the `samples-data` API that replaced the
  decommissioned `nwis/gwlevels` service. The basin has no daily-values record at all;
  see [`docs/LAGUNA_CARTAGENA_GAP.md`](docs/LAGUNA_CARTAGENA_GAP.md).
- USGS discrete groundwater **field measurements**
  (`scripts/ingest_usgs_field_measurements.py`, keyless) — ~6,900 water-level readings
  across 89 `USGSFM_*` wells from the OGC API `field-measurements` collection, the actual
  successor to `nwis/gwlevels`. `scripts/ingest_usgs_groundwater.py` reads Daily Values
  and therefore carries only the 36 PR wells with a continuous series; this adds the 48
  that are visited a few times a year and have no series at all.
- **PRDNER aquifer condition bands** for five south-coast observation wells
  (`scripts/ingest_prdner_well_bands.py`, keyless) — the Optimum / Observation / Operational
  Adjustment / Critical depth-to-water thresholds that a USGS page attributes to PRDNER, read
  from that page's inline JavaScript (tier T2; no effective date is published), frozen with
  the page bytes' SHA-256, and bound by stable id to the existing `USGSGW_` wells. A depth is
  classified against them at read time. Band state is displayed, never alerted on, while the
  readings are provisional; see [`docs/AQUIFER_BANDS_INTEGRATION.md`](docs/AQUIFER_BANDS_INTEGRATION.md).
- USGS **water-use estimates** for 2010, 2015 and 2020 (`scripts/ingest_usgs_water_use.py`,
  keyless, run on demand) — public-supply withdrawals by source, island-wide and for all 78
  municipalities: 601.74 Mgal/d in 2020, of which 536.64 surface water (89.2%) and 65.10
  groundwater (10.8%). 2015 and 2020 are read from USGS data-release tables (tier T1), each
  file pinned by SHA-256; 2010 exists only as a PDF and is a manual transcription bound to
  that PDF's hash (tier T2). These are five-yearly estimates, not current production; see
  [`docs/WATER_USE_INTEGRATION.md`](docs/WATER_USE_INTEGRATION.md).
- **Hydrologic feature inventory: aquifers, wells, springs, surface water, water infrastructure and wetlands**
  (`scripts/ingest_hydro_aquifers.py`, `scripts/ingest_hydro_sites.py`, `scripts/ingest_hydro_names.py`,
  `scripts/ingest_hydro_nhd.py`, `scripts/ingest_hydro_infrastructure.py`, `scripts/ingest_hydro_wetlands.py`,
  `scripts/build_hydro_inventory.py`, keyless, run on demand). Every aquifer and well described by
  USGS (HA 730-N polygons and text, aquifer codes, 5,437 monitoring wells), the Water Quality
  Portal, EPA SDWIS (1,384 wells, no coordinates) and DRNA PIRA 2016, reconciled across sources.
  Claims merge only on a published identifier, name and distance matches stay candidates, so
  counts are ranges (159 aquifer features, range 141–159; 7,321 wells, range 7,240–7,321; 228
  springs; 13,373 NHD stream reaches and 2,508 canal reaches grouped into 324 named watercourses;
  4,949 waterbodies; 806 reservoirs; 1,670 gauges; 835 intakes). Phase 5 adds 36 USACE
  NID dams, a public ArcGIS layer of PRASA facilities (a May 2020 snapshot published by a HORNE LLP
  account, not by PRASA: wells, intakes, plants, pump stations, tanks), EPA NPDES wastewater plants,
  EPA SDWIS treatment plants (no coordinates), FEMA/EPA non-PRASA community systems and 7,960 NWI
  wetlands; all but that layer come from official registries.
  Source disagreements are kept unresolved. The USGS polygons declare NAD27 but fit the coastline
  only as Puerto Rico 1940, which the ingest re-checks every run. Shown on the Hydro Inventory page
  and as an aquifer filter on Monitoring; see
  [`docs/HYDRO_FEATURE_INVENTORY.md`](docs/HYDRO_FEATURE_INVENTORY.md).
- USGS **annual peak streamflow** (`scripts/ingest_usgs_peaks.py`, keyless) — 8,317 peaks
  across 244 sites, water years **1899–2025**, giving a flood baseline the 14-day and
  1-year windows elsewhere in the corpus cannot supply. The record maximum is
  284,000 ft³/s at Río Grande de Arecibo, 2017-09-20 (María).
- NOAA **NHC** active Atlantic tropical cyclones (`scripts/ingest_nhc_storms.py`, keyless)
  into `data/service_events.jsonl`, filtered to the Puerto Rico approach corridor. Named a
  `WEATHER_HAZARD` primary source in `config/alert_modules.yaml`; its value over the NWS
  feed is lead time — NWS publishes a watch ~48 h out, NHC publishes position and
  intensity from genesis.
- NWS **NWPS river and reservoir gauges** (`scripts/ingest_nwps_gauges.py`, keyless) — observed
  stage and NWS flood category for the 118 Puerto Rico gauges, with action/minor/moderate/major
  thresholds, bound by `usgsId` to the existing `USGS_*` assets. Flood episodes become
  `WEATHER_HAZARD` alerts; the dashboard's **NWS Hydromet** page shows freshness, provenance
  and a refresh control. This is the PR-relevant part of the legacy NWS IDP-GIS catalog; see
  [`docs/NWS_HYDROMET_INTEGRATION.md`](docs/NWS_HYDROMET_INTEGRATION.md) for what else on that
  catalog was and was not wired.
- USGS **river stage rate of rise** (`scripts/ingest_usgs_river_rise.py`, keyless, every refresh)
  — the last 6 hours of instantaneous gage height and discharge for every Puerto Rico stream
  gauge (about 80 sites; reservoirs, lakes and canals excluded), graded each run as an
  elevated, rapid or flash rise from its 15-minute, 1-hour and 3-hour rise. Where the NWPS gauge
  reads the same datum, it also projects minutes to NWPS action and minor stage. Rapid and flash
  rises open `USGS_RISE:` episodes on the hydromet plane; the **NWS Hydromet** page shows every
  site's rise, latency and a 6-hour sparkline. Readings arrive 40–75 minutes after they are
  measured (hourly satellite relay), so this is an observed rise, not a warning. A historical
  backtest (Fiona 2022, María 2017, February–March 2026) flagged 88% of rising-limb flood crossings
  in time, a median 30 minutes before the NWPS category changed, with 0.33 dry-season rises per
  gauge per 30 days that no NWS flood product accompanied. Rises promote to `WEATHER_HAZARD`
  alerts at severity 2–3, reaching 4 only with NWS or NWPS corroboration; see
  [`docs/RIVER_RISE_MONITORING.md`](docs/RIVER_RISE_MONITORING.md).
- NWS **Stage IV Puerto Rico rainfall** (`scripts/ingest_stage_iv_pr.py`, keyless) — the daily
  1-, 7- and 30-day radar + gauge rainfall grids NWPS publishes for Puerto Rico, summarised per
  municipio over the HRAP cells inside each Census polygon (with PRISM normal and percent of
  normal). Heavy-rain days (municipio mean ≥ 3 in, or any cell ≥ 6 in) become sub-critical
  `WEATHER_HAZARD` follow-up alerts; the **NWS Hydromet** page lists rainfall by municipio and the
  map has a **Rainfall** municipio fill.
- U.S. Drought Monitor **Puerto Rico native vector footprint + island-wide area statistics**
  (`scripts/ingest_drought_usdm_footprint.py`, keyless) — the date-bound official USDM D0–D4
  GeoJSON components for Puerto Rico plus cumulative "at or above category" percentages. The
  dedicated **Drought Operations** page at `/drought` renders the official weekly footprint,
  municipio boundaries, independent rainfall/gauge/water-asset/outage/alert overlays, per-layer
  freshness, week-over-week history, SHA-256 source provenance and a PNG briefing export. It does
  not interpolate drought boundaries or infer rationing/root cause; missing footprint data is
  shown as unavailable rather than as no drought.
- **Hydroelectric Intelligence Release A (DRAFT / NOT CERTIFIED):**
  `scripts/ingest_hydro_intelligence.py` is a **manual, bounded**
  source-discovery and raw-byte acquisition runner for the configured EIA-860M,
  EIA-923 and LUMA indexes. Discovery candidates are **not acquired evidence**;
  acquisition receipts preserve original bytes and SHA-256 but do **not**
  establish canonical generator identity, measured MWh, or verified LUMA unit
  status. `GET /hydro-intelligence/sources` and the **Hydro Intelligence**
  dashboard expose fail-closed source readiness, including invalid or orphaned
  receipts. EIA/LUMA parsers remain candidate-only until actual original-source
  schemas, pages and cells are independently verified. The runner is not a
  deployed scheduler; Release A / Hydroelectric Master certification and
  automatic canonical promotion remain **WITHHELD**.
- An **outdoor-conditions layer**: one current-conditions row per municipio in
  `data/outdoor_conditions.jsonl` (`scripts/build_outdoor_conditions.py`), exported to the hub as
  `outdoor_condition` entities. Six sources feed it on the hydromet plane: the NWS San Juan **Surf
  Zone Forecast** (rip current risk, surf height; `scripts/ingest_nws_surf_zone.py`), NWS
  **marine-zone alerts** for PR waters (`scripts/ingest_nws_marine_alerts.py`), the five
  **NDBC/CARICOOS buoys** (`scripts/ingest_ndbc_buoys.py`), the EPA **UV index** per municipio
  (`scripts/ingest_epa_uv.py`), the NWS **gridded heat index** per municipio
  (`scripts/ingest_nws_gridpoint_heat.py`) — all keyless — and **AirNow** air quality
  (`scripts/ingest_airnow.py`), which needs `AIRNOW_API_KEY` and skips without it. It also folds in
  the NWPS, Stage IV, NWS, NHC, USGS quake, DRNA beach and El Yunque data above. Rip current risk
  High and PR marine alerts promote to `WEATHER_HAZARD`. Conditions are context, not safety advice;
  see [`docs/OUTDOOR_CONDITIONS.md`](docs/OUTDOOR_CONDITIONS.md).
- Puerto Rico **solid-waste (landfill) site registry** (`scripts/ingest_solid_waste_registry.py`,
  keyless, run on demand) — the 32 Puerto Rico landfills in EPA's LMOP database, 2024-09 release
  (22 open, 10 closed; coordinates, years opened and closed) as `LANDFILL` entities with a
  `SHUTDOWN` event per closed site, plus 16 EPA ECHO facilities (SIC 4953) held as `needs_review`
  source records. A closure year on an *open* site is a projection and stays in the RAW rows.
  Cross-source matches stay `CANDIDATE_NOT_IDENTITY`, and the result is **OPEN**: no structured
  Puerto Rico solid-waste authority list or unauthorized-dump source has been acquired. EPA
  enforcement context is partial: of the 3,788 Puerto Rico ECHO enforcement cases pulled on
  2026-11-13, the 51 that concern landfills are kept as RAW rows and linked to sites as candidates
  (by name; two by case number in an ECHO facility report), nothing is created from them as an
  entity or event, and the state agency's own records are not covered. EPA's September 2016
  closure table for the 12 landfills it has legal agreements with (14 agreement documents) is
  compared with the LMOP records by `scripts/ingest_solid_waste_closure_agreements.py` into
  `data/solid_waste_closure_comparison.json`: 3 agree within a year, 4 conflict (Florida, Juncos,
  Toa Baja, Vega Baja), 4 carry an EPA date that has passed while LMOP still shows the site open
  (Arecibo, Isabela, Lajas, Moca) and Santa Isabel has no LMOP record. The disagreements are
  kept as contradictions and nothing is corrected; no entity, geometry or event changes. The 14 agreement
  documents were then read clause by clause (`data/solid_waste_closure_agreement_readings.json`, merged into the
  same comparison file): each is pinned by SHA-256, size and page count, each cessation or closure clause is cited by
  paragraph with how it was verified, and each row says what kind of date EPA's table shows (an order's cessation
  deadline for 6, a closure-completion date for 2, a capacity estimate with no fixed date for 2, a reported
  completion for 2) and whether the clause covers the whole landfill or only a named part (4 rows). Category ids are
  unchanged. `GET /environmental-exposure/solid-waste-closure` re-verifies that file (both ledgers close, every
  citation resolves to a clause of its own municipality's documents) and the Environmental Exposure page shows it
  read-only in a "Closure agreements" section: the 12 rows, the freshness of each source, the ledger, and per
  row the cited clauses and the document behind them. It never says either source is wrong or states a landfill's
  status today, and a file that fails its checks is shown as an alert with a retry button, never as rows. ECHO silently ignores its
  `p_naics` filter and its case service drops filters it does not know, so every ECHO query
  carries a filtered-versus-unfiltered control. Accepted sites export as `landfill_site`
  entities. The records are served by `GET /environmental-exposure/entities`, and the
  Environmental Exposure page lists every site read-only (name, kind, municipality, source record,
  opened year, closure, review state). A missing closure reads "No closure recorded" or "Not
  stated by source", never "Open", and a list that disagrees with the graph summary is shown as
  incomplete, with a retry button that reloads the list and the summary together. The list has no
  coordinates yet. See
  [`docs/adr/ADR-0004-solid-waste-registry-ownership.md`](docs/adr/ADR-0004-solid-waste-registry-ownership.md)
  (Proposed).
- Operational alert events (`docs/ALERT_SYSTEM.md`) and the 78-municipio /
  901-barrio geo layer under `data/geo/` (U.S. Census cartographic boundaries).

Advisory/provenance notes live in
`federation.json#federation_readiness_gate.resolved_conditions`; both readiness
booleans are `true` and `blocking_conditions` is empty.

## Run

Commands as declared in `federation.json#hub_callable_commands`:

```bash
python -m pip install uv && uv pip install --system -e .[dev]   # setup — pulls the shared prii-* packages via the pinned git+https reference in [tool.uv.sources]; no thehub-pr sibling checkout needed
python -m pytest -q                          # test_suite
python scripts/validate_repo.py              # validation gates G01-G08
python3 scripts/federation_export.py --mode test --out exports/federation --no-outputs   # export_canonical
```

CI installs through `scripts/ci_locked_install.sh` instead of the setup line
above. It applies the versions recorded in `uv.lock` as constraints, so a new
upstream release (ruff, FastAPI) reaches CI only when Dependabot updates the
lock, not on the day it ships. Packages the lock does not record, such as
uvicorn and mypy, still install at their newest compatible version.

After resolving a merge conflict, `python tools/check_merge_integrity.py` and
`npm --prefix dashboard run check:merge-integrity` catch what keeping both sides
leaves behind: an unparseable or duplicate-key JSON file, duplicate object keys
or JSX attributes, code after a `return`, or a leftover conflict marker. The
`merge-integrity` workflow runs both on every push.

## Native electricity evidence workspace

The dashboard includes a discoverable **Electricity Intelligence** workspace
at `/electricity`, served by `server.backend.app:app`. It exposes separate
observed/reconstructed/forecast/source-candidate views, source receipts, generator
claims, contradiction inspection, guarded EIA workbook acquisition and offline
capture, and English/Spanish controls. Missing source data remain unavailable.
The Evidence inspector also records reversible candidate recommendations with
exact-claim hashes and immutable history. Recommendations preserve every source
claim and contradiction; the shared operator role is disclosed. See the
[review contract and limits](docs/electricity/ADR-0002-candidate-review-ledger.md).
Source acquisition also exposes durable monthly PR research jobs with metadata
and coverage discovery, recoverable page checkpoints, cancellation, retry and
audit export. Complete jobs remain AUDIT ONLY and do not create measurements.
See the [acquisition contract](docs/electricity/ADR-0003-durable-monthly-acquisition.md).
The native plant/generator registry provides literal source identities, temporal
filters, paginated assertion history, overlapping contradictions, source
disclosures and revision-bound exports. Plant references are derived from source
generator plant IDs; they are not independently verified plant records or
cross-source identity matches. See the [registry contract](docs/electricity/ADR-0004-temporal-source-registry.md).

This is an **AUDIT ONLY, NOT CERTIFIED** development tranche. No authoritative
live grid feed, production forecast engine, RC8–RC14 canonical integration or
new Federation-consumer acceptance is claimed. Existing exports and THEHUB's
product role remain intact. See the [architecture](docs/electricity/ADR-0001-native-evidence-workspace.md),
[requirement ledger](docs/electricity/requirements.v1.json) and
[validation/recovery runbook](docs/electricity/OPERATIONS.md).

## Infrastructure obsolescence ledger

The **Infrastructure Obsolescence** page (`/pr-iom`, listed under Electricity
Intelligence) shows the PR-IOM-001 research package
([`research/pr_iom_v0_1/`](research/pr_iom_v0_1/README.md)) read-only:
component records transcribed from public PREB, Genera and PREPA filings,
replacement and funding status, the FEMA PW 10710 component list, unit-level
manufacturer candidates, the Spiderweb-PR binding request and SHA-256 source
receipts. Nothing is verified past `O0_UNVERIFIED`, no manufacturer is verified,
and no coordinates are served.

## Desktop app

Double-click launchers at the repo root start the local desktop app (first run
installs dependencies, later runs work offline):

- `PRII-AGUAYLUZ.command` (macOS) / `PRII-AGUAYLUZ.app`
- `PRII-AGUAYLUZ.bat` (Windows)
- `PRII-AGUAYLUZ.sh` (Linux)

When setup is needed, or the app fails to start, `PRII-AGUAYLUZ.app` opens
`PRII-AGUAYLUZ.app/Contents/Resources/first-run-setup.command` in Terminal. It runs
`desktop/setup.py`, which shows each step, retries on Return and reopens the app
when it is done.

## GIS viewer API

The Map page's GIS tools (layer catalog, identify, search, polygon query and export, saved
views, print, dependency tracing and outage scenarios) are served by `/gis/*`. See
[`docs/GIS_VIEWER_API.md`](docs/GIS_VIEWER_API.md). Dependency results that use
proximity-inferred links are labelled as proxies, and scenarios are always `HYPOTHESIS`.

[`docs/fuga-gis/`](docs/fuga-gis/README.md) holds a proposal for one map workspace across the
federation, with an audit of what each repository's maps do today. The federation has not
accepted it; the Map page of this repository is its pilot.

## Federation contract

`federation.json` is this producer's manifest, conformant to
`thehub-pr/schemas/repo_federation_manifest.schema.json`.
`scripts/federation_export.py` writes
`exports/federation/{sources,entities,relationships,alerts,source_monitors}.jsonl`
plus a `manifest.json` validated against the vendored hub schema
`schemas/federation_export_manifest.schema.json`
(`tests/test_federation_contract_compat.py`).

`--mode production` is checked, not just stamped: the export exits 1 and writes
nothing when any row is flagged `synthetic` or when there is no input at all
(`tests/test_federation_export.py`). The seven seeded dormant alerts
(`seed://dormant/...` in `data/alert_events.jsonl`) are flagged `synthetic`, so a
production export of the default data is refused today; the declared
`export_canonical` command uses `--mode test`.

`source_monitors.jsonl` (thehub-pr ADR 0013) has one row per source in
`config/hydromet_sources.v1.json`, `config/hazard_advisory_sources.v1.json` and
`config/environmental_exposure_sources.v1.json`, with when it last succeeded and
how that is known. For a hydromet source that is its run receipt
(`data/hydromet_receipts.json`) or the latest retrieval in
`data/hydromet_manifestations.jsonl`, whichever is more recent; a hydromet source with
neither (for example AirNow before an API key exists) is reported as not recorded. The
committed hydro inventory files that river-rise `SAME_WATERSHED` edges cite are derived
inputs (`HYDROMET_DERIVED_SYSTEMS`), not sources, so they never get a row. Every
hazard-advisory and environmental-exposure source is reported as not recorded
(`tests/test_federation_source_monitors.py`).

Every exported row also carries an additive `evidence_state` declaration.
It conforms to thehub-pr's candidate epistemic-state contract, vendored
byte-identically at `schemas/federation_epistemic_state.v1.schema.json`.

Each row declares its epistemic class:

- **CURATED:** records, sources and attribute-derived edges.
- **COMPUTED:** promoter-generated alerts, plant-code duplicates and
  nearest-feed `energized_by` edges. The `energized_by` edges also carry
  `match_basis: spatial_proximity`.

A geometry precision is declared only where the pipeline records how the
point was made:

| Point | Precision |
|---|---|
| Monitoring-location coordinates published by the source | OBSERVED_POINT |
| Polygon or line features | REPRESENTATIVE_POINT |
| Municipio centroids | REPRESENTATIVE_POINT |
| Approximate alert points | REPRESENTATIVE_POINT |

Every other coordinate is left undeclared (the Hub shows it as UNKNOWN).
Tests: `tests/test_federation_evidence_state.py`.

<!-- PROJECT-OPERATING-CONTRACT:START -->
## Current development and certification contract

AguaYLuz is developed as the Puerto Rico utility-infrastructure producer: water, wastewater, power, outages, recovery, hydroelectric, environmental, and spatial/temporal utility evidence. Current development must recompute live source/runtime state rather than treating historical monitoring receipts as current health.

**Operating rules:** preserve raw/normalized/canonical values separately; prefer stable IDs and authoritative bindings over name/proximity heuristics; freeze material source manifestations and SHA-256; close source/retained/excluded arithmetic, schema/null/FK/cardinality gates, GIS validity, temporal validity, contradiction handling, and federation-export lineage. Historical PASS evidence is preserved after downstream failure but does not certify a later runtime manifestation.

**Release discipline:** credential-free feature/data work comes first unless a feature intrinsically requires authentication. Desktop and iPhone are first-class manifestations. PASS means a bounded gate passed; repository certification requires frozen scope/inputs, explicit inclusion/exclusion, validated identifiers, arithmetic closure, positive/negative regression evidence, current rendered QA, and zero material unresolved residue inside the claim.
<!-- PROJECT-OPERATING-CONTRACT:END -->
