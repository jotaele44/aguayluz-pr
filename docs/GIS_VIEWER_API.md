# GIS viewer API (`/gis/*`) and map tools

The `/gis/*` API backs the GIS tools on the Map page (`dashboard/src/components/AssetMap.jsx`):
a layer catalog, identify, search, area-of-interest query, export, saved views, print,
and two AguaYLuz-specific tools, **dependency tracing** and **outage scenarios**.
It serves the corpora the rest of the API already serves; it adds no data source.

## Contracts (mirrored from spiderweb-pr)

spiderweb-pr is the federation's spatial contract authority. These files are copied
byte-for-byte from it (jotaele44/spiderweb-pr#435):

| Schema | Contract | Used by |
|---|---|---|
| `schemas/gis_layer_catalog_v1.schema.json` | `gis-layer-catalog/1.0` | `GET /gis/catalog` |
| `schemas/gis_query_v1.schema.json` | `gis-query/1.0` | `POST /gis/query`, `POST /gis/export` |
| `schemas/gis_scenario_result_v1.schema.json` | `gis-scenario-result/1.0` | `POST /gis/scenario` |

`src/aguayluz/gis_query.py` and `server/backend/gis_api.py` are spiderweb copies that differ
only in one import line. `src/aguayluz/gis_geodesy.py` ports the WGS84 validation and Vincenty
distance from `federation/spatial_core.py`, which sits outside the installed package.

## Catalog

`config/gis_layer_catalog.yaml`, built by `src/aguayluz/gis_catalog.py`:

| Layer | Source | Notes |
|---|---|---|
| `power_assets`, `water_assets`, `wastewater_assets` | `data/utility_assets.jsonl` via `/assets.geojson` | Classified by `asset_subtype`. Capacity symbology is declared data-blocked: the corpus has no capacity or output fields. |
| `asset_dependencies` | `data/alert_dependency_edges.jsonl` | Links drawn as lines where both ends have coordinates. |
| `alerts` | `/alerts.geojson` | Time field `start_at`. |
| `river_gauges` | `/hydromet/gauges.geojson` | Latest NWPS observation per gauge. |
| `municipios`, `barrios` | `data/geo/` | Identify context and documents. |
| `cave_karst` | none | **Blocked.** `cave_karst_api.py` redacts coordinates unless `location_disclosure` is `public_exact`, and every record is `public_generalized`, so no geometry is published. |

Every layer is also served at `GET /gis/layers/{layer_id}.geojson`. Zoom thresholds stay
`null` until measured. Only `PUBLIC`, non-blocked layers are exportable.

## Endpoints

| Endpoint | What it does |
|---|---|
| `GET /gis/catalog` | The catalog document, with request-time `data_available`. |
| `GET /gis/identify?lon&lat&tol_m&layers` | Features near a point, nearest first, plus the containing municipio and barrio. |
| `GET /gis/search?q` | Accent-insensitive search over each layer's `search_fields`, plus typed coordinates. |
| `POST /gis/query` | Point, radius, bbox or polygon query; `excluded_count` reports features without usable geometry. |
| `POST /gis/export` | The same selection as GeoJSON or CSV; 403 for non-exportable layers. |
| `GET /gis/trace?feature_id&direction&max_hops` | Recorded dependency links up- or downstream of an asset. |
| `POST /gis/scenario` | What would lose service if the selected assets went out of service. |
| `GET /gis/features/{layer}/{id}/history` | Alert timeline for an asset, or the latest gauge observation. |
| `GET /gis/features/{layer}/{id}/documents` | An asset's `source_ref`, or a municipio's JP flood document binding when `data/jp_flood_documents.json` has been built. |

## Dependency links are proxies

The 87 `power_node → hydro_asset` links in `data/alert_dependency_edges.jsonl` were inferred
from distance (confidence about 47, `evidence_required: true`): they are **not verified
circuits**. Tracing and scenarios therefore carry path evidence:

- each traced or impacted feature reports the `edge_id` that reached it, the **weakest
  confidence** on its path and whether any link on that path needs evidence;
- results set `unverified_links_used`, and the Map tools show
  "Proximity proxy, not a verified circuit" whenever it is true;
- scenarios are always `evidence_state: HYPOTHESIS` and `persisted: false`, and never enter
  exports or federation streams.

Scenario municipios come from an asset's recorded `municipality` when it names a municipio,
otherwise from the municipio containing its coordinates. Most assets record "unknown" or the
island-level "Puerto Rico".

## Map tools

Open **Spatial tools** on the Map page:

- **Map:** search, home/back/forward extent, Shift-drag zoom to box, scale bar, cursor
  coordinates, opacity for each layer that is switched on, save view to URL, named
  bookmarks, and print to PNG with a JSON sidecar. A link shows what it names and saves
  nothing; it stays in the address until the first change after it. A bookmark brings back
  the whole view it was saved with. One from before the workspace only switches on the
  layers it names and moves the map.
- **Area, Identify, Polygon query** (with export), plus the existing Measure, Buffer and Nearest.
- **Dependencies:** click an asset; choose "What it depends on" or "What depends on it".
- **Scenario:** click assets to mark them out of service, then run.

## GIS workspace (`/gis-workspace/*`)

Repository-local documents for the map workspace: layer evidence, saved arrangements, and a scoped watershed answer.
They are this repository's own, not mirrored from spiderweb-pr.

| Endpoint | What it does |
|---|---|
| `GET /gis-workspace/manifest` | One record per map layer: what it holds, where it comes from, what is not known about it. |
| `GET /gis-workspace/watersheds` | Lists the 29 simplified HUC10 outlines by identity, name, extent and exact file SHA-256. |
| `GET /gis-workspace/watersheds/{huc10}` | Read-only source-separated point-based evidence for one HUC10. An absent or invalid HUC10 is not a zero. |
| `GET /gis-workspace/preferences` | The saved layout and view choices, or null and why. |
| `POST /gis-workspace/preferences` | Replaces them. It needs the API key when one is set, and a Guest may not call it. |

`server/backend/gis_workspace_api.py` reads the data and `src/aguayluz/gis_workspace.py` holds the
rules. Every value a person wrote is in `config/gis_workspace_layers.json`, next to the files that
support it (`evidence`). A value without such a file stays null or `UNKNOWN`.

### The manifest is not a contract record

`gis-workspace-manifest/1.0` is separate from `federation-spatial-contract/1.0`. It borrows field
names and allowed values from `schemas/federation_spatial_layer_v1.schema.json`, the GIS catalog and
`config/master_gis_layer_registry.v1.json`, and claims to satisfy none of them: a layer without data
has no `feature_count`, for example, and the layer schema asks for a number. Three names need a
translation:

| Manifest | Layer schema | Layer registry |
|---|---|---|
| `contract_version`, once for the whole document | `contract_version`, in every record | none |
| `source_manifestation_sha256` | the same | `manifestation_sha256` |
| `geometry_types`, a list | the same | `geometry_type` |

The top-level `contract_gaps` names the fields of the two vocabularies that the manifest never
fills. The manifest serves this application only and computes no `Cell_ID`. Anything that crosses
repositories goes through `Cell_ID` ([`SPATIAL_OVERLAY_JOIN_RULES.md`](SPATIAL_OVERLAY_JOIN_RULES.md)).
What the change means for the other repositories is in
`reports/federation_spatial_impact_gis_workspace_v1.json`.

### What the numbers mean

- `feature_count` counts the records of the layer and `located_count` those the map can draw. `bbox`
  is the extent of what is drawn. The numbers come from the lists and loaders the map is served
  from, so they describe what the map gets. Do not add up layers from different sources: the asset
  file and the hydrologic inventory describe some of the same objects.
- A record without coordinates, or a shape with a coordinate that is not a finite number (`1e999`),
  counts as a feature but not as located.
- `placement_counts` splits the located records. `own_location`: the source gives this record's
  coordinates. `stand_in`: the point only says "somewhere in this municipio" or "near this asset".
  Stand-ins are alerts whose `coord_confidence` is not `exact`, events without coordinates of their
  own, and the `drought_monitoring_area` assets. A stand-in is never the place of an event. The hub
  has the same rule: "No exact coordinates may be derived from a centroid or an approximate locality"
  (thehub-pr, `retrieval_object.v1.schema.json`, lines 5, 43 and 56). That contract is written for the
  hub's engines and does not bind this repository.
- `left_out` says how many entries of the same data the counts do not include, and why. Examples are
  the placeholder alerts (`source_ref` starts with `seed://`) and the larger basins in the watershed file.
- `record_limit` is on `service_events`: the map asks for the newest 500, the counts cover all.
- `shape_count` is on `aquifers`, where one record can have several outlines. Of the 159 aquifer
  records 104 can be drawn, by 210 polygons. The other 55 come from code lists and reports without an
  outline. Polygons that the source does not call an aquifer are in `left_out`.
- `shape_records` leads from the id of a shape to its record in the hydrologic inventory: the first
  prefix whose condition holds, or the entry in `exceptions`. An exception is a shape whose record was
  merged with another source and carries that source's id.

### Missing is not empty

A file that is missing or damaged gives `data_available: false`, null counts and an
`unavailable_reason`. A file that was read and holds nothing gives `data_available: true` and 0. The
drought files are not committed, so `drought_footprint` is unavailable until the first weekly refresh.

In four more cases a layer is unavailable, because a count would look right and be wrong:

- **A file that came after the start.** The server reads `utility_assets.jsonl`, `alert_events.jsonl` and
  the two outline files in `data/geo` once, when it starts. When one of them comes later, the server
  holds no rows of it until a restart. That is not the same as an empty file.
- **A value JSON cannot hold.** One `NaN`, `Infinity` or half a character in a list can make the route
  that serves it fail, so no layer drawn from the list is called available. The browser refuses a shape
  file with `NaN` or `Infinity` in the same way.
- **Tiles without their receipt.** `streams_canals`, `wetlands` and `ponds_lakes` are drawn from many
  tiles, and only `data/hydro/inventory_receipt.json` can tell that one is lost. Without it, or when it
  names no tile of the kind, the tiles that are there could be a part.
- **A cut drought table.** `GET /drought/summary` skips the lines it cannot read and answers with the
  rest. The manifest does not take the rest for the whole.

A damaged file costs only the layers that need it. The files the server reads when it starts are the
exception: with a line in `data/utility_assets.jsonl` or `data/alert_events.jsonl` that is not JSON the
server answers no route but `/livez`, this one included.

### What is not known

Each layer names its null and `UNKNOWN` values in `contract_gaps`, and `field_shares` counts for each
field how many layers fill it.

- `coordinate_method` and `coordinate_confidence` are one word for the whole layer: the word for the
  larger part of its located records, and for the stand-ins when both parts are equal.
- `horizontal_accuracy_m` is null everywhere. The USGS publishes a code for the position accuracy of
  almost every site it lists. The codes differ from site to site, and they are only in
  `data/hydro/claims_usgs_sites.jsonl`, not in the records the layers are drawn from. PRASA, GNIS, NHD,
  NID and NWI publish none ([`HYDRO_FEATURE_INVENTORY.md`](HYDRO_FEATURE_INVENTORY.md)). The two
  distances measured there (26 m between the aquifer outline and the coastline, 41.9 m between the
  simplified and the full watershed boundary) compare outlines with each other. They do not say how far
  a drawn point or line is from the real place.
- `source_manifestation_sha256` is the hash of the file the layer is drawn from, the first path in
  `provenance`. It is null for a layer drawn from several files. It is also null while the server still
  holds older rows than the file: a refresh can replace the file under a running server.
- `refresh_policy` has no value finer than `HOURLY`, although `scripts/refresh.py --fast` runs every
  15 minutes.
- `temporal_extent` and `last_refresh` repeat what the data says. A date without a time is that day in
  Puerto Rico, not midnight UTC. A time without a zone is UTC. A gauge time in the year 0001 means that
  there was no reading.
- Two import scripts write a day as midnight UTC: `scripts/ingest_sdwis_violations.py` and
  `scripts/ingest_osha.py`, which is most service events and most alerts. The routes pass that on as it
  is stored, and `since` and `until` of `/events` and `/municipios/event_density` compare the instant.
  The map reads such a value as the day (`recordDate` in
  `dashboard/src/components/gis-workspace/state/dates.js`): it asks `/events` from the first midnight UTC
  of the chosen dates and filters the answer again, and it works out the count per municipio from three
  answers of `/municipios/event_density`.
- `last_refresh` is when the data was fetched, not how old it is. The list of PRASA facilities is from
  May 2020, and the wetlands were mapped largely from images of the 1980s (`vintage` in
  `config/hydro_inventory_sources.v1.json`).
- `dataset_id` is the identifier this repository already uses for the dataset (`federation.json`,
  `config/hydro_inventory_sources.v1.json`, `config/hydromet_sources.v1.json`). Where there is none, it is
  the name of the data file without its extension.
- `layer_version` is the version of the layer's definition. New data does not change it.
- `access_class` is the `access_default` of the catalog entry. A layer without a catalog entry is never
  exportable, and it is `PUBLIC` only where a cited file shows that its sources are public. That this
  server answers without a key proves nothing about them.
- `sensitivity_class` is a statement of its own. Six layers are `PUBLIC` and `SENSITIVE` at once: tanks,
  pump stations, treatment plants, wastewater plants, intakes and wells. Some or all of their positions
  come from a layer of PRASA facilities that HORNE LLP published for everyone in May 2020, while the USGS
  keeps such positions back because of restrictions. The owner of this repository has to decide about them.

### Taking layers off the map

`dashboard/src/components/gis-workspace/registry/withheld.js` holds a list of layer names. A layer in that
list is offered nowhere on the map, and a link, a bookmark or a saved view that names it says so. The list
is empty. It changes the map only: the routes and the other pages still give out the same records.
The panels of the workspace follow it where they read what the server lists: the data sources name no
layer of that list, and the filter of a watershed leaves such a layer out and still holds for the others.
The watershed answer itself comes from the server and is not shortened by this list.

### Scoped watershed answer (FUGA GEN0, certification OPEN)

The list and answer carry `gis-workspace-watershed/1.0`, source bytes, modification time and
simplified watershed-layer version. The answer describes 22 fixed source denominators
plus the optional canonical recent live-incident source. It never adds source ledgers.
The answer uses the existing point index, inventory receipt, served-record readers and full-resolution
boundary check. A stored placement with a missing, stale or contradictory check is unresolved, not inside.
The committed point-on-shape anchor is used for streams, canals and wetlands; this is not clipped area.
A HUC10 is not a flow path and being in the same watershed is never exposure.

The source-wide ledger includes withheld and unresolved buckets; the count inside is only
the permitted, known records in this HUC10. A source with no available or cleared answer has
`inside: null`, not zero. A stand-in never establishes watershed membership. The Mona/Monito
diagnostic counts only artificial Mayagüez alert points excluded from membership.

GIS-16 is not cleared: protected inventory categories, unregistered map identities and possible
facility overlaps or sensitive/unknown asset links are withheld. No response carries raw rows,
coordinates, names of protected records, or their record IDs. Public record IDs and limited
class inputs are classified by the same static registry artifact used by the existing renderer,
`config/gis_workspace_watershed_classes.json`. An item of a `match` set may carry `also`, a list of
further values of the same class (`Generation (Solar+Battery)` is a solar plant); the renderer
(`dashboard/src/components/gis-workspace/registry/classes.js`) and the server (`gis_workspace_watershed.class_id_of`) both read it, and the
server refuses a file in which two classes claim one value.
The answer includes the artifact byte SHA-256 and contract version, per-layer class counts and
record class identities; missing or invalid class evidence is unavailable, not zero. These are
scoped source-record classes, not counts after the current map filters or visibility choices.
The UI independently reconciles the class identities and counts against its registry, and selects
only an already visible matching canonical map record of the same class. In the dock, an explicit
map-pick action queries just the pre-existing rendered HUC10 hit fill; an overlapping result
requires a choice, and no hit is not a watershed answer. This does not establish placement of any
source record. The bounded public point filter can be explicitly applied to the chosen HUC10.
For power assets, water monitoring sites, hazard/other alerts, springs, dams and inventory gauges,
an admitted row carries an optional `point_sha256`: SHA-256 of its two IEEE-754 binary64 point
coordinates in big-endian order. It is emitted only after access, identity and point-placement
admission, never for a stand-in, protected record or source point-on-shape. The client verifies the
source ledger, class identities/counts, watershed version/hash and matching single-source
manifest SHA-256 (including the linked asset source for alerts), then verifies each admitted
record ID, class and point binding against its existing map features. A missing, stale,
malformed, duplicated or inconsistent layer stays unfiltered, not a known zero. A verified
empty list is zero admitted IDs, not a claim of full coverage. A persisted area stores only its
HUC10 identity, not membership; it is revalidated when opened. Facility, event and shape layers
without this complete point binding remain unchanged, explicitly disclosed in the scope UI.
The existing coverage denominator is marked inventory-wide, not a watershed count.
This is not a release or full P-21 qualification. The standalone offline export does not
synthesize a missing answer.

### Saved settings

The settings are kept in `preferences/gis-workspace.json` in the user workspace, which is the folder
`AGUAYLUZ_DATA_HOME` names. Without one, or when it names the repository itself, `GET` answers
`enabled: false` with the reason `no_user_workspace`.

`POST` takes `{"contract_version": "aguayluz.gis-workspace-preferences/1.0", "preferences": {"version": 1, …}}`
and answers with `enabled` and `saved_at`. A third key, `based_on`, may say which file the save was worked
out from: the `saved_at` that the last `GET` or `POST` gave, or `null` for "no file yet". It refuses:

| Status | When |
|---|---|
| 401 | An API key is set and the request does not carry it. |
| 409 | There is no user workspace. |
| 412 | `based_on` is given and the stored file is no longer that one. Read it again. |
| 413 | The body is larger than 256 KiB. It is refused while it is being read. |
| 422 | It is not sent as `application/json`, is not valid JSON in UTF-8, holds `NaN`, `Infinity` or a number the browser would read as `Infinity`, is nested more than 8 levels deep, has an unknown top-level key or another version, or `based_on` is neither a text nor `null`. |
| 500 | The file could not be written. |

A save replaces the whole file. The dashboard reads the file again before each save and changes only what
the person changed, so two open windows keep each other's choices. It names the file it read in `based_on`:
of two saves in the same moment the server takes one and refuses the other with 412, and the refused window
reads again and brings its change into the newer file. After three refusals it reports that the save failed
and tries with the next change. No two saves get the same `saved_at`. A save without `based_on` replaces
whatever is stored, as before; the dashboard sends such a save only when a whole state replaces the file,
and when the page is left, where there is no time to read again.

After a refusal the settings saved before are unchanged. The body is never logged and never sent
back. The file is for layout and view choices only; the server checks the names of its top-level
keys, not what is inside them. A stored file that cannot be used gives `preferences: null` with the
reason `stored_file_unusable`, and the next save replaces it. What a save cannot replace, such as a
folder that has the name of the file, is renamed to `<name>.unusable-<number>` and kept.

## Tests

`tests/test_gis_query.py`, `tests/test_gis_catalog.py`, `tests/test_gis_network.py`,
`tests/test_gis_api.py`, `tests/test_gis_workspace.py`, `tests/test_gis_workspace_api.py`;
`dashboard/src/lib/gis/*.test.js` and
`dashboard/src/components/SpatialToolsPanel.gis.test.jsx`. GUI parity:
capability `gis-viewer-and-dependency-analysis` in `.federation/gui-capabilities.json`.
