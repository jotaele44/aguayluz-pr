// Camera moves of the map. The map always fills its box; what a panel or the header covers is told by the insets, and
// a target lands in the middle of the part that is not covered. With nothing covered each call is the one the map
// made before there were panels.

import { NO_INSETS, insetOffset, insetPadding } from '../frame/overlayParts.js'
import { HOME_EXTENT, MIN_ZOOM } from './extent.js'

const MARGIN = 40 // px kept free around an extent
const LEAST = 40 // px a fit needs; the engine gives up on one that leaves it nothing
const WORLD = 512 * 2 ** MIN_ZOOM // px of the whole world when the map is as far out as it goes

const isCovered = (insets) => Object.values(insetPadding(insets)).some((edge) => edge > 0)

// How much to keep free at both ends of one axis. In a very small box the margin shrinks, then the panels are ignored.
function edges(size, start, end, least = LEAST) {
  const free = size - start - end
  if (free < least) return [0, 0]
  const margin = Math.min(MARGIN, (free - least) / 2)
  return [start + margin, end + margin]
}

/**
 * The `padding` of a fit: the covered edges plus a margin. `size` is the map's box in px. `degrees`: how wide the extent
 * is. In less room than that takes when the map is as far out as it goes, the engine would show a place beside it.
 */
export function fitPadding(insets, { width = Infinity, height = Infinity } = {}, degrees = 0) {
  const covered = insetPadding(insets ?? NO_INSETS)
  const [left, right] = edges(width, covered.left, covered.right, Math.max(LEAST, (degrees / 360) * WORLD))
  const [top, bottom] = edges(height, covered.top, covered.bottom)
  return [left, right, top, bottom].every((edge) => edge === MARGIN) ? MARGIN : { top, right, bottom, left }
}

// A map without a box (hidden, or in a test) has no size to respect.
function sizeOf(map) {
  const box = map.getContainer?.()
  return { width: box?.clientWidth || Infinity, height: box?.clientHeight || Infinity }
}

const corners = ([west, south, east, north]) => [[west, south], [east, north]]
const widthOf = ([west, , east]) => east - west

/** Goes to one place, such as a "Show on map" link. */
export function flyToPoint(map, center, { insets, zoom = 14, duration = 1200 } = {}) {
  map.flyTo({ center, zoom, duration, offset: insetOffset(insets ?? NO_INSETS) })
}

/** Brings a selected record to the middle without changing the zoom. */
export function centerOnPoint(map, center, { insets, duration = 450 } = {}) {
  map.easeTo({ center, duration, offset: insetOffset(insets ?? NO_INSETS) })
}

/** Zooms in until a bubble comes apart. The bubble may be gone when the answer arrives; then nothing moves. */
export async function openBubble(map, bubble, { insets } = {}) {
  let zoom
  try {
    zoom = await map.getSource(bubble.source).getClusterExpansionZoom(bubble.properties.cluster_id)
  } catch {
    return
  }
  const target = { center: bubble.geometry.coordinates, zoom }
  map.easeTo(isCovered(insets ?? NO_INSETS) ? { ...target, offset: insetOffset(insets) } : target)
}

/** Fits `[west, south, east, north]` into the uncovered part of the map. */
export function fitExtent(map, extent, { insets, maxZoom = 15, ...options } = {}) {
  map.fitBounds(corners(extent), { padding: fitPadding(insets, sizeOf(map), widthOf(extent)), maxZoom, ...options })
}

/** The opening view again: the whole extent, north up and flat, because a tilted map does not show all of it. */
export function home(map, { insets, extent = HOME_EXTENT } = {}) {
  fitExtent(map, extent, { insets, speed: 1.4, bearing: 0, pitch: 0 })
}

/** Where the map looks now, as the store keeps it. */
export function cameraOf(map) {
  const { lng, lat } = map.getCenter()
  return { center: [lng, lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() }
}

/** A bookmark or a share link: exactly the view that was saved, whatever is covered now. */
export function restore(map, { center, zoom, bearing = 0, pitch = 0 }) {
  map.jumpTo({ center, zoom, bearing, pitch })
}

/** Constructor options for the first view: the camera to return to, or the home extent. */
export function openingView({ camera, insets, size, extent = HOME_EXTENT } = {}) {
  if (camera) return { center: camera.center, zoom: camera.zoom, bearing: camera.bearing ?? 0, pitch: camera.pitch ?? 0 }
  return { bounds: corners(extent), fitBoundsOptions: { padding: fitPadding(insets, size, widthOf(extent)) } }
}

/**
 * Tilts the map for 3D terrain, and lays it flat without it. Only for the moment a person switches terrain: a move at
 * start would stop the flight of a "Show on map" link, and a view that is restored has a tilt of its own.
 */
export function tilt(map, on) {
  map.easeTo({ pitch: on ? 55 : 0, duration: 600 })
}

/**
 * A move that somebody outside the map asks for: `{ type: 'flyTo' | 'center', center }`, `{ type: 'fit', extent }`,
 * `{ type: 'home', extent? }`, `{ type: 'restore', camera }` or `{ type: 'tilt', on }`.
 */
export function move(map, { type, center, extent, camera, on }, { insets } = {}) {
  if (type === 'flyTo') flyToPoint(map, center, { insets })
  else if (type === 'center') centerOnPoint(map, center, { insets })
  else if (type === 'fit') fitExtent(map, extent, { insets })
  else if (type === 'home') home(map, { insets, extent })
  else if (type === 'restore') restore(map, camera)
  else if (type === 'tilt') tilt(map, on)
}
