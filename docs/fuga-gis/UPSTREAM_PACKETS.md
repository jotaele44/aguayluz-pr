# Upstream packets

**PROPOSAL. Not accepted by the federation. Written for the AguaYLuz-PR pilot; nothing here changes another repository.**

2026-12-23. "FUGA" is a provisional name. The packets have not been sent; sending them is the owner's step.

| Repository | Commit that the line numbers refer to | Read |
|---|---|---|
| `aguayluz-pr` | `d5120e9f187c5cf0aa19b73721002bd7dec219c1` | 2026-12-23 |
| `centinelas-pr` | `9962e49faa3a638241d6e25ffc2907e0b778b82d` | 2026-12-23 |
| `moneysweep-pr` | `b3adf977fd7f5d6ee5894599c4ca6788fa86d3d1` | 2026-12-23 |
| `ovnis-pr` | `d3aea63aadb3a5796f61d53250885a15e69c0c5d` | 2026-12-23 |
| `skywatcher-pr` | `5329744429e5748b628503062ce2a5e7202bca37` | 2026-12-23 |
| `spiderweb-pr` | `545288af06321c0dfdd495ac6108c12618e9214f` | 2026-12-23 |
| `thehub-pr` | `31bfa2c57b850a63b58ac0eba94c647af8e84fc4` | 2026-12-23 |

T1 marks code, data files, CI records and measurements. T2 marks documents. Percentages are judgements. A branch that is not merged is named with its own commit. The handoff is the owner's request for this work.

"Meanwhile" says what the pilot is specified to do. Its code is still being written; its receipts, the records of its test runs, will say what holds. `WORKSPACE_SPECIFICATION.md` and `MIGRATION_VECTORS.md` lie beside this file in `aguayluz-pr`.

## What holds something up

Each packet below can be sent alone, together with everything above this heading. The points in this table come first, because other work waits for them. A contract record is a record that has to pass one of the nine spatial schemas of `spiderweb-pr`.

| Point | Question | Holds up | Who decides |
|---|---|---|---|
| [H-1](#h-1-may-aguayluz-pr-use-the-spatial-first-profile) | May `aguayluz-pr` use the spatial-first profile? | Merge of the pilot | Hub |
| [H-2](#h-2-may-a-producer-keep-layouts-and-share-links-for-its-own-domain) | May a producer keep layouts and share links for its own domain? | Merge of the pilot | Hub |
| [H-4](#h-4-rules-for-mode-saved-view-dock-room-and-registry) to [H-7](#h-7-where-a-menu-opened-from-a-blurred-panel-is-drawn) | Add the rules and sizes that the standard does not have yet | Merge of the pilot | Hub |
| [H-3](#h-3-what-does-restricted-allow-on-a-route-that-returns-a-whole-layer), [S-4](#s-4-what-restricted-allows) | What does RESTRICTED allow on a route that returns a whole layer? | Waves 2 and 3 | Hub and `spiderweb-pr` together |
| [H-15](#h-15-what-does-one-map-allow) | May a change of engine, or a comparison, open a second map? | Waves 3 and 6 | Hub, with `spiderweb-pr` |
| [S-2](#s-2-widen-the-producer-lists) | Widen the producer lists in the spatial contracts | Contract records in Waves 2, 4, 5, 6 and 7 | `spiderweb-pr` |
| [H-11](#h-11-tag-design-release-060) | Tag design release 0.6.0 | Waves 2 and 4 | Federation owner |
| [O-3](#o-3-the-roadmap-forbids-the-work-that-wave-2-asks-for), [O-4](#o-4-decide-which-application-is-the-target) | Lift the ban on dashboard work and name the target application | Wave 2 in `ovnis-pr` | `ovnis-pr` |
| [C-1](#c-1-a-ci-check-forbids-every-map), [C-2](#c-2-no-live-signal-has-a-municipio) | A CI check fails on any map surface, and no live signal has a municipio | Wave 4 in `centinelas-pr` | `centinelas-pr` |
| [M-2](#m-2-coordinates-for-one-layer-or-a-contextual-map-only) | No layer has coordinates | Wave 4 in `moneysweep-pr` | `moneysweep-pr` |

No packet goes to `mucaro-ai`: it is adjacent, not a federation member. Transparencia Electoral and CatalogoDigital: NOT AUDITED: owner authorization required. CorilloFinder: excluded.

---

## Packet for thehub-pr

The AguaYLuz-PR pilot turns the map page of `aguayluz-pr` into a workspace with modes, docks and saved views. It follows two sections of `thehub-pr/docs/FEDERATION_GUI_STANDARD.md`, called "the standard" here: §4.1, the spatial-first profile for a view whose subject is the map, and §4.2, the glass sidebar. The standard does not name `aguayluz-pr` for that profile and is silent on some of the parts. It also says to change the standard first and then build (T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:5-6`). The owner had the pilot built first; it stays unmerged until the hub has decided.

The merge waits for H-1, H-2 and H-4 to H-7; the other points do not hold it up. H-1 to H-3 ask for a ruling. H-4 to H-7 add rules and tokens, the named sizes of the design package. H-8 to H-11 repair code and close a release. H-12 to H-14 correct texts and values. H-15 asks for one more ruling, which Waves 3 and 6 need.

### Rulings

#### H-1. May `aguayluz-pr` use the spatial-first profile?

- **Now.** ADR 0020 is proposed, not accepted. It names three repositories. `aguayluz-pr`, `moneysweep-pr`, `centinelas-pr` and `thehub-pr` "are not required to; their maps illustrate data and stay embedded". It rejects making every GUI spatial-first: "most federation pages are tables and charts, and `aguayluz-pr` needs to show a distribution, not to explore one." An unmerged layout proposal for seven projects points the same way: "preserve status/monitoring/map domain layout".
- **Change.** Settle both texts at once. Add to decision 2: "`aguayluz-pr` may use the spatial-first profile for its map view. Its other views stay data-first." Add the repository to the scope line and to the list in §4.1. If the answer is no, say so in the same places.
- **Why.** "Not required" can mean "may" or "should not". The map page already is a full-window backdrop in the code of `aguayluz-pr`, so the question is open in shipped code, not only here.
- **Meanwhile.** The pilot is built to rules 1 to 13 and §4.2 and stays unmerged. How sure that the answer is yes: 70 %.
- **Decides.** Hub maintainers. A yes is not the only condition for a merge: the release rule of `aguayluz-pr` also asks for independent evidence for every applicable gate, and the pilot's agent reviews do not count as independent.
- **Evidence.** T2 `thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:3`, `:6`, `:29`, `:44`; `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:190-193`; `docs/MASTER_GIS_LAYER_REGISTRY_V1.md:31`. T1 `dashboard/src/components/layout/DashboardLayout.jsx:17-19`; branch `feature/layout-governance-v1` at `afaa2c0e27197a74894db68c759d9f5da81ef8e1`, `thehub-pr/federation-layout/v1/seven-project-design-candidate.json:122` (`:4` authorises nothing).

#### H-2. May a producer keep layouts and share links for its own domain?

- **Now.** ADR 0014 makes a producer GUI complete for its own domain and keeps cross-producer views in the hub. The hub's extension manifest gives ten capabilities that a map workspace touches to the hub or to `spiderweb-pr`:

| Row | Capability | `canonical_repo` | `delivery_state` | Line |
|---|---|---|---|---|
| FDX-022 | Layer provenance inspector | `spiderweb-pr` | IMPLEMENTED_RUN_2 | `thehub-pr/federation/twin/FEDERATION_TWIN_DERIVED_EXTENSION_MANIFEST_V1.json:329` |
| FDX-023 | Historical map/time slider | `spiderweb-pr` | IMPLEMENTED_RUN_2 | `:344` |
| FDX-026 | Geometry confidence classes | `spiderweb-pr` | PARTIAL_THIS_RUN | `:389` |
| FDX-027 | Spatial uncertainty visualization | `spiderweb-pr` | PARTIAL_RUN_2 | `:404` |
| FDX-031 | Map ↔ 3D linked selection | `spiderweb-pr` | IMPLEMENTED_RUN_2 | `:466` |
| FDX-053 | Workspace layouts | `thehub-pr` | DEFERRED | `:799` |
| FDX-054 | Panel detach/fullscreen | `thehub-pr` | DEFERRED | `:814` |
| FDX-056 | Deep linking | `thehub-pr` | PARTIAL_THIS_RUN | `:844` |
| FDX-057 | Shareable research state | `thehub-pr` | DEFERRED | `:859` |
| FDX-066 | Offline/degraded mode | `thehub-pr` | DEFERRED | `:997` |

- **Change.** Confirm in one sentence: "A producer may keep layouts, saved views and share links for its own domain. The federation format for them stays with the hub."
- **Why.** Without it, a producer's layout file can be read as a second version of FDX-053.
- **Meanwhile.** The pilot claims none of the ten. Its saved layout is `aguayluz.gis-workspace-preferences/1.0` and its share links start with `v1.`: names and versions of their own, so that a hub format can replace them later. It builds no panel detach.
- **Decides.** Hub maintainers.
- **Evidence.** T2 `thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:23`. T1 the lines in the table.

#### H-3. What does RESTRICTED allow on a route that returns a whole layer?

- **Now.** Two rules disagree.
  - The catalogue contract: "RESTRICTED and OBSERVE_ONLY layers may be viewed, identified and queried, but GET /gis/export refuses them."
  - The hub's frozen access contract: "the same access decision governs search, map, export, document viewer, and model context".

  Two routes return whole layers without an access check, as the first rule allows: `GET /api/gis/layers/{layer_id}.geojson` in `skywatcher-pr`, for four of its five RESTRICTED layers (the fifth is blocked), and `GET /geo/{layer}.geojson` in `spiderweb-pr`. This is a question, not a fault report: the tests of `skywatcher-pr` expect the answer and its map draws from the route.
- **Change.** First, one ruling, written into both contracts. Second, one mapping of the three access vocabularies:

| Proposed reading | Layer schema `access_class` | Catalogue `access_default` | Hub `level` |
|---|---|---|---|
| Public; may be exported | PUBLIC | PUBLIC | PUBLIC |
| Not public; no export | AUTHENTICATED | no equal value | INTERNAL |
| Not public; no export; on a map only as the open ruling says | RESTRICTED, ADMIN | RESTRICTED, OBSERVE_ONLY | RESTRICTED, SENSITIVE_LOCATION, LEGAL_HOLD |
| Never returned | no equal value | no equal value | QUARANTINED, TEST_ONLY |
| Empty, missing or unknown: not public, no export | missing | empty | missing |

- **Why.** A whole layer sent as GeoJSON is an export in all but name. Waves 2 and 3 build on these two routes.
- **Meanwhile.** Not affected: every layer in the pilot's GIS catalogue is PUBLIC. The pilot treats an empty or unknown class as not public and not exportable, and a layer without a catalogue entry as not exportable.
- **Decides.** Hub maintainers and the maintainers of `spiderweb-pr`, together. Point S-4 of the packet for `spiderweb-pr` asks the same question.
- **Evidence.** T1 `spiderweb-pr/schemas/gis_layer_catalog_v1.schema.json:68`, `:107-110`; `thehub-pr/schemas/contracts/access_classification.v1.schema.json:12`, `:16`, `:18-19`; `spiderweb-pr/schemas/federation_spatial_layer_v1.schema.json:17`; `skywatcher-pr/server/backend/gis_wiring.py:331-339`; `skywatcher-pr/tests/test_track_import_api.py:109`, `:140`, `:150`; `skywatcher-pr/frontend/src/components/skywatcher/PuertoRicoMapShell.jsx:156-161`; `spiderweb-pr/server/backend/main.py:491-502`; `config/gis_layer_catalog.yaml:17`. T2 `skywatcher-pr/docs/GIS_VIEWER_API.md:33-45`.

### Rules and tokens to add

#### H-4. Rules for mode, saved view, dock, room and registry

- **Now.** §4.1 has thirteen rules for the map, its overlays and its persistence. It has none for a thematic mode, a saved view or a dock, none for how much map must stay free, and rule 11 registers tools and layers only.
- **Change.** Add to §4.1:

| Proposed rule | Text |
|---|---|
| Mode | A mode is a registered set of layers, filters and suggested panels for one question. Changing the mode neither moves the camera nor creates a map. What a person changed in a mode is kept for that mode. |
| Saved view | A saved view holds the mode, the layers with their settings, the basemap, the camera, the filters and the time. Restoring it also hides every layer that it does not list. |
| Dock | A panel docks left, right or at the bottom. It is resized by dragging and by keyboard, between published limits, and its size is remembered. |
| Room | Opening an overlay never leaves less free map than the published minimum. Another overlay closes first. |
| Registry | Modes are registered in the same place as tools and layers. Map, legend, table and charts use the same registry and the same filter. |

- **Why.** Every later wave needs these five. Without them each repository invents its own, which is what ADR 0020 set out to stop.
- **Meanwhile.** The pilot states them in `WORKSPACE_SPECIFICATION.md` as rules of its own and tests them.
- **Decides.** Hub maintainers.
- **Evidence.** T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:200-243`, `:235-236`; `thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:45`.

#### H-5. Tokens for docks, the sheet and the free map area

- **Now.** The published tokens cover the panel, the rail, the gap, the inspector and the sidebar. They do not cover the four sizes below. The standard says that a missing token is added, released and then used, and "is not defined locally 'for now'".

| Token to add | Value the pilot uses |
|---|---|
| Minimum and maximum dock width | 260 px and 560 px |
| Height of the bottom dock: start, minimum, maximum | 260 px, 160 px, 480 px |
| Maximum height of the sheet on a phone | 55 % of the free height |
| Minimum uncovered map area | 300 × 200 px |

- **Change.** Publish these four. Close the branch `feature/layout-governance-v1`, or rebase it on the standard. It is provisional and authorises nothing, and its sizes differ from the published ones: sidebar 256 px against 18rem, header 64 px against 3.5rem.
- **Why.** Two sets of candidate sizes invite a third.
- **Meanwhile.** The pilot's own values carry the prefix `gw-`, never `--fd-`.
- **Decides.** Hub maintainers.
- **Evidence.** T1 `thehub-pr/federation-design/styles/shell.css:14-25`; branch `feature/layout-governance-v1` at `afaa2c0e27197a74894db68c759d9f5da81ef8e1`, `thehub-pr/federation-layout/v1/seven-project-design-candidate.json:3-5`, `:36-37`. T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:71-73`.

#### H-6. Focus when a panel covers its own control

- **Now.** The standard says of a panel that "opening it leaves focus on the control that opened it". On a map view the open sidebar must float and must not push the page (§4.2), so it covers the header toggle that opened it. A keyboard user is then left on a hidden control.
- **Change.** Add the exception: "If an open panel covers the control that opened it, that control is hidden, focus goes to the panel's close button, and closing the panel returns focus to the control. This holds at every width."
- **Why.** Following both rules as written fails the person who uses a keyboard.
- **Meanwhile.** The pilot does exactly this. When its room rule closes the sidebar, focus moves only if it was inside.
- **Decides.** Hub maintainers.
- **Evidence.** T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:248-252`, `:296-298`. T1 `dashboard/src/components/layout/DashboardLayout.jsx:33-44`; `dashboard/src/glass-sidebar.css:12-21`.

#### H-7. Where a menu opened from a blurred panel is drawn

- **Now.** The standard asks for blurred panels and gives menus a layer. It does not say where in the page a menu belongs. A blurred element becomes the frame of everything inside it, even of an element with `position: fixed`. If the panel also hides its overflow, that element is cut off. Measured in Chromium 159: a menu set to left 400, top 40 inside a blurred panel at 12, 12 lands at 412, 52 and is cut off. Without the blur it is where it should be.
- **Change.** Add to rule 9: "A menu, popover or tooltip opened from a blurred panel is drawn outside that panel, as a child of `body`, and returns focus to its control."
- **Why.** The shared overlay panel and the shared sidebar both blur and clip.
- **Meanwhile.** The pilot draws every menu as a child of `document.body`.
- **Decides.** Hub maintainers.
- **Evidence.** T1 own measurement, 2026-12-23; `thehub-pr/federation-design/styles/overlay.css:31-36`; `thehub-pr/federation-design/styles/shell.css:131-138`. T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:150-151`, `:228-231`.

### Code to repair

#### H-8. Four places where the shared shell departs from the standard

| The standard says | The shell does | Change |
|---|---|---|
| Sidebar layer: `--fd-layer-overlay` on a wide screen, `--fd-layer-drawer` when it covers the screen (`thehub-pr/docs/FEDERATION_GUI_STANDARD.md:300-301`) | Drawer on a wide screen, modal on a small one (`thehub-pr/federation-design/styles/shell.css:125`, `:515`, `:535`) | Use the two layers that §4.2 names |
| On a spatial-first view the page must not make room (`thehub-pr/docs/FEDERATION_GUI_STANDARD.md:296-298`) | Every view is padded (`thehub-pr/federation-design/styles/shell.css:90-95`) | Let a view switch the padding off |
| The sidebar holds a slider for its opacity, and a left swipe closes it on a phone (`thehub-pr/docs/FEDERATION_GUI_STANDARD.md:147-157`) | A drag to the left on that slider counts as the swipe and closes the sidebar (`thehub-pr/federation-design/packages/react/src/shell/AppShell.jsx:140-151`) | Ignore a swipe that starts on the slider |
| Closing with the close button returns focus (`thehub-pr/docs/FEDERATION_GUI_STANDARD.md:251-252`) | Focus returns only when the full-screen sidebar of a phone closes (`thehub-pr/federation-design/packages/react/src/shell/AppShell.jsx:106-118`) | Return focus at every width |

- **Why.** The hub has adopted the shell and no producer has yet (T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:15`), so a repair touches one application today and seven later.
- **Meanwhile.** Not affected: the pilot keeps its own sidebar and does not adopt the shell.
- **Decides.** Owner of the design package. Evidence is T2 for the first column and T1 for the second.

#### H-9. `--fd-motion-sidebar` means two things, and `ovnis-pr` has lost its sidebar motion

- **Now.** The token file keeps duration and easing apart. The package's stylesheet publishes both in one property: `--fd-motion-sidebar: 320ms cubic-bezier(.32,.72,0,1)`. The standard tells an application that cannot read the tokens to use "the same values under the same `--fd-*` names". An application that did so sets `--fd-motion-sidebar: 320ms` and adds its own easing. Once the package's value wins, the line has two easings, the browser rejects it, and nothing moves.
- **Measured** in Chromium 159 with the stylesheets of `ovnis-pr`, in the order that it loads them, and package 0.6.0-rc.2:

| Stylesheets | Motion of the sidebar and of the page |
|---|---|
| Its own file alone | 0.32 s |
| Its own file, then the package (as shipped) | 0 s |
| The same, with its own two definitions removed and `var(--fd-motion-sidebar)` used alone | 0.32 s |

- **Change.** Publish the easing as a second property, as the token file does, or give the combined value another name. Replace the sentence in the standard by: "Once the pinned package defines an `--fd-*` name, the application does not define it again. A local value gets a prefix of its own."
- **Why.** The sentence contradicts the rule that a token is "not defined locally". Every application that followed it loses its motion when it moves to such a release. The same measurement gives 0 s for `aguayluz-pr` at the commit above.
- **Meanwhile.** The pilot removes its own `--fd-*` definitions and uses the package's combined value.
- **Decides.** Owner of the design package. The repair in `ovnis-pr` is point O-1 of the packet for that repository.
- **Evidence.** T1 own measurement, 2026-12-23; `thehub-pr/federation-design/tokens/federation.tokens.json:1` (`motion.sidebar`, `motion.sidebarEasing`); `thehub-pr/federation-design/styles/foundation.css:20`; `ovnis-pr/dashboard/src/glass-sidebar.css:7-8`, `:32-35`; `ovnis-pr/dashboard/src/main.jsx:10-11`; `dashboard/src/glass-sidebar.css:7-8`. T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:71-73`, `:165-167`.

#### H-10. `prii-desktop`: address, storage, Linux window and first start

`prii-desktop` is the hub's shared runtime for desktop applications. All six producers pin it; `MIGRATION_VECTORS.md` lists the pins. It was read at the hub's commit above. At `92d91b4`, which five of the six pin, the code is the same but for the function in `thehub-pr/packages/prii_desktop/src/prii_desktop/setup_center.py` that finds the application's data folder (T1, compared on 2026-12-23). The pin of `spiderweb-pr`, `dc79dc0`, was not read.

| Now | What a person sees | Change |
|---|---|---|
| Every start takes a random free port, and the window starts without a storage argument. The window library then runs in private mode, its default (`thehub-pr/packages/prii_desktop/src/prii_desktop/launcher.py:223-226`, `:384`, `:558`, `:625`; pywebview 6.2.1, `private_mode=True`) | Nothing kept in browser storage survives a restart: panel layout, sidebar choice, bookmarks | A port that stays the same per application and a storage folder in the user workspace, or a small settings store in the runtime |
| If the window fails, the browser opens (`thehub-pr/packages/prii_desktop/src/prii_desktop/launcher.py:613-618`). The pin asks for `pywebview` without a Linux toolkit (`requirements-desktop.txt:2`) | On Linux the application opens in the browser, unless the system happens to have GTK or Qt | Name the toolkit for Linux, or state that Linux is browser only |
| Only Setup copies the bundled data (`thehub-pr/packages/prii_desktop/src/prii_desktop/setup_center.py:125-140`). `--browser`, `--no-window`, `--smoke` and the browser fallback only set variables (`thehub-pr/packages/prii_desktop/src/prii_desktop/launcher.py:624`) | A first start without a window shows an application without data, and a missing file answers like an empty one (`server/backend/main.py:231-234`) | Run the setup action on a first start in every mode, or stop with a message |
| The runtime asks its own server whether it is up through the proxy that the person's settings name (`thehub-pr/packages/prii_desktop/src/prii_desktop/launcher.py:266`) | With such a proxy and no exception for this computer, `--browser` never opened a page in the pilot's check | Ask without a proxy |
| Two buttons are fixed at the bottom right above everything (`thehub-pr/packages/prii_desktop/src/prii_desktop/appserver.py:85-90`, `:104-109`) | They cover what the application draws there | Publish their size, or let the application place them |

- **Why.** The standard asks that panels and layouts are remembered (rule 6). In the desktop application they cannot be.
- **Meanwhile.** The pilot saves its layout through `GET` and `POST /gis-workspace/preferences` to a file in the user workspace, and falls back to browser storage. Only an Operator, the mode that may write, saves there; a Guest only reads. How sure that an Operator's layout survives a restart: 85 %. The pilot also keeps 260 × 72 px at the bottom right free when `window.pywebview` exists. A real window on Linux was not tried.
- **Decides.** Owner of `prii-desktop` in the hub.

#### H-11. Tag design release 0.6.0

- **Now.** The changelog, the package file and ADR 0020 all speak of 0.6.0, with the overlay parts frozen on 2026-12-15 and the same source as 0.6.0-rc.2. No such tag exists: the newest design tag is `federation-design-v0.6.0-rc.2` (read from the remote on 2026-12-23).
- **Change.** Tag and publish 0.6.0.
- **Why.** Adoption step 7 of the standard asks producers to pin 0.6. Three of the six pin the release candidate, two pin an older release, and `spiderweb-pr` pins none.
- **Meanwhile.** The pilot stays on 0.6.0-rc.2, and all calls into the package go through one adapter module. How sure that this pin stays usable: 85 %.
- **Decides.** The federation owner, who cuts the releases.
- **Evidence.** T1 `git ls-remote --tags`; `thehub-pr/federation-design/packages/react/package.json:3`; the pins in `dashboard/package.json:24`, `ovnis-pr/dashboard/package.json:23`, `skywatcher-pr/frontend/package.json:22`, `moneysweep-pr/dashboard/package.json:29`, `centinelas-pr/frontend/package.json:22`, and `spiderweb-pr/docs/design-system-usage.json:4` for none. T2 `thehub-pr/federation-design/packages/react/CHANGELOG.md:27-40`; `thehub-pr/docs/adr/0020-spatial-first-layout-profile.md:37`, `:39`; `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:535`.

### Texts and values

#### H-12. Texts that still say that only the hub has a product GUI

ADR 0014 is accepted and says that each producer GUI is complete for its own domain (T2 `thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:3`, `:23`).

| Place (all T2) | Text now |
|---|---|
| `thehub-pr/docs/federation/PROPERTY_MAP_V1.md:11` | "Under ADR 0001 TheHub is the only product GUI." |
| `thehub-pr/docs/federation/SKY_WORKSPACE_V1.md:10` | "Under ADR 0001 TheHub is the only product GUI" |
| `thehub-pr/docs/federation/DIGITAL_TWIN_V1.md:8` | "Under ADR 0001 TheHub is the only product GUI." |
| `thehub-pr/docs/federation/ENVIRONMENT_WORKSPACE_V1.md:4` | "the Hub's home, under ADR 0001, for environmental context" |
| `thehub-pr/docs/federation/TWIN_CAPABILITY_INTEGRATION.md:39` | "TheHub is the only product surface (ADR 0001)" |
| `thehub-pr/docs/GIS_ARCHITECTURE_V1.md:9-10` | Producers "remain spatial/data producers unless separately promoted" |
| `thehub-pr/docs/INTELLIGENCE_UI_ARCHITECTURE_V1.md:5` | Producers keep "diagnostic-only dashboards, consistent with ADR 0001" |

- **Change.** Say instead: "The hub is the only home of cross-producer views. Each producer GUI is complete for its own domain (ADR 0014)." In `thehub-pr/docs/federation/ENVIRONMENT_WORKSPACE_V1.md:9`, name the two repositories that ADR 0006 covers instead of "not a producer repository": its scope is `thehub-pr` and `skywatcher-pr` (T2 `thehub-pr/docs/adr/0006-skywatcher-ai-imagery-centralization.md:6`).
- **Why.** Producers act on the old text. `ovnis-pr` forbids dashboard work because of it (T2 `ovnis-pr/docs/ROAD_TO_100.md:65-67`).
- **Meanwhile.** The pilot corrects the same wording in `aguayluz-pr` (T2 `README.md:15-19`).
- **Decides.** Hub maintainers.

#### H-13. Four files with a map extent written by hand

- **Now.** Three files open on `-67.3, 17.85, -65.2, 18.55` and one asks for data in `-67.4, 17.8, -65.2, 18.6`. The hub bundles the same municipio file as the pilot, byte for byte. It reaches longitude -67.9454, so all four cut off Mona, which the hub's own file shows.
- **Change.** Replace the four values once `spiderweb-pr` publishes a display extent, which point S-6 of its packet asks for. Do not copy the pilot's numbers.
- **Why.** No approved map-view extent exists. Home in the pilot is a repository-local view, not a boundary.
- **Meanwhile.** The pilot fits Home to its own bundled shapes. The numbers, their CRS, source files and commit stand once, in `WORKSPACE_SPECIFICATION.md`.
- **Decides.** `spiderweb-pr` for the value, the hub for its own files.
- **Evidence.** T1 `thehub-pr/server/frontend/src/components/gis/PropertyMap.jsx:27`; `thehub-pr/server/frontend/src/components/gis/InterpretiveLayers.jsx:26`; `thehub-pr/server/frontend/src/components/gis/AoiComparison.jsx:21`; `thehub-pr/server/frontend/src/gis/remoteAcquisition.js:164`, `:181`; `data/geo/pr_municipios.geojson` (computed).

#### H-14. Small corrections

| Place (T2) | Now | Change |
|---|---|---|
| `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:134`, `:188`, `:289` | Two sections are numbered 4.1 and two are called "Glass sidebar" | Renumber, so that "§4.1 rule 3" names one rule |
| `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:146-148` | The page "moves over", without the exception for a map view | Point to `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:296-298` |
| `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:267-270` | The stored layout of the local builds "is the same JSON array of open ids" | Say how the old form is read. `spiderweb-pr` stores an object of id and true or false (T1 `spiderweb-pr/server/frontend/src/components/overlay/useOverlayLayout.ts:22-45`), so a saved layout there would not survive the switch |
| `thehub-pr/docs/GIS_ARCHITECTURE_V1.md:30`; `thehub-pr/server/frontend/src/gis/sourceRegistry.js:2` (T1) | Both call Leaflet the transitional 2D adapter | Remove it in both places. The hub's front end depends on MapLibre and no longer on Leaflet (T1 `thehub-pr/server/frontend/package.json:43`) |
| `thehub-pr/docs/SPATIAL_OVERLAY_JOIN_RULES.md:1-55` | Three texts of the same join rules are in use. This one is the fullest. `spiderweb-pr`, `moneysweep-pr` and `ovnis-pr` lack the record shape and the evidence tiers. `aguayluz-pr`, `centinelas-pr` and `skywatcher-pr` also lack the join hierarchy and the section with the promotion rule, which says when a link between records of two repositories may be promoted (`docs/SPATIAL_OVERLAY_JOIN_RULES.md:1-13`) | Name the original and hand its text to all six |
| `thehub-pr/.github/workflows/ci.yml:133`, `:153-156` (T1) | This job checks out all six producers and compares audit claims and grid pins. No check was found that compares a copied spatial contract with its original in `spiderweb-pr`. The feature contract, for one, already differs (T1 `spiderweb-pr/schemas/federation_spatial_feature_v1.schema.json:17-18`; `schemas/federation_spatial_feature_v1.schema.json:17-18`) | Compare the copies in the same job |
| `thehub-pr/federation-templates/baseline/SECURITY.md:33-35` | The local HTTP backends "are diagnostic tools, not internet-facing services". The template is rendered into the repositories (`SECURITY.md:1`, `:33-35`), so none of them can repair its own copy. ADR 0014 made the applications behind these backends complete and supported | Say "They serve one computer and are not internet-facing services", and render it again |
| `thehub-pr/governance/federation_dependencies.yaml:25-65` (T1) | Eight flows of data. Undeclared dependencies "fail" (`:69`). Four flows from `centinelas-pr` are missing, which the hub's own register records as C-014 (`thehub-pr/docs/governance/ROAD_TO_100_CONTRADICTION_REGISTER.md:28`). Packages, version pins and copied files are missing as well | Close C-014. List packages and copies too, or say that the file covers data flows only. `MIGRATION_VECTORS.md` has the full matrix |

- **Meanwhile.** The pilot cites the standard by line and commit. **Decides.** Hub maintainers.

### One more ruling

#### H-15. What does "one map" allow?

- **Now.** Rule 12 says: "Moving between views of the same application does not destroy the map." It mentions neither a change of engine nor a comparison. In `spiderweb-pr`, a change from 2D to 3D destroys the map and starts another. Two views also open maps of their own to compare: two side by side in Geo-SAR, and one for a swipe between two image sets.
- **Change.** Say in rule 12 whether a change of engine counts as moving between views, and whether a comparison may open a second map.
- **Why.** Wave 3 builds on the answer. In Wave 6 the hub decides which of its own maps become one.
- **Meanwhile.** The pilot is not affected: one 2D map and no comparison.
- **Decides.** Hub maintainers, with `spiderweb-pr`.
- **Evidence.** T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:240-241`. T1 `spiderweb-pr/server/frontend/src/spatial/runtime/useSpatialRuntime.ts:121-132`; `spiderweb-pr/server/frontend/src/modules/GeographicResearchWorkbench.tsx:28-33`; `spiderweb-pr/server/frontend/src/spatial/imagery/CompareOverlay.tsx:6-11`, `:42`.

---

## Packet for spiderweb-pr

`spiderweb-pr` writes the federation's spatial contracts and owns the map viewer code that `aguayluz-pr` and `skywatcher-pr` copy. It is also the geometry authority, the only repository that may publish canonical shapes (T1 `thehub-pr/registry/spatial/contract_generation.json:93-95`). The AguaYLuz-PR pilot found twelve points. One question to the hub also concerns this repository: whether its change from 2D to 3D, and its views for comparison, may open a second map (H-15 in the packet for `thehub-pr`).

Every change to a spatial schema or API needs an impact report, which says for each consumer whether the change touches it (T2 `spiderweb-pr/docs/FEDERATION_GIS_CAPABILITY_MATRIX_v1.md:42`). The original changes first, then its copies.

### Contracts

#### S-1. `gis-layer-catalog/1.1`: fields that a workspace needs

- **Now.** `gis-layer-catalog/1.0` is closed and has no field for the items below.
- **Change.** Add as optional fields, so that a 1.0 document stays valid after its version is raised:

| Field | Meaning |
|---|---|
| `dataset_id` | The dataset that a layer is drawn from; several layers can share one |
| `applicable_modes` | The modes in which a layer has something to say |
| `feature_count`, `located_count` | How many records exist and how many of them can be drawn |
| `placement_counts` | How many of the located records stand at their own location and how many at a stand-in point |
| `coordinate_method`, `coordinate_confidence` | How the positions were made, in the terms of the feature schema, and how far to trust them, in those of the layer schema (T1 `spiderweb-pr/schemas/federation_spatial_feature_v1.schema.json:21`; `spiderweb-pr/schemas/federation_spatial_layer_v1.schema.json:16`) |
| `horizontal_accuracy_m`, `resolution` | A measured distance or cell size, never a grade |
| `requires_network` | Whether the layer needs a network |
| `unavailable_reason` | Why `data_available` is false; 1.0 has the flag but no reason |
| `certification_state` | The four values of the layer schema (T1 `spiderweb-pr/schemas/federation_spatial_layer_v1.schema.json:18`). The pilot writes only OPEN |

- **Name.** Write `gis-layer-catalog/1.1` in full. `federation-spatial-contract/1.1` is already used by an unmerged identity registry and must not be used for layers.
- **Why.** Today a workspace cannot say from the catalogue that a layer holds records without a position, or that it needs the network.
- **Meanwhile.** The pilot serves these facts in a document of its own, `gis-workspace-manifest/1.0`. It publishes a field mapping to `federation-spatial-contract/1.0` and does not claim conformity.
- **Decides.** Maintainers of `spiderweb-pr`.
- **Evidence.** T1 `spiderweb-pr/schemas/gis_layer_catalog_v1.schema.json:8-10`, `:61-116`; `thehub-pr` branch `feat/federation-spatial-architecture-v1` at `5e9e8ad147b8e07f46c626e50b44d336a217e93b`, `thehub-pr/schemas/federation_spatial_identity_v1_1.schema.json:87`.

#### S-2. Widen the producer lists

- **Now.** The field `producer_repo` accepts four names in six schemas and five in three. `centinelas-pr` and `thehub-pr` are in none of them. The hub's own code counts six producers.

| Accepted names | Schemas (all T1) |
|---|---|
| `spiderweb-pr`, `moneysweep-pr`, `aguayluz-pr`, `skywatcher-pr` | `spiderweb-pr/schemas/federation_spatial_layer_v1.schema.json:10`; `spiderweb-pr/schemas/federation_spatial_feature_v1.schema.json:11`; `spiderweb-pr/schemas/federation_spatial_impact_report_v1.schema.json:7`, `:9`; `spiderweb-pr/schemas/maplibre_layer_runtime_v1.schema.json:12`; `spiderweb-pr/schemas/fedgeopack_v1.schema.json:8`; `spiderweb-pr/schemas/federation_spatial_manifest_v1.schema.json:8` |
| The same four and `ovnis-pr` | `spiderweb-pr/schemas/gis_layer_catalog_v1.schema.json:24`; `spiderweb-pr/schemas/gis_query_v1.schema.json:12`; `spiderweb-pr/schemas/gis_scenario_result_v1.schema.json:21` |

- **Change.** Add `ovnis-pr`, `centinelas-pr` and `thehub-pr` to all nine. Change duplication rule 7 from "all four consumers" to "all consumers" (T2 `spiderweb-pr/docs/FEDERATION_GIS_CAPABILITY_MATRIX_v1.md:42`).
- **Why.** A repository outside the list cannot publish a valid layer record or be named in an impact report. Once they are listed, these three also need the files: none of them holds one of the nine today, nor does `moneysweep-pr` (T1, searched).
- **Meanwhile.** Not affected: `aguayluz-pr` is in every list. A repository outside the list publishes only a workspace manifest and says that it is not a contract record.
- **Decides.** Maintainers of `spiderweb-pr`; the six producers are in T1 `thehub-pr/src/hub/spatial.py:26-35`.

#### S-3. Two texts carry the name `federation-spatial-contract/1.0`

- **Now.** `aguayluz-pr` and `skywatcher-pr` hold the same copies. The originals differ:

| Schema | What only the original asks for (T1) |
|---|---|
| Layer | `layer_id` and `layer_version` are not empty; `last_refresh` is a date-time (`spiderweb-pr/schemas/federation_spatial_layer_v1.schema.json:9`, `:15`). The copies accept any text (`schemas/federation_spatial_layer_v1.schema.json:6`) |
| Feature | `altitude`, `valid_time` and each `provenance` item have named and typed members (`spiderweb-pr/schemas/federation_spatial_feature_v1.schema.json:17-18`, `:25`). The copies accept any object (`schemas/federation_spatial_feature_v1.schema.json:17-18`, `:25`) |
| Impact report, geopack, manifest | Nothing; only the layout of the file differs |

  A record can therefore pass in one repository and fail in another. The map-runtime schema and the three `gis-*` schemas are equal byte for byte.

  Two documents of `spiderweb-pr` also misstate who holds the viewer contracts. The capability matrix calls them a "planned mirror" for these two, although both serve them. The viewer document says that `moneysweep-pr` and `ovnis-pr` mirror them too, although neither holds a file.
- **Change.** Make the stricter text the only 1.0 and ask the two repositories to copy it. Change the matrix to "mirrored" for these two, and take the other two out of the viewer document until they hold the files. The hub is asked to compare the copies in its CI (point H-14 of its packet).
- **Why.** No check was found that compares a copy with the original, so the difference stays unseen.
- **Meanwhile.** The values in the pilot's manifest have to pass the stricter layer schema.
- **Decides.** Maintainers of `spiderweb-pr`.
- **Evidence.** T1 the lines above, and a comparison of the parsed files on 2026-12-23. T2 `spiderweb-pr/docs/FEDERATION_GIS_CAPABILITY_MATRIX_v1.md:31-32`; `spiderweb-pr/docs/GIS_VIEWER_API.md:10-14`; `docs/GIS_VIEWER_API.md:8-21`.

#### S-4. What RESTRICTED allows

- **Now.** Two rules disagree about a route that returns a whole layer.
  - `spiderweb-pr/schemas/gis_layer_catalog_v1.schema.json:107-110`: "RESTRICTED and OBSERVE_ONLY layers may be viewed, identified and queried, but GET /gis/export refuses them."
  - `thehub-pr/schemas/contracts/access_classification.v1.schema.json:18`: "the same access decision governs search, map, export, document viewer, and model context".

  `GET /geo/{layer}.geojson` returns a whole layer without looking at its class, while `/gis/export` refuses the same layer.
- **Change.** First get a ruling, together with the hub, on what RESTRICTED allows on a whole-layer route. Point H-3 of the packet for `thehub-pr` asks the same question. Then either say in the catalogue contract that such a route is a map route, or give it the check that the export has. Adopt one mapping of the three access vocabularies:

| Proposed reading | Layer schema `access_class` | Catalogue `access_default` | Hub `level` |
|---|---|---|---|
| Public; may be exported | PUBLIC | PUBLIC | PUBLIC |
| Not public; no export | AUTHENTICATED | no equal value | INTERNAL |
| Not public; no export; on a map only as the open ruling says | RESTRICTED, ADMIN | RESTRICTED, OBSERVE_ONLY | RESTRICTED, SENSITIVE_LOCATION, LEGAL_HOLD |
| Never returned | no equal value | no equal value | QUARANTINED, TEST_ONLY |
| Empty, missing or unknown: not public, no export | missing | empty | missing |

- **Why.** Wave 3 builds a workspace on this route, and `skywatcher-pr` serves RESTRICTED layers through a whole-layer route of its own, `GET /api/gis/layers/{layer_id}.geojson`.
- **Meanwhile.** Not affected: every catalogue layer of the pilot is PUBLIC.
- **Decides.** Both repositories, together.
- **Evidence.** T1 `spiderweb-pr/server/backend/main.py:491-502`; `spiderweb-pr/server/backend/gis_api.py:262-275`; `spiderweb-pr/spiderweb/gis_catalog.py:82-85`, `:119`; `spiderweb-pr/schemas/federation_spatial_layer_v1.schema.json:17`; `spiderweb-pr/schemas/gis_layer_catalog_v1.schema.json:68`; `thehub-pr/schemas/contracts/access_classification.v1.schema.json:12`, `:19`; `skywatcher-pr/server/backend/gis_wiring.py:331-339`.

#### S-5. What `federation-map-runtime/1.0` lacks

- **Now.** The schema is closed. It has a source, one render type, zoom limits, visibility, opacity and interaction flags.
- **Change.** Decide which of these belong in a next version: draw band (which kind of layer lies over which) and order, group, legend classes, clustering, label limits, settings per mode.
- **Why.** Two workspaces cannot show the same layer the same way without them.
- **Meanwhile.** The pilot publishes no map-runtime record. `WORKSPACE_SPECIFICATION.md` maps its registry to the fields that exist.
- **Decides.** Maintainers of `spiderweb-pr`.
- **Evidence.** T1 `spiderweb-pr/schemas/maplibre_layer_runtime_v1.schema.json:4-13`.

### One display extent

#### S-6. A record for the display extent

- **Now.** No approved map-view extent exists. `spiderweb-pr`, the geometry authority, records a data envelope, the grid v2 extent, a provisional analytical box and camera limits for its own map:

| Box | West, south, east, north | Purpose | Evidence |
|---|---|---|---|
| Data envelope | -68.2, 17.8, -65.1, 18.7 | Source packages outside it are rejected | T2 `spiderweb-pr/docs/contracts/SATELLITE_SOURCE_MANIFEST.md:139-148` |
| Grid v2 extent | about -68.217, 17.644, -64.972, 18.863 (converted from EPSG:6566) | Address space of the grid | T1 `spiderweb-pr/registry/spatial/v2/pr_grid_geographic_v2.source.json:10` |
| Analytical box | -71.0, 14.5, -62.0, 22.5 | Provisional; "must never be presented" as a legal boundary | T1 `spiderweb-pr/configs/spatial_boundaries.yaml:52-75` |
| Camera limits | -73.0, 15.0, -62.5, 21.5 | Its own map | T1 `spiderweb-pr/server/frontend/src/spatial/config/regionalScene.ts:31-40` |

  Its own code names the gap: two places "currently have no shared source of truth" for where Puerto Rico is (T1 `spiderweb-pr/server/frontend/src/spatial/config/regionalScene.ts:56-59`). So each application writes its own view:

| Repository | Values to replace (T1) |
|---|---|
| `thehub-pr` | `thehub-pr/server/frontend/src/components/gis/PropertyMap.jsx:27`; `thehub-pr/server/frontend/src/components/gis/InterpretiveLayers.jsx:26`; `thehub-pr/server/frontend/src/components/gis/AoiComparison.jsx:21`; `thehub-pr/server/frontend/src/gis/remoteAcquisition.js:164`, `:181` |
| `skywatcher-pr` | `skywatcher-pr/frontend/src/lib/skywatcher.js:46-51`; `skywatcher-pr/frontend/src/console/layerRegistry.js:20`; `skywatcher-pr/frontend/src/map/views.js:9-10`; `skywatcher-pr/frontend/src/console/viewportState.js:3-8`; `skywatcher-pr/frontend/src/live/liveSettings.js:8` |
| `ovnis-pr` | `ovnis-pr/dashboard/src/components/CaseMap.jsx:96`, `:210-211` |

- **Change.** Add a record to `spiderweb-pr/configs/spatial_boundaries.yaml`, with an impact report: either refine `analytical_domain`, or add a kind for a display extent. The schema has three kinds, none for a display extent, and allows a box written in the file (T1 `spiderweb-pr/schemas/spatial_boundary.schema.json:25`, `:36-39`). State its CRS, source files and purpose, and that it is a view, not a boundary.
- **Why.** Six of the values in the list are boxes, with west edges at -67.3, -67.4 and -67.5. The municipio file reaches -67.9454, so all six cut off Mona. `aguayluz-pr`, `ovnis-pr`, `skywatcher-pr` and `thehub-pr` bundle the same file, byte for byte, so each box cuts off a shape that its own application ships. The planned layer taxonomy of `aguayluz-pr` cannot fill the gap: its scope names the main island, Vieques and Culebra and leaves out Mona, Monito and Desecheo (T2 `docs/MASTER_GIS_LAYER_REGISTRY_V1.md:9`).
- **Meanwhile.** Home is the pilot's own fit to the bundled shapes. It lies inside all four and is a repository-local view, not a boundary. Every bundled shape is in view. Monito has no outline in the bundled municipio file; it is covered by its watershed polygon. The numbers stand once, in `WORKSPACE_SPECIFICATION.md`.
- **Decides.** Maintainers of `spiderweb-pr`. The other repositories replace their values afterwards, in their own wave.

#### S-7. The minimum zoom and the Home button

- **Now.** The map cannot zoom out beyond 7.4 and opens at 8.4, centred on longitude -66.35. The button "Home" carries the title "Full extent".
- **Measured** with the extent of the bundled shapes and 512-pixel tiles:

| Zoom | Width of the extent on screen | Consequence |
|---|---|---|
| 8.4 (Home) | 1,362 px, off centre | In a window narrower than about 1,590 px the west is cut off |
| 7.4 (minimum) | 681 px | Fails the handoff's gate GIS-11 on phones: not every bundled shape is in view |
| 6.59 | 389 px | The whole extent fits a phone 390 px wide |
| 6.21 | 299 px | The whole extent fits the smallest free width of the pilot, 300 px |

- **Change.** Adopt the rule "The minimum zoom must let the whole extent fit the smallest area the room rule allows". Let Home fit the display extent instead of using a fixed zoom.
- **Why.** The button promises the full extent and does not show it.
- **Meanwhile.** The pilot's minimum zoom is 5, and Home fits the extent into the uncovered area.
- **Decides.** Maintainers of `spiderweb-pr`.
- **Evidence.** T1 `spiderweb-pr/server/frontend/src/spatial/config/regionalScene.ts:32`, `:38`, `:60-67`; `spiderweb-pr/server/frontend/src/modules/GisViewerControls.tsx:210`, `:297`.

### The query API and the viewer

#### S-8. The time filter ignores time zones

- **Now.** The filter reads a date and a time and drops everything after them, including `Z` and an offset. It then compares text. Run on 2026-12-23:

| Record | Filter "23 December" | Correct in Puerto Rico |
|---|---|---|
| `2026-12-24T02:00:00Z` | Not found | Found: it is 22:00 on the 23rd |
| `2026-12-23T22:00:00-04:00`, the same instant | Found | Found |
| `2026-12-23Tgarbage` | Read as 00:00 on the 23rd | Should count as unreadable |

- **Change.** Compare instants when a zone is given. Keep a value with only a date as that calendar day in Puerto Rico. Anchor the end of the pattern, so that a value with a wrong ending is excluded and counted, as unreadable values already are.
- **Why.** The alerts of `aguayluz-pr` carry `Z` or an offset. Nothing depends on the filter yet: no layer of `spiderweb-pr` declares `temporal_field` and its front end never sends `time_range` (T1, searched), so a repair is cheap now.
- **Meanwhile.** The pilot filters by date in the browser with rules of its own.
- **Decides.** Maintainers of `spiderweb-pr`; the two copies follow.
- **Evidence.** T1 `spiderweb-pr/spiderweb/gis_query.py:475-477`, `:480-508`, `:528-536`, `:584-591`.

#### S-9. The viewer hook writes opacity and moves the camera without insets

- **Now.** The viewer hook, `useGisViewer`, sets the opacity of every active layer again each time a source loads, and 1 when it knows none. An application that keeps opacity elsewhere is overwritten. Its camera moves ignore panels: `flyTo` without padding, `fitBounds` with a fixed 40 px. It also adds a scale bar of its own.
- **Change.** Take opacity from the caller, or leave a layer alone that the caller does not hand over. Accept the padding from the caller. Make the scale bar optional.
- **Why.** Rule 4 of the GUI standard asks that "fit" and "fly to" land in the uncovered area (T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:210-213`).
- **Meanwhile.** The pilot calls the hook with `activeLayers: []`, uses only back, forward and the pointer position, and moves the camera in a module of its own.
- **Decides.** Maintainers of `spiderweb-pr`; the copies say "Change the TypeScript original first, then re-mirror" (T1 `skywatcher-pr/frontend/src/components/skywatcher/GisViewerControls.jsx:3`).
- **Evidence.** T1 `spiderweb-pr/server/frontend/src/modules/GisViewerControls.tsx:87-88`, `:127-144`, `:151-163`.

#### S-10. Restoring a bookmark only switches layers on

- **Now.** A bookmark switches on the layers that it lists and leaves every other layer as it is. A share link does the same.
- **Change.** Switch off the layers that the bookmark or link does not list, and test it with a layer that was on before.
- **Why.** What comes back is not what was saved.
- **Meanwhile.** A saved view in the pilot sets every layer. Old bookmarks and `#map=` links are still read, with their opacity.
- **Decides.** Maintainers of `spiderweb-pr`.
- **Evidence.** T1 `spiderweb-pr/server/frontend/src/modules/GisViewerControls.tsx:121-123`, `:175-182`; `spiderweb-pr/server/frontend/src/modules/SpatialIntelligence.tsx:539-547`.

#### S-11. Area queries stop at 500 features, and so do their exports

- **Now.** The client sends no `limit_per_layer`, so the server's default of 500 applies; the maximum is 5,000. The count on screen is right and says "first 500 returned". The exported file stops at 500 as well. A GeoJSON file holds the counts in its member `gis_export`; a CSV has them only in a response header that nobody sees.
- **Change.** Send a limit from the client, and the maximum for an export. If the file is cut all the same, write "5,000 of N" next to the button and into the file name.
- **Why.** An export that looks complete and is not is worse than none.
- **Meanwhile.** The pilot counts the records of a watershed with a route of its own, not with `/gis/query`.
- **Decides.** Maintainers of `spiderweb-pr`; the two copies follow.
- **Evidence.** T1 `spiderweb-pr/server/frontend/src/spatial/gis/gisApi.ts:111-113`; `spiderweb-pr/server/backend/gis_api.py:52`, `:276-327`; `spiderweb-pr/spiderweb/gis_query.py:42`, `:594-600`; `spiderweb-pr/server/frontend/src/modules/SpatialToolsPanel.tsx:584`.

### Text

#### S-12. Correct the "diagnostic-only" banner

- **Now.** `spiderweb-pr/README.md:9-14` (T2) calls the hub application the "supported product surface" and this one "a development and diagnostic tool".
- **Change.** Say that this application is complete for its own domain and that cross-producer views live in the hub. This is step 10 of the adoption list and does not wait for the shell release (T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:544-548`).
- **Why.** ADR 0014 is accepted and calls these banners untrue (T2 `thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:23`, `:40`).
- **Meanwhile.** Not affected. **Decides.** Maintainers of `spiderweb-pr`.

---

## Packet for skywatcher-pr

For every point the pilot is not affected, and the maintainers of `skywatcher-pr` decide.

#### K-1. Do not merge the sidebar branch as it is

- **Now.** The branch `claude/sidebar-design-federation-apps-43elbm` pads the page for the open sidebar. The GUI standard forbids that on a spatial-first view, and `main` does not do it. But `main` lacks what the branch has right: its phone sidebar has no Esc key, no focus return and no inert page behind it, one that keyboard and screen reader skip. The repository's own accessibility audit names the missing Esc key and focus trap as a gap.
- **Change.** Move the inert page, Esc, focus return, `aria-controls` and the slider guard into the layout on `main`. Leave the padding out.
- **Watch for.** The branch passes an empty string to `inert`, which React 18 needs. React 19 reads it as false. Use a boolean when the repository moves to React 19.
- **Evidence.** T1 branch `claude/sidebar-design-federation-apps-43elbm` at `91b3b88f84ef23da63cec82cde7203c8f4bb7624`, `skywatcher-pr/frontend/src/components/skywatcher/Layout.jsx:17-20`, `:39`, and `skywatcher-pr/frontend/src/hooks/useGlassSidebar.js:89`, `:99-100`, `:106-108`.
  T1 `main`, `skywatcher-pr/frontend/src/components/skywatcher/Layout.jsx:150-158`. T2 `skywatcher-pr/docs/A11Y_AUDIT.md:155-168`; `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:296-298`; `thehub-pr/federation-design/packages/react/CHANGELOG.md:118-122`.

#### K-2. Replace five opening views once an extent is published

- **Now.** Five files hold their own view of Puerto Rico (all T1): `skywatcher-pr/frontend/src/lib/skywatcher.js:46-51`, `skywatcher-pr/frontend/src/console/layerRegistry.js:20`, `skywatcher-pr/frontend/src/map/views.js:9-10`, `skywatcher-pr/frontend/src/console/viewportState.js:3-8` and `skywatcher-pr/frontend/src/live/liveSettings.js:8`. The first two are boxes that cut off Mona.
- **Change.** In Wave 2, take the display extent that `spiderweb-pr` is asked to publish (point S-6 of its packet) in all five.
- **Why.** One place to change, one view of Puerto Rico.

#### K-3. Leave the whole-layer route as it is until the ruling

- **Now.** `GET /api/gis/layers/{layer_id}.geojson` checks only whether a layer is unknown or blocked. The application has no sign-in, and reads are open. Four RESTRICTED layers leave through it. The catalogue contract allows that. Read strictly, the hub's access contract does not.
- **Change.** None before the hub and `spiderweb-pr` have ruled on what RESTRICTED allows on a whole-layer route. Points H-3 and S-4 of their packets ask for that ruling. Then change route, tests and map together.
- **Why.** The tests expect the answer and the map draws from the route, so a one-sided repair breaks both.
- **Evidence.** T1 `skywatcher-pr/server/backend/gis_wiring.py:331-339`; `skywatcher-pr/server/backend/main.py:314-336`; `skywatcher-pr/tests/test_gis_api.py:125-140`; `skywatcher-pr/frontend/src/components/skywatcher/PuertoRicoMapShell.jsx:156-161`; `skywatcher-pr/schemas/gis_layer_catalog_v1.schema.json:107-110`; `thehub-pr/schemas/contracts/access_classification.v1.schema.json:18`. T2 `skywatcher-pr/docs/GIS_VIEWER_API.md:33-45`.

#### K-4. The packaged application leaves out its layer catalogue

- **Now.** The server reads `skywatcher-pr/configs/gis_layer_catalog.json`. The bundle recipe does not include the folder `configs`. The desktop build in CI only starts the application with `--smoke`, so nothing requests the catalogue.
- **Change.** Add the folder to the recipe and let the build request `/api/gis/catalog` from the frozen (packaged) application.
- **Why.** The GIS tools of the packaged application have no layers to offer. Read in the code; no frozen build was run here.
- **Evidence.** T1 `skywatcher-pr/server/backend/gis_wiring.py:37-38`, `:76-78`; `skywatcher-pr/desktop/pyinstaller.spec:26-49`; `skywatcher-pr/.github/workflows/desktop-build.yml:161-167`.

#### K-5. Correct the "diagnostic-only" banner

- **Now.** `skywatcher-pr/README.md:7-11` (T2) calls the dashboard a diagnostic tool. ADR-0004 of the same repository still names `thehub-pr` as the owner of the production interface (T2 `skywatcher-pr/docs/adr/0004-shared-map-views.md:7`).
- **Change.** Say in both that it is the complete application for its own domain. For the README this is step 10 of the adoption list, which does not wait for the shell release (T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:544-548`).
- **Why.** ADR 0014 is accepted and calls these banners untrue (T2 `thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:23`, `:40`).

---

## Packet for ovnis-pr

For every point the pilot is not affected, and the maintainers of `ovnis-pr` decide.

#### O-1. The sidebar has lost its motion

- **Now.** The application defines `--fd-motion-sidebar: 320ms` and an easing of its own. The design package, loaded after it, defines the same name with both values. The browser rejects the combined line, so the sidebar and the page jump. Measured in Chromium 159: 0 s instead of 0.32 s. The comment that the application "pins an older package" is out of date.
- **Change.** Delete the two definitions and use `var(--fd-motion-sidebar)` alone. Measured: the motion is back at 0.32 s.
- **Why.** Nothing reports it: no error appears, and no test was found that checks it.
- **Evidence.** T1 own measurement, 2026-12-23; `ovnis-pr/dashboard/src/glass-sidebar.css:1-2`, `:7-8`, `:32-35`, `:153`; `ovnis-pr/dashboard/src/main.jsx:10-11`; `ovnis-pr/dashboard/package.json:23`.

#### O-2. Header and panels move over on a map view

- **Now.** From 768 px the header and the panels are padded for the open sidebar. The map itself stays put.
- **Change.** Remove the padding on map views. **Why.** §4.2 of the GUI standard: on a spatial-first view the page must not make room.
- **Evidence.** T1 `ovnis-pr/dashboard/src/glass-sidebar.css:151-156`; `ovnis-pr/dashboard/src/pages/Dashboard.jsx:151-154`. T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:296-298`.

#### O-3. The roadmap forbids the work that Wave 2 asks for

- **Now.** "Add no dashboard pages or native-wrapper work while the surface is diagnostic-only (thehub-pr ADR 0001)." The two README files call the dashboard a diagnostic tool.
- **Change.** Bring the three texts in line with ADR 0014, or keep the ban and say why, now that its reason is gone.
- **Why.** An agent that follows the roadmap must refuse Wave 2.
- **Evidence.** T2 `ovnis-pr/docs/ROAD_TO_100.md:65-67`; `ovnis-pr/README.md:7-11`; `ovnis-pr/dashboard/README.md:3-7`; `thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:23`, `:40`.

#### O-4. Decide which application is the target

- **Now.** Production is a separate application on Floot, a hosting service. The repository records it as drifted from Git and not promoted. Its dashboard is a second application, whose backend allows only GET.
- **Change.** Name the target of the workspace before anyone builds: the dashboard in Git, the Floot application, or both in a stated order.
- **Why.** A workspace built in one does not reach the users of the other.
- **Evidence.** T1 `ovnis-pr/governance/lockstep/deployment_boundary.json:3-12`, `:23-29`; `ovnis-pr/tests/test_desktop_launchpad.py:31-44`; `ovnis-pr/docs/receipts/ovnis_production_republish_closeout_2026-10-01.json:114-139`.

#### O-5. No position has a recorded source

- **Now.** In the audit of 2026-11-14, 469 of 470 cases had a coordinate pair and none had coordinate provenance. Many positions are a place-name centroid or a regional default point.
- **Change.** Record method and precision per case. Until then every map says that positions are unverified.
- **Why.** A pin at a centroid reads as a place where something happened.
- **Evidence.** T2 `ovnis-pr/docs/ROAD_TO_100.md:3`, `:34-35`; `ovnis-pr/README.md:173-176`. T1 `ovnis-pr/scripts/federation_export.py:78-81`.

#### O-6. Replace the opening view once an extent is published

- **Now.** A centre and zoom 8.2 written by hand (T1 `ovnis-pr/dashboard/src/components/CaseMap.jsx:96`, `:210-211`).
- **Change.** Take the display extent that `spiderweb-pr` is asked to publish (point S-6 of its packet).
- **Why.** One place to change, one view of Puerto Rico.

#### O-7. A saved layout needs a decision about access modes

- **Now.** A test forbids every route that is not GET. It names the way out: declare Guest and Operator modes with a guard, and classify each new route.
- **Change.** Decide before Wave 2 whether layouts are saved in the browser only or through a route, as the pilot does.
- **Why.** The desktop application takes a new port at every start and opens its window in private mode. A layout kept only in the browser's storage is lost at the next start.
- **Evidence.** T1 `ovnis-pr/tests/test_desktop_launchpad.py:31-44`; `thehub-pr/packages/prii_desktop/src/prii_desktop/launcher.py:223-226`, `:384`, `:558`; pywebview 6.2.1, `private_mode=True`.

#### O-8. No contract record before the lists are widened

- **Now.** The spatial contracts name the repositories that may publish a record. `ovnis-pr` is named in three of nine, not in the one for layers, and holds none of the nine files.
- **Change.** Until `spiderweb-pr` has widened the lists (point S-2 of its packet), publish only a workspace manifest and say that it is not a contract record. Then copy the files.
- **Why.** The layer schema rejects a record from this repository today.
- **Evidence.** T1 `spiderweb-pr/schemas/federation_spatial_layer_v1.schema.json:10`; `spiderweb-pr/schemas/gis_layer_catalog_v1.schema.json:24`; search of the repository, 2026-12-23.

---

## Packet for moneysweep-pr

For every point the pilot is not affected, and the maintainers of `moneysweep-pr` decide.

#### M-1. Municipio totals are a display grouping, not a join key

- **Now.** The layer manifest calls the municipio "the spatial key every layer joins on". The federation's join rules, also in this repository, forbid municipality as the primary federation key.
- **Change.** Correct the note: municipio totals group records for display; anything that crosses repositories goes through `Cell_ID`, the number of a cell in the federation's grid. Keep the Grid Cells view.
- **Why.** A municipio map would otherwise pass as a join.
- **Evidence.** T1 `moneysweep-pr/exports/gis/layer_manifest.json:12`; `moneysweep-pr/dashboard/src/components/GridCellProfile.jsx:88`. T2 `moneysweep-pr/docs/SPATIAL_OVERLAY_JOIN_RULES.md:21`.

#### M-2. Coordinates for one layer, or a contextual map only

- **Now.** Three of six layers have no geometry. The other three are blocked because no coordinates are committed. The dashboard states that it has no map.
- **Change.** Commit coordinates for at least one layer first, or plan a contextual map: municipio totals beside a table, no workspace.
- **Not a way out.** The centre of the municipio is no position for a project. `spiderweb-pr` already turns concession projects of this repository into points, from its airport registry only, and refuses the centroid on purpose.
- **Why.** Modes and docks around an empty map help nobody.
- **Evidence.** T1 `moneysweep-pr/exports/gis/layer_manifest.json:3-68`; `spiderweb-pr/readiness/ppp_geometry.py:16-25`. T2 `moneysweep-pr/dashboard/README.md:12-13`.

#### M-3. The design release and its check move together

- **Now.** The dashboard pins design release 0.4.1, older than the overlay parts. A script fails for any other version.
- **Change.** Move the pin and the script to 0.6.0 in one change, once the hub has tagged it (point H-11 of its packet).
- **Why.** The overlay panel and its toggle exist only from 0.6.0-rc.2 on.
- **Evidence.** T1 `moneysweep-pr/dashboard/package.json:29`; `moneysweep-pr/dashboard/scripts/verify-federation-design-package.mjs:9-10`, `:21-31`.

#### M-4. Adopt the contract files before publishing a layer record

- **Now.** `spiderweb-pr` lists this repository in every spatial contract, and its capability matrix counts it among the four GIS repositories. The repository holds none of the files, only a layer manifest format of its own.
- **Change.** Copy the contract files from `spiderweb-pr` once there is only one text of version 1.0 (point S-3 of its packet). The other way is to publish only a workspace manifest and to say that it is not a contract record.
- **Why.** Its layers cannot be checked against the contract today.
- **Evidence.** T1 `spiderweb-pr/schemas/gis_layer_catalog_v1.schema.json:24`; `moneysweep-pr/schemas/gis_layer_manifest.schema.json:1-5`; search of its folder `schemas`, 2026-12-23. T2 `spiderweb-pr/docs/FEDERATION_GIS_CAPABILITY_MATRIX_v1.md:5-10`.

#### M-5. Decide the sidebar branch together with shell adoption

- **Now.** The branch `claude/sidebar-design-federation-apps-43elbm` (commit `215fc05b4d1f5594c2128483fb502e40c0a5c351`) adds a sidebar of its own. Its navigation list lacks the Grid Cells entry that `main` has.
- **Change.** One decision: adopt the shared shell, or take the branch after merging `main` into it.
- **Why.** Adopting the shell later throws the branch away.
- **Evidence.** T1 `moneysweep-pr/dashboard/src/pages/Dashboard.jsx:77` on `main`; a search of the branch for the entry, 2026-12-23, found nothing.

#### M-6. One record can mix two places

- **Now.** The handoff asks to keep registered addresses, performance locations and project locations apart. The attribution step gives each record one municipio, one ZIP code and one coordinate pair, each chosen from its own list of input columns. `geo_attribution_source` names the input column of the municipio only. Run on 2026-12-23 with two invented records:

| Place of performance | Recipient | Result |
|---|---|---|
| Ponce | San Juan, 00901 | Municipio Ponce, ZIP code 00901 |
| Empty | San Juan, 00901 | Municipio unknown, ZIP code 00901. The comment in the code promises the next filled column |

- **Change.** Store the kind of place with each value, and take municipio, ZIP code and coordinates from the same kind. Choose per record, as the comment says, or correct the comment.
- **Why.** On a map, one record would stand in two places, or in none.
- **Evidence.** T1 own run; `moneysweep-pr/moneysweep/runtime/geo_attribution.py:15`, `:34-43`, `:45-76`, `:176-182`, `:249-255`.

---

## Packet for centinelas-pr

For every point the pilot is not affected, and the maintainers of `centinelas-pr` decide.

#### C-1. A CI check forbids every map

- **Now.** The runtime receipt, a record that a browser test writes, asserts "no map surface on any route". The CI job fails when a fresh run differs from the committed receipt.
- **Change.** When a map is wanted, change the assertion and the receipt in the same pull request: which route may have a map, and whose geometry it draws. The rule names `spiderweb-pr` as the geometry authority, the only publisher of canonical shapes.
- **Why.** The first map fails the check, and the quick way out is to weaken it.
- **Evidence.** T1 `centinelas-pr/frontend/tests/runtime-receipt.spec.mjs:12-13`, `:48`, `:120-130`; `centinelas-pr/.github/workflows/gui-runtime-receipt.yml:51-61`.

#### C-2. No live signal has a municipio

- **Now.** `municipalities` is empty in 93 of 93 rows of `centinelas-pr/data/signals/live_signals.jsonl`. The ledger script says that nothing resolves it yet. The enrichment module leaves the municipio to `moneysweep-pr` on purpose.
- **Change.** Decide which of the two repositories resolves it, and where the result is stored.
- **Why.** Until then there is nothing to place on a map.
- **Evidence.** T1 the file, counted 2026-12-23; `centinelas-pr/scripts/build_signal_ledger.py:54`; `centinelas-pr/src/centinelas/classify/enrich.py:16-18`.

#### C-3. Decide the sidebar branch together with shell adoption

- **Now.** The branch `claude/sidebar-design-federation-apps-43elbm` adds a sidebar of its own (commit `c3d8def7cf322573f24fff8e5df77b88d5eb9a71`). The application pins design release 0.3.0 and Tailwind 3.
- **Change.** One decision: adopt the shared shell, which moves the design release and Tailwind as well, or take the branch.
- **Why.** Adopting the shell later throws the branch away.
- **Evidence.** T1 `centinelas-pr/frontend/package.json:22`, `:56`. T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:52-54`.

#### C-4. Correct the "diagnostic-only" texts

- **Now.** `centinelas-pr/README.md:3-7` and `:361-363` (T2) call the application a diagnostic tool.
- **Change.** Say that it is the complete application for its own domain. This is step 10 of the adoption list and does not wait for the shell release (T2 `thehub-pr/docs/FEDERATION_GUI_STANDARD.md:544-548`).
- **Why.** ADR 0014 is accepted and calls these banners untrue (T2 `thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md:23`, `:40`).

#### C-5. No contract record before the lists are widened

- **Now.** The spatial contracts name the repositories that may publish a record. `centinelas-pr` is named in none of the nine and holds none of the files.
- **Change.** Until `spiderweb-pr` has widened the lists (point S-2 of its packet), publish only a workspace manifest and say that it is not a contract record. Then copy the files.
- **Why.** Every one of the nine schemas rejects a record from this repository today.
- **Evidence.** T1 `spiderweb-pr/schemas/federation_spatial_layer_v1.schema.json:10`; `spiderweb-pr/schemas/gis_layer_catalog_v1.schema.json:24`; search of the repository, 2026-12-23.
