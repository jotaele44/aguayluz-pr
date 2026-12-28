// Draws the workspace on the map. This is the only code that adds, removes, orders, shows, filters or restyles its
// layers: `sync` is told what should be there, compares it with what the map got from here, and writes the difference.
//
// A layer draws from the source `src-<layerId>` in style layers `<layerId>-<part>`. It is added the first time there is
// something of it to show and after that only hidden, so showing it again costs next to nothing.

import { sameValue } from '../state/immutable.js'
import { featureIdOf } from '../state/selection.js'
import { idAbove, movesTo, stackOrder } from './drawOrder.js'
import { drawnFeatures, recordsAtPoint } from './drawnFeatures.js'
import { createGroundCover } from './groundCover.js'
import { withOpacity } from './layerPaint.js'
import { IS_NAME, LOCAL_ORDER, opaquePaint, placeNames } from './localBasemap.js'
import { createNetworkStatus, reasonOf } from './networkStatus.js'

const SOURCE = 'src-'
const sourceId = (id) => `${SOURCE}${id}`
const NONE = []
const NO_LIMIT = { minzoom: 0, maxzoom: 24 }

const collection = (features) => ({ type: 'FeatureCollection', features })

// A ring around a selected point, an outline around a selected line or area.
const SELECTION = [
  {
    id: 'selection-line', type: 'line', filter: ['!=', ['geometry-type'], 'Point'],
    paint: { 'line-color': '#e0f2fe', 'line-width': 2.4 },
  },
  {
    id: 'selection-dot', type: 'circle', filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-radius': 11, 'circle-color': 'rgba(56,189,248,0.08)',
      'circle-stroke-color': '#e0f2fe', 'circle-stroke-width': 2.4,
    },
  },
].map((part) => ({ ...part, ...NO_LIMIT, band: 'overlay', layout: {} }))

const changedKeys = (before = {}, after = {}) => (
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => !sameValue(before[key], after[key]))
)

/**
 * `map` is the engine's map, started with `mapStyle()`. `onStatus(id, { state, reason? })` hears about network layers
 * and basemaps (`loading`, `ready`, `error`, and `idle` while hidden or outside the zoom range) and about any layer
 * that could not be drawn (`error`, and `ready` once it can). Reasons are codes: `network`, `http_<status>`,
 * `not_drawn`.
 *
 * About a layer with data it speaks of the drawing alone, and says each thing once. What is known about the data
 * (`empty`, `unavailable`) is kept beside it, not overwritten by it.
 */
export function createLayerRuntime(map, { registry, onStatus = () => {}, now = Date.now }) {
  const relief = registry.layers.find((layer) => layer.kind === 'terrain')

  let wanted = null // the last arguments of `sync`
  const sources = new Map() // layer id → { features, tiles, refused }: what each source got
  const parts = new Map() // style layer id → { layerId, band, spec, refused }: what each style layer got
  let picks = [] // [style layer id, pick] of what a pointer can find, topmost first
  let terrainOn = false
  let refresh = null

  // The style is missing before it has loaded and while the graphics context is lost.
  const isReady = () => Boolean(map.getLayer(LOCAL_ORDER[0]))

  // ── News ──
  // Each state is told once, for new pictures once more, and never in the middle of a drawing: whoever hears it may
  // ask for the next one.

  const told = new Map()
  let held = null

  function report(id, state, reason) {
    const status = { state, ...(reason && { reason }) }
    if (sameValue(told.get(id), status)) return
    told.set(id, status)
    if (held) held.push([id, status])
    else onStatus(id, status)
  }

  const network = createNetworkStatus(map, report)
  const ground = createGroundCover(map)

  // ── Errors ──
  // The engine reports most mistakes as an event instead of throwing, even those of the call that is being made. Once
  // somebody listens it no longer writes them to the console, so what nobody handles is written here.

  let attempt = null

  /** Makes the calls for one layer. Whatever goes wrong stays with that layer. */
  function succeeds(write) {
    attempt = { failed: false }
    try {
      write()
    } catch (error) {
      attempt.failed = true
      console.error(error)
    }
    const { failed } = attempt
    attempt = null
    return !failed
  }

  function onError(event) {
    const { error, sourceId: from, tile } = event
    const id = from?.startsWith(SOURCE) ? from.slice(SOURCE.length) : null
    if (tile && sources.get(id)?.tiles) {
      network.tileFailed(event)
      return
    }
    console.error(error)
    if (attempt) attempt.failed = true
    else if (from?.startsWith('local-')) report('local', 'error', reasonOf(error))
    else if (sources.has(id)) {
      sources.get(id).refused = true
      report(id, 'error', 'not_drawn')
    }
  }

  // ── What should be there ──
  // Basemaps, layers and the selection are the same kind of thing: an id, a source, and style layers.

  const lastDrawn = new Map()

  // New features are a new download for the engine, so the same question gets the same array.
  function featuresFor(layer, features, question) {
    const last = lastDrawn.get(layer.id)
    if (last?.features === features && sameValue(last.question, question)) return last.result
    const result = drawnFeatures(layer, features, question)
    lastDrawn.set(layer.id, { features, question, result })
    return result
  }

  const basemapThing = (basemap) => ({
    id: basemap.id,
    visible: basemap.id === wanted.basemap,
    tiles: basemap.source,
    parts: [{
      id: `${basemap.id}-raster`, type: 'raster', band: 'basemap', ...NO_LIMIT,
      layout: {}, paint: opaquePaint(basemap.paint),
    }],
  })

  // The registry switches names off with an empty text.
  const drawsSomething = ({ id, layout }) => parts.has(id) || layout?.['text-field'] !== ''

  function layerThing(layer, settings) {
    const { visible, subject, style = {} } = settings
    const features = wanted.data?.[layer.id] ?? NONE
    const isEmpty = !layer.source && features.length === 0 && !sources.has(layer.id)
    if (!visible || isEmpty) return { id: layer.id, visible: false }
    const { opacity = layer.opacity, minzoom = layer.minzoom, maxzoom = layer.maxzoom } = settings
    const group = wanted.group?.layerId === layer.id ? wanted.group : null
    const names = Boolean(layer.label && style.labels && features[0]?.geometry?.type.endsWith('Polygon'))
    // The engine hides a layer *at* its maximum, so "up to the closest zoom" has to be more than that.
    const top = maxzoom >= map.getMaxZoom() ? NO_LIMIT.maxzoom : maxzoom
    return {
      id: layer.id,
      visible,
      ...(layer.source
        ? { tiles: layer.source(now()), refreshMs: layer.refreshMs }
        : { features: featuresFor(layer, features, { group, names }) }),
      cluster: layer.cluster && {
        cluster: style.cluster ?? true, clusterMaxZoom: layer.cluster.maxZoom, clusterRadius: layer.cluster.radius,
      },
      isClear: opacity === 0,
      parts: layer.style({ style, subject, opacity: 1 }).filter(drawsSomething).map((part) => ({
        ...part,
        paint: withOpacity(part, opacity, group !== null),
        ...(names && part.id === `${layer.id}-label` && { filter: IS_NAME }),
        minzoom: Math.max(minzoom, part.minzoom ?? 0),
        maxzoom: Math.min(top, part.maxzoom ?? NO_LIMIT.maxzoom),
      })),
    }
  }

  // The selected record is marked where it is drawn, or where it was clicked when it is not among the data. It stays
  // marked when its layer is hidden, because it stays selected.
  let lastSelected = {}

  function selectionThing() {
    const { selection, data } = wanted
    const layer = selection && registry.layerById[selection.layerId]
    const features = (layer && data?.[layer.id]) ?? NONE
    if (!sameValue(lastSelected.selection, selection) || lastSelected.features !== features) {
      const found = features.find(({ properties }) => featureIdOf(layer, properties) === selection.featureId)
      const place = selection?.lngLat && {
        type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: selection.lngLat },
      }
      lastSelected = { selection, features, result: [found ?? place].filter(Boolean) }
    }
    const { result = NONE } = lastSelected
    return { id: 'selection', visible: result.length > 0, features: result, parts: SELECTION }
  }

  function thingsWanted() {
    const layers = (wanted.layers ?? NONE).filter(({ id }) => registry.layerById[id])
    return [
      ...registry.basemaps.filter((basemap) => basemap.source).map(basemapThing),
      ...layers.map((settings) => {
        let thing = { id: settings.id, visible: false, refused: true }
        succeeds(() => { thing = layerThing(registry.layerById[settings.id], settings) })
        return thing
      }),
      selectionThing(),
    ].map((thing) => ({ ...thing, parts: thing.visible ? shown(thing) : hidden(thing) }))
  }

  const shown = ({ parts: list }) => list.map((part) => ({ ...part, layout: { ...part.layout, visibility: 'visible' } }))

  // Whatever else changed about a hidden layer waits until it is shown.
  const hidden = ({ id }) => [...parts].filter(([partId, part]) => part.layerId === id && map.getLayer(partId))
    .map(([partId, { band, spec }]) => ({ ...spec, id: partId, band, layout: { ...spec.layout, visibility: 'none' } }))

  // ── Writing ──

  function putSource({ id, tiles, features, cluster }) {
    const source = map.getSource(sourceId(id))
    const last = sources.get(id)
    let refused = false
    if (!source) map.addSource(sourceId(id), tiles ?? { type: 'geojson', data: collection(features), ...cluster })
    else if (tiles) {
      if (!sameValue(last?.tiles.tiles, tiles.tiles)) {
        source.setTiles(tiles.tiles)
        told.delete(id) // The state may be the same, but when the pictures arrived is news.
      }
    } else {
      if (last?.features !== features) source.setData(collection(features))
      else refused = last.refused
      // Asked of the engine, because a style rebuilt after a lost context has the first setting again.
      if (cluster && source.getClusterOptions().cluster !== cluster.cluster) {
        source.setClusterOptions({ cluster: cluster.cluster })
      }
    }
    sources.set(id, { tiles, features, refused })
  }

  // The engine may take later what it refused once: it had lost its graphics context, or was short of memory. So what
  // it refused of a layer is forgotten when the layer is hidden, and when somebody asks for it again (`redraw`).
  function forget(layerId) {
    for (const [partId, part] of parts) if (part.layerId === layerId && part.refused) parts.delete(partId)
    const source = sources.get(layerId)
    if (source?.refused) sources.set(layerId, { ...source, features: undefined, refused: false })
  }

  // What was refused is offered again only when it has changed, and then as a whole.
  function putPart(layerId, { id, band, pick: _pick, ...part }, order) {
    const spec = { ...part, source: sourceId(layerId) }
    const last = parts.get(id)
    if (last && sameValue(last.spec, spec)) return !last.refused
    const done = succeeds(() => {
      if (map.getLayer(id)) restyle(id, last && !last.refused ? last.spec : {}, spec)
      else map.addLayer({ id, ...spec }, idAbove(order, id, map.getLayersOrder()))
    })
    parts.set(id, { layerId, band, spec, refused: !done })
    return done
  }

  function restyle(id, before, after) {
    for (const name of changedKeys(before.paint, after.paint)) map.setPaintProperty(id, name, after.paint[name])
    for (const name of changedKeys(before.layout, after.layout)) map.setLayoutProperty(id, name, after.layout[name])
    if (!sameValue(before.filter, after.filter)) map.setFilter(id, after.filter)
    if (before.minzoom !== after.minzoom || before.maxzoom !== after.maxzoom) {
      map.setLayerZoomRange(id, after.minzoom, after.maxzoom)
    }
  }

  function put(thing, order) {
    const { id, visible, tiles } = thing
    let done = !thing.refused
    if (visible) done = succeeds(() => putSource(thing)) && !sources.get(id).refused && done
    else forget(id)
    for (const part of thing.parts) done = putPart(id, part, order) && done
    if (tiles && visible) network.watch(sourceId(id), id)
    else network.forget(sourceId(id))
    if (!done) report(id, 'error', 'not_drawn')
    else if (visible && told.get(id)?.reason === 'not_drawn') report(id, 'ready')
  }

  // Nothing reads a height from the mesh. The tilt that a person expects with it moves the camera, so the page asks for
  // it: a mode can switch terrain too, and no mode moves the camera.
  function putTerrain(on) {
    if (on !== terrainOn) map.setTerrain(on ? { source: sourceId(relief.id), exaggeration: relief.terrain.exaggeration } : null)
    terrainOn = on
  }

  // Pictures of the weather get old. One timer asks for new ones while such a layer is visible.
  function keepFresh(things) {
    const every = Math.min(...things.map(({ visible, refreshMs }) => (visible && refreshMs) || Infinity))
    if (every === Infinity) stopRefresh()
    else refresh ??= setInterval(draw, every)
  }

  function stopRefresh() {
    clearInterval(refresh)
    refresh = null
  }

  function draw() {
    if (wanted.active === false) stopRefresh()
    if (wanted.active === false || !isReady()) return
    held = []
    const things = thingsWanted()
    const order = [...LOCAL_ORDER, ...stackOrder(things.flatMap((thing) => thing.parts))]
    for (const { id, before } of movesTo(map.getLayersOrder(), order)) map.moveLayer(id, before)
    for (const thing of things) put(thing, order)
    const cover = things.find(({ visible, parts: [part] }) => visible && part?.band === 'basemap' && map.getLayer(part.id))
    ground.use(cover ? sourceId(cover.id) : null)
    if (relief) succeeds(() => putTerrain(Boolean(wanted.terrain && map.getSource(sourceId(relief.id)))))
    const pickOf = new Map(things.filter(({ visible, isClear }) => visible && !isClear)
      .flatMap((thing) => thing.parts.filter(({ pick }) => pick).map(({ id, pick }) => [id, pick])))
    picks = order.filter((id) => pickOf.has(id)).reverse().map((id) => [id, pickOf.get(id)])
    keepFresh(things)
    const news = held
    held = null
    for (const [id, status] of news) onStatus(id, status)
  }

  // The style has loaded, or was rebuilt after the graphics context was lost. The engine rebuilds it with our layers
  // and their data in it, so only what was asked for meanwhile is left to do.
  function onStyle() {
    placeNames(map)
    if (wanted) draw()
  }

  map.on('style.load', onStyle)
  map.on('error', onError)
  if (isReady()) placeNames(map)

  const layerOf = ({ source }) => (source?.startsWith(SOURCE) ? registry.layerById[source.slice(SOURCE.length)] : undefined)

  return {
    /**
     * Makes the map show this, and nothing else of the workspace. Calling it again with the same values writes nothing.
     *
     * `layers`: the settings of every layer, in draw order (`select.layers(state)`).
     * `data`: `{ [layerId]: features }` to draw. New features are a new array. A municipio of `municipio_status`
     * brings its `subject`, `value` and `class` along; `subjectValues` is not read here.
     * `basemap`: `osm`, `satellite` or `local`. `terrain`: 3D terrain on or off. `selection`, `group`: as in the state.
     * `active`: false while the map is hidden. Then nothing is written or asked for, and the last call takes effect
     * when it is true again.
     *
     * It never moves the camera, not even when `terrain` is switched.
     */
    sync(next) {
      wanted = next
      draw()
    },

    /**
     * Offers a layer to the map once more that it could not draw (`not_drawn`). Switching the layer off and on does the
     * same. The answer comes through `onStatus`: `ready`, or nothing new when the map refuses it again.
     */
    redraw(layerId) {
      forget(layerId)
      if (wanted) draw()
    },

    /** The style layers a pointer can find, topmost first: `pin`, `bubble`, `line`, `area` or `municipio`. */
    pickLayers: (kind) => picks.filter(([id, pick]) => pick === kind && map.getLayer(id)).map(([id]) => id),

    /** The registry entry of a feature found on the map, or undefined when it is not one of the workspace's. */
    layerOf,

    /**
     * The records a feature found on the map stands for, as they are in `data`: one, or all alerts of a pin that
     * shows a number, the drawn one first. What the map itself returns is a cut copy with the runtime's own marks.
     */
    recordsOf(found) {
      const layer = layerOf(found)
      const id = layer ? featureIdOf(layer, found.properties) : null
      const features = (id !== null && wanted?.data?.[layer.id]) || NONE
      const record = features.find(({ properties }) => featureIdOf(layer, properties) === id)
      if (!record) return []
      return layer.stack ? recordsAtPoint(layer, features, record) : [record]
    },

    destroy() {
      stopRefresh()
      network.destroy()
      ground.destroy()
      map.off('style.load', onStyle)
      map.off('error', onError)
      if (!isReady()) return // the map has been removed, and everything with it
      if (terrainOn) map.setTerrain(null)
      for (const id of parts.keys()) if (map.getLayer(id)) map.removeLayer(id)
      for (const id of sources.keys()) if (map.getSource(sourceId(id))) map.removeSource(sourceId(id))
    },
  }
}
