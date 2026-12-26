# NWS hydromet integration

AguaYLuz ingests the Puerto Rico-relevant parts of NOAA/NWS's GIS data catalog into an
**NWS hydromet plane**: frozen source responses, evidence-classed bindings to utility
assets and municipios, and `WEATHER_HAZARD` alerts. This document covers what was wired,
what was not, and why.

## Why

Water and power infrastructure in Puerto Rico is exposed first to rain and river
flooding: turbidity shuts filtration plants, floods reach intakes and pump stations, and
reservoirs spill. The existing corpus had NWS *warnings* (`ingest_nws_alerts.py`) and NHC
storm positions, but no observed river condition against NWS's own flood thresholds.

## The catalog that prompted this

[`weather.gov/gis/IDP-GISRestMetadata`](https://www.weather.gov/gis/IDP-GISRestMetadata)
is a legacy catalog. Its ISO 19115 metadata is stamped 2020-03-12, and every endpoint
points at `idpgis.ncep.noaa.gov`, which NWS shut down on 2023-06-30 (SCN 23-01). The live
GIS services are on `mapservices.weather.noaa.gov`. Each entry was checked against Puerto
Rico (live probes, 2026-10-06/07):

| Catalog entry | Decision | Reason |
|---|---|---|
| AHPS River Gauge Current and Forecast Flood Stages | **Wired** via the NWPS API | 118 PR gauges, 82 with published thresholds; AHPS became NWPS in 2024 |
| River Forecast Centers Daily QPE | **Wired** via the Stage IV PR GeoTIFFs | dedicated PR grid on `water.noaa.gov`; the CloudGIS `rfc_qpe` mosaic does not cover PR |
| Active Atlantic & Caribbean Hurricanes | Planned (NHC cone footprint) | cone KMZ is already linked from `CurrentStorms.json` |
| Drought Outlook | Planned (CPC, "US and Puerto Rico" layer) | PR polygons present |
| Watches, Warnings and Advisories | **Display-only overlay** (not data) | already ingested from `api.weather.gov`; the CloudGIS layer is shown on the map, off by default |
| Radar Base Reflectivity | **Display-only overlay** (not data) | MRMS mosaic covers PR (TJUA); shown on the map, off by default |
| WPC excessive rainfall / QPF / winter, CPC hazards and temperature outlooks, NDFD, SPC, NOHRSC, APRFC | Not wired | CONUS-only per their own extents |
| RFC flash-flood guidance | Not wired | not CONUS-only after all: SERFC issues a county FFG for PR (FFGSJU, 0.8–1.7 in per hour), and MRMS FLASH carries a static PR copy. Assessed as the FLASH QPE-to-FFG ratio in [ADR-0005](adr/ADR-0005-river-flash-flood-lead-time-sources.md): display only, lowest priority |
| NDGD air quality (PM2.5, ozone, dust, smoke) | Not wired | PR coverage unverified; air quality comes from AirNow instead (outdoor-conditions layer, below) |
| Reference maps (zones, CWA, NWM lakes) | Not wired | no utility signal by themselves |

Three lead-time sources outside that catalog were assessed against the USGS river-rise
detector in [ADR-0005](adr/ADR-0005-river-flash-flood-lead-time-sources.md) (live probes
2026-12-06, backtest on Fiona 2022, three 2026 flash-flood warnings and a February 2026 dry
fortnight). None is wired; each passed one leg of the pre-registered test but not both.

| Source | Decision | Reason |
|---|---|---|
| MRMS radar-only QPE (CARIB domain, `mrms.ncep.noaa.gov/2D/CARIB/`) | Not wired (display only, ADR-0005) | 4 min p90 latency, whole island. A 10 mm basin hour leads the detector on 75% of Fiona crossings but fires 0.81 times per basin per 30 dry days without a rise; 20 mm is quiet but leads on 21% |
| MRMS FLASH CREST max unit streamflow (CARIB) | Not wired (display only, ADR-0005) | 1 min p90 latency, no gaps at Fiona landfall. A basin maximum of 2 m³ s⁻¹ km⁻² leads on 75% but fires 1.55 times per basin per 30 dry days; 6 is quiet but leads on 46%. Thresholds are CONUS-derived |
| NWM short-range for PR via NWPS reaches (`/nwps/v1/reaches/{reachId}/streamflow`) | Not wired (display only, ADR-0005) | 76 of 76 gauge reaches, 48 hourly values, four cycles a day, served by NWPS about 3.5 h after the cycle time (AWS files complete 147–199 min after it, NWPS 12–18 min later). Fiona was forecast a day or more ahead, but at the warned gauges it forecast neither of the 2 convective warnings that reached action flow, and it forecast the action flow without a river rise 5 times per reach per 30 dry days |

## NWPS river gauges (wired)

| Step | Endpoint / file |
|---|---|
| Bulk status | `GET https://api.water.noaa.gov/nwps/v1/gauges?bbox.xmin=-67.95&bbox.ymin=17.85&bbox.xmax=-65.2&bbox.ymax=18.55&srid=EPSG_4326` |
| Per-gauge detail (thresholds, `usgsId`, county) | `GET https://api.water.noaa.gov/nwps/v1/gauges/{lid}`, refreshed when missing or older than 24 h |
| Registry | `config/hydromet_sources.v1.json` (URLs, cadence, staleness limits) |
| Ingest | `scripts/ingest_nwps_gauges.py` (`--dry-run`, `--src`, `--details-src`, `--data-dir`) |
| Schedule | every `scripts/refresh.py` cadence (15 min, daily, weekly, all), optional |

**Pipeline.** Response bytes are hashed (and kept under `data/hydromet_snapshots/`,
gitignored) before parsing. Each run must close
`SOURCE = RETAINED + EXCLUDED + UNRESOLVED` over the bulk response or it fails closed
with a FAIL receipt. A record revision is written only when the *material state* changes
(flood category, thresholds, service state, `usgsId`); the current stage is rewritten in
`data/nwps_gauge_state.jsonl` every run. Committed files:

- `data/hydromet_records.jsonl` — `HazardRecord` revisions (family `HYDROMETEOROLOGY`)
- `data/hydromet_relationships.jsonl` — bindings
- `data/hydromet_manifestations.jsonl` — frozen responses, plus the committed hydro-inventory
  files a river-rise `SAME_WATERSHED` edge cites (`source_system` "Hydro feature inventory
  (data/hydro)": cited evidence, not a monitored source, so `source_monitors` never reports
  it), pruned to those still referenced
- `data/hydromet_receipts.json` — last attempt / last success per source (also the run
  receipts behind each hydromet row of the `source_monitors` federation export stream)
- `data/nwps_gauge_state.jsonl` — current per-gauge snapshot

**Bindings and evidence.**

| Binding | Evidence class | Notes |
|---|---|---|
| gauge → `USGS_<usgsId>` asset | `STABLE_ID` | 108 gauges publish a `usgsId`; all match existing assets |
| gauge → municipio, polygon and NWPS county agree | `POINT_IN_POLYGON_WITH_ALIAS` | 102 gauges |
| gauge → municipio, no county published | `POINT_IN_POLYGON` | |
| coastal gauge just offshore of the generalized coastline, county agrees, ≤ 1.5 km | `ALIAS_WITH_SPATIOTEMPORAL_SUPPORT` | distance recorded |
| polygon and county disagree (boundary rivers) | `UNRESOLVED` | 12 gauges; candidate kept, never adopted |

**Alerts** (`src/aguayluz/alert_promotion/hydromet.py`, marker `_nwpsflood_`). A flood
episode opens on the first revision observed at action or above and closes on the first
revision observed below action. A missing or old observation neither opens nor closes an
episode. Severity is the peak category: action 2, minor 3, moderate 4 (critical: Hub
push/SMS), major 5. Boundary-river gauges name both candidate municipios and go to
`needs_review`. These are observations against NWS thresholds, not issued warnings.

**Dashboard.** Sidebar → **NWS Hydromet**: source freshness (FRESH / STALE / FAILED /
NEVER), last attempt and success, source arithmetic, byte SHA-256, the latest error, a
**Refresh now** control (key-gated when `API_SECRET_KEY` is set), and the gauge table with
an in-flood filter. On **Map**, the **River gauges** layer colours gauges by flood category.

## Stage IV rainfall (wired)

| Step | Endpoint / file |
|---|---|
| Daily grids | `GET https://water.noaa.gov/resources/downloads/precip/stageIV/YYYY/MM/DD/nws_precip_{1day,last7days,last30days}_YYYYMMDD_pr.tif` |
| Registry | `config/hydromet_sources.v1.json` (`stage_iv_pr`: URL template, windows, cadence 24 h, stale after 48 h) |
| Ingest | `scripts/ingest_stage_iv_pr.py` (`--dry-run`, `--src-dir` + `--date`, `--data-dir`, `--lookback-days`, `--backfill-days`) |
| Schedule | `scripts/refresh.py` daily, weekly and all cadences, optional |

**The grid.** Each file is a 205 × 205 HRAP grid (polar stereographic, 4.76 km cells) with
four float32 bands in inches: observation, PRISM normal, departure from normal and
percent of normal. The GDAL `data_time` tag is the window's closing 12Z; a file whose tag
disagrees with its dated name fails closed. The run finds the newest day with a 1-day
file (looking back 4 days), fetches its 7- and 30-day files, and back-fills missing 1-day
files for the 3 days before it.

**Pipeline.** File bytes are hashed (and kept under `data/hydromet_snapshots/stage_iv_pr/`,
gitignored) before they are opened. A file must carry exactly the four named bands and a
`data_time` of 12:00 UTC on its file date, or the run fails closed. Each file is
summarised per municipio: mean and maximum observed rainfall and cell count over every
cell with an observation; mean PRISM normal, departure and percent of normal over the
cells that also carry a normal (PRISM covers land only, so offshore cells inside a coastal
polygon never skew the comparison).
Arithmetic per file is 78 municipio zones = RETAINED (valid cells) + UNRESOLVED. One
record per municipio × window × data day; a re-processed file supersedes the earlier
record for the same event. 1-day history is kept 33 days (the 72 h heavy-rain follow-up plus
30 days of closed-alert reporting); 7- and 30-day windows keep only
the newest day.

**Bindings and evidence.**

| Binding | Evidence class | Notes |
|---|---|---|
| zone → municipio, HRAP cell centres inside the Census polygon | `POINT_IN_POLYGON`, `FULLY_WITHIN` | every one of the 78 municipios holds at least one cell centre (Cataño: 1) |
| zone → municipio, cells the polygon only touches | `PROXIMITY`, `PARTIAL` | fallback for a municipio too small to hold a centre; alerts go to review |
| no cell at all | none (`UNRESOLVED` record) | never widened to island-wide |

**Alerts** (marker `_qpeheavy_`). One alert per municipio and 1-day window at a threshold:
municipio mean ≥ 3 in → severity 2, any cell ≥ 6 in → severity 3. Stage IV is a
post-event analysis published after the 12Z day closes, so these stay below the critical
push/SMS floor and serve turbidity, reservoir-inflow and landslide follow-up. An alert is
`active` for 72 h after the window ends, then `closed`. Coordinates are the municipio
centroid (`approximate`); linked assets are those in the municipio. The thresholds are
named constants in `src/aguayluz/hazard_adapters/stage_iv_qpe.py`.

**Dashboard.** **NWS Hydromet → Rainfall by municipio**: 1-, 7- or 30-day window, data
day picker (1-day history), municipio mean, wettest cell, PRISM normal, percent of
normal, cell count, heavy-rain flag, and the source file's SHA-256 and retrieval time.
The Stage IV source card shows freshness, arithmetic and **Refresh now**. On **Map →
Municipio fill → Rainfall**, municipios are tinted by the latest 1-day mean, with the
data day stated.

## USGS river rate of rise (wired)

A second river source on the same plane, from USGS rather than NWS: how fast each stream
gauge is rising. It covers the gap the NWPS category leaves (a river can go from base flow
to flood within an hour, and 34 NWPS gauges have no thresholds at all). Method, thresholds,
calibration and limits are in [`RIVER_RISE_MONITORING.md`](RIVER_RISE_MONITORING.md).

| Step | Endpoint / file |
|---|---|
| Readings | `GET https://api.waterdata.usgs.gov/ogcapi/v0/collections/continuous/items` — PR bbox, 00065 then 00060, last 6 h |
| Registry | `config/hydromet_sources.v1.json` (`usgs_river_rise`: cadence 15 min, stale after 2 h) |
| Thresholds | `config/river_rise_thresholds.v1.json` (classes, per-site overrides, calibration, `promotion.enabled`) |
| Ingest | `scripts/ingest_usgs_river_rise.py` (`--src`, `--data-dir`, `--now`, `--dry-run`, `--hydro-dir`) |
| Schedule | every `scripts/refresh.py` cadence, optional, right after the NWPS gauges |

It reads `data/nwps_gauge_state.jsonl` for NWPS thresholds and uses them only when the NWPS
stage equals the USGS reading at a common timestamp. It writes
`data/river_rise_state.jsonl` (one row per stream gauge) and `USGS_RISE:` episode records.

**Bindings and evidence.**

| Binding | Evidence class | Notes |
|---|---|---|
| revision → `USGS_<site>` asset | `STABLE_ID` | |
| revision → municipio | evidence of the asset's point-in-polygon binding | as for NWPS gauges |
| revision → `INTAKE:PRASA:…` / `PLANT:PRASA:…` in the gauge's HUC10 (`SAME_WATERSHED`) | `POINT_IN_POLYGON` | from the hydro feature inventory; cites the gauge and facility files by byte SHA-256; retained revisions are backfilled; same watershed, not a flow path or exposure. While the inventory's full-resolution HUC10 boundary check is current, a new edge records `spatial_state` (`FULLY_WITHIN` or `UNRESOLVED`) and cites the check ([`RIVER_RISE_MONITORING.md`](RIVER_RISE_MONITORING.md#the-same-relationship-on-the-hydromet-plane)) |

**Alerts** (`src/aguayluz/alert_promotion/river_rise.py`, marker `_riverrise_`). Rapid 2,
flash 3. One point is added, up to 4 (critical), only when an NWS Flash Flood Warning names
the gauge's municipio, the bound NWPS gauge reached minor flood stage, or minor stage was
projected within 60 minutes. Uncorroborated alerts go to `needs_review`. No alert is raised
until calibration enables promotion.

**Dashboard.** **NWS Hydromet → River rise**: every stream gauge's class, 15-minute /
1-hour / 3-hour rise, rate, time to action/minor stage, latency and a 6-hour sparkline, with
rising gauges first, a rapid/flash filter and the calibration state. Below it, every episode
lists the same-watershed intakes and plants the plane recorded, each opening on the Hydro
Inventory page, with the cited inventory files (SHA-256, and whether each still matches the
committed file) and the last run's watershed counts (`GET /hydromet/river-rise`:
`episodes[].watershed`, `watershed`). A gauge or facility that the hydro inventory's
full-resolution HUC10 boundary check does not find clear of every other HUC10 is marked with
its distance and position accuracy, and the check itself is cited (`boundary`,
`gauge_boundary`, `watershed.boundary_check`). The source card shows freshness, arithmetic and
**Refresh now**.

## Outdoor-condition sources (wired)

Six more registry entries share this plane's store, receipts and freshness, and each has
a source card on the **NWS Hydromet** page. They feed the per-municipio outdoor-conditions
layer; see [`OUTDOOR_CONDITIONS.md`](OUTDOOR_CONDITIONS.md) for bindings, states and the
composer.

| `source_id` | Ingest | Endpoint | Writes |
|---|---|---|---|
| `nws_surf_zone` | `scripts/ingest_nws_surf_zone.py` | `api.weather.gov/products/types/SRF/locations/SJU` → newest TJSJ product | records (`NWS_SRF:<zone>:<date>`, a revision only when the rip current risk or surf height changes; 7-day retention) + `data/outdoor_surf_state.jsonl` |
| `nws_marine_alerts` | `scripts/ingest_nws_marine_alerts.py` | `api.weather.gov/alerts/active?area=AM`, San Juan marine zones only | records (`NWS_MARINE:<VTEC event>`, closed by a TERMINATED revision; 14-day retention) |
| `ndbc_buoys` | `scripts/ingest_ndbc_buoys.py` | `ndbc.noaa.gov/data/latest_obs/latest_obs.txt` | `data/outdoor_buoy_state.jsonl` |
| `epa_uv` | `scripts/ingest_epa_uv.py` | `data.epa.gov/efservice/getEnvirofactsUVDAILY/ZIP/{zip}/JSON`, one ZIP per municipio | `data/outdoor_uv_state.jsonl` |
| `nws_gridpoint_heat` | `scripts/ingest_nws_gridpoint_heat.py` | `api.weather.gov/gridpoints/SJU/{x},{y}` at each municipio's internal point | `data/outdoor_heat_state.jsonl` |
| `airnow` | `scripts/ingest_airnow.py` (needs `AIRNOW_API_KEY`) | `airnowapi.org/aq/observation/latLong/current/` | `data/outdoor_aqi_state.jsonl` |

They run through one harness (`src/aguayluz/outdoor/runner.py`) with the same
discipline as the NWPS ingest: bytes frozen before parsing, arithmetic closed or a FAIL
receipt, `--src` offline, `--dry-run`. `scripts/ingest_nws_alerts.py` already covers the
island's land zones (High Surf Advisory, Rip Current Statement, Heat Advisory); the
marine ingest adds the AMZ7xx waters that `area=PR` never returns.

## Display-only map overlays

**Map → NWS live overlays** offers **NWS radar** and **NWS warnings**. The browser loads
them straight from CloudGIS as ArcGIS `export` image tiles:

| Overlay | Service |
|---|---|
| NWS radar | `https://mapservices.weather.noaa.gov/eventdriven/rest/services/radar/radar_base_reflectivity/MapServer` |
| NWS warnings | `https://mapservices.weather.noaa.gov/eventdriven/rest/services/WWA/watch_warn_adv/MapServer` (layer 1, all watches/warnings/advisories) |

They are off by default, so the map makes no request to NWS until one is turned on. The map
keeps what a person has switched on, except for a Guest, so an overlay that was left on is
requested again at the next visit. While shown, tiles are re-requested every 5 minutes, the
panel shows when they were requested and any tile failure, and it states they are not stored
or validated. They are classified
`client_only` in `.federation/gui-capabilities.json` (`nws-cloudgis-map-overlays`): no
backend, no ingestion, no alerts.

## Known limitations

- NWS issues no stage forecasts for Puerto Rico points; only observations are carried.
  NWM short-range streamflow exists for all 76 of the gauges' reaches
  (`/nwps/v1/reaches/{reachId}/streamflow`). [ADR-0005](adr/ADR-0005-river-flash-flood-lead-time-sources.md)
  found it, MRMS radar-only QPE and MRMS FLASH display-only: none gave both lead over the
  river-rise detector and a tolerable dry-season false-trigger rate. The NWS flash-flood
  warning remains the only lead-time signal carried. Showing NWM guidance and basin rainfall
  on River rise, without alerts, is described there as a follow-up.
- Gauges without published thresholds report `not_defined` and never raise a flood-category
  alert; the USGS river-rise source still grades how fast they rise.
- The first observed revision of a flood already in progress starts the episode at that
  observation, not at the true onset.
- Stage IV arrives after the 12Z day closes and is provisional; it reports rainfall that
  fell, not impact. HRAP cells are 4.76 km, so a municipio mean smooths convective peaks
  (the wettest-cell value is kept for that reason). PRISM normals cover land cells only.
- At 33 days of 1-day history the Stage IV rows add about 5 MB to the committed hydromet
  files; rows are written without null fields to keep that down.
