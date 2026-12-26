import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { List, X } from 'lucide-react'
import { useAssets, useCoverage } from '@/lib/hooks'
import AssetMap from '@/components/AssetMap'
import AssetsTable from '@/components/AssetsTable'
import AssetDetail from '@/components/AssetDetail'
import ErrorBoundary from '@/components/ErrorBoundary'
import { CardData, countOf, located, useAssetLayers, useSelectedMunicipio } from '@/components/MapCards'
import { useToast } from '@/components/ui/use-toast'
import { useIsMobile } from '@/hooks/use-mobile'
import { MapApiProvider, WorkspaceDataProvider, useDrawnFeatures, useWatershedTool } from '@/components/gis-workspace/data/WorkspaceData'
import { recordTarget } from '@/components/gis-workspace/data/recordTarget'
import WorkspaceControls from '@/components/gis-workspace/frame/WorkspaceControls'
import MapContextMenu from '@/components/gis-workspace/frame/MapContextMenu'
import { useSidebar } from '@/contexts/SidebarContext'
import WorkspaceDocks, { hasWorkspaceDocks } from '@/components/gis-workspace/frame/WorkspaceDocks'
import { NO_INSETS, sameInsets } from '@/components/gis-workspace/frame/overlayParts'
import { ROOM } from '@/components/gis-workspace/frame/room'
import { cameraOf } from '@/components/gis-workspace/host/camera'
import { HOME_EXTENT } from '@/components/gis-workspace/host/extent'
import { useWorkspaceMessages } from '@/components/gis-workspace/messages'
import { REGISTRY } from '@/components/gis-workspace/registry'
import { menuIsOpen, setShell } from '@/components/gis-workspace/shell'
import { connectPersistence, createPersistence } from '@/components/gis-workspace/state/persistence'
import { selectionOf } from '@/components/gis-workspace/state/selection'
import { readLink } from '@/components/gis-workspace/state/urlState'
import {
  WorkspaceProvider, useWorkspace, useWorkspaceActions, useWorkspaceStore,
} from '@/components/gis-workspace/state/WorkspaceProvider'
import { createWorkspaceStore, sameCamera } from '@/components/gis-workspace/state/workspaceStore'

const PANEL_GAP = ROOM.gap
const LIST_RESERVE_WIDTH = ROOM.clearWidth + 2 * PANEL_GAP
const LIST_MIN_ROOM = LIST_RESERVE_WIDTH + ROOM.right.min
// The credits of the map stand in the bottom corner of the free part and must stay readable. The note about the assets
// is above them on the other side, and in a narrow frame (as in the container queries) it reaches across. The
// assistant's button keeps above both.
const CREDITS_HEIGHT = 32
const NOTE_HEIGHT = 44
const NARROW_FRAME = 520

// The map is the page's backdrop: fixed to the whole window, behind the header,
// the KPI strip and the navigation panel (DashboardLayout) and the assets list
// here, which all float over it. It is never resized when one of them opens or
// closes; instead it is told how much of each edge they cover (`insets`), and
// keeps its controls, the pin panel and camera moves in the rest.
//
// `frame` is this page's box: the part of the window below the header and KPI
// strip and clear of an open navigation panel. The assets list floats on its
// right (a phone: along its bottom) and is measured on top of that.
function measureInsets(frame, panel, { listOpen, isMobile, dockInsets = NO_INSETS }) {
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
  return { top: Math.max(0, box.top) + dockInsets.top, right: right + dockInsets.right, bottom: bottom + dockInsets.bottom, left: Math.max(0, box.left) + dockInsets.left }
}

// For the browser tests, which cannot see into a canvas. A person who wants the same sets the key by hand.
function isOpenToTests() {
  try {
    return import.meta.env.DEV || localStorage.getItem('gw-test') === '1'
  } catch {
    return false
  }
}

// ── The state of the map ──

const LAYERS = (state, select) => select.layers(state)
const BASEMAP = (state, select) => select.basemap(state)
const TERRAIN = (state, select) => select.terrain(state)
const MODE = (state) => state.mode
const CAMERA = (state) => state.camera
const SELECTION = (state) => state.selection
const GROUP = (state) => state.group
const MAP_ONLY = (state) => state.mapOnly
const DOCKS = (state) => state.docks
const AREA = (state) => state.filters.area

// A link to one place: `?flyTo=ASSET_ID&lat=...&lon=...`, set by AssetDetail "Show on map".
function placeOf(search) {
  const params = new URLSearchParams(search)
  const place = [parseFloat(params.get('lon')), parseFloat(params.get('lat'))]
  return params.has('flyTo') && place.every(Number.isFinite) ? place : null
}

/**
 * Keeps the camera of the store and the camera of the map the same. The map reports where it came to rest; what
 * anything else puts into the store, such as a link or a stored view, becomes a command for the map.
 */
function useCamera() {
  const store = useWorkspaceStore()
  const actions = useWorkspaceActions()
  const camera = useWorkspace(CAMERA)
  const terrain = useWorkspace(TERRAIN)
  const mode = useWorkspace(MODE)
  const [map, setMap] = useState(null)
  const [command, setCommand] = useState(null)
  // The camera that the store and the map agree on. The map may have moved on since then.
  const agreed = useRef(null)
  const drawn = useRef({ mode, terrain })

  const onReady = useCallback((ready) => {
    agreed.current ??= cameraOf(ready)
    setMap(ready)
  }, [])
  const onCamera = useCallback((next) => {
    agreed.current = next
    actions.setCamera(next)
  }, [actions])
  // The store hears of the place at once: a stored view that arrives later must not pull the map away from it.
  const flyTo = useCallback((center) => {
    agreed.current = { center, zoom: 14, bearing: 0, pitch: 0 }
    actions.setCamera(agreed.current)
    setCommand({ type: 'flyTo', center })
  }, [actions])
  const centerOn = useCallback((center) => setCommand({ type: 'center', center }), [])

  useEffect(() => {
    if (!map) return
    // A person who switches terrain wants to see it from the side. A mode brings its terrain along and moves nothing.
    const isSwitched = drawn.current.mode === mode && drawn.current.terrain !== terrain
    drawn.current = { mode, terrain }
    if (!camera) {
      agreed.current = cameraOf(map)
      // A share link needs it. Nobody moved the map, so there is nothing to save.
      store.quietly(() => actions.setCamera(agreed.current))
    } else if (!sameCamera(camera, agreed.current)) {
      agreed.current = camera
      setCommand({ type: 'restore', camera })
    } else if (isSwitched) setCommand({ type: 'tilt', on: terrain })
  }, [map, camera, terrain, mode, store, actions])

  return { map, command, onReady, onCamera, flyTo, centerOn }
}

/**
 * Does what the address asks for, once each time a link is followed. `openingKey`: the key of the address that opened
 * the page; its view is in the store already.
 */
function useLinks({ active, openingKey, flyTo }) {
  const location = useLocation()
  const store = useWorkspaceStore()
  const { t } = useWorkspaceMessages()
  const { toast } = useToast()
  const followed = useRef(null)

  useEffect(() => {
    if (!active || followed.current === location.key) return
    const isOpening = followed.current === null && location.key === openingKey
    followed.current = location.key
    const { kind, view } = readLink(location, REGISTRY)
    if (view && !isOpening) store.quietly(() => store.actions.applyView(view))
    if (kind && !view) toast({ title: t('map.link_unreadable') })
    const place = placeOf(location.search)
    if (place) flyTo(place)
  }, [active, location, openingKey, store, flyTo, toast, t])
}

const ASSET_LAYERS = REGISTRY.layers.filter(({ dataKey }) => dataKey === 'assets')

// The record of a row in the assets list, in the layer that draws it.
function featureOf(row) {
  const isPlaced = typeof row.lat === 'number' && typeof row.lon === 'number'
  return { type: 'Feature', geometry: isPlaced ? { type: 'Point', coordinates: [row.lon, row.lat] } : null, properties: row }
}
const selectionOfRow = (row) => {
  const feature = featureOf(row)
  return selectionOf(ASSET_LAYERS.find(({ include }) => include(feature)), feature)
}

// ── The page ──

function useInsets({ frameRef, panelRef, listOpen, isMobile, dockInsets }) {
  const [insets, setInsets] = useState(NO_INSETS)
  useLayoutEffect(() => {
    const update = () => setInsets((current) => {
      const next = measureInsets(frameRef.current, panelRef.current, { listOpen, isMobile, dockInsets })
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
  }, [frameRef, panelRef, listOpen, isMobile, dockInsets])
  return insets
}

// State the denominator: 43% of the corpus (canal segments, historic aqueduct
// alignments) has no geometry, so a bare "N mapped assets" reads as "N assets".
function CoverageNote({ active, assets, watershedScope }) {
  const { t } = useWorkspaceMessages()
  const { data: coverage } = useCoverage({ active })
  const municipio = useSelectedMunicipio()
  const mapped = countOf(useAssetLayers(), located)
  const total = coverage?.assets?.total ?? (assets.length || null)
  const unmapped = coverage?.assets?.unmapped ?? 0
  return (
    <div className="pointer-events-none absolute bottom-9 left-2 max-w-[calc(100%-1rem)] rounded bg-slate-900/80 px-2 py-1 text-[11px] text-slate-400">
      {watershedScope && <>{t('workspace.ws_inventory_wide')} · </>}
      {mapped === 'unavailable'
        ? <>Mapped assets unavailable{total !== null && ` · ${total} in the list`}</>
        : <>{mapped} of {total ?? '…'} assets mapped</>}
      {unmapped > 0 && <span className="text-slate-400"> · {unmapped} without geometry</span>}
      {!watershedScope && <> · {municipio ? `${municipio} selected` : 'colored by type'}</>}
    </div>
  )
}

function MapView({ active, isOpen, openingKey }) {
  const store = useWorkspaceStore()
  const actions = useWorkspaceActions()
  const navigate = useNavigate()
  const isMobile = useIsMobile()
  const sidebar = useSidebar()
  const { t } = useWorkspaceMessages()
  // A phone opens map-first; the list is one tap away.
  const [listOpen, setListOpen] = useState(() => !isMobile)
  const frameRef = useRef(null)
  const panelRef = useRef(null)
  const listId = useId()
  const listToggleId = listId + '-toggle'
  const closeList = useCallback(() => {
    const focusWasInside = panelRef.current?.contains(document.activeElement)
    setListOpen(false)
    if (focusWasInside) requestAnimationFrame(() => document.getElementById(listToggleId)?.focus())
  }, [listToggleId])
  // The legacy asset list is not a second source of room rules. Keep the
  // existing shared floor even before the first ResizeObserver notification.
  const listHasRoom = () => {
    const width = frameRef.current?.getBoundingClientRect().width
    return !width || width >= LIST_MIN_ROOM
  }
  const openList = () => {
    // An explicit request takes the room from navigation, temporarily; when
    // navigation is opened again the existing sidebar callback folds this list.
    if (!isMobile && sidebar.open && !listHasRoom()) sidebar.yieldSidebar(closeList)
    setListOpen(true)
    requestAnimationFrame(() => panelRef.current?.querySelector('button[aria-label="Hide assets list"]')?.focus())
  }
  const docks = useWorkspace(DOCKS)
  const mapOnly = useWorkspace(MAP_ONLY)
  const area = useWorkspace(AREA)
  const escapeRef = useRef(null)
  const [contextMenu, setContextMenu] = useState(null)
  const docked = hasWorkspaceDocks(docks)
  useLayoutEffect(() => {
    if (!active || !listOpen || docked || mapOnly || isMobile || !sidebar.open) return undefined
    const frame = frameRef.current
    const checkRoom = () => {
      const width = frame?.getBoundingClientRect().width
      // A default list or a window resize must not squeeze the frame below the
      // room floor or leave a practically unusable sliver of a table.
      if (width && width < LIST_MIN_ROOM) closeList()
    }
    checkRoom()
    window.addEventListener('resize', checkRoom)
    const observer = typeof ResizeObserver === 'function' && frame ? new ResizeObserver(checkRoom) : null
    if (observer) observer.observe(frame)
    return () => { window.removeEventListener('resize', checkRoom); observer?.disconnect() }
  }, [active, listOpen, docked, mapOnly, isMobile, sidebar.open, closeList])
  const [dockInsets, setDockInsets] = useState(NO_INSETS)
  const reportDockInsets = useCallback((next) => setDockInsets((before) => sameInsets(before, next) ? before : next), [])
  const measuredInsets = useInsets({ frameRef, panelRef, listOpen: listOpen && !docked && !mapOnly, isMobile, dockInsets })
  const insets = mapOnly ? NO_INSETS : measuredInsets

  const layers = useWorkspace(LAYERS)
  const basemap = useWorkspace(BASEMAP)
  const terrain = useWorkspace(TERRAIN)
  const selection = useWorkspace(SELECTION)
  const group = useWorkspace(GROUP)
  const data = useDrawnFeatures()
  const { map, command, onReady, onCamera, flyTo, centerOn } = useCamera()
  useLinks({ active: active && isOpen, openingKey, flyTo })
  const [api, setApi] = useState(null)
  const watershedTool = useWatershedTool()
  const watershedPicking = watershedTool.active && active && !mapOnly
  useEffect(() => {
    if (!active || mapOnly) watershedTool.cancel()
    else if (watershedPicking) map?.getCanvas?.().focus()
  }, [active, mapOnly, watershedPicking, watershedTool.cancel, map])

  const { data: assets = [], isLoading } = useAssets({}, { active })
  const assetsById = useMemo(() => new Map(assets.map((asset) => [asset.asset_id, asset])), [assets])

  // The asset in the drawer: `{ selection, id, record }`. The drawer is open as long as that selection holds, and
  // closes when the person leaves the map; the record stays selected then.
  const [drawer, setDrawer] = useState(null)
  if (drawer && !active) setDrawer(null)
  const isDrawerOpen = active && drawer !== null && drawer.selection === selection
  const openDrawer = useCallback((id, record) => {
    setDrawer({ selection: store.getState().selection, id, record })
    const { lat, lon } = assetsById.get(id) ?? record
    if (typeof lat === 'number' && typeof lon === 'number') centerOn([lon, lat])
  }, [store, assetsById, centerOn])
  const closeDrawer = useCallback(() => {
    setDrawer(null)
    actions.clearSelection()
  }, [actions])

  const selectHit = useCallback((hit) => {
    actions.select(hit)
    const target = hit && recordTarget(hit.recordType, hit.properties)
    if (target?.type === 'page') navigate(target.path)
    else if (target?.type === 'asset') openDrawer(target.id, hit.properties)
  }, [actions, navigate, openDrawer])
  const selectRow = useCallback((row) => {
    actions.select(selectionOfRow(row))
    openDrawer(row.asset_id, row)
  }, [actions, openDrawer])
  const setStatus = useCallback((id, status) => actions.setStatus(id, { ...status, at: new Date().toISOString() }), [actions])

  const focusMap = useCallback(() => {
    requestAnimationFrame(() => {
      const canvas = map?.getCanvas?.()
      if (canvas && !canvas.closest('[data-active="false"]')) canvas.focus()
    })
  }, [map])
  const closeMenu = useCallback((restoreFocus) => {
    setContextMenu(null)
    if (restoreFocus) focusMap()
  }, [focusMap])
  const openMenu = useCallback((next) => {
    if (active && !mapOnly) setContextMenu(next)
  }, [active, mapOnly])
  const toggleMapOnly = useCallback(() => {
    actions.setMapOnly(!store.getState().mapOnly)
    closeMenu(false)
    focusMap()
  }, [actions, store, closeMenu, focusMap])
  useEffect(() => {
    if (!active) closeMenu(false)
  }, [active, closeMenu])
  useEffect(() => {
    if (!active) return undefined
    const onKey = (event) => {
      if (event.defaultPrevented) return
      if (event.key.toLowerCase() === 'm' && event.altKey && !event.ctrlKey && !event.metaKey) {
        if (menuIsOpen() || document.querySelector('[role="dialog"]') || (sidebar.mobile && sidebar.open)) return
        event.preventDefault()
        if (!event.repeat) toggleMapOnly()
        return
      }
      if (watershedPicking && event.key === 'Escape') {
        event.preventDefault()
        watershedTool.cancel()
        requestAnimationFrame(() => document.querySelector('[data-gw-watershed-pick]')?.focus())
        return
      }
      if (watershedPicking && event.target === map?.getCanvas?.() && event.key === 'Enter' && api?.watershedsAt) {
        event.preventDefault()
        const rect = map.getCanvas().getBoundingClientRect()
        watershedTool.finish(api.watershedsAt([(rect.width + insets.left - insets.right) / 2,
          (rect.height + insets.top - insets.bottom) / 2]))
        return
      }
      if (!watershedPicking && event.key === 'F10' && event.shiftKey && !mapOnly && event.target === map?.getCanvas?.() && api) {
        event.preventDefault()
        const x = (window.innerWidth + insets.left - insets.right) / 2
        const y = (window.innerHeight + insets.top - insets.bottom) / 2
        const { lng, lat } = map.unproject([x, y])
        openMenu({ point: [x, y], lngLat: [lng, lat], hits: api.pickAt([x, y]) })
        return
      }
      if (event.key !== 'Escape' || menuIsOpen() || document.querySelector('[role="dialog"]') || (sidebar.mobile && sidebar.open)) return
      if (mapOnly) { event.preventDefault(); toggleMapOnly(); return }
      if (escapeRef.current?.()) { event.preventDefault(); return }
      if (store.getState().selection || store.getState().group) {
        event.preventDefault()
        closeDrawer()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, sidebar.mobile, sidebar.open, mapOnly, map, api, insets, openMenu, toggleMapOnly, store, closeDrawer, watershedPicking, watershedTool.cancel, watershedTool.finish])

  // What the page around the map has to know (gis-workspace/shell.js).
  useLayoutEffect(() => {
    if (!active) return
    const isNarrow = window.innerWidth - insets.left - insets.right <= NARROW_FRAME
    setShell({ mapOnly, insets: { ...insets, bottom: insets.bottom + CREDITS_HEIGHT + (isNarrow ? NOTE_HEIGHT : 0) } })
  }, [active, mapOnly, insets])
  useLayoutEffect(() => (active ? () => setShell({ mapOnly: false, insets: NO_INSETS }) : undefined), [active])

  useEffect(() => {
    if (!map || !isOpenToTests()) return undefined
    window.__gisWorkspace = { map, store }
    return () => { delete window.__gisWorkspace }
  }, [map, store])

  return (
    <MapApiProvider api={api}>
      <WorkspaceControls active={active && isOpen && !mapOnly} />
      <div className="ayl-map-host" data-testid="map-backdrop">
        {/* Not before the stored arrangement is known, or the map would open in one place and jump to another. */}
        {isOpen && (
          <AssetMap
            layers={layers}
            data={data}
            basemap={basemap}
            terrain={terrain}
            selection={selection}
            group={group}
            insets={insets}
            homeExtent={HOME_EXTENT}
            initialCamera={store.getState().camera}
            cameraCommand={command}
            active={active}
            showLegacyCards={!docked && !mapOnly}
            mapOnly={mapOnly}
            escapeRef={escapeRef}
            onContextMenu={openMenu}
            onWatershedPick={watershedPicking ? watershedTool.finish : undefined}
            onReady={onReady}
            onApi={setApi}
            onSelect={selectHit}
            onCamera={onCamera}
            onStatus={setStatus}
          >
            {!mapOnly && <CoverageNote active={active} assets={assets} watershedScope={area?.type === 'watershed'} />}
            {mapOnly && <button type="button" className="pointer-events-auto absolute left-3 top-3 min-h-11 rounded-lg border border-slate-600 bg-slate-950 px-3 text-sm text-slate-100" onClick={toggleMapOnly}>{t('workspace.exit_map_only')}</button>}
          </AssetMap>
        )}
      </div>

      {/* Over the map this box is only a frame for the floating list: what is not
          a panel lets the pointer through to the map. */}
      <div ref={frameRef} className="ayl-map-overlay pointer-events-none relative h-full">
        {!docked && !mapOnly && (listOpen ? (
          <aside
            ref={panelRef}
            id={listId}
            aria-label="Assets"
            style={isMobile ? { maxHeight: `max(0px, calc(50% - ${PANEL_GAP}px))` }
              : { maxWidth: `max(0px, calc(100% - ${LIST_RESERVE_WIDTH}px))` }}
            className="pointer-events-auto absolute flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-700/70 bg-slate-950/95 shadow-2xl backdrop-blur max-md:inset-x-2 max-md:bottom-2 max-md:h-[45%] md:bottom-3 md:right-3 md:top-3 md:w-[440px]"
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
                onClick={closeList}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0">
              <ErrorBoundary label="Assets">
                <AssetsTable
                  assets={assets}
                  isLoading={isLoading}
                  active={active}
                  selectedId={isDrawerOpen ? drawer.id : selection?.recordType === 'asset' ? selection.recordId : undefined}
                  onSelect={selectRow}
                />
              </ErrorBoundary>
            </div>
          </aside>
        ) : (
          // Left of MapLibre's zoom control, which keeps the frame's top-right corner.
          <button
            type="button"
            id={listToggleId}
            aria-label="Show assets list"
            aria-controls={listId}
            aria-expanded="false"
            onClick={openList}
            className="pointer-events-auto absolute right-12 top-2.5 flex min-h-11 min-w-11 items-center gap-1.5 rounded-md border border-slate-700/70 bg-slate-950/85 px-2.5 py-1.5 text-[11px] text-slate-300 shadow-xl backdrop-blur hover:text-slate-100"
          >
            <List className="h-3.5 w-3.5" /> Assets
          </button>
        ))}
        <WorkspaceDocks active={active && isOpen && !mapOnly} frameRef={frameRef} onInsets={reportDockInsets} />
      </div>

      <AssetDetail asset={!mapOnly && isDrawerOpen ? assetsById.get(drawer.id) ?? drawer.record : null} onClose={closeDrawer} />
      {active && !mapOnly && contextMenu && (
        <MapContextMenu key={`${contextMenu.point[0]}:${contextMenu.point[1]}`} menu={contextMenu} onClose={closeMenu}
          onPick={selectHit}
          onFilterArea={(hit) => actions.setAreaFilter({ type: 'municipio', id: hit.recordId, name: hit.properties.name })}
          onClearArea={() => actions.setAreaFilter(null)}
          onClearSelection={closeDrawer}
          onHome={() => api?.home()}
          onMapOnly={toggleMapOnly}
          hasArea={Boolean(area)} hasSelection={Boolean(selection || group)}
        />
      )}
    </MapApiProvider>
  )
}

/** The map page. It stays mounted behind the other pages (WorkspaceHost); `active`: it is the page being shown. */
export default function MapPage({ active = true }) {
  const location = useLocation()
  const [{ store, persistence, openingKey, view }] = useState(() => ({
    store: createWorkspaceStore({ registry: REGISTRY }),
    persistence: createPersistence(),
    openingKey: location.key,
    view: readLink(location, REGISTRY).view,
  }))
  const [isOpen, setOpen] = useState(false)

  // As a layout effect it runs before the effects that ask for data. The map waits for this answer, so it should not
  // wait behind megabytes.
  useLayoutEffect(() => {
    const { ready, disconnect } = connectPersistence(store, persistence, { view })
    let connected = true
    ready.then(() => { if (connected) setOpen(true) })
    return () => {
      connected = false
      disconnect()
      persistence.destroy()
    }
  }, [store, persistence, view])

  return (
    <WorkspaceProvider store={store} persistence={persistence}>
      <WorkspaceDataProvider active={active}>
        <CardData />
        <MapView active={active} isOpen={isOpen} openingKey={openingKey} />
      </WorkspaceDataProvider>
    </WorkspaceProvider>
  )
}
