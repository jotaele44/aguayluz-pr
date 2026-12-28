# Sitemaps

**PROPOSAL. Not accepted by the federation. Written for the AguaYLuz-PR pilot; nothing here changes another repository.**

2026-12-23. "FUGA" is a provisional name; code uses `gis-workspace`.

## 1. In one page

No repository gets a new page, and no address changes. In `aguayluz-pr`, `/map` becomes a workspace; the other 29 pages stay, and three of them gain a link to it. What is shown for the other repositories applies only if their owners adopt it. The pilot is still being built: what this file says about it is its design, not a verified result.

| Repository | Maps today | Proposed |
|---|---|---|
| [`aguayluz-pr`](#2-aguayluz-pr-the-pages) | `/map`, two illustration maps and one drawing. `/map` is built again on every visit | One map, kept from the first visit on, with modes and eight panels |
| [`skywatcher-pr`](#61-skywatcher-pr-pitirre) | One kept map behind six views | The same six views, and three modes |
| [`ovnis-pr`](#62-ovnis-pr) | One kept map behind two views | The same two views, and three modes |
| [`spiderweb-pr`](#63-spiderweb-pr) | One kept map behind two of seven modules, and three maps for comparisons: two in Geo-SAR, one for imagery | The same modules, and three modes |
| [`thehub-pr`](#64-thehub-pr) | Five views on `/gis`, and small maps on other pages | Unchanged |
| [`moneysweep-pr`](#65-moneysweep-pr) | None | Unchanged. First candidate: an outline map in the Municipios tab |
| [`centinelas-pr`](#66-centinelas-pr) | None | Unchanged |
| [`mucaro-ai`](#67-mucaro-ai) (adjacent, not a federation member) | None; a sketch of bounding boxes | Unchanged, or one contextual map inside a conversation |

Which modes, and why: [MODE_AND_LAYER_REGISTRIES.md](MODE_AND_LAYER_REGISTRIES.md). In the diagrams of sections 2.2 and 6, a dashed box or arrow is new.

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

`path:line` without a repository name means `aguayluz-pr`. A short `:43` means the file named just before it. T1 is code, data files and CI records, T2 is documents. "Today" means these commits. Words such as rail, dock, sheet, bubble or inert are explained in the [specification, §2](WORKSPACE_SPECIFICATION.md#2-sources-and-the-rules-that-already-exist).

## 2. `aguayluz-pr`: the pages

### 2.1 Today

```mermaid
flowchart LR
  app["AguaYLuz-PR"]
  app --> monitor["Monitor"]
  app --> data["Data"]
  app --> tools["Tools"]
  app --> detail["Not in the sidebar"]
  monitor --> map["<b>/map</b>"]
  monitor --> monitorMaps["/ with a municipio drawing<br/>/monitoring with a map"]
  monitor --> monitorMore["/grid-status<br/>/alerts<br/>/outages"]
  data --> dataMaps["/drought with a map"]
  data --> dataWater["/water-disruption<br/>/hydromet<br/>/aquifer-bands<br/>/water-use<br/>/hydro-inventory<br/>/hydro-intelligence<br/>/ionosphere, behind a flag"]
  data --> dataMore["/assets<br/>/electricity<br/>/pr-iom<br/>/environmental-exposure<br/>/cave-karst<br/>/regulatory<br/>/regulatory/review"]
  tools --> toolPages["/review<br/>/analytics<br/>/source-intelligence<br/>/logs<br/>/system"]
  detail --> detailPages["/alerts/:id<br/>/events/:id<br/>/municipios/:name<br/>/sector/:sector"]
```

Links to the map and away from it:

```mermaid
flowchart LR
  drawer["Asset drawer on /assets"] -- "with position" --> map["<b>/map</b><br/>built again<br/>on every visit"]
  alertFrom["/alerts/:id"] -- "with position" --> map
  eventFrom["/events/:id"] -- "with position" --> map
  gauge["/hydromet"] -- "with position" --> map
  plain["/grid-status<br/>/municipios/:name"] --> map
  map -- "click on an alert" --> alertTo["/alerts/:id"]
  map -- "click on a municipio" --> municipioTo["/municipios/:name"]
```

- Pages: T1 `dashboard/src/App.jsx:69-98`. Sidebar, with the name of each page: T1 `dashboard/src/components/layout/Sidebar.jsx:12-76`. Any other address shows "Page Not Found" (T1 `dashboard/src/App.jsx:99`; `dashboard/src/lib/PageNotFound.jsx:17`).
- Links into the map with a position: T1 `dashboard/src/components/AssetDetail.jsx:56`, `dashboard/src/pages/AlertDetailPage.jsx:43`, `dashboard/src/pages/EventDetailPage.jsx:176`, `dashboard/src/pages/HydrometPage.jsx:194`. Plain links: T1 `dashboard/src/pages/GridStatusPage.jsx:82`, `dashboard/src/pages/MunicipioDetailPage.jsx:66`.
- Clicks that leave the map: T1 `dashboard/src/pages/MapPage.jsx:153-157`.
- The other maps: Drought (T1 `dashboard/src/components/DroughtMap.jsx:141-149`), Monitoring (T1 `dashboard/src/components/HydroMapWorkspace.jsx:60`) and the drawing on Overview (T1 `dashboard/src/components/MunicipalOverviewMap.jsx:149-154`).

### 2.2 Target

Same pages, same sidebar. Only these links and the place of the map change.

```mermaid
flowchart LR
  links["The links of 2.1"] --> host["<b>/map</b>, the workspace<br/>kept from the first visit on;<br/>hidden, inert and idle<br/>on other pages"]
  shared["Older shared links<br/>Stored bookmarks"] --> host
  pictures["/<br/>/monitoring<br/>/drought<br/>keep their own map"] -. "open in workspace" .-> host
  host -. "link in the inspector" .-> records["The page of the record:<br/>/alerts/:id<br/>/events/:id<br/>/municipios/:name<br/>/hydro-inventory<br/>/assets"]
```

`/hydro-inventory` can open at one record already (T1 `dashboard/src/pages/HydroInventoryPage.jsx:502-506`). An asset has no page of its own, so its link opens the list.

**What a person will notice on `/map`**

| Today | In the workspace |
|---|---|
| On a wide window the Layers card and the assets list are open at the start (T1 `dashboard/src/components/AssetMap.jsx:354-356`; `dashboard/src/pages/MapPage.jsx:67-68`) | Every panel starts closed on a first visit. Later visits open as they were left |
| The map opens at one centre and zoom whatever the window (T1 `dashboard/src/components/AssetMap.jsx:96`, `:470`). A map 390 px wide shows the middle of the main island; a map 1280 px wide ends in the middle of Mona | It opens with every bundled shape in view, at every window size |
| A click on an alert or municipio leaves the map | It opens the inspector, with a link to that page |
| A bubble counts power, water and wastewater assets together (T1 `dashboard/src/components/AssetMap.jsx:485`) | A bubble counts one layer |
| Leaving the page forgets layers, camera and tool: the map is removed (T1 `dashboard/src/components/AssetMap.jsx:664-670`) | They are there on return |

## 3. `/map` today

```mermaid
flowchart LR
  page["<b>/map</b>"]
  page --> card["Layers card, left"]
  page --> tools["Spatial tools, right<br/>(button in that card)"]
  page --> others["Legend card<br/>Map intelligence card<br/>Zoom buttons<br/>Assets list<br/>Pin preview on hover"]
  card --> switches["Nine layer switches<br/>Terrain<br/>Municipio fill<br/>NWS radar, NWS warnings<br/>Two 'only' filters<br/>Map or Satellite"]
  tools --> viewer["Search<br/>Home, Back, Forward<br/>Print<br/>Opacity of four layers<br/>Save view to URL<br/>Bookmarks"]
  tools --> spatial["Measure, Area<br/>Buffer, Nearest<br/>Identify, Polygon query<br/>Dependencies, Scenario"]
```

## 4. `/map` in the pilot

Each control exists once. On a phone the header keeps the mode selector; search, basemap and the rest move into the overflow.

```mermaid
flowchart LR
  map["<b>/map</b><br/>one map, kept while<br/>the application is open"]
  map --> header["Header, right side"]
  map --> corner["Map corner"]
  map --> rail["Rail, collapsible:<br/>one button per panel"]
  header --> controls["Searchable mode selector,<br/>with presets and notes<br/>Previous and next mode<br/>Search<br/>Basemap<br/>Overflow: map only,<br/>print, reset, shortcuts"]
  corner --> camera["Zoom in, zoom out<br/>Home, back, forward<br/>Scale, coordinates"]
  rail --> left["Left dock"]
  rail --> right["Right dock"]
  rail --> bottom["Bottom dock"]
  left --> leftPanels["Layers, with the legend<br/>Filters<br/>Spatial tools<br/>Saved views"]
  right --> rightPanels["Analytics<br/>Inspector<br/>Data sources"]
  bottom --> bottomPanel["Timeline"]
```

| Rail panel | Id | Holds |
|---|---|---|
| Layers | `layers` | Layer manager and legend with a count per class. Per layer: on or off, opacity, order, scale range, isolate, source. The full list is P-47 in the [specification, §11](WORKSPACE_SPECIFICATION.md#11-frozen-requirements-of-the-pilot) |
| Filters | `filters` | Class, text and field per layer; area (a watershed or a municipio); the two "only" filters of today |
| Spatial tools | `tools` | The eight tools of today, unchanged, and a new one that picks a watershed with a click |
| Analytics | `analytics` | Charts, attribute table, watershed summary |
| Timeline | `timeline` | One time window per kind: hazard alerts, event density, rainfall day |
| Inspector | `inspector` | The selected record: location or stand-in, source, evidence, link to its page |
| Data sources | `sources` | The manifest record per layer, hosts in use |
| Saved views | `views` | Saved views, the bookmarks of today, the share link |

- A panel can be moved to another dock. Below 768 px one panel at a time is a sheet above the rail.
- Sizes, the room rule, keys and focus are fixed in the [specification, §11](WORKSPACE_SPECIFICATION.md#11-frozen-requirements-of-the-pilot), P-02 to P-11.
- The summary strip and the assistant stay. "Map only" hides them with the panels and brings them back.

### New routes of the backend

Every route that `/map` calls today stays unchanged.

| Route | What for |
|---|---|
| `GET /gis-workspace/manifest` | One record per layer ([specification, §4](WORKSPACE_SPECIFICATION.md#4-layer-contract)) |
| `GET /gis-workspace/preferences`, `POST /gis-workspace/preferences` | What a person arranged ([specification, §10](WORKSPACE_SPECIFICATION.md#10-state-and-persistence)). Reads and writes only when the application runs on a user workspace |
| `GET /gis-workspace/watersheds`, `GET /gis-workspace/watersheds/{huc10}` | List of the 29 watersheds, and the answer for one ([specification, §8.2](WORKSPACE_SPECIFICATION.md#82-the-watershed-answer)) |

## 5. Where every control of today goes

This is the list behind P-39. A test for GIS-01 walks it. Lines refer to T1 `dashboard/src/components/AssetMap.jsx` unless another file is named.

| Today | Line | In the workspace |
|---|---|---|
| **Layers card** | | |
| Fold the card; number of assets drawn and of all assets | `:926-936` | Rail button Layers; drawn and total per layer |
| Power, Wastewater, Other, Municipios, Barrios, Events, River gauges | `:940`, `:942-946`, `:948` | Layers: `power_assets`, `wastewater_assets`, `other_assets`, `municipios`, `barrios`, `service_events`, `river_gauges` |
| Water | `:941` | Layers: two switches, `water_infrastructure` and `water_monitoring_sites` |
| Alerts | `:947` | Layers: two switches, `hazard_alerts` and `other_alerts` |
| Terrain | `:949` | Layers: `hillshade` with 3D, and the mode Terrain |
| Spatial tools | `:950` | Rail button with the same name |
| Municipio fill: Off, Drought, Density, Rainfall | `:953-958` | Layers: `municipio_status`, on or off and one subject. The messages and "Retry density" stay (`:960-986`) |
| NWS radar, NWS warnings | `:989` | Layers, under the network overlays |
| Life-safety critical alerts only | `:990-999` | Filters |
| Review-needed assets only | `:1000-1007` | Filters |
| Map, Satellite | `:1008-1023` | Header: Basemap |
| **Other cards** | | |
| Legend | `:1027-1116` | Layers, with a count per class |
| Map intelligence | `:1118-1130` | No card. "Sample" and the stand-in mark stand at the layer itself |
| Zoom buttons | `:476` | Map corner |
| "N of M assets mapped" | T1 `dashboard/src/pages/MapPage.jsx:163-167` | Layers: drawn and total per layer |
| Assets list: open, close | `:174-215` | Rail button Analytics: attribute table, one layer at a time. The list on `/assets` stays as it is |
| Search; filters for type, subtype and status; clear; sorting | T1 `dashboard/src/components/AssetsTable.jsx:184-193`, `:200-219`, `:248-260` | Filters: text, class and field per layer. Sorting in the table |
| "Needs review" | `:222-230` | Filters: one switch, together with "Review-needed assets only". Both find the same assets at this commit. The list also accepts the value `review` (`:24-26`), which no asset has |
| "Unmapped" | `:231-240` | The table says how many records have no location. The switch itself stays on `/assets` |
| CSV | `:194-196` | The table, for layers that may be exported |
| Keys `/`, `j`, `k` | `:147-161` | The same keys, while the table has the focus |
| Click, `Enter` or `Space` on a row | `:272-274` | The same in the table: the row selects its record, and map and inspector follow |
| **Spatial tools, first card** | T1 `dashboard/src/components/GisViewerControls.jsx` | |
| Search | `:237-248` | Header |
| Home, Back, Forward | `:250-252` | Map corner |
| Print | `:253` | Header: overflow |
| Coordinates, scale bar | `:255-257`, `:55-56` | Map corner |
| Shift and drag zooms to a box | `:256` | Unchanged |
| Opacity of municipios, barrios, alerts, gauges | `:259-264` | Layers, for every layer that has it |
| Save view to URL | `:265-268` | Saved views: share link. Older links still open |
| Bookmarks: save, open, delete | `:269-281` | Saved views. Stored bookmarks still open |
| **Spatial tools, second card** | T1 `dashboard/src/components/SpatialToolsPanel.jsx` | |
| Measure, Area, Buffer, Nearest, Identify, Polygon query, Dependencies, Scenario | `:18-24` | Spatial tools, same names |
| Target layer; radius 1, 5, 10 or 25 km | `:596-605`, `:650-657`, `:25` | Spatial tools |
| "Run query"; "Run scenario"; "What it depends on" or "What depends on it" | `:624-626`, `:540-542`, `:632-641` | Spatial tools |
| Export of a polygon query as GeoJSON or CSV | `:499-502` | Spatial tools. What is refused today stays refused |
| Google Maps and Street View links of Identify | `:461-462` | Spatial tools |
| Clear | `:575-579` | Spatial tools, and `Esc` |
| **On the map** | T1 `dashboard/src/components/AssetMap.jsx` | |
| Hover shows a pin; several pins at one point can be stepped through | `:1143-1156` | Unchanged |
| Click on an asset, or on a gauge linked to one | `:443-448` | Inspector instead of the drawer. The drawer stays on `/assets` |
| Click on an alert | `:449-451` | Inspector, with a link to `/alerts/:id` |
| Click on a service event or a gauge without a linked asset | `:452-454` | Inspector instead of the open pin panel |
| Click on a bubble | `:650-656` | Zooms in, unchanged |
| Click on a municipio | `:657-661` | Inspector, with a link to `/municipios/:name` |
| "Map unavailable" without WebGL | `:904-915` | Same message; the panels keep working |
| `/map?flyTo=…&lat=…&lon=…` | T1 `dashboard/src/pages/MapPage.jsx:114-117` | Unchanged, and the same link works twice |
| **Pin preview** | T1 `dashboard/src/components/pin-info/PinInfoPanel.jsx` | |
| Close; "Jump to section", "Hide empty", "Raw JSON", "Filter by data type" | `:262-264`, `:64-83`, `:120-132` | Unchanged in the preview. Whether the inspector offers them too is open |
| "Open full panel" | `:286-291` | Opens the inspector |

New, with nothing to compare today: modes, map only, area and class filters, timeline, charts, data sources, watershed summary, saved views in the user workspace, and the water layers.

## 6. The other repositories

### 6.1 `skywatcher-pr` (PITIRRE)

```mermaid
flowchart TB
  subgraph NOW["Today"]
    direction LR
    kept["One kept map"] --> views["/live<br/>/console, offline by rule<br/>/observations<br/>/routes<br/>/airports<br/>/spatial-truth"]
    pages["14 other pages"]
  end
  subgraph NEXT["Proposed"]
    direction LR
    kept2["The same map,<br/>views and pages"] -.-> selector["Mode selector"]
    selector -.-> modes["Air<br/>Infrastructure<br/>Historical Activity"]
  end
  NOW ~~~ NEXT
  classDef added stroke-dasharray: 5 5
  class selector,modes added
```

Evidence: T1 `skywatcher-pr/frontend/src/map/views.js:33-40`; T1 `skywatcher-pr/frontend/src/components/skywatcher/Sidebar.jsx:11-32`. Its accepted decision keeps one map and says that routes name the views and none redirects (T2 `skywatcher-pr/docs/adr/0004-shared-map-views.md:22-30`). So a mode chooses layers inside a view, replaces no view, and adds no network layer to the console.

### 6.2 `ovnis-pr`

```mermaid
flowchart TB
  subgraph NOW["Today, one page"]
    direction LR
    kept["One kept map"] --> views["Cases<br/>Map"]
    pages["Statistics<br/>Candidates<br/>Activity"]
  end
  subgraph NEXT["Proposed"]
    direction LR
    kept2["The same map<br/>and views"] -.-> selector["Mode selector"]
    selector -.-> modes["Cases<br/>Chronology<br/>Witness Observations"]
  end
  NOW ~~~ NEXT
  classDef added stroke-dasharray: 5 5
  class selector,modes added
```

Evidence: T1 `ovnis-pr/dashboard/src/pages/Dashboard.jsx:34-36`, `:157-167`; T1 `ovnis-pr/dashboard/src/components/MobileNav.jsx:12-18`. It has a map-only state with `Alt+M` already (T1 `ovnis-pr/dashboard/src/pages/Dashboard.jsx:121-131`). Its roadmap says to "add no dashboard pages" while it is diagnostic-only (T2 `ovnis-pr/docs/ROAD_TO_100.md:66-67`). Modes on the existing map add no page, but the work waits until its owners lift that rule ([specification, §15](WORKSPACE_SPECIFICATION.md#15-required-or-na-per-repository)).

### 6.3 `spiderweb-pr`

```mermaid
flowchart TB
  subgraph NOW["Today, seven modules"]
    direction LR
    kept["One kept map"] --> views["Spatial, with seven panels<br/>and a swipe comparison<br/>Anomaly"]
    pages["Command<br/>Finance<br/>Graph<br/>Query"]
    sar["Geo-SAR,<br/>two comparison maps"]
  end
  subgraph NEXT["Proposed"]
    direction LR
    kept2["The same map<br/>and modules"] -.-> selector["Mode selector<br/>in Spatial"]
    selector -.-> modes["Locations<br/>Infrastructure<br/>Historical Footprints"]
  end
  NOW ~~~ NEXT
  classDef added stroke-dasharray: 5 5
  class selector,modes added
```

Evidence: T1 `spiderweb-pr/server/frontend/src/App.tsx:30-38`, `:47-52`, `:145-149`, `:531-532`; T1 `spiderweb-pr/server/frontend/src/modules/SpatialIntelligence.tsx:330-338`; T1 `spiderweb-pr/server/frontend/src/spatial/imagery/CompareOverlay.tsx:6-11`. It is the reference for the spatial-first layout (T2 `thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:31`). Its left rail lists six of the seven modules; Geo-SAR is missing there (T1 `spiderweb-pr/server/frontend/src/components/LeftRail.tsx:9-16`).

### 6.4 `thehub-pr`

```mermaid
flowchart TB
  subgraph NOW["Today"]
    direction LR
    gis["/gis"] --> views["Workbench, for one layer<br/>Property Map<br/>Digital Twin<br/>Subsurface and interpretive<br/>AOI comparison"]
    producers["One page per producer"]
    pages["Other hub pages,<br/>some with a small map"]
  end
  subgraph NEXT["Proposed"]
    direction LR
    same["The same pages and views"]
    packets["Decisions on<br/>UPSTREAM_PACKETS.md"]
  end
  NOW ~~~ NEXT
  classDef added stroke-dasharray: 5 5
  class packets added
```

Evidence: T1 `thehub-pr/server/frontend/src/components/gis/GisViewSwitch.jsx:8-14`; T1 `thehub-pr/server/frontend/src/App.jsx:99-136`; T1 `thehub-pr/server/frontend/src/pages/GISWorkspace.jsx:78-83`; small maps T1 `thehub-pr/server/frontend/src/components/shared/ModuleMapTab.jsx:33`, `thehub-pr/server/frontend/src/components/intelligence/IntelligenceWorkspace.jsx:300`. Views across producers live here and nowhere else (T2 `thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:23`). A producer's workspace is never embedded in the hub by this proposal.

### 6.5 `moneysweep-pr`

```mermaid
flowchart TB
  subgraph NOW["Today, one page with 12 tabs"]
    direction LR
    muni["Municipios:<br/>bar chart and list"]
    tabs["11 other tabs"]
  end
  subgraph NEXT["Proposed"]
    direction LR
    muni2["Municipios"] -. "first candidate" .-> outline["Outline map<br/>of the same totals"]
    tabs2["The same 11 tabs"]
  end
  NOW ~~~ NEXT
  classDef added stroke-dasharray: 5 5
  class outline added
```

Evidence: T1 `moneysweep-pr/dashboard/src/pages/Dashboard.jsx:28-38`; T1 `moneysweep-pr/dashboard/src/components/MunicipalityAggregates.jsx:34-49`. The offline export has nine of the tabs. Why there is no map today, and what an outline map has to say: [registries, §4.5](MODE_AND_LAYER_REGISTRIES.md#45-moneysweep-pr).

### 6.6 `centinelas-pr`

```mermaid
flowchart TB
  subgraph NOW["Today"]
    direction LR
    nav["Monitor, Signals<br/>Matters, Entities<br/>Sources, Pipeline<br/>Water disruptions, Handoff"] --> detail["One page per matter,<br/>entity, pipeline item"]
  end
  subgraph NEXT["Proposed"]
    direction LR
    same["The same pages, no map"]
  end
  NOW ~~~ NEXT
```

Evidence: T1 `centinelas-pr/frontend/src/zip-design/AppShell.jsx:19-28`; T1 `centinelas-pr/frontend/src/App.jsx:30-49`. Why there is no map: [registries, §4.6](MODE_AND_LAYER_REGISTRIES.md#46-centinelas-pr).

### 6.7 `mucaro-ai`

```mermaid
flowchart TB
  subgraph NOW["Today"]
    direction LR
    chat["Conversation"] --> result["Result of a spatial question:<br/>table, sketch of<br/>bounding boxes"]
    views["Nine other views,<br/>one of them GIS"]
  end
  subgraph NEXT["Proposed"]
    direction LR
    chat2["Conversation"] -. "if its owner wants it" .-> small["One contextual map<br/>for that answer"]
    views2["The same nine views"]
  end
  NOW ~~~ NEXT
  classDef added stroke-dasharray: 5 5
  class small added
```

Evidence: T1 `mucaro-ai/frontend/src/App.jsx:324-346`; T1 `mucaro-ai/frontend/src/components/results/ToolResult.jsx:85`: "Not a map: no basemap or scale." Why no GIS application of its own is proposed: [registries, §4.7](MODE_AND_LAYER_REGISTRIES.md#47-mucaro-ai).

## 7. Not audited, excluded

Transparencia Electoral and CatalogoDigital: NOT AUDITED: owner authorization required. CorilloFinder: excluded.
