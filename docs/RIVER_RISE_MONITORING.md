# River rise monitoring (USGS rate of rise)

AguaYLuz grades how fast every Puerto Rico stream gauge is rising, every refresh, from
USGS instantaneous values. A sudden rise is the first sign of a flash flood that a gauge
can show, and it shows at gauges NWS has never given flood thresholds.

This is detection of an **observed** rise. It is not a forecast and not an NWS warning.

## Why

Before this, AguaYLuz raised a river alert only when NWPS reported a flood *category*
(`_nwpsflood_`, [`NWS_HYDROMET_INTEGRATION.md`](NWS_HYDROMET_INTEGRATION.md)). That has two
gaps:

- **Rate isn't measured.** A river can climb from base flow to action stage within an hour,
  and the category changes only when the threshold is crossed.
- **Many gauges have no thresholds.** 34 of the 118 NWPS gauges report `not_defined`, so they
  can never raise a flood alert.

No sub-daily stage history survived between the 15-minute refresh runs:
`data/nwps_gauge_state.jsonl` keeps one value per gauge, and the USGS readings files are
gitignored. Each run therefore reads its own 6-hour window.

## Source

| Item | Value |
|---|---|
| Endpoint | `GET https://api.waterdata.usgs.gov/ogcapi/v0/collections/continuous/items` |
| Query | PR bounding box, `parameter_code` 00065 (gage height, ft) then 00060 (discharge, ft³/s), `datetime` = last 6 h, `skipGeometry=true`, a `properties` list, `limit=10000`; a `next` link is followed |
| Registry | `config/hydromet_sources.v1.json` → `usgs_river_rise` |
| Ingest | `scripts/ingest_usgs_river_rise.py` (`--src`, `--data-dir`, `--now`, `--assets`, `--thresholds`, `--history-hours`, `--dry-run`) |
| Detector | `src/aguayluz/hazard_adapters/river_rise.py` (pure, stdlib + hazard plane) |
| Thresholds | `config/river_rise_thresholds.v1.json` |
| Schedule | every `scripts/refresh.py` cadence, optional, right after the NWPS gauges |
| Key | none; `USGS_API_KEY` (sent as `X-Api-Key`, never stored) raises the rate limit |

**Latency.** PR gauges relay over GOES satellite about once an hour, so readings arrive in
bursts of four 15-minute values. In a live probe on 2026-11-26, readings were 44 minutes
old at the median and 74 minutes at the 90th percentile. Add up to 15 minutes for the
cron and 5 minutes of dashboard polling. Every state row carries its own
`latency_minutes`.

**Rate limit.** Anonymous requests share a limit of 1,000 per hour per IP address. This
ingest makes 2 requests per run, about 192 a day.

## Method

Every feature is classified before anything is computed, and
`retained + excluded + unresolved` must equal the feature count or the run fails closed:

| Outcome | When |
|---|---|
| retained | instantaneous (`statistic_id` 00011) stage or discharge at a stream gauge |
| excluded | reservoir, lake or canal site (`utility_assets.asset_subtype` ≠ `stream_gage`); other parameter or statistic; a value USGS withholds and qualifies (e.g. `RATINGDEV`); an excluded qualifier (equipment, maintenance, backwater, ice, discontinued, seasonal); duplicate timestamp; a second time series for the same site and parameter; an interior spike |
| unresolved | no site, no time, no value, or a value that is not a number |

The excluded-qualifier list holds the legacy NWIS codes (`Eqp`, `Mnt`, `Bkw`, `Ice`, `Dis`,
`Ssn`, `***`). In the live probe and the backtests, the Water Data API reported only
`ESTIMATED`, `REVISED` and `EVENT` on stage, and `RATINGDEV` on withheld discharge. None of
those is excluded: estimated stage during a flood is still the best reading there is.

Per stream site, over the 6-hour window:

- **Lookup by time.** Gauges report every 5, 10 or 15 minutes. A value "1 hour ago" is the
  last reading in the 10 minutes up to that time, never "four readings back".
- **Rises.** Δ15 min, Δ1 h and Δ3 h, plus the least-squares rate over the last hour (at
  least 3 readings).
- **Spikes.** An interior reading more than 1 ft away from two neighbours that agree with
  each other is dropped. A newest reading that jumps more than 1 ft with less than 0.25 ft
  of rise in the half hour before it is `PENDING_CONFIRMATION`: the class is capped at
  ELEVATED for that run.
- **Discharge ratio.** Q now / Q minimum over 6 h, used only when the minimum is at least
  5 ft³/s and the rise at least 100 ft³/s. Discharge is computed from the same stage sensor
  through a rating curve, so it is never independent evidence. At FLASH it also needs an
  elevated stage rise.
- **NWPS datum check.** A site bound to an NWPS gauge (by `usgsId`) uses that gauge's
  thresholds only when the NWPS stage equals the USGS reading, within 0.1 ft, at a common
  timestamp. Otherwise the result is `FAIL` or `NO_COMMON_TIME`, and no NWPS threshold is
  used.
- **Headroom.** A big river whose action stage sits 15 ft above base flow can rise 2 ft in an
  hour without flooding. With a passing datum check, each class's stage thresholds are scaled
  by `fraction × (action stage − 6-hour minimum) / base 1-hour threshold`, clamped to
  `[1, 3]`. A site just below action stage never gets a hair trigger; the projection covers
  it instead.
- **Projection.** Minutes to NWPS action and minor stage at the current rate, only with a
  passing datum check, out to 180 minutes; 0 once the stage is already above.

**Classes** (defaults, unchanged by the calibration below; any one criterion is enough):

| Class | Δ15 min | Δ1 h | Δ3 h | Q ratio |
|---|---|---|---|---|
| ELEVATED_RISE | — | ≥ 1 ft | ≥ 2 ft | ≥ 3 |
| RAPID_RISE | ≥ 0.75 ft | ≥ 2 ft | ≥ 4 ft | — |
| FLASH_RISE | ≥ 1.5 ft | ≥ 4 ft | — | ≥ 5 with Δ1 h ≥ 1 ft |

**Data states.** Only `OK` and `PENDING_CONFIRMATION` can open an episode.

| State | Meaning |
|---|---|
| `OK` | fresh, enough readings |
| `PENDING_CONFIRMATION` | newest reading jumped without a prior rise |
| `STALE` | newest reading older than 150 minutes |
| `INSUFFICIENT` | fewer than 3 readings in the last hour, or no reading 1 h back |
| `NO_STAGE` | no stage series |
| `SUPPRESSED` | the site is suppressed in the thresholds config |

Per-site overrides in `config/river_rise_thresholds.v1.json` take a `scale`, a `suppress`
flag and a `note`.

- 50059050 (below the Carraizo dam), 50045010 (below the La Plata dam) and 50129254 (Río Loco below Lago Loco) carry notes, because releases raise their stage without rain.
- 50049620 (Quebrada Margarita, an urban creek) carries a note because it rises on brief showers.

## Episodes

A RAPID or FLASH rise opens one canonical event, `USGS_RISE:<site>:<onset>`. The onset is
the last base-level reading before the climb.

- A revision is written only when the peak class escalates, the minor-stage projection first
  fires (within 60 minutes, sticky), or the episode closes. The current class moves every
  run (RAPID ↔ FLASH during a storm) and stays in the state file.
- An episode closes once 90 minutes of observation time pass with no class and less than
  0.1 ft of rise in the last hour. A new rise resets that clock. A site with no fresh data
  holds its episode open, then closes it after 24 hours with `closed_reason=stale`.
- A new rise after a closed episode gets an onset after that episode's end.
- Closed episodes are pruned 35 days after they end, longer than the 30 days for which alerts
  report closed episodes.

## Alerts: same-watershed (HUC10) links

Each episode promotes into one `WEATHER_HAZARD` alert (`_riverrise_`,
`src/aguayluz/alert_promotion/river_rise.py`; severity and corroboration in
[`ALERT_SYSTEM.md`](ALERT_SYSTEM.md)). The alert links:

- the gauge, `USGS_<site>`;
- the utility assets in its municipio;
- the located PRASA intakes and filtration plants in the gauge's **HUC10**.

The HUC10 comes from the hydro feature inventory ([`HYDRO_FEATURE_INVENTORY.md`](HYDRO_FEATURE_INVENTORY.md)).
`scripts/build_alerts.py` reads `data/hydro/features_gauge.jsonl`, `features_intake.jsonl`
and `features_treatment_plant.jsonl` (`--hydro-dir`) into a HUC10 index
(`src/aguayluz/hydro_watershed.py`), and the promoter looks the gauge up in it by
its USGS site number.

- Intakes and plants are linked by their inventory ids (`INTAKE:PRASA:…`, `PLANT:PRASA:…`),
  sector `water`. They are not rows of `data/utility_assets.jsonl`. On the alert detail page
  (`dashboard/src/pages/AlertDetailPage.jsx`) each one is labelled "Hydro inventory · intake"
  or "· treatment plant" and opens its detail on the Hydro Inventory page
  (`/hydro-inventory?feature=<id>`), which shows what each source says about it.
- `covert_flags` gains `intake_dependency` only when at least one intake is in the gauge's
  HUC10. Plants alone never add it; `watershed_effect` is always set.
- The note says "Same watershed (HUC10 …)" and lists the facilities by name. It records the
  relationship as `SAME_WATERSHED` with evidence `POINT_IN_POLYGON`, because the gauge and each
  facility were each placed by point-in-polygon in the WBD HUC10 polygon. It never says a
  facility is downstream or affected.
- A gauge with no HUC10 in the inventory gets an "unresolved" note and no watershed links.
- Severity, corroboration, confidence and review status do not change.

### The full-resolution check on the alert

Those placements use the simplified HUC10 polygons. `build_alerts.py` also reads the
full-resolution check, `data/hydro/huc10_boundary_check.json`
([`HYDRO_FEATURE_INVENTORY.md`](HYDRO_FEATURE_INVENTORY.md#huc10-boundary-check)). When at least
one intake or plant is linked, the note adds one sentence that cites the check by its path,
the first 12 characters of its byte SHA-256, and its band:

| Check | Sentence after "Full-resolution WBD check (data/hydro/huc10_boundary_check.json, sha256 …, band 41.9 m):" |
|---|---|
| current, all clear | "the gauge and all 10 linked placements are clear of every other HUC10." |
| current, some not clear | "the gauge is clear of every other HUC10; 2 of 34 linked placements are not: Santa Isabel (treatment plant) AGREES_NEAR_BOUNDARY, 16.0 m from HUC10 2101000205; Esperanza (treatment plant) AGREES_NEAR_BOUNDARY, 30.3 m from HUC10 2101000205. Links are unchanged; where it is not clear, the check cannot confirm a shared HUC10." |
| current, gauge not clear | "the gauge is AGREES_NEAR_BOUNDARY, 9.7 m from HUC10 …, coordinates ±30.9 m; …" |
| stale (an input changed) | "stale (an input changed since it ran); the gauge and these placements are not checked." |
| absent | no sentence: the note is what it was without the check |

- Only `AGREES` is clear. Every placement that is not clear is named with its state, distance
  and nearest other HUC10, nearest first. The wording is `boundary_phrase` in
  `src/aguayluz/hydro_watershed.py`, the same one the plane edges use.
- It is a flag, not a filter. Links, `covert_flags`, severity, confidence and review status are
  the same with or without the check, and no `AlertEvent` field is added, so the federation
  alerts stream changes only in the note's text.
- An alert with no linked intake or plant gets no sentence, even when its gauge is near a
  boundary.
- The sentence is written when `build_alerts.py` runs. The scheduled refresh rebuilds every
  generated alert, so a new check reaches the notes on the next refresh.
- On 2026-12-20 the three alerts at gauge 50027600 (HUC10 `2101000204`) named the two plants
  above; the other six river-rise alerts read all clear.
- **On the alert detail page.** `dashboard/src/pages/AlertDetailPage.jsx` asks
  `GET /hydro/huc10-check?ids=…` about the linked intakes and plants, and marks each one
  the current check does not find clear the same way as on NWS Hydromet, for example "near a
  HUC10 boundary · 16 m from HUC10 2101000205 · position accuracy not published". The marks
  are worded in `dashboard/src/lib/huc10-boundary.js`, which both pages share.
  - A line above the links gives the band, the date of the check and how many are not clear.
  - It also says when the check is stale, when the server has none, or when the check
    could not be loaded. It never shows an unmarked list as clear in those cases.
  - When the check could not be loaded, a **Retry HUC10 check** button asks the server
    again without leaving the alert. The request does not poll or refetch on window focus,
    so this button is how to recover once the server is back. It is disabled while a
    request is in flight.
  - The page reads the check live, so its marks can be newer than the note, which was
    written at the last refresh.

### The same relationship on the hydromet plane

`scripts/ingest_usgs_river_rise.py` also writes the relationship to
`data/hydromet_relationships.jsonl`. It reads the same three inventory files (`--hydro-dir`,
default `<data-dir>/hydro`) with the same index, and gives every episode revision one edge per
located intake or plant in the gauge's HUC10:

- `SAME_WATERSHED`, revision → `INTAKE:PRASA:…` / `PLANT:PRASA:…` (`FACILITY`), evidence
  `POINT_IN_POLYGON`, `effective_from` the revision's start. `method` names the site, the
  facility and the HUC10, and says the polygons are simplified and that the edge is not a flow
  path.
- **Citations.** The edge cites two manifestations: the gauge file and the facility's file
  (`HYDROMET:hydro_inventory:<sha>`, `source_system` "Hydro feature inventory (data/hydro)",
  `source_url` `data/hydro/features_<type>.jsonl`). Each hashes the exact bytes the index was
  parsed from. No snapshot is kept: the files are committed, so git history holds every hashed
  version. The integrity check fails a run whose edge cites a manifestation that is missing.
- **Full-resolution check.** `data/hydro/huc10_boundary_check.json` may be current, that is,
  every file it read still hashes the same
  ([`HYDRO_FEATURE_INVENTORY.md`](HYDRO_FEATURE_INVENTORY.md#huc10-boundary-check)). If so, a
  new edge also records the check:
  - `spatial_state` is `FULLY_WITHIN` when the gauge and the facility are both `AGREES` (same
    HUC10 at both resolutions, and clear of the 41.9 m band and of any published coordinate
    accuracy). Otherwise it is `UNRESOLVED`.
  - `method` gains each end's verdict, e.g. "full-resolution WBD check: gauge farther than
    41.9 m from another HUC10; treatment_plant AGREES_NEAR_BOUNDARY, 16.0 m from HUC10 …".
  - The edge cites the check as a third manifestation (`source_record_id`
    `huc10_boundary_check.json`).

  With no check, or a stale one, `spatial_state` is left unset. The receipt's
  `watershed.boundary_check` says `current`, `stale` or `absent`. Edges already on the plane
  are never rewritten, so the edges recorded before the check existed carry no
  `spatial_state`.
- **Backfill.** Each run also adds the edges that retained revisions lack, for example revisions
  written before the edges existed, or while the inventory was absent. The edge id is fixed by
  revision, predicate and facility, so a second run adds nothing, and an edge keeps the
  citation it was written with after the inventory is rebuilt. Retention removes an episode's
  edges with its revisions.
- Without `features_gauge.jsonl` no edge is written and the receipt says `inventory: absent`. A
  gauge with no HUC10 gets no edge and is listed in `watershed.sites_unresolved`. The receipt
  also counts `edges_added` and `backfilled`.
- These inventory manifestations are cited evidence, not a monitored source: the
  `source_monitors` export never reports them (`HYDROMET_DERIVED_SYSTEMS` in
  `scripts/federation_export.py`).
- **In the app.** The River rise panel of the NWS Hydromet page
  (`dashboard/src/pages/HydrometPage.jsx`) lists every episode, open or closed, with the
  intakes and plants the plane recorded for its current revision. Each opens on the Hydro
  Inventory page, and each edge's method is its tooltip. A note above the list gives the
  number of edges recorded, the last run's `watershed` counts and unresolved gauges, and each
  cited file with its SHA-256, row count and when it was read. A file whose bytes on disk no
  longer match the cited hash is marked "older than the committed file"; its edges keep the old
  citation until the episode gets a new revision.
- **HUC10 boundary marks.** Each gauge, intake and plant that the current full-resolution
  check does not find clear of every other HUC10 is marked. An example is "near a HUC10
  boundary · 16 m from HUC10 2101000205 · position accuracy not published". The episode summary
  counts the placements to check, and each link also shows the `spatial_state` its edge
  recorded. A line above the list cites the check: its path, SHA-256, band and date, and the
  changed inputs when it is stale.
- **Where the data comes from.** `GET /hydromet/river-rise` returns `episodes[].watershed`
  with each item's `boundary` and `spatial_state`, and the episode's `gauge_boundary`. It also
  returns `watershed` with `boundary_check`. It reads the persisted edges, not the current
  inventory; `boundary` is what the check says now.

The alert link and the plane edge come from the same index. The alert is built from the
inventory as it is when `build_alerts.py` runs, and the edge keeps the inventory bytes it cited.
Neither is exposure: the plane's causality firewall never lets `SAME_WATERSHED` stand in for
confirmed exposure or causation.

Coverage on 2026-12-06: all 1,085 USGS stream gauges in `utility_assets` resolve to a HUC10.
Of the 81 sites with live stage readings, 77 sit in a HUC10 with at least one intake. The
other 4 (Río Piedras and Río Bayamón sites, HUC10 `2101000505`) share it with one filtration
plant (Sergio Cuevas) and no intake. The inventory places 138 PRASA intakes and 114 PRASA
filtration plants; the most in one HUC10 is 20 intakes and 14 plants.

## Files

| File | Committed | Content |
|---|---|---|
| `data/river_rise_state.jsonl` | yes | one row per stream site, rewritten every run: binding, NWPS link, latest reading, latency, data state, metrics, projection, class, thresholds applied, the open episode and its quiet clock, and a 25-point 15-minute grid of stage and discharge |
| `data/hydromet_records.jsonl` | yes | `USGS_RISE:` episode revisions (`RIVER_STAGE_RATE_OF_RISE`, provisional); opening and closing revisions embed the series |
| `data/hydromet_relationships.jsonl` | yes | `SAME_LOCATION → USGS_<site>` (STABLE_ID), `SPATIALLY_INTERSECTS → <GEOID>` and `SAME_WATERSHED → INTAKE:/PLANT:` (POINT_IN_POLYGON; `spatial_state` from the HUC10 boundary check on edges written while it is current) per revision |
| `data/hydromet_manifestations.jsonl`, `data/hydromet_receipts.json` | yes | byte SHA-256 of each response and of each cited hydro-inventory file; the run receipt (arithmetic, latency p50/p90, classes, episode actions, watershed edges) |
| `data/hydromet_snapshots/usgs_river_rise/` | no | raw response bytes, pruned each run to the responses still referenced |

Municipio binding uses point-in-polygon on the asset coordinates, corroborated by the
asset's NWIS municipality. A disagreement stays `UNRESOLVED`.

## Calibration

`scripts/calibrate_river_rise.py` replays the live detector over historical USGS readings
as if it ran every 15 minutes, each run seeing only readings at least 45 minutes old. It
scores three kinds of window:

| Window | What is measured |
|---|---|
| Storms (Fiona 2022, María 2017) | NWPS action-stage crossings at same-datum gauges, classed by what was observable before the crossing reading: `rising_limb` (the hour before already rose ≥ 1 ft), `step` (the crossing reading is the first anomaly, so nothing on the same feed can precede NWPS), `gradual`, `no_data`. A hit is an episode open by the first 15-minute run that could see the crossing, which is when the NWPS category changes. |
| NWS Flash Flood Warnings (from `data/service_events.jsonl`) | whether a stream gauge in a warned municipio opened an episode during the warning |
| Dry-season fortnights (February and March 2026) | rapid/flash episodes per gauge per 30 days, each labelled by the NWS flood products around it (`--nws-products`): one for the gauge's own municipio (`local`), only elsewhere on the island within ±6 h (`island`, a rain day), or none (`none`) |

"Dry season" is not "no rain": NWS San Juan issued 21 flood products between 1 and 19
February 2026, including Flash Flood Warnings on 2 and 15 February. The labels come from the
Iowa Environmental Mesonet archive of NWS VTEC events
(`https://mesonet.agron.iastate.edu/json/vtec_events.py?wfo=TJSJ&year=2026`, T4 aggregation of
T1 NWS products), used only to label the backtest.

Promotion is enabled only when:

- at least 5 rising-limb storm crossings are labelled;
- at least 80% of them are hits;
- at most 0.5 dry-season episodes per gauge per 30 days carry no NWS flood product anywhere
  (`none`).

### Result (recorded 2026-11-27, `config/river_rise_thresholds.v1.json`)

**CALIBRATED_PASS**, so promotion is on (`promotion.enabled: true`). Thresholds are the
defaults above, unchanged.

| Window | Measure | Result | Confidence |
|---|---|---|---|
| Fiona 2022 + María 2017 (79 and 77 gauges with data) | rising-limb action-stage crossings with an episode open by the NWPS run | **82 / 93 (88.2%)**; 70 flagged before NWPS could see the crossing, median lead **30 min** | medium-high: two storms, T1 approved USGS data, constant 45-minute replay latency |
| same | step crossings (first anomaly *is* the crossing) | 10 / 14 open by the NWPS run; 5 ahead | context only: no detector on the same feed can lead NWPS here |
| same | gradual climbs to action stage | 10 / 25 | context only: the NWPS category covers these |
| February 2026, 1–14 (80 gauges, 1,087.5 gauge-days) | rapid/flash episodes | 73: 17 local, 46 island, 10 none (0.28 per gauge per 30 days) | medium: provisional data |
| March 2026, 1–14 (1,086.1 gauge-days) | rapid/flash episodes | 21: 1 local, 6 island, 14 none (0.39 per gauge per 30 days) | medium |
| Both fortnights (2,173.6 gauge-days) | episodes with no NWS flood product anywhere | **24, 0.33 per gauge per 30 days** (criterion ≤ 0.5) | medium |
| 2026 NWS Flash Flood Warnings (Mayagüez 9 Aug, Aguada–Moca 19 Sep, Naguabo 19 Nov) | an episode at a stream gauge in a warned municipio during the warning | **1 of 3**: Río Culebrinas (50147800) opened a FLASH episode on the run of the 19 Sep warning. Each warned area had a single gauge with data. | low: three cases; report-only, not a criterion |

Of the 24 dry-season rises with no NWS product anywhere:

- 9 moved through 8 eastern gauges in sequence on the morning of 9 March 2026 (Naguabo, Fajardo, Luquillo, Río Grande, Caguas). That is a coherent rain band NWS issued no product for.
- 8 more came as pairs of gauges on the same river or basin rising together. A sensor fault does not do that.
- The rest are single sites:
  - below a dam or reservoir: 50059050 Carraizo, 50045010 La Plata, and 50129254 Río Loco below Lago Loco (2 rises);
  - 50049620, Quebrada Margarita in Guaynabo (5 across both fortnights), an urban creek that rises on brief showers.

  All of these carry a site note, which an alert repeats.

A Flash Flood Warning is mostly about urban and small-stream flooding, so a warned
municipio's one river gauge often does not rise sharply. This is why a warning corroborates a
rise, not the other way round.

**Blind spots of the backtest:**

- The replay latency is a constant 45 minutes. The live feed arrives in hourly bursts, so a jump in the last reading of a burst can wait up to an hour for confirmation.
- Crossings are labelled against today's NWPS thresholds.
- Municipio matching of NWS products ignores upstream rain, which is why the `island` tier exists.
- The labels come from an aggregator (IEM) of NWS products, not from NWS directly.

To stop river-rise alerts, set `promotion.enabled` to `false`. The state file and the
dashboard show every class either way.

## Limits and blind spots

- **About an hour behind.** Readings are 40–75 minutes old when they arrive, so the river may
  already have crested. Radar rainfall, MRMS FLASH and NWM forecasts were assessed as earlier
  signals in [ADR-0005](adr/ADR-0005-river-flash-flood-lead-time-sources.md). None is wired:
  each gave lead at thresholds that also fire too often without a rise.
- **Provisional data.** USGS revises it later. A sensor fault that passes the spike guard can
  grade as a rise.
- **Dam releases** raise stage without rain (e.g. 50059050 below Carraizo).
- **Projection needs NWPS thresholds.** About 80 stream sites are read, and only those bound to
  an NWPS gauge with thresholds and a passing datum check get a projection.
- **Same watershed is not a flow path.** No stream-network routing is done. A HUC10 holds
  intakes above the gauge, below it and on other streams: HUC10 `2101000507`, around the Río
  de la Plata gauge 50043000, holds both Lago Carite and the La Plata intakes. A link says the
  facility shares the gauge's HUC10, nothing about whether the rise reaches it.
- **Only the 2020 layer of PRASA facilities is placed.** EPA SDWIS lists 690 intakes and 1,648
  treatment plants with no coordinates, so they get no HUC10 and are never linked. The layer
  is a May 2020 snapshot, published in ArcGIS Online by a HORNE LLP account and not by PRASA
  (see [Sources](HYDRO_FEATURE_INVENTORY.md#sources)).
- **HUC10 boundaries are simplified** (0.0003°), up to 41.9 m from the full-resolution WBD
  line. The [HUC10 boundary check](HYDRO_FEATURE_INVENTORY.md#huc10-boundary-check) found:
  - no intake or plant placed differently at full resolution;
  - no edge on the plane on 2026-12-15 that changes membership;
  - two linked plants within the band.

  The layer states no position accuracy, so a facility near a boundary can be checked but
  never settled. The alert note and the alert detail page name both plants; the links stay.
- **Burst arrival.** A rise that starts in the last reading of a burst may wait for the next
  burst to be confirmed.
