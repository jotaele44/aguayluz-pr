import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { X } from 'lucide-react'
import { useSpatialTools, SpatialToolsPanel } from './SpatialToolsPanel'
import { PinInfoPanel, bindPinHover, pinPanelSide, usePinPanel } from './pin-info'
import { IntelCard, LeftCards } from './MapCards'
import { NO_INSETS } from '@/components/gis-workspace/frame/overlayParts'
import { recordTarget } from './gis-workspace/data/recordTarget.js'
import { cameraOf, move, openBubble, openingView } from './gis-workspace/host/camera.js'
import { MIN_ZOOM } from './gis-workspace/host/extent.js'
import { createLayerRuntime } from './gis-workspace/host/layerRuntime.js'
import { mapStyle } from './gis-workspace/host/localBasemap.js'
import { createMapApi, createPointer } from './gis-workspace/host/mapApi.js'
import { createPointing } from './gis-workspace/host/pointing.js'
import { ViewerBridge } from './gis-workspace/host/viewerBridge.jsx'
import { useManifest } from './gis-workspace/data/WorkspaceData.jsx'
import { useWorkspaceMessages } from './gis-workspace/messages.js'
import { REGISTRY } from './gis-workspace/registry/index.js'
import { sameSelection } from './gis-workspace/state/selection.js'
import { sameCamera } from './gis-workspace/state/workspaceStore.js'
import { createGisClient } from '../lib/gis/gisApi'
import { createNetworkClient } from '../lib/gis/networkApi'
import { API_BASE } from '../lib/api'

// maplibre-gl 6 is ESM-only and loads its worker from a separate module that
// it locates through `import.meta.url`, which a bundle does not preserve. Hand
// it the self-contained worker chunk that Vite's worker pipeline emits instead
// (plain `?url` would ship the worker without the shared chunk it imports).
maplibregl.setWorkerUrl(maplibreWorkerUrl)

// ── Pin information panel ──
// Hovering a pin previews every field of its record at once, on the side of the
// map with fewer pins (clusters included); clicking opens the full view. Pin
// records come from ingested feeds (an alert's source_title originates in a
// third-party feed), so the panel renders them through React as text and links
// only absolute http(s) URLs: nothing in a record is ever parsed as HTML.
const SUBTITLES = { asset: 'municipality', event: 'event_type', alert: 'module_id', gauge: 'flood_category' }
const RECORD_OPTIONS = Object.fromEntries(REGISTRY.layers.map(({ id, recordType, titleField }) => (
  [id, { titleKey: titleField ?? undefined, subtitleKey: SUBTITLES[recordType] }]
)))
const recordOptions = (item) => RECORD_OPTIONS[item?.hit.layerId]

const sameItems = (a, b) => a.length === b.length && a.every((item, i) => item.id === b[i].id)

// The file calls an earthquake a service interruption. Here it goes by its own name.
function titleKeyOf({ layerId, properties }) {
  const { classes, titleKey } = REGISTRY.layerById[layerId]
  return layerId === 'service_events' && classes.classOf(properties) === 'earthquake' ? 'class.event.earthquake' : titleKey
}

const layersReading = (dataKey) => REGISTRY.layers.filter((layer) => layer.dataKey === dataKey).map(({ id }) => id)
const [ASSETS, EVENTS, ALERTS] = ['assets', 'events', 'alerts'].map(layersReading)

/**
 * The map of the workspace. It draws what it is told and keeps none of it: the page passes the state of the store in,
 * and hears what a person does. Only this module constructs the engine; `createLayerRuntime` draws the layers.
 *
 * `layers`, `basemap`, `terrain`: what the store's `select` gives. `data`: `{ [layerId]: features }`. `selection` and
 * `group`: as in the state. `insets`: how much of each edge of the map the page's floating panels cover. The map always
 * fills its box; the overlays below, MapLibre's controls, the pin panel and camera moves keep to the uncovered part.
 * `initialCamera`: where the map opens, or null for `homeExtent`; read once. `cameraCommand`: a move, as `move` in
 * host/camera.js takes it; each new object is carried out once. `active`: false while another page is shown.
 * `toolLockRef`: true while a spatial tool holds the map. `children` are drawn in the uncovered part too.
 *
 * `onReady(map)`: the style has loaded. `onApi(api)`: what panels may ask of the map (`createMapApi`); it is given again
 * when the views to go back to change. `onSelect(hit)`: a selection for the store with the `kind` of what was hit and
 * the record's `properties`, or null when a person closes a record. `onCamera(camera, command)`: the camera has come to rest
 * somewhere else; `command` is the `cameraCommand` that brought it there, or null. `onStatus(id, status)`: see
 * `createLayerRuntime`. `onContextMenu({ point, lngLat, hits })`.
 */
export default function AssetMap({
  layers, data, basemap, terrain, selection = null, group = null, insets = NO_INSETS, homeExtent, initialCamera = null,
  cameraCommand = null, active = true, showLegacyCards = true, mapOnly = false, escapeRef, toolLockRef, children = null, onReady, onApi, onSelect, onCamera, onStatus, onContextMenu, onWatershedPick,
}) {
  const { t } = useWorkspaceMessages()
  const { manifest } = useManifest()
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const runtimeRef = useRef(null)
  const pointingRef = useRef(null)
  const commandRef = useRef(null)
  const ownLockRef = useRef(false)
  const lockRef = toolLockRef ?? ownLockRef
  const [mapReady, setMapReady] = useState(false)
  // Set when the browser cannot create the map (e.g. no WebGL2); the page then
  // shows why instead of going blank.
  const [mapFailed, setMapFailed] = useState(null)
  const [showTools, setShowTools] = useState(false)
  const toolsButtonRef = useRef(null)
  const [viewerSlot, setViewerSlot] = useState(null)
  const [history, setHistory] = useState(null)
  const [catalog, setCatalog] = useState(null)
  const [pointer] = useState(createPointer)
  const pinPanel = usePinPanel()

  // The engine's handlers live as long as the map; they read what holds now from here.
  const latest = useRef(null)
  latest.current = { insets, data, manifest, active, mapOnly, lockRef, pinPanel, t, onReady, onSelect, onCamera, onStatus, onContextMenu, onWatershedPick }
  const getInsets = useCallback(() => latest.current.insets, [])

  // ── Records under the pointer ──

  const itemOf = (hit) => ({ id: `${hit.layerId}:${hit.featureId}`, layer: latest.current.t(titleKeyOf(hit)), hit, properties: hit.properties })

  // The full view of a record. Those with a view of their own (an asset, an alert, a municipio) open there, which the
  // page does; the shared panel opens in full for the others.
  const openItem = (items, index, side) => {
    const item = items[index] ?? items[0]
    if (!item) return
    const { pinPanel: panel, onSelect: select } = latest.current
    if (recordTarget(item.hit.recordType, item.properties)) panel.close()
    else panel.open({ items, index, side })
    select?.(item.hit)
  }

  const closePanel = () => {
    const wasOpen = pinPanel.mode === 'full'
    pinPanel.close()
    if (wasOpen) onSelect?.(null)
  }

  // ── The map ──

  useEffect(() => {
    const container = containerRef.current
    let map
    try {
      map = new maplibregl.Map({
        container,
        style: mapStyle(),
        minZoom: MIN_ZOOM,
        locale: {
          'Map.Title': t('map.canvas'),
          'NavigationControl.ZoomIn': t('map.zoom_in'),
          'NavigationControl.ZoomOut': t('map.zoom_out'),
          'AttributionControl.ToggleAttribution': t('map.credits'),
        },
        ...openingView({
          camera: initialCamera, insets, extent: homeExtent,
          size: { width: container.clientWidth || Infinity, height: container.clientHeight || Infinity },
        }),
      })
    } catch (error) {
      setMapFailed(String(error?.message ?? error))
      return undefined
    }
    mapRef.current = map
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')

    const runtime = createLayerRuntime(map, { registry: REGISTRY, onStatus: (id, status) => latest.current.onStatus?.(id, status) })
    runtimeRef.current = runtime
    const shapeRecordsOf = (layerId) => latest.current.manifest?.layers.find(({ layer_id: id }) => id === layerId)?.shape_records
    const pointing = createPointing({ map, runtime, shapeRecordsOf })
    pointingRef.current = pointing

    const unavailable = () => latest.current.lockRef.current || !latest.current.active || latest.current.mapOnly
    const isLocked = () => unavailable() || !!latest.current.onWatershedPick
    const sideFor = (point, mode) => pinPanelSide(
      map, [...runtime.pickLayers('pin'), ...runtime.pickLayers('bubble')], { insets: getInsets(), pointerX: point.x, mode },
    )

    // 'style.load' instead of 'load': the latter waits for raster tiles, which never resolve offline. It comes again
    // when the graphics context was lost and is back.
    const onStyle = () => {
      map.off('style.load', onStyle)
      setMapReady(true)
      latest.current.onReady?.(map)
    }
    map.on('style.load', onStyle)

    // The engine also says that it moved when only its box has changed.
    let camera = cameraOf(map)
    map.on('moveend', () => {
      const command = commandRef.current
      commandRef.current = null
      const next = cameraOf(map)
      if (sameCamera(next, camera)) return
      camera = next
      latest.current.onCamera?.(next, command)
    })

    // Hover previews at once; nothing previews while a spatial tool holds the map.
    bindPinHover(map, {
      layers: () => runtime.pickLayers('pin'),
      isLocked,
      onHover: ({ features, point }) => {
        const items = pointing.hitsOf('pin', features).map(itemOf)
        if (items.length) latest.current.pinPanel.preview({ items, side: sideFor(point) })
      },
      onLeave: () => latest.current.pinPanel.release(),
      onMove: ({ point }) => {
        latest.current.pinPanel.track(point.x)
        // A municipio lies under almost every point, so a hand there would say nothing.
        const target = isLocked() ? null : pointing.targetAt(point)
        map.getCanvas().style.cursor = latest.current.onWatershedPick ? 'crosshair' : target && target.kind !== 'municipio' ? 'pointer' : ''
      },
    })

    // Touch context actions need a real long press, not a synthetic tap. Cancel on motion,
    // pointer cancellation, or a second contact; a successful one consumes its following click.
    const canvas = map.getCanvas()
    let pendingPress = null
    let suppressClickUntil = 0
    const cancelPress = () => {
      if (pendingPress) clearTimeout(pendingPress.timer)
      pendingPress = null
    }
    const openAt = (point) => {
      const { onContextMenu: open } = latest.current
      if (!open || isLocked()) return false
      const { lng, lat } = map.unproject(point)
      open({ point, lngLat: [lng, lat], hits: pointing.pickAt(point) })
      return true
    }
    const pressDown = (event) => {
      if (event.pointerType !== 'touch' || !event.isPrimary || isLocked()) { cancelPress(); return }
      cancelPress()
      const rect = canvas.getBoundingClientRect()
      const point = [event.clientX - rect.left, event.clientY - rect.top]
      pendingPress = { id: event.pointerId, x: event.clientX, y: event.clientY, timer: setTimeout(() => {
        pendingPress = null
        if (openAt(point)) suppressClickUntil = performance.now() + 800
      }, 550) }
    }
    const pressMove = (event) => {
      if (pendingPress && (event.pointerId !== pendingPress.id || Math.hypot(event.clientX - pendingPress.x, event.clientY - pendingPress.y) > 10)) cancelPress()
    }
    canvas.addEventListener('pointerdown', pressDown)
    canvas.addEventListener('pointermove', pressMove)
    canvas.addEventListener('pointerup', cancelPress)
    canvas.addEventListener('pointercancel', cancelPress)

    // One click handler, so a click resolves to one target (`PICK_ORDER`). MapLibre runs every layer's own click
    // listener for the same click, so with one listener per layer a click on a pin also opened the municipio beneath it.
    map.on('click', ({ point, lngLat }) => {
      if (performance.now() < suppressClickUntil) return
      if (latest.current.onWatershedPick && !unavailable()) {
        latest.current.onWatershedPick(pointing.watershedsAt(point))
        return
      }
      const target = isLocked() ? null : pointing.targetAt(point)
      if (!target) return
      if (target.kind === 'bubble') {
        openBubble(map, target.found[0], { insets: getInsets() })
        return
      }
      const items = pointing.hitsOf(target.kind, target.found, [lngLat.lng, lngLat.lat]).map(itemOf)
      // Where pins overlap, open the one the preview has been stepped to.
      const { mode, items: shown, index } = latest.current.pinPanel
      openItem(items, mode && sameItems(shown, items) ? index : 0, sideFor(point, 'full'))
    })

    map.on('contextmenu', ({ point, originalEvent }) => {
      if (isLocked() || !latest.current.onContextMenu) return
      originalEvent?.preventDefault()
      if (performance.now() < suppressClickUntil) return
      openAt([point.x, point.y])
    })

    return () => {
      cancelPress()
      canvas.removeEventListener('pointerdown', pressDown)
      canvas.removeEventListener('pointermove', pressMove)
      canvas.removeEventListener('pointerup', cancelPress)
      canvas.removeEventListener('pointercancel', cancelPress)
      runtime.destroy()
      mapRef.current = null
      runtimeRef.current = null
      pointingRef.current = null
      // A map that lost its WebGL context can throw while tearing down; the
      // page is being left, so that must not take the app down with it.
      try { map.remove() } catch { /* already unusable */ }
    }
  }, [])

  // Before the style has loaded the runtime only remembers this.
  useEffect(() => {
    runtimeRef.current?.sync({ layers, data, basemap, terrain, selection, group, active })
  }, [layers, data, basemap, terrain, selection, group, active])

  useEffect(() => {
    if (!mapReady || !cameraCommand) return
    // The move that is still going on ends here. Its end is not the end of this command.
    mapRef.current.stop()
    commandRef.current = cameraCommand
    move(mapRef.current, cameraCommand, { insets: getInsets() })
  }, [mapReady, cameraCommand, getInsets])

  const canvasName = t('map.canvas')
  useEffect(() => {
    if (mapReady) mapRef.current.getCanvas().setAttribute('aria-label', canvasName)
  }, [mapReady, canvasName])

  // ── What panels may ask ──

  useEffect(() => {
    if (!mapReady || !history) return
    onApi?.(createMapApi({
      map: mapRef.current, registry: REGISTRY, pickAt: pointingRef.current.pickAt, watershedsAt: pointingRef.current.watershedsAt, getInsets, history, pointer,
      getFeatures: (layerId) => latest.current.data[layerId] ?? [],
      redraw: (layerId) => runtimeRef.current?.redraw(layerId),
    }))
  }, [mapReady, history, pointer, getInsets, onApi])

  // ── One open record ──

  const { mode, items, close } = pinPanel
  useEffect(() => {
    if (!active || mapOnly || onWatershedPick) close()
    if (mapReady && mapRef.current) mapRef.current.getCanvas().style.cursor = onWatershedPick ? 'crosshair' : ''
  }, [active, mapOnly, close, mapReady, onWatershedPick])
  // Another record was selected, in a list for example, or none.
  const shown = useRef(null)
  shown.current = mode === 'full' ? items : null
  useEffect(() => {
    if (shown.current && !shown.current.some(({ hit }) => sameSelection(hit, selection))) close()
  }, [selection, close])

  // ── Spatial tools ──
  // Backend GIS API (/gis/*): identify, search, polygon query/export, dependency
  // trace and outage scenarios run against exactly the layers switched on here.

  const targets = useMemo(() => {
    const visible = new Set(layers.filter((layer) => layer.visible).map(({ id }) => id))
    const featuresOf = (ids) => ids.flatMap((id) => data[id] ?? [])
    return {
      Assets: () => featuresOf(ASSETS.filter((id) => visible.has(id))),
      Events: () => featuresOf(EVENTS),
      Alerts: () => featuresOf(ALERTS),
    }
  }, [layers, data])
  const gisClient = useMemo(() => createGisClient(API_BASE), [])
  const networkClient = useMemo(() => createNetworkClient(API_BASE), [])
  const gis = useMemo(() => ({
    client: gisClient,
    network: networkClient,
    // Two layers can share one id of the server's list.
    activeLayers: () => [...new Set(layers.filter(({ visible }) => visible).map(({ id }) => REGISTRY.layerById[id].catalogId).filter(Boolean))],
    exportable: (layerId) => catalog?.layers.find((layer) => layer.layer_id === layerId)?.exportable ?? false,
  }), [layers, catalog, gisClient, networkClient])
  const spatialTools = useSpatialTools({ mapRef, mapReady, targets, interactionLockRef: lockRef, gis })
  useEffect(() => {
    if (!showLegacyCards && showTools) {
      setShowTools(false)
      spatialTools.setMode('off')
    }
  }, [showLegacyCards, showTools, spatialTools])

  // Escape follows the page's ordered dispatcher. This component owns the tool and the pin,
  // so the page asks it to clear exactly one of those before touching canonical selection.
  useEffect(() => {
    if (!escapeRef) return undefined
    escapeRef.current = () => {
      if (spatialTools.mode !== 'off') { spatialTools.setMode('off'); return true }
      if (pinPanel.mode) { closePanel(); return true }
      return false
    }
    return () => { escapeRef.current = null }
  }, [escapeRef, spatialTools, pinPanel, closePanel])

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
            {t('map.unavailable', { reason: mapFailed })}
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
        {showLegacyCards && <>
          <LeftCards
            insets={insets} toolsOpen={showTools} toolsButtonRef={toolsButtonRef} onToggleTools={() => setShowTools((open) => !open)}
          />
          <IntelCard />
        </>}
        {showLegacyCards && showTools && (
          // Down to the "Ask AI" launcher, which would cover the answers of the tools.
          <div className="pointer-events-none absolute right-3 top-18 flex max-h-[calc(100%-11rem)] w-[300px] max-w-[calc(100%-1.5rem)] flex-col gap-1 @max-[520px]:max-h-[calc(100%-13.75rem)]">
            {/* In a narrow frame the tools cover the button that opened them. */}
            <button
              type="button"
              onClick={() => {
                setShowTools(false)
                toolsButtonRef.current?.focus()
              }}
              className="pointer-events-auto flex items-center gap-1 self-end rounded border border-slate-700/70 bg-slate-950/85 px-2 py-1 text-[11px] text-slate-300 hover:text-slate-100"
            >
              <X className="h-3 w-3" aria-hidden="true" /> {t('map.close_tools')}
            </button>
            <div className="pointer-events-auto min-h-0 space-y-2 overflow-y-auto">
              {/* First, for this is what the button opens. The viewer's controls are longer than the free part of the map. */}
              <SpatialToolsPanel {...spatialTools} />
              {/* They bring no layout of their own. */}
              <div
                ref={setViewerSlot}
                className="rounded-xl border border-slate-700/70 bg-slate-950/85 p-3 text-[11px] text-slate-300 [&_.row]:flex [&_.row]:flex-wrap [&_.row]:gap-x-3 [&_label:has([type=range])]:flex [&_label:has([type=range])]:items-center [&_label:has([type=range])]:justify-between [&_[type=range]]:w-24"
              />
            </div>
          </div>
        )}
        {children}
      </div>
      {mapReady && (
        <ViewerBridge
          mapRef={mapRef} client={gisClient} getInsets={getInsets} pointer={pointer} slot={viewerSlot}
          onHistory={setHistory} onCatalog={setCatalog}
        />
      )}

      {!mapOnly && <PinInfoPanel
        mode={pinPanel.mode}
        items={pinPanel.items}
        index={pinPanel.index}
        side={pinPanel.side}
        insets={insets}
        recordOptions={recordOptions}
        onIndexChange={pinPanel.setIndex}
        onClose={closePanel}
        onExpand={() => openItem(pinPanel.items, pinPanel.index, pinPanel.side)}
        onPointerEnter={pinPanel.hold}
        onPointerLeave={pinPanel.release}
      />}
    </div>
  )
}
