# Architecture reconciliation

**PROPOSAL. Not accepted by the federation. Written for the AguaYLuz-PR pilot; nothing here changes another repository.**

2026-12-23. "FUGA" is a provisional name.

This file lists the rules that touch a map workspace of the federation, the places where they contradict each other or the handoff, and what the pilot does until somebody decides. What exists today is in [CAPABILITY_INVENTORY.md](CAPABILITY_INVENTORY.md). The proposed rules are in [WORKSPACE_SPECIFICATION.md](WORKSPACE_SPECIFICATION.md). The exact text to change is in [UPSTREAM_PACKETS.md](UPSTREAM_PACKETS.md); the packet numbers used here (H-1, S-3 and so on) come from there.

The pilot is still being built. What this file says about it is its design, not a verified result.

| Word | Meaning in this file |
|---|---|
| Handoff | The owner's request for this work. "§8" is a section of its instruction, "part 3" one of the parts around it. A *wave* is one of its steps, a *gate* such as GIS-17 one of its checks |
| Plan | The plan of the pilot, approved by the owner. Its percentages are judgements. Neither the plan nor the handoff is a file of a repository |
| Hub | `thehub-pr`. It holds the common rules and the views across several repositories (`thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:21-23`) |
| GUI standard | The hub's rules for every interface, `thehub-pr/docs/FEDERATION_GUI_STANDARD.md`. "§4.1" always means its section "Spatial-first profile"; two sections carry that number |
| Spatial-first | The map fills the window and everything else floats over it (`thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:26`) |
| Data-first | The federation's shell as it is today: a sidebar, a header and a padded main region (`thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:11`, `:26`) |
| PUBLIC, RESTRICTED | Access classes: marks in a layer catalogue that say how a layer may be used (`schemas/gis_layer_catalog_v1.schema.json:107-110`) |
| Token, shell | A token is a named value for a colour, a space or a size, set by the hub. The shell is the frame of an application: navigation, header, inspector, status bar (`thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:24-25`) |
| Dock | A place at the left, right or bottom edge of the map that holds one open panel |
| Contract generation | A set of spatial contracts with one state for all repositories that use them. It is OPEN until each of these has changed with it or has shown that it still fits (`thehub-pr/scripts/federation_spatial_contract.py:4-19`, `:113`) |
| Impact report | The record of what a spatial change touches: contracts, schemas, API, and the repositories that use them (`schemas/federation_spatial_impact_report_v1.schema.json:6`) |

| Reader | Sections |
|---|---|
| Owner of the federation | 1, 8, 9, 10 |
| Maintainers of the hub and the sibling repositories | 1, 3, 5, 6, 7 |
| Builders of the pilot | 4, 6, 9 |

## 1. What needs a decision

| # | Question | Why it is open | Who decides | Until then | Packet |
|---|---|---|---|---|---|
| 1 | May `/map` of `aguayluz-pr` be spatial-first? | The handoff makes this repository the pilot. ADR 0020, only proposed, says that its maps "stay embedded". | Hub | The pilot follows the spatial-first rules and is not merged. The plan puts a yes at 70 %. | H-1 |
| 2 | Which rules do modes, saved views and docks follow? | The GUI standard has none, and asks to change the standard first and build second. | Hub | Built first, not merged | H-4 to H-7 |
| 3 | May a producer keep layouts and share links for its own domain? | The hub's list of capabilities ([section 6](#6-ten-capabilities-that-the-hub-gives-to-itself-or-to-spiderweb-pr)) gives both to the hub. | Hub | Kept under names and versions of the pilot | H-2 |
| 4 | Who gives the independent evidence that a merge needs? | The release rule of this repository asks for it. Reviews by the pilot's agents are not independent. | Owner | Not merged | None |
| 5 | What do the terms in section 8 mean? | No repository defines them. Nobody can show that something undefined was preserved (gate GIS-17). | Owner | Not built, not claimed | None |
| 6 | What does RESTRICTED allow on a route that returns a whole layer? | Two contracts disagree. | Hub and `spiderweb-pr` | No effect here: every catalogue layer is PUBLIC | H-3, S-4 |
| 7 | Which extent does a federation map show? | Four are recorded, none of them approved for a map view. | `spiderweb-pr` | The pilot's own fit | S-6, H-13 |
| 8 | Which text is `federation-spatial-contract/1.0`, and who may publish with it? | Two texts carry the name. The schema allows four producers, the hub's code six. | `spiderweb-pr` | Values that pass the stricter text | S-2, S-3 |
| 9 | Which application is the target in `ovnis-pr`, and may work start there? | Production is another application, and the roadmap forbids dashboard work. | `ovnis-pr` | Wave 2 waits there | O-3, O-4 |
| 10 | Do `moneysweep-pr` and `centinelas-pr` want a map? | One has no coordinates, the other has a CI check against maps. | Both, with the owner | Wave 4 waits | M-2, C-1, C-2 |
| 11 | May a change of engine, or a comparison, open a second map? | Rule 12 of the GUI standard keeps one map and mentions neither ([section 7](#7-conflicts-in-each-repository)). | Hub, with `spiderweb-pr` | No effect here: one map and no comparison | H-15 |

Questions 1 to 4 hold back the merge of the pilot. The others hold back later waves.

## 2. Sources

| Repository | Commit that the line numbers refer to | Read |
|---|---|---|
| `aguayluz-pr` | `d5120e9f187c5cf0aa19b73721002bd7dec219c1` | 2026-12-23 |
| `thehub-pr` | `31bfa2c57b850a63b58ac0eba94c647af8e84fc4` | 2026-12-23 |
| `spiderweb-pr` | `545288af06321c0dfdd495ac6108c12618e9214f` | 2026-12-23 |
| `skywatcher-pr` | `5329744429e5748b628503062ce2a5e7202bca37` | 2026-12-23 |
| `ovnis-pr` | `d3aea63aadb3a5796f61d53250885a15e69c0c5d` | 2026-12-23 |
| `moneysweep-pr` | `b3adf977fd7f5d6ee5894599c4ca6788fa86d3d1` | 2026-12-23 |
| `centinelas-pr` | `9962e49faa3a638241d6e25ffc2907e0b778b82d` | 2026-12-23 |
| `mucaro-ai` (adjacent, not a federation member) | `dae30a313676336bdf7ca24770e407ab4deed9e1` | 2026-12-23 |
| `thehub-pr`, branch `feat/federation-spatial-architecture-v1` | `5e9e8ad147b8e07f46c626e50b44d336a217e93b` | 2026-12-23 |
| `thehub-pr`, branch `feat/federation-spatial-conformance-v1` | `c716b0853b2a2692803ca85a5bf10186e89b54dd` | 2026-12-23 |
| `thehub-pr`, branch `feature/layout-governance-v1` | `afaa2c0e27197a74894db68c759d9f5da81ef8e1` | 2026-12-23 |
| `spiderweb-pr`, branch `feat/federation-spatial-architecture-v1` | `8e9e2b64e0dbaf5c36cb6c680abae6dba03eb4f5` | 2026-12-23 |

- A path without a repository name belongs to `aguayluz-pr`. A line number without a path repeats the file named before it in the same cell. `thehub-pr@5e9e8ad:` marks a text on a branch that is not merged.
- A citation of a `.md` file is evidence tier T2: a document says so. Every other citation is T1: code, a data file or a CI record shows it.
- "None found" means that a search of all eight repositories at these commits found nothing. The state of pull requests was not looked up.

## 3. Authorities and their status

### 3.1 In force, or accepted where it was written

| Authority | Status | What it means for a map workspace | Where |
|---|---|---|---|
| Contract generation `federation-spatial-index/1` | CLOSED; no repository blocks it | While a generation is open, no change that it covers may merge. Only `spiderweb-pr` publishes canonical geometry; the others refer to it by `Cell_ID`, the identifier of a cell in the shared grid. The pilot leaves this generation unchanged; its impact report has to say so. | `thehub-pr/registry/spatial/contract_generation.json:83`, `:91-93`, `:95`, `:99`; `governance/federation_compatibility.json:16` |
| ADR 0014, complete producer GUIs | Accepted | A producer GUI is complete for its own domain. Views across producers stay in the hub. `spiderweb-pr` keeps its workbench layout. | `thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:3`, `:23`, `:28` |
| GUI standard | In force part by part; its own table gives the state of each. The spatial-first part rests on ADR 0020, which is not accepted. | Its scope includes this repository. At least two rules apply now: "change it here first, then build", and the glass sidebar, a see-through panel over the page. Tokens and shell apply once a repository adopts the hub's files, which has not happened here. §4.1 names three other repositories. | `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:5-6`, `:8-16`, `:23`, `:136-139`, `:190-193`; `thehub-pr/federation-templates/targets.yaml:82-87` |
| ADR 0006, imagery | Accepted for `thehub-pr` and `skywatcher-pr` | The hub owns access to satellite providers. The pilot adds no imagery provider. | `thehub-pr/docs/adr/0006-skywatcher-ai-imagery-centralization.md:3`, `:6`, `:39` |
| `federation-spatial-contract/1.0`, `federation-spatial-impact/1.0`, `federation-map-runtime/1.0` (how a layer is drawn), `fedgeopack/1.0` (package of layers for offline use) | Written for four repositories. `moneysweep-pr` holds none of the files. No gate in the spatial manifest of this repository has passed. | A change to a spatial schema or API, or to what geometry means, needs an impact report; the pilot writes one. It publishes no map-runtime record. The offline data of its desktop app is not a fedgeopack. | `docs/FEDERATION_GIS_CAPABILITY_MATRIX_v1.md:3`, `:7`; `federation.spatial.json:7`, `:11`; `spiderweb-pr/docs/FEDERATION_GIS_CAPABILITY_MATRIX_v1.md:42` |
| `gis-layer-catalog/1.0`, `gis-query/1.0`, `gis-scenario-result/1.0` | In use. Written in `spiderweb-pr`, copied here byte for byte. | A new field is added to the original first, then copied. The pilot edits no copy. | `docs/GIS_VIEWER_API.md:10-21`; `dashboard/src/lib/gis/mapState.js:1-3` |
| Rules against a second vocabulary | Recorded in `spiderweb-pr`, the authority for spatial contracts | One set of words for coordinates, confidence, hashes and identity. The pilot reuses `coordinate_method` and `coordinate_confidence`. | `spiderweb-pr/docs/FEDERATION_GIS_CAPABILITY_MATRIX_v1.md:36-42`; `docs/GIS_VIEWER_API.md:10` |
| Join rules | A rule of this repository | Records of two repositories meet through `Cell_ID`. A municipio is not the primary key for that. | `docs/SPATIAL_OVERLAY_JOIN_RULES.md:3`, `:8` |
| Master GIS layer registry | OPEN: a planned taxonomy, released only with evidence | The pilot reuses its groups, its field names and its four evidence planes: observed, computed, hypothetical, unresolved. Its release rule reaches the merge ([section 10](#10-conditions)). | `config/master_gis_layer_registry.v1.json:4`; `docs/MASTER_GIS_LAYER_REGISTRY_V1.md:3`, `:15-19`, `:31` |
| Access contract of the hub | FROZEN (Phase 1), for the hub's own engines | One access decision covers search, map and export. The catalogue contract says otherwise ([section 5](#5-contracts-that-disagree)). | `thehub-pr/schemas/contracts/access_classification.v1.schema.json:5`, `:18`; `thehub-pr/schemas/contracts/README.md:3` |
| ADR-0004 of `skywatcher-pr`, shared map views | Accepted in that repository | One map, created on the first map view and kept for the session. The pilot follows this pattern. | `skywatcher-pr/docs/adr/0004-shared-map-views.md:3`, `:22-30` |

### 3.2 Drafts, candidates and proposals: they bind nobody

| Text | State | Why it is named here | Where |
|---|---|---|---|
| ADR 0020, spatial-first profile | "Proposed — NOT ACCEPTED" | It says that `aguayluz-pr` is "not required to" adopt the profile, because its maps "illustrate data and stay embedded". It also says that each view chooses its profile. | `thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:3`, `:28-29` |
| Layout candidate of the hub, 2026-10-28 | PROVISIONAL, implementation denied, not merged | It points the same way as ADR 0020: "preserve status/monitoring/map domain layout". The hub should settle both at once. | `thehub-pr@afaa2c0:federation-layout/v1/seven-project-design-candidate.json:3-5`, `:122` |
| Workbench standard (FAWS) | FAWS v0.1, draft, not in force | Its "profile" and "preset" are close to a mode. | `thehub-pr/docs/governance/FAWS_V0_1_PROPOSAL.md:3`, `:14` |
| PITIRRE | PITIRRE is a candidate domain model on the main branch of `skywatcher-pr`; the repository rename is not executed. | The handoff uses the name for Wave 2. | `skywatcher-pr/docs/architecture/ADR_PITIRRE_DOMAIN_MODEL_v0_1.md:3`, `:6` |
| Federation rename | Names frozen, no project renamed | All documents and packets keep the present names. | `thehub-pr/docs/FEDERATION_RENAME_V1_PLAN.md:3`, `:17`, `:20` |
| Map state of the hub | "PROVISIONAL implementation / architecture PASS for declared scope" | It lists what must not depend on the map engine. The [specification, §6](WORKSPACE_SPECIFICATION.md#6-the-store-and-the-hubs-13-state-fields) maps the pilot's store to it. | `thehub-pr/docs/GIS_ARCHITECTURE_V1.md:3`, `:42-55` |
| Corporate Intelligence Canvas | Proposed; nothing is implemented | The handoff asks to preserve it. | `moneysweep-pr/docs/adr/ADR_CIC_RECURSIVE_ENTITY_CANVAS.md:5-7` |
| Conformance branch of the hub | Proposal of 2026-09-17, not merged | It calls the contract generation OPEN. The record in force says CLOSED (3.1). | `thehub-pr@c716b08:docs/FEDERATION_SPATIAL_CONFORMANCE_V1.md:5`, `:157` |
| Spatial architecture branches of `thehub-pr` and `spiderweb-pr` | PROVISIONAL / NON-CERTIFYING, not merged | A branch of the same name in `aguayluz-pr`, `skywatcher-pr` and `moneysweep-pr`: existed on 2026-09-08, not found on 2026-12-23. | `thehub-pr@5e9e8ad:federation-design/FEDERATION_SPATIAL_REGISTRY_V1.md:3`; `thehub-pr@5e9e8ad:.github/workflows/federation-spatial-architecture-certification.yml:33-52`; `thehub-pr@5e9e8ad:federation/spatial_ci_baseline_adjudication_v1.json:3`, `:24-26`, `:34-36`, `:44-46`; `spiderweb-pr@8e9e2b6:docs/FEDERATION_SPATIAL_ARCHITECTURE_V1.md:3` |

## 4. The handoff against the recorded rules

| Handoff | What it meets | What the pilot does |
|---|---|---|
| "The permanent sidebar should be replaced, where appropriate, by a compact retractable tool rail" (part 3) and a compact region at the top (§5) | Pages are reached from the sidebar. The standard has no placement at the top today; it says that one can be added when a repository needs it. A rail of icons may open tools, but it is not the navigation. `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:112`, `:118-120`; `thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:50` | The sidebar stays and floats over the map. A rail opens panels. Mode selector, search and basemap sit in the header that `/map` already has. The handoff puts the saved views at the top as well. Here they are a panel of the rail, because each control exists once ([SITEMAPS.md](SITEMAPS.md#4-map-in-the-pilot)). |
| Keep each application's identity, palette, typography and motion (§1, §3) | One source for colours and sizes once the shell is adopted. A missing token is added in the hub, not "for now" in a repository. `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:13`, `:71-73` | No colour changes. Stacking, motion and sizes come from the tokens. Dock limits have no token yet; they are constants here until the hub publishes them (H-5). |
| One unified layer contract (§6) | Most of the fields already have recorded names, in contracts whose schemas are closed. `schemas/federation_spatial_layer_v1.schema.json:4-5`; `schemas/gis_layer_catalog_v1.schema.json:61`; `config/master_gis_layer_registry.v1.json:323-341` | An additional manifest, `gis-workspace-manifest/1.0`, uses the recorded names. It adds a name only where none exists. |
| A validation status for each layer (§6) | A registry entry passes no gate. The path to release starts with source checks and puts layer controls fourth. `docs/MASTER_GIS_LAYER_REGISTRY_V1.md:21-28`, `:31` | Every layer reports `OPEN`. Step 4 is done early, for layers that are already served. No step is closed. |
| "Complete Puerto Rico archipelago coverage" (§5, GIS-11) | `spiderweb-pr` keeps that question OPEN, and the layer registry covers the main island, Vieques and Culebra only. `spiderweb-pr/evidence/pr_archipelago/current_certification_gate_ledger_2026-08-22.json:74-76`; `config/master_gis_layer_registry.v1.json:7-11` | The claim is: every bundled shape is in view. Monito: no outline in the bundled municipio file; covered by its watershed polygon. `data/geo/pr_watersheds.geojson:1` |
| "Federation-approved map extent behavior" (§5) | None is approved ([section 5](#5-contracts-that-disagree)). | Home fits the bundled shapes. |
| "Fixed and detachable backdrop", title cards, "controls behind the backdrop" (§5) | No recorded definition ([section 8](#8-terms-without-a-recorded-definition)) | Not built. Gate GIS-13 covers floating panels and bars. |
| Two lists of modes: part 2 has eight, §8 adds terrain | No rule. No repository has such a mode. | All nine and an overview are registered: [list of modes](MODE_AND_LAYER_REGISTRIES.md#2-aguayluz-pr-modes). |
| A mode for land use (§8) | No land-use data in this repository: none found. A placeholder counts as a fault. `docs/GUI_CAPABILITY_PARITY.md:58` | The mode is registered with a reason and cannot be selected. |
| "Use measured repository baselines" (§10) | The hub measured page loads, with little data. It did not measure drawing. `thehub-pr/federation-audit/experience-program/rc8/performance_baselines.json:4`, `:7`, `:245-250` | Main and candidate are measured with the same tool. |
| Common specifications "without mandating a shared runtime" (§3) | ADR 0014 wants one shell from one package. For §4.1, "the rules bind, not the package". `thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:24`; `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:286-287` | No new dependency. The pilot uses overlay parts of the design package that is already pinned (`dashboard/package.json:24`). That is not shell adoption. |
| Waves 2 and 3 (part 5) | `skywatcher-pr`, `ovnis-pr` and `spiderweb-pr` have already built the spatial-first layout. `thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:35-37` | Those waves become "conform". Conform means meeting the rules and contracts. A domain variant, such as the workbench, inspector and timeline of `spiderweb-pr`, stays as it is. |
| Reference image "as functional inspiration" (§1) | No rule | Functions are taken over, the look is not. Each mode has an icon instead of a picture. |

## 5. Contracts that disagree

| Subject | Disagreement | Effect on the pilot | Packet |
|---|---|---|---|
| RESTRICTED on a whole layer | The catalogue contract lets such layers be "viewed, identified and queried" and refuses only their export. The hub's access contract wants one decision for map and export. The routes of `skywatcher-pr` and `spiderweb-pr` follow the first. A ruling comes first; until then nobody can call them wrong. `schemas/gis_layer_catalog_v1.schema.json:107-110`; `thehub-pr/schemas/contracts/access_classification.v1.schema.json:18`; `skywatcher-pr/server/backend/gis_wiring.py:331-339`; `spiderweb-pr/server/backend/main.py:491-502` | None: every catalogue layer is PUBLIC, `config/gis_layer_catalog.yaml:17` | H-3, S-4; until the ruling K-3 |
| Text of `federation-spatial-contract/1.0` | The schemas for layer and feature exist in two versions. `aguayluz-pr` and `skywatcher-pr` hold equal copies (SHA-256 begins `416f2317` and `1103f065`). The originals in `spiderweb-pr` (`9aae4e23` and `c6f9dc1b`) ask for more. Layer: no empty `layer_id` or `layer_version`, and a `last_refresh` that is a date and time. Feature: named members in `altitude`, `valid_time` and each item of `provenance`. `schemas/federation_spatial_layer_v1.schema.json:6`; `schemas/federation_spatial_feature_v1.schema.json:17-18`, `:25`; `spiderweb-pr/schemas/federation_spatial_layer_v1.schema.json:9`, `:15`; `spiderweb-pr/schemas/federation_spatial_feature_v1.schema.json:17-18`, `:25` | Values must pass the stricter text. | S-3 |
| Who may publish a layer record | The schema names four producers, the hub's code six. `ovnis-pr` and `centinelas-pr` are only in the second list. `spiderweb-pr/schemas/federation_spatial_layer_v1.schema.json:10`; `thehub-pr/src/hub/spatial.py:26-35` | None: `aguayluz-pr` is in both. | S-2; meanwhile O-8, C-5 |
| Who has copied the viewer contracts | One document of `spiderweb-pr` calls the copies "planned"; two repositories have them. Another says that `moneysweep-pr` and `ovnis-pr` have them too; neither has a file of these contracts. `spiderweb-pr/docs/FEDERATION_GIS_CAPABILITY_MATRIX_v1.md:31-32`; `spiderweb-pr/docs/GIS_VIEWER_API.md:11-12` | None. Waves 2 and 4 cannot assume that the contracts are there. | S-3 for both documents; M-4 and O-8 for the two repositories |
| How a layer is drawn | `spiderweb-pr` says that drawing is described through `federation-map-runtime/1.0`. No application reads or writes such a record. The name was found only in schemas, manifests, documents, reports and the script that checks that the schema is there. `spiderweb-pr/docs/FEDERATION_GIS_CAPABILITY_MATRIX_v1.md:41`; `scripts/validate_federation_spatial.py:10`, `:32-40` | Its words are used in the pilot's layer list. | S-5 |
| Map extent | See the note below. | Home is the pilot's own. | S-6, H-13 |

**Map extent.** No approved map-view extent exists. `spiderweb-pr`, the geometry authority, records a data envelope (`spiderweb-pr/docs/contracts/SATELLITE_SOURCE_MANIFEST.md:139-148`), the grid v2 extent (`spiderweb-pr/registry/spatial/v2/pr_grid_geographic_v2.source.json:10`), a provisional analytical box (`spiderweb-pr/configs/spatial_boundaries.yaml:52-75`) and camera limits for its own map (`spiderweb-pr/server/frontend/src/spatial/config/regionalScene.ts:31-40`). Home is the pilot's own fit to the bundled shapes. It lies inside all four and is a repository-local view, not a boundary. The numbers are in the [specification, §9](WORKSPACE_SPECIFICATION.md#9-extent-zoom-basemap-imagery-and-terrain).

## 6. Ten capabilities that the hub gives to itself or to `spiderweb-pr`

The source is the hub's extension manifest, a list of capabilities with an owner and a state for each. Ten of them touch a map workspace. The pilot claims none of them. No accepted rule stops a producer from building the like for its own domain (`thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:23`); H-2 asks the hub to say so. The saved layout and the share link have names and versions of their own, so that a format of the hub can replace them later.

| Row | Capability | Owner | State | What the pilot does near it |
|---|---|---|---|---|
| FDX-022 | Layer provenance inspector | `spiderweb-pr` | IMPLEMENTED_RUN_2 | A panel with source, licence and count of its own layers |
| FDX-023 | Historical map/time slider | `spiderweb-pr` | IMPLEMENTED_RUN_2 | A timeline for its own dated records |
| FDX-026 | Geometry confidence classes | `spiderweb-pr` | PARTIAL_THIS_RUN | Shows the recorded method and confidence; adds no class |
| FDX-027 | Spatial uncertainty visualization | `spiderweb-pr` | PARTIAL_RUN_2 | A hollow ring for a stand-in point: a point that only says "somewhere in this municipio" or "near this asset". The hub's Property Map draws the same ring (`thehub-pr/docs/federation/PROPERTY_MAP_V1.md:67`) |
| FDX-031 | Map ↔ 3D linked selection | `spiderweb-pr` | IMPLEMENTED_RUN_2 | One selection for map, table and charts; no 3D objects |
| FDX-053 | Workspace layouts | `thehub-pr` | DEFERRED | A saved layout in a format of its own, `aguayluz.gis-workspace-preferences/1.0` |
| FDX-054 | Panel detach/fullscreen | `thehub-pr` | DEFERRED | Nothing. Panels dock and resize; they do not detach. |
| FDX-056 | Deep linking | `thehub-pr` | PARTIAL_THIS_RUN | Share links of the form `/map?view=v1.…` |
| FDX-057 | Shareable research state | `thehub-pr` | DEFERRED | Saved views on one computer |
| FDX-066 | Offline/degraded mode | `thehub-pr` | DEFERRED | Bundled outlines as a basemap, and a mark on layers that need the network |

"State" is the manifest's own word (`delivery_state`). Rows in the order of the table, each from its id to its state: `thehub-pr/federation/twin/FEDERATION_TWIN_DERIVED_EXTENSION_MANIFEST_V1.json:329-339`, `:344-354`, `:389-399`, `:404-414`, `:466-476`, `:799-809`, `:814-824`, `:844-854`, `:859-869`, `:997-1007`.

## 7. Conflicts in each repository

| Repository | Conflict | What follows |
|---|---|---|
| `aguayluz-pr` | On main, `/map` already fills the window. No document here records that choice: a search for "spatial-first" and for ADR 0020 finds nothing. `dashboard/src/components/layout/DashboardLayout.jsx:17-19` | Question 1 also covers code that is already on main. |
| | An open sidebar pushes the page aside, on `/map` too. On a spatial-first view it must not. `dashboard/src/components/layout/DashboardLayout.jsx:15-16`; `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:296-298` | On `/map` the pilot lets it float. |
| | Two README files call the dashboard "diagnostic-only". ADR 0014 ended that. `README.md:15-19`; `dashboard/README.md:3-7`; `thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:40` | The pilot corrects current texts. Dated reports keep their wording. |
| `skywatcher-pr` | Its accepted ADR-0004 implements ADR 0020, which is not accepted. `skywatcher-pr/docs/adr/0004-shared-map-views.md:3`, `:6` | A no to ADR 0020 as a whole would take the ground from a decision in force there. |
| | ADR-0004 and the README leave the product GUI to the hub, against ADR 0014. `skywatcher-pr/docs/adr/0004-shared-map-views.md:7`; `skywatcher-pr/README.md:7-11` | Correct both texts (K-5). |
| `ovnis-pr` | The roadmap forbids dashboard pages "while the surface is diagnostic-only". ADR 0014 ended that, the ban stands. `ovnis-pr/docs/ROAD_TO_100.md:66-67` | Wave 2 cannot start there before its owners lift the ban (O-3). |
| | Production is a separate, hosted application. The repository records it as drifted from Git and not promoted. `ovnis-pr/governance/lockstep/deployment_boundary.json:3-13` | First decide which application is the target (O-4). |
| | The handoff asks for "explicit location uncertainty" (§8). Of 470 cases, none records where its position comes from (count of 2026-11-14). `ovnis-pr/docs/ROAD_TO_100.md:3`, `:28`, `:35` | Every point needs the same caution (O-5). |
| | A test fails on any route that writes. `ovnis-pr/tests/test_desktop_launchpad.py:31-44` | A layout saved on the server needs a decision about access modes first (O-7). |
| `spiderweb-pr` | Rule 12 says that moving between views does not destroy the map. A change from 2D to 3D does, and two other places draw maps of their own. `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:240-241`; `spiderweb-pr/server/frontend/src/spatial/runtime/useSpatialRuntime.ts:121-132`; `spiderweb-pr/server/frontend/src/modules/GeographicResearchWorkbench.tsx:28-33`; `spiderweb-pr/server/frontend/src/spatial/imagery/CompareOverlay.tsx:42` | Before Wave 3: does a change of engine or a comparison count as another view? (H-15) |
| | The README calls the app "diagnostic-only". `spiderweb-pr/README.md:9-14` | S-12 |
| `moneysweep-pr` | The layer manifest calls the municipio list "the spatial key every layer joins on". Its own join rules forbid a municipality as the key. `moneysweep-pr/exports/gis/layer_manifest.json:12`; `moneysweep-pr/docs/SPATIAL_OVERLAY_JOIN_RULES.md:21` | Totals by municipio group records for display. They join nothing (M-1). |
| | The handoff asks to tell registered addresses, performance locations and project locations apart (§8). Municipio, ZIP code and coordinates of a record are each taken from a list of columns of their own, so they can describe different places. `moneysweep-pr/moneysweep/runtime/geo_attribution.py:48-76`, `:249-255` | The kind of place has to be stored first (M-6). |
| | No coordinates are committed. `moneysweep-pr/exports/gis/layer_manifest.json:44-45` | A map can only be context until one layer has positions (M-2). |
| `centinelas-pr` | The handoff asks for project geography (§8). A test expects no map on any page, and a CI check compares its record. `centinelas-pr/frontend/tests/runtime-receipt.spec.mjs:120-130`; `centinelas-pr/scripts/check_runtime_receipt.py:9-17` | A map would fail CI until its owners change that rule (C-1). |
| | No signal has a municipio: the field is empty in all 93 rows of the ledger at this commit. `centinelas-pr/data/signals/live_signals.jsonl:1-93`; `centinelas-pr/scripts/build_signal_ledger.py:54` | There is nothing to place on a map yet (C-2). |
| | The README calls the frontend "diagnostic-only". `centinelas-pr/README.md:3-7` | C-4 |
| `thehub-pr` | Seven documents still call the hub the only product surface, or give producers data work only. ADR 0014 overrides them. `thehub-pr/docs/federation/PROPERTY_MAP_V1.md:11`; `thehub-pr/docs/federation/SKY_WORKSPACE_V1.md:10`; `thehub-pr/docs/federation/DIGITAL_TWIN_V1.md:8`; `thehub-pr/docs/federation/ENVIRONMENT_WORKSPACE_V1.md:4`; `thehub-pr/docs/federation/TWIN_CAPABILITY_INTEGRATION.md:39`; `thehub-pr/docs/GIS_ARCHITECTURE_V1.md:9-10`; `thehub-pr/docs/INTELLIGENCE_UI_ARCHITECTURE_V1.md:5` | Bring the texts in line with ADR 0014 (H-12). No change to the work. |
| | The standard already carries the rules of ADR 0020, and three repositories have built them, while the decision itself is open. `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:16`, `:190-193`; `thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:3`, `:35-39` | H-1 is a chance to settle the whole decision, not only the case of the pilot. |
| `mucaro-ai` | Its own milestones are called GIS-01 to GIS-10, like gates of the handoff. `mucaro-ai/_architecture/mucaro_v1_denominator.json:66-75` | Write "FUGA gate GIS-nn" in anything meant for that repository. |

Transparencia Electoral and CatalogoDigital: NOT AUDITED: owner authorization required.

CorilloFinder: excluded by the handoff (§2).

## 8. Terms without a recorded definition

The handoff asks to build or preserve these. All eight repositories were searched. Nothing is defined here either: the answer is the owner's.

| Term in the handoff | What was found | What waits |
|---|---|---|
| Detachable backdrop, title cards, "controls behind the backdrop" (§5) | None. In the GUI standard the backdrop is the map itself: `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:200` | The pilot leaves them out. |
| SACI_PR (§8, PITIRRE) | None | Wave 2 |
| "Established loading sequence and original artwork" (§8, OVNIs) | No loading sequence. Icons and splash screens of the phone app only: `ovnis-pr/dashboard/README.md:132-133` | Wave 2 |
| SW4DI (§8, Spiderweb) | None | Wave 3 |
| "Temporal invariants" (§8, Spiderweb) | No rule of this name in `spiderweb-pr`. The nearest are its four guardrails and four epoch classes for dated site images: `spiderweb-pr/spiderweb/site_timeline/models.py:17-26`, `:46-50`. The hub has five "temporal invariants" for its own time windows: `thehub-pr/docs/INTELLIGENCE_UI_ARCHITECTURE_V1.md:140-146` | Wave 3 |
| VEE (§8, MoneySweep) | None | Wave 4 |
| PR_PROJECT_REGISTRY (§3, Centinelas) | None. The nearest record is the public matter: `centinelas-pr/README.md:79-81`, `:157` | Wave 4 |
| "Companion lifecycle, orbit and startup choreography" (§8, Múcaro) | None | Wave 7 |
| "Authorized Droplet workspace" (§13) | One document names Droplet builds and says they were "Not inspected": `moneysweep-pr/docs/CIC_CLAUDE_HANDOFF_CONSOLIDATED.md:33` | Departure 5 |

**Mode** has other meanings today. In the hub it is 2D or 3D (`thehub-pr/server/frontend/src/gis/contracts.js:3`); in `spiderweb-pr` it is how much of the map module is on screen (`spiderweb-pr/server/frontend/src/modules/SpatialIntelligence.tsx:314-323`). The [specification, §3](WORKSPACE_SPECIFICATION.md#3-the-14-entities) proposes a definition.

## 9. Where the pilot departs, and why

| # | Rule or request | What the pilot does | Why | How sure |
|---|---|---|---|---|
| 1 | ADR 0020: `aguayluz-pr` "needs to show a distribution, not to explore one" (`thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:44`) | Builds `/map` as a spatial-first view. The home page stays data-first, as the handoff asks (§8). | The handoff names this repository as the pilot. The ADR is not accepted and leaves the choice to each view (`thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:28`). | 70 % that the hub agrees to 1 and 2 |
| 2 | "change it here first, then build" (`thehub-pr/docs/FEDERATION_GUI_STANDARD.md:5-6`). ADR 0020 also rejects leaving "each repository to redesign its own map page" (`thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:45`). | Follows the 13 rules that exist. Builds modes, saved views and docks before the standard has rules for them. | The hub cannot be changed from this session. The pilot stays unmerged until the hub has decided, and offers its rules in H-4 to H-7. | See 1 |
| 3 | Preferences persist (GIS-14) | In the desktop app they persist for an Operator, who may write. A Guest, who may only read, starts from what an Operator last saved and loses changes at the end of the session. A first start proposes Guest, and for Guest GIS-14 is reported as "not met, by rule". | Guest is read-only by this repository's own rule (`desktop/config.py:143-150`, `:163`; `thehub-pr/packages/prii_desktop/src/prii_desktop/launchpad.py:906`). The owner can allow it with one line in that file. | 85 % that saving works for Operator |
| 4 | "Keep PRs small and single-purpose." (`CONTRIBUTING.md:17`) | One large pull request | This session can write to one branch only. | Certain |
| 5 | "Store work in the authorized Droplet workspace." (§13) | Work is stored on the branch | No Droplet can be reached from this session. | Certain |

The owner accepted these five by approving the plan. The federation has not accepted them: on rows 1 and 2 the hub decides ([section 1](#1-what-needs-a-decision), questions 1 and 2).

Two smaller departures are in [section 4](#4-the-handoff-against-the-recorded-rules): layer controls come before the source checks of the layer registry, and dock limits are constants until the hub has tokens for them.

## 10. Conditions

**Before the pilot is merged**

1. The hub has decided the points that hold the merge: H-1, H-2 and H-4 to H-7.
2. The release rule of this repository is met as well: "No deployment, merge, certification or promotion until independent evidence exists for every applicable gate" (`docs/MASTER_GIS_LAYER_REGISTRY_V1.md:31`). A yes from the hub is therefore not enough. The reviews of the pilot are agent reviews; they do not count as independent.
3. The owner has decided. The handoff allows no promotion to production (§13).

**Before another repository adopts the specification**

1. `thehub-pr` has determined the affected set, and every affected repository has advanced or attested: it has changed with the new contracts, or it has shown and recorded that it still fits (`thehub-pr/scripts/federation_spatial_contract.py:13-17`). A shared layer contract is a change that the federation can see, so the rule of the contract generation applies (`thehub-pr/registry/spatial/contract_generation.json:99`). The pilot does not trigger it.
2. The other conditions are in the [specification, §17](WORKSPACE_SPECIFICATION.md#17-conditions-before-another-repository-adopts-this), and those of each wave in [MIGRATION_VECTORS.md](MIGRATION_VECTORS.md#conditions-for-every-wave).
