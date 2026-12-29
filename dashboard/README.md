# AguaYLuz-PR Dashboard

> **Complete application for its own domain (ADR 0014).** This repo's dashboard is
> the supported application for water, wastewater, power and outage monitoring, and
> it works without the hub. Views that combine several producers live in the hub app
> (`thehub-pr/server/frontend`). See
> `thehub-pr/docs/adr/0014-spoke-guis-are-complete-domain-apps.md`.

Local-only React dashboard for the AguaYLuz water & power continuity module.
Same federation process — Vite + React (JSX) + Tailwind + shadcn/ui + react-query,
auth stripped, **MapLibre GL** map, shared design system via
`@pr-federation/react`. This module carries **real** data (`federation.json` gate
`federation_readiness_gate.ready_for_hub_live_execution` is `true`), so nothing
here is synthetic.

## Run

```bash
# 1. Backend (from repo root) — thin FastAPI over the canonical JSONL + GeoJSON, on :8000
pip install -r server/backend/requirements.txt   # fastapi, uvicorn (stdlib otherwise)
uvicorn server.backend.main:app --reload --port 8000

# 2. Frontend (this dir) on :5173
npm install
npm run dev
```

Open http://localhost:5173. (`VITE_API_BASE` overrides the API base; default
`http://localhost:8000`.)

## What it shows

Counts below are the current corpus; every figure the UI displays is read from
the backend, so they track the data rather than this file.

- **Overview** — corpus coverage (mapped vs geometry-less assets, municipio join
  rate, active alerts), sector cards, reservoir trend, recent events.
- **Map** — geolocated assets in five layers (power, water infrastructure, water
  monitoring sites, wastewater, other), each with bubbles of its own, over the 78
  municipio boundaries, plus an opt-in **alert layer** colored by severity
  (life-safety criticals can be isolated). The map opens on the whole of Puerto
  Rico and fills the window behind the header, KPI strip, navigation panel and a
  floating, hideable assets list; its own panels and controls keep to the part
  those leave uncovered. The layers and the view a person chose stay while another
  page is open and are there again after a reload: the installed app keeps them in
  its data folder, a server started from this repository leaves that to the
  browser, and nothing is kept for a Guest. A link to the map shows what it names
  and changes none of that; only what the person then changes is kept. With that
  first change the address becomes `/map`, a note says that the view of the link
  is not saved, and the link is one step back in the browser's history. Two
  windows that save at the same moment keep each other's choices. Data that
  cannot be read is called unavailable, with the reason, and never shown as zero;
  a layer that the map could not draw can be offered to it again with "Try again".
  A date that its source wrote as midnight UTC although it means a day (EPA's
  water-quality violations, OSHA's inspections) counts as that day in Puerto Rico.
  The button "Workspace modes and views" in the header opens the controls of the
  map: modes and saved views, the list of all layers, the timeline, a chart and
  a table of the records on the map, the data sources and the watershed answer.
  Each of them can also be docked at the left, the right or the bottom of the map;
  the assets list, the cards of the map and its spatial tools are hidden while a
  dock is open.
  These controls read the same data as the map, so they say the same about it:
  a part that could not be read is called missing, not zero. A dock that the page
  closes for lack of room is not a change of the person, so it is not saved and
  a link stays in the address. "Map only" (Alt+M) hides everything but the map.
  The outlines and names of the municipios come with the app, so there is a map
  without the network. Hovering
  an asset, service event, alert or river gauge previews its whole record at once,
  on the side of the map with fewer pins (overlapping pins are stepped through with
  arrows or a list); clicking opens the full record: the asset drawer for an asset
  or a gauge linked to one, the alert page for an alert, and the full panel for a
  service event or any other gauge. The footer states mapped **of total**: a large
  share of the corpus (canal segments, historic aqueduct alignments) has no
  geometry and is reachable only from the assets table.
- **Assets** — the full corpus with type, **subtype**, status, needs-review and
  **unmapped-only** filters; all filters are URL-synced, so a filtered view is
  shareable. Rows flag assets that never appear on the map.
- **Alerts** — the operational alert layer (`docs/ALERT_SYSTEM.md`): the
  data-driven `AlertEvent`s promoted from ingested signals, faceted by module,
  status, review state, evidence tier, and life-safety criticality. Detail view
  carries validation notes (VAL-001..010), structural flags, gap status, linked
  assets, and dependency edges.
- **Outages** — service events (outages, interruptions) with affected area,
  municipio/zone, and customer counts.
- **Monitoring** — one tab per domain: Rivers & Floods, Reservoirs, Rain & Drought,
  Groundwater, Coastal, Power, Incidents, and Map & Coverage. A panel shows one
  stream at a time, a row per station, with one time line that reads every row at
  the same moment. Strips cover the past only and gaps stay blank. "New tab" makes
  a tab of streams from any domain (kept in this browser), and from 1280 px a
  second tab opens alongside. The view is in the URL:
  `?tab=&stream=&range=&site=&split=`. Below the board, the recharts series keeps
  its statistics, shaded gaps and >2σ flags. `src/lib/monitoring-domains.js` says
  which stream belongs to which tab; reservoir, groundwater, coastal, drought and
  precipitation streams stay empty until their ingests have run.
- **Review** — records pending human adjudication, with severity/tier.
- **System & Tools** — which backend channels are configured (auth, Slack, ntfy,
  email, AI, Sentry), the freshness of every canonical output and corpus, and the
  operator actions (run federation export, send status alert, open status report).
  Each tool states its precondition instead of failing at click time.
- Header KPIs from `/health` + `outputs/hub_export.json` (coverage %, readiness).

## Title fonts

Page titles, section titles and big numbers use the `font-heading` class, and the
page's domain picks the typeface: JetBrains Mono on the electricity, outage and
alert pages, Instrument Serif everywhere else. `src/lib/page-font.js` maps a route
to its font (new routes default to serif) and `src/index.css` defines the two.
Everything else, including navigation, tables, buttons and field labels, stays in
Inter. The tabs on the Monitoring board set their own font.

## Backend (`server/backend/main.py`)

Reads `data/*.jsonl` (`utility_assets`, `service_events` + `aee_incidents`,
`alert_events` + its dependency/gap sidecars, and the reservoir / groundwater /
coastal reading series), `data/geo/pr_municipios.geojson`, and
`outputs/{hub_export,review_queue}.json` — stdlib only, no DB. CORS allows
`:5173`.

Endpoints the dashboard consumes: `/health`, `/assets*`, `/events*`, `/alerts*`
(list, detail, facets, `.geojson`, dependencies, gaps), `/readings`,
`/review-queue*`, `/summary`, `/summary/sectors`, `/summary/coverage`,
`/system/status`, `/export/report.html`. The map also reads `/gis-workspace/*`
([`docs/GIS_VIEWER_API.md`](../docs/GIS_VIEWER_API.md)): what each layer holds,
and the layers and view the person left.

## Offline export

`npm run build:export` (`VITE_OFFLINE=1`) writes a single self-contained
`export-standalone/index.html` that opens over `file://`. It resolves data from
the baked `src/lib/snapshot.json` instead of fetching; keys are API paths
(`/health`, `/assets`, `/alerts`, …). The committed snapshot is `{}`, so a standalone
export is only as populated as the snapshot you bake before building. Where a path is
absent, a layer of the map says that the saved copy does not include its data, and the
rainfall table says that it is unavailable; most other lists are empty. The basemap that
ships with the app (land, outlines and names) is missing there too: a browser does not let
a page opened from the disk read the files beside it. The desktop app is the one to use
without a network.
