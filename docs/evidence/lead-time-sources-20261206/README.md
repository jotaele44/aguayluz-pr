# Lead-time sources for river flash-flood monitoring: evidence

This is the evidence for [ADR-0005](../../adr/ADR-0005-river-flash-flood-lead-time-sources.md)
([jotaele44/aguayluz-pr#468](https://github.com/jotaele44/aguayluz-pr/issues/468)).

State: **ASSESSMENT ONLY.**
- Live probe captured 2026-12-06 15:33:25–15:34:26Z.
- NWPS lag polled on 2026-12-06 and 2026-12-08.
- Backtest run 2026-12-08, and re-run on 2026-12-09 after a review fix (see below).
- Nothing here is ingested or read by the application.

## Files

| File | Contents | Tier |
|---|---|---|
| `probe_live.py` | Live probe (`snapshot`), NWPS lag poll (`poll-nwps-lag`) and offline hash check (`verify`) | — |
| `receipt.json` | One row per probe request: URL, HTTP status, headers, retrieval UTC, size, sha256 (347 requests) | T1 |
| `raw/` | 30 stored responses: MRMS CARIB GRIB2 samples, NWPS reach and gauge JSON, NWM netCDF samples | T1 |
| `probe_summary.json` | What the probe found: cadence, latency, grids, archive completeness, NWPS coverage, NWM publication times | T1 (derived) |
| `nwps_lag_poll.jsonl` | NWPS short-range reference time against AWS NWM cycle completion, one line per poll | T1 |
| `backtest_lead_time.py` | The pre-registered backtest (`usgs`, `basins`, `grid`, `ffgunits`, `nwm`, `stageiv`, `score`) | — |
| `usgs_reference.json` | Detector replay over the events, with the reproduction check against the committed calibration | T4 |
| `basins.json` | StreamStats basin per stream gauge, with every delineation tried and its area check | T1 / T4 |
| `ffg_units_check.json` | FLASH_QPE_FFG01H scale: implied 1-hour FFG read as percent or as ratio | T1 / T4 |
| `coherence_fiona_24h.json` | Fiona 24-hour basin rainfall: MRMS radar-only and Pass2 against Stage IV | T4 |
| `backtest_results.json` | Lead-time and false-trigger metrics per source and threshold; deterministic | T4 |

Raw archive downloads were hashed at download, reduced to per-basin values and deleted. The
hashes are kept in the scratch cache and summarized in `backtest_results.json`
(`inputs.*.sha256`). They are not committed: the 4,614 MRMS files come to about 262 MB (FLASH
alone 207 MB), and the 2,640 NWM files to about 390 MB.

## Arithmetic

- **Probe.**
  - 347 requests, 0 that were not HTTP 200.
  - NWPS reaches: 76 = 76 with short range + 0 without + 0 errors. Medium and long range were
    non-empty on 0 reaches.
- **Detector replay.** It reproduces the committed calibration: 93 rising-limb crossings, 82
  hits, 70 ahead of NWPS, median 30 minutes.
  - Fiona's 79 crossings break down as 44 rising-limb + 19 gradual + 10 step + 6 no data.
- **Basins.** 81 sites = 62 accepted + 19 unresolved + 0 failed.
  - Accepted: 15 at the published coordinate + 47 after the snap search.
  - Unresolved: 4 with no USGS drainage area + 15 with no delineation within ±25%.
- **MRMS files read** (0 failed downloads):

  | Product | Fiona | 9 Aug | 19 Sep | 19 Nov | Dry fortnight |
  |---|---|---|---|---|---|
  | qpe15 | 292 | 61 | 63 | 58 | 1348 |
  | flash | 438 | 91 | 94 | 87 | 674 |
  | ffg | 438 | 91 | 94 | 87 | 674 |

  Also read: Pass2, 24 files for Fiona's 24 hours.
- **Files with no valid value in any basin.**
  - qpe15: Fiona 2 (2022-09-18 19:00Z, 09-19 02:15Z); dry fortnight 2 (2026-02-11 15:15Z,
    15:30Z).
  - ffg: Fiona 6; dry fortnight 2.
  - flash: 0.
- **NWM short-range channel files** (0 failed, 0 reaches missing from any file, 48 steps in
  every cycle):

  | Event | Files | Cycles |
  |---|---|---|
  | Fiona | 384 | 8 |
  | 9 Aug | 144 | 3 |
  | 19 Sep | 336 | 7 |
  | 19 Nov | 336 | 7 |
  | Dry fortnight | 1440 | 30 |

- **Score.** Two runs from the same cache wrote byte-identical `backtest_results.json`.

## Re-run of 2026-12-09

A review finding (PR jotaele44/aguayluz-pr#494) noted that the NWM triggers also counted forecast
points that were already past when their cycle was published. Those points are now dropped from
every NWM trigger: the dry-season triggers, the Fiona crossing lead, the warning-window
contingency and the warned-gauge forecast maximum. The peak-ratio diagnostic keeps them; it
already sorts reach-cycles by lead, including peaks before availability. The whole pipeline was
then re-run from the public archives into a fresh cache.

- **Inputs.** Every MRMS and NWM reduction hashed the same as before (`inputs.*.sha256`).
  `ffg_units_check.json` and `coherence_fiona_24h.json` came out byte-identical.
- **Upstream drift, with no effect on any score:**
  - USGS now returns 15,556 readings for the 19 Nov window instead of 15,020; 12,528 are kept
    instead of 11,992. Episodes and the calibration check (93/82/70/30) are unchanged.
  - In `basins.json` only the hash of the USGS monitoring-locations page changed. It still holds
    1,083 features, and all 81 StreamStats responses hash the same.
- **What changed in `backtest_results.json`:** only NWM entries.
  - 19 Sep warned gauge 50147800: the forecast maximum drops from 7,030 to 1,283 cfs, below its
    2,661 cfs action flow. That window turns from 1 hit to 1 miss.
  - Post-hoc dry sensitivity: leads ≤ 12 h with ±24 h, 1.463 to 1.361; ≤ 12 h with −3/+6 h, 1.973
    to 1.905; ≤ 6 h with ±24 h, 1.054 to 0.918; ≤ 6 h with −3/+6 h, 1.531 to 1.429.
  - The pre-registered dry rate (4.966, 166 onsets, 146 without a rise) and the Fiona results
    are unchanged.
- **Checks.** Two `score` runs were byte-identical, and `probe_live.py verify` again found 0
  mismatches in 30 responses.
- **Probe hashes.** `probe_live.py verify` recomputed the hashes of all 30 stored responses: 0
  mismatches.

## NWPS lag poll

Run 1 started 2026-12-06 15:32:57Z with a 7-hour window and polled every 5 minutes.
- It wrote three lines, all on the 12Z reference.
- AWS had completed the 12Z cycle at 15:10:20Z.
- A container restart ended it, so it never saw a cycle change.

Run 1 still gives an upper bound: NWPS was serving 12Z at 15:32:57Z, 22.6 minutes after AWS
completed it, so on 2026-12-06 the lag was at most 23 minutes.

Run 2 started 2026-12-08 14:05Z and saw the 12Z cycle change:
- AWS completed the 12Z cycle at 15:18:43Z, 198.7 minutes after the cycle time.
- NWPS still served 06Z at 15:31:09Z and served 12Z at 15:36:10Z.
- So the lag was between 12 min 26 s (15:31:09 − 15:18:43) and 17 min 27 s
  (15:36:10 − 15:18:43). NWPS showed the cycle 211–216 minutes after its nominal time.

From 14:45:59Z run 2 continued in a second process that wrote outside the repository,
so that the polls did not keep changing a tracked file; its lines were appended here
afterwards. No gap between polls exceeds the 5-minute interval (largest 5.03 minutes).

The lag is the time NWPS first showed a new reference minus the time AWS completed that
cycle, resolved to the 5-minute poll interval.

## Reproduce

The scripts read these repository files: `data/utility_assets.jsonl`,
`data/nwps_gauge_state.jsonl`, `data/river_rise_state.jsonl`, `data/service_events.jsonl` and
`config/river_rise_thresholds.v1.json`. The scheduled refresh rewrites the `data/` files, so
restore them from the base commit first. Run these steps in a scratch worktree of this branch,
from the repository root:

```bash
git checkout d0626c97ecf178f1177e00fa7cc3b7d0167731a1 -- data/utility_assets.jsonl data/nwps_gauge_state.jsonl data/river_rise_state.jsonl data/service_events.jsonl
```

```bash
python3 -m venv /tmp/lt-venv && /tmp/lt-venv/bin/pip install httpx pydantic numpy shapely pygrib netCDF4 rasterio
```

```bash
for step in usgs basins ffgunits nwm; do PYTHONPATH=src /tmp/lt-venv/bin/python docs/evidence/lead-time-sources-20261206/backtest_lead_time.py $step --cache /tmp/lt-cache || break; done
```

```bash
for p in qpe15 ms01h ffg flash; do PYTHONPATH=src /tmp/lt-venv/bin/python docs/evidence/lead-time-sources-20261206/backtest_lead_time.py grid --product $p --cache /tmp/lt-cache || break; done
```

```bash
for step in stageiv score; do PYTHONPATH=src /tmp/lt-venv/bin/python docs/evidence/lead-time-sources-20261206/backtest_lead_time.py $step --cache /tmp/lt-cache || break; done
```

```bash
/tmp/lt-venv/bin/python docs/evidence/lead-time-sources-20261206/probe_live.py verify --out docs/evidence/lead-time-sources-20261206
```

All requests are keyless. The grid steps stream about 262 MB and the NWM step about 390 MB;
each file is decoded and then deleted.

Upstream data can change. USGS revises provisional readings, and StreamStats can change its
stream grid. So a re-run can differ in `usgs_reference.json` or `basins.json`. The reproduction
check in `usgs_reference.json` is there to show it.
