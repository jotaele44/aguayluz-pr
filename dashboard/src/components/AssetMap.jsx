import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { Activity, ChevronDown, Layers, MapPinned, Satellite } from 'lucide-react'
import { useSpatialTools, SpatialToolsPanel } from './SpatialToolsPanel'
import { GisViewerControls, useGisViewer } from './GisViewerControls'
import { PinInfoPanel, bindPinHover, featuresAt, featuresToItems, pinPanelSide, usePinPanel } from './pin-info'
import { NO_INSETS, insetOffset } from '@/components/gis-workspace/frame/overlayParts'
import { createGisClient } from '../lib/gis/gisApi'
import { createNetworkClient } from '../lib/gis/networkApi'
import { API_BASE } from '../lib/api'
import NwsOverlayToggles from './NwsOverlayToggles'
import {
  NWS_CLOUDGIS_OVERLAYS, OVERLAY_ATTRIBUTION, OVERLAY_REFRESH_MS,
  overlayForEvent, overlayLayerId, overlaySourceId, overlayTileUrl,
} from '@/lib/nws-cloudgis-overlays'

// maplibre-gl 6 is ESM-only and loads its worker from a separate module that
// it locates through `import.meta.url`, which a bundle does not preserve. Hand
// it the self-contained worker chunk that Vite's worker pipeline emits instead
// (plain `?url` would ship the worker without the shared chunk it imports).
maplibregl.setWorkerUrl(maplibreWorkerUrl)

// Resolve against the configured base so it works in the normal build
// (served from '/') and the VITE_OFFLINE single-file file:// export (base './').
const MUNICIPIOS_URL = new URL('geo/pr_municipios.geojson', document.baseURI).href
const BARRIOS_URL = new URL('geo/pr_barrios.geojson', document.baseURI).href

// AWS's free public elevation tile set — no API key, same free-public-tile
// precedent as the OSM/Esri raster basemaps already used above.
const TERRAIN_DEM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'

const BASE_STYLE = {
  version: 8,
  glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://a.tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors',
    },
    satellite: {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      attribution: '© Esri World Imagery',
    },
  },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': '#020617' } },
    {
      id: 'osm',
      type: 'raster',
      source: 'osm',
      paint: {
        'raster-opacity': 0.74,
        'raster-saturation': -0.72,
        'raster-contrast': -0.15,
        'raster-brightness-max': 0.68,
      },
    },
    {
      id: 'satellite',
      type: 'raster',
      source: 'satellite',
      layout: { visibility: 'none' },
      paint: { 'raster-opacity': 0.9 },
    },
  ],
}

const EMPTY = { type: 'FeatureCollection', features: [] }

// NWS flood category colours for NWPS river/reservoir gauges (aligned with the
// NWS Hydromet page badges). Categories without a published threshold stay grey.
const GAUGE_CATEGORY_COLOR = [
  'match', ['get', 'flood_category'],
  'major', '#d946ef',
  'moderate', '#ef4444',
  'minor', '#f97316',
  'action', '#facc15',
  'no_flooding', '#22c55e',
  'low_threshold', '#38bdf8',
  '#64748b',
]
const GAUGE_LEGEND = [
  { label: 'Major flood', color: '#d946ef' },
  { label: 'Moderate flood', color: '#ef4444' },
  { label: 'Minor flood', color: '#f97316' },
  { label: 'Action stage', color: '#facc15' },
  { label: 'Below flood stage', color: '#22c55e' },
  { label: 'Low water', color: '#38bdf8' },
  { label: 'No thresholds / stale', color: '#64748b' },
]
const PR_CENTER = [-66.4, 18.22]
const TYPE_HEX = {
  power: '#f59e0b',
  water: '#38bdf8',
  wastewater: '#10b981',
  telecom: '#a78bfa',
  fuel: '#fb7185',
  other: '#64748b',
}
const TYPE_COLOR = [
  'match', ['get', 'asset_type'],
  'power', TYPE_HEX.power,
  'water', TYPE_HEX.water,
  'wastewater', TYPE_HEX.wastewater,
  'telecom', TYPE_HEX.telecom,
  'fuel', TYPE_HEX.fuel,
  TYPE_HEX.other,
]

// Operational alert severity (0-5) -> marker color. Matches alertSeverityMeta() in
// lib/format.js so the map legend and the alerts list read the same.
const SEVERITY_COLOR = [
  'match', ['to-string', ['get', 'severity']],
  '5', '#dc2626',
  '4', '#ef4444',
  '3', '#fb923c',
  '2', '#f59e0b',
  '1', '#94a3b8',
  '#64748b',
]

// Drought category (-1 = no designation, 0-4 = USDM D0-D4) -> municipio fill color.
// Mirrors droughtCategoryMeta()'s dot colors in lib/format.js exactly, the same way
// SEVERITY_COLOR above duplicates alertSeverityMeta() rather than importing it (MapLibre
// paint expressions can't call JS functions). Feature-state is only set for municipios
// MapPage.jsx actually has a drought reading for (`droughtByGeoid`); anything else keeps
// the flat outline fill so "no data fetched yet" never reads as "no drought designation".
const NO_DROUGHT_DATA_FILL = '#0f172a'
const DROUGHT_FILL_COLOR = [
  'case', ['==', ['feature-state', 'drought_category'], null], NO_DROUGHT_DATA_FILL,
  ['match', ['feature-state', 'drought_category'],
    -1, '#64748b',
    0, '#ffff00',
    1, '#fcd37f',
    2, '#ffaa00',
    3, '#e60000',
    4, '#730000',
    NO_DROUGHT_DATA_FILL,
  ],
]
// Matches the base look (flat, barely-there wash) until a municipio actually has a
// drought reading, then reads as an intentional tint rather than a color glitch.
const DROUGHT_FILL_OPACITY = [
  'case', ['==', ['feature-state', 'drought_category'], null], 0.08,
  0.55,
]

// Event-count choropleth for GET /municipios/event_density. Breaks are quartile-based
// against the actual corpus (78 municipios, counts ranging 1-1851, quartiles ~78/193/445)
// rather than round numbers, so the four buckets are roughly equal-sized rather than
// mostly-one-color. Same null-safe pattern as DROUGHT_FILL_COLOR: a municipio with no
// aggregate yet (endpoint not loaded, or genuinely zero events) keeps the flat wash.
const EVENT_DENSITY_FILL_COLOR = [
  'case', ['==', ['feature-state', 'event_count'], null], NO_DROUGHT_DATA_FILL,
  ['step', ['feature-state', 'event_count'],
    '#1e3a5f',
    80, '#2563eb',
    200, '#f59e0b',
    450, '#dc2626',
  ],
]
const EVENT_DENSITY_FILL_OPACITY = [
  'case', ['==', ['feature-state', 'event_count'], null], 0.08,
  0.55,
]

// Stage IV 1-day municipio mean rainfall (inches) for the "Rainfall" fill. The top break
// is the heavy-rain alert threshold (stage_iv_qpe.HEAVY_RAIN_MEAN_IN); feature-state is
// only set for municipios the latest Stage IV day actually summarised.
const RAINFALL_FILL_COLOR = [
  'case', ['==', ['feature-state', 'rain_in'], null], NO_DROUGHT_DATA_FILL,
  ['step', ['feature-state', 'rain_in'],
    '#334155',
    0.1, '#7dd3fc',
    0.5, '#38bdf8',
    1, '#2563eb',
    2, '#7c3aed',
    3, '#db2777',
  ],
]
const RAINFALL_FILL_OPACITY = [
  'case', ['==', ['feature-state', 'rain_in'], null], 0.08,
  0.6,
]
const RAINFALL_LEGEND = [
  { label: '≥ 3 in · heavy-rain alert', color: '#db2777' },
  { label: '2–3 in', color: '#7c3aed' },
  { label: '1–2 in', color: '#2563eb' },
  { label: '0.5–1 in', color: '#38bdf8' },
  { label: '0.1–0.5 in', color: '#7dd3fc' },
  { label: '< 0.1 in', color: '#334155' },
]

// Pin information panel. Hovering a pin previews every field of its record at
// once, on the side of the map with fewer pins (clusters included); clicking
// opens the full view. Pin records come from ingested feeds (an alert's
// source_title originates in a third-party feed), so the panel renders them
// through React as text and links only absolute http(s) URLs: nothing in a
// record is ever parsed as HTML.
const PIN_LAYERS = ['assets-dot', 'events-dot', 'alerts-dot', 'gauges-dot']
const SIDE_LAYERS = [...PIN_LAYERS, 'clusters']
const PIN_LAYER_LABELS = {
  'assets-dot': 'Asset',
  'events-dot': 'Service event',
  'alerts-dot': 'Alert',
  'gauges-dot': 'River gauge',
}
const PIN_RECORD_OPTIONS = {
  'assets-dot': { titleKey: 'asset_name', subtitleKey: 'municipality' },
  'events-dot': { titleKey: 'event_id', subtitleKey: 'event_type' },
  'alerts-dot': { titleKey: 'source_title', subtitleKey: 'module_id' },
  'gauges-dot': { titleKey: 'name', subtitleKey: 'flood_category' },
}
const pinRecordOptions = (item) => PIN_RECORD_OPTIONS[item?.layerId]

function sameItems(a, b) {
  return a.length === b.length && a.every((item, i) => item.id === b[i].id)
}

// The page's whole record for a pin, plus whatever the map feature adds that the
// record lacks (an event's derived coordinate_source, for one).
function withFeatureExtras(record, properties) {
  if (!record) return properties
  const extras = Object.fromEntries(Object.entries(properties ?? {}).filter(([key]) => !(key in record)))
  return { ...record, ...extras }
}

// A gauge opens its asset's detail only when the NWPS site is linked to one.
// MapLibre hands a null property back as null or, from some sources, 'null'.
function linkedAssetId(properties) {
  const id = properties?.asset_id
  return id && id !== 'null' ? id : null
}

function featureId(feature) {
  return feature?.properties?.asset_id ?? feature?.properties?.id
}

function averageCoordinates(features) {
  const pts = features
    .map((f) => f?.geometry?.coordinates)
    .filter((c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))
  if (!pts.length) return null
  return [pts.reduce((sum, c) => sum + c[0], 0) / pts.length, pts.reduce((sum, c) => sum + c[1], 0) / pts.length]
}

function directEventCoordinates(event) {
  const lat = Number(event?.lat)
  const lon = Number(event?.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  return [lon, lat]
}

export function eventFeatureCollection(events, assetRows, assetFeatures) {
  const byAsset = new Map(assetFeatures.map((f) => [featureId(f), f]))
  const byMunicipio = new Map()
  for (const f of assetFeatures) {
    const municipio = f?.properties?.municipality
    if (!municipio) continue
    if (!byMunicipio.has(municipio)) byMunicipio.set(municipio, [])
    byMunicipio.get(municipio).push(f)
  }
  const rowsByAsset = new Map(assetRows.map((a) => [a.asset_id, a]))

  const features = []
  for (const event of events || []) {
    let coords = directEventCoordinates(event)
    let coordinateSource = coords ? 'direct_event_coordinates' : null
    let coordConfidence = coords ? 'exact' : null
    if (!coords) {
      const linked = event.linked_asset_ids || []
      for (const id of linked) {
        const f = byAsset.get(id) || byAsset.get(rowsByAsset.get(id)?.asset_id)
        if (f?.geometry?.coordinates) {
          coords = f.geometry.coordinates
          coordinateSource = 'linked_asset'
          coordConfidence = 'approximate'
          break
        }
      }
    }
    if (!coords && event.municipality && byMunicipio.has(event.municipality)) {
      coords = averageCoordinates(byMunicipio.get(event.municipality))
      coordinateSource = coords ? 'municipality_asset_average' : null
      coordConfidence = coords ? 'approximate' : null
    }
    if (!coords) continue
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: coords },
      properties: {
        event_id: event.event_id,
        event_type: event.event_type,
        municipality: event.municipality,
        affected_area: event.affected_area,
        evidence_tier: event.evidence_tier,
        coordinate_source: coordinateSource,
        coord_confidence: coordConfidence,
        derived: coordinateSource !== 'direct_event_coordinates',
      },
    })
  }
  return { type: 'FeatureCollection', features }
}

function ControlButton({ active, children, onClick, tone }) {
  return (
    <button
      type="button"
      aria-pressed={Boolean(active)}
      onClick={onClick}
      className={`rounded border px-2 py-1 text-[11px] transition ${active ? `${tone} bg-slate-900` : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-300'}`}
    >
      {children}
    </button>
  )
}

// Map layer toggles -> gis-layer-catalog/1.0 layer ids (config/gis_layer_catalog.yaml).
const CATALOG_LAYER_BY_TOGGLE = {
  power: 'power_assets', water: 'water_assets', wastewater: 'wastewater_assets',
  municipios: 'municipios', barrios: 'barrios', alerts: 'alerts', gauges: 'river_gauges',
}
const TOGGLE_BY_CATALOG_LAYER = Object.fromEntries(Object.entries(CATALOG_LAYER_BY_TOGGLE).map(([t, id]) => [id, t]))
// Style sources that render exactly one catalog layer, so opacity and saved views can
// address them. The three asset layers share one clustered source, so they get no
// per-layer opacity (changing it would silently change the other two).
const SOURCE_BY_CATALOG_LAYER = { municipios: 'municipios', barrios: 'barrios', alerts: 'alert-events', river_gauges: 'river-gauges' }
const PR_HOME_VIEW = { center: [-66.45, 18.22], zoom: 8.2 }

// `insets`: how much of each map edge the page's floating chrome covers (see
// MapPage.jsx). The map always fills its box; the overlays below, MapLibre's
// controls, the pin panel and camera moves keep to the uncovered part.
// `children` are drawn in that uncovered frame too.
export default function AssetMap({ assets, assetRows = [], municipios, barrios, events = [], alerts, gauges, droughtByGeoid, rainByGeoid, rainfallDate, rainfallError, eventDensityByGeoid, eventDensityState, selectedAssetId, selectedMunicipio, onSelect, onMunicipioSelect, onAlertSelect, flyTo, insets = NO_INSETS, children = null }) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const readyRef = useRef(false)
  const spatialToolActiveRef = useRef(false)
  const droughtGeoidsRef = useRef(new Set())
  const rainGeoidsRef = useRef(new Set())
  const eventDensityGeoidsRef = useRef(new Set())
  const onSelectRef = useRef(onSelect); onSelectRef.current = onSelect
  const onMunicipioSelectRef = useRef(onMunicipioSelect); onMunicipioSelectRef.current = onMunicipioSelect
  const onAlertSelectRef = useRef(onAlertSelect); onAlertSelectRef.current = onAlertSelect
  const insetsRef = useRef(insets); insetsRef.current = insets
  const pinPanel = usePinPanel()
  const pinPanelRef = useRef(pinPanel); pinPanelRef.current = pinPanel
  // A phone (narrower than Tailwind's md breakpoint) starts with the layer list
  // folded so the map is not hidden behind it; after that it is the user's call.
  const [layersOpen, setLayersOpen] = useState(() => window.innerWidth >= 768)
  const layersBodyId = useId()
  // Alerts start off: they are the densest layer (the SDWIS-derived contamination
  // history dominates), so they are opt-in rather than burying the asset dots.
  // muniFillMode replaces a boolean droughtTint: fill-color/fill-opacity are one paint
  // property each and can't honor two independent tints at once, so the municipio fill
  // is a single-select of 'off' | 'drought' | 'event_density' (drought stays the
  // pre-existing default). Barrios (sub-municipal boundaries) start off: event-density
  // data is only aggregated at municipio granularity today (see MapPage.jsx), so a
  // barrio outline alone would only add visual noise, not more signal.
  const [layers, setLayers] = useState({ power: true, water: true, wastewater: true, other: true, municipios: true, barrios: false, events: true, review: false, alerts: false, gauges: false, criticalAlertsOnly: false, muniFillMode: 'drought' })
  const [basemap, setBasemap] = useState('osm')
  // Display-only NWS CloudGIS overlays: off by default so the map makes no request to
  // the NWS host until someone asks for it.
  const [nwsOverlays, setNwsOverlays] = useState({})
  // Per active overlay: { state: 'loading' | 'live' | 'error', at, message } — from the
  // map's own tile events, so a recovered overlay reads live again and a hung one never does.
  const [nwsOverlayStatus, setNwsOverlayStatus] = useState({})
  const [showTerrain, setShowTerrain] = useState(false)
  const [showTools, setShowTools] = useState(false)
  const [mapReady, setMapReady] = useState(false)
  // Set when the browser cannot create the map (e.g. no WebGL2); the page then
  // shows why instead of going blank.
  const [mapFailed, setMapFailed] = useState(null)

  const assetFeatures = assets?.features ?? []
  const visibleAssets = useMemo(() => {
    const enabled = new Set(Object.entries(layers).filter(([, active]) => active).map(([k]) => k))
    const rowsById = new Map(assetRows.map((a) => [a.asset_id, a]))
    const features = assetFeatures.filter((f) => {
      const p = f.properties || {}
      const type = p.asset_type || 'other'
      const bucket = ['power', 'water', 'wastewater'].includes(type) ? type : 'other'
      if (!enabled.has(bucket)) return false
      if (layers.review) {
        const row = rowsById.get(p.asset_id) || p
        return row.review_status === 'needs_review' || row.status === 'needs_review'
      }
      return true
    })
    return { type: 'FeatureCollection', features }
  }, [assetFeatures, assetRows, layers])

  const selectedAsset = useMemo(() => {
    const match = assetFeatures.find((f) => featureId(f) === selectedAssetId)
    return { type: 'FeatureCollection', features: match ? [match] : [] }
  }, [assetFeatures, selectedAssetId])

  const eventGeo = useMemo(() => eventFeatureCollection(events, assetRows, assetFeatures), [events, assetRows, assetFeatures])

  // Alerts carry their own coordinates from the promoter, so unlike events they need
  // no asset/municipio approximation — only the critical filter.
  const alertGeo = useMemo(() => {
    const features = alerts?.features ?? []
    return {
      type: 'FeatureCollection',
      features: layers.criticalAlertsOnly
        ? features.filter((f) => f.properties?.is_critical)
        : features,
    }
  }, [alerts, layers.criticalAlertsOnly])

  // A map feature carries only part of its record; the pin panel shows all of it.
  const rowsById = useMemo(() => new Map(assetRows.map((a) => [a.asset_id, a])), [assetRows])
  const eventsById = useMemo(() => new Map((events || []).map((e) => [e.event_id, e])), [events])
  const pinItemsRef = useRef(null)
  pinItemsRef.current = (features) => {
    const pins = (features ?? []).filter((feature) => !feature?.properties?.cluster)
    return featuresToItems(pins, { layerLabels: PIN_LAYER_LABELS }).map((item, i) => {
      const layerId = pins[i]?.layer?.id ?? null
      const props = item.properties
      const record = layerId === 'assets-dot' ? rowsById.get(props.asset_id)
        : layerId === 'events-dot' ? eventsById.get(props.event_id)
          : null
      return { ...item, layerId, properties: withFeatureExtras(record, props) }
    })
  }

  // The full view of a pin. An asset (or a gauge linked to one) opens the asset
  // detail drawer and an alert its own page, as before; a service event or an
  // unlinked gauge has no page, so the shared panel opens in full.
  const openPinRef = useRef(null)
  openPinRef.current = (items, index, side) => {
    const panel = pinPanelRef.current
    const item = items[index] ?? items[0]
    if (!item) return
    const assetId = item.layerId === 'gauges-dot' ? linkedAssetId(item.properties) : null
    if (item.layerId === 'assets-dot') {
      panel.close()
      onSelectRef.current?.(item.properties)
    } else if (assetId) {
      panel.close()
      onSelectRef.current?.({ asset_id: assetId })
    } else if (item.layerId === 'alerts-dot') {
      panel.close()
      onAlertSelectRef.current?.(item.properties)
    } else {
      panel.open({ items, index, side })
    }
  }

  const counts = useMemo(() => {
    const base = { power: 0, water: 0, wastewater: 0, other: 0 }
    for (const f of assetFeatures) {
      const type = f.properties?.asset_type || 'other'
      base[['power', 'water', 'wastewater'].includes(type) ? type : 'other'] += 1
    }
    return base
  }, [assetFeatures])

  useEffect(() => {
    if (!containerRef.current) return undefined
    let map
    try {
      map = new maplibregl.Map({ container: containerRef.current, style: BASE_STYLE, center: PR_CENTER, zoom: 8.25, minZoom: 7.2 })
    } catch (error) {
      setMapFailed(String(error?.message ?? error))
      return undefined
    }
    mapRef.current = map
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')

    // 'style.load' instead of 'load': the latter waits for raster tiles,
    // which never resolve offline, and the data layers would never appear.
    map.on('style.load', () => {
      // promoteId lets MapLibre feature-state key off geoid directly, so drought tinting
      // (below) needs no client-side geometry mutation — just setFeatureState per geoid.
      map.addSource('municipios', { type: 'geojson', data: municipios || MUNICIPIOS_URL, promoteId: 'geoid' })
      map.addSource('barrios', { type: 'geojson', data: barrios || BARRIOS_URL })
      map.addSource('assets', { type: 'geojson', data: visibleAssets || EMPTY, cluster: true, clusterMaxZoom: 10, clusterRadius: 36 })
      map.addSource('selected-asset', { type: 'geojson', data: selectedAsset })
      map.addSource('service-events', { type: 'geojson', data: eventGeo })
      map.addSource('alert-events', { type: 'geojson', data: alertGeo })
      map.addSource('river-gauges', { type: 'geojson', data: gauges || EMPTY })

      map.addLayer({
        id: 'muni-fill', type: 'fill', source: 'municipios',
        paint: { 'fill-color': DROUGHT_FILL_COLOR, 'fill-opacity': DROUGHT_FILL_OPACITY },
      })
      map.addLayer({
        id: 'muni-line', type: 'line', source: 'municipios',
        paint: { 'line-color': '#38bdf8', 'line-width': 0.7, 'line-opacity': 0.38 },
      })
      map.addLayer({
        id: 'barrios-line', type: 'line', source: 'barrios',
        layout: { visibility: 'none' },
        paint: { 'line-color': '#a78bfa', 'line-width': 0.5, 'line-opacity': 0.5, 'line-dasharray': [1, 1.5] },
      })
      map.addLayer({
        id: 'clusters', type: 'circle', source: 'assets', filter: ['has', 'point_count'],
        paint: {
          'circle-color': ['step', ['get', 'point_count'], '#0f766e', 30, '#2563eb', 80, '#f59e0b'],
          'circle-radius': ['step', ['get', 'point_count'], 14, 30, 18, 80, 24],
          'circle-opacity': 0.85,
          'circle-stroke-color': '#020617',
          'circle-stroke-width': 1,
        },
      })
      map.addLayer({
        id: 'cluster-count', type: 'symbol', source: 'assets', filter: ['has', 'point_count'],
        layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-size': 11 },
        paint: { 'text-color': '#f8fafc' },
      })
      map.addLayer({
        id: 'assets-dot', type: 'circle', source: 'assets', filter: ['!', ['has', 'point_count']],
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, 3.5, 10, 4.8, 13, 7],
          'circle-color': TYPE_COLOR,
          'circle-opacity': 0.9,
          'circle-stroke-color': '#020617',
          'circle-stroke-width': 1.1,
        },
      })
      map.addLayer({
        id: 'events-dot', type: 'circle', source: 'service-events',
        paint: {
          'circle-radius': 8,
          'circle-color': '#ef4444',
          'circle-opacity': 0.55,
          'circle-stroke-color': '#fbbf24',
          'circle-stroke-width': 1.2,
        },
      })
      // Hollow diamonds-by-stroke so alerts stay distinguishable from the filled
      // asset dots and the red/amber event dots at every zoom.
      map.addLayer({
        id: 'alerts-dot', type: 'circle', source: 'alert-events',
        layout: { visibility: 'none' },
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, 4, 10, 6, 13, 9],
          'circle-color': SEVERITY_COLOR,
          'circle-opacity': 0.28,
          'circle-stroke-color': SEVERITY_COLOR,
          'circle-stroke-width': ['case', ['get', 'is_critical'], 2.2, 1.2],
        },
      })
      // NWPS gauges: filled by NWS flood category; a thick ring marks a gauge in flood.
      map.addLayer({
        id: 'gauges-dot', type: 'circle', source: 'river-gauges',
        layout: { visibility: 'none' },
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 7, 4, 10, 6, 13, 9],
          'circle-color': GAUGE_CATEGORY_COLOR,
          'circle-opacity': ['case', ['get', 'observation_stale'], 0.35, 0.9],
          'circle-stroke-color': ['case', ['get', 'flooding'], '#fef3c7', '#020617'],
          'circle-stroke-width': ['case', ['get', 'flooding'], 2.4, 1],
        },
      })
      map.addLayer({
        id: 'selected-ring', type: 'circle', source: 'selected-asset',
        paint: {
          'circle-radius': 11,
          'circle-color': 'rgba(56,189,248,0.08)',
          'circle-stroke-color': '#e0f2fe',
          'circle-stroke-width': 2.4,
        },
      })

      // NWS CloudGIS overlays sit above the basemap and below every data layer.
      for (const overlay of NWS_CLOUDGIS_OVERLAYS) {
        map.addSource(overlaySourceId(overlay.id), {
          type: 'raster', tiles: [overlayTileUrl(overlay)], tileSize: 256, attribution: OVERLAY_ATTRIBUTION,
        })
        map.addLayer(
          {
            id: overlayLayerId(overlay.id), type: 'raster', source: overlaySourceId(overlay.id),
            layout: { visibility: 'none' }, paint: { 'raster-opacity': overlay.opacity },
          },
          'muni-fill',
        )
      }
      map.on('error', (e) => {
        const overlayId = overlayForEvent(e)
        if (overlayId) {
          setNwsOverlayStatus((prev) => ({
            ...prev, [overlayId]: { state: 'error', at: Date.now(), message: e?.error?.message || 'tile request failed' },
          }))
        }
      })
      map.on('sourcedata', (e) => {
        const overlayId = e?.tile ? overlayForEvent(e) : null
        if (overlayId) setNwsOverlayStatus((prev) => ({ ...prev, [overlayId]: { state: 'live', at: Date.now() } }))
      })

      map.addSource('terrain-dem', {
        type: 'raster-dem', tiles: [TERRAIN_DEM_URL], tileSize: 256, encoding: 'terrarium',
        attribution: 'Terrain: AWS Terrarium (Mapzen/Joerd)',
      })
      map.addLayer(
        {
          id: 'hillshade', type: 'hillshade', source: 'terrain-dem',
          paint: { 'hillshade-exaggeration': 0.6 },
          layout: { visibility: 'none' },
        },
        'muni-fill',
      )

      readyRef.current = true
      setMapReady(true)
      for (const layer of SIDE_LAYERS) {
        map.on('mouseenter', layer, () => { map.getCanvas().style.cursor = 'pointer' })
        map.on('mouseleave', layer, () => { map.getCanvas().style.cursor = '' })
      }
      // Hover previews at once; nothing previews while a spatial tool holds the map.
      bindPinHover(map, {
        layers: PIN_LAYERS,
        isLocked: () => spatialToolActiveRef.current,
        onHover: ({ features, point }) => {
          const items = pinItemsRef.current(features)
          if (!items.length) return
          pinPanelRef.current.preview({
            items,
            side: pinPanelSide(map, SIDE_LAYERS, { insets: insetsRef.current, pointerX: point.x }),
          })
        },
        onLeave: () => pinPanelRef.current.release(),
        onMove: (event) => pinPanelRef.current.track(event.point.x),
      })
      // One click handler, so a click resolves to one target: a pin, else a
      // cluster, else the municipio under it. MapLibre runs every layer's own
      // click listener for the same click, so with one listener per layer a
      // click on an asset dot also opened the municipio page beneath it.
      map.on('click', async (e) => {
        if (spatialToolActiveRef.current) return
        const pins = featuresAt(map, e.point, PIN_LAYERS)
        if (pins.length) {
          // Where pins overlap, open the one the preview has been stepped to.
          const panel = pinPanelRef.current
          const items = pinItemsRef.current(pins)
          const index = panel.mode && sameItems(panel.items, items) ? panel.index : 0
          const side = pinPanelSide(map, SIDE_LAYERS, { insets: insetsRef.current, pointerX: e.point.x, mode: 'full' })
          openPinRef.current(items, index, side)
          return
        }
        const cluster = featuresAt(map, e.point, ['clusters'])[0]
        const clusterId = cluster?.properties?.cluster_id
        if (clusterId != null) {
          const zoom = await map.getSource('assets').getClusterExpansionZoom(clusterId)
          map.easeTo({ center: cluster.geometry.coordinates, zoom })
          return
        }
        const municipio = featuresAt(map, e.point, ['muni-fill'])[0]
        if (municipio) {
          const props = municipio.properties || {}
          onMunicipioSelectRef.current?.({ name: props.name || props.NAME || props.municipio || props.MUNICIPIO, properties: props })
        }
      })
    })
    return () => {
      readyRef.current = false
      mapRef.current = null
      // A map that lost its WebGL context can throw while tearing down; the
      // page is being left, so that must not take the app down with it.
      try { map.remove() } catch { /* already unusable */ }
    }
  }, [])

  useEffect(() => {
    if (!readyRef.current || !mapRef.current) return
    mapRef.current.getSource('assets')?.setData(visibleAssets || EMPTY)
  }, [visibleAssets])

  // Camera targets land in the centre of the uncovered part of the map. The
  // fly-to also waits for the map: arriving from "Show on map" mounts the page
  // with the target already set, before the style has loaded.
  useEffect(() => {
    if (!mapReady || !mapRef.current || !flyTo) return
    mapRef.current.flyTo({ center: [flyTo.lon, flyTo.lat], zoom: 14, duration: 1200, offset: insetOffset(insetsRef.current) })
  }, [flyTo?.id, mapReady])

  useEffect(() => {
    if (!readyRef.current || !mapRef.current) return
    mapRef.current.getSource('municipios')?.setData(municipios || EMPTY)
  }, [municipios])

  useEffect(() => {
    if (!readyRef.current || !mapRef.current) return
    mapRef.current.getSource('barrios')?.setData(barrios || BARRIOS_URL)
  }, [barrios])

  useEffect(() => {
    if (!mapReady || !mapRef.current) return undefined
    const map = mapRef.current
    const apply = () => {
      try {
        for (const geoid of droughtGeoidsRef.current) {
          map.removeFeatureState({ source: 'municipios', id: geoid }, 'drought_category')
        }
        droughtGeoidsRef.current.clear()
        for (const [geoid, category] of Object.entries(droughtByGeoid || {})) {
          map.setFeatureState({ source: 'municipios', id: geoid }, { drought_category: category })
          droughtGeoidsRef.current.add(geoid)
        }
      } catch { /* source is still rebuilding; sourcedata retries below */ }
    }
    const onSourceData = (event) => {
      if (event.sourceId === 'municipios' && event.isSourceLoaded) apply()
    }
    apply()
    map.on('sourcedata', onSourceData)
    return () => map.off('sourcedata', onSourceData)
  }, [droughtByGeoid, mapReady, municipios])

  useEffect(() => {
    if (!mapReady || !mapRef.current) return undefined
    const map = mapRef.current
    const apply = () => {
      try {
        for (const geoid of rainGeoidsRef.current) {
          map.removeFeatureState({ source: 'municipios', id: geoid }, 'rain_in')
        }
        rainGeoidsRef.current.clear()
        for (const [geoid, inches] of Object.entries(rainByGeoid || {})) {
          map.setFeatureState({ source: 'municipios', id: geoid }, { rain_in: inches })
          rainGeoidsRef.current.add(geoid)
        }
      } catch { /* source is still rebuilding; sourcedata retries below */ }
    }
    const onSourceData = (event) => {
      if (event.sourceId === 'municipios' && event.isSourceLoaded) apply()
    }
    apply()
    map.on('sourcedata', onSourceData)
    return () => map.off('sourcedata', onSourceData)
  }, [rainByGeoid, mapReady, municipios])

  useEffect(() => {
    if (!mapReady || !mapRef.current) return undefined
    const map = mapRef.current
    const apply = () => {
      try {
        for (const geoid of eventDensityGeoidsRef.current) {
          map.removeFeatureState({ source: 'municipios', id: geoid }, 'event_count')
        }
        eventDensityGeoidsRef.current.clear()
        for (const [geoid, count] of Object.entries(eventDensityByGeoid || {})) {
          map.setFeatureState({ source: 'municipios', id: geoid }, { event_count: count })
          eventDensityGeoidsRef.current.add(geoid)
        }
      } catch { /* source is still rebuilding; sourcedata retries below */ }
    }
    const onSourceData = (event) => {
      if (event.sourceId === 'municipios' && event.isSourceLoaded) apply()
    }
    apply()
    map.on('sourcedata', onSourceData)
    return () => map.off('sourcedata', onSourceData)
  }, [eventDensityByGeoid, mapReady, municipios])

  useEffect(() => {
    if (!readyRef.current || !mapRef.current) return
    mapRef.current.getSource('selected-asset')?.setData(selectedAsset)
    const coords = selectedAsset.features?.[0]?.geometry?.coordinates
    if (coords) mapRef.current.easeTo({ center: coords, duration: 450, offset: insetOffset(insetsRef.current) })
  }, [selectedAsset])

  useEffect(() => {
    if (!readyRef.current || !mapRef.current) return
    mapRef.current.getSource('service-events')?.setData(eventGeo)
  }, [eventGeo])

  useEffect(() => {
    if (!readyRef.current || !mapRef.current) return
    mapRef.current.getSource('alert-events')?.setData(alertGeo)
  }, [alertGeo])

  useEffect(() => {
    if (!readyRef.current || !mapRef.current) return
    mapRef.current.getSource('river-gauges')?.setData(gauges || EMPTY)
  }, [gauges])

  useEffect(() => {
    if (!readyRef.current || !mapRef.current) return
    const visibility = layers.municipios ? 'visible' : 'none'
    for (const id of ['muni-fill', 'muni-line']) mapRef.current.setLayoutProperty(id, 'visibility', visibility)
    mapRef.current.setLayoutProperty('barrios-line', 'visibility', layers.barrios ? 'visible' : 'none')
    mapRef.current.setLayoutProperty('events-dot', 'visibility', layers.events ? 'visible' : 'none')
    mapRef.current.setLayoutProperty('alerts-dot', 'visibility', layers.alerts ? 'visible' : 'none')
    mapRef.current.setLayoutProperty('gauges-dot', 'visibility', layers.gauges ? 'visible' : 'none')
    const [fillColor, fillOpacity] = {
      drought: [DROUGHT_FILL_COLOR, DROUGHT_FILL_OPACITY],
      event_density: [EVENT_DENSITY_FILL_COLOR, EVENT_DENSITY_FILL_OPACITY],
      rainfall: [RAINFALL_FILL_COLOR, RAINFALL_FILL_OPACITY],
      off: [NO_DROUGHT_DATA_FILL, 0.08],
    }[layers.muniFillMode]
    mapRef.current.setPaintProperty('muni-fill', 'fill-color', fillColor)
    mapRef.current.setPaintProperty('muni-fill', 'fill-opacity', fillOpacity)
  }, [layers.municipios, layers.barrios, layers.events, layers.alerts, layers.gauges, layers.muniFillMode])

  useEffect(() => {
    if (!mapReady || !mapRef.current) return undefined
    const map = mapRef.current
    const refreshTiles = () => {
      const now = Date.now()
      for (const overlay of NWS_CLOUDGIS_OVERLAYS) {
        const on = Boolean(nwsOverlays[overlay.id])
        map.setLayoutProperty(overlayLayerId(overlay.id), 'visibility', on ? 'visible' : 'none')
        if (on) map.getSource(overlaySourceId(overlay.id))?.setTiles?.([overlayTileUrl(overlay, now)])
      }
    }
    refreshTiles()
    if (!Object.values(nwsOverlays).some(Boolean)) return undefined
    const timer = setInterval(refreshTiles, OVERLAY_REFRESH_MS)
    return () => clearInterval(timer)
  }, [nwsOverlays, mapReady])

  const toggleNwsOverlay = (id) => {
    const on = !nwsOverlays[id]
    setNwsOverlayStatus((prev) => {
      const next = { ...prev }
      if (on) next[id] = { state: 'loading', at: Date.now() }
      else delete next[id]
      return next
    })
    setNwsOverlays((prev) => ({ ...prev, [id]: on }))
  }

  useEffect(() => {
    if (!readyRef.current || !mapRef.current) return
    try {
      mapRef.current.setLayoutProperty('osm', 'visibility', basemap === 'osm' ? 'visible' : 'none')
      mapRef.current.setLayoutProperty('satellite', 'visibility', basemap === 'satellite' ? 'visible' : 'none')
    } catch { /* layers may not be ready yet */ }
  }, [basemap])

  useEffect(() => {
    if (!mapReady || !mapRef.current) return
    const map = mapRef.current
    map.setLayoutProperty('hillshade', 'visibility', showTerrain ? 'visible' : 'none')
    if (showTerrain) {
      map.setTerrain({ source: 'terrain-dem', exaggeration: 1.3 })
      map.easeTo({ pitch: 55, duration: 600 })
    } else {
      map.setTerrain(null)
      map.easeTo({ pitch: 0, duration: 600 })
    }
  }, [showTerrain, mapReady])

  const spatialToolTargets = useMemo(
    () => ({
      Assets: () => visibleAssets.features,
      Events: () => eventGeo.features,
      Alerts: () => alertGeo.features,
    }),
    [visibleAssets, eventGeo, alertGeo],
  )
  // Backend GIS API (/gis/*): identify, search, polygon query/export, dependency
  // trace and outage scenarios run against exactly the layers switched on here.
  const gisClient = useMemo(() => createGisClient(API_BASE), [])
  const networkClient = useMemo(() => createNetworkClient(API_BASE), [])
  const activeCatalogLayers = useMemo(
    () => Object.entries(CATALOG_LAYER_BY_TOGGLE).filter(([toggle]) => layers[toggle]).map(([, id]) => id),
    [layers],
  )
  const viewerLayers = useMemo(() => activeCatalogLayers.filter((id) => SOURCE_BY_CATALOG_LAYER[id]), [activeCatalogLayers])
  const sourceIdFor = useCallback((layerId) => SOURCE_BY_CATALOG_LAYER[layerId] ?? null, [])
  const applyLayerVisibility = useCallback((visible) => {
    setLayers((current) => {
      const next = { ...current }
      for (const [layerId, on] of Object.entries(visible)) {
        const toggle = TOGGLE_BY_CATALOG_LAYER[layerId]
        if (toggle) next[toggle] = on
      }
      return next
    })
  }, [])
  const gisViewer = useGisViewer({
    mapRef, mapReady, client: gisClient, producerRepo: 'aguayluz-pr', homeView: PR_HOME_VIEW,
    activeLayers: viewerLayers, sourceIdFor, applyLayerVisibility,
  })
  const gisCatalog = gisViewer.catalog
  const spatialToolsGis = useMemo(() => ({
    client: gisClient,
    network: networkClient,
    activeLayers: () => activeCatalogLayers,
    exportable: (layerId) => gisCatalog?.layers.find((layer) => layer.layer_id === layerId)?.exportable ?? false,
  }), [activeCatalogLayers, gisCatalog, gisClient, networkClient])
  const spatialTools = useSpatialTools({ mapRef, mapReady, targets: spatialToolTargets, interactionLockRef: spatialToolActiveRef, gis: spatialToolsGis })

  // The uncovered frame, as CSS variables for the overlays and MapLibre's own
  // controls (index.css, "Full-window map").
  const insetVars = {
    '--map-inset-top': `${insets.top}px`,
    '--map-inset-right': `${insets.right}px`,
    '--map-inset-bottom': `${insets.bottom}px`,
    '--map-inset-left': `${insets.left}px`,
  }

  if (mapFailed) {
    return (
      <div className="ayl-map relative h-full w-full" style={insetVars}>
        <div className="ayl-map-frame">
          <div role="status" className="pointer-events-auto absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-slate-400">
            Map unavailable: {mapFailed}
          </div>
          {children}
        </div>
      </div>
    )
  }

  return (
    <div className="ayl-map relative h-full w-full" style={insetVars}>
      <div ref={containerRef} className="h-full w-full" data-map-ready={mapReady ? 'true' : 'false'} />

      {/* Everything drawn over the map sits in this frame: the part of the window
          no header, sidebar or panel covers. */}
      <div className="ayl-map-frame">
      <div className="pointer-events-auto absolute left-3 top-3 flex max-h-[calc(100%-1.5rem)] w-[250px] max-w-[calc(100%-1.5rem)] flex-col rounded-xl border border-slate-700/70 bg-slate-950/85 p-3 shadow-xl backdrop-blur">
        <div className="flex items-center justify-between">
          <button
            type="button"
            aria-expanded={layersOpen}
            aria-controls={layersBodyId}
            onClick={() => setLayersOpen((open) => !open)}
            className="flex items-center gap-2 text-xs font-semibold text-slate-100"
          >
            <Layers className="h-3.5 w-3.5 text-sky-300" /> Layers
            <ChevronDown className={`h-3.5 w-3.5 text-slate-400 transition-transform ${layersOpen ? '' : '-rotate-90'}`} aria-hidden="true" />
          </button>
          <div className="text-[10px] text-slate-400">{visibleAssets.features.length}/{assetFeatures.length}</div>
        </div>
        <div id={layersBodyId} hidden={!layersOpen} className="mt-2 min-h-0 overflow-y-auto">
        <div className="grid grid-cols-2 gap-1.5">
          <ControlButton active={layers.power} tone="border-amber-500/40 text-amber-300" onClick={() => setLayers((s) => ({ ...s, power: !s.power }))}>Power {counts.power}</ControlButton>
          <ControlButton active={layers.water} tone="border-sky-500/40 text-sky-300" onClick={() => setLayers((s) => ({ ...s, water: !s.water }))}>Water {counts.water}</ControlButton>
          <ControlButton active={layers.wastewater} tone="border-emerald-500/40 text-emerald-300" onClick={() => setLayers((s) => ({ ...s, wastewater: !s.wastewater }))}>Wastewater {counts.wastewater}</ControlButton>
          <ControlButton active={layers.other} tone="border-slate-500/40 text-slate-300" onClick={() => setLayers((s) => ({ ...s, other: !s.other }))}>Other {counts.other}</ControlButton>
          <ControlButton active={layers.municipios} tone="border-cyan-500/40 text-cyan-300" onClick={() => setLayers((s) => ({ ...s, municipios: !s.municipios }))}>Municipios</ControlButton>
          <ControlButton active={layers.barrios} tone="border-violet-500/40 text-violet-300" onClick={() => setLayers((s) => ({ ...s, barrios: !s.barrios }))}>Barrios</ControlButton>
          <ControlButton active={layers.events} tone="border-red-500/40 text-red-300" onClick={() => setLayers((s) => ({ ...s, events: !s.events }))}>Events (sample) {eventGeo.features.length}</ControlButton>
          <ControlButton active={layers.alerts} tone="border-orange-500/40 text-orange-300" onClick={() => setLayers((s) => ({ ...s, alerts: !s.alerts }))}>Alerts {alertGeo.features.length}</ControlButton>
          <ControlButton active={layers.gauges} tone="border-yellow-500/40 text-yellow-300" onClick={() => setLayers((s) => ({ ...s, gauges: !s.gauges }))}>River gauges {gauges?.features?.length ?? 0}</ControlButton>
          <ControlButton active={showTerrain} tone="border-teal-500/40 text-teal-300" onClick={() => setShowTerrain((v) => !v)}>Terrain</ControlButton>
          <ControlButton active={showTools} tone="border-pink-500/40 text-pink-300" onClick={() => setShowTools((v) => !v)}>Spatial tools</ControlButton>
        </div>
        <div className="mt-1.5">
          <div className="mb-1 text-[10px] uppercase tracking-wide text-slate-400">Municipio fill</div>
          <div className="grid grid-cols-4 gap-1.5">
            <ControlButton active={layers.muniFillMode === 'off'} tone="border-slate-500/40 text-slate-300" onClick={() => setLayers((s) => ({ ...s, muniFillMode: 'off' }))}>Off</ControlButton>
            <ControlButton active={layers.muniFillMode === 'drought'} tone="border-amber-500/40 text-amber-300" onClick={() => setLayers((s) => ({ ...s, muniFillMode: 'drought' }))}>Drought</ControlButton>
            <ControlButton active={layers.muniFillMode === 'event_density'} tone="border-blue-500/40 text-blue-300" onClick={() => setLayers((s) => ({ ...s, muniFillMode: 'event_density' }))}>Density</ControlButton>
            <ControlButton active={layers.muniFillMode === 'rainfall'} tone="border-pink-500/40 text-pink-300" onClick={() => setLayers((s) => ({ ...s, muniFillMode: 'rainfall' }))}>Rainfall</ControlButton>
          </div>
          {layers.muniFillMode === 'rainfall' && (
            <div aria-live="polite" className="mt-1.5 rounded border border-slate-800 bg-slate-950/60 p-1.5 text-[10px] leading-relaxed text-slate-400">
              {rainfallError
                ? <span className="text-red-300">Rainfall unavailable ({rainfallError}); no fill is shown.</span>
                : rainfallDate && Object.keys(rainByGeoid || {}).length > 0
                  ? <span>NWS Stage IV 1-day municipio mean, 12Z → <span className="text-slate-300">{rainfallDate} 12Z</span> · {Object.keys(rainByGeoid).length} municipios</span>
                  : <span>No Stage IV rainfall ingested yet; refresh it from the NWS Hydromet page.</span>}
            </div>
          )}
          {layers.muniFillMode === 'event_density' && (
            <div aria-live="polite" className="mt-1.5 rounded border border-slate-800 bg-slate-950/60 p-1.5 text-[10px] leading-relaxed text-slate-400">
              {(eventDensityState?.isLoading || eventDensityState?.isFetching) && <div className="text-blue-300">Loading full-corpus density…</div>}
              {eventDensityState?.isError && (
                <div>
                  <div className="text-red-300">Density unavailable; no zero-event inference was made.</div>
                  <div className="truncate" title={String(eventDensityState.error)}>{String(eventDensityState.error)}</div>
                  <button type="button" onClick={() => eventDensityState.refetch?.()} className="mt-1 text-sky-300 underline">Retry density</button>
                </div>
              )}
              {!eventDensityState?.isError && !eventDensityState?.isLoading && !eventDensityState?.isFetching && eventDensityState?.data && (
                <div>
                  <div className="text-slate-300">{eventDensityState.data.matched_count ?? 0} matched · {eventDensityState.data.unresolved_count ?? 0} unresolved · {eventDensityState.data.total_events ?? 0} total</div>
                  <div>Aggregation: exact source string · identity effect <span className="text-amber-300">{eventDensityState.data.scope?.identity_effect ?? 'NONE'}</span></div>
                </div>
              )}
            </div>
          )}
        </div>
        {/* After the density status so the retry control keeps its place above the legend. */}
        <NwsOverlayToggles active={nwsOverlays} status={nwsOverlayStatus} onToggle={toggleNwsOverlay} />
        {layers.alerts && (
          <button
            type="button"
            aria-pressed={layers.criticalAlertsOnly}
            onClick={() => setLayers((s) => ({ ...s, criticalAlertsOnly: !s.criticalAlertsOnly }))}
            className={`mt-1.5 w-full rounded border px-2 py-1.5 text-[11px] transition ${layers.criticalAlertsOnly ? 'border-red-500/40 bg-red-500/10 text-red-300' : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-300'}`}
          >
            Life-safety critical alerts only
          </button>
        )}
        <button
          type="button"
          aria-pressed={layers.review}
          onClick={() => setLayers((s) => ({ ...s, review: !s.review }))}
          className={`mt-2 w-full rounded border px-2 py-1.5 text-[11px] transition ${layers.review ? 'border-amber-500/40 bg-amber-500/10 text-amber-300' : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-300'}`}
        >
          Review-needed assets only
        </button>
        <div className="mt-2 flex gap-1">
          <button
            type="button"
            onClick={() => setBasemap('osm')}
            className={`flex-1 flex items-center justify-center gap-1 rounded border px-2 py-1.5 text-[11px] transition ${basemap === 'osm' ? 'border-sky-500/40 bg-sky-500/10 text-sky-300' : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-300'}`}
          >
            <Layers className="h-3 w-3" /> Map
          </button>
          <button
            type="button"
            onClick={() => setBasemap('satellite')}
            className={`flex-1 flex items-center justify-center gap-1 rounded border px-2 py-1.5 text-[11px] transition ${basemap === 'satellite' ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-300'}`}
          >
            <Satellite className="h-3 w-3" /> Satellite
          </button>
        </div>
        </div>
      </div>

      {/* bottom-9 clears MapPage's "N of M assets mapped" footer, passed in as children. */}
      <div className="pointer-events-auto absolute bottom-9 left-3 rounded-lg border border-slate-700/70 bg-slate-950/85 px-2.5 py-2 shadow-xl backdrop-blur">
        <div className="text-[10px] uppercase tracking-wide text-slate-400 mb-1.5">Asset type</div>
        {[
          { type: 'power', label: 'Power', color: '#f59e0b' },
          { type: 'water', label: 'Water', color: '#38bdf8' },
          { type: 'wastewater', label: 'Wastewater', color: '#10b981' },
          { type: 'telecom', label: 'Telecom', color: '#a78bfa' },
          { type: 'other', label: 'Other', color: '#64748b' },
        ].map(({ type, label, color }) => (
          <div key={type} className="flex items-center gap-1.5 text-[11px] text-slate-300 mb-0.5 last:mb-0">
            <span style={{ background: color }} className="inline-block h-2 w-2 rounded-full shrink-0" />
            {label}
          </div>
        ))}
        {layers.alerts && (
          <>
            <div className="mb-1.5 mt-2 border-t border-slate-800 pt-2 text-[10px] uppercase tracking-wide text-slate-400">Alert severity</div>
            {[
              { sev: '4–5', label: 'Severe / extreme', color: '#ef4444' },
              { sev: '3', label: 'Elevated', color: '#fb923c' },
              { sev: '2', label: 'Moderate', color: '#f59e0b' },
              { sev: '0–1', label: 'Low / informational', color: '#94a3b8' },
            ].map(({ sev, label, color }) => (
              <div key={sev} className="mb-0.5 flex items-center gap-1.5 text-[11px] text-slate-300 last:mb-0">
                <span style={{ borderColor: color }} className="inline-block h-2 w-2 shrink-0 rounded-full border-2" />
                {label}
              </div>
            ))}
          </>
        )}
        {layers.gauges && (
          <>
            <div className="mb-1.5 mt-2 border-t border-slate-800 pt-2 text-[10px] uppercase tracking-wide text-slate-400">River gauges (NWS NWPS)</div>
            {GAUGE_LEGEND.map(({ label, color }) => (
              <div key={label} className="mb-0.5 flex items-center gap-1.5 text-[11px] text-slate-300 last:mb-0">
                <span style={{ background: color }} className="inline-block h-2 w-2 shrink-0 rounded-full" />
                {label}
              </div>
            ))}
          </>
        )}
        {layers.muniFillMode === 'drought' && droughtByGeoid && Object.keys(droughtByGeoid).length > 0 && (
          <>
            {/* Only rendered once real drought readings exist — an empty-but-present
                legend would imply coverage the corpus doesn't have yet. */}
            <div className="mb-1.5 mt-2 border-t border-slate-800 pt-2 text-[10px] uppercase tracking-wide text-slate-400">Drought (USDM)</div>
            {[
              { label: 'D4 · Exceptional', color: '#730000' },
              { label: 'D3 · Extreme', color: '#e60000' },
              { label: 'D2 · Severe', color: '#ffaa00' },
              { label: 'D1 · Moderate', color: '#fcd37f' },
              { label: 'D0 · Abnormally dry', color: '#ffff00' },
              { label: 'No drought', color: '#64748b' },
            ].map(({ label, color }) => (
              <div key={label} className="mb-0.5 flex items-center gap-1.5 text-[11px] text-slate-300 last:mb-0">
                <span style={{ background: color }} className="inline-block h-2 w-2 rounded-full shrink-0" />
                {label}
              </div>
            ))}
          </>
        )}
        {layers.muniFillMode === 'rainfall' && rainByGeoid && Object.keys(rainByGeoid).length > 0 && (
          <>
            <div className="mb-1.5 mt-2 border-t border-slate-800 pt-2 text-[10px] uppercase tracking-wide text-slate-400">Rainfall · Stage IV 1-day mean</div>
            {RAINFALL_LEGEND.map(({ label, color }) => (
              <div key={label} className="mb-0.5 flex items-center gap-1.5 text-[11px] text-slate-300 last:mb-0">
                <span style={{ background: color }} className="inline-block h-2 w-2 rounded-full shrink-0" />
                {label}
              </div>
            ))}
          </>
        )}
        {layers.muniFillMode === 'event_density' && eventDensityByGeoid && Object.keys(eventDensityByGeoid).length > 0 && (
          <>
            <div className="mb-1.5 mt-2 border-t border-slate-800 pt-2 text-[10px] uppercase tracking-wide text-slate-400">Event density (full corpus)</div>
            {[
              { label: '450+ events', color: '#dc2626' },
              { label: '200–449', color: '#f59e0b' },
              { label: '80–199', color: '#2563eb' },
              { label: '1–79', color: '#1e3a5f' },
            ].map(({ label, color }) => (
              <div key={label} className="mb-0.5 flex items-center gap-1.5 text-[11px] text-slate-300 last:mb-0">
                <span style={{ background: color }} className="inline-block h-2 w-2 rounded-full shrink-0" />
                {label}
              </div>
            ))}
          </>
        )}
      </div>

      <div className="ayl-map-intel pointer-events-auto absolute right-3 bottom-3 max-w-[280px] rounded-xl border border-slate-700/70 bg-slate-950/85 p-3 shadow-xl backdrop-blur">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-100"><MapPinned className="h-3.5 w-3.5 text-sky-300" /> Map intelligence</div>
        <div className="mt-2 text-[11px] leading-relaxed text-slate-400">
          {selectedMunicipio?.name ? (
            <span><span className="text-slate-200">{selectedMunicipio.name}</span> selected. Asset/event overlays remain source-derived; event markers are municipio/asset-position approximations when exact event geometry is unavailable.</span>
          ) : (
            <span>Hover a marker to preview its record; click it for the full record. Click a municipio for its page.</span>
          )}
        </div>
        {eventGeo.features.length > 0 && (
          <div className="mt-2 flex items-center gap-1.5 text-[10px] text-amber-300"><Activity className="h-3 w-3" /> Event dots are a recent/approximate sample — use the "Density" municipio fill for the full corpus.</div>
        )}
      </div>

      {showTools && (
        <div className="pointer-events-auto absolute right-3 top-16 max-h-[calc(100%-5rem)] w-[300px] max-w-[calc(100%-1.5rem)] space-y-2 overflow-y-auto">
          <div className="rounded-xl border border-slate-700/70 bg-slate-950/85 p-3 text-[11px] text-slate-300">
            <GisViewerControls {...gisViewer} />
          </div>
          <SpatialToolsPanel {...spatialTools} />
        </div>
      )}
      {children}
      </div>

      <PinInfoPanel
        mode={pinPanel.mode}
        items={pinPanel.items}
        index={pinPanel.index}
        side={pinPanel.side}
        insets={insets}
        recordOptions={pinRecordOptions}
        onIndexChange={pinPanel.setIndex}
        onClose={pinPanel.close}
        onExpand={() => openPinRef.current(pinPanel.items, pinPanel.index, pinPanel.side)}
        onPointerEnter={pinPanel.hold}
        onPointerLeave={pinPanel.release}
      />
    </div>
  )
}
