# Puerto Rico hydrologic feature inventory

## Why

The repository monitored groundwater as individual USGS wells. It had no aquifer as an
entity, no way to say which aquifer a well draws from, and no account of wells that only
other agencies list. The goal set for this work was to include every known aquifer, well,
spring and stream, and to reflect what is known rather than what any one source says.

This document covers **phase 1** (aquifers and wells), **phase 2** (springs), **phase 3**
(streams, named watercourses, waterfalls, waterbodies, reservoirs, intakes, gauges and
watersheds) and **phase 5** (canals, wetlands, dams, treatment and wastewater plants, pump
stations, tanks and non-PRASA community water systems). Phase 4 (an aquifer-level series and
the map workspace) adds no feature type. Every feature type is enumerated; the receipt's
`phase_scope` would name any that were not, and the page would say so.

Phase 5 uses official registries, and one public layer of PRASA facilities that PRASA did
not publish (see [Sources](#sources)). Files supplied by the user (OSM extracts, canal and
facility spreadsheets, project registers) were used to find these registries and as test
cross-checks, never as claims.

## What "100%" means here

The denominator is the union of the enumerated sources. Coverage is complete for those
sources when three things hold:

- every claim from every source is either assigned to exactly one feature or excluded with
  a stated reason;
- the arithmetic closes (`source = retained + excluded`, checked per source);
- disagreements between sources are kept and shown.

It does **not** mean every possible match between sources has been resolved. Where identity
is uncertain, the count is a range. It also does not mean no other aquifer or well exists:
`completeness_claimed` is `false`, and the known gaps are listed.

## Sources

| Source | What it contributes | Tier | Pinned? |
|---|---|---|---|
| USGS HA 730-N polygons, `aquifers_pr`, [doi:10.5066/P98YGFVN](https://doi.org/10.5066/P98YGFVN) | 473 polygons, of which 210 are Puerto Rico aquifer polygons in 104 groups | T1 | SHA-256 |
| USGS HA 730-N text, `pubs.usgs.gov/ha/ha730/ch_n/` | Esperanza–Resolución Valley aquifer (Vieques); the Mona/Culebra and North Coast area statements | T1 | quotes must still be on the page |
| USGS aquifer-code dictionaries (Water Data API) | 35 local codes, 2 national codes | T1 | hashed per run |
| USGS monitoring locations, state 72 (Water Data API) | 7,318 sites, of which 5,437 are wells | T1 | hashed per page |
| USGS NWIS site service, groundwater | cross-check only: same 5,437 wells, same aquifer codes, or the run fails | T1 | hashed |
| Water Quality Portal, site type Well | 5,434 USGS rows (I1 joins) and 240 Puerto Rico EQB wells | T2 | hashed |
| EPA SDWIS well facilities | 1,384 wells (712 active, 672 inactive), **with no coordinates** | T2 | hashed |
| DRNA PIRA 2016 | 17 named aquifer units, hand-transcribed with page references | T2 | SHA-256 of the PDF |
| Water Quality Portal, site type Spring | 221 rows, all USGS (I1 joins) | T2 | hashed |
| USGS GNIS domestic names, Puerto Rico | 434 hydrographic names of 5,818 rows: springs, streams, canals, falls, lakes, swamps and reservoirs | T2 | hashed |
| USGS NHD large scale, flowlines (The National Map) | 17,093 mapped reaches; 1,212 coastline segments excluded by reason | T1 | hashed per page |
| USGS NHD large scale, waterbodies | 3,869 polygons (lakes and ponds, swamps, reservoirs) | T1 | hashed per page |
| USGS Watershed Boundary Dataset | 6 HUC8 and 29 HUC10 watersheds | T1 | hashed |
| EPA SDWIS intake facilities | 690 intakes (353 active), **with no coordinates** | T2 | hashed |
| NOAA NWPS gauges (`data/nwps_gauge_state.jsonl`) | 118 forecast gauges, each publishing its USGS site number | T1 | hashed |
| Repository assets (`data/utility_assets.jsonl`) | 124 OSM reservoirs and 7 local intake points (which carry no coordinates) | T3 | hashed |
| Public ArcGIS Online layer of PRASA facilities, `PR_PRASA_Facilities` (May 2020 snapshot), published by a HORNE LLP account, not by PRASA; no licence stated | 4,325 facilities; 4,254 retained, 71 offices excluded | T2 | hashed per page |
| USACE National Inventory of Dams, nation CSV | 36 Puerto Rico dams | T1 | hashed |
| EPA ECHO, Clean Water Act facilities in Puerto Rico | 2,820 NPDES permittees; 63 publicly owned treatment works retained, 2,757 excluded by reason | T1 | hashed per page |
| EPA SDWIS facilities of type TP, SP and ST | 1,648 treatment plants, 5 springs, 2 storage, **with no coordinates** | T2 | hashed |
| FEMA Region 2, EPA non-PRASA sites (2017) | 235 rows; 233 community systems keyed by PWSID, 2 excluded (no id) | T2 | hashed |
| USFWS National Wetlands Inventory (MapServer) | 16,357 polygons; 7,960 wetlands and 1,673 ponds and lakes retained, 6,724 excluded by reason | T1 | hashed per page |

All sources, URLs and pins are in `config/hydro_inventory_sources.v1.json`.

PRASA did not publish the `PR_PRASA_Facilities` layer. Its ArcGIS Online item
(`c189dd9e74c54981afcac8f923b10f35`) belongs to the organisation HORNE LLP, under the account
`HorneAdmin`. The item was created on 2020-05-27, is public and states no licence. Its summary
reads "PRASA facilities in PR obtained May 2020"; the record does not say how the data was
obtained. The registry keeps `authority: PRASA` for the agency the facilities belong to and
records the publisher beside it.

## Springs (phase 2)

223 spring features: the 221 USGS spring sites (each joined to its Water Quality Portal copy
by site number) and the 2 springs GNIS names in Puerto Rico. No GNIS spring lies within
150 m of a USGS spring, so there are no candidate pairs and the count is not a range.
Phase 5 adds the 5 springs EPA SDWIS lists as water sources, without coordinates, for 228.

Each spring is linked to the HA 730-N polygon it sits in (`SPRING_IN_AQUIFER`,
`DERIVED_TOPOLOGICAL`). None of the 221 USGS springs carries a USGS aquifer code.

This is a small number for an island with extensive karst. It is what the public sources
enumerate, not an estimate of how many springs exist; springs known only from speleological
or local records are listed as a known gap.

## Surface water (phase 3)

| Feature type | Count | How it is built |
|---|---|---|
| Stream reaches | 13,373 | every NHD flowline that is not coastline or canal/ditch, keyed by its NHD permanent identifier |
| Canals | 2,508 | NHD flowlines of FType 336 (canal/ditch), same identifier; added in phase 5 |
| Named watercourses | 324 | GNIS streams, canals, channels and guts; joined to their reaches through the GNIS id NHD publishes (I2) |
| Waterfalls | 5 | GNIS falls |
| Waterbodies | 3,276 | NHD lakes, ponds and swamps grouped by published GNIS id, plus GNIS lakes, swamps and basins |
| Reservoirs | 798 | NHD reservoirs and GNIS reservoirs grouped by published GNIS id, plus the 124 OSM reservoirs as their own features |
| Intakes | 697 | 690 SDWIS intakes and 7 local intake points, none with coordinates |
| Gauges | 1,670 | every USGS monitoring location that is not a well or spring; NWS gauges merge on the USGS id they publish (I2) |
| Watersheds | 35 | WBD HUC8 and HUC10 |

Rules specific to this phase:

- **GNIS ids are compared as numbers.** NHD zero-pads them (`01609456`) and GNIS does not
  (`1609456`). Read as text, every reach would fail to join its watercourse. After
  normalising, 1 GNIS id published by NHD has no GNIS record.
- **One reach of a named river is not the river.** The watercourse feature is the named
  stream; its reaches (stream and canal) are features of their own, linked by
  `REACH_OF_WATERCOURSE`.
- **OSM reservoirs never merge with NHD reservoirs.** No published identifier joins them, so
  each OSM reservoir inside an NHD polygon gets a candidate link instead
  (54 links).
- **Waterbody kind disagreements are kept.** Where NHD and GNIS classify the same named
  waterbody differently (lake against reservoir, for instance), a conflict records both.
- **Location gives watershed membership and gauges on waterbodies, nothing more.**
  18,141 placed features carry their HUC10; 73 lake gauges sit inside an NHD
  waterbody (`GAUGE_ON_WATERBODY`, `DERIVED_TOPOLOGICAL`). A gauge's reach on the stream
  network is not computed, because that needs network navigation, not distance.

- **Flow direction is NHD's, never ours.** Every reach keeps the published `flowdir`:
  `with_digitized` (water runs from the first vertex of the line to the last) or
  `uninitialized` (NHD does not say). Of the 17,093 reaches read, 14,047 are the first kind and
  3,046 the second, coastline included. Nothing fills the gap from elevation or line order, and
  a code outside the NHD domain stops the ingest. Simplifying a line keeps its first and last
  vertices, so the order still means what NHD meant.

Geometry is committed simplified (0.0003°, five decimals) in files of at most 2 MB:
`data/geo/streams/<huc8>.geojson`, `data/geo/pr_waterbodies.geojson` and
`data/geo/pr_watersheds.geojson`. Feature rows are split the same way, one file per type and,
for streams, per HUC8, so every file stays under the commit limit.

## Aquifer series and map (phase 4)

### Aquifer depth anomaly

On Monitoring, choosing an aquifer on a groundwater series adds the **aquifer depth anomaly**
(`GET /hydro/aquifer-series`). It is computed per request from the reading files on the
server; nothing is stored.

1. **Members.** The wells USGS assigns to the aquifer by code. An opt-in toggle adds wells that
   only sit inside the mapped outline, but never a well USGS assigns to a *different* aquifer,
   so the upper and lower North Coast Limestone aquifers are never pooled.
2. **Readings.** Parameter 72019 only (depth below land surface, feet). 62610 runs the other
   way and is counted and skipped. Each well's readings are reduced to a monthly median, and an
   approved value for a month wins over a provisional one.
3. **Baseline.** For each well and calendar month, the median of that well's whole approved
   record for that month, if it has at least **five** years. A well without one does not
   contribute.
4. **Anomaly.** The month's value minus the baseline, in feet; positive means deeper water than
   usual for that well.
5. **Aggregate.** The median across contributing wells, with quartiles and the well list,
   shown only when **three** or more wells contribute. Months where the set of wells changes
   are marked, because a step can be a change of membership. Provisional months form a
   separate series that is not drawn on the line.

It is not a water-table elevation and not a storage or volume estimate. Wells are not
weighted by area, and nothing alerts on it. A server without reading files (a fresh checkout,
CI) says so instead of drawing an empty line.

### Map workspace

The Monitoring page's map workspace, previously a placeholder, now draws only source
geometry:

- HA 730-N aquifers, coloured by class;
- HUC10 watersheds and NHD waterbodies;
- NHD stream reaches, loaded per HUC8 when the layer is turned on;
- located wells, coloured by monitoring state and ringed when USGS assigns an aquifer code;
- springs and gauges.

Features whose source publishes no location are never placed. A layer that fails to load is
reported on the page.

Building the map exposed a phase 1 defect: polygons with no class name had been written with
`NaN`, which is not JSON, so browsers rejected the whole aquifer file. Every writer now refuses
NaN, missing attributes are dropped, and a test parses every committed inventory file as
strict JSON.

## Water infrastructure and wetlands (phase 5)

| Feature type | Count | Sources and how it is built |
|---|---|---|
| Dams | 36 | USACE NID, keyed by NID ID; each dam within 500 m of a mapped NHD waterbody gets a `DAM_ON_RESERVOIR` candidate link (32 dams, 47 links) |
| Treatment plants | 1,762 | 114 PRASA filtration plants (placed) and 1,648 SDWIS treatment facilities (unlocated) |
| Wastewater plants | 114, range 89–114 | 51 PRASA plants and 63 NPDES publicly owned treatment works; 25 name-and-distance (≤ 500 m) candidates narrow the range |
| Pump stations | 2,112 | PRASA potable and sanitary pump stations |
| Tanks | 1,573 | 1,571 PRASA tanks and 2 SDWIS storage facilities |
| Non-PRASA water systems | 233 | FEMA Region 2's EPA sites, one point per community system, keyed by PWSID |
| Wetlands | 7,960 | NWI estuarine/marine, freshwater emergent and forested/shrub wetlands |
| Wells, intakes, reservoirs, springs, waterbodies | + 260, + 138, + 8, + 5, + 1,673 | PRASA wells, intakes and reservoirs; SDWIS springs; NWI ponds and lakes |

Rules specific to this phase:

- **Publishers that share no id never merge.** The PRASA facility layer, EPA and USACE
  publish no common facility identifier. PRASA wells, intakes and wastewater plants get name-and-distance
  candidates against the other publishers' placed features (wells ≤ 150 m, intakes ≤ 300 m,
  wastewater plants ≤ 500 m). Unlocated SDWIS facilities get name-only candidates (I5,
  exact normalised name) against PRASA facilities of the same type.
- **A community system's location is not a facility's.** SDWIS facilities whose PWSID matches
  a FEMA/EPA site link to that system (`FACILITY_OF_SYSTEM`, I1, 498 links). The system's
  point is never copied onto the facility, which stays unlocated.
- **NWI ponds are not NHD lakes.** 534 NWI ponds and lakes inside an NHD waterbody polygon are
  I5 candidates; they do not narrow the waterbody range.
- **Canals are flowlines.** NHD FType 336 reaches are claimed as `canal`. Their geometry stays
  in the stream tiles and is drawn grey.
- **Exclusions are counted, not dropped.** 71 PRASA offices; 2,757 NPDES permittees that are
  not publicly owned treatment works; 2 FEMA rows with no id; NWI riverine polygons (5,621,
  represented by the reaches), deepwater (1,068), untyped (21) and outside the Puerto Rico
  watersheds (14). The PRASA pipe-network layers (about 335,000 segments) and SDWIS
  distribution entries are outside the hydrologic scope and are not read.
- **Sources that could not be used are named in the receipt** (`residue_sources`):
  `sige.pr.gov` and `geoserver2.pr.gov`, unreachable; EPA's "Non PRASA Pseudo Locations",
  excluded because its own description says *"The locations DO NOT represent actual Non PRASA
  locations"*; OpenStreetMap, not official.
- **Count disagreements are shown.** Wastewater plants (PRASA 51, NPDES 63), treatment plants
  (PRASA 114, SDWIS 1,648) and reservoirs (NID 36 dams, PRASA 8, NHD 798 polygons) are
  conflicts with no single feature. 31 PRASA rows typed `Tanque` carry the abbreviation
  `WTP`; they are listed as tanks and the disagreement is recorded.
- **Discovery lists are checked against the registry, not added.** All 17 PREPA dams named in
  the FEMA DR-4339 FAASt project sites are NID dams. The list spells one of them "Luchetti";
  NID publishes "Lucchetti" (also "Yauco Dam").

NWI geometry is committed simplified (0.0003°, five decimals) as `data/geo/wetlands/<huc8>.geojson`;
the largest tile is 1.3 MB. The PRASA facility points are shown with their vintage on the page
and the map.

## HUC10 boundary check

Every HUC10 a feature carries comes from point-in-polygon against the **simplified**
polygons in `data/geo/pr_watersheds.geojson`. River-rise alert links and the hydromet
plane's `SAME_WATERSHED` edges rely on those placements
([`RIVER_RISE_MONITORING.md`](RIVER_RISE_MONITORING.md#alerts-same-watershed-huc10-links)).
A feature near a boundary could therefore sit in the wrong HUC10.
`scripts/check_hydro_huc10_boundaries.py` places every located feature of a placed type again
against the **full-resolution** WBD HUC10 layer. The placed types are every type except
stream, canal, wetland, watershed and aquifer. The check changes no HUC10. It records what it
finds in `data/hydro/huc10_boundary_check.json`.

How it works:

- **The same source bytes.** The layer is fetched from the URL that
  `data/hydro/ingest_surface_receipt.json` pins. The check fails unless its SHA-256 equals the
  pin, which means these are the exact bytes the simplified polygons were derived from. It
  also fails if the two resolutions hold different HUC10 codes.
- **A band, not a guess.** The band is the largest Hausdorff distance between a simplified
  and a full-resolution HUC10 boundary: **41.9 m**, rounded up (median 32.9 m across the 29
  HUC10s). A point farther than the band from every other HUC10 gets the same HUC10 at both
  resolutions. The check fails if any difference lies outside the band.
- **Coordinate accuracy where it is published.** The accuracy comes from the USGS
  `horizontal_positional_accuracy_code` on the claim that supplied the coordinates. The USGS
  code table is frozen by SHA-256, and a code converts at 30.9 m per arc-second (`S` is
  ±30.9 m). The PRASA facility layer, GNIS, NHD, NID and NWI state no accuracy.
- **Distances in metres.** Distance is to the nearest *other* full-resolution HUC10. It is
  measured on a local equirectangular projection at 18.2°N, with under 0.3 % scale error
  across Puerto Rico.
- **USGS's own site HUC is compared, never used to place.** It is the
  `hydrologic_unit_code` on USGS site claims, compared at the level USGS published: the first
  10 digits, or HUC8 for an 8-digit code. Shorter codes are region only and not compared. Each
  code is checked against USGS's own current table of hydrologic-unit codes, the Water Data
  API's `hydrologic-unit-codes` collection under `2101`, frozen by SHA-256 (T1). The check fails
  unless that table holds the same 6 HUC8s and 29 HUC10s as the WBD layer, or if the page
  returned fewer codes than USGS says matched. See
  [USGS-published site HUCs](#usgs-published-site-hucs).
- **Polygons are also measured by area.** A waterbody or reservoir placed from an NHD or NWI
  polygon was placed by one point, so the check also intersects the full-resolution polygon
  with every HUC10. The area never changes a placement or a state. See
  [Polygon features by overlap](#polygon-features-by-overlap).

| State | Meaning |
|---|---|
| `AGREES` | Same HUC10 at both resolutions, and farther from another HUC10 than both the band and the published accuracy |
| `AGREES_NEAR_BOUNDARY` | Same HUC10, but within the band or within the published accuracy |
| `DIFFERS_SETTLED` | The resolutions differ, and the published accuracy is finer than the distance |
| `DIFFERS_UNRESOLVED` | The resolutions differ, and the accuracy is unpublished or not finer than the distance |
| `ON_SHARED_EDGE`, `FULL_ONLY`, `SIMPLIFIED_ONLY`, `OUTSIDE_BOTH` | Inside two full-resolution polygons, placed by one resolution only, or by neither |

The ledger lists every feature that is not `AGREES`, every site whose USGS HUC verdict is not
`agrees`, and every polygon that is not wholly in one HUC10. It also records:

- the counts per type and state;
- the USGS verdict counts per type and level, which close against the sites USGS coded;
- each retired code and where its sites lie;
- the polygon-overlap counts per type, which close against the located waterbodies and
  reservoirs;
- the five frozen sources: the WBD layer, USGS's accuracy codes, USGS's hydrologic-unit codes,
  the NHD waterbody pages and the NWI pond and lake pages;
- each input file with its SHA-256: the simplified polygons, the surface receipt, the USGS
  site claims, the NHD waterbody and NWI claims, and every features file that has a placed row
  (19 files).

Result of the 2026-12-30 re-run, which added the polygon overlap. Every placement state and
count is the same as on 2026-12-15, and every USGS verdict is the same as when the verdicts were
added on 2026-12-28:

| | Located | Agrees | Near a boundary | Differs, unresolved | Other |
|---|---|---|---|---|---|
| Gauges | 1,585 | 1,513 | 67 | 5 | 0 |
| Intakes | 138 | 137 | 1 | 0 | 0 |
| Treatment plants | 114 | 106 | 8 | 0 | 0 |
| All placed features | 18,147 | 17,621 | 472 | 48 | 6 (3 full-resolution only, 3 outside both) |

- **No difference is settled.** The largest distance for a difference is 22.0 m. The 5
  gauges that differ are 3–14 m from the full-resolution boundary, but USGS states their
  coordinates to ±30.9 m. USGS's own HUC agrees with the full-resolution placement for 3 of
  them and with the simplified one for 2.
- **No intake or treatment plant differs.**
- **Edges.** No committed `SAME_WATERSHED` edge changes membership. Two linked plants are near
  a boundary: `PLANT:PRASA:WTP0000014CDM0701` at 30.3 m and `PLANT:PRASA:WTP0000131CDM0701` at
  16.0 m. The facility layer states no position accuracy for either.
- **USGS's published HUC.** See [USGS-published site HUCs](#usgs-published-site-hucs).

### USGS-published site HUCs

USGS publishes a HUC for 7,228 of the placed sites. Each gets exactly one verdict:

| Verdict | Meaning |
|---|---|
| `agrees` | The code names a HUC the site is placed in, at either resolution |
| `within_accuracy` | A current code names another HUC, and the full-resolution distance to it is within the coordinates' published accuracy |
| `beyond_accuracy` | A current code names another HUC, farther away than the published accuracy |
| `no_accuracy` | A current code names another HUC, and the coordinates' source publishes no accuracy |
| `retired_code` | USGS's own current code table no longer holds the code, so it is not compared |

The distance runs from the site to the HUC10 USGS names, or for a HUC8 code to the union of
that HUC8's HUC10s, at full resolution.

| | Level | Agrees | Within accuracy | Beyond accuracy | No accuracy | Retired code |
|---|---|---|---|---|---|---|
| Gauges | HUC10 | 1,435 | 15 | 24 | 0 | 23 |
| Gauges | HUC8 only | 4 | 2 | 62 | 2 | 4 |
| Wells | HUC10 | 4,706 | 16 | 88 | 0 | 193 |
| Wells | HUC8 only | 4 | 0 | 426 | 0 | 1 |
| Springs | HUC10 | 198 | 0 | 1 | 0 | 4 |
| Springs | HUC8 only | 2 | 0 | 16 | 0 | 0 |

Two wells carry only the region code `2101`. The counts close against the HUC10 cross-check
(`usgs_huc_crosscheck`), and the check fails if they do not.

- **Retired codes: 225 sites.**
  - Every one sits under HUC8 `21010006`, which USGS's own current table no longer holds. The
    table and the WBD hold the islands as `21010007` (Puerto Rican Western Islands) and
    `21010008` (Puerto Rican Eastern Islands).
  - At full resolution, each retired HUC10's sites all lie in one current HUC10:
    - `2101000601`: 135 sites, in `2101000801` (Isla de Vieques);
    - `2101000602`: 77 sites, in `2101000802` (Isla de Culebra);
    - `2101000603`: 8 sites, in `2101000701` (Isla Monito-Isla de Mona).
  - That correspondence is observed. USGS publishes no crosswalk, and the check translates no
    code.
  - The 5 sites coded with HUC8 `21010006` alone do not fit it. Four lie on the main island
    and one is outside every HUC10. Two of the gauges and the well are named for Vieques but
    are located elsewhere, so for them the coordinates contradict the code.
- **Current HUC10 codes naming another HUC10: 144 sites.**
  - 31 are within the stated accuracy, 1.2–104.7 m away.
  - 113 are beyond it: 17.3–221.3 m away (median 92.7 m), against a stated ±15.4 m or
    ±30.9 m.
  - Of the 113, 51 publish only HUC10 precision (a HUC12 ending `00`). The other 62 publish a
    HUC12 that is itself a current code.
- **HUC8-only codes: 525 sites.**
  - 10 agree, 5 are retired and 2 are region only.
  - Of the 508 current codes that name another HUC8, 504 are beyond the stated accuracy, at a
    median of 4.4 km.
  - They cluster by municipality. 326 sites, mostly in Lajas, Cabo Rojo and Guánica, carry
    `21010003` (Culebrinas-Guanajibo) but lie in `21010004` (Southern Puerto Rico), a median of
    4.75 km away.
- **Cause of the beyond-accuracy differences: not established.** Two hypotheses remain open
  (T4): an older boundary delineation when USGS assigned the code, or coordinates revised
  afterwards. Tested and ruled out as discriminators:
  - **HUC12 currency.** Every HUC12 published for the HUC10-level differences is a current
    code.
  - **Datum.** 7,215 of the 7,318 USGS sites give NAD27 as their original datum.
  - **Older boundaries.** The 1:250,000 USGS hydrologic-unit dataset stops at 22.9°N and does
    not cover Puerto Rico.

### Polygon features by overlap

Waterbodies and reservoirs from NHD or NWI were placed by their polygon's
`representative_point()` (`scripts/ingest_hydro_nhd.py`, `scripts/ingest_hydro_wetlands.py`).
The check also measures the polygon itself: how much of its area lies in each full-resolution
HUC10. The area is evidence. It never changes a placement, a state, an alert note or an edge.

The polygons come from two sources, each with its own identity test:

- **NHD waterbodies.** `usgs_nhd_waterbodies` is fetched page by page, as the NHD ingest
  fetches it. The check fails unless the page hashes, in order, equal the five pins in
  `data/hydro/ingest_surface_receipt.json` (9.6 MB).
- **NWI ponds and lakes.** `usfws_nwi` is queried with its configured URL narrowed to
  `WETLAND_TYPE IN ('Freshwater Pond','Lake')`, the types the config maps to `waterbody`: four
  pages, 2.4 MB. The receipt pins only the full NWI query (37 pages, about 194 MB), not this
  narrow one, so these pages are frozen by their own SHA-256.
- **For both:**
  - The check fails unless the polygon ids equal the claims' ids exactly: 3,869 NHD and 1,673 NWI.
  - It also fails unless every claim's point is reproduced from its polygon by
    `representative_point()` at the claims' 6-decimal rounding. For NWI the point is taken
    after `buffer(0)` where the polygon is invalid, as its ingest did.
  - Three NHD polygons intersect themselves. They are repaired with `make_valid` for the area,
    which keeps all of it; `buffer(0)` can drop a lobe.
- **Only full-resolution geometry.** The committed simplified waterbody polygons differ from the
  full ones by a median of 17.9 m and up to 53.5 m. That is more than their stated 0.0003°, so they
  are not used.

| Verdict | Meaning |
|---|---|
| `one_huc10` | One HUC10 holds all of the polygon, and it is the HUC10 its point was placed in |
| `spans_point_majority` | Two or more HUC10s hold some of it, and the point's HUC10 holds the most |
| `spans_point_minority` | The point's HUC10 does not hold the most |
| `outside_huc10s` | No HUC10 holds any of it |

How the area is measured:

- A share counts only from 0.01 m², below what the claims' 6-decimal coordinates (about 0.1 m)
  can resolve. Smaller intersections are counted as slivers.
- Area is measured on the same local projection as the distances.
- `outside_reach_m` is how far the polygon's farthest vertex beyond the point's HUC10 lies from
  that HUC10.
- A listed polygon's row carries `overlap`, `area_shares`, `outside_share`, `outside_reach_m`,
  `area_m2` and `polygon_source`.
- `polygon_overlap` holds the counts per type. The check fails unless polygons plus point-placed
  features equal the located count, and the verdicts sum to the polygons.

Result of the 2026-12-30 run:

| | Located | Polygons | Placed from a point | Wholly in one HUC10 | Spans, point's HUC10 holds most | Point's HUC10 holds less | Outside every HUC10 |
|---|---|---|---|---|---|---|---|
| Waterbodies | 4,949 | 4,889 (3,216 NHD, 1,673 NWI) | 60 | 4,767 | 122 | 0 | 0 |
| Reservoirs | 806 | 653 (NHD) | 153 | 644 | 9 | 0 | 0 |

- **The area agrees with the point for every polygon.** No polygon has its point in the HUC10
  that holds less of it. None lies outside every HUC10, and none has any area outside one.
- **The spans are slivers.** 131 polygons reach into a second HUC10:
  - The farthest vertex beyond the point's HUC10 is a median of 0.1 m from it (90th percentile
    4.0 m, maximum 23.6 m). Every one is inside the 41.9 m band.
  - The second HUC10 holds a median of 0.01 % of the area.
  - One more polygon, `WATERBODY:GNIS:1610095`, touches a second HUC10 by less than 0.01 m² and
    is counted as a sliver.
- **The 11 polygon features that differ.** 11 waterbodies and reservoirs are
  `DIFFERS_UNRESOLVED` by their point. They are one unnamed NHD swamp/marsh,
  `WATERBODY:NHD:26388753`, and five pairs. Each pair is an NHD reservoir and an NWI pond with
  the same representative point and the same area to 0.1 m². The inventory keeps each pair as two
  features, and three of the five are joined by a `CANDIDATE_SAME_FEATURE` link. For all 11, the
  HUC10 the full-resolution layer places the point in holds most of the area:
  - 6 lie wholly in it;
  - 5 span, with 52.6–99.93 % in it.

  The area favours the full-resolution placement over the simplified one. The state stays
  point-based: this is reported, not applied.

Where it is shown:

- The **Hydro Inventory** feature detail has a "HUC10 boundary check" note giving:
  - the state;
  - both placements;
  - the distance;
  - the accuracy, or that none is published;
  - USGS's HUC and its verdict: the distance against the stated accuracy, or for a retired
    code, where the site lies;
  - for a waterbody or reservoir, how its NHD or NWI polygon divides among the HUC10s, or that
    it was placed from a point and has no polygon to measure.
- **Sources & coverage** shows:
  - the source hash and pin match;
  - the band;
  - the counts;
  - the polygon-overlap counts by type, with both polygon sources' page hashes;
  - the USGS verdicts by type and level, with the code table's hash and the retired codes;
  - any input that changed since the check.
- A **USGS HUC filter** on the Wells, Springs and Gauges lists, from
  `GET /hydro/features?usgs_huc=`, lists the sites behind each verdict count. Its options are
  Differs, Beyond accuracy, Within accuracy, No accuracy published, Retired code and Agrees.
- A **HUC10 overlap filter** on the Waterbodies and Reservoirs lists, from
  `GET /hydro/features?overlap=`, lists the features behind each overlap count. Its options are
  Spans two or more HUC10s, Point's HUC10 holds less, and Wholly in one HUC10.
- The river-rise links on **NWS Hydromet** mark each gauge and facility that is not clear of
  every other HUC10.
- New `SAME_WATERSHED` edges record the verdict as `spatial_state`
  ([`RIVER_RISE_MONITORING.md`](RIVER_RISE_MONITORING.md#the-same-relationship-on-the-hydromet-plane)).
- Each river-rise **alert**'s note gains one sentence with the check's verdict on its gauge
  and linked intakes and plants. The **alert detail page** marks each linked intake and plant
  that is not clear, from `GET /hydro/huc10-check`
  ([`RIVER_RISE_MONITORING.md`](RIVER_RISE_MONITORING.md#the-full-resolution-check-on-the-alert)).
  Both flag; neither removes a link.

When any input changes, the check is **stale**:

- the API reports `current: false` and names the changed files;
- a feature the ledger does not list reads `NOT_CHECKED`, because it may be new;
- the USGS HUC filter no longer lists an unlisted site as agreeing, and says why;
- the HUC10 overlap filter no longer lists an unlisted polygon as wholly in one HUC10, and says
  why;
- the river-rise ingest stops recording `spatial_state` until the check is re-run.

```bash
python scripts/check_hydro_huc10_boundaries.py --fetch    # needs shapely; fetches WBD HUC10, USGS's accuracy and HUC code tables, and the NHD waterbody and NWI pond pages (about 12 MB)
python scripts/check_hydro_huc10_boundaries.py --verify   # offline: do the inputs still match what the check read?
```

## Identity: when two claims are one feature

| Tier | Evidence | Effect |
|---|---|---|
| I1 | The same authority identifier: one USGS site number seen through the Water Data API, the Water Quality Portal `USGS-…` id, and the existing `USGSGW_`/`USGSFM_`/`USGSWQ_` assets | merge |
| I2 | One source publishes another's identifier | merge |
| I3 | The same dataset in a newer release | merge |
| I4 | Compatible names **and** within 150 m (wells), or a written analyst name equivalence (aquifers) | candidate link only |
| I5 | Proximity only | candidate link only, and it does not move the range |

Names are compared by containment of distinguishing words, never by overlap, so
"Toa Baja" does not match "Toa Alta". The rules that keep this honest are below.

- **Municipio names are dropped before comparing.** Two Guánica wells share that word and
  nothing else.
- **Numbers are kept, and Roman numerals are read as numbers.** Well 4 is not well 5.
- **Road addresses are never names.** The Puerto Rico EQB stations in the Water Quality
  Portal put an address in the name field ("ROAD #103 KM 3.8") and the well's name in the
  identifier (`PREQB_GW-CABO ROJO II`), so the identifier is used for them.
- **No aquifer claims merge.** No source publishes an identifier that crosses USGS map
  classes, USGS aquifer codes and DRNA units.

So "North Coast Limestone upper aquifer" appears three times: as an HA 730-N class, a USGS
code, and a PIRA unit. They are joined by candidate links. The range's low figure merges
them; the high figure does not.

## Links

| Link | Meaning | Edge class |
|---|---|---|
| `WELL_IN_AQUIFER` from a USGS aquifer code | USGS assigned the well to that aquifer | `AUTHORITATIVE` |
| `WELL_IN_AQUIFER` from location | the well is inside the HA 730-N polygon | `DERIVED_TOPOLOGICAL` (the map says nothing about screen depth) |
| `AQUIFER_WITHIN` | a local USGS code sits under a national one, from co-assignment on the same sites | `AUTHORITATIVE` |
| `CODED_WELLS_WITHIN_POLYGON` | wells carrying a USGS code fall inside a map polygon (this is how unnamed alluvial polygons can be named later) | `DERIVED_TOPOLOGICAL` |
| `CANDIDATE_SAME_FEATURE` | possible same feature, never merged | `CANDIDATE` |

Upper and lower North Coast Limestone polygons are never treated as candidates for each
other, and the lower aquifer underlies the upper one. That is why polygon membership is
derived, and why coded membership is the default everywhere.

## Disagreements kept

| Attribute | What the sources say |
|---|---|
| South Coast aquifer units | USGS: one aquifer (HA 730-N class 114, national code N300STHCST). PIRA 2016: "No existe lo que comúnmente se refiere como el 'Gran Acuífero del Sur'. Cada valle aluvial forma un acuífero independiente" (PDF p. 113). |
| Mona and Culebra | HA 730-N text: "the islands of Mona and Culebra lack any significant aquifers". The same release maps alluvial and volcanic aquifer polygons on Culebra, and USGS has aquifer codes for two Mona units. |
| North Coast area | HA 730-N: "nearly 700 square miles". PIRA 2016: about 905 mi². The polygons, as computed here, give a third figure. |
| Same well, different place | 12 USGS sites where the Water Data API and the Water Quality Portal locations are more than 100 m apart. They are all about 225 m apart, close to the NAD27 versus Puerto Rico 1940 offset measured on the polygons, which suggests one service converted those sites' original datum differently. That is an inference; neither source says so. |
| HA 730-N datum | See below. This is the only disagreement resolved, by measurement. |

## Datum (load-bearing)

The HA 730-N `.prj` declares NAD27. Read that way, the island's outline sits a median 241 m
from the Census coastline, with a systematic **210 m northward offset**. Read as Puerto
Rico 1940 (EPSG:4139), the median is 26 m and the north–south offset 2 m.

`scripts/ingest_hydro_aquifers.py` measures both readings on every run. It uses Puerto Rico
1940, refuses any transformation with no stated accuracy (PROJ's "ballpark" offsets), and
fails if the median coastline distance is not under 100 m.

An independent check agrees: 138 of the 145 wells USGS codes to the South Coast aquifer
fall inside the South Coast polygon.

Simplification (0.0003°, five decimals) changes no class's area by more than 0.7%; the run
fails above 2%.

## Monitoring state

Monitoring state is computed per request from the reading files on the server
(`groundwater_levels.jsonl`, `usgs_field_measurements_readings.jsonl`,
`usgs_continuous_readings.jsonl`):

- `MONITORED_NOW`: last groundwater reading within 400 days (one field-visit cycle);
- `HISTORICAL_ONLY`: older than that;
- `NO_DATA`: no reading on file for that well;
- `READINGS_ABSENT_ON_SERVER`: the server holds none of those files.

The reading files are gitignored, so a fresh checkout and CI show `READINGS_ABSENT_ON_SERVER`.
That is a property of the server, not of the wells, and the page says so.

## What was wired

| Piece | Path |
|---|---|
| Source registry and pins | `config/hydro_inventory_sources.v1.json` |
| Pure module: claims, identity, links, conflicts, ledgers, read side (stdlib only) | `src/aguayluz/hydro_inventory.py` |
| Aquifer ingest (needs the `[geo]` extra) | `scripts/ingest_hydro_aquifers.py` |
| Site ingest | `scripts/ingest_hydro_sites.py` |
| GNIS names ingest | `scripts/ingest_hydro_names.py` |
| Surface-water ingest (needs shapely) | `scripts/ingest_hydro_nhd.py` |
| Water-infrastructure ingest | `scripts/ingest_hydro_infrastructure.py` |
| Wetlands ingest (needs shapely) | `scripts/ingest_hydro_wetlands.py` |
| Builder, with `--check` | `scripts/build_hydro_inventory.py` |
| HUC10 boundary check (needs shapely), with `--verify`; its ledger (committed) | `scripts/check_hydro_huc10_boundaries.py`; `data/hydro/huc10_boundary_check.json` ([HUC10 boundary check](#huc10-boundary-check)) |
| Claims, features, links, conflicts, receipts (committed) | `data/hydro/` |
| Aquifer polygons, WGS84 (committed) | `data/geo/pr_aquifers.geojson` |
| Stream, waterbody, watershed and wetland geometry (committed) | `data/geo/streams/`, `data/geo/pr_waterbodies.geojson`, `data/geo/pr_watersheds.geojson`, `data/geo/wetlands/` |
| API | `server/backend/hydro_inventory_api.py`: `/hydro/aquifer-series`, `/hydro/points.geojson`, `/hydro/geo/{name}.geojson`, `/hydro/stream-tiles`, `/hydro/inventory/summary`, `/hydro/features`, `/hydro/features/{id}`, `/hydro/aquifer-wells`, `/hydro/conflicts`, `/hydro/candidates`, `/hydro/aquifers.geojson`, `/hydro/huc10-check`. The summary and each placed feature's detail carry `huc10_check`; it is `null` when no check is committed. `/hydro/huc10-check?ids=A,B` (1 to 100 ids, else 422) returns `check` (path, SHA-256, date, band, `current`; `null` with no check) and `verdicts`, each the feature detail's `huc10_check` or `null` for an id the inventory does not hold or place. The summary's `huc10_check` also carries `usgs_huc_verdicts`, `usgs_retired_codes` and `usgs_huc_codes` (the code table's provenance), and a placed feature's `huc10_check` carries `usgs_huc`, `usgs_level`, `usgs_verdict` and `usgs_distance_m`. `/hydro/features?usgs_huc=` (`agrees`, `differs`, `within_accuracy`, `beyond_accuracy`, `no_accuracy` or `retired_code`, else 422; 422 with no check committed) lists the placed features with that verdict, each with `usgs_huc_check`, and reports `huc10_check_current`; `differs` is any of the three distance verdicts. The summary's `huc10_check` also carries `polygon_overlap`, `polygon_area_floor_m2` and `polygon_sources` (both polygon sources' provenance), and a waterbody's or reservoir's `huc10_check` placed from a polygon carries `overlap`, `area_shares`, `outside_share`, `outside_reach_m`, `area_m2` and `polygon_source` (an unlisted one reads `one_huc10` while the check is current, `null` once it is stale). `/hydro/features?overlap=` (`spans`, `one_huc10`, `spans_point_majority`, `spans_point_minority` or `outside_huc10s`, else 422; 422 with no check committed) lists the features with that verdict, each with `overlap_check`, and reports `huc10_check_current`; `spans` is either spanning verdict |
| Page | **Hydro Inventory** (`/hydro-inventory`, under Water & Weather): `dashboard/src/pages/HydroInventoryPage.jsx`; the open feature is in the URL, so `/hydro-inventory?feature=<id>` opens its detail (river-rise alerts link their intakes and plants this way) |
| Watershed consumers (stdlib only) | `src/aguayluz/hydro_watershed.py` reads `features_gauge.jsonl`, `features_intake.jsonl` and `features_treatment_plant.jsonl` for river-rise alert links and the hydromet plane's `SAME_WATERSHED` edges, which cite those files by SHA-256 ([`RIVER_RISE_MONITORING.md`](RIVER_RISE_MONITORING.md#the-same-relationship-on-the-hydromet-plane)). It also reads the boundary check (`load_boundary_check`), re-hashing each input to say whether the check is current, and words a verdict (`boundary_phrase`) for both the edge method and the alert note. `usgs_site_huc` reads the HUC USGS publishes for a site, for both the check and the API's `usgs_huc` filter. Test `tests/test_hydro_watershed.py` |
| Monitoring | aquifer filter and aquifer depth anomaly (`dashboard/src/components/MonitoringCharts.jsx`, `AquiferSeriesChart.jsx`); on the Groundwater tab; map workspace (`HydroMapWorkspace.jsx`) on the Map & Coverage tab (`dashboard/src/components/monitoring/domains/map.jsx`) |
| GUI-parity capability | `hydro-feature-inventory` in `.federation/gui-capabilities.json` |
| Tests | `tests/test_hydro_inventory.py`, `tests/test_ingest_hydro_sites.py`, `tests/test_ingest_hydro_names.py`, `tests/test_ingest_hydro_nhd.py`, `tests/test_ingest_hydro_infrastructure.py`, `tests/test_ingest_hydro_wetlands.py`, `tests/test_ingest_hydro_aquifers.py`, `tests/test_hydro_inventory_api.py`, `tests/test_check_hydro_huc10_boundaries.py`, `dashboard/src/pages/HydroInventoryPage.test.jsx`, `dashboard/src/lib/hydro-inventory-api.test.js`, `dashboard/tests/hydro-inventory.spec.mjs` |

Claims are stored with the fields every claim in a file shares written once per block. The
per-claim SHA-256 is kept as an index into the block's list of manifestations, which keeps
every file under the 5,120 KB commit limit. `read_claims` restores full claims.

## Known gaps

- **PRASA's production wells.** EPA SDWIS lists them without coordinates. The public facility
  layer places 260 PRASA wells, but it is a May 2020 snapshot and carries no SDWIS id, so
  the two are linked by name only (I5 candidates). The SDWIS wells stay unlocated and are
  never bound to an aquifer by location.
- **PRASA facilities after May 2020.** The public layer is a snapshot; facilities built,
  retired or renamed since then are not reflected. A current copy is a records-request item.
- **Drinking-water treatment plants outside the facility layer.** SDWIS lists 1,648 treatment
  facilities without coordinates.
- **Irrigation canals at survey detail.** The Junta de Planificación canal layer
  (`sige.pr.gov`) could not be reached; NHD canal/ditch reaches stand in at coarser detail.
- **Gobierno de PR geoserver** (`geoserver2.pr.gov`, workspace `pr_geodata`, with PRASA and
  DRNA layers). The connection was reset on every attempt from the build environment.
- **Wetland mapping vintage.** NWI mapping for Puerto Rico is largely from 1980s imagery.
- **DRNA water-franchise registry.** No public registry was found.
- **DRNA and Junta de Planificación aquifer layers.** `sige.pr.gov` and `gis.otg.pr.gov`
  could not be reached from the build environment.
- **Names of the 98 HA 730-N alluvial-valley polygons.** The release labels them only by
  class. They are labelled here by the municipios they cover, and flagged as unnamed in the
  source.
- **Intakes.** EPA SDWIS lists 690 without coordinates; the 2020 facility layer places 138 PRASA
  intakes, linked to SDWIS by name only.
- **Gauge position on the stream network.** Gauges are placed in watersheds by location;
  their reach is not computed.
- **Positional accuracy of PRASA facilities.** The facility layer states none for the intakes
  and plants, so a
  facility near a HUC10 boundary stays `AGREES_NEAR_BOUNDARY`. A difference for one could
  never be settled.
- **WBD delineation accuracy.** The boundary check measures simplification error against the
  full-resolution WBD. It does not measure how far the WBD line itself is from the true
  divide, and no figure for that was found.
- **Polygon features keep a point-based state.** Waterbodies and reservoirs are placed, and
  given a state, by their polygon's representative point. The check measures each NHD and NWI
  polygon's area by HUC10 ([Polygon features by overlap](#polygon-features-by-overlap)), but only
  as evidence. Two gaps remain:
  - The 213 placed from a point (GNIS, the repository's utility assets and PRASA facilities)
    have no polygon to measure.
  - Neither NHD nor NWI publishes a positional accuracy for a polygon. NWI maps Puerto Rico
    from 1980s imagery.
- **USGS-published site HUCs that differ from the placement.**
  - The 225 retired codes are explained: every one sits under HUC8 `21010006`, which USGS's
    own current table no longer holds.
  - For the 617 current codes beyond the stated coordinate accuracy (113 HUC10, 504 HUC8),
    the [HUC10 boundary check](#usgs-published-site-hucs) measures the difference but cannot
    establish its cause. USGS publishes no date or method for the HUC it assigned a site, and
    no historical Puerto Rico boundaries were found.
- **DRNA reservoir and embalse lists.** `sige.pr.gov` could not be reached.
- **Springs outside the public sources.** GNIS names only 2 springs in Puerto Rico and USGS
  monitors 221; no public spring registry was found.
- **USGS stratigraphic codes with no Puerto Rico well assigned.** Ten are listed in the
  receipt as known but not enumerated.

## Verifying a change

```bash
python -m pytest -q tests/test_hydro_inventory.py tests/test_ingest_hydro_*.py tests/test_hydro_inventory_api.py tests/test_check_hydro_huc10_boundaries.py tests/test_hydro_watershed.py
python scripts/build_hydro_inventory.py --check       # committed outputs equal a rebuild
python scripts/check_hydro_huc10_boundaries.py --verify   # the boundary check still matches its inputs (re-run with --fetch if not)
python scripts/ingest_hydro_sites.py --fetch --dry-run
python scripts/ingest_hydro_aquifers.py --fetch --dry-run   # needs .[geo]
python scripts/ingest_hydro_infrastructure.py --fetch --dry-run
python scripts/ingest_hydro_wetlands.py --fetch --dry-run   # needs shapely
python scripts/check_gui_parity.py
cd dashboard && npx vitest run src/pages/HydroInventoryPage.test.jsx src/lib/hydro-inventory-api.test.js
```
