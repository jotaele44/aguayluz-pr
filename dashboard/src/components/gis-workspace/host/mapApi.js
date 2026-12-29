// What the panels of the workspace may ask of the map. They never touch the engine: the style belongs to the layer
// runtime, and a camera move has to know what the panels cover.
import { featureIdOf } from '../state/selection.js'
import { fitExtent, flyToPoint, home } from './camera.js'

/** `[west, south, east, north]` around the features that have a place, or null when none has. */
export function extentOf(features) {
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity]
  const visit = (coordinates) => {
    if (typeof coordinates[0] !== 'number') {
      coordinates.forEach(visit)
      return
    }
    const [lon, lat] = coordinates
    west = Math.min(west, lon)
    south = Math.min(south, lat)
    east = Math.max(east, lon)
    north = Math.max(north, lat)
  }
  for (const { geometry } of features) {
    for (const part of geometry?.geometries ?? [geometry]) if (part) visit(part.coordinates)
  }
  return west <= east ? [west, south, east, north] : null
}

/** A value that changes at every move of the pointer, so it does not travel through React's state. */
export function createPointer() {
  let position = null
  const listeners = new Set()
  return {
    get: () => position,
    set(next) {
      if (next === position) return
      position = next
      for (const listener of [...listeners]) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/**
 * `map`: the engine's map. `pickAt` and `watershedsAt`: from `AssetMap`. `getFeatures(layerId)`: what the map draws
 * of a layer. `registry`: the workspace's. `getInsets()`: what covers the map now. `history`: `{ back, forward,
 * canBack, canForward }`. `pointer`: from `createPointer`. `redraw(layerId)`: from the layer runtime.
 */
export function createMapApi({ map, registry, pickAt, watershedsAt, getFeatures, getInsets, history, pointer, redraw }) {
  const show = (extent) => {
    if (!extent) return false
    const [west, south, east, north] = extent
    if (west === east && south === north) flyToPoint(map, [west, south], { insets: getInsets() })
    else fitExtent(map, extent, { insets: getInsets() })
    return true
  }
  return {
    /** Goes to a record that is on the map. False when it is not: it has no place, or a filter hides it. */
    flyToFeature(layerId, featureId) {
      const layer = registry.layerById[layerId]
      const found = getFeatures(layerId).find(({ properties }) => featureIdOf(layer, properties) === String(featureId))
      return show(found ? extentOf([found]) : null)
    },
    /** Shows all of these features at once. False when none of them has a place. */
    fitFeatures: (features) => show(extentOf(features)),
    home: () => home(map, { insets: getInsets() }),
    back: history.back,
    forward: history.forward,
    canBack: history.canBack,
    canForward: history.canForward,
    /** Offers a layer to the map once more that it could not draw (`not_drawn`). Its status says how that went. */
    redraw,
    /** The records at a point of the map, `[x, y]` in px, topmost first, as `onSelect` of the map gives them. */
    pickAt,
    watershedsAt,
    /** Where the pointer is, `[lon, lat]` or null. `useMapPointer` follows it. */
    get pointer() {
      return pointer.get()
    },
    subscribePointer: pointer.subscribe,
  }
}
