# Workspace specification

**PROPOSAL. Not accepted by the federation. Written for the AguaYLuz-PR pilot; nothing here changes another repository.**

2026-12-23. "FUGA" is a provisional name; code uses `gis-workspace`.

## 1. In one page

**What it is.** One way to describe a map workspace: a single map, registered modes and layers, panels that dock, views that can be saved, and rules for showing data honestly. The pilot builds it on the `/map` page of `aguayluz-pr`. It is still being built: what this file says about the pilot is its design, not a verified result.

**What it is not.** It is not a new data contract. It reuses the fields of the contracts in force, shows where they have no field, and claims conformity with none of them.

**Words on this page.** The *handoff* is the owner's request for this work. The *plan* is the approved plan that answers it; its percentages are judgements. Neither is a file of a repository. A *gate* is one of the 20 checks that the handoff names ([§12](#12-the-20-gates)). T1 marks code, data files and CI records, T2 marks documents. More words are in [§2](#2-sources-and-the-rules-that-already-exist).

**What is open**

| Question | Why it is open | Who decides | Meanwhile |
|---|---|---|---|
| May `aguayluz-pr` use the spatial-first layout, where the map fills the window and everything else floats over it? | The hub's record is "Proposed — NOT ACCEPTED". It says that this repository is "not required to" use that layout and that its maps "stay embedded". It also lets each view choose (T2 `thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:3`, `:28-29`). The plan puts a yes at 70 % | Hub maintainers | The pilot departs from the record by choice, follows the rules of the layout, and stays unmerged |
| Is the evidence enough for a merge? | A yes from the hub is not the only condition. This repository asks for "independent evidence" for "every applicable gate" (T2 `docs/MASTER_GIS_LAYER_REGISTRY_V1.md:31`). Reviews by the pilot's agents do not count | Owner | Not merged |
| What are the limits for mode switch, time step and panel resize? | Nothing like them exists today, so there is no baseline ([§13](#13-performance)) | Owner | Measured and reported; no limit, no pass |
| Which extent does a federation map open on? | No approved map-view extent exists ([§9](#9-extent-zoom-basemap-imagery-and-terrain)) | `spiderweb-pr` | Home is the pilot's own fit |
| Does another repository adopt this? | Each has conditions of its own ([§15](#15-required-or-na-per-repository), [§17](#17-conditions-before-another-repository-adopts-this)) | Owner and that repository | Nothing changes there |

**What to read**

| Reader | Sections |
|---|---|
| Owner | This page, [§12](#12-the-20-gates) to [§15](#15-required-or-na-per-repository) |
| Maintainers of the hub and the sibling repositories | [§4](#4-layer-contract) to [§7](#7-access-three-vocabularies) for the field tables, [§15](#15-required-or-na-per-repository) to [§17](#17-conditions-before-another-repository-adopts-this) |
| Builders of the pilot | [§8](#8-honest-data) to [§14](#14-receipts) |

Modes and layers one by one: [MODE_AND_LAYER_REGISTRIES.md](MODE_AND_LAYER_REGISTRIES.md). Pages and panels: [SITEMAPS.md](SITEMAPS.md).

## 2. Sources, and the rules that already exist

| Repository | Commit that the line numbers refer to | Read |
|---|---|---|
| `aguayluz-pr` | `d5120e9f187c5cf0aa19b73721002bd7dec219c1` | 2026-12-23 |
| `thehub-pr` | `31bfa2c57b850a63b58ac0eba94c647af8e84fc4` | 2026-12-23 |
| `spiderweb-pr` | `545288af06321c0dfdd495ac6108c12618e9214f` | 2026-12-23 |
| `spiderweb-pr`, branch `feat/federation-spatial-architecture-v1` (not merged, cited once in §4) | `8e9e2b64e0dbaf5c36cb6c680abae6dba03eb4f5` | 2026-12-23 |
| `skywatcher-pr` | `5329744429e5748b628503062ce2a5e7202bca37` | 2026-12-23 |
| `ovnis-pr` | `d3aea63aadb3a5796f61d53250885a15e69c0c5d` | 2026-12-23 |
| `moneysweep-pr` | `b3adf977fd7f5d6ee5894599c4ca6788fa86d3d1` | 2026-12-23 |
| `centinelas-pr` | `9962e49faa3a638241d6e25ffc2907e0b778b82d` | 2026-12-23 |
| `mucaro-ai` (adjacent, not a federation member) | `dae30a313676336bdf7ca24770e407ab4deed9e1` | 2026-12-23 |

**How to read a citation.** `path:line` without a repository name means `aguayluz-pr`. A short `:43` means the file named just before it. Files that the pilot will create are named without a path. Counts, and the word "today", refer to the commits above unless another date stands beside them. A scheduled workflow refreshes the data, some of it every 15 minutes (T1 `.github/workflows/refresh.yml:5-7`), so tests recount and never pin a number.

**Words used here, in the registries and in the sitemaps**

| Word | Meaning |
|---|---|
| Rail, dock, sheet | The rail is the strip of buttons that open the panels. A dock is a place at the left, right or bottom edge of the map that holds one open panel. On a small screen one sheet at the bottom takes the place of the docks |
| Pin, pin preview, bubble | A pin is a drawn point. Its preview opens while the pointer rests on it. A bubble stands for several points and shows how many |
| Draw band | One of seven levels in which layers are drawn, such as areas or points ([§5](#5-registry-entry-and-federation-map-runtime10)) |
| Class, predicate | A class is one entry of a legend. The predicate is the one rule that decides which records are shown |
| Ledger | A count that puts every record in exactly one row, so that the rows add up to the total |
| Seed alert | One of the seven placeholder rows in the alert file. Its `source_ref` begins with `seed://` (T2 `README.md:307-308`) |
| HUC10, HUC8 | Codes of the U.S. Geological Survey for drainage areas. The watershed file holds 29 HUC10 watersheds and 6 larger HUC8 basins (T2 `docs/HYDRO_FEATURE_INVENTORY.md:51`) |
| `Cell_ID` | The identifier of a cell in the federation's shared grid. Records of two repositories are joined by it (T2 `docs/SPATIAL_OVERLAY_JOIN_RULES.md:3`, `:13`) |
| Guest, Operator | The two ways to use the desktop application. A Guest only reads (T1 `desktop/config.py:143-158`) |
| Inert | Cannot be clicked, focused or read by a screen reader. Closed panels and the hidden map are inert |

**Rules by reference.** They are not repeated here.

| Subject | Where the rule is | State |
|---|---|---|
| Map view: rules 1 to 13, small screens, accessibility | T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:200-254` | Written for the map views of `spiderweb-pr`, `skywatcher-pr` and `ovnis-pr` (`:190-193`). Followed here by choice |
| Sidebar over a map | T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:289-301` | Followed |
| Colours, sizes, motion | T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:62-73` | The pilot takes stacking, motion and sizes from `--fd-*`. It changes no palette |
| Who shows what | T2 `thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:23` | Accepted (`:3`). Cross-producer views stay in the hub |
| Data across repositories | T2 `docs/SPATIAL_OVERLAY_JOIN_RULES.md:3`, `:7-13` | Everything goes through `Cell_ID` |
| Evidence planes | T2 `docs/MASTER_GIS_LAYER_REGISTRY_V1.md:15-19` | OBSERVED, COMPUTED, HYPOTHETICAL, UNRESOLVED |
| Same watershed is never exposure | T2 `.claude/skills/hazard-advisory-ingestion-and-binding/SKILL.md:16` | In force here |
| How precision is drawn | T2 `thehub-pr/docs/federation/PROPERTY_MAP_V1.md:63-68` | The hub's own map. The pilot takes its hollow ring |
| No exact coordinate from a centroid | T1 `thehub-pr/schemas/contracts/retrieval_object.v1.schema.json:5`, `:43`, `:56` | Frozen, but for the boundary between the hub's evidence, intelligence and control planes; no running component read or wrote it when it was added (T2 `thehub-pr/schemas/contracts/README.md:3`, `:54`). Cited as a principle, not as a contract the pilot implements |
| Contract generation | T1 `thehub-pr/registry/spatial/contract_generation.json:91-92`, `:99` | `federation-spatial-index/1`, CLOSED. The pilot leaves it unchanged |

**Conform means meeting the rules and contracts. A domain variant, such as the workbench, inspector and timeline of `spiderweb-pr`, stays as it is.**

The Federation Analytical Workbench Standard (FAWS v0.1) is a draft and not in force (T2 `thehub-pr/docs/governance/FAWS_V0_1_PROPOSAL.md:3`). It would leave profiles and presets to each domain repository (`:14`). In its terms, a mode or preset here is an entry of the repository's own "preset library" (`:16`).

Terms with no recorded definition, such as SACI_PR, SW4DI, VEE or "detachable backdrop", are listed in [ARCHITECTURE_RECONCILIATION.md](ARCHITECTURE_RECONCILIATION.md#8-terms-without-a-recorded-definition). None is defined here.

Where the pilot departs from one of these rules or from the handoff, "change it here first, then build" among them, stands in [section 9 of the same file](ARCHITECTURE_RECONCILIATION.md#9-where-the-pilot-departs-and-why).

## 3. The 14 entities

"New" is what no contract in force supplies.

| Entity | What it is | Fields in the pilot | Supplied by | New |
|---|---|---|---|---|
| Workspace | One map and what a person arranged on it | `version mode overrides filters time camera selection group panels docks rail favourites customGroups presets views mapOnly statuses` | Hub map state, for the map part ([§6](#6-the-store-and-the-hubs-13-state-fields)) | The arrangement |
| Mode | A registered set of layers, filters and suggested panels for one question | `id icon selectable reasonKey layers order basemap terrain panels presets narrative` | Nothing. The hub's word `mode` means the renderer, `2d` or `3d` (T1 `thehub-pr/server/frontend/src/gis/contracts.js:3`, `:68-69`) | All of it |
| Layer | One meaning drawn from one dataset | Registry entry ([§5](#5-registry-entry-and-federation-map-runtime10)) and manifest record ([§4](#4-layer-contract)) | Layer schema 1.0, GIS catalogue 1.0, layer registry v1 | Modes, placement counts, reasons |
| Layer group | The heading a layer stands under | `group_id`, `subgroup`; a person's own groups: `id name layers` | T1 `config/master_gis_layer_registry.v1.json:21-24` | `subgroup`, own groups |
| Basemap | Background, never evidence | id, title, host, attribution, terms | Hub field `imagerySelection`; the hub's provider list says the same (T1 `thehub-pr/server/frontend/src/gis/basemaps.js:1-2`) | A basemap that needs no network |
| Tool | An action on the map: search, measure, buffer, trace | id, icon, name, default dock, and whether it holds the map while it runs | Rules 8 and 11 of the standard; the mirrored viewer (T2 `docs/GIS_VIEWER_API.md:70-79`) | A running tool blocks selection |
| Filter | What is left out of view | `classes text values needsReview criticalOnly`; `filters.area` applies to every layer | Hub field `filters`; catalogue `classification` | One predicate for map, table, charts and legend |
| Panel | A non-modal overlay that docks | Per panel: id and `dock` (`left`, `right`, `bottom`). Per dock: `open`, the id of its one panel, and `size` | Rules 3 to 10 of the standard | Docks and their limits |
| Selection | One record, the same everywhere; or one class | `layerId recordType recordId featureId lngLat`; class: `layerId field value` | Hub field `selectedFeatureIds`; map runtime `interaction.select` | The link from a shape to its record |
| Rendering configuration | How a layer is drawn | `style classes cluster controls minzoom maxzoom opacity`, order, `subject` | Map runtime `render`, `visibility`, `opacity` | The fields missing in [§5](#5-registry-entry-and-federation-map-runtime10) |
| Dataset | The source a layer is drawn from; several layers can share one | `dataset_id source_authority source_url provenance license refresh_policy last_refresh source_manifestation_sha256` | Layer schema 1.0, layer registry v1 | `dataset_id` |
| Saved view | A named copy of what the map shows | `id name savedAt mode layers basemap camera filters time` | Nothing in force. "Workspace layouts" is a deferred capability of the hub (T1 `thehub-pr/federation/twin/FEDERATION_TWIN_DERIVED_EXTENSION_MANIFEST_V1.json:799-811`). The mirrored viewer has bookmarks | All of it |
| Temporal state | The time the map shows | `time.hazard`, `time.density`, `time.rainfall` | Hub field `time`; catalogue `temporal_field` | One window per kind of record |
| Analytical result | A computed answer with its method and inputs | evidence class, method, inputs with hash, counts, record ids | `gis-query/1.0` for area queries (T1 `server/backend/gis_api.py:256-260`) | `gis-workspace-watershed/1.0` ([§8.2](#82-the-watershed-answer)) |

## 4. Layer contract

**The workspace manifest (`gis-workspace-manifest/1.0`) is a separate document with a published field mapping to `federation-spatial-contract/1.0`. It does not claim conformity.** It is served at `GET /gis-workspace/manifest`. Hand-written values and their evidence are in `gis_workspace_layers.json`; counts, extents, dates and hashes are read from the data the server is running on.

`federation-spatial-contract/1.1` is already used by an unmerged identity registry and must not be used for layers (T1 `spiderweb-pr/schemas/federation_spatial_identity_v1_1.schema.json:87`, on the branch named in §2). The next catalogue version proposed to `spiderweb-pr` is `gis-layer-catalog/1.1`, always written in full.

The handoff's rule holds: layer visibility does not decide whether a dataset is valid or available. Nothing is ingested again and no geometry is stored a second time: the workspace reads the files that are there (P-37).

### 4.1 Field mapping

Numbers in brackets are lines of the file in the column head. All fields of the layer schema are on `schemas/federation_spatial_layer_v1.schema.json:6`, the required ones on `:5`.

| Handoff item | Manifest | Layer schema 1.0 | Catalogue 1.0, `schemas/gis_layer_catalog_v1.schema.json` | Layer registry v1, `config/master_gis_layer_registry.v1.json` |
|---|---|---|---|---|
| Stable dataset identity | `dataset_id` | none | none | none |
| Stable layer identity | `layer_id` `layer_version` | `layer_id` `layer_version` | `layer_id` (63) | `layer_id` (324) |
| Source authority | `source_authority` `source_url` | the same two | none | `source_authority` (326) `source_url` (327) |
| Provenance | `producer_repo` `provenance` `source_manifestation_sha256` | `producer_repo` `source_manifestation_sha256` `logical_sha256` | `producer_repo` (11) `generated_from` (12) | `source_record_id` (328) `manifestation_sha256` (329) |
| Geometry type | `geometry_types` | `geometry_types` | `geometry_types` (84) | `geometry_type` (330) |
| CRS | `crs`, always `EPSG:4326` | `crs` | none | `crs` (331) |
| Spatial extent | `bbox` | `bbox` | none | `coverage_scope` (332), in words |
| Temporal coverage | `temporal_extent` | `temporal_extent` | `temporal_field` (95) | `valid_from` (333) `valid_to` (334) |
| Accuracy | `coordinate_method` `coordinate_confidence` `horizontal_accuracy_m` | the first two | `precision_field` (100) `precision_max_zoom` (104) | none |
| Resolution | `resolution` | none | none | none |
| Version | `layer_version` `last_refresh` `refresh_policy` | the same three | none | `retrieved_at_utc` (335) `refresh_policy` (337) |
| Licensing | `license` | `license` | none | none |
| Record count | `feature_count` `located_count` `placement_counts` | `feature_count` | none | none |
| Availability | `data_available` `unavailable_reason` `requires_network` | none | `data_available` (112), without a reason | none |
| Sensitivity | `sensitivity_class` `access_class` `exportable` | the first two | `access_default` (68) `exportable` (107) | none |
| Validation status | `certification_state`, always `OPEN`; `evidence_class` | `certification_state`; `status` is the state of the work | `status` (69), "not a runtime health signal" (70) | `evidence_class` (336) `certification_state` (340) |
| Applicable modes | `applicable_modes` | none | none | none |

| Rule | Fields |
|---|---|
| Never missing | `producer_repo dataset_id layer_id layer_version group_id source_authority geometry_types crs bbox feature_count located_count placement_counts data_available access_class sensitivity_class evidence_class identity_semantics applicable_modes certification_state`, and one of `source_url` or `provenance` |
| Null only when the data could not be read | `feature_count located_count`; then `data_available` is `false` and `unavailable_reason` says why. `bbox` is null then too, and also when the data was read and holds nothing that can be drawn |
| Always the same value | `identity_semantics: CANDIDATE_NOT_IDENTITY`, `certification_state: OPEN` |
| May be empty, and is then named in the layer's `contract_gaps` | Every other field. For the two alert layers this includes the catalogue's missing `precision_max_zoom` |
| Never filled, named once in the manifest's own `contract_gaps` | `domain logical_sha256 status source_record_id coverage_scope valid_from valid_to retrieved_at_utc render_style interaction_contract` |

- The manifest also has `title`, `group_id`, `catalog_layer_id` and `identity_semantics`, and for some layers `subjects` and `shape_records`. No handoff item asks for them.
- `placement_counts` holds `own_location` and `stand_in`. Their sum is `located_count` ([§8.1](#81-own-location-or-stand-in-point)).
- `evidence_class` takes the four planes of T1 `config/master_gis_layer_registry.v1.json:15-20`. The list for `coordinate_method` comes from T1 `schemas/federation_spatial_feature_v1.schema.json:21`; the layer schema accepts any text there.
- `source_manifestation_sha256` comes from the existing `cached_file_sha256` for layers drawn from one file (T1 `src/aguayluz/hydro_inventory.py:1274-1277`).
- A `feature_count` of null would fail the 1.0 layer schema, which asks for a whole number. This is one reason why the manifest does not claim conformity.
- Values also pass the stricter copy of the layer schema in `spiderweb-pr`: ids and versions are not empty, `last_refresh` is a date-time (T1 `spiderweb-pr/schemas/federation_spatial_layer_v1.schema.json:9`, `:15`).
- The catalogue's own `data_available` is not enough. The server sets it when a layer has a loader, not when it has data (T1 `server/backend/gis_wiring.py:139-140`). Two inventory routes answer with an empty collection when their file is missing (T1 `server/backend/hydro_inventory_api.py:300-301`, `:339-340`). The manifest checks the data.
- No scale range is set in `gis_workspace_layers.json` today. One that is set has the window size, the features drawn and the time beside it. The mirrored catalogue keeps its zoom limits at null until they are measured (T1 `config/gis_layer_catalog.yaml:10`).

### 4.2 Which contract each repository can use today

The producer lists are closed. The first six schemas accept four repositories, the last three accept five (T1 `spiderweb-pr/schemas/federation_spatial_layer_v1.schema.json:10`, `spiderweb-pr/schemas/gis_layer_catalog_v1.schema.json:24`).

| Repository | Layer, feature, impact report, map runtime, geopack, spatial manifest 1.0 | Catalogue, query, scenario 1.0 | Holds the files | Can publish today |
|---|---|---|---|---|
| `spiderweb-pr` | listed | listed | all nine; it is their author | all |
| `aguayluz-pr` | listed | listed | copies of all nine | all |
| `skywatcher-pr` | listed | listed | copies of all nine | all |
| `moneysweep-pr` | listed | listed | none; a layer list of its own (T1 `moneysweep-pr/exports/gis/layer_manifest.json:1-13`) | a workspace manifest; contract records once it adopts the files |
| `ovnis-pr` | not listed | listed | none | a workspace manifest; a catalogue once it adopts the files |
| `centinelas-pr`, `thehub-pr` | not listed | not listed | none | a workspace manifest only |
| `mucaro-ai` | not listed | not listed | none | not applicable: not a member |

A repository that is not listed publishes only a workspace manifest and says that it is not a contract record. The hub's own code already counts six producers, `ovnis-pr` and `centinelas-pr` among them (T1 `thehub-pr/src/hub/spatial.py:26-35`). The request to widen the lists is in [UPSTREAM_PACKETS.md](UPSTREAM_PACKETS.md).

"Copies" means the same contracts, not the same bytes. In `aguayluz-pr` and `skywatcher-pr`, five of the nine files differ from the author's: layer, feature, impact report, spatial manifest and geopack (T1, SHA-256 compared at the commits of §2).

## 5. Registry entry and `federation-map-runtime/1.0`

The registry entry is the one description of a layer that map, legend, table and charts read. Contract lines: T1 `schemas/maplibre_layer_runtime_v1.schema.json:7-12`.

| Registry entry | Contract field | Note |
|---|---|---|
| `id` | `layer_id` | |
| `kind`: `vector`, `raster`, `terrain` | `source.kind`: `geojson`, `raster`, `raster-dem` | The pilot draws no vector tiles |
| `style(ctx)`: `type`, `paint`, `layout` | `render.type`, `render.paint`, `render.layout` | A contract record holds one render type; a registry layer can have one style layer per band |
| `minzoom`, `maxzoom` | `render.minzoom`, `render.maxzoom` | Same words |
| effective `visible` | `visibility`: `visible` or `none` | |
| `opacity` | `opacity`, 0 to 1 | Same word |
| `fields` | `interaction.inspect` | True when there is something to show |
| `selectable` | `interaction.select` | |
| preview under the pointer | `interaction.hover` | |
| time filter | `interaction.time_filter` | True when the records carry a date |
| manifest `producer_repo`, `layer_version` | `provenance.producer_repo`, `provenance.layer_version` | The contract also requires `provenance.logical_sha256`, which the pilot does not have |

**No field in the contract for:** draw band, order inside a band, group, legend classes, clustering, label limits, settings per mode. They are proposed to `spiderweb-pr` as additions in [UPSTREAM_PACKETS.md](UPSTREAM_PACKETS.md).

The pilot publishes no map-runtime record. The offline data of the desktop application is not a `fedgeopack/1.0`.

**Entry shape.** `id group subgroup kind catalogId dataKey include recordType featureId titleField fields classes cluster style controls controlReasons minzoom maxzoom opacity precision network selectable`. Draw bands, bottom to top: `basemap context areas lines points labels overlay`.

## 6. The store and the hub's 13 state fields

`toCanonicalMapState(state, { registry, manifest, size })` in `federationState.js` returns the 13 fields of T1 `thehub-pr/server/frontend/src/gis/contracts.js:14-28`. It is a mapping, not an integration: nothing calls the hub. One unit test exports a full state and checks all 13.

| Hub field | From the store | Rule |
|---|---|---|
| `view.center` | `camera.center`, `[lon, lat]` | Written as `{ lon, lat }` (`:59-65`) |
| `view.groundResolutionM` | `camera.zoom` and the centre's latitude | cos(latitude) × 40075016.68557849 ÷ (512 × 2^zoom), as the hub computes it (T1 `thehub-pr/server/frontend/src/gis/rendererView.js:1-2`, `:33-37`) |
| `view.bearing` | `camera.bearing` | |
| `view.aoi` | visible footprint, from camera and window size | |
| `activeLayerIds` | visible layers, in draw order | |
| `layerState` | `visible` and `opacity` of visible layers only | The hub's code throws for a layer that is not active (T1 `thehub-pr/server/frontend/src/gis/contracts.js:79-85`) |
| `selectedFeatureIds` | the selected record, or an empty list | |
| `imagerySelection` | id of the basemap | |
| `terrainSourceId` | id of the terrain source, or null when terrain is off | |
| `time` | the three time settings | |
| `filters` | area filter and the filters of visible layers | |
| `displayCrs` | constant `EPSG:4326` | The hub's default (`:104`) |
| `provenanceRefs` | provenance of the visible layers, from the manifest | No duplicates; the hub's code refuses them (`:47-57`) |

**Stays outside:** settings of layers that are not visible, the thematic mode, panels, docks, rail, favourites, own groups, presets, saved views, map only, load states. Pitch exists in the hub as `view.requestedPitch` (`:94`) but is not one of the 13.

## 7. Access: three vocabularies

| Proposed reading | Layer schema `access_class` | Catalogue `access_default` | Hub `level` |
|---|---|---|---|
| Public; may be exported | PUBLIC | PUBLIC | PUBLIC |
| Not public; no export | AUTHENTICATED | no equal value | INTERNAL |
| Not public; no export; on a map only as the open ruling says | RESTRICTED, ADMIN | RESTRICTED, OBSERVE_ONLY | RESTRICTED, SENSITIVE_LOCATION, LEGAL_HOLD |
| Never returned | no equal value | no equal value | QUARANTINED, TEST_ONLY |
| **Empty, missing or unknown: not public, no export** | missing | empty | missing |

T1 `schemas/federation_spatial_layer_v1.schema.json:6`; `schemas/gis_layer_catalog_v1.schema.json:68`; `thehub-pr/schemas/contracts/access_classification.v1.schema.json:12`. The hub denies by default (`:7`).

- A layer without an entry in the GIS catalogue is not exportable.
- An access class needs evidence in the repository. Without it the pilot writes RESTRICTED.
- PUBLIC is the default of the pilot's GIS catalogue, and no entry overrides it (T1 `config/gis_layer_catalog.yaml:17`). `cave_karst` is kept off the map by its status `blocked` (`:98`), not by an access class.
- What RESTRICTED allows on a route that returns a whole layer is an open question between the hub and `spiderweb-pr`. It does not touch the pilot; both packets ask it.

## 8. Honest data

### 8.1 Own location or stand-in point

A located record has either its **own location** or a **stand-in point**. Its own location is the coordinates that its source gives for that record. A stand-in point only says "somewhere in this municipio" or "near this asset". "Representative point" is the federation's word for a stand-in, so it is never used for a point on a shape.

| Records | Placement | Count at the commit of §2 |
|---|---|---|
| Assets with coordinates, except the next row | own location | 15,986 |
| Assets of subtype `drought_monitoring_area` | stand-in | 78 |
| Alerts with `coord_confidence` `exact` | own location | 215 |
| All other alerts with coordinates | stand-in, on 79 points | 4,285 |
| Service events with coordinates of their own (T1 `dashboard/src/components/AssetMap.jsx:272-274`) | own location | 49 |
| Service events placed by a linked asset (`:275-286`) | stand-in | 0 |
| Service events placed at the average of a municipio's assets (`:287-291`) | stand-in | 25,602 |
| Gauges, inventory points, shapes | own location | all that have coordinates |
| No place at all | not drawn, counted | 3,693 assets, 276 alerts, 740 service events |

- The service events are the 26,391 rows of the two files that the server reads (T1 `server/backend/main.py:320`). Live incidents of the last hour come on top (`:443-450`).
- A stand-in carries a **hollow ring** in every mode and at every zoom, with a legend line and a count of its own. Tooltip, inspector and table say "approximate: municipio".
- **The label names every municipio that the record lists**, not only the one under the ring. 73 alerts list 2 to 78 municipios; for 72 of them the ring stands on the first name.
- Municipio names are compared without accents: 11 alerts write "Rio Grande".
- A stand-in is never shown as the place of an event, and it never decides which watershed a record is in.
- "Own location" says which record the point belongs to, not how exact it is. That is `coordinate_confidence`. For 3,192 waterworks the source does not record how the point was made.
- The name of the precision field is read from the catalogue: `coord_confidence` (T1 `config/gis_layer_catalog.yaml:82`).
- One rule in the client (`placementOf`), one on the server (`placement_of`); one test gives both the same cases.

**Marks and words that do not agree yet.** Whoever publishes a shared legend has to settle them.

| Where | Today | In the pilot |
|---|---|---|
| `spiderweb-pr` (T1 `spiderweb-pr/server/frontend/src/spatial/accessPoints/accessPointLayers.ts:19-22`) | An open ring means "candidate" | An open ring means stand-in |
| The hub (T2 `thehub-pr/docs/federation/PROPERTY_MAP_V1.md:66-67`) | A point linked to an asset has a heavy ring with a translucent centre; only stand-ins such as a municipio centroid are hollow | Both are hollow. No record is placed by an asset today |
| The export of this repository (T2 `README.md:338-343`) | The point of a line or polygon asset is also a REPRESENTATIVE_POINT; 242 located assets are of that kind, besides the 78 drought areas | No ring: the point belongs to that object |

### 8.2 The watershed answer

`GET /gis-workspace/watersheds` lists the 29 HUC10 polygons. `GET /gis-workspace/watersheds/{huc10}` says what is in one of them.

| Source | How a record gets its watershed | Checked against the full-resolution boundary |
|---|---|---|
| Inventory types with a stored `huc10` | `stored_huc10` | Yes. The stored check is repeated per state with its record ids, and `current: false` when it is older than the inventory |
| Assets, alerts | `point_in_polygon` | No, and the answer says "not checked against the full-resolution boundary" |
| Streams, canals, wetlands | `point_on_shape`: a point on the shape | No, and the answer says so |
| Aquifers | not assigned, listed with a reason | |

| Term | Meaning |
|---|---|
| `inside` | At its own location in this watershed: count, count per class, record ids |
| `undetermined` | "Approximate location, watershed not determined": known only by a stand-in point. Never in `inside`, never in the map selection, the table or a chart of this answer |
| `in_two` | The simplified polygons overlap in places. The record counts in both watersheds, and `also_in` names the other one |
| `in_none` | Outside every watershed. For inventory types this is split in two: outside only on the simplified polygons, and outside on both kinds. The stored check of 2026-12-15 found 3 of each (T2 `docs/HYDRO_FEATURE_INVENTORY.md:258-265`) |
| `no_location` | No coordinates |

- **The arithmetic closes** for every source: total = in one + in two + in none + undetermined + no location, with the existing `close_ledger` (T1 `src/aguayluz/hydro_inventory.py:267-275`). The ledger is for the whole source, not for one watershed.
- **Sources are never added together.** The asset file and the inventory describe some of the same objects.
- **Every source reports** its method, its placement class, its geometry type and its input files with time and SHA-256. The answer names the version of the watershed layer and says that its polygons are simplified (T2 `docs/HYDRO_FEATURE_INVENTORY.md:110-112`).
- **Words are reused:** `FULLY_WITHIN` and `UNRESOLVED` (T1 `scripts/ingest_usgs_river_rise.py:31-32`), and the boundary marks of T1 `dashboard/src/lib/huc10-boundary.js:7-16`.
- **Every answer carries:** "Records are assigned by point, not by clipped area. A HUC10 is not a flow path, and being in the same watershed is never exposure." The federation's form is: `SAME_WATERSHED` is never exposure.
- **Tests** recount all 29 watersheds from the raw files. For Mayagüez and `HUC10:2101000701` (Isla Monito-Isla de Mona) no stand-in may raise an inside count. At the commit of §2, counting stand-ins would give that watershed 79 alerts. Every one of them is the municipio point of Mayagüez.
- **A watershed summary and the workspace manifest are repository-local. Anything that crosses repositories goes through `Cell_ID`** (T2 `docs/SPATIAL_OVERLAY_JOIN_RULES.md:3`). The pilot computes none.

### 8.3 Dates

| Case | Rule |
|---|---|
| Date, time and zone | An instant |
| Date only | That calendar day in Puerto Rico (UTC−4). Never midnight UTC, which would show the day before |
| Midnight UTC from a source that gives days | That calendar day. Two import scripts write a day so (`scripts/ingest_sdwis_violations.py`, `scripts/ingest_osha.py`); their records are known by `source_ref` (`EPA SDWIS VIOLATION`, `OSHA ENFORCEMENT`). For any other source midnight UTC is the instant. One rule, `recordDate` in `state/dates.js` |
| Hazard window | The 30 days that end at the newest record that has already started |
| Record that starts later | "Announced": listed and drawn as such, with a count of its own; it never ends the window |
| No readable date | Left out of a time filter and counted: **the timeline, the legend, the charts and the table show how many records are left out because they have no readable date** |

No day, month or time is invented to sort or show a value. At the commit of §2 the window holds 396 alerts: 114 at their own location, 111 at a stand-in point, 171 without a location.

### 8.4 Zero is not "unavailable"

| Case | Manifest | Legend, charts, table, watershed answer |
|---|---|---|
| Read, and nothing there | `data_available: true`, count 0 | "No records", and 0 |
| File missing or unreadable | `data_available: false`, counts null, reason | "Unavailable" and the reason. No number |
| Network source not reachable | `requires_network: true` | "Unavailable" and the host |
| A filter leaves nothing | unchanged | 0 of the total |

The same rule is already in force in the grid API, "NO_DATA, never ZERO_RECORDS" (T1 `server/backend/grid_v2_api.py:5`), and in the hub, "a request that fails is never zero" (T2 `thehub-pr/docs/federation/ENVIRONMENT_WORKSPACE_V1.md:63`). A live case: the drought footprint is not committed, and its route answers "unavailable" (T1 `server/backend/drought_ops_api.py:185-195`). It must never read "no drought".

## 9. Extent, zoom, basemap, imagery and terrain

> No approved map-view extent exists. `spiderweb-pr`, the geometry authority, records a data envelope (T2 `spiderweb-pr/docs/contracts/SATELLITE_SOURCE_MANIFEST.md:139-148`), the grid v2 extent (T1 `spiderweb-pr/registry/spatial/v2/pr_grid_geographic_v2.source.json:10`), a provisional analytical box (T1 `spiderweb-pr/configs/spatial_boundaries.yaml:52-75`) and camera limits for its own map (T1 `spiderweb-pr/server/frontend/src/spatial/config/regionalScene.ts:31-40`). Home is the pilot's own fit to the bundled shapes. It lies inside all four and is a repository-local view, not a boundary.

| Home in the pilot | |
|---|---|
| West, south, east, north, rounded to three decimals | -68.004, 17.831, -65.168, 18.567 |
| CRS | EPSG:4326 |
| Source files | `data/geo/pr_municipios.geojson` and the 29 HUC10 polygons of `data/geo/pr_watersheds.geojson`, at commit `d5120e9f187c5cf0aa19b73721002bd7dec219c1` |
| Kept true by | a test that derives the numbers from the two files |

These numbers stand here once. Other repositories do not copy them; they wait for the extent that `spiderweb-pr` publishes.

**What the claim is.** "Every bundled shape is in view." It is not a statement about the whole archipelago: `spiderweb-pr` keeps that question OPEN (T1 `spiderweb-pr/evidence/pr_archipelago/current_certification_gate_ledger_2026-08-22.json:74-76`), and the scope text of the layer registry leaves out Mona, Monito and Desecheo (T2 `docs/MASTER_GIS_LAYER_REGISTRY_V1.md:9`). Mona and Desecheo are part of the Mayagüez shape. Monito: no outline in the bundled municipio file; covered by its watershed polygon.

**Minimum zoom.** The minimum zoom must let the whole extent fit the smallest area the room rule allows. That area is 300 px wide, where the extent fits at zoom 6.2. Today's minimum of 7.2 (T1 `dashboard/src/components/AssetMap.jsx:470`) cannot show it; the pilot uses 5.

**Local basemap.** Its name is "Municipio and barrio outlines", never "coastline". The files are administrative boundaries, and Census geometry is "not a canonical land-feature denominator" (T2 `spiderweb-pr/docs/PR_ARCHIPELAGO_GEOGRAPHY.md:136-137`).

**Imagery and terrain are display only.** No height readout, no slope, no profile. The terrain mode says: "display only: mixed elevation sources and height references, drawn 1.3 times higher than real, no heights read; unavailable offline". The factor is in T1 `dashboard/src/components/AssetMap.jsx:846`. The tiles mix sources with different height references (T2 `spiderweb-pr/docs/sources/dem_sources_by_platform.md:129`); the hub dropped them for that reason (T2 `thehub-pr/docs/federation/DIGITAL_TWIN_V1.md:20-22`).

## 10. State and persistence

Everything in the store is kept except `selection`, `group`, `mapOnly` and `statuses`.

| Session | Where it is kept | What a person sees |
|---|---|---|
| Operator, on a user workspace | `preferences/gis-workspace.json` in that workspace | The arrangement is back after a reload, in a new browser profile, and after a restart on a new port |
| Guest | For this session only. The write is never sent | A notice that says why |
| No mode reported | The server decides: file when it answers `enabled: true`, otherwise browser storage | The arrangement is back after a reload |
| Write refused with 401 or 403 | For this session only | A notice that gives the reason |

| Part of the port | Definition |
|---|---|
| Interface | `createPersistence({ session, fetchImpl, storage })` → `{ kind, canWrite, reason, load(), save(snapshot) }`; `kind` is `file` or `browser` |
| Read | `GET /gis-workspace/preferences` → `enabled`, `reason` (null, `no_user_workspace` or `stored_file_unusable`), `preferences`, `saved_at`. The page keeps the reason `no_user_workspace` and can say that the arrangement is saved in this browser only |
| Write | `POST` on the same address, behind the existing key check: `{ "contract_version": "aguayluz.gis-workspace-preferences/1.0", "preferences": { "version": 1, … } }`, with `"based_on"`: the `saved_at` of the file the save was worked out from, or null for none |
| Refused | 413 above 256 KiB; 422 for invalid content, more than 8 levels or an unknown top-level key; 409 without a user workspace; 412 when the stored file is no longer the one named in `based_on` (the page reads again and saves once more, three times at most) |
| Browser storage key | `aguayluz.gis-workspace.v1` |
| Timing | Saved 600 ms after the last change and when the page is left. Opening the page saves nothing |
| Damaged or old state | Unknown layers, modes, panels and impossible numbers are dropped and reported. It never stops the page |
| Share link | `/map?view=v1.…`. Older `#map=…` links and stored bookmarks still open |

The preferences file and the share link have names and versions of their own, so that a federation format can replace them later. A Guest may send only two read-only POSTs (T1 `tests/test_desktop_launchpad.py:44-45`); the pilot adds none to that list. The plan puts the chance that storage works for Operators at 85 %.

**Not covered:** the sidebar keeps its own two values, open state and opacity, in browser storage under `fd-sidebar:aguayluz-pr` (T1 `dashboard/src/contexts/SidebarContext.jsx:4-8`). They are listed as "not covered" in the receipt for GIS-14.

## 11. Frozen requirements of the pilot

Frozen on 2026-12-23. A later correction keeps the number and gets a date and a reason in [§11.1](#111-corrections). Rules 1 to 13 are those of the standard; `P-` numbers belong to the pilot. P-03, P-04, P-12, P-13 and P-30 are also proposed to the hub as rules.

| No. | Requirement | Gates |
|---|---|---|
| | **Map and layout** | |
| P-01 | One map engine on `/map`, built only in `AssetMap.jsx`. The same canvas element survives a mode switch, a visit to another page and a change of window size | 07, 17 |
| P-02 | Rules 1 to 13, the small-screen and accessibility paragraphs and §4.2 of the standard each have a test that carries their name. The checks of ADR 0020 are made as written, at 1440 × 900 and 390 × 844 (T2 `thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:58-60`) | 12, 13 |
| P-03 | **Room.** At least 300 px of width and 200 px of height stay uncovered, or half the free height when the window is too low. Opening something that breaks this closes the sidebar first, then the opposite dock. Resizing stops at the limit | 11, 12 |
| P-04 | **Docks.** Left, right and bottom, one panel each. Side docks start at the token width of 320 px, limits 260 to 560; the bottom dock starts at 260 px, limits 160 to 480. Resized by dragging or by keyboard in steps of 16 px, and remembered. Below 768 px one sheet, at most 55 % of the free height. No panel detach | 12, 14 |
| P-05 | The sidebar on `/map` is shown when the stored choice is open and it is not temporarily closed. Toggle, shortcut, `aria-expanded` and label use the shown state. Pressing the toggle during a temporary closing reopens the sidebar, closes the overlay that needed the room, and stores nothing. Other pages never see the temporary closing. One test walks this: a dock closes the sidebar, the toggle is pressed, another page is opened, the stored value is unchanged | 12, 13 |
| P-06 | The covered toggle is hidden on `/map`. Focus goes to the close button, at least 44 × 44 px, when the sidebar opens and back to the toggle when it closes, at every width; when the room rule closes it, focus moves only if it was inside. The sidebar has an `id`, the toggle `aria-controls`. Header controls are sized by the uncovered width (468 px at 768). `inert` is a boolean. While the phone navigation is open, nothing outside it takes focus | 12, 13 |
| P-07 | Every control in header, rail, docks, sheet, menus and the saved-view list measures at least 44 × 44 CSS px at every width. A dock separator has a 44 px grab area | 12 |
| P-08 | A visually hidden `h1`. The map region has a name in `en` and `es-PR`. Closing an inspector that was opened by a click on the map returns focus to the map | 12 |
| P-09 | `Esc` does one step per press: open menu (the sidebar's settings popover counts as one) or the sidebar on a phone → map only → running tool → pin preview → selection. `Alt+M` toggles map only. `Shift+F10`, a long press or a right click opens the context menu. On other pages none of these keys does anything | 01, 12 |
| P-10 | Every string exists in `en` and `es-PR` and follows the page's `lang` | 13 |
| P-11 | In the desktop window the bottom right 260 × 72 px hold nothing of the workspace; the runtime draws its buttons there | 13 |
| | **Registry and modes** | |
| P-12 | **Registry.** Modes, layers, groups, basemaps, tools and panels are registered in one place: 28 layers, 3 network overlays, 3 basemaps, 10 modes. A catalogue layer with status `blocked` is refused | 07, 08, 16 |
| P-13 | **Mode.** Switching neither moves the camera nor creates a map. What a person changed in a mode is kept for that mode. Panels are suggested, never opened by a switch. `overview` opens with the layers that `/map` shows today. `land_use` cannot be selected by click, key or link, and says why | 07 |
| P-14 | A mode or preset may not override access, precision, attribution, geometry or source. This is the limit that the audit of the workbench draft sets for a preset (T2 `spiderweb-pr/docs/FAWS_RENDERER_CAPABILITY_MATRIX_V0_1.md:5-6`) | 08, 16 |
| P-15 | Turning a layer on or off changes that layer only, and never its availability in the manifest | 06 |
| P-16 | One class table feeds map, legend and charts. One predicate feeds map, table, charts and legend counts | 09, 10 |
| | **Honest data** | |
| P-17 | Every located record whose precision is not exact carries the hollow ring in every mode and at every zoom, with a legend line and a count of its own. Its label names every municipio that the record lists ([§8.1](#81-own-location-or-stand-in-point)) | 09 |
| P-18 | A service event with coordinates of its own stands at its own location. One placed by an asset or a municipio is a stand-in. One without either is not drawn, and is counted | 09 |
| P-19 | Dates follow [§8.3](#83-dates) | 09, 18 |
| P-20 | Zero and "unavailable" are never shown as each other, in the manifest, the legend, the charts, the table and the watershed answer ([§8.4](#84-zero-is-not-unavailable)) | 08, 09, 18 |
| P-21 | The watershed answer follows [§8.2](#82-the-watershed-answer); its ledger closes for every source over all 29 watersheds | 10, 18 |
| P-22 | The manifest follows [§4](#4-layer-contract). A test prints the filled share of every field | 08 |
| P-23 | Access follows [§7](#7-access-three-vocabularies). `cave_karst` is never drawn or exported. An export that is refused today stays refused, and one that is allowed stays allowed | 16 |
| P-24 | Trace links that rest on proximity are drawn dotted, and the legend says so. All 87 links that can be drawn are proximity proxies (T2 `docs/GIS_VIEWER_API.md:55-57`) | 09, 17 |
| P-25 | Seed alerts (`seed://`) are never drawn, listed or counted | 08 |
| P-26 | One click selects one record, topmost first: pin, bubble, line, area, municipio. A bubble zooms in. Map, table row, inspector and chart show the same record. Every shape of a selectable layer leads to exactly one record. Nothing is selected while a tool holds the map | 10 |
| | **View** | |
| P-27 | The opening view and Home fit the extent of [§9](#9-extent-zoom-basemap-imagery-and-terrain) into the uncovered area; Home then Back returns to the same centre. Minimum zoom 5 | 11 |
| P-28 | The local basemap "Municipio and barrio outlines" is always drawn, below the network basemaps, and needs no network | 04 |
| P-29 | Imagery and terrain are display only: no height, slope or profile, and the terrain mode carries its sentence | 07, 17 |
| | **State** | |
| P-30 | **Saved view.** It holds the mode, the layers with their settings, the basemap, the camera, the filters and the time. Restoring it also hides every layer that it does not list | 14 |
| P-31 | Persistence follows [§10](#10-state-and-persistence) | 14 |
| P-32 | A Guest never sends a write. Without a reported mode, the server's answer decides | 14, 18 |
| P-33 | Share links, older `#map=…` links, stored bookmarks and the link `/map?flyTo=…&lat=…&lon=…` all work, the same link twice included. Other pages use the last form today (T1 `dashboard/src/components/AssetDetail.jsx:56`, `dashboard/src/pages/HydrometPage.jsx:194`) | 01, 18 |
| P-34 | No secret and no scenario result is stored in preferences or put in a link | 16 |
| | **Independence** | |
| P-35 | The page talks to the local server and to declared hosts only. No `glyphs` address in any style; today there is one (T1 `dashboard/src/components/AssetMap.jsx:35`). Losing the network does not stop requests to the local server | 03, 04 |
| P-36 | No new dependency. The parts of `@pr-federation/react` come in through one file, `overlayParts.js` | 05 |
| P-37 | Unchanged: `data/`, `registry/`, `schemas/`, the federation manifests, the mirrored viewer files, the 49 schemas (T1 `tests/test_schemas.py:257`), the Guest list. No `Cell_ID` is computed, the federation grid is not drawn, and no distance is measured in display coordinates | 02, 17 |
| P-38 | The pilot's own CSS values carry the prefix `gw-`, never `--fd-*`. Once the pinned package defines an `--fd-*` name, the application does not define it again | 17 |
| P-39 | Every map tool of today keeps working; the list is in [SITEMAPS.md](SITEMAPS.md) | 01 |
| P-40 | The page stays usable with damaged stored state, an unknown layer in a link, a blocked layer, a missing drought file, a subbasin without a tile, the server down, a crash in the hidden map, no WebGL, an unreachable tile host, a refused write, a required key, and oversized preferences | 18 |
| | **Evidence** | |
| P-41 | Performance follows [§13](#13-performance) | 15 |
| P-42 | A new impact report, `federation_spatial_impact_gis_workspace_v1.json`, names all four consumers and all eight gates that the schema has (T1 `schemas/federation_spatial_impact_report_v1.schema.json:6`). It states the HUC10 rule, "no Cell_ID computed, identity default unchanged, no existing route changed", and that `federation-spatial-index/1` is unchanged. A gate that has not passed reads OPEN or BLOCKED. A test validates the report. The existing report is not overwritten | 02, 17 |
| P-43 | Receipts follow [§14](#14-receipts). Two clean checkouts give the same files; merging and reverting the candidate restores the tree; the base build runs on a workspace and a browser profile that the candidate has written | 20 |
| P-44 | The desktop build is green on three systems and starts the frozen application on a seeded workspace. An empty answer with status 200 is a failure | 19 |
| | **Added after the freeze ([§11.1](#111-corrections))** | |
| P-45 | **Other pages.** While `/map` is hidden, nothing of it is seen or takes focus, nothing polls and nothing new is loaded. A long page scrolls as before, by keyboard too, whether `/map` was opened first or not. The home page stays data-first. `/`, `/monitoring` and `/drought` gain one link to the workspace and keep everything else | 01, 07 |
| P-46 | **Attribution and assistant.** The attribution of every network source in view stays visible and uncovered. The button of the assistant moves with the docks and never lies on one | 13 |
| P-47 | **Layer controls (§7 of the handoff).** Nested groups, with a search and favourites. Per layer: on or off, order within its draw band, opacity, scale range, shown alone, source; colour, size, labels and bubbles where the registry allows them. For many layers: show all, hide all, a person's own groups, presets. Filters by class, field and text, by area and by time. A context menu. A control that cannot apply says why | 06, 09 |
| P-48 | **Repository checks.** Every check of this repository passes. None is skipped, weakened or given a new baseline. Each changed assertion is listed with file, line, old text, new text and reason | 01 |

### 11.1 Corrections

- 2026-12-28, before any receipt was written. No requirement changed. §8.3 gained one row: two import scripts write a day as midnight UTC, and such a record is read as that calendar day, not as the evening before; P-19 follows it. §10 now says what the finished server does when two windows save at once: a write names the file it was worked out from (`based_on`), and a write that names an older file is refused with 412 and made again.
- 2026-12-24, before any receipt was written. GIS-16 now also asks for the owner's decision on layers that are open and marked `SENSITIVE`, because the positions of PRASA's facilities turned out to come from a contractor's layer.
- 2026-12-24, before any receipt was written. No requirement changed. §4 and §10 now say what the finished server does: when `bbox` is null, that no scale range is set, and the second reason for missing settings.
- 2026-12-23, before any receipt was written. P-45 to P-48 were added: the approved plan and the handoff ask for them, and the first list left them out. P-02, P-13 and P-43 were made more exact. No requirement was dropped or weakened.

## 12. The 20 gates

The names are the handoff's. **A result holds for one commit.** It reads pass, fail, inconclusive, "not met, by rule", or N/A with a written reason.

| Gate | Federation level: passes when | Pilot: evidence | Requirements |
|---|---|---|---|
| GIS-01 Existing functional baseline preserved | Every earlier test suite passes. No assertion is deleted; each changed one is listed with old value, new value and reason | The list of changed assertions. One test walks every map tool of today inside the workspace | P-09, P-33, P-39, P-45, P-48 |
| GIS-02 Dataset ownership preserved | Data, schemas and registries of another owner are untouched, and every layer names its authority | No change in the files of P-37 | P-37, P-42 |
| GIS-03 Independent operation verified | It builds and runs with no other federation repository present | Isolated build step. Request logs of browser and server show the local server and declared hosts only | P-35 |
| GIS-04 Offline cold start verified | A first start without a network opens the map with local data, and network sources say "unavailable" | The built bundle on a seeded workspace, three cases: first start in the default state; local basemap with no outside request; network lost while running, then a mode opened for the first time | P-28, P-35 |
| GIS-05 No unauthorized runtime dependencies | The dependency difference to the base is empty or approved, and no code of another repository is imported | Empty difference; test of the host list | P-36 |
| GIS-06 Independent layer visibility | Toggling one layer changes only that layer | Compared before and after for every layer; the manifest is unchanged | P-15, P-47 |
| GIS-07 Correct map-mode behavior | For every mode, what is drawn equals what is registered | Same canvas element across mode and page changes, and the same size after a visit to another page. Nothing of the map shows on other pages, and a long page there scrolls as before, by keyboard too. Layers, order, filters, basemap, legend and narrative equal the registry; changes by a person survive leaving and returning | P-01, P-12, P-13, P-29, P-45 |
| GIS-08 Dataset identity and provenance preserved | Ids are unique, required fields are filled, and every gap is named | Manifest test: provenance paths exist, every null is in `contract_gaps`, filled share printed | P-12, P-14, P-20, P-22, P-25 |
| GIS-09 Dynamic legend correctness | Every swatch, size, class and count equals what the map draws | Compared with the live style after a restyle, a filter, a mode switch and a reload. The stand-in ring is checked at the closest zoom, and records without a readable date are counted | P-16 to P-20, P-24, P-47 |
| GIS-10 Map and analytical selection synchronization | One selected record is the same in map, table, inspector and chart, in both directions | Both directions tested; every water shape leads to exactly one record | P-16, P-21, P-26 |
| GIS-11 Complete applicable archipelago coverage | Every bundled shape is in view on opening and after Home | The outermost points lie in the uncovered area at 390 × 844, 768 × 1024, 1280 × 800 and 1440 × 900, with panels closed and with the largest set the room rule allows. The receipt says "every bundled shape is in view" and cites the certification ledger of `spiderweb-pr` ([§9](#9-extent-zoom-basemap-imagery-and-terrain)) | P-03, P-27 |
| GIS-12 Panel accessibility and layout correctness | Every panel works by keyboard alone, closed panels are inert, and targets are large enough | axe in a browser on every panel; menus open at their button and can be clicked while sidebar and docks are open; open, close, move, resize and focus return by keyboard; 44 × 44 px and the 44 px grab area measured; one sheet on phones | P-02 to P-09 |
| GIS-13 No top-navigation collisions | No bar, panel or button covers another | Boxes measured at the four widths of GIS-11 and at 1024 × 768, in both languages, and with the phone navigation open. No sideways scroll at 320 px, also with a sheet open | P-02, P-05, P-06, P-10, P-11, P-46 |
| GIS-14 Workspace preferences persisted | What a person arranged is back after a reload and a restart, or the interface says why not | Packaged server. Operator: reload, new profile, restart on a new port. Guest: within one session, with 403 and the notice; across sessions "not met, by rule". Started without a mode: the server's answer decides. Rule 6 of the standard is tested the same way | P-04, P-30 to P-32 |
| GIS-15 Performance measured against existing baseline | No compared measure is worse than the base by more than [§13](#13-performance) allows | Recorded runs, medians and spread. A miss is a fail; inconclusive is not a pass | P-41 |
| GIS-16 Sensitive data safeguards verified | Nothing is drawn, exported, stored or linked that its access class forbids. A layer that is open to everyone and marked `SENSITIVE` needs the owner's decision | `cave_karst` absent; export refusals unchanged; preferences and links searched for secrets and scenario results | P-12, P-14, P-23, P-34 |
| GIS-17 Repository-specific invariants preserved | The rules that the repository already had still hold | Mirrored files identical to `main` byte for byte; 49 schemas; evidence labels and Guest list unchanged | P-01, P-24, P-29, P-37, P-38, P-42 |
| GIS-18 Positive and negative regression tests passed | The failure cases are tested, not only the good path | One test per case of P-40, P-32 and P-33 | P-19 to P-21, P-32, P-33, P-40 |
| GIS-19 Isolated native build verified | The packaged application is built from the candidate alone and serves the workspace | Desktop build on three systems with the route test, on a seeded workspace in a state folder of its own: every layer has as many features as in the source tree, and the preferences file is written there. The uploaded bundle itself is started, and its address is read from the lock file that it writes. If a system needs the console version of the bundle instead, the receipt says so | P-44 |
| GIS-20 Reproducible candidate and rollback evidence available | A second clean checkout gives the same files, and removing the candidate restores the earlier state | File hashes of two checkouts; checksum, commit and package list for the bundles, which are not reproducible byte for byte; trial merge and revert | P-43 |

**Cannot be verified in this environment, and is reported so:** a real desktop window on any system, WebKit, a native Linux window, Intel Macs. The plan puts the chance that the packaged application passes at 70 %, because the new route test may expose older failures.

## 13. Performance

| Compared with | Measures |
|---|---|
| The base build, same page | Cold start, offline cold start, map start, first display of a layer (barrios, river gauges, alerts), raster tiles, pan and zoom (median and 95th percentile frame interval), selection, filter, JavaScript heap, renderer memory, processor time idle and while panning, sources and layers at start |
| The base build, another page | Large vector layer: `/monitoring` in the base, `/map` in the candidate, same layers on |
| **Nothing: no baseline exists** | Mode switch, time step, panel resize |
| Not measured | Graphics processor; the test machine renders in software |

| Result | Rule |
|---|---|
| Pass | The candidate's median is at most 20 % above the base's. A time also passes when it is at most 17 ms above, which is one display frame. Values per frame, memory and counts have the 20 % alone |
| Fail | The candidate's median is above that limit |
| Inconclusive, not a pass | The base's own runs vary by more than the rule allows the candidate, measured over their middle half (first to third quartile). The comparison then says nothing |
| Insufficient, not a pass | Fewer than ten runs of either build, or no limit has been set |

- **Base** is the last `main` commit merged into the candidate. Both builds use one frozen copy of the workspace, the same recorded measurement patch, and raster tiles from a local stub. They run alternately on the same machine.
- **"Drawn"** means the next `idle` event of the map after the layer's features can be queried on it.
- The 20 % is the plan's default. The owner can change it.
- **Open limits.** No number is proposed for mode switch, time step and panel resize, because nothing has been measured yet. The candidate's values are reported first; the owner then sets the limits. Until then GIS-15 does not read "pass" for these three.
- **The receipt for GIS-15** names the result of every measure. It reads `fail` when one measure fails, `pass` only when every measure passes, and `inconclusive` otherwise. The graphics processor stands under `not_covered`.
- **Means.** Of those that the handoff names (§10), two exist already: simplified shapes (T2 `docs/HYDRO_FEATURE_INVENTORY.md:110`) and bubbles for assets (T1 `dashboard/src/components/AssetMap.jsx:485`). A layer's data is loaded when the layer is first shown. A spatial index, loading by view and levels of detail are not planned; they are added if a measurement asks for them.
- The hub's own budgets are quoted for orientation only. Their gate is PROVISIONAL (T1 `thehub-pr/federation-audit/experience-program/rc8/RC8_GATE.json:4`). It records about 29 MB of transfer on this repository's `/map` (`:21`).

## 14. Receipts

One receipt per gate and candidate.

| Field | Content |
|---|---|
| `gate` | `GIS-01` to `GIS-20` |
| `requirements` | The `P-` numbers it checked |
| `result` | `pass`, `fail`, `inconclusive`, `not met, by rule` or `N/A` |
| `reason` | Required for every result except `pass` |
| `commit` | Full SHA of the candidate |
| `command` | As typed |
| `time` | Start and end, UTC |
| `environment` | System, browser, runtime, machine |
| `evidence` | Every file with its path and SHA-256 |
| `not_covered` | What the gate's wording includes and the evidence does not |

- Reviews by the pilot's agents are called "agent reviews", never "independent".
- A receipt of the pilot is never labelled `federation.gui-runtime-receipt/1.0`. That label belongs to another format (T1 `centinelas-pr/.federation/runtime-receipt.json:2`).

## 15. REQUIRED or N/A per repository

REQUIRED means: required once the repository adopts this proposal. **Nothing is required of a sibling repository today.** N/A is neither a low score nor a failure. Numbers point at the reasons below the table. Modes and layer classes have their own values in [MODE_AND_LAYER_REGISTRIES.md](MODE_AND_LAYER_REGISTRIES.md).

**Repositories that draw a map**

| Subject | `aguayluz-pr` | `spiderweb-pr` | `skywatcher-pr` | `ovnis-pr` | `thehub-pr` |
|---|---|---|---|---|---|
| Layout rules of the standard; room; docks | REQUIRED (1) | REQUIRED (2) | REQUIRED (2) | REQUIRED (2) | N/A (3) |
| Modes; GIS-07 | REQUIRED | REQUIRED | REQUIRED | REQUIRED | N/A (4) |
| One registry, one class table, one predicate | REQUIRED | REQUIRED | REQUIRED | REQUIRED | REQUIRED |
| Manifest record for every layer | REQUIRED | REQUIRED | REQUIRED | REQUIRED (5) | REQUIRED (5) |
| Stand-in mark | REQUIRED | REQUIRED | REQUIRED | REQUIRED (6) | REQUIRED |
| Dates; zero and "unavailable"; extent and minimum zoom | REQUIRED | REQUIRED | REQUIRED | REQUIRED | REQUIRED |
| Access reading of §7 | REQUIRED | REQUIRED | REQUIRED | REQUIRED | REQUIRED |
| Watershed answer | REQUIRED | N/A (7) | N/A (7) | N/A (7) | N/A (7) |
| GIS-14 preferences | REQUIRED | REQUIRED | REQUIRED | REQUIRED (8) | N/A (9) |
| GIS-01 to GIS-06, GIS-08 to GIS-13, GIS-15 to GIS-20 | REQUIRED | REQUIRED | REQUIRED | REQUIRED (10) | REQUIRED |

1. By choice, until the hub has ruled. The proposed record expects the maps of this repository to "stay embedded" (T2 `thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:3`, `:29`).
2. Named in the scope of the rules (T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:190-193`). `spiderweb-pr` keeps its own overlay build: "the rules bind, not the package" (`:286-287`).
3. The same record counts the hub among the repositories that "are not required to; their maps illustrate data and stay embedded" (T2 `thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:29`).
4. The hub registers views, not thematic modes; its `mode` is the renderer (T1 `thehub-pr/server/frontend/src/gis/contracts.js:3`). It becomes REQUIRED if the hub builds a workspace.
5. Not in the producer list of the layer schema. It publishes only a workspace manifest and says that it is not a contract record ([§4.2](#42-which-contract-each-repository-can-use-today)).
6. None of the 470 cases records where its position comes from (T2 `ovnis-pr/docs/ROAD_TO_100.md:35`). Until one does, the map says "source of the position not recorded", which is neither an own location nor a stand-in.
7. The answer is computed from the hydrologic inventory of `aguayluz-pr` and stays local to it.
8. Browser storage only: its API has no write route, and a test keeps it so (T1 `ovnis-pr/tests/test_desktop_launchpad.py:31-44`).
9. Workspace layouts are a deferred capability of its own (T1 `thehub-pr/federation/twin/FEDERATION_TWIN_DERIVED_EXTENSION_MANIFEST_V1.json:799-811`).
10. Its roadmap says "Add no dashboard pages or native-wrapper work while the surface is diagnostic-only" (T2 `ovnis-pr/docs/ROAD_TO_100.md:66-67`). The work cannot start before its owners lift that.

**Repositories without a map: N/A for every row above**

| Repository | Reason | What would change it |
|---|---|---|
| `moneysweep-pr` | No map page (T2 `moneysweep-pr/dashboard/README.md:10-13`), and its point layer is blocked: "No lat/lon committed" (T1 `moneysweep-pr/exports/gis/layer_manifest.json:44-45`) | Coordinates for one layer, or a map of municipio totals as context |
| `centinelas-pr` | A test of its own expects no map surface at all (T1 `centinelas-pr/frontend/tests/runtime-receipt.spec.mjs:120-130`) | Its owners change that test, and records name a municipio |
| `mucaro-ai` | Adjacent, not a federation member; it claims no federation admission (T2 `mucaro-ai/docs/INTELLIGENCE_PLANE_GAP_MODEL.md:5`). It shows one geometry and says "Not a map" (T1 `mucaro-ai/frontend/src/components/results/ToolResult.jsx:85`) | A decision to add a contextual map |

**Rendering and analysis: the 15 capabilities of §9 of the handoff, in the pilot**

| In the pilot | Which |
|---|---|
| Kept from today | 2D GIS, terrain-based 2.5D, thematic cartography, spatial clustering, density visualization, geometry inspection, buffer and intersection analysis, area and distance measurement. Network-map synchronization only as far as the links of one asset are drawn on the map |
| New | Spatial aggregation by watershed, beside the totals by municipio |
| Not adopted | 3D visualization, historical and 4D visualization, split-screen comparison, swipe comparison, historical change detection. The timeline filters dated records and shows no earlier state of a shape |

What each of the five maps has today is in [CAPABILITY_INVENTORY.md, §3.1](CAPABILITY_INVENTORY.md#31-rendering-and-analysis-the-15-capabilities-of-the-handoff). Each other repository qualifies the 15 in its own wave.

Transparencia Electoral and CatalogoDigital: NOT AUDITED: owner authorization required. CorilloFinder: excluded.

**A clash of numbers.** `mucaro-ai` uses GIS-01 to GIS-10 for its own milestones (T1 `mucaro-ai/_architecture/mucaro_v1_denominator.json:66-75`; T2 `mucaro-ai/docs/GIS_V1_SUPPORT_MATRIX.md:28`). In anything written for that repository, say "FUGA gate GIS-nn".

## 16. What stays repository-local

| Stays with each repository | Why |
|---|---|
| Which modes, layers, classes and tools exist, and their words | "The repository's business" (T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:235-236`) |
| Domain variants, such as the workbench, inspector and timeline of `spiderweb-pr` | §2 |
| The workspace manifest and the watershed answer | They serve one application. Across repositories only `Cell_ID` counts |
| Preferences file and share link | Until the hub has a format |
| Home and the minimum zoom | Until `spiderweb-pr` publishes a display extent. The rule for the minimum zoom is shared, the number is not |
| Limits of docks, sheet and free map | Until the hub publishes tokens for them |
| Palettes | Changed at shell adoption, not here |

## 17. Conditions before another repository adopts this

1. `thehub-pr` has determined the affected set, and every affected repository has advanced or attested. The hub's generation record works that way today (T1 `thehub-pr/registry/spatial/contract_generation.json:2-28`, `:99`).
2. The producer lists are widened first, or the repository publishes only a workspace manifest and says that it is not a contract record.
3. The pilot's receipts are complete, and this specification is corrected where the pilot proved it wrong.
4. The hub has ruled on the layout profile for repositories that its rules do not name.
5. The conditions of that repository's own wave, its step in the handoff, are met. They are in [MIGRATION_VECTORS.md](MIGRATION_VECTORS.md).
