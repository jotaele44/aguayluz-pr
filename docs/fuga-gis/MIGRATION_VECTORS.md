# Migration vectors and dependency matrix

**PROPOSAL. Not accepted by the federation. Written for the AguaYLuz-PR pilot; nothing here changes another repository.**

2026-12-23. "FUGA" is a provisional name. The owner's approval covers Waves 0 and 1. Waves 2 to 7 are not started, and each needs its own.

| Repository | Commit that the line numbers refer to | Read |
|---|---|---|
| `aguayluz-pr` | `d5120e9f187c5cf0aa19b73721002bd7dec219c1` | 2026-12-23 |
| `centinelas-pr` | `9962e49faa3a638241d6e25ffc2907e0b778b82d` | 2026-12-23 |
| `moneysweep-pr` | `b3adf977fd7f5d6ee5894599c4ca6788fa86d3d1` | 2026-12-23 |
| `mucaro-ai` | `dae30a313676336bdf7ca24770e407ab4deed9e1` | 2026-12-23 |
| `ovnis-pr` | `d3aea63aadb3a5796f61d53250885a15e69c0c5d` | 2026-12-23 |
| `skywatcher-pr` | `5329744429e5748b628503062ce2a5e7202bca37` | 2026-12-23 |
| `spiderweb-pr` | `545288af06321c0dfdd495ac6108c12618e9214f` | 2026-12-23 |
| `thehub-pr` | `31bfa2c57b850a63b58ac0eba94c647af8e84fc4` | 2026-12-23 |

T1 marks code, data files, CI records and measurements. T2 marks documents. Percentages are judgements. The handoff is the owner's request for this work. Points such as H-1 are explained in `UPSTREAM_PACKETS.md`. What each map can do today is in `CAPABILITY_INVENTORY.md`.

## In short

- **Wave 1** is being built and stays unmerged. A merge needs three things: the hub's decision on its packet, independent evidence for every applicable gate, and the owner's decision.
- **Waves 2, 3, 4 and 6** cannot start as workspaces yet. The table below names what stops each one. Their repairs can start now.
- **One change of order is proposed:** the contract work in `spiderweb-pr` (S-1 to S-6) comes before Wave 2. The waves themselves stay as in the handoff.
- **No call from one application to another was found.** This was read in code and settings, not watched on the network. Pinned packages, copied files and exported data tie the repositories together. A change arrives only when someone moves a pin or copies a file, so every wave has that step.

## The waves at a glance

| Wave | Repositories | Purpose in the handoff | Can it start? | What stops it |
|---|---|---|---|---|
| 1 | `aguayluz-pr` | Pilot of the layer-intensive architecture | Being built | The merge waits for the hub's decision on its packet and for independent evidence |
| 2 | `skywatcher-pr` | Map-first interaction and temporal controls | Repairs now, workspace later | The ruling on RESTRICTED, an access class for layers (H-3 with S-4) |
| 2 | `ovnis-pr` | The same | Repairs now, workspace later | A ban on dashboard work (O-3) and an open target application (O-4) |
| 3 | `spiderweb-pr` | Network synchronization and 4D qualification | Contract work now, workspace later | The rulings on RESTRICTED (H-3 with S-4) and on one map (H-15); no definition of `SW4DI`, a name from the handoff |
| 4 | `moneysweep-pr` | Financial, project and regulatory geography | Repairs now, workspace later | No layer has coordinates (M-2) |
| 4 | `centinelas-pr` | The same | Repairs now, workspace later | A CI check fails on any map (C-1); no live signal has a municipio (C-2) |
| 5 | Transparencia Electoral, CatalogoDigital | Specialized independent adaptations | No | NOT AUDITED: owner authorization required |
| 6 | `thehub-pr` | Authorized cross-program integration | Repairs now, workspace later | Its own decisions on one map (H-15) and on the layout format (H-2) |
| 7 | `mucaro-ai` | Contextual spatial capabilities, if justified | No | No need has been named yet |

The handoff's Wave 0, the audit, is this folder. Two steps of its sequence (§11), the Federation Visual Consistency Audit and the Integrated Compatibility Audit, come after the work in the other repositories and have no plan yet. CorilloFinder: excluded.

### Work that needs no ruling

These points wait for no other repository, only for the consent of their own maintainers.

| Repository | Points | Work |
|---|---|---|
| `skywatcher-pr` | K-1, K-4, K-5 | Accessibility work from the sidebar branch; the folder that the bundle leaves out; the banner |
| `ovnis-pr` | O-1, O-2, O-5 | Sidebar motion; padding on map views; a source for each position |
| `spiderweb-pr` | S-7 to S-12 | Zoom and Home; time zones; opacity and camera; bookmarks; the 500-feature limit; the banner |
| `moneysweep-pr` | M-1, M-6 | The note on the join key; records that mix two places |
| `centinelas-pr` | C-4 | The banner |
| `thehub-pr` | H-8, H-9, H-10, H-12, H-14 | The shared shell; a name with two meanings; the desktop runtime; texts |

### Decisions that touch more than one wave

| Decision | Who | What waits | Point |
|---|---|---|---|
| May `aguayluz-pr` use the spatial-first profile, which ADR 0020 proposes for three other repositories? | Hub | The merge of Wave 1. The same sentence of ADR 0020 covers `moneysweep-pr`, `centinelas-pr` and `thehub-pr`, so the answer also draws the line for Waves 4 and 6 (T2 `thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:29`) | H-1 |
| May a producer keep layouts and share links for its own domain? | Hub | The merge of Wave 1, and saved views in Waves 2 to 4 | H-2 |
| Rules and sizes for modes, saved views, docks, the free map area, focus and menus | Hub | The merge of Wave 1. Waves 2, 3, 4 and 6 would otherwise each invent their own | H-4 to H-7 |
| What does RESTRICTED allow on a route that returns a whole layer? | Hub and `spiderweb-pr` | `skywatcher-pr` in Wave 2, and Wave 3 | H-3, S-4 |
| May a change of engine, or a comparison, open a second map? | Hub, with `spiderweb-pr` | Wave 3, and step 2 of Wave 6 | H-15 |
| Who may publish a contract record? | `spiderweb-pr` | Contract records in Waves 2, 4, 5, 6 and 7 | S-2 |
| Which extent does a map open on? | `spiderweb-pr` | One step in Waves 2, 3 and 6: replacing the opening views | S-6 |
| Is design release 0.6.0 tagged? | Federation owner | The pins in Waves 2 and 4. The release candidate works meanwhile | H-11 |
| What do the undefined terms of the handoff mean: `SACI_PR`, `SW4DI`, `VEE`, `PR_PROJECT_REGISTRY` and others? | Federation owner | Waves 2, 3, 4 and 7. The handoff asks to preserve them, and nobody can show that something undefined was preserved. The four names occur in none of the eight repositories (T1, searched 2026-12-23) | None. The full list is in `ARCHITECTURE_RECONCILIATION.md`, section 8 |

### The proposed change of order

The handoff says that the final order should depend on the recovered baselines. The plan that the owner approved kept the order. The baselines suggest one change, which is the owner's to decide.

| | Order of the handoff | Proposed |
|---|---|---|
| Contract work, S-1 to S-6 | In Wave 3, after Wave 2 has built | A step of its own before Wave 2 |
| Workspace of `spiderweb-pr` | Wave 3 | Wave 3 |
| Effect | Wave 2 builds on the 1.0 contracts and changes again later | Wave 2 builds once |

Waves 2, 3, 4 and 6 all use these contracts. ADR 0020, which is proposed, already lets the other two map-led repositories follow `spiderweb-pr` (T2 `thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:31`). If the owner keeps the order, two things are still needed early: S-4 before `skywatcher-pr` builds, and S-2 before `ovnis-pr` publishes a contract record.

## Conditions for every wave

| Condition | Source |
|---|---|
| The pilot's receipts, the records of its test runs, are complete. The specification is corrected where the pilot proved it wrong. The hub has ruled on the layout profile. Repairs do not wait for this | `WORKSPACE_SPECIFICATION.md`, section 17 |
| For a wave that changes a shared spatial contract: `thehub-pr` has determined the affected set, and every affected repository has advanced or attested. The hub numbers such changes as generations. No affected repository merges while a generation is open; today it is closed | T1 `thehub-pr/registry/spatial/contract_generation.json:3-83`, `:91-92`, `:99` |
| Every change to a spatial schema, a spatial API or the meaning of geometry has an impact report, which says for each consumer whether the change touches it. The report of the pilot has to say that the generation `federation-spatial-index/1` is unchanged | T2 `spiderweb-pr/docs/FEDERATION_GIS_CAPABILITY_MATRIX_v1.md:42`; T1 `governance/federation_compatibility.json:16` |
| Waves 2, 4, 5, 6 and 7: the producer list is widened first, or the repository publishes only a workspace manifest and says that it is not a contract record | S-2 |
| A repository that publishes a contract record holds the contract files. Today only `spiderweb-pr`, `aguayluz-pr` and `skywatcher-pr` hold the nine files; the others hold none | T1, searched; M-4, O-8, C-5 |
| The workspace manifest, `gis-workspace-manifest/1.0`, is a separate document with a published field mapping to `federation-spatial-contract/1.0`. It does not claim conformity | S-1 |
| Every rule, mode, layer class and gate has one value for the repository, REQUIRED or N/A, with a reason. N/A is neither a low score nor a failure | `WORKSPACE_SPECIFICATION.md`, section 15 |
| To conform means to meet the rules and contracts. A domain variant, such as the TypeScript stack and the workbench layout of `spiderweb-pr`, stays as it is | T2 `thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:28` |
| Only `spiderweb-pr` publishes canonical geometry. A `Cell_ID`, the number of a cell in the federation's grid, is an address and never an identity | T1 `thehub-pr/registry/spatial/contract_generation.json:95-97` |
| No producer calls another while it runs, and none shares a database | T1 `thehub-pr/governance/federation_dependencies.yaml:70-71`; T2 `thehub-pr/ARCHITECTURE.md:11-14` |
| The original changes first, then its copies | T1 `skywatcher-pr/frontend/src/components/skywatcher/GisViewerControls.jsx:1-3` |
| The map is measured before it is changed, with the harness that later measures the candidate | Practice of the pilot |

## Wave 1: `aguayluz-pr`

Built on the branch `claude/optimistic-heisenberg-7dnmmn`, in one pull request.

**Two rules spoke against the start.** ADR 0020 says that this repository "needs to show a distribution, not to explore one". The GUI standard says to change the standard first and then build. The owner had the pilot built first, unmerged (T2 `thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:44`; `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:5-6`).

**Fix first.** The sidebar lost its motion when the design package moved to 0.6.0-rc.2 (H-9). The repair is the first code change on the branch, before new panels use the values of the package.

**Order of work**

| Package | Content |
|---|---|
| 1 | Performance harness and a first run on `main`, which gives the numbers for the budgets |
| 2 | The documents in this folder; requirements frozen |
| 3 | Sidebar motion; one adapter module for the design package |
| 4 | Manifest and preferences routes, impact report, route test on the frozen application (the packaged desktop build), pull request opened so that all three systems build |
| 5 | Registry, store, persistent map, camera, room rule (how much of the map stays free), local basemap |
| 6 | Rail, docks, layer manager, legend, inspector, data sources, saved views; the old cards go |
| 7 | Modes, hydrologic layers, watershed route, timeline, filters, analytics, table; registries generated from code |
| 8 | End-to-end, accessibility and negative tests; specification corrected |
| 9 | Candidate commit; measurements; offline, native and rollback drills |
| 10 | Release manifest, rollback instructions, receipts, text of the pull request |

**Before a merge, all three**

1. The hub's decision on its packet. H-1, H-2 and H-4 to H-7 concern the pilot: it uses a profile that does not name it, keeps layouts of its own, and has modes, saved views and docks that the standard does not cover.
2. The release rule of this repository: "No deployment, merge, certification or promotion until independent evidence exists for every applicable gate and unresolved material within the certified scope is zero" (T2 `docs/MASTER_GIS_LAYER_REGISTRY_V1.md:31`). The pilot's agent reviews do not count as independent, and the text of the pull request says so.
3. The owner's decision. The hub's yes is not the only condition.

**Watch for**

| Event | Effect |
|---|---|
| The parity check holds the dashboard to a list of declared capabilities. From 2027-02-02 it rejects an entry that expired on 2027-02-01 (T1 `.federation/gui-capabilities.json:3036-3042`; `scripts/check_gui_parity.py:699`) | Every pull request here fails until pull request 536, which retires the entry, is merged or the date is changed. It was open on 2026-12-23. The owner decides |
| Pull request 540 raises the map engine from 6.22 to 6.23. It was open on 2026-12-23 | If it is merged first, the terrain cases are measured again |
| Scheduled data commits land on `main` about every 15 minutes (T1 `git log`, 18:34 to 19:34 UTC on 2026-12-23) | The candidate is one frozen commit; later data commits do not belong to it |

**Risks**

| What has to hold | How sure | If it does not |
|---|---|---|
| The hub says yes to H-1 | 70 % | Nothing was merged, so nothing has to be undone |
| The frozen application serves every workspace route | 70 % | A fault on a workspace route is repaired here; any other is reported |
| The layout of an Operator, the mode that may write, survives a restart of the desktop application | 85 % | It stays in the browser's storage and is lost at the next start (H-10). For a Guest, who only reads, that is expected |
| The Linux bundle from CI starts in the build workspace | 85 % | The drills run in CI instead |
| The pinned release candidate of the design package stays usable | 85 % | One adapter module changes |
| Wetlands and streams can be drawn on a persistent map within budget | Tried with software rendering only: the 15,881 streams took 0.5 to 1.5 s, the 9,633 shapes of the wetland files 0.4 to 1.0 s (T1, own measurement, 2026-12-23: four runs on a busy machine, in windows of 1440 × 900 and 390 × 844). Not measured on a graphics processor | The layer gets a scale range, and the interface says so |

## Wave 2: `skywatcher-pr` and `ovnis-pr`

Both already ship the spatial-first layout, so this wave means meeting the specification, not a new map page.

### `skywatcher-pr`

The handoff calls it PITIRRE. That is a candidate domain model on `main`; the repository has not been renamed (T2 `skywatcher-pr/docs/architecture/ADR_PITIRRE_DOMAIN_MODEL_v0_1.md:3`, `:6`).

**Fix first**

- The bundle leaves out the folder that holds the layer catalogue (K-4).
- Do not merge the sidebar branch as it is. Move its inert page, Esc, focus return, `aria-controls` and slider guard into the layout on `main` (K-1).

**Entry conditions**

| Condition | Why |
|---|---|
| First get a ruling on what RESTRICTED allows on a whole-layer route (H-3, S-4) | The map draws RESTRICTED layers from such a route, and the tests expect it (K-3) |
| `SACI_PR` is defined | The handoff asks to preserve it; no repository names it |
| The workspace adds no satellite imagery source of its own | Access to satellite providers and their credentials belong to the hub. ADR 0006 is accepted and names this repository (T2 `thehub-pr/docs/adr/0006-skywatcher-ai-imagery-centralization.md:3`, `:6`, `:39-40`) |
| Its one map and its routes stay | Its own ADR-0004 is accepted (T2 `skywatcher-pr/docs/adr/0004-shared-map-views.md:3`, `:22-30`) |

**Order of work**

1. K-4, K-1 and K-5, now.
2. After the ruling, K-3: route, tests and map in one change.
3. Copy the reconciled contract files (S-3) and the repaired time filter (S-8). Then put the display extent into five files (K-2). That is a step of this wave, not of the pilot's pull request.
4. Modes, docks and saved views on the shared map, by the hub's rules (H-4, H-5).
5. The timeline, last: it needs the repaired time filter.

**Risk.** The application runs on React 18 and map engine 5; the pilot runs on React 19 and engine 6 (T1 `skywatcher-pr/frontend/package.json:64-65`; `dashboard/package.json:45-46`). Take over rules and tests, not files.

### `ovnis-pr`

**Fix first.** Remove the header and panel padding on map views and repair the sidebar motion (O-2, O-1).

**Entry conditions**

| Condition | Why |
|---|---|
| The ban on dashboard work is lifted or confirmed (O-3) | An agent that follows the roadmap must refuse this wave (T2 `ovnis-pr/docs/ROAD_TO_100.md:65-67`) |
| The target application is named (O-4) | Production is another application, on the hosting service Floot, recorded as drifted and not promoted (T1 `ovnis-pr/governance/lockstep/deployment_boundary.json:3-13`) |
| A decision where layouts are saved (O-7) | A test forbids every route that is not GET (T1 `ovnis-pr/tests/test_desktop_launchpad.py:31-44`) |
| S-2 and the contract files, or a workspace manifest only (O-8) | The repository is in three of the nine producer lists and holds none of the files |
| The "established loading sequence and original artwork" are pointed out | The handoff asks to preserve them. No loading sequence was found (T1, searched), only icons and splash screens of the phone application (T2 `ovnis-pr/dashboard/README.md:132-133`) |

**Order of work**

1. O-1 and O-2, now.
2. Method and precision for each position, or a visible note that positions are unverified (O-5). This comes before any count by area.
3. The display extent (O-6).
4. Modes, saved views and a timeline over the case dates.

**Risk.** In the audit of 2026-11-14, 469 of 470 cases had a position and none had a recorded source for it (T2 `ovnis-pr/docs/ROAD_TO_100.md:3`, `:34-35`). Modes, filters and totals make such points look firmer than they are.

## Wave 3: `spiderweb-pr`

### Contracts, proposed before Wave 2

| Step | Point | Why here |
|---|---|---|
| 1 | S-3: one text for version 1.0 | A new version must not grow from two texts |
| 2 | S-2: widen the producer lists | Small, and five waves need it |
| 3 | S-4: the ruling, and one mapping of the access classes | Needs the hub |
| 4 | S-1: `gis-layer-catalog/1.1` | Uses the mapping of step 3 |
| 5 | S-5: what the map-runtime contract should carry | Two workspaces show the same layer alike only with it |
| 6 | S-6: a record for the display extent | Waves 2, 3 and 6 replace their opening views with it |

Each step has an impact report, and the hub determines the affected set. Then the copies in `aguayluz-pr` and `skywatcher-pr` follow.

### Workspace

**Fix first.** S-7 to S-11, the faults in the viewer and in the query. Two repositories copy this code, so a repair here serves three.

**Entry conditions**

| Condition | Why |
|---|---|
| First get a ruling on what RESTRICTED allows on a whole-layer route (S-4) | `GET /geo/{layer}.geojson` serves whole layers |
| `SW4DI` and the "temporal invariants" are defined | The handoff asks to preserve both, and neither name occurs in `spiderweb-pr`. The nearest written rules are those for dated site images: four guardrails and four epoch classes (T1 `spiderweb-pr/spiderweb/site_timeline/models.py:17-26`, `:46-50`). The hub has five "temporal invariants" for its own time windows (T2 `thehub-pr/docs/INTELLIGENCE_UI_ARCHITECTURE_V1.md:140-146`) |
| A ruling on "one map" (H-15) | Switching between 2D and 3D destroys the map and starts a new one. Geo-SAR has two maps of its own, and the comparison of two image sets opens one more (T1 `spiderweb-pr/server/frontend/src/spatial/runtime/useSpatialRuntime.ts:121-132`; `spiderweb-pr/server/frontend/src/App.tsx:50`; `spiderweb-pr/server/frontend/src/spatial/imagery/CompareOverlay.tsx:42`). Rule 12 speaks of moving between views and does not mention a change of engine (T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:240-241`) |

**What stays.** The TypeScript stack, the workbench layout and its own build of the overlay parts. "The rules bind, not the package" (T2 `thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:28`; `thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:37`; `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:286-287`). The handoff also asks to preserve "qualified offline spatial capabilities" and names none. Two were found, and both stay: the offline packages `fedgeopack/1.0` (T1 `spiderweb-pr/federation/fedgeopack.py:1-13`) and the offline application shell (T2 `spiderweb-pr/docs/OFFLINE_APP_SHELL.md:3`).

**Order of work**

1. S-7 to S-12, now.
2. Modes and saved views in the existing workbench.
3. Linked selection between network and map, where it is technically qualified.
4. 4D qualification, against the rules about time once they are defined.

**Risk.** The repository fetches satellite scene data itself for now. Its own contract calls that an interim path until the hub takes over acquisition (T2 `spiderweb-pr/docs/contracts/SITE_IMAGERY_TIMELINE.md:21-28`). A timeline should fetch images only through `spiderweb-pr/spiderweb/site_timeline/adapters.py`, the module that is to be replaced then.

## Wave 4: `moneysweep-pr` and `centinelas-pr`

Neither has a map today, and both say so on purpose (T2 `moneysweep-pr/dashboard/README.md:12-13`; T1 `centinelas-pr/frontend/tests/runtime-receipt.spec.mjs:12-13`). The first question is whether their maintainers want one. Both move to a design release with the overlay parts first (M-3, C-3, H-11). The GUI standard starts its adoption list with these two (T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:523-524`). That is shell work and can go ahead of this wave.

### `moneysweep-pr`

**Fix first.** Municipio totals are a display grouping, not a join key (M-1). One record can mix the place of performance with the recipient's ZIP code (M-6).

**Entry conditions**

| Condition | Why |
|---|---|
| Coordinates committed for at least one layer, or only a contextual map: a map beside other content, without modes and docks (M-2) | Three layers have no geometry and three are blocked for want of coordinates (T1 `moneysweep-pr/exports/gis/layer_manifest.json:3-68`) |
| A position never comes from the centre of a municipio | `spiderweb-pr` already refuses that for concession projects (T1 `spiderweb-pr/readiness/ppp_geometry.py:21-25`) |
| `moneysweep-pr` adopts the contract files (M-4) | It is named in every contract and holds none of the files |
| `VEE` is defined | The handoff asks to preserve it; no repository names it. The Corporate Intelligence Canvas is a proposed contract without code (T2 `moneysweep-pr/docs/adr/ADR_CIC_RECURSIVE_ENTITY_CANVAS.md:5-7`) |

**Order of work**

1. M-1 and M-6, now.
2. The design release and its check together (M-3). The sidebar branch or the shared shell, in one decision (M-5).
3. The contract files (M-4).
4. A contextual map: municipio totals beside the table, with one kind of place at a time. Keep the Grid Cells view.
5. Points, only once coordinates are committed.

**Risk.** Readers can take a municipio total for the place of a project. It is a sum over records, and one record can mix two places (M-6).

### `centinelas-pr`

**Fix first.** Without a municipio for live signals there is nothing to draw (C-2).

**Entry conditions**

| Condition | Why |
|---|---|
| Someone resolves a municipio for live signals (C-2) | It was empty in all 93 rows on 2026-12-23 |
| The CI check that forbids maps is changed on purpose, in the same pull request as the map (C-1) | The quick way past it is to weaken it |
| The owner of project and site registries is settled | Three ownership proposals are not accepted (T2 `thehub-pr/docs/adr/0013-landfill-registry-ownership-proposal.md:3`; `thehub-pr/docs/adr/0018-moneysweep-financial-intelligence-domain-boundaries-proposal.md:3`; `thehub-pr/docs/adr/0019-infrastructure-obsolescence-registry-ownership-proposal.md:3`). `PR_PROJECT_REGISTRY`, which the handoff gives to this repository, occurs in none of the eight repositories |
| S-2 and the contract files, or a workspace manifest only (C-5) | The repository is in no producer list and holds none of the files |

**Order of work**

1. C-4, now.
2. Decide the sidebar branch together with shell adoption (C-3).
3. C-2, then C-1, then a contextual map beside the signal list. It draws shapes from the geometry authority and makes none.

**Risk.** The application is on design release 0.3.0 and Tailwind 3. The shared shell moves both at once (T1 `centinelas-pr/frontend/package.json:22`, `:56`; T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:52-54`).

## Wave 5: Transparencia Electoral and CatalogoDigital

NOT AUDITED: owner authorization required.

## Wave 6: `thehub-pr`

**Fix first.** H-8, H-9, H-10, H-12 and H-14.

**Entry conditions**

| Condition | Why |
|---|---|
| The hub settles which of its own views are spatial-first | ADR 0020 says that its maps "illustrate data and stay embedded" (T2 `thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:29`) |
| The hub settles the federation format for layouts and shared state | Rows FDX-053, 054, 057 and 066 of its own manifest are deferred (H-2) |
| Exports remain its only source of producer data | Its spatial API says "No producer is called at runtime" (T1 `thehub-pr/server/backend/spatial_api.py:7-8`). The handoff wants every producer to work without the hub |
| S-2 and the contract files, or a workspace manifest only | The hub is in no producer list and holds none of the files |

**Order of work**

1. The repairs above.
2. Decide which of six places that start a map or globe of their own join one map (T1): `thehub-pr/server/frontend/src/gis/renderers/MapLibreRenderer.jsx:82`, `thehub-pr/server/frontend/src/components/shared/MapLibrePointMap.jsx:87`, `thehub-pr/server/frontend/src/components/gis/PropertyMapCanvas.jsx:102`, `thehub-pr/server/frontend/src/gis/renderers/CesiumRenderer.jsx:91`, `thehub-pr/server/frontend/src/components/gis/DigitalTwinPerspective.jsx:90`, `thehub-pr/server/frontend/src/sky/exclusion/domeRenderer.js:125`.
3. Build the shared state on the list that exists: 13 settings that must be equal in every renderer (T1 `thehub-pr/server/frontend/src/gis/contracts.js:14-28`).
4. Replace four extents written by hand once the display extent exists (H-13, S-6).
5. Publish the federation format for layouts and links. The pilot's own, `aguayluz.gis-workspace-preferences/1.0` and links that start with `v1.`, are replaced then and not before.

**Risk.** The hub and `spiderweb-pr` run different engine versions: MapLibre 6.6.0 against 6.22, Cesium 1.144.0 against 1.148.1 (T1 `thehub-pr/server/frontend/package.json:35`, `:43`; `spiderweb-pr/server/frontend/package.json:30-31`). The same layer can look different in both.

## Wave 7: `mucaro-ai`

Adjacent, not a federation member: its own code records its membership as PROVISIONAL (T1 `mucaro-ai/backend/app/intelligence_plane.py:8`). No packet goes there.

| Condition | Why |
|---|---|
| A need that a map would meet is named | Today a tool inspects a GeoJSON file, and the result is a sketch labelled "Not a map" (T1 `mucaro-ai/backend/app/tools.py:163-170`; `mucaro-ai/frontend/src/components/results/ToolResult.jsx:85`) |
| The view is contextual and stays inside the conversation | The product is "conversation-first"; a GIS workspace is allowed "where complexity requires" it (T2 `mucaro-ai/docs/release/MUCARO_RELEASE_ENGINEERING_CONTRACT_V1.md:31`, `:46-47`) |
| The map brings its own tiles and shapes | Its pages may load nothing from outside (T1 `mucaro-ai/frontend/index.html:11`; `mucaro-ai/backend/app/http_guards.py:16-22`) |
| It works without the federation | T2 `mucaro-ai/docs/INTELLIGENCE_PLANE_GAP_MODEL.md:83-84` |
| "Companion lifecycle, orbit and startup choreography" are pointed out | The handoff asks to preserve them. Nothing by these names was found (T1, searched) |

No order of work is proposed until the first condition is met.

## Dependency matrix

Read a row as "this repository needs something from".

- **B** build: a package, tool, template or source, fetched when the application is built, or by a CI job.
- **C** copy: a file or a data package copied into the repository.
- **G** grid: a pinned reference to grid v2, without geometry.
- **D** data: an export or a signal that a CI job or an operator hands over. A receipt for a handoff is not counted.
- A dash means that nothing was found.

| Needs from: | `thehub-pr` | `spiderweb-pr` | `centinelas-pr` | `moneysweep-pr` | Another producer |
|---|---|---|---|---|---|
| `aguayluz-pr` | B, C | C, G | D | – | `skywatcher-pr`: B, C |
| `centinelas-pr` | B, C | C, G | | – | – |
| `moneysweep-pr` | B, C | C, G | D | | – |
| `ovnis-pr` | B, C | C, G | D | – | – |
| `skywatcher-pr` | B, C | C, G | D | – | – |
| `spiderweb-pr` | B, C | | D | C, D | `aguayluz-pr`: B, C |
| `thehub-pr` | | B, C, G, D | B, C, D | B, C, D | The other three: B, C, D |
| `mucaro-ai` | – | – | – | – | – |

**While an application runs: nothing found, in any cell.** A package is fetched at build time and then runs as part of the application; a copy is read as a local file. Copies whose original nobody recorded are in the second list below and not in this table.

How this was read, on 2026-12-23, in all eight repositories: files with equal content, recorded origins and pins, checkouts and downloads of a sibling in CI, addresses of another application in code and settings, paths into a neighbouring checkout.

### Built or checked with (B)

Commits are shortened to seven characters. All evidence is T1.

| What | Pins | Evidence |
|---|---|---|
| Design package `@pr-federation/react` | 0.6.0-rc.2 in `aguayluz-pr`, `ovnis-pr`, `skywatcher-pr`; 0.4.1 in `moneysweep-pr`; 0.3.0 in `centinelas-pr`; none in `spiderweb-pr` | `dashboard/package.json:24`; `ovnis-pr/dashboard/package.json:23`; `skywatcher-pr/frontend/package.json:22`; `moneysweep-pr/dashboard/package.json:29`; `centinelas-pr/frontend/package.json:22`; `spiderweb-pr/docs/design-system-usage.json:4` |
| Desktop runtime `prii-desktop` | `92d91b4` in five; `dc79dc0` in `spiderweb-pr` | `requirements-desktop.txt:5`; `centinelas-pr/requirements-desktop.txt:5`; `moneysweep-pr/requirements-desktop.txt:5`; `ovnis-pr/requirements-desktop.txt:5`; `skywatcher-pr/requirements-desktop.txt:5`; `spiderweb-pr/requirements-desktop.txt:11` |
| `prii-export-utils` | `7b9759f` in `aguayluz-pr`; `0f62e4b` in the other five | `pyproject.toml:40`; `centinelas-pr/pyproject.toml:28`; `moneysweep-pr/requirements.txt:20`; `ovnis-pr/requirements.txt:10`; `skywatcher-pr/pyproject.toml:89`; `spiderweb-pr/pyproject.toml:31` |
| `prii-maintenance` | `f2b8176` in all six | `pyproject.toml:39`; `centinelas-pr/pyproject.toml:27`; `moneysweep-pr/requirements.txt:21`; `ovnis-pr/requirements.txt:9`; `skywatcher-pr/pyproject.toml:88`; `spiderweb-pr/pyproject.toml:30` |
| `prii-doctor` | `f2d5a0a`, `aguayluz-pr` only | `pyproject.toml:41` |
| Check of the rendered templates | `5df5190` in `aguayluz-pr`, `ovnis-pr`, `spiderweb-pr`; `3c9e6fc` in `centinelas-pr`, `moneysweep-pr`; `ef0045c` in `skywatcher-pr` | `.github/workflows/template-drift.yml:18`; `ovnis-pr/.github/workflows/template-drift.yml:18`; `spiderweb-pr/.github/workflows/template-drift.yml:18`; `centinelas-pr/.github/workflows/template-drift.yml:18`; `moneysweep-pr/.github/workflows/template-drift.yml:18`; `skywatcher-pr/.github/workflows/template-drift.yml:18` |
| Tools of the desktop build | `f248a38` in `aguayluz-pr`; `655f0d1` in `centinelas-pr` and `skywatcher-pr`; `f2b8176` in `ovnis-pr`; `e333e57` in `spiderweb-pr`; no such pin in `moneysweep-pr` | `.github/workflows/desktop-build.yml:36`; `centinelas-pr/.github/workflows/desktop-build.yml:34`; `skywatcher-pr/.github/workflows/desktop-build.yml:36`; `ovnis-pr/.github/workflows/desktop-build.yml:32`; `spiderweb-pr/.github/workflows/desktop-build.yml:37` |
| Clone of the hub without a pin | Four CI jobs in `aguayluz-pr`, two in `centinelas-pr`. Nothing was found that reads the clone; the packages have pins of their own | `.github/workflows/drought-operations-live.yml:31`; `.github/workflows/laguna-cartagena-field-packet.yml:34`; `.github/workflows/laguna-cartagena-live-probe.yml:34`; `.github/workflows/neon-live-smoke.yml:33`; `centinelas-pr/.github/workflows/dispatch-signals.yml:50`; `centinelas-pr/.github/workflows/maintenance.yml:37` |
| Checks in the hub's CI | The general job takes all six producers at pinned commits and compares audit claims and grid pins. More workflows check out some or all of them. Two of these take the newest commit: the test of a new design package, and the check of the rendered templates | `thehub-pr/.github/workflows/ci.yml:133`, `:141-156`; `thehub-pr/.github/workflows/federation-design-consumer-matrix.yml:104-105`; `thehub-pr/.github/workflows/federation-template-sync.yml:50`, `:67-71` |
| Grid v2 test with river gauges | `spiderweb-pr` checks out `aguayluz-pr` at `459c077` | `spiderweb-pr/.github/workflows/pr-grid-v2-certification.yml:292`, `:299-304` |

### Copied files and the grid (C, G)

"Equal" means equal byte for byte on 2026-12-23 (T1, compared). Two kinds of file from the hub are in every producer and are not listed: files rendered from its templates, and the administration contract (T1 `.federation/admin-boundary.json`; `thehub-pr/schemas/admin-boundary-consumer.schema.json:11`). Small shared files, such as page components and start scripts, are not listed either.

| What | Original | Copies in | State | Evidence of the origin |
|---|---|---|---|---|
| Three `gis-*` contracts, map-runtime contract | `spiderweb-pr` | `aguayluz-pr`, `skywatcher-pr` | Equal | T2 `docs/GIS_VIEWER_API.md:8-21` |
| Layer, feature, impact, geopack and manifest contracts | `spiderweb-pr` | The same two | The copies equal each other, not the original. In the layer and feature contracts the content differs (S-3) | T2 `spiderweb-pr/docs/GIS_VIEWER_API.md:10-11` |
| Query module, API routes, viewer; distance and geopack code | `spiderweb-pr` | The same two | Query module and routes differ in one import line at most. The viewer is translated to JavaScript. Distance and geopack code is written differently and gave equal results (T1, run on 2026-12-23) | T1 `skywatcher-pr/frontend/src/components/skywatcher/GisViewerControls.jsx:1-3`. T2 `docs/GIS_VIEWER_API.md:19-21` |
| Join rules | Not recorded; the hub's text is the fullest | The hub and all six producers | Three texts. The shortest, in `aguayluz-pr`, `centinelas-pr` and `skywatcher-pr`, lacks the section with the promotion rule (H-14) | T2 `thehub-pr/docs/SPATIAL_OVERLAY_JOIN_RULES.md:1-55`; `docs/SPATIAL_OVERLAY_JOIN_RULES.md:1-13` |
| Cell-binding contract v0.2; index of grid v1 | `spiderweb-pr` | All six others, the hub among them | Equal | T1 `federation/spatial/grid_manifest.json:23`; `federation/spatial/geometry_manifest.json:8`, `:11` |
| Grid v2, 2.0.0-rc1 | `spiderweb-pr` | All six others | A reference only; no geometry is copied | T1 `thehub-pr/registry/spatial/v2/consumer_pin_denominator.json:3-7`, `:12`, `:45-48`; `federation/spatial/pr_grid_geographic_v2.pin.json:24-27` |
| Natural-features gazetteer | `spiderweb-pr` | `aguayluz-pr`, `centinelas-pr`, `ovnis-pr`, `skywatcher-pr` | Three equal their slice. `skywatcher-pr` has the same 991 records with other fields | T2 `spiderweb-pr/docs/NATURAL_FEATURES_CONTRACT.md:41-50` |
| Rules for road numbers | `spiderweb-pr` | `ovnis-pr`, `skywatcher-pr` | Pinned to `c24b38d`, with a checksum | T1 `ovnis-pr/federation/roads/pr_route_ref.pin.json:4-6`; `skywatcher-pr/federation/roads/pr_route_ref.pin.json:4-6` |
| Flood-document contract | `spiderweb-pr` | `aguayluz-pr` | Equal; the loader checks checksum and producer commit | T1 `data/jp_flood_documents_producer_contract.json:12`; `scripts/ingest_jp_flood_documents.py:45-59` |
| Vocabularies, imagery package | `spiderweb-pr`, as far as recorded | `skywatcher-pr` | 23 files equal | T1 `skywatcher-pr/federation.json:31`, for its airspace code in general. T2 `skywatcher-pr/imagery/README.md:29`, for the imagery package. Neither names each file |
| Export manifest contract; epistemic-state contract | `thehub-pr` | All six producers; all but `centinelas-pr` and `moneysweep-pr` | Equal | T1 `centinelas-pr/tests/test_federation_contract_compat.py:6` |
| Cell-profile code for grid v2 | `thehub-pr` | All but `spiderweb-pr` | Equal; a test holds the checksum | T1 `tests/test_pr_grid_v2_profile_template_authority.py:9-12` |
| Ionosphere package | `skywatcher-pr` | `aguayluz-pr` | Frozen, with a checksum. A CI job also runs the producer at a pinned commit; pull request 536 removes that job | T1 `data-sources/ionosphere/pitirre_manifest.json:3-9`; `.github/workflows/ionosphere-exact-candidate.yml:140-141`; GitHub, 2026-12-23 |
| List of landfill sites | `aguayluz-pr` | `spiderweb-pr` | Copied with its commit and checksums | T1 `spiderweb-pr/configs/site_lists/vertedero_lmop_2024-09_sites.provenance.json:3-14` |
| Example finance package for tests | `moneysweep-pr` | `spiderweb-pr` | Equal | T1 `spiderweb-pr/tests/fixtures/moneysweep_v1_2/manifest.json:5-9` |
| Program icons | Each producer | `thehub-pr` | Equal, six of six | T1 `thehub-pr/tools/build_program_icons.py:302-320` |
| Records of how the design package is used | Each producer | `thehub-pr` | Equal, except that of `spiderweb-pr` | T2 `thehub-pr/docs/FEDERATION_DESIGN_SYSTEM_PARITY_AUDIT.md:8` |
| Two leaderboard packages | `moneysweep-pr` | `thehub-pr` | Equal | T1 `thehub-pr/server/backend/moneysweep_leaderboards.py:22`; `thehub-pr/server/backend/moneysweep_asg_leaderboards.py:23` |
| Municipio shapes; pin panel | Not recorded | Shapes: `aguayluz-pr`, `ovnis-pr`, `skywatcher-pr`, `thehub-pr`. Panel: the first three | Equal | None found |

### Data (D)

| What | From, to | How | Evidence |
|---|---|---|---|
| Export packages | Six producers to `thehub-pr` | Required. The hub fetches the committed packages when its ingest runs | T1 `thehub-pr/governance/federation_dependencies.yaml:26-55`; `thehub-pr/.github/workflows/federation-ingest.yml:5-12` |
| Signals | `centinelas-pr` to `moneysweep-pr`, `aguayluz-pr`, `ovnis-pr` | A person starts the CI job; dry run unless confirmed | T1 `centinelas-pr/.github/workflows/dispatch-signals.yml:3-10`; `centinelas-pr/.github/workflows/dispatch-signals-aguayluz.yml:3-14`; `centinelas-pr/.github/workflows/dispatch-signals-ovnis.yml:3-13` |
| Handoffs | `centinelas-pr` to `spiderweb-pr`, `aguayluz-pr`, `moneysweep-pr`, `skywatcher-pr` | CI event; all but `aguayluz-pr` send a receipt back | T1 `centinelas-pr/src/centinelas/route/dispatch.py:30-32`; receipts `moneysweep-pr/.github/workflows/centinelas-handoff.yml:50`, `skywatcher-pr/.github/workflows/centinelas-handoff.yml:51`, `spiderweb-pr/.github/workflows/centinelas-handoff.yml:63`, `centinelas-pr/.github/workflows/handoff-ack.yml:4`. T2 `thehub-pr/docs/FEDERATION_STATUS.md:213-215` |
| Finance bundle; concession projects | `moneysweep-pr` to `spiderweb-pr` | Optional. An operator names the package | T1 `thehub-pr/governance/federation_dependencies.yaml:61-65`; `spiderweb-pr/readiness/ppp_geometry.py:9-14` |

### What follows

- **A change of a contract or token does not spread by itself.** Each wave plans the step "take over the new version" and notes the commit that it was taken from.
- **Copies drift unseen.** No check was found that compares a copied spatial contract with its original. Two contracts (S-3) and the join rules (H-14) have drifted.
- **One link is still described and no longer exists.** `skywatcher-pr` exports flight records for `spiderweb-pr`, which has removed the reader; a test keeps it out (T1 `skywatcher-pr/schemas/spiderweb_bridge.schema.json:5`; `spiderweb-pr/tests/test_fr24_boundary.py:163-165`. T2 `spiderweb-pr/docs/FR24_EXECUTABLE_RETIREMENT.md:17-19`). The matrix leaves it out.
- **The hub's dependency record is incomplete.** It lists eight data flows and fails undeclared ones. Four flows from `centinelas-pr` are missing, which its own register already records (T2 `thehub-pr/docs/governance/ROAD_TO_100_CONTRADICTION_REGISTER.md:28`). Packages and copies are not listed either (H-14).
- **The pilot adds no line to this matrix.** Its manifest, preferences and watershed routes are repository-local.

## Found on the way, not opened

None of these belongs to the pilot. They are listed so that they are not lost. All are in `aguayluz-pr` unless the line says otherwise.

| Finding | Evidence |
|---|---|
| One macOS entry in the desktop build, so there is no separate build for Intel Macs | T1 `.github/workflows/desktop-build.yml:33` |
| The incident ledger is written into the application's own folder, not into the user workspace | T1 `server/backend/monitoring_incident_ledger.py:11` |
| The package finds `config/` and `schemas/` relative to its own source file, which is one folder too high in the packaged app. `/cave-karst/summary` answers 500 there, `/hydromet/sources` lists no source, and `/environmental-exposure/*`, `/hydromet/river-rise` and `/water-use/estimates` fail or miss parts. The map's own routes are not affected | T1 `src/aguayluz/__init__.py:12-14`; the first two asked on 2026-12-24 of the Linux app that CI built for pull request 539, the others of a build from this branch |
| 284 of the monitoring sites belong to an organisation called `DEMOTEST_WQX` in the Water Quality Portal. They repeat sites of the USGS | T1 `data/utility_assets.jsonl`, counted on 2026-12-24 |
| PRASA did not publish the layer that gives the tanks, pump stations, plants, intakes and 260 wells of PRASA their positions. The ArcGIS item belongs to the account `HorneAdmin` of HORNE LLP, dates from 2020-05-27, is open to everyone, names no licence, and says only "PRASA facilities in PR obtained May 2020". Several files of this repository say that PRASA published it, among them the unsent information request, which builds its answer to a security objection on that (`:19`, `:54`, `:86`). The USGS says of its own 2020 data on the plants and wells of PRASA, positions included, that they "are not publicly available owing to restrictions (sensitivity concern)". The page `/hydro-inventory` shows the positions today. The pilot draws them and marks the six layers `SENSITIVE` until the owner decides | T1 ArcGIS Online, item `c189dd9e74c54981afcac8f923b10f35` and organisation `RdbQZfEkeO8qG89L`, read on 2026-12-24. T1 `config/hydro_inventory_sources.v1.json:185-189`. T2 `docs/PRASA_PRODUCTION_OSINT_LEDGER_2026-11-14.md:67-71`, `docs/prasa_production/solicitud_inventario_instalaciones_v0.1.md` |
| Nothing writes the data file of the single-file export, so an export has no data | T1 `dashboard/src/lib/api.js:4-9`; `dashboard/package.json:9`. T2 `docs/MATURITY_AUDIT.md:53`, `:120` |
| The GIS catalogue has nine layers and none of the hydrologic ones | T1 `config/gis_layer_catalog.yaml:20-120` |
| No route serves the 991 natural features; only a test reads the file | T1 `tests/test_schemas.py:267-273` |
| No code reads `config/water_monitoring_layers.json` | T1, searched |
| The spatial certification can pass without cause. Issue 231 is open; the repair in pull request 232 was closed without a merge | T1 GitHub, 2026-12-23 |
| Two audits are out of date. One says that this repository has no frontend, the other still names React 18 | T2 `AUDIT.md:29`; `docs/GUI_AUDIT.md:3-4`. T1 `dashboard/package.json:9`, `:46` |
| The asset file and the hydrologic inventory both hold reservoirs and intakes | T2 `docs/HYDRO_FEATURE_INVENTORY.md:54`; T1 `src/aguayluz/hydro_inventory.py:536-539`, `:559-562` |
| 49 of the 50 service events with the type `service_interruption` are earthquakes. The vocabulary for events has no value for one. The same 49 are hazard alerts as well, with the same `source_ref`. The pilot names them earthquakes and leaves the records as they are | T1 `data/service_events.jsonl` and `data/alert_events.jsonl`, counted on 2026-12-23; `schemas/service_event.schema.json:19`; `src/aguayluz/alert_promotion/seismic.py:3-7` |
| The rows of outdoor conditions have no page in this dashboard. The rule that left them to the hub is gone since ADR 0014 | T2 `docs/OUTDOOR_CONDITIONS.md:5-8`; `thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:23` |
| Messages at the edge of the page never go away by themselves | T1 `dashboard/src/components/ui/use-toast.jsx:4-5`, `:23-37`, `:63-74`: a message is removed only after someone closes it. Read in the code |
| Seven of the eight draft alerts are placeholders: their ids end in `_seed` | T1 `data/alert_events.jsonl`, counted on 2026-12-23 |
| The handoff wants the work stored in "the authorized Droplet workspace", a remote machine. None can be reached from here, so the work is on the branch | Handoff, §13 |

## Not verified

- Whether branch protection makes the map check in `centinelas-pr` required for a merge.
- K-4 was read in the code; no frozen build of `skywatcher-pr` was run.
- No native window was opened on any system. That Linux falls back to the browser when no toolkit is installed was read in the code (H-10).
- The desktop runtime at `dc79dc0`, which `spiderweb-pr` pins. At `92d91b4`, which the other five pin, it was compared with the hub's commit above: only the function that finds the application's data folder differs.
- How fast the map draws on a real graphics processor.
- Which processor the macOS build produces.
- The checksums of the copied landfill list were not computed again.
- The state of open pull requests in the sibling repositories.
