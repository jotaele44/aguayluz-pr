# ADR-0005: Lead-time sources for river flash-flood monitoring

- Status: Proposed
- Date: 2026-12-08
- Decision scope: Assessment only. Nothing is ingested, and no alert or dashboard changes.
- Base: `main@d0626c97ecf178f1177e00fa7cc3b7d0167731a1` (the `data/` files the backtest read)
- Issue: [jotaele44/aguayluz-pr#468](https://github.com/jotaele44/aguayluz-pr/issues/468)
- Evidence: [`docs/evidence/lead-time-sources-20261206/`](../evidence/lead-time-sources-20261206/README.md)

## Context

The USGS river rate-of-rise detector ([`RIVER_RISE_MONITORING.md`](../RIVER_RISE_MONITORING.md))
grades a rise that has already happened. Readings come over the GOES relay 40–75 minutes after
they are taken (p50 47 min, p90 62 min), so it reports a rise about an hour late. In the
committed calibration it was ahead of NWPS on 70 of 93 Fiona and María rising-limb crossings,
by a median of 30 minutes. Today the only lead-time signal the repository carries is the NWS
Flash Flood Warning (FFW).

Issue #468 asks whether an upstream source fires before the detector, early enough to matter.
Four signals from three sources were tested:

1. **MRMS radar-only QPE**, Caribbean domain: rain that has already fallen on a gauge's basin.
2. **MRMS FLASH**, Caribbean domain:
   - CREST maximum unit streamflow;
   - the 1-hour QPE-to-FFG ratio.
3. **NWM short-range streamflow** for Puerto Rico, served per reach by NWPS.

Evidence tiers:
- **T1:** primary records and live data captured for this ADR.
- **T2:** NOAA operational documentation.
- **T4:** secondary analysis, including the metrics this backtest derives.

## What the sources are (T1 live probe, 2026-12-06 15:33:25–15:34:26Z, 347 requests, all HTTP 200)

| Source | Endpoint | Form | Cadence | Latency, p90 (exact HEAD) | Puerto Rico coverage |
|---|---|---|---|---|---|
| MRMS RadarOnly_QPE_15M | `https://mrms.ncep.noaa.gov/2D/CARIB/RadarOnly_QPE_15M/` | GRIB2.gz, 0.01° (3000×1500) | 15 min | 4.25 min | whole island |
| MRMS RadarOnly_QPE_01H | same tree | GRIB2.gz, 0.01° | 2 min | 2.35 min | whole island |
| MRMS MultiSensor_QPE_01H Pass1 / Pass2 | same tree | GRIB2.gz, 0.01° | 60 min | 14.85 / 55.9 min | whole island |
| MRMS FLASH_CREST_MAXUNITSTREAMFLOW | same tree | GRIB2.gz, 0.005° (6000×3000), m³ s⁻¹ km⁻² | 10 min | 0.97 min (AWS mirror 1.42) | whole island |
| MRMS FLASH_QPE_FFG01H | same tree | GRIB2.gz, 0.01° | 2 min | 4.47 min (AWS mirror 5.70) | 7543 of 7616 land cells valid |
| NWM short-range via NWPS | `https://api.water.noaa.gov/nwps/v1/reaches/{reachId}/streamflow` | JSON, ft³/s, 48 hourly values | 4 cycles a day | AWS files complete 147–199 min after the cycle; NWPS serves the cycle 12–18 min after that (2026-12-08 12Z; at most 23 min on 12-06) | 76 of 76 gauge reaches; medium and long range empty |

Further T1 checks from the same probe:

- **NCEP listing minute.** It agreed with the HEAD `Last-Modified` for every file sampled (0
  mismatches).
- **Historical archive.** The AWS `noaa-mrms-pds` archive starts 2020-10-14.
  - It was complete for every event day checked, except FLASH_QPE_FFG01H on 2026-02-02 and
    2026-02-03, which hold 719 of 720 files each.
- **NWM history.**
  - AWS `noaa-nwm-pds` holds NWM short-range Puerto Rico files from 2025-01-01. Google Cloud
    `national-water-model` holds 2022.
  - On 2026-09-19, the GCS `updated` time minus the AWS `LastModified` time ran from −6.5 to
    +5.5 min (p50 −1.4 min) over 192 files. This is why GCS times stand in for 2022
    availability.

## What NOAA documents (T2)

- **NWM versions for Puerto Rico.**
  - **v2.1:** first coverage of Puerto Rico ([SCN 20-119](https://www.weather.gov/media/notification/pdf2/scn20-119nwm_v2.1_aad.pdf), April 2021). It ran 06Z and 18Z cycles out to 48 h and assimilated 83 USGS gauges. **Hurricane Fiona (2022) therefore ran on v2.1.**
  - **v3.0:** MRMS forcing for the Puerto Rico analysis ([SCN 23-76](https://www.weather.gov/media/notification/pdf_2023_24/scn23-76_national_water_model_v3.0_aab.pdf)).
  - **v3.1** ([SCN 26-64](https://www.weather.gov/media/notification/pdf_2026/scn26-64_Updated_National_Water_Model_V3.1_aaa.pdf), effective 2026-08-18 12Z):
    - adds 00Z and 12Z cycles;
    - uses NBM instead of WRF-ARW as the supplemental precipitation;
    - assimilates USGS observations into the first forecast hours;
    - keeps the horizon at 48 h.
- **MRMS v12.0** ([SCN 20-72](https://www.weather.gov/media/notification/pdf2/scn20-72mrms_v12_aaa.pdf), 2020-10-14) extended QPE and FLASH to the Caribbean. Its [supplement](https://www.nco.ncep.noaa.gov/pmb/changes/MRMS_SCN_v12.0_Upgrade_Supplemental.pdf) says the Puerto Rico FFG values "are not updated automatically", i.e. they are **static**.
- **Multi-sensor QPE latency.** MRMS v12.1 set Pass1 at 20 min and Pass2 at 60 min. The [WDTD page](https://vlab.noaa.gov/web/wdtd/-/multi-sensor-qpe) calls multi-sensor QPE "not as useful during flash flood warning operations".
- **CREST maximum unit streamflow** ([WDTD](https://vlab.noaa.gov/web/wdtd/-/maximum-unit-streamflow)):
  - It is the maximum from 30 minutes before model runtime to 12 hours after it.
  - It is forced by radar-only QPE, and "rainfall forcing is stopped at the model initialization time", so there is no QPF.
- **CREST thresholds come from CONUS cases.**
  - The [NWS Memphis study](https://www.weather.gov/media/meg/FLASH_Extended_Abstract_2022.pdf) gives 2.0 m³ s⁻¹ km⁻² as a lower bound for FFW issuance and notes that it "assumes zero lead time".
  - The [same office's poster](https://www.weather.gov/media/meg/FLASH_Poster.pdf) puts significant flash flooding above 6.
  - No Puerto Rico threshold was found.
- **FFG ratio units.** The NSSL GRIB2 table ([`UserTable_MRMS_v12.2.csv`](https://github.com/NOAA-National-Severe-Storms-Laboratory/mrms-support/blob/3edf7c25f503f81a12eb179dbbd3d4dae607e477/GRIB2_TABLES/UserTable_MRMS_v12.2.csv), line 141) lists FLASH_QPE_FFG01H as "non-dim". The stored values are on a ×100 scale (T1, [`ffg_units_check.json`](../evidence/lead-time-sources-20261206/ffg_units_check.json)):
  - Read as percent, the Fiona 18Z file implies a 1-h FFG of 25.0 / 34.8 / 41.3 mm (p10/p50/p90). That matches SERFC's county FFG for Puerto Rico, FFGSJU: 0.8–1.7 in, or 20–43 mm (T4, read through IEM).
  - Read as a ratio, it implies 0.35 mm.

## Method (fixed before scoring)

**Reference.** The detector's own replay is used. `scripts/calibrate_river_rise.py` is imported
unchanged and run at a 45-minute latency. It reproduces the committed calibration exactly
(93 crossings, 82 hits, 70 ahead of NWPS, median 30 minutes).

**Events.**
- Hurricane Fiona, 2022-09-17 to 09-20: 44 rising-limb action-stage crossings.
- The three 2026 Flash Flood Warnings: Mayagüez on 9 August, Aguada–Moca on 19 September and
  Naguabo on 19 November.
- The dry fortnight 2026-02-01 to 02-15.
- María 2017 is not used. It predates both MRMS Caribbean coverage and NWM coverage of Puerto Rico.

**Basins.** StreamStats was run per gauge, and a basin was kept only if its area came within
±25% of the USGS drainage area. Of 81 sites:
- 62 were accepted:
  - 15 at the published coordinate;
  - 47 after an area-checked search of the stream grid, within 245 m of it.
- 19 were unresolved:
  - 4 because USGS publishes no area;
  - 15 because no pixel came within the tolerance.

**Triggers.**
- **Gridded sources.** A trigger becomes available at its valid time plus the p90 latency of
  the NCEP listing, plus 1 minute because the listing is stamped to the minute. That makes QPE
  5 min, FLASH 2 min and FFG 6 min.
- **NWM.** A cycle becomes available when the last of its 48 files was published. Only
  forecast points valid at or after that time count toward a trigger, because a wired trigger
  could act only on those. The points already past (about f001–f003) are dropped. An exceedance
  is matched to river-rise episodes at its forecast valid time.

| Source | Trigger |
|---|---|
| Radar-only QPE | Basin-mean 1-hour depth (four 15-minute files) ≥ 10, 20 or 30 mm |
| FLASH CREST | Basin maximum ≥ 1, 2 or 6 m³ s⁻¹ km⁻². 2 and 6 are the CONUS bounds; 1 is a sensitivity floor |
| FFG ratio | Basin maximum ≥ 0.5 or 1.0 (published value ÷ 100) |
| NWM | Any available cycle forecasting the NWPS action flow within ±6 h of the crossing |

**Sampling.**
- QPE (15 min) and NWM: every file.
- FLASH CREST: every file (10 min) in events, every third file (30 min) in the dry fortnight.
- FFG, a 2-minute product: one file in five (10 min) in events, one in fifteen (30 min) in the
  dry fortnight.

**Criteria.** All legs must hold at one threshold, because a wired trigger uses one threshold.

- **Wire it.** All three must hold:
  - latency well below the USGS feed;
  - on at least 60% of Fiona rising-limb crossings, the trigger is available at least
    30 minutes before the detector opens, or before NWPS could show the crossing where the
    detector never opened. A crossing with no trigger counts against;
  - at most 0.5 dry-season triggers per basin per 30 days with no river-rise episode at that
    gauge within −3/+6 h.
- **Display only.** Coverage exists, but a lead or false-alarm leg fails.
- **Not usable.** Any one of:
  - no coverage;
  - latency that cancels the lead;
  - no skill: POD below 50%, or peak ratios outside 0.5–2 for most reaches.

A dry-season trigger with no river rise is **not proven false**: February 2026 carried 21 NWS
flood products. It is counted against the source because a river-rise trigger exists to predict
a river rise.

**NWM and the latency leg.** NWM files arrive 2.5–3.5 hours after the cycle, and NWPS serves
them 12–18 minutes later. That is longer than the USGS feed. But each cycle forecasts 48 hours
ahead, so for NWM the latency leg is read as "lead net of latency", which is what the crossing
leg already measures. NWM fails on the dry leg, so this reading does not change its decision.

## Results (T4; [`backtest_results.json`](../evidence/lead-time-sources-20261206/backtest_results.json))

Fiona has 79 action-stage crossings, 44 of them on a rising limb. The scoring covered:
- **Gridded sources:** 54 of the 79, including 28 of the rising-limb ones. 23 were at gauges
  without an accepted basin, and 2 had under 80% series coverage.
- **NWM:** 74 of the 79, including 43 rising-limb. 5 were at gauges with no reach or no action
  flow.

| Source, threshold | Fiona crossings ≥30 min ahead | Median lead over the detector | Dry-season triggers without a river rise, per basin per 30 d | Legs met |
|---|---|---|---|---|
| QPE ≥ 10 mm | 21 / 28 (75%) | 85 min | 0.81 (49 onsets, 23 without) | lead only |
| QPE ≥ 20 mm | 6 / 28 (21%) | 10 min | 0.11 | dry only |
| QPE ≥ 30 mm | 4 / 28 (14%) | −5 min | 0.11 | dry only |
| FLASH CREST ≥ 1 | 25 / 28 (89%) | 210 min | 3.23 | lead only |
| FLASH CREST ≥ 2 | 21 / 28 (75%) | 118 min | 1.55 | lead only |
| FLASH CREST ≥ 6 | 13 / 28 (46%) | 43 min | 0.11 | dry only |
| FFG ratio ≥ 0.5 | 25 / 28 (89%) | 174 min | 4.11 | lead only |
| FFG ratio ≥ 1.0 | 14 / 28 (50%) | 59 min | 1.12 | neither |
| NWM ≥ action flow | 39 / 43 (91%) | 2663 min (44 h) | 4.97 (166 onsets over 63 reaches) | lead only |

The three 2026 Flash Flood Warnings each had one scored gauge in the warned area. The
first-trigger leads over the warning's issue time were:

| Trigger | 9 Aug | 19 Sep | 19 Nov |
|---|---|---|---|
| QPE ≥ 10 mm | +32 min | +60 min | none |
| FLASH ≥ 2 | +40 min | +118 min | none |
| FFG ≥ 0.5 | +36 min | +134 min | +275 min |

**NWM skill.**
- **Fiona action-flow contingency:** 64 hits, 0 misses, 0 false alarms and **0 correct
  negatives**. Every gauge with an action flow reached it, so discrimination is not tested.
- **The three FFWs, at the warned-area gauges** (`warned_reaches`): 0 hits, 2 misses, 1 correct
  negative.
  - 9 Aug: 50136400 peaked at 169 cfs against a 1,316 cfs action flow, and NWM forecast 64 cfs.
    Correct negative.
  - 19 Sep: 50147800 reached 8,010 cfs against 2,661. The largest forecast point still ahead
    of its cycle was 1,283 cfs. Miss. The 7,030 cfs that once scored this as a hit was in points
    already past when their cycle was published.
  - 19 Nov: 50075500 reached its 137 cfs action flow exactly, and NWM forecast 94 cfs. Miss.
    50075000 had no observations.
- **Island-wide during the three warning windows** (every gauge with an action flow, not only
  the warned areas): 0 hits, 3 misses and 2 false alarms.
- **Peak ratio (forecast over observed).** The share of Fiona reach-cycles within 0.5–2:

  | Lead bucket | Share within 0.5–2 | Median absolute timing error |
  |---|---|---|
  | 0–12 h | 0.69 | 5.0 h |
  | 12–24 h | 0.72 | 10.8 h |
  | 24–48 h | 0.49 | 6.0 h |

- **Why the Fiona lead is about 44 h.** The hurricane was in the NWP forcing two days out, so
  that lead comes from the synoptic forecast and does not show flash-flood skill.
- **February 2026.** NWM forecast action flow on 284 reach-cycles. The exceedances cluster on
  02-03 to 02-05 and 02-08; the river-rise episodes cluster on 02-02, 02-12 and 02-14.
- **Post-hoc sensitivity, not used for the decision.** The dry-season rate stays above 0.5
  under every variant tried:
  - 1.36 with only forecast leads ≤ 12 h and a ±24 h association window;
  - 0.92 with only leads ≤ 6 h and ±24 h.

**Rainfall coherence** ([`coherence_fiona_24h.json`](../evidence/lead-time-sources-20261206/coherence_fiona_24h.json)).
Over 62 basins for Fiona's 24 hours ending 2022-09-19 12Z:
- **Radar-only QPE** reached a median of **0.73** of Stage IV (IQR 0.71–0.76), with no range
  trend from TJUA.
  - This is a lower bound: two of the 96 fifteen-minute files carry no valid value over any
    basin. They are 2022-09-18 19:00Z, 20 minutes before landfall, and 09-19 02:15Z.
- **FFG ratio:** blank at 19:40–20:00Z and 03:00–03:20Z.
- **FLASH CREST:** valid in every file.
- **MultiSensor Pass2:** 0.94 of Stage IV.

## Decision

No source is wired. Each one meets the lead leg at its lower thresholds and the false-alarm leg
at its higher ones. None meets both at the same threshold. Following the issue, **no ingest is
built.**

| Source | Decision | Confidence | Why |
|---|---|---|---|
| MRMS radar-only QPE | **Display only** | 75% | Coverage and latency are good (4 min). 10 mm leads on 75% of crossings but fires 0.81 times per basin per 30 days without a rise; 20 mm is quiet but leads on 21%. It under-reads Fiona by about a quarter and drops files at landfall. |
| MRMS FLASH CREST max unit streamflow | **Display only** | 75% | Best latency (1 min), and the only gridded product with no gaps through landfall. 2 leads on 75% but fires 1.55 times per basin per 30 days; 6 is quiet but leads on 46%. Thresholds are CONUS-derived; dry counts at 30-minute sampling are a lower bound. |
| MRMS FLASH QPE-to-FFG ratio | **Display only, lowest priority** | 80% | The PR FFG is static, its scale is inferred, and it fails the dry-season leg at both thresholds (4.11, 1.12). |
| NWM short-range via NWPS | **Display only** | 80% | Long lead on Fiona came from the synoptic forecast; at the warned gauges of the three convective warnings it had 0 hits, 2 misses and 1 correct negative. It fires without a river rise 5 times per reach per 30 days, and at least once under every variant tried. Not "not usable": island-wide POD over every scored window is 64 of 67. At the warned gauges it is 0 of 2, too few to apply the 50% rule, and the reason confidence is not higher: more convective misses would make it not usable. Peak ratios fall within 0.5–2 for most reach-cycles up to 24 h, except Naguabo 12–24 h at 0.42. |

Confidence is the estimated probability that the decision would stand with a second storm and
another dry season. Every row has one hurricane, one fortnight and 28 to 43 crossings behind it.

## Consequences

### Positive

- The detector stays the only automated river signal. Its promotion rules and false-alarm
  budget are untouched.
- Each source now has a measured latency, a measured archive and a reproducible backtest
  ([`backtest_lead_time.py`](../evidence/lead-time-sources-20261206/backtest_lead_time.py)), so
  re-testing after the next storm is one command per stage.
- The catalog in [`NWS_HYDROMET_INTEGRATION.md`](../NWS_HYDROMET_INTEGRATION.md) now records the
  sources and the static PR FFG.

### Negative

- The lead-time gap remains: a river can still be at flood before the detector sees the rise.
  Flash Flood Warnings are still the only lead signal.
- A display-only follow-up would need a GRIB2 decoder (eccodes/pygrib) for the MRMS products, a
  dependency the repository does not have today.

## Follow-up (described here, not built)

1. **NWM per-reach guidance on River rise.** Show the latest NWPS short-range hydrograph against
   the action flow beside each bound gauge, labelled as model guidance.
   - It would be a registry source in `config/hydromet_sources.v1.json`: four cycles a day,
     stale after 8 h.
   - It would raise no alert.
2. **Basin rainfall and FLASH context on River rise.**
   - Per accepted basin, show the radar-only 1-hour depth and the FLASH CREST basin maximum,
     with their valid time.
   - Basins come from the area-checked set in
     [`basins.json`](../evidence/lead-time-sources-20261206/basins.json).
   - It would raise no alert.
3. **Re-test before any wiring.** Re-run the backtest on the next wet-season storm under NWM
   v3.1, and on a second dry window. Thresholds between those tested (QPE 15 mm, FLASH 3–4) may
   pass both legs. They were not tried here because choosing a threshold from the scored storm
   would fit it to that storm.

## Rejected alternatives

- **Wire QPE ≥ 10 mm or FLASH ≥ 2 as an alert trigger.** Both fail the pre-registered
  false-alarm limit, by 1.6× and 3× respectively.
- **Wire NWM exceedance of action flow.** Its dry-season rate is 10 times the limit, and at the
  warned gauges it forecast neither of the 2 convective warnings that reached action flow.
- **Use multi-sensor QPE.** Pass2's latency (56 min) is as long as the USGS feed it would have
  to beat. Pass1 (15 min) is hourly.
- **Search thresholds on Fiona.** With one storm, that would choose the threshold from the
  answer.

## Blind spots

- **One storm.** The lead leg rests on Fiona alone; 28 of its 44 rising-limb crossings are
  scored for the gridded sources.
- **One dry window.** The false-alarm leg rests on February 2026 only.
- **Undercounted dry triggers.**
  - FLASH and FFG are sampled every 30 minutes in the dry window, so their onset counts there
    are lower bounds.
  - FFG's native 2-minute cadence is sampled every 10 minutes in events.
- **The CONUS thresholds and the static PR FFG are not calibrated for Puerto Rico.**
- **FFG scale.** FFG's ×100 scale is inferred from data (T1) against a "non-dim" table entry
  (T2).
- **Versions differ by event.** Fiona ran NWM v2.1 (06/18Z, WRF-ARW forcing), February 2026 ran
  v3.0, and live is v3.1, which assimilates USGS data at forecast start. Live skill may differ.
- **Latency.** MRMS latency was measured on 2026-12-06 and applied to 2022 and February 2026.
  The NWM 2022 availability comes from GCS object times.
- **Radar gaps.** The missing radar files at Fiona's landfall are observed (T1). Their cause,
  such as a TJUA outage, is not established.
- **The detector reference is a replay** at a constant 45-minute latency, as in the
  calibration.
- **Small warning sample.** Each warning had one scored gauge, and there are three warnings.
- **Basin positions.** 47 basins were delineated from a point up to 245 m from the published
  coordinate. The area check guards the match, not the position.
- **Archive gap.** FLASH_QPE_FFG01H is missing one file on each of 2026-02-02 and 02-03.

## Queued leads (logged, not pursued)

- Use basin QPE or FLASH as a **corroboration** input to river-rise promotion rather than as a
  trigger.
- Reconcile FLASH's static PR FFG with SERFC's FFGSJU.
- Find the cause of the MRMS Caribbean radar-only gaps at Fiona's landfall.
- Check whether NWM v3.1's USGS assimilation changes the dry-season exceedance rate.
- Look at the NWC map services for Puerto Rico and Virgin Islands products.
- Look at the FLASH SAC-SMA and hydrophobic variants.
