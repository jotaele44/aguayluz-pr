import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { List, X } from 'lucide-react'
import { useAssets, useAssetsGeojson, useMunicipiosGeojson, useBarriosGeojson, useEvents, useEventDensity, useAlertsGeojson, useCoverage, useReadingsEnvelope } from '@/lib/hooks'
import { useRainfall, useRiverGaugesGeojson } from '@/lib/hydromet-hooks'
import AssetMap from '@/components/AssetMap'
import AssetsTable from '@/components/AssetsTable'
import AssetDetail from '@/components/AssetDetail'
import ErrorBoundary from '@/components/ErrorBoundary'
import { useIsMobile } from '@/hooks/use-mobile'
import { NO_INSETS, sameInsets } from '@/components/gis-workspace/frame/overlayParts'

const PANEL_GAP = 12

// The map is the page's backdrop: fixed to the whole window, behind the header,
// the KPI strip and the navigation panel (DashboardLayout) and the assets list
// here, which all float over it. It is never resized when one of them opens or
// closes; instead it is told how much of each edge they cover (`insets`), and
// keeps its controls, the pin panel and camera moves in the rest.
//
// `frame` is this page's box: the part of the window below the header and KPI
// strip and clear of an open navigation panel. The assets list floats on its
// right (a phone: along its bottom) and is measured on top of that.
function measureInsets(frame, panel, { listOpen, isMobile }) {
  if (!frame) return NO_INSETS
  const box = frame.getBoundingClientRect()
  // Not laid out (a test DOM, or a hidden tab): nothing is known to be covered.
  if (!box.width && !box.height) return NO_INSETS
  const width = window.innerWidth
  const height = window.innerHeight
  let right = Math.max(0, width - box.right)
  let bottom = Math.max(0, height - box.bottom)
  if (listOpen && panel) {
    if (isMobile) bottom += panel.offsetHeight + PANEL_GAP
    else right += panel.offsetWidth + 2 * PANEL_GAP
  }
  return { top: Math.max(0, box.top), right, bottom, left: Math.max(0, box.left) }
}

export default function MapPage() {
  const { data: assets = [], isLoading } = useAssets()
  const { data: assetsGeo } = useAssetsGeojson()
  const { data: municipios } = useMunicipiosGeojson()
  const { data: barrios } = useBarriosGeojson()
  const { data: events = [] } = useEvents()
  // Aggregated over the full, uncapped corpus (unlike `events` above, which is
  // paginated for the map's point layer) — this is what drives the "Density"
  // municipio fill mode, since individual events are structurally area-level.
  const eventDensityQuery = useEventDensity()
  const { data: eventDensity } = eventDensityQuery
  const eventDensityByGeoid = eventDensity?.by_geoid ?? {}
  const { data: alertsGeo } = useAlertsGeojson()
  // NWS NWPS river/reservoir gauges from the hydromet plane (off by default on the map).
  const { data: gaugesGeo } = useRiverGaugesGeojson()
  // Stage IV 1-day rainfall per municipio (geoid-keyed) for the "Rainfall" fill.
  const { data: rainfall, error: rainfallError } = useRainfall({ window: '1day' })
  const { data: coverage } = useCoverage()
  // drought_category's `site_no` is the municipio's FIPS, which is also
  // pr_municipios.geojson's `geoid` (scripts/ingest_drought_usdm.py) — the one series
  // where a real municipio-wide choropleth tint is honest rather than invented.
  const { data: droughtEnvelope } = useReadingsEnvelope({ kind: 'drought', metric: 'drought_category' })
  const [selected, setSelected] = useState(null)
  const [selectedMunicipio, setSelectedMunicipio] = useState(null)
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const isMobile = useIsMobile()
  // A phone opens map-first; the list is one tap away.
  const [listOpen, setListOpen] = useState(() => !isMobile)
  const [insets, setInsets] = useState(NO_INSETS)
  const frameRef = useRef(null)
  const panelRef = useRef(null)
  const listId = useId()

  useLayoutEffect(() => {
    const update = () => setInsets((current) => {
      const next = measureInsets(frameRef.current, panelRef.current, { listOpen, isMobile })
      return sameInsets(current, next) ? current : next
    })
    update()
    window.addEventListener('resize', update)
    // The frame changes size as the navigation panel slides and the KPI strip's
    // backend banner comes and goes; the list as the window does.
    let observer = null
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(update)
      if (frameRef.current) observer.observe(frameRef.current)
      if (panelRef.current) observer.observe(panelRef.current)
    }
    return () => {
      window.removeEventListener('resize', update)
      observer?.disconnect()
    }
  }, [listOpen, isMobile])

  const droughtByGeoid = useMemo(() => {
    const latest = new Map()
    for (const row of droughtEnvelope?.items ?? []) {
      const geoid = row.site_no
      if (!geoid) continue
      const current = latest.get(geoid)
      if (!current || String(row.observed_date || '') > String(current.observed_date || '')) {
        latest.set(geoid, row)
      }
    }
    return Object.fromEntries([...latest].map(([geoid, row]) => [geoid, row.value]))
  }, [droughtEnvelope])

  const rainByGeoid = useMemo(() => Object.fromEntries(
    (rainfall?.items ?? [])
      .filter((row) => row.geoid && typeof row.obs_mean_in === 'number')
      .map((row) => [row.geoid, row.obs_mean_in]),
  ), [rainfall])

  // fly-to from ?flyTo=ASSET_ID&lat=...&lon=... (set by AssetDetail "Show on map")
  const flyToLat = parseFloat(searchParams.get('lat'))
  const flyToLon = parseFloat(searchParams.get('lon'))
  const flyToId = searchParams.get('flyTo')

  const selectByProps = useCallback((props) => {
    setSelected(assets.find((a) => a.asset_id === props.asset_id) ?? props)
  }, [assets])

  const mapped = assetsGeo?.features?.length ?? 0
  const unmapped = coverage?.assets?.unmapped ?? 0

  return (
    <>
      <div className="ayl-map-host" data-testid="map-backdrop">
        <AssetMap
          assets={assetsGeo}
          assetRows={assets}
          municipios={municipios}
          barrios={barrios}
          events={events}
          alerts={alertsGeo}
          gauges={gaugesGeo}
          droughtByGeoid={droughtByGeoid}
          rainByGeoid={rainByGeoid}
          rainfallDate={rainfall?.data_date}
          rainfallError={rainfallError ? String(rainfallError.message ?? rainfallError) : null}
          eventDensityByGeoid={eventDensityByGeoid}
          eventDensityState={{
            data: eventDensity,
            error: eventDensityQuery.error,
            isError: eventDensityQuery.isError,
            isFetching: eventDensityQuery.isFetching,
            isLoading: eventDensityQuery.isLoading,
            refetch: eventDensityQuery.refetch,
          }}
          selectedAssetId={selected?.asset_id}
          selectedMunicipio={selectedMunicipio}
          onSelect={selectByProps}
          onMunicipioSelect={(props) => {
            setSelectedMunicipio(props)
            navigate(`/municipios/${encodeURIComponent(props.name)}`)
          }}
          onAlertSelect={(props) => navigate(`/alerts/${encodeURIComponent(props.alert_id)}`)}
          flyTo={flyToId && !isNaN(flyToLat) && !isNaN(flyToLon) ? { id: flyToId, lat: flyToLat, lon: flyToLon } : null}
          insets={insets}
        >
          {/* State the denominator: 43% of the corpus (canal segments, historic aqueduct
              alignments) has no geometry, so a bare "N mapped assets" reads as "N assets". */}
          <div className="pointer-events-none absolute bottom-2 left-2 max-w-[calc(100%-1rem)] rounded bg-slate-900/80 px-2 py-1 text-[11px] text-slate-400">
            {mapped} of {coverage?.assets?.total ?? assets.length} assets mapped
            {unmapped > 0 && <span className="text-slate-400"> · {unmapped} without geometry</span>}
            {' · '}{selectedMunicipio?.name ? `${selectedMunicipio.name} selected` : 'colored by type'}
          </div>
        </AssetMap>
      </div>

      {/* Over the map this box is only a frame for the floating list: what is not
          a panel lets the pointer through to the map. */}
      <div ref={frameRef} className="ayl-map-overlay pointer-events-none relative h-full">
        {listOpen ? (
          <aside
            ref={panelRef}
            id={listId}
            aria-label="Assets"
            className="pointer-events-auto absolute flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-700/70 bg-slate-950/95 shadow-2xl backdrop-blur max-md:inset-x-2 max-md:bottom-2 max-md:h-[45%] md:bottom-3 md:right-3 md:top-3 md:w-[440px] md:max-w-[calc(100%-1.5rem)]"
          >
            <div className="flex items-start gap-2 border-b border-slate-800 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-slate-200">Assets</div>
                <div className="text-[11px] text-slate-400">Select a row or map marker for details · outages, monitoring, and review each have their own page</div>
              </div>
              <button
                type="button"
                aria-label="Hide assets list"
                aria-controls={listId}
                aria-expanded="true"
                onClick={() => setListOpen(false)}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-slate-200 max-md:h-11 max-md:w-11"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0">
              <ErrorBoundary label="Assets">
                <AssetsTable assets={assets} isLoading={isLoading} selectedId={selected?.asset_id} onSelect={setSelected} />
              </ErrorBoundary>
            </div>
          </aside>
        ) : (
          // Left of MapLibre's zoom control, which keeps the frame's top-right corner.
          <button
            type="button"
            aria-label="Show assets list"
            aria-controls={listId}
            aria-expanded="false"
            onClick={() => setListOpen(true)}
            className="pointer-events-auto absolute right-12 top-2.5 flex items-center gap-1.5 rounded-md border border-slate-700/70 bg-slate-950/85 px-2.5 py-1.5 text-[11px] text-slate-300 shadow-xl backdrop-blur hover:text-slate-100 max-md:min-h-11"
          >
            <List className="h-3.5 w-3.5" /> Assets
          </button>
        )}
      </div>

      <AssetDetail asset={selected} onClose={() => setSelected(null)} />
    </>
  )
}
