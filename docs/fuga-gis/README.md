# FUGA GEN0: the documents of Wave 0

**PROPOSAL. Not accepted by the federation. Written for the AguaYLuz-PR pilot; nothing here changes another repository.**

2026-12-23. "FUGA" is a provisional name.

| Repository | Commit that the line numbers refer to | Read |
|---|---|---|
| `aguayluz-pr` | `d5120e9f187c5cf0aa19b73721002bd7dec219c1` | 2026-12-23 |

The owner's request, called the handoff here, asks for an audit first. This folder holds the audit and the proposal that came out of it: what the maps of the federation can do today, how one map workspace should work, and what has to be settled first. The pilot is the page `/map` of this repository. Its code is written on the same branch.

## What is decided, and what is not

| State | What |
|---|---|
| Decided by the owner | This audit (Wave 0) and the pilot (Wave 1), in one pull request that stays unmerged. By approving the plan, the owner also accepted five departures from a rule or from the handoff ([ARCHITECTURE_RECONCILIATION.md](ARCHITECTURE_RECONCILIATION.md#9-where-the-pilot-departs-and-why)) |
| Proposed, accepted by nobody yet | The specification as a rule for the federation, the modes for the other repositories, and one change in the order of the waves |
| Asked of others | The points in the packets. None has been sent |
| Not in the pilot | Land use as a mode that can be selected; streets, imagery or terrain without a network; split view and swipe; 3D objects, 4D and historical change; a switch to Spanish; a tool rail in place of the sidebar (the pilot has both); detachable backdrop and title cards; a tested native window; a build for Intel Macs |

## What waits for the owner

| Decision | What waits | Read |
|---|---|---|
| Send the packets, which are the requests to the hub and to the five sibling repositories | The merge of the pilot and every later wave | [UPSTREAM_PACKETS.md](UPSTREAM_PACKETS.md) |
| Say who gives the independent evidence that a merge needs | The merge of the pilot | [ARCHITECTURE_RECONCILIATION.md](ARCHITECTURE_RECONCILIATION.md#1-what-needs-a-decision) |
| Merge pull request 536 before 2027-02-02, or extend the entry that it retires | From that day, every pull request here | [MIGRATION_VECTORS.md](MIGRATION_VECTORS.md#wave-1-aguayluz-pr) |
| Set limits for mode switch, time step and panel resize, which nothing measures today | The performance gate of the pilot | [WORKSPACE_SPECIFICATION.md](WORKSPACE_SPECIFICATION.md#13-performance) |
| Do the contract work in `spiderweb-pr` before Wave 2, or keep the order of the handoff | Wave 2 | [MIGRATION_VECTORS.md](MIGRATION_VECTORS.md#the-proposed-change-of-order) |
| Say what `SACI_PR`, `SW4DI`, `VEE`, `PR_PROJECT_REGISTRY` and the other undefined terms mean | Waves 2, 3, 4 and 7 | [ARCHITECTURE_RECONCILIATION.md](ARCHITECTURE_RECONCILIATION.md#8-terms-without-a-recorded-definition) |
| Tag design release 0.6.0 | The pins in Waves 2 and 4 | [UPSTREAM_PACKETS.md](UPSTREAM_PACKETS.md#h-11-tag-design-release-060) |
| Say whether the map may draw the positions of PRASA's tanks, pump stations, plants, intakes and wells. HORNE LLP, not PRASA, published them for everyone; the USGS keeps such positions back with a "sensitivity concern" | The state of gate GIS-16 for these layers | [MIGRATION_VECTORS.md](MIGRATION_VECTORS.md#found-on-the-way-not-opened) |
| Name a source for land use data, or leave that mode closed | The mode `land_use`, which cannot be selected | [MODE_AND_LAYER_REGISTRIES.md](MODE_AND_LAYER_REGISTRIES.md#1-in-one-page) |
| Transparencia Electoral and CatalogoDigital: NOT AUDITED: owner authorization required | Wave 5 | [MIGRATION_VECTORS.md](MIGRATION_VECTORS.md#wave-5-transparencia-electoral-and-catalogodigital) |

Two defaults stand unless the owner changes them. A Guest cannot save a layout ([ARCHITECTURE_RECONCILIATION.md](ARCHITECTURE_RECONCILIATION.md#9-where-the-pilot-departs-and-why), row 3). A measured value of the pilot may be at most 20 % above that of `main` ([WORKSPACE_SPECIFICATION.md](WORKSPACE_SPECIFICATION.md#13-performance)).

Each later wave also needs an approval of its own. What the hub or a sibling repository decides is in [ARCHITECTURE_RECONCILIATION.md](ARCHITECTURE_RECONCILIATION.md#1-what-needs-a-decision).

## The files

| File | Deliverable of the handoff | Question it answers | Read first by |
|---|---|---|---|
| [CAPABILITY_INVENTORY.md](CAPABILITY_INVENTORY.md) | 1. Federation GIS capability inventory | What can each map do today, and what can the pilot reuse? | Builders |
| [ARCHITECTURE_RECONCILIATION.md](ARCHITECTURE_RECONCILIATION.md) | 2. Repository-specific architecture reconciliation | Where do the handoff, the rules and the code disagree, and who decides? | Owner |
| [WORKSPACE_SPECIFICATION.md](WORKSPACE_SPECIFICATION.md) | 3. Federation GIS design specification | How should a map workspace behave, and which data fields does it use? | Builders, maintainers |
| [MODE_AND_LAYER_REGISTRIES.md](MODE_AND_LAYER_REGISTRIES.md) | 4. Program-specific mode and layer registries | Which modes and layers are there, one by one? | Builders |
| [SITEMAPS.md](SITEMAPS.md) | 5. Program-specific sitemap diagrams | Which pages and panels exist now and later? | Builders |
| [MIGRATION_VECTORS.md](MIGRATION_VECTORS.md) | 6. Migration vectors and dependency matrix | In which order do the repositories follow, what stops each one, and what depends on what? | Owner |
| [UPSTREAM_PACKETS.md](UPSTREAM_PACKETS.md) | 2 and 3, addressed to others | What is each other repository asked to change? | Maintainers of the hub and the siblings |

Deliverables 7 to 13 are the pilot itself, its release candidates, its receipts (the records of its test runs), the release manifest and the rollback instructions. They come with the code.

## Status on 2026-12-23

- The documents are a first version. Nothing in them is certified or accepted.
- No packet has been sent. No other repository has been changed.
- The pilot is being built. It is not merged, tagged or released. What a merge needs is in [MIGRATION_VECTORS.md](MIGRATION_VECTORS.md#wave-1-aguayluz-pr).

## Scope

- Read: the hub `thehub-pr`, the six producers `aguayluz-pr`, `centinelas-pr`, `moneysweep-pr`, `ovnis-pr`, `skywatcher-pr`, `spiderweb-pr`, and `mucaro-ai`, which is adjacent and not a federation member.
- Transparencia Electoral and CatalogoDigital: NOT AUDITED: owner authorization required.
- CorilloFinder: excluded.

## How the documents are kept true

- **A line number holds only at the commit named in the same document.** `main` of this repository moves several times an hour. Look a line up like this, inside a clone of the repository in question:

  ```
  git show <commit>:<path>
  ```

- **T1 and T2.** T1 marks code, data files, CI records and measurements. T2 marks documents. If the two disagree, T1 counts, and the document is repaired.
- **CI checks paths, not line numbers.** On every pull request the documentation check fails if a change leaves a document pointing at a path of this repository that no longer exists (T1 `.github/workflows/docs-sync.yml:25-27`, `:58`; T2 `CONTRIBUTING.md:68-72`). A path in another repository starts with the name of that repository, and nothing checks it.
- **A citation is renewed together with its commit**, never the line number alone.
- **The registries are generated again from the code** once the modes are built, and the specification is corrected wherever the build proves it wrong.
- **Before a wave starts, its repository is read again.** These documents describe one day.
- **An accepted rule of the federation counts more than these documents.** Where they differ, the documents are wrong or are a request to change the rule. The packets say which.
