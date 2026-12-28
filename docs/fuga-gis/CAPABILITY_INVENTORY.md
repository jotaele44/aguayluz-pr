# Capability inventory

**PROPOSAL. Not accepted by the federation. Written for the AguaYLuz-PR pilot; nothing here changes another repository.**

2026-12-23. "FUGA" is a provisional name.

This file records what the maps of the federation can do today and which parts the pilot can reuse. What a workspace should do is in [WORKSPACE_SPECIFICATION.md](WORKSPACE_SPECIFICATION.md). Where the rules conflict, and who decides, is in [ARCHITECTURE_RECONCILIATION.md](ARCHITECTURE_RECONCILIATION.md).

The pilot is still being built. What this file says about it is its design, not a verified result.

| Word | Meaning in this file |
|---|---|
| Handoff | The owner's request for this work. It is not a file of a repository |
| Wave | A step of the handoff. Named here: 1, the pilot `aguayluz-pr`; 2, `skywatcher-pr` and `ovnis-pr`; 3, `spiderweb-pr`; 4, `moneysweep-pr` and `centinelas-pr` |
| Hub | `thehub-pr`. It holds the common rules and the views across several repositories (`thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:21-23`) |
| Property Map, Digital Twin | Two of the five map views of the hub (`thehub-pr/server/frontend/src/components/gis/GisViewSwitch.jsx:8-14`) |
| Map engine | The library that draws a map: MapLibre, or Cesium for 3D |
| Access class | The mark in a layer catalogue that says how a layer may be used. PUBLIC may be exported, RESTRICTED may not (`schemas/gis_layer_catalog_v1.schema.json:107-110`) |
| Guest, Operator | The two ways to use the desktop app. A Guest only reads (`desktop/config.py:143-158`) |
| Grid cell | One cell of the shared grid over Puerto Rico. Its identifier, `Cell_ID`, is what joins records of two repositories (`docs/SPATIAL_OVERLAY_JOIN_RULES.md:3`, `:13`) |

## 1. What this means for decisions and for the build

| # | Finding | Consequence | Details |
|---|---|---|---|
| 1 | No repository has a mode as part 3 of the handoff defines it: "Domain-specific map configurations". | Modes are new work everywhere. Nothing has to be migrated. | §4 |
| 2 | `skywatcher-pr`, `ovnis-pr` and `spiderweb-pr` keep their main map alive while a person changes pages. `aguayluz-pr` has three maps and destroys each with its page. | The pilot follows the pattern of `skywatcher-pr`: one map, created on the first visit, hidden on other pages, kept for the session. | §3, §5.1 to §5.4 |
| 3 | `aguayluz-pr` already serves streams, water bodies, wetlands and watersheds. It draws them only on `/monitoring`. | The hydrology mode needs no new dataset. | §5.1 |
| 4 | No application filters all its layers by time. The server of `aguayluz-pr` has a time filter, and its client never uses it. | The timeline is new work in the client only. | §5.1 |
| 5 | In `aguayluz-pr` (`/hydro`) and in `spiderweb-pr`, a route whose data file is missing answers with an empty layer and status 200. | The pilot must ask whether the data exists, and say "unavailable" instead of drawing nothing. | §5.1, §5.4 |
| 6 | Three repositories share the same saved-view code. Restoring a view switches layers on, never off. A desktop app opens on a new port each time, so it does not find what the browser stored before. | The pilot writes saved views to a file through its own backend and restores the whole state. | §5.1 |
| 7 | No repository bundles a basemap. Only `/console` in `skywatcher-pr` is built to make no outside request. | The pilot draws its own bundled outlines below the network basemaps. | §5.1, §5.2 |
| 8 | Routes that return a whole layer check the name of the layer, not its access class, in `aguayluz-pr`, `skywatcher-pr` and `spiderweb-pr`. | No effect on the pilot: every active layer in its catalogue is PUBLIC. What RESTRICTED allows needs a ruling before Waves 2 and 3. This file does not call it a fault. | §5.1, §5.2, §5.4 |
| 9 | `moneysweep-pr` and `centinelas-pr` have no map. A CI check in `centinelas-pr` fails if one appears. | Wave 4 starts with the question whether they want a map. | §5.6, §5.7 |
| 10 | Only `aguayluz-pr`, `skywatcher-pr` and `spiderweb-pr` hold the shared spatial contract files. | The others must take them over before they can publish a layer record. The layer schema must also first allow `ovnis-pr`, `centinelas-pr` and the hub as producers (`schemas/federation_spatial_layer_v1.schema.json:6`). | §2 |
| 11 | No map test in `aguayluz-pr` looks for accessibility faults, and nothing there measures drawing speed. | The pilot adds both. There is no earlier figure to compare with, so main and candidate are measured the same way. | §5.1 |

## 2. What was read

| Repository | Commit | Read | Counts that are complete at this commit |
|---|---|---|---|
| `aguayluz-pr` | `d5120e9f187c5cf0aa19b73721002bd7dec219c1` | 2026-12-23 | Map engines, layers of all its maps, catalogue, routes that return geometry, map tests by file name |
| `skywatcher-pr` | `5329744429e5748b628503062ce2a5e7202bca37` | 2026-12-23 | Map engines, three layer lists of the client, catalogue, routes that return geometry |
| `ovnis-pr` | `d3aea63aadb3a5796f61d53250885a15e69c0c5d` | 2026-12-23 | Map engines, layers, routes that return geometry |
| `spiderweb-pr` | `545288af06321c0dfdd495ac6108c12618e9214f` | 2026-12-23 | Map engines, built-in layers, catalogue. Not complete: imagery sources, routes that return geometry |
| `thehub-pr` | `31bfa2c57b850a63b58ac0eba94c647af8e84fc4` | 2026-12-23 | Map engines, `/gis` views, basemaps of the Property Map. Not complete: layers, which come from manifests |
| `moneysweep-pr` | `b3adf977fd7f5d6ee5894599c4ca6788fa86d3d1` | 2026-12-23 | No map engine in packages or source |
| `centinelas-pr` | `9962e49faa3a638241d6e25ffc2907e0b778b82d` | 2026-12-23 | No map engine in packages or source |
| `mucaro-ai` | `dae30a313676336bdf7ca24770e407ab4deed9e1` | 2026-12-23 | No map engine in packages or source |

- A path without a repository name belongs to `aguayluz-pr`. A line number without a path repeats the file named before it in the same cell.
- A citation of a `.md` file is evidence tier T2: a document says so. Every other citation is T1: code, a data file or a CI record shows it.
- Every count was taken at the commit in the table. Scheduled jobs change the data, so a later commit can give other numbers.
- "None found" means that a search of the whole repository at this commit found nothing. Findings 1 and 10 rest on such searches.
- "Contract files" are the nine schemas that the federation shares: layer, feature, map runtime (how a layer is drawn), offline package, spatial manifest, catalogue, query, scenario, and impact report (what a spatial change affects). A repository that holds them also has a manifest of its own, `federation.spatial.json`.
- Not done: no application was started and no test was run for this inventory. Statements about behaviour come from reading the code. The state of pull requests was not looked up.

## 3. The five map repositories side by side

Section 5 backs every cell and holds the lines. Layer groups, basemaps, tools, time and saved views are in section 4.

| | `aguayluz-pr` | `skywatcher-pr` | `ovnis-pr` | `spiderweb-pr` | `thehub-pr` |
|---|---|---|---|---|---|
| Map engines | 3 MapLibre, 1 drawing | 1 MapLibre for six views | 1 MapLibre | MapLibre or Cesium on the main map, two more places with maps | 3 MapLibre, 3 Cesium |
| Map survives a page change | No | Yes | Yes | Yes, but not a change from 2D to 3D | No |
| Map fills the window | `/map` | Six views | Yes | Two of seven modules | No, a box |
| Layers drawn | `/map` 10, `/drought` 9, `/monitoring` 11 switches | 14 on four of the six views | 7 | 5 built in | From manifests, not counted |
| Layers in a catalogue | 9 | 11 | No catalogue | 81, all deferred | Manifests |
| Inspector | Card on hover; asset details in a sheet that covers the page | Card, then a drawer that covers the page | Card and case list | Side panel, can be folded | Panel below the map |
| Legend | By hand | By hand | By hand | By hand, for two layers | By hand; one filters |
| Access class on whole layers | Not checked; all PUBLIC | Not checked; 5 RESTRICTED, one of them blocked | No classes | Not checked; export refuses what is not PUBLIC | List of allowed sources |

### 3.1 Rendering and analysis: the 15 capabilities of the handoff

The handoff (§9) asks to qualify these for each repository. "–" means none found. What the pilot does with them is in the [specification, §15](WORKSPACE_SPECIFICATION.md#15-required-or-na-per-repository).

| Capability | `aguayluz-pr` | `skywatcher-pr` | `ovnis-pr` | `spiderweb-pr` | `thehub-pr` |
|---|---|---|---|---|---|
| 2D GIS | Yes | Yes | Yes | Yes | Yes |
| Terrain-based 2.5D | Yes | Yes | Yes | Yes | –, terrain in 3D only |
| 3D visualization | – | – | – | Yes | Yes |
| Historical and 4D visualization | – | Replay on `/live` | A date range on cases | A cursor that the map does not receive | A slider in the Digital Twin |
| Split-screen comparison | – | – | – | Two maps side by side in Geo-SAR | – |
| Swipe comparison | – | – | – | Between two image sets | – |
| Thematic cartography | Fill by municipio | Fill by municipio | Fill by municipio | Fill by municipio | Points by category |
| Spatial clustering | Assets | – | Cases | – | – |
| Density visualization | By municipio | By municipio, and a heat map | By municipio, and a heat map | By municipio | – |
| Network-map synchronization | The links of one asset, drawn on the map | – | – | One way: a site chosen in the graph moves the map | – |
| Geometry inspection | Identify | Identify | A card | Identify | Selected record |
| Buffer and intersection analysis | Buffer, polygon query | Buffer, polygon query | Buffer | Buffer, area query | Records within a radius |
| Spatial aggregation | By municipio | By municipio | By municipio | By municipio | Records per km² of a chosen area |
| Area and distance measurement | Both | Distance | Distance | Both | Size of a chosen box or circle, length of a profile line |
| Historical change detection | – | In code only, on no map | – | In code only, on no map | – |

Lines that section 5 does not give:

- Terrain: `dashboard/src/components/AssetMap.jsx:843-850`; `skywatcher-pr/frontend/src/components/skywatcher/PuertoRicoMapShell.jsx:335-343`; `ovnis-pr/dashboard/src/components/CaseMap.jsx:355-360`; `spiderweb-pr/server/frontend/src/modules/SpatialIntelligence.tsx:743-748`; `thehub-pr/server/frontend/src/components/gis/DigitalTwinPerspective.jsx:82-90`.
- Fills, bubbles, heat maps and colours: `dashboard/src/components/AssetMap.jsx:153-167`, `:485`; `skywatcher-pr/frontend/src/map/evidenceLayers.js:115-122`, `:164-168`; `ovnis-pr/dashboard/src/components/CaseMap.jsx:228-231`, `:247-261`; `spiderweb-pr/server/frontend/src/modules/SpatialIntelligence.tsx:595-600`; `thehub-pr/server/frontend/src/components/gis/DigitalTwin.jsx:226-227`.
- Comparison: `spiderweb-pr/server/frontend/src/modules/GeographicResearchWorkbench.tsx:28-50`; `spiderweb-pr/server/frontend/src/spatial/imagery/CompareOverlay.tsx:6-11`.
- Graph to map: `spiderweb-pr/server/frontend/src/modules/InvestigationGraph.tsx:63`; `spiderweb-pr/server/frontend/src/modules/SpatialIntelligence.tsx:501-514`.
- Tools: `dashboard/src/components/SpatialToolsPanel.jsx:18-24`; `spiderweb-pr/server/frontend/src/modules/SpatialToolsPanel.tsx:608-616`; `thehub-pr/server/backend/spatial_api.py:64-82`; `thehub-pr/server/frontend/src/components/gis/PropertyMap.jsx:323`, `:486`; `thehub-pr/server/frontend/src/components/gis/InterpretiveLayers.jsx:117`.
- Change detection in code: `spiderweb-pr/imagery/server.py:8`; `skywatcher-pr/imagery/server.py:8`; `skywatcher-pr/satim_temporal_change.py:8-16`.

## 4. The 14 entities of the handoff

`moneysweep-pr` and `centinelas-pr` have no map and therefore none of these as map entities. The last column names the closest existing part, so that nothing is written twice.

| Entity | `aguayluz-pr` | `skywatcher-pr` | `ovnis-pr` | `spiderweb-pr` | `thehub-pr` | Closest part to reuse |
|---|---|---|---|---|---|---|
| Workspace | Part: full window, destroyed with its page | Yes | Yes | Part: more maps elsewhere | None: five views, each with its own engine | One map that outlives its views: `skywatcher-pr/frontend/src/map/sharedMapStore.js:127-181` |
| Mode | None | None | None | None; "display mode" means how much is on screen | None; "mode" means 2D or 3D | None found |
| Layer | Part: catalogue, but switches written by hand | Part: three lists and a catalogue | Part: fixed in code | Yes, from the catalogue | Yes, from manifests | `config/gis_layer_catalog.yaml:21`, read by `src/aguayluz/gis_catalog.py:60-80` |
| Layer group | In data files only, none on screen | On `/live` only | None | Yes, by category | None | The 19 groups in `config/master_gis_layer_registry.v1.json:21-322` |
| Basemap | Two, remote | One per view; the one of `/console` is local and blank | One, remote | One, remote; tiles already viewed are kept | Three, remote | A local style with a check for web addresses: `skywatcher-pr/frontend/src/console/basemapRegistry.js:23-53` |
| Tool | 8, plus search | In four panels | 3 | In seven panels, from one list | Per view | The one list: `spiderweb-pr/server/frontend/src/modules/SpatialIntelligence.tsx:325-338` |
| Filter | Part: map and table apart | Yes: the page's rows are what the map draws | Part: dates only | Part: access points only | Part: Property Map only | `skywatcher-pr/frontend/src/map/SharedMap.jsx:56-67` |
| Panel | Part: fixed places, nothing remembered | Yes, remembered | Yes, remembered | Yes, remembered, own build | Fixed columns | `thehub-pr/federation-design/packages/react/src/overlay/layout.js:28-45`; the pilot already pins the package, `dashboard/package.json:24` |
| Selection | Part: one asset, details hide the map | Part: details hide the map | Yes | Yes, shared with the inspector | Yes | A panel that never blocks the map: `dashboard/src/components/pin-info/PinInfoPanel.jsx:242-255` |
| Rendering configuration | In code | In code | In code | In code, one small table | Visible and opacity only | The words of `federation-map-runtime/1.0`: `schemas/maplibre_layer_runtime_v1.schema.json:8-11` |
| Dataset | No id | No id | None | No id | Part: a source id per layer | Required fields of `federation-spatial-contract/1.0`: `schemas/federation_spatial_layer_v1.schema.json:5` |
| Saved view | Part: camera and four layers, in the address or the browser | Part: same code | None | Part: same code, the original | Part: position in the address | `dashboard/src/lib/gis/mapState.js:16-56` |
| Temporal state | None in the client | Part: replay on `/live` | Part: a date range on cases | Part: a cursor that the map does not receive | Part: a slider in the Digital Twin | Server filter `src/aguayluz/gis_query.py:475-536`; the hub's rule for records without a date `thehub-pr/docs/INTELLIGENCE_UI_ARCHITECTURE_V1.md:140-146` |
| Analytical result | Yes, never stored | Yes, never stored | Part: cases per municipio | Yes, as a download | Part: records near a point | `src/aguayluz/gis_network.py:219-250` |

## 5. Each repository

### 5.1 `aguayluz-pr`, the pilot

| Aspect | What exists | Where |
|---|---|---|
| Map engines | Three MapLibre maps. Each is removed when its page closes. The overview page has a drawing of the municipios without an engine. | `/map` `dashboard/src/components/AssetMap.jsx:470`, `:664-671`; `/drought` `dashboard/src/components/DroughtMap.jsx:141`, `:276`; `/monitoring` `dashboard/src/components/HydroMapWorkspace.jsx:60`, `:98`; `dashboard/src/components/MunicipalOverviewMap.jsx:149-186` |
| Page frame | `/map` is already a full-window backdrop, and its panels report what they cover. An open sidebar still pushes the page to the side. | `dashboard/src/index.css:71-121`; `dashboard/src/pages/MapPage.jsx:15-38`; `dashboard/src/components/layout/DashboardLayout.jsx:15-16` |
| Layers on `/map` | 7 sources and 10 layers of data. The spatial tools add 5 sources and 10 layers that always exist. Eleven buttons, written by hand; the choice is lost on leaving the page. | `dashboard/src/components/AssetMap.jsx:483-489`, `:491-572`, `:940-950`, `:366`; `dashboard/src/components/SpatialToolsPanel.jsx:13-17`, `:84-112` |
| Three layers in one source | Power, water and wastewater assets share one clustered source. A bubble counts all three, and none of them has an opacity of its own. | `dashboard/src/components/AssetMap.jsx:330-333`, `:485` |
| Layers on `/monitoring` | Aquifers, watersheds, waterbodies, streams, wetlands, wells, springs, gauges, dams, plants, pump stations with tanks. None is in the catalogue. Streams load when switched on. | `dashboard/src/components/HydroMapWorkspace.jsx:27-39`, `:101` |
| Layers on `/drought` | 6 sources, 9 layers, 6 switches, no basemap | `dashboard/src/components/DroughtMap.jsx:154-163`, `:165-256`, `:124-131`, `:39-43` |
| Catalogue | 9 layers in 6 groups, all PUBLIC; `cave_karst` is blocked. `data_available` says that a loader is registered, not that data is there. | `config/gis_layer_catalog.yaml:15-18`, `:21`, `:98-102`; `server/backend/gis_wiring.py:139-140` |
| Basemaps | OpenStreetMap and Esri imagery. Terrain heights, label fonts, radar and warnings also come from other hosts. Nothing is bundled. | `dashboard/src/components/AssetMap.jsx:39`, `:45`, `:31`, `:35`; `dashboard/src/lib/nws-cloudgis-overlays.js:10-36` |
| Opening view | A fixed centre and zoom. Nothing limits panning. Home, search results and saved views ignore the panels that cover the map. | `dashboard/src/components/AssetMap.jsx:334`; `dashboard/src/components/GisViewerControls.jsx:118-131`, `:140-148` |
| Boxes for Puerto Rico | None in common. 19 Python files under `src/` and `scripts/` write their own, with eight different values, to select or to check data. The box for drought polygons starts at −67.6, east of Mona. | One file for each value: `src/aguayluz/usgs_water_api.py:28`; `src/aguayluz/hydromet/__init__.py:42`; `src/aguayluz/gis_query.py:717-722`; `src/aguayluz/hydro_inventory.py:63`; `scripts/ingest_hydro_aquifers.py:57`; `scripts/ingest_hydro_nhd.py:122`; `scripts/ingest_usgs_quakes.py:44-49`; `scripts/ingest_drought_usdm_footprint.py:45`. Mona: `scripts/ingest_noaa_tides.py:47` |
| Tools | In the client: measure, area, buffer, nearest. On the server: identify, polygon query, dependencies, scenario. Also search, back, forward, home, print. | `dashboard/src/components/SpatialToolsPanel.jsx:18-24`; `dashboard/src/components/GisViewerControls.jsx:236-257` |
| What a tool reaches | Buffer and nearest: assets, events and alerts. Identify and polygon query: the catalogue layers that are switched on. Dependencies and scenario: an asset within 75 m of the click. | `dashboard/src/components/AssetMap.jsx:854-869`; `dashboard/src/components/SpatialToolsPanel.jsx:20`, `:209-221`, `:266-273` |
| Inspector | A card on hover. A click on an asset opens its details in a sheet, with a dark cover over the page. A click on an alert or a municipio leaves the map. The card stays open only for an event, or for a gauge without an asset. | `dashboard/src/components/AssetMap.jsx:438-455`, `:620-633`, `:638-662`; `dashboard/src/components/AssetDetail.jsx:76-77`; `dashboard/src/components/ui/sheet.jsx:17-25`; `dashboard/src/pages/MapPage.jsx:153-157` |
| Filters | "Critical alerts only" and "review only" on the map. The list of assets over the map has filters of its own, which do not change the map. | `dashboard/src/components/AssetMap.jsx:990-1007`; `dashboard/src/pages/MapPage.jsx:21-23`; `dashboard/src/components/AssetsTable.jsx:28`, `:41-68` |
| Legend | Written by hand, apart from the code that draws. | `dashboard/src/components/AssetMap.jsx:1027-1116` |
| Time | No control. Events are a sample of 500. The server filters by time, but the client sends no time. Two dated series are stored: river rise, and rainfall by day. | `dashboard/src/lib/hooks.js:26-30`; `src/aguayluz/gis_query.py:475-536`; `dashboard/src/lib/gis/gisApi.js:17-23`; `server/backend/hydromet_api.py:371`, `:469` |
| Analysis | Dependencies and scenarios follow recorded links. The 87 links from power to water assets were inferred from distance. A scenario is marked HYPOTHESIS and is not stored. | `docs/GIS_VIEWER_API.md:53-64`; `src/aguayluz/gis_network.py:248-249` |
| Saved state | The camera, and four layers with their opacity: municipios, barrios, alerts, river gauges. Kept in the address or as a bookmark in browser storage. Restoring only switches layers on. The code is a copy of `spiderweb-pr`: a change is made there first. | `dashboard/src/components/AssetMap.jsx:330-333`, `:870`, `:882-885`; `dashboard/src/lib/gis/mapState.js:1-3`, `:9-11`; `dashboard/src/components/GisViewerControls.jsx:87-93`, `:146` |
| Desktop app | Bundles data and configuration, not basemaps. Its server takes a free port at each start, so browser storage from the last start is out of reach. A first start proposes Guest. | `desktop/pyinstaller.spec:29-55`; `desktop/README.md:54-55`; `thehub-pr/packages/prii_desktop/src/prii_desktop/launcher.py:223-226`; `thehub-pr/packages/prii_desktop/src/prii_desktop/launchpad.py:906`, `:1181` |
| Desktop launcher | Pinned to commit `92d91b4` of the hub. The two files cited in the row above are the same there and on the hub's main. `setup_center.py` is not: on main it ignores a relative path for the app's data folder. Compared on 2026-12-23. | `requirements-desktop.txt:5`; `thehub-pr/packages/prii_desktop/src/prii_desktop/setup_center.py:54-74` |
| Single-file export | Carries no data for its pages, and no hydrologic map. | `docs/MATURITY_AUDIT.md:53`; `dashboard/src/components/HydroMapWorkspace.jsx:150-152` |
| Contracts | All nine contract files of section 2 are present. The manifest lists eight gates as OPEN and the federation gate as BLOCKED. The validator asks for five of the schemas and never reads the gates. | `federation.spatial.json:11`; `scripts/validate_federation_spatial.py:10`, `:13-52` |
| Tests | Unit tests without the real engine. Browser tests for pins, for a machine without WebGL, and for the density layer with the buffer tool. A comparison of screenshots: none found. | `dashboard/src/components/AssetMap.pins.test.jsx:7-45`; `dashboard/tests/map-pin-panel.spec.mjs:60-88`; `dashboard/tests/map-webgl-fallback.spec.mjs:18-30`; `dashboard/tests/gui-parity.spec.mjs:355-419` |
| Accessibility record | An audit of 2026-08-24 found on `/map`: one serious rule broken on desktop, one critical rule on a phone, and 21 to 22 buttons smaller than 44 px. | `docs/A11Y_AUDIT.md:3`, `:101-102` |

Access control on the routes that return geometry:

| Route | Check | Where |
|---|---|---|
| `/gis/layers/<id>.geojson`, a whole layer | The id must be in the catalogue. The access class is not read. | `server/backend/gis_wiring.py:236-241` |
| `/gis/identify`, `/gis/query` | None | `server/backend/gis_api.py:155`, `:256-260` |
| `/gis/export` | PUBLIC layers only, otherwise 403 | `server/backend/gis_api.py:262-275` |
| Assets, municipios, barrios, alerts | None | `server/backend/main.py:616`, `:631`, `:636`, `:1226` |
| `/hydro/…` shapes and points | None. A missing file answers 200 with an empty collection. | `server/backend/hydro_inventory_api.py:289-302`, `:315`, `:336-341` |
| Drought footprint, river gauges | None | `server/backend/drought_ops_api.py:185`; `server/backend/hydromet_api.py:441` |
| Cave and karst records | Coordinates are removed unless the record is `public_exact`. | `server/backend/cave_karst_api.py:59-66` |

An API key is optional and guards writes, not reads (`server/backend/main.py:210-221`). In the desktop app a Guest may send two POST requests, `/gis/query` and `/gis/export` (`desktop/config.py:163`); a new write route is refused for Guest unless it is added there.

Gaps that the pilot is meant to close:

1. A host that keeps one map alive, and a component that accepts layers instead of owning them.
2. One registry that feeds switches, legend, table and charts. Today each has its own list.
3. Modes, layer groups, layer order, and opacity for every layer.
4. The hydrologic layers on the same map as the assets.
5. A time control that knows records without a date.
6. An inspector that leaves the map usable, also for alerts and municipios.
7. Saved views that restore the whole state and survive a restart of the desktop app.
8. A basemap that needs no network.
9. For each layer: dataset id, licence, extent, count, accuracy, resolution and version. The catalogue format has no field for them (`schemas/gis_layer_catalog_v1.schema.json:61-116`).
10. Accessibility checks on the map and a measurement of drawing speed.

Counts of records per layer are in the [list of layers](MODE_AND_LAYER_REGISTRIES.md#3-aguayluz-pr-layers).

### 5.2 `skywatcher-pr` (PITIRRE)

| Aspect | What exists | Where |
|---|---|---|
| Map engines | One map, created on the first map view and kept. Two older engines still build a map of their own if they are given none. | `skywatcher-pr/frontend/src/map/sharedMapStore.js:127-136`, `:147-151`, `:176-181`; `skywatcher-pr/frontend/src/console/mapRuntimeAdapter.js:34`; `skywatcher-pr/frontend/src/live/liveMapEngine.js:106` |
| Page frame | Six views show the map in the full window: `/live`, `/console` and four evidence views, `/observations`, `/routes`, `/airports` and `/spatial-truth`. `Alt+M` hides everything but the map, `Esc` brings it back. | `skywatcher-pr/frontend/src/map/views.js:33-40`; `skywatcher-pr/frontend/src/components/skywatcher/Layout.jsx:82-99` |
| Layers | Evidence views: 14 layers from 10 sources. `/console`: 5 entries. `/live`: a source list of its own. | `skywatcher-pr/frontend/src/map/evidenceLayers.js:42-50`; `skywatcher-pr/frontend/src/console/layerRegistry.js:5-90`; `skywatcher-pr/frontend/src/live/sourceCatalog.js:100-273` |
| Catalogue | 11 layers, PUBLIC by default, 5 RESTRICTED, one of those blocked | `skywatcher-pr/configs/gis_layer_catalog.json:6`, `:30`, `:81`, `:94`, `:107`, `:144` |
| Layer groups | Four, in the menu of `/live` only | `skywatcher-pr/frontend/src/live/sourceCatalog.js:71-76` |
| Basemaps | OpenStreetMap on evidence views; a choice on `/live`, Esri imagery first; a blank local style on `/console` | `skywatcher-pr/frontend/src/map/views.js:14-29`; `skywatcher-pr/frontend/src/live/sourceCatalog.js:275`; `skywatcher-pr/frontend/src/console/basemapRegistry.js:23-33` |
| Tools | Panels Layers, Tools, Track and GIS: measure, buffer, nearest, identify, polygon query, time in area, scenario | `skywatcher-pr/frontend/src/components/skywatcher/PuertoRicoMapShell.jsx:55-60`; `skywatcher-pr/frontend/src/components/skywatcher/SpatialToolsPanel.jsx:9-12`; `skywatcher-pr/frontend/src/components/skywatcher/GisAnalysisPanel.jsx:11-13` |
| Filters | The page hands its filtered rows to the map. | `skywatcher-pr/frontend/src/map/SharedMap.jsx:56-67` |
| Inspector | A card on the map; details open in a drawer that covers the page | `skywatcher-pr/frontend/src/components/skywatcher/PuertoRicoMapShell.jsx:613-629`; `skywatcher-pr/frontend/src/components/skywatcher/SideDrawer.jsx:13-17` |
| Legend | Written by hand | `skywatcher-pr/frontend/src/components/skywatcher/PuertoRicoMapShell.jsx:569-592` |
| Time | Replay with date, hour, minute and speed, on `/live` only. The time-in-area query takes a range. The slider for a track counts points, not time. | `skywatcher-pr/frontend/src/components/live/ReplayBar.jsx:10-43`; `skywatcher-pr/frontend/src/components/skywatcher/GisAnalysisPanel.jsx:304-309`; `skywatcher-pr/frontend/src/components/skywatcher/TrackTimeScrubber.jsx:11-13` |
| Analysis | Time in area and scenario. A scenario is always HYPOTHESIS and never saved. | `skywatcher-pr/frontend/src/components/skywatcher/GisAnalysisPanel.jsx:11-13`, `:318` |
| Saved state | Open panels per view; the saved-view code shared with the pilot | `skywatcher-pr/frontend/src/components/overlay/MapViewFrame.jsx:28-29`; `skywatcher-pr/frontend/src/lib/gis/mapState.js:9-11` |
| Without a network | Local data works, map tiles do not. A test proves that `/console` asks no outside host. The packaged app leaves out `configs/`, where the server looks for the catalogue. | `skywatcher-pr/desktop/README.md:75-76`; `skywatcher-pr/frontend/tests/gui-parity.spec.mjs:843-880`; `skywatcher-pr/desktop/pyinstaller.spec:26-49`; `skywatcher-pr/server/backend/gis_wiring.py:38` |
| Access on whole layers | The route checks only that a loader exists. A test expects 200 for the RESTRICTED layer and 403 for its export. The map loads it. | `skywatcher-pr/server/backend/gis_wiring.py:331-339`; `skywatcher-pr/tests/test_gis_api.py:134-139`; `skywatcher-pr/frontend/src/components/skywatcher/PuertoRicoMapShell.jsx:156-161` |
| Tests | One map across all views, and overlays never resize it. A unit test looks for accessibility faults in the overlay frame. A browser test that does so on a map view: none found. | `skywatcher-pr/frontend/src/map/sharedMapStore.test.js:31`, `:104`; `skywatcher-pr/frontend/tests/gui-parity.spec.mjs:698-794`; `skywatcher-pr/frontend/src/components/overlay/overlay.test.jsx:68-70` |

Gaps: three layer lists instead of one; no time control outside `/live`; details on `/observations`, `/routes` and `/airports` that hide the map; no basemap without a network except the blank one; a phone navigation without `Esc` and focus handling (`skywatcher-pr/frontend/src/components/skywatcher/Layout.jsx:150-158`; `skywatcher-pr/docs/A11Y_AUDIT.md:155-165`).

### 5.3 `ovnis-pr`

| Aspect | What exists | Where |
|---|---|---|
| Map engines | One map, never unmounted, hidden behind other pages | `ovnis-pr/dashboard/src/components/CaseMap.jsx:207-212`; `ovnis-pr/dashboard/src/pages/Dashboard.jsx:74-77` |
| Page frame | Full window. The map stays still when the sidebar opens; the header and the panels move over. | `ovnis-pr/dashboard/src/glass-sidebar.css:151-156` |
| Layers | 3 sources and 7 layers: municipios, terrain, cases. Four buttons. No list, no groups. | `ovnis-pr/dashboard/src/components/CaseMap.jsx:227-286`, `:514-548` |
| Basemaps | OpenStreetMap only; municipio outlines are bundled | `ovnis-pr/dashboard/src/components/CaseMap.jsx:33-47`, `:24` |
| Tools | Measure, buffer, nearest | `ovnis-pr/dashboard/src/components/SpatialToolsPanel.jsx:9-12` |
| Filters and time | One date range on cases | `ovnis-pr/dashboard/src/components/CaseMap.jsx:561-590` |
| Inspector | A card on the map and the case list. Both leave a wide map usable; on a phone the list is a full sheet over it. | `ovnis-pr/dashboard/src/components/CaseMap.jsx:597-602`; `ovnis-pr/dashboard/src/pages/Dashboard.jsx:53`, `:73-76` |
| Legend | Written by hand: evidence tier and case density | `ovnis-pr/dashboard/src/components/CaseMap.jsx:488-512` |
| Analysis | Cases per municipio, counted by the server | `ovnis-pr/server/backend/main.py:429-430` |
| Saved state | Whether the case panel is open. No saved views, no share link: none found. | `ovnis-pr/dashboard/src/pages/Dashboard.jsx:53` |
| Without a network | Data, tables and charts work; the map background is blank. | `ovnis-pr/desktop/README.md:15-20` |
| Access on whole layers | One route returns GeoJSON, without an access class. The backend only reads, and a test fails on any route that writes. | `ovnis-pr/server/backend/main.py:346-348`; `ovnis-pr/tests/test_desktop_launchpad.py:31-44` |
| Tests | Map size, one map across pages, touch targets, phone layout | `ovnis-pr/dashboard/tests/gui-parity.spec.mjs:237`, `:299`; `ovnis-pr/dashboard/tests/gui-parity-mobile.spec.mjs:135`, `:165-172` |

Gaps: no layer catalogue and no shared contract files; no groups, modes, saved views or timeline; no server route that could store a view. Of 470 cases, 469 have coordinates (`ovnis-pr/data/master/master_cases.jsonl:1-470`) and none records where they came from (`ovnis-pr/docs/ROAD_TO_100.md:35`), so every point needs the same caution.

### 5.4 `spiderweb-pr`

| Aspect | What exists | Where |
|---|---|---|
| Map engines | One main map, MapLibre or Cesium. Changing from 2D to 3D rebuilds it. More maps in the research workbench (two) and in the imagery comparison (one). | `spiderweb-pr/server/frontend/src/spatial/runtime/RuntimeFactory.ts:11-23`; `spiderweb-pr/server/frontend/src/spatial/runtime/useSpatialRuntime.ts:121-132`; `spiderweb-pr/server/frontend/src/modules/GeographicResearchWorkbench.tsx:28-33`; `spiderweb-pr/server/frontend/src/spatial/imagery/CompareOverlay.tsx:42` |
| Page frame | The map is the backdrop of two of seven modules, spatial and anomaly, and stays mounted for the others. | `spiderweb-pr/server/frontend/src/App.tsx:30-38`, `:52`, `:142-149` |
| Layers | 5 built in. Every other layer comes from the catalogue, if it is the repository's own GeoJSON; these are drawn in 2D only. The list says "no data" for a layer without a file. | `spiderweb-pr/server/frontend/src/spatial/layers/layerAdapter.ts:51-57`, `:74-76`, `:97-109`; `spiderweb-pr/server/frontend/src/spatial/layers/LayerTree.tsx:16-21`, `:69` |
| Catalogue | 22 families with 81 layers. The file says that the names are labels only, that no geometry is bound, and that every layer is deferred. | `spiderweb-pr/configs/layer_catalog.yaml:4-6`; `spiderweb-pr/spiderweb/gis_catalog.py:79-121` |
| Layer groups | By category, with a count of the active layers. Each can be folded; a group without a built-in layer starts folded. | `spiderweb-pr/server/frontend/src/spatial/layers/LayerTree.tsx:45-57` |
| Basemaps | OpenStreetMap, replaceable when the app is built. The backend keeps the tiles a person has viewed. | `spiderweb-pr/server/frontend/src/config.ts:41-51`; `spiderweb-pr/server/backend/basemap_tiles.py:6-15` |
| Tools | Seven panels from one list: search, layers, tools, imagery, access points, section, anomalies | `spiderweb-pr/server/frontend/src/modules/SpatialIntelligence.tsx:325-338` |
| Filters | Access points by status. Other layers are switched, not filtered. | `spiderweb-pr/server/frontend/src/spatial/accessPoints/accessPointLayers.ts:306-307` |
| Inspector | A side panel that shares the selection with every module and can be folded | `spiderweb-pr/server/frontend/src/App.tsx:91`, `:109`, `:531` |
| Legend | By hand, for density and for access points | `spiderweb-pr/server/frontend/src/modules/SpatialIntelligence.tsx:969-971`; `spiderweb-pr/server/frontend/src/spatial/accessPoints/AccessPointsPanel.tsx:142-146` |
| Time | A cursor over events. It is stored, but the map does not receive it. | `spiderweb-pr/server/frontend/src/components/Timeline.tsx:48-55`; `spiderweb-pr/server/frontend/src/App.tsx:239-249`, `:502-509` |
| Analysis | An area query with counts, marked COMPUTED, and its export | `spiderweb-pr/docs/GIS_VIEWER_API.md:63-64` |
| Saved state | Open panels, in a format of its own; the original of the shared saved-view code | `spiderweb-pr/server/frontend/src/components/overlay/useOverlayLayout.ts:22-42`; `spiderweb-pr/server/frontend/src/spatial/gis/mapState.ts:24-45` |
| Without a network | The files of the app are kept in the browser; data and tiles are not covered by that promise. | `spiderweb-pr/docs/OFFLINE_APP_SHELL.md:3`, `:9` |
| Access on whole layers | The route checks a list of names. A missing file answers with an empty collection. Export refuses what is not PUBLIC. | `spiderweb-pr/server/backend/main.py:491-502`; `spiderweb-pr/server/backend/gis_api.py:262-275` |
| Tests | Browser runs in six window widths and three browser engines. They check that the map fills the window and that no overlay resizes it. | `spiderweb-pr/server/frontend/tests/gui-runtime-matrix.mjs:18-19`, `:105-138` |

Gaps: no modes; the time cursor filters nothing on the map; a catalogue of names that are not yet bound to data. Two places outside the main map build three maps of their own. The hub's rule 12 says: "Moving between views of the same application does not destroy the map". Whether it allows this needs a ruling (`thehub-pr/docs/FEDERATION_GUI_STANDARD.md:240-241`; [UPSTREAM_PACKETS.md](UPSTREAM_PACKETS.md#h-15-what-does-one-map-allow), H-15). What stays as it is: the workbench, with its inspector and timeline. ADR 0014 leaves that layout to this repository (`thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:28`).

### 5.5 `thehub-pr`

| Aspect | What exists | Where |
|---|---|---|
| Map engines | Six places create one | MapLibre: `thehub-pr/server/frontend/src/gis/renderers/MapLibreRenderer.jsx:82`, `thehub-pr/server/frontend/src/components/shared/MapLibrePointMap.jsx:87`, `thehub-pr/server/frontend/src/components/gis/PropertyMapCanvas.jsx:102`. Cesium: `thehub-pr/server/frontend/src/gis/renderers/CesiumRenderer.jsx:91`, `thehub-pr/server/frontend/src/components/gis/DigitalTwinPerspective.jsx:90`, `thehub-pr/server/frontend/src/sky/exclusion/domeRenderer.js:125` |
| Page frame | Five views under `/gis`, one at a time: Workbench, Property Map, Digital Twin, Subsurface & interpretive, AOI comparison. Each map sits in a box of fixed height, 380 to 640 px; only an enlarged panel of the Digital Twin has 720 px. The Property Map is rebuilt when the basemap changes. | `thehub-pr/server/frontend/src/components/gis/GisViewSwitch.jsx:8-14`; `thehub-pr/server/frontend/src/pages/GISWorkspace.jsx:205-212`, `:252`; `thehub-pr/server/frontend/src/components/gis/PropertyMap.jsx:505-508`; `thehub-pr/server/frontend/src/components/gis/InterpretiveLayers.jsx:247`; `thehub-pr/server/frontend/src/components/gis/AoiComparison.jsx:231`; `thehub-pr/server/frontend/src/components/gis/DigitalTwin.jsx:54-55` |
| Layers | Each layer has a manifest with source id, extent, count, hash and history. | `thehub-pr/server/frontend/src/gis/contracts.js:109-134` |
| Basemaps | CARTO, OpenStreetMap, USGS imagery | `thehub-pr/server/frontend/src/gis/basemaps.js:3-20` |
| Shared map state | 13 fields that must mean the same in 2D and 3D; settings only for active layers | `thehub-pr/server/frontend/src/gis/contracts.js:14-28`, `:79-85` |
| Tools | Property Map: records within 250 to 5000 m of a point. AOI comparison: one area of interest against control areas. | `thehub-pr/server/frontend/src/components/gis/PropertyMap.jsx:25`, `:277`; `thehub-pr/server/frontend/src/components/gis/AoiComparison.jsx:14-18` |
| Filters and legend | Property Map: categories that filter, and precision classes with counts | `thehub-pr/server/frontend/src/components/gis/PropertyMap.jsx:80-109`, `:111-135` |
| Inspector | Selected record and records near a point, below the map | `thehub-pr/server/frontend/src/components/gis/PropertyMap.jsx:516-519` |
| Time | Under `/gis`, a slider with time windows in the Digital Twin only. The sky view has a slider of its own. | `thehub-pr/server/frontend/src/components/gis/DigitalTwin.jsx:306-320`; `thehub-pr/server/frontend/src/components/sky/ScrubPanel.jsx:99-103` |
| Saved state | View and position in the address. No bookmarks: none found. | `thehub-pr/server/frontend/src/pages/GISWorkspace.jsx:52-59`; `thehub-pr/server/frontend/src/gis/deepLinkView.js:7-9` |
| Without a network | The files of the app only | `thehub-pr/docs/OFFLINE_APP_SHELL.md:3`; `thehub-pr/.federation/offline-shell.json:19-20` |
| Access on whole layers | Points only where the producer declared a precision; outside sources only from a fixed list | `thehub-pr/server/backend/spatial_api.py:3-8`; `thehub-pr/server/backend/gis_proxy.py:3-6` |
| Tests | The same state in 2D and back | `thehub-pr/server/frontend/tests/visual/gis-renderer-roundtrip.spec.js:3-17` |
| Record of page load | `/map` of `aguayluz-pr` is the heaviest page of that application at 1280 px: 29,060,368 bytes at the median, measured at its commit `16d3cb0` with little data. The record says nothing about drawing speed. | `thehub-pr/federation-audit/experience-program/rc8/performance_baselines.json:245-250`, `:19`, `:7` |

Gaps: five views with an engine each, no shared workspace, no saved views, no layer groups. The hub keeps its role as the place for views across producers (`thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:23`).

### 5.6 `moneysweep-pr`

- No map: "Data-table centric (not geospatial), so no map" (`moneysweep-pr/dashboard/README.md:12-13`). No map package and no engine in the source: none found.
- Its geography is the municipio, found through links of the type LOCATED_IN (`moneysweep-pr/server/backend/main.py:103-107`, `:132-133`) and shown as a bar chart and a list (`moneysweep-pr/dashboard/src/components/MunicipalityAggregates.jsx:30-55`).
- Three layers with geometry are blocked for lack of coordinates (`moneysweep-pr/exports/gis/layer_manifest.json:36-46`, `:47-57`, `:58-68`).
- Its dashboard shows what it knows about one grid cell (`moneysweep-pr/server/backend/grid_v2_api.py:145-147`; `moneysweep-pr/dashboard/src/pages/Dashboard.jsx:92`).
- Gaps before a map makes sense: coordinates for at least one layer, the shared contract files, and a decision that a map is wanted.

### 5.7 `centinelas-pr`

- No map package (`centinelas-pr/frontend/package.json:19-34`).
- A browser test expects zero map surfaces and counts every `canvas` as one (`centinelas-pr/frontend/tests/runtime-receipt.spec.mjs:12-13`, `:48`, `:120-130`). A script compares the result with the stored record (`centinelas-pr/scripts/check_runtime_receipt.py:5-17`).
- The field for municipios is empty in all 93 rows of the signal ledger at this commit (`centinelas-pr/data/signals/live_signals.jsonl:1-93`). The script that writes the ledger says that nothing resolves them yet (`centinelas-pr/scripts/build_signal_ledger.py:54`).
- Its server has a route for one grid cell (`centinelas-pr/server/backend/grid_v2_api.py:145-147`). A page that uses it: none found.
- Gaps before a map makes sense: a place for each signal, the shared contract files, a change of the test, and a decision that a map is wanted.

## 6. Not audited, excluded, adjacent

| Repository | Status |
|---|---|
| Transparencia Electoral | NOT AUDITED: owner authorization required |
| CatalogoDigital | NOT AUDITED: owner authorization required |
| CorilloFinder | Excluded |
| `mucaro-ai` | Adjacent, not a federation member (`thehub-pr/governance/ecpaf/v2.1/policy.json:24`). No map engine (`mucaro-ai/frontend/package.json:12-18`). One tool inspects GeoJSON files (`mucaro-ai/backend/app/tools.py:163-172`); its answer has a small picture labelled "Not a map" (`mucaro-ai/frontend/src/components/results/ToolResult.jsx:73-85`). Its page may load nothing from other hosts (`mucaro-ai/backend/app/http_guards.py:16-22`). |
