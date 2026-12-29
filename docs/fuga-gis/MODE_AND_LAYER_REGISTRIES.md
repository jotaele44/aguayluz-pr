# Mode and layer registries

**PROPOSAL. Not accepted by the federation. Written for the AguaYLuz-PR pilot; nothing here changes another repository.**

2026-12-23. "FUGA" is a provisional name; code uses `gis-workspace`.

## 1. In one page

This file lists the modes and layers of the pilot one by one, and proposes modes for every other repository. A proposal uses only layers that the repository already has. The pilot is still being built: what this file says about it is its design, not a verified result.

The modes asked for are those of the handoff, which is the owner's request for this work. Words such as stand-in, bubble or draw band are explained in the [specification, §2](WORKSPACE_SPECIFICATION.md#2-sources-and-the-rules-that-already-exist).

| Repository | Asked for | REQUIRED | N/A | What is missing |
|---|---|---|---|---|
| [`aguayluz-pr`](#2-aguayluz-pr-modes) | 9 | 8, and an overview | 1 | Land use: no data |
| [`skywatcher-pr`](#41-skywatcher-pr-pitirre) (PITIRRE) | 7 | 3 | 4 | Land, water and space have no map layer, and nothing links the domains on a map |
| [`spiderweb-pr`](#42-spiderweb-pr) | 7 | 3 | 4 | Relations have no geometry, and time filters no layer |
| [`ovnis-pr`](#43-ovnis-pr) | 6 | 3 | 3 | No layer of sites or environment, no linked cases |
| [`thehub-pr`](#44-thehub-pr) | 4 | 0 | 4 | It has views, not modes |
| [`moneysweep-pr`](#45-moneysweep-pr) | 6 | 0 | 6 | No coordinates |
| [`centinelas-pr`](#46-centinelas-pr) | 6 | 0 | 6 | No record names a place |
| [`mucaro-ai`](#47-mucaro-ai) (adjacent, not a federation member) | none | – | – | At most a contextual map |

- **REQUIRED** means: once the repository adopts this proposal, the mode is in its registry, because a layer for it exists. Nothing is required of a sibling repository today.
- **N/A** means: no layer exists for it. It is neither a low score nor a failure, and it removes no subject from the repository. It says only that nothing can be drawn.
- "Which tools and layers exist is the repository's business" (T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:235`). Each proposal is therefore a suggestion to its owners.

**What is open**

| Question | Who decides | Meanwhile |
|---|---|---|
| May a layer with restricted access be drawn at all? | `thehub-pr` and `spiderweb-pr`, see the [specification, §7](WORKSPACE_SPECIFICATION.md#7-access-three-vocabularies) | Such layers are named here and not proposed as public layers |
| Which source could give the pilot a land use layer? | Owner | The mode cannot be selected, and says why |
| Does a sibling accept its modes? | Its owners | Nothing changes there |

**Sources**

| Repository | Commit that the line numbers refer to | Read |
|---|---|---|
| `aguayluz-pr` | `d5120e9f187c5cf0aa19b73721002bd7dec219c1` | 2026-12-23 |
| `thehub-pr` | `31bfa2c57b850a63b58ac0eba94c647af8e84fc4` | 2026-12-23 |
| `spiderweb-pr` | `545288af06321c0dfdd495ac6108c12618e9214f` | 2026-12-23 |
| `skywatcher-pr` | `5329744429e5748b628503062ce2a5e7202bca37` | 2026-12-23 |
| `ovnis-pr` | `d3aea63aadb3a5796f61d53250885a15e69c0c5d` | 2026-12-23 |
| `moneysweep-pr` | `b3adf977fd7f5d6ee5894599c4ca6788fa86d3d1` | 2026-12-23 |
| `centinelas-pr` | `9962e49faa3a638241d6e25ffc2907e0b778b82d` | 2026-12-23 |
| `mucaro-ai` | `dae30a313676336bdf7ca24770e407ab4deed9e1` | 2026-12-23 |

`path:line` without a repository name means `aguayluz-pr`. A short `:43` means the file named just before it. T1 is code, data files and CI records, T2 is documents. Counts, and the word "today", refer to these commits. A scheduled workflow refreshes the data of `aguayluz-pr`, some of it every 15 minutes (T1 `.github/workflows/refresh.yml:5-7`), so no test pins a number.

## 2. `aguayluz-pr`: modes

Ten modes, in the order of the registry. All are REQUIRED except `land_use`.

| Mode | On when it opens | Off, offered in the mode | What the interface says |
|---|---|---|---|
| `overview` | `municipios`, `municipio_status` (drought), `power_assets`, `water_infrastructure`, `water_monitoring_sites`, `wastewater_assets`, `other_assets`, `service_events` | `barrios`, `hazard_alerts`, `other_alerts`, `river_gauges`, the other municipio fills | Drought: "unavailable" until a refresh. Same layers as `/map` today (T1 `dashboard/src/components/AssetMap.jsx:366`) |
| `hydrology` | `watersheds`, `waterbodies`, `streams_canals`, `river_gauges` | `aquifers`, `wetlands`, `ponds_lakes`, `wells`, `springs`, `municipio_status` (rainfall), `drought_footprint` | On Mona this mode has the watershed outline, 4 wells, 3 springs and 1 river gauge. No stream, waterbody outline, wetland or aquifer is mapped there. A missing drought map never reads "no drought" |
| `water_infrastructure` | `water_infrastructure`, `dams`, `treatment_plants`, `wastewater_plants`, `pump_stations`, `tanks`, `watersheds` | `water_monitoring_sites` | Drawn and total per layer. The asset file and the inventory overlap ([§3.4](#34-one-object-in-two-layers)) |
| `energy` | `power_assets`, `municipios` | – | 39 mapped assets. Links come from the trace tool and rest on distance, so they are dotted: "not verified circuits" (T2 `docs/GIS_VIEWER_API.md:55-57`) |
| `hazards` | `hazard_alerts`, `river_gauges` by flood category | `other_alerts`, `municipio_status` (rainfall), `drought_footprint`, `nws_radar`, `nws_warnings` | The 30-day window and its newest date; how many records are at their own location, at a stand-in point, and without a location |
| `biodiversity` | `wetlands`, `waterbodies`, `watersheds` | `ponds_lakes` | Wetlands only. No species, no protected areas |
| `marine_coastal` | `wetlands` with the filter `wetland_type = Estuarine and Marine Wetland`, `waterbodies` | `nws_warnings` | 2,738 of 7,960 wetlands. Open water is left out. No bathymetry, reefs or coastal barriers |
| `geology` | `aquifers`, `wells`, `springs` | – | Caves and karst are never drawn ([§3.5](#35-not-registered-and-why)) |
| `terrain` | `hillshade` with 3D, `watersheds`, `streams_canals` | – | The sentence of the [specification, §9](WORKSPACE_SPECIFICATION.md#9-extent-zoom-basemap-imagery-and-terrain): display only, no heights read. "Unavailable" without a network |
| `land_use` | cannot be selected | | N/A: "This repository has no land-use data." |

- **Any registered layer can be switched on in any mode** from "All layers". That is a change by the person, kept for that mode. `intakes` and `inventory_gauges` are in no mode and are reached this way.
- **The hazard window** follows the [specification, §8.3](WORKSPACE_SPECIFICATION.md#83-dates), which also gives its counts.
- **Camera, map and panels** do not change with the mode (P-13 in the [specification, §11](WORKSPACE_SPECIFICATION.md#11-frozen-requirements-of-the-pilot)).
- **Presets** are chosen while the modes are built. This table gets them then.

## 3. `aguayluz-pr`: layers

### 3.1 The 28 registered layers

`id` is the id in the registry and in the manifest. Bold rows give the heading, which is a `group_id` of T1 `config/master_gis_layer_registry.v1.json:21-322`, and the subgroup. "Own" and "stand-in" are the words of the [specification, §8.1](WORKSPACE_SPECIFICATION.md#81-own-location-or-stand-in-point). Where only one number is drawn, every record is at its own location.

Short names of sources: USGS is the U.S. Geological Survey, with its data sets WBD (watersheds), NHD (streams and waterbodies) and HA 730-N (aquifers). USFWS NWI is the National Wetlands Inventory. NOAA NWPS is the National Water Prediction Service. PRASA is the island's water and sewer utility; HORNE LLP published the layer with its facilities ([MIGRATION_VECTORS.md](MIGRATION_VECTORS.md#found-on-the-way-not-opened)). HIFLD and EIA are federal sources for energy.

| Layer | Source and what is drawn | Records → drawn | Limit that is shown |
|---|---|---|---|
| **`administrative`** | | | |
| `municipios` | Census outlines, 2023 (T1 `scripts/build_pr_geo_boundaries.py:2-16`; route `server/backend/main.py:631-633`) | 78 | Administrative outlines, not a coastline. Monito: no outline in the bundled municipio file; covered by its watershed polygon |
| `barrios` | Census outlines, same script (route `server/backend/main.py:636-638`) | 901 | Outlines only |
| `municipio_status` | One fill with one subject: `drought`; `event_density` (T1 `server/backend/main.py:641-653`); `rainfall`, one day from 12:00 to 12:00 UTC (T1 `server/backend/hydromet_api.py:469-482`) | 78 outlines | Computed. The drought file is not committed (T1 `server/backend/drought_ops_api.py:18`) |
| **`power_assets`** | | | |
| `power_assets` | Assets of type `power`: 22 from HIFLD, 17 from EIA Form 860 (route T1 `server/backend/main.py:616-628`) | 39 → 39 | No capacity in the data (T1 `config/gis_layer_catalog.yaml:31-33`) |
| **`water_assets`**, `asset_file` | | | |
| `water_infrastructure` | Assets of type `water` with a subtype in the list below; same route | 7,099 → 3,499 | For 3,192 waterworks the source does not say how the point was made |
| `water_monitoring_sites` | Every other asset of type `water`; same route | 12,524 → 12,431: 12,353 own, 78 stand-in | The stand-ins are the drought monitoring areas |
| `wastewater_assets` | Assets of type `wastewater`, from OpenStreetMap; same route | 95 → 95 | One point per mapped area |
| **`operations`** | | | |
| `other_assets` | Any other asset type; same route | 0 | None at this commit. A new type appears here, not in a wrong layer |
| `service_events` | The newest 500 events (T1 `server/backend/main.py:138`, `:320`, `:881-924`) | 500 → 155: 49 own, 106 stand-in | "Sample". 345 of the 500 have no place |
| `hazard_alerts` | Alerts with `event_type = hazard` (T1 `server/backend/main.py:1226-1241`) | 544 → 293: 114 own, 179 stand-in | 251 have no location. The stand-ins share 40 points |
| `other_alerts` | All other alert types; same route | 4,232 → 4,207: 101 own, 4,106 stand-in | 25 have no location. The stand-ins share 76 points. Seven seed alerts are left out |
| **`hydromet`**, `observations` | | | |
| `river_gauges` | NOAA NWPS gauges by flood category (T1 `server/backend/hydromet_api.py:441-466`) | 118 → 118 | Age of the latest reading. 34 gauges have no flood category defined |
| `drought_footprint` | U.S. Drought Monitor areas (T1 `server/backend/drought_ops_api.py:17`, `:185-195`) | not committed | "Unavailable" until a refresh |
| **`hydrography`**, `surface_water` | | | |
| `watersheds` | USGS WBD areas with `level = huc10` (T1 `server/backend/hydro_inventory_api.py:284`, `:289-302`) | 35 → 29 | Six larger HUC8 basins in the same file are left out. Simplified outlines |
| `waterbodies` | USGS NHD areas; same route | 3,869, of which 653 reservoirs | – |
| `streams_canals` | USGS NHD lines in five files (list T1 `server/backend/hydro_inventory_api.py:305-312`) | 15,881, of which 2,508 canals | No file for subbasin 21010007: Mona, Monito, Desecheo |
| `ponds_lakes` | USFWS NWI areas with `kind = waterbody`, in the wetland files | 1,673 | Not wetlands, and never counted as such |
| `inventory_gauges` | USGS and NWS gauge sites (T1 `server/backend/hydro_inventory_api.py:315-333`) | 1,670 → 1,585 | In no mode |
| **`hydrography`**, `groundwater` | | | |
| `aquifers` | USGS HA 730-N areas with `disposition = RETAINED` (T1 `server/backend/hydro_inventory_api.py:336-341`) | 322 → 210, in 104 units | 55 aquifer records have no outline. The one area on Mona, `HA730_P0289`, is marked "'other' in the source, not an aquifer" (T1 `data/geo/pr_aquifers.geojson`) and is not drawn |
| `springs` | USGS, Water Quality Portal, EPA (T1 `server/backend/hydro_inventory_api.py:315-333`) | 228 → 223 | What public sources list, "not an estimate of how many springs exist" (T2 `docs/HYDRO_FEATURE_INVENTORY.md:74-76`) |
| `wells` | USGS, Water Quality Portal, PRASA, EPA; same route | 7,321 → 5,937 | 1,384 EPA wells have no coordinates (T2 `docs/HYDRO_FEATURE_INVENTORY.md:45`) |
| **`ecology`** | | | |
| `wetlands` | USFWS NWI areas with `kind = wetland`, by type (T2 `docs/HYDRO_FEATURE_INVENTORY.md:60`) | 7,960: 2,818 freshwater emergent, 2,738 estuarine and marine, 2,404 freshwater forested or shrub | Open water is left out |
| **`water_assets`**, `inventory` | Route for all six: T1 `server/backend/hydro_inventory_api.py:315-333` | | |
| `dams` | USACE National Inventory of Dams (T2 `docs/HYDRO_FEATURE_INVENTORY.md:56`) | 36 → 36 | – |
| `treatment_plants` | PRASA; EPA (`:55`, `:58`) | 1,762 → 114 | The 1,648 EPA plants have no coordinates |
| `wastewater_plants` | EPA 63, PRASA 51 (`:55`, `:57`) | 114 → 114 | – |
| `pump_stations` | PRASA (`:55`) | 2,112 → 2,112 | State of May 2020 |
| `tanks` | PRASA; EPA (`:55`, `:58`) | 1,573 → 1,571 | State of May 2020 |
| `intakes` | PRASA 138; EPA 690; asset file 7 (`:52`, `:54`, `:55`) | 835 → 138 | In no mode. Only the PRASA ones have coordinates |

- **Infrastructure subtypes:** `waterworks` `reservoir` `pumping_station` `treatment` `irrigation_canal` `canal_feature` `canal_system` `conduit_alignment` `intake_outfall` `historic_aqueduct` `historic_waterworks`. Every water asset is in exactly one of the two water layers.
- **GIS catalogue.** Nine layers stand on seven entries of the catalogue: `municipios`, `barrios`, `power_assets`, `wastewater_assets` and `river_gauges` have their own; `water_infrastructure` and `water_monitoring_sites` share `water_assets`; the two alert layers share `alerts`. The other 19 have no entry and are not exportable.
- **Headings.** The catalogue's own `group` values, such as `utility_assets` (T1 `config/gis_layer_catalog.yaml:24`), are not the registry's `group_id` values. The pilot uses the registry's.
- **Hand-written values** per layer, with their evidence, are in `gis_workspace_layers.json`.

### 3.2 Network sources and basemaps

These have a host, an attribution and terms, and no layer contract.

| Id | Role | Host | Attribution | Terms recorded here |
|---|---|---|---|---|
| `nws_radar`, `nws_warnings` | Overlay | `mapservices.weather.noaa.gov` (T1 `dashboard/src/lib/nws-cloudgis-overlays.js:10`, `:19-36`) | NOAA/NWS CloudGIS (`:38`) | none |
| `hillshade` | Overlay and 3D, one switch | `s3.amazonaws.com` (T1 `dashboard/src/components/AssetMap.jsx:31`) | Terrain: AWS Terrarium (Mapzen/Joerd) (`:602`) | none |
| `osm` | Basemap, default | `a.tile.openstreetmap.org` (T1 `dashboard/src/components/AssetMap.jsx:39`) | © OpenStreetMap contributors (`:41`) | `https://www.openstreetmap.org/copyright`, named only in a test (T1 `dashboard/src/lib/gis/gis.test.js:115`) |
| `satellite` | Basemap, display only | `server.arcgisonline.com` (T1 `dashboard/src/components/AssetMap.jsx:45`) | © Esri World Imagery (`:47`) | none |
| `local`, "Municipio and barrio outlines" | Basemap without a network, always drawn below the others | the local files of `municipios` and `barrios` | U.S. Census Bureau | not needed |

The two NWS overlays are never "ingested, stored or validated" here (T1 `dashboard/src/lib/nws-cloudgis-overlays.js:3-5`). Where no terms are recorded, the manifest says so instead of naming an address.

### 3.3 From a shape to its record

Shapes and records carry different ids. Every shape leads to exactly one record; checked for all 29,622 shapes of these layers.

| Layer | Record id |
|---|---|
| `watersheds` | `WATERSHED:` + `id` |
| `waterbodies`, `kind = reservoir` | `RESERVOIR:NHD:` + `id` |
| `waterbodies`, all others | `WATERBODY:NHD:` + `id`. Exceptions: 22 named waterbodies. Their record, `WATERBODY:GNIS:…`, is found through the claim of the shape and listed in the manifest |
| `streams_canals`, `flow_type = canal/ditch` | `CANAL:NHD:` + `id` |
| `streams_canals`, all others | `STREAM:NHD:` + `id` |
| `ponds_lakes` | `WATERBODY:NWI:` + `id` |
| `wetlands` | `WETLAND:NWI:` + `id` |
| `aquifers` | `AQ:` + `group_key`. The 210 areas lead to 104 records, because one aquifer unit can have several areas |

### 3.4 One object in two layers

Counts of these pairs are never added, and no mode or answer merges them.

| Pair | Overlap |
|---|---|
| `river_gauges` and `inventory_gauges` | All 118 forecast gauges are also inventory gauges |
| `water_infrastructure` and the inventory layers | 124 reservoirs and 7 intakes of the asset file are also in the inventory (T2 `docs/HYDRO_FEATURE_INVENTORY.md:54`), where "OSM reservoirs never merge with NHD reservoirs" (`:100`). Size of the rest of the overlap: not verified |
| `water_monitoring_sites` and `wells`, `springs`, `inventory_gauges` | Both files list USGS and Water Quality Portal sites. Size of the overlap: not verified |
| `waterbodies` and `ponds_lakes` | Two agencies map ponds and lakes, each with its own ids. Size of the overlap: not verified |

### 3.5 Not registered, and why

| Subject | Reason |
|---|---|
| `cave_karst` | Blocked: "every current record is public_generalized, so no geometry is published to the map" (T1 `config/gis_layer_catalog.yaml:94-109`). Springs and wells whose published names mention a cave stay as they are on today's pages |
| `asset_dependencies` | Drawn by the trace tool only, dotted: 87 links, all inferred from distance (T2 `docs/GIS_VIEWER_API.md:30`, `:55-57`). Four more rows of the file are seeds without two located ends |
| Federation grid | Not drawn, and no `Cell_ID` is computed (P-37) |
| Part of the hydrologic inventory: 324 named watercourses, 5 waterfalls, 233 water systems, and 89 reservoirs and waterbodies that have a point but no outline | The plan names no layer for them. They stay listed on `/hydro-inventory` (T1 `dashboard/src/pages/HydroInventoryPage.jsx:64-73`) |
| Land use, species, protected areas, bathymetry, reefs, coastal barriers | No data in this repository |

The registry check refuses, among other things:

- a layer whose catalogue status is `blocked`;
- a duplicate id, or one that does not match `[a-z0-9_]+`;
- an unknown draw band or group;
- a mode that names a layer which is not registered.

## 4. Proposals for the other repositories

### 4.1 `skywatcher-pr` (PITIRRE)

| Mode | Value | Layers it has | Reason and limits |
|---|---|---|---|
| Air | REQUIRED | `airports` (19), `observations` (2), `corridors` (3), `restricted_zones` (24): T1 `skywatcher-pr/configs/gis_layer_catalog.json:11-24`, `:41-75`. Live traffic from the network: T1 `skywatcher-pr/frontend/src/live/sourceCatalog.js:267-273` | The two committed observations are synthetic (T2 `skywatcher-pr/README.md:91-92`). The zones are "modelled, not official airspace" and the corridors are "modelled" (T1 `skywatcher-pr/configs/gis_layer_catalog.json:54`, `:66`). The mode has to say all of this |
| Infrastructure | REQUIRED | `airports`, `restricted_zones` | Asset points are empty: "No infrastructure-asset artifact is connected in Phase 2" (T1 `skywatcher-pr/server/backend/main.py:1038`) |
| Historical Activity | REQUIRED | `observations` by date, `observation_density` | T1 `skywatcher-pr/configs/gis_layer_catalog.json:20`, `:117-127`. The tracks, `adsb_tracks` and `imported_tracks`, are RESTRICTED (`:81`, `:94`) and empty without their databases (T2 `skywatcher-pr/README.md:92-93`) |
| Land | N/A | municipio outlines only | "the largest missing top-level ontology binding" (T2 `skywatcher-pr/docs/architecture/ADR_PITIRRE_DOMAIN_MODEL_v0_1.md:62`) |
| Water | N/A | none | Source registries, schemas and fusion results exist (T2 `skywatcher-pr/docs/architecture/ADR_PITIRRE_DOMAIN_MODEL_v0_1.md:58-59`), but none of the eleven catalogue layers is a water layer |
| Space | N/A | none | None of the six map views is about space (T1 `skywatcher-pr/frontend/src/map/views.js:33-40`) |
| Multi-Domain Correlation | N/A | none | Needs located records of two domains. `aircraft_relations` stays within Air and is RESTRICTED (T1 `skywatcher-pr/configs/gis_layer_catalog.json:103-107`) |

- N/A for a mode changes nothing about the four domains. They stay as registered, with the state "CANDIDATE_BINDING" (T1 `skywatcher-pr/configs/pitirre_domain_registry.json:3-4`).
- The console view stays offline (T1 `skywatcher-pr/frontend/src/map/views.js:35`).
- `n400ah_tracks` is blocked (T1 `skywatcher-pr/configs/gis_layer_catalog.json:140-146`) and is not proposed.
- The handoff asks to preserve SACI_PR. No definition is recorded; see [ARCHITECTURE_RECONCILIATION.md](ARCHITECTURE_RECONCILIATION.md).

### 4.2 `spiderweb-pr`

| Mode | Value | Layers it has | Reason and limits |
|---|---|---|---|
| Locations | REQUIRED | `gazetteer_pr_domestic_names`: 1,982 named natural features (T1 `spiderweb-pr/server/backend/main.py:378-387`). After an ingestion run also `municipios` 78, `tracts` 981, `places` 292, `barrios` 939, `puma` 24 (T1 `spiderweb-pr/data/tiger/2025/manifest.json:8-92`). `sites` | Of these files only the gazetteer is committed. A layer without a file answers with an empty collection (T1 `spiderweb-pr/server/backend/main.py:502`), which reads as "nothing there". It should read "unavailable" |
| Infrastructure | REQUIRED | `nid_dams`: 36 after an ingestion run (T1 `spiderweb-pr/data/reference_geo/nid_dams_manifest.json:4-16`). `sites` with an `infrastructure_class` | The 17 power layers and 13 water and sewer layers of its layer list are names without geometry (T1 `spiderweb-pr/configs/layer_catalog.yaml:5-6`, `:111`, `:187`) |
| Historical Footprints | REQUIRED | NOAA emergency response images and their outlines, before and after an event (T1 `spiderweb-pr/server/frontend/src/spatial/imagery/eriLayers.ts:10-16`; `spiderweb-pr/server/frontend/src/spatial/imagery/eriApi.ts:17-19`) | Needs the network. No record defines "historical footprint"; dated image outlines are the only dated areas found |
| Entities | N/A | – | Organisations and contracts have no place. They reach the map through a site (T1 `spiderweb-pr/server/frontend/src/modules/SpatialIntelligence.tsx:458-464`), which is Locations |
| Networks | N/A | – | The graph is a page of its own: "tables, cards and graphs, not map features" (T1 `spiderweb-pr/server/frontend/src/App.tsx:49`) |
| Spatial Relationships | N/A | – | `corridors` has a binding, no committed file and the class OBSERVE_ONLY (T1 `spiderweb-pr/configs/spatial_layer_bindings.yaml:52-56`; `spiderweb-pr/configs/layer_catalog.yaml:16-19`, `:383-391`). Distance, buffer and area queries are tools and work in every mode |
| 4D Intelligence | N/A | – | The date chosen in the timeline is shown there and in the status line, and filters no layer (T1 `spiderweb-pr/server/frontend/src/App.tsx:94`, `:447`, `:532`) |

- `sites` belongs to the family `operational_sites`, whose class V2 means RESTRICTED (T1 `spiderweb-pr/configs/layer_catalog.yaml:12-15`, `:311-316`). The committed sites are eight demo rows at municipio centres (T1 `spiderweb-pr/server/ingestion/seed_demo.py:11-14`, `:57-66`).
- The ten registered access points have no registered geometry, so none is drawn (T1 `spiderweb-pr/registry/access_points/inland.json:52`, `spiderweb-pr/registry/access_points/offshore.json:52`).
- The `public_safety` layers of its list concern missing persons (T1 `spiderweb-pr/configs/layer_catalog.yaml:338-350`). They are never proposed as a layer.
- Its workbench, inspector and timeline are a domain variant and stay.

### 4.3 `ovnis-pr`

| Mode | Value | Layers it has | Reason and limits |
|---|---|---|---|
| Cases | REQUIRED | `cases`: 469 of 470, on 97 positions (T1 `ovnis-pr/dashboard/src/components/CaseMap.jsx:247-286`). `municipios` as background (`:227-235`) | No case records where its position comes from (T2 `ovnis-pr/docs/ROAD_TO_100.md:35`), and the map has to say so. One position holds 33 cases. They should be drawn once with a count at every zoom; the map of today bundles points only up to zoom 12 (T1 `ovnis-pr/dashboard/src/components/CaseMap.jsx:251`) |
| Chronology | REQUIRED | `cases` by `date_local` | 271 full dates, 59 with year and month, 140 with a year only. The map already treats a coarse date as a span and drops no case (T1 `ovnis-pr/dashboard/src/components/CaseMap.jsx:110-130`). Keep that |
| Witness Observations | REQUIRED | `cases` classed by `witness_type` | 430 of 470 say "civilian"; `witness_count` is empty everywhere. Only the class is drawn. The name field of the API (T1 `ovnis-pr/server/backend/main.py:142-146`) is never a label, a map field or an export column |
| Historical Sites | N/A | – | No layer of sites. `nearest_feature` is empty in all 470 cases |
| Environmental Context | N/A | – | No environmental layer. The field `environment` names the medium of a case (air 204, land 42, underwater 32) and is unknown for 192 |
| Case Correlation | N/A | – | `matched_case_id` is empty in all 470 cases. Cases on one position share a place name, which is no relation |

- Counts: T1, recounted from the case file; the released map file carries all of these fields for its 469 cases, so the first three modes need no new route.
- The handoff also asks for historical imagery, and to separate documented observations from hypotheses (§8). The map has a layer for neither. Hypotheses have a file of their own, which is empty (T1 `ovnis-pr/data/research/hypotheses.jsonl`; T2 `ovnis-pr/docs/RESEARCH_LEDGERS.md:9`, `:17`). If one is ever drawn, it needs a layer of its own, not a class of `cases`.
- Case density per municipio is a fill, not a mode. Of the 93 cases with a value under `municipality`, four name a municipio; the others say "southwest", "island-wide" and the like.
- Its roadmap bars new pages for now ([specification, §15](WORKSPACE_SPECIFICATION.md#15-required-or-na-per-repository), reason 10).

### 4.4 `thehub-pr`

N/A for all four. The hub has five views behind a switch, not modes of one map (T1 `thehub-pr/server/frontend/src/components/gis/GisViewSwitch.jsx:8-14`), and its proposed layout record says that its maps "illustrate data and stay embedded" (T2 `thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:3`, `:29`). The values become REQUIRED if the hub builds a workspace.

| Mode asked for | What serves it today |
|---|---|
| Federation Overview | Property Map: located records of all producers, by declared precision (T2 `thehub-pr/docs/federation/PROPERTY_MAP_V1.md:26-33`, `:63-68`) |
| Program Overlays | Property Map: records grouped by producer, stream and category, never summed (`:41-42`) |
| Integrated Analysis | Records near a point (`:22`), and the AOI comparison view |
| Cross-Domain Monitoring | Nothing on a map. The event timeline orders the OVNIs cases only, without coordinates (T2 `thehub-pr/docs/federation/EVENT_TIMELINE_V1.md:3-5`, `:32-34`) |

Views across producers belong to the hub (T2 `thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:23`). No producer's registry gets them.

### 4.5 `moneysweep-pr`

N/A for all six: "Data-table centric (not geospatial), so no map" (T2 `moneysweep-pr/dashboard/README.md:12-13`).

| Mode asked for | What it has | What would change it |
|---|---|---|
| Geographic Distribution | `municipality_density`, done: the list of 78 municipios (T1 `moneysweep-pr/exports/gis/layer_manifest.json:4-12`), and contract totals per municipio | An outline map. **The first candidate.** It has to say that a contract counts at the seat of an organisation, not at the place of the work (T1 `moneysweep-pr/server/backend/main.py:226`) |
| Public Projects | `project_points`, blocked: "No lat/lon committed" (T1 `moneysweep-pr/exports/gis/layer_manifest.json:37-45`) | Recorded coordinates. A municipio centre is no substitute: the federation's matrix "does not centroid-geocode missing records" (T2 `spiderweb-pr/docs/FEDERATION_GIS_CAPABILITY_MATRIX_v1.md:46`) |
| Contracts | `contract_flows`, blocked (T1 `moneysweep-pr/exports/gis/layer_manifest.json:59-67`) | Coordinates of project and recipient |
| Funding | `debt_fiscal_overlay`, partial, a table without geometry (T1 `moneysweep-pr/exports/gis/layer_manifest.json:26-34`) | Attribution per municipio |
| Recipients | The same municipio totals | A recorded place of performance |
| Expenditures | No layer | A layer |

Totals per municipio are a display grouping, not a key that joins repositories (T2 `moneysweep-pr/docs/SPATIAL_OVERLAY_JOIN_RULES.md:21`).

### 4.6 `centinelas-pr`

N/A for all six: Public Projects, Permits, Environmental Review, Public Participation, Regulatory Geography, Project Monitoring. One reason holds for all.

| Fact | Evidence |
|---|---|
| None of its 93 live signals names a municipio, because "nothing in this repo resolves them" | T1 `centinelas-pr/scripts/build_signal_ledger.py:54` |
| A test of its own expects no map surface on any page | T1 `centinelas-pr/frontend/tests/runtime-receipt.spec.mjs:12-13`, `:120-130` |
| It consumes geometry from `spiderweb-pr` and makes none | T1 `centinelas-pr/.federation/gui_backend_contract.json:43` |

What would change it: records that name a municipio, or records with verified coordinates, for which an exporter already waits (T1 `centinelas-pr/federation/spatial/export_pr_grid_v2_exact_observations.py:80-90`); and a decision of its owners to change that test.

### 4.7 `mucaro-ai`

Adjacent, not a federation member. The handoff asks for no modes and rules out a dedicated GIS application. A contextual map would show the result of one question inside the conversation. Two facts shape it. The product is conversation-first, and may have dedicated workspaces "including GIS" (T2 `mucaro-ai/docs/release/MUCARO_RELEASE_ENGINEERING_CONTRACT_V1.md:30-32`, `:46`). Its page loads no outside images (T1 `mucaro-ai/backend/app/http_guards.py:19`), so such a map needs local outlines.

## 5. Layer classes per repository

Same meaning of REQUIRED and N/A as above. `moneysweep-pr`, `centinelas-pr` and `mucaro-ai` draw no map: N/A in every row. The stand-in mark and the other rules for all layers are in the [specification, §15](WORKSPACE_SPECIFICATION.md#15-required-or-na-per-repository).

| Layer class | `aguayluz-pr` | `spiderweb-pr` | `skywatcher-pr` | `ovnis-pr` | `thehub-pr` |
|---|---|---|---|---|---|
| Administrative outlines | REQUIRED | REQUIRED (1) | REQUIRED | REQUIRED | REQUIRED |
| Own records as points | REQUIRED | REQUIRED | REQUIRED | REQUIRED | REQUIRED |
| Own records as lines or areas | REQUIRED | REQUIRED (1) | REQUIRED (2) | N/A (3) | REQUIRED (4) |
| Counts or values per municipio | REQUIRED | REQUIRED | REQUIRED | REQUIRED | N/A (5) |
| Links between records | REQUIRED | N/A (6) | REQUIRED (7) | N/A (3) | N/A (6) |
| Records filtered by time | REQUIRED | N/A (8) | REQUIRED | REQUIRED | N/A (8) |
| Other sources over the network | REQUIRED | REQUIRED (9) | REQUIRED (9) | N/A (10) | REQUIRED (9) |
| A basemap that needs no network | REQUIRED | REQUIRED (1) | REQUIRED | REQUIRED | REQUIRED |
| Imagery, display only | REQUIRED | REQUIRED (9) | REQUIRED | N/A (10) | REQUIRED |
| Terrain, display only | REQUIRED | REQUIRED | REQUIRED | REQUIRED | N/A (11) |
| Restricted or blocked layers, listed with the reason | REQUIRED | REQUIRED | REQUIRED | N/A (12) | REQUIRED |

1. The files come from an ingestion run and are not committed; until then "unavailable" (T1 `spiderweb-pr/server/backend/main.py:391-400`, `:502`).
2. Modelled zones and corridors, never shown as official airspace (T1 `skywatcher-pr/configs/gis_layer_catalog.json:52-75`).
3. Cases are points, and none is linked to another.
4. Areas of outside sources, marked as documented or modelled (T1 `thehub-pr/server/frontend/src/gis/interpretive.js:20-38`).
5. The hub outlines a municipio that a record names (T2 `thehub-pr/docs/federation/PROPERTY_MAP_V1.md:68`). The number of records stands in a list beside the map, not in a fill (T1 `thehub-pr/server/frontend/src/components/gis/PropertyMap.jsx:186-190`).
6. No link has geometry.
7. RESTRICTED: `aircraft_relations` (T1 `skywatcher-pr/configs/gis_layer_catalog.json:103-107`).
8. Its timeline drives no map (T1 `spiderweb-pr/server/frontend/src/App.tsx:532`; T2 `thehub-pr/docs/federation/EVENT_TIMELINE_V1.md:32-34`).
9. Emergency response images in `spiderweb-pr`; live overlays in `skywatcher-pr` (T1 `skywatcher-pr/frontend/src/live/sourceCatalog.js:182-190`); USGS imagery in `thehub-pr` (T1 `thehub-pr/server/frontend/src/gis/basemaps.js:11-19`).
10. Its map has one network basemap and terrain shading, nothing else (T1 `ovnis-pr/dashboard/src/components/CaseMap.jsx:28-47`).
11. The hub dropped the tiles that the others use, because their heights have different references, and uses a source with one reference (T2 `thehub-pr/docs/federation/DIGITAL_TWIN_V1.md:20-25`). That is stricter, and it stays.
12. It has no restricted layer.

## 6. Not audited, excluded

Transparencia Electoral and CatalogoDigital: NOT AUDITED: owner authorization required. CorilloFinder: excluded.
