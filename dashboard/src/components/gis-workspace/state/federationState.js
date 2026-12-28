// The workspace in the words of the federation hub: the 13 fields of its map state (`thehub-pr/server/frontend/src/gis/
// contracts.js`). It is a mapping; nothing calls the hub. What only this workspace knows stays outside: the mode, the
// settings of layers that are not on the map, panels, docks, and everything a person saved.
import { registryIndex, selectorsFor } from './layerSettings.js'

const EARTH_CIRCUMFERENCE_M = 40075016.68557849
const WORLD_PX = 512 // width of the whole world at zoom 0
const LAST_LATITUDE = 85.05112878 // where a web map ends

const radians = (degrees) => (degrees * Math.PI) / 180
const degrees = (value) => (value * 180) / Math.PI
const flat = (lat) => radians(Math.min(LAST_LATITUDE, Math.max(-LAST_LATITUDE, lat)))

/** Metres on the ground for one pixel in the middle of the map. */
export const groundResolution = ({ center: [, lat], zoom }) => (
  (Math.cos(flat(lat)) * EARTH_CIRCUMFERENCE_M) / (WORLD_PX * 2 ** zoom)
)

/**
 * The part of the ground that a window of `size` (`{ width, height }` in px) shows, as a GeoJSON polygon. Heights of
 * the terrain do not count. Null when the size is not known or the map is tilted until the horizon is in view.
 */
export function footprint({ center: [lon, lat], zoom, bearing, pitch }, size) {
  if (!(size?.width > 0 && size?.height > 0)) return null
  // The engine looks from 1.5 window heights away (a view angle of 36.87 degrees).
  const distance = 1.5 * size.height
  const [sin, cos] = [Math.sin(radians(pitch)), Math.cos(radians(pitch))]
  if ((size.height / 2) * sin >= distance * cos) return null
  const world = WORLD_PX * 2 ** zoom
  const [east, north] = [Math.sin(radians(bearing)), Math.cos(radians(bearing))]
  const x = (lon + 180) / 360
  const y = (1 - Math.asinh(Math.tan(flat(lat))) / Math.PI) / 2
  const corner = ([right, up]) => {
    // Where the line of sight through this corner meets the ground, in px from the centre, seen from above.
    const reach = (distance * cos) / (distance * cos - up * sin)
    const across = reach * right
    const ahead = reach * (distance * sin + up * cos) - distance * sin
    const cornerX = x + (across * north + ahead * east) / world
    const cornerY = y - (ahead * north - across * east) / world
    return [cornerX * 360 - 180, degrees(Math.atan(Math.sinh(Math.PI * (1 - 2 * cornerY))))].map((value) => Number(value.toFixed(6)))
  }
  const [w, h] = [size.width / 2, size.height / 2]
  const [first, ...others] = [[-w, h], [-w, -h], [w, -h], [w, h]].map(corner)
  return { type: 'Polygon', coordinates: [[first, ...others, first]] }
}

// Files by path, the hash of the data that was read, and the host of a picture that comes from the network.
function provenanceOf(layer, manifest) {
  const named = (list, key, id) => list?.find((entry) => entry[key] === id)
  const entry = named(manifest?.layers, 'layer_id', layer.id)
  const subject = named(entry?.subjects, 'subject_id', layer.subject)
  const context = named(manifest?.context_sources, 'context_id', layer.id)
  const files = [entry, subject].flatMap((document) => document?.provenance ?? [])
  return [
    ...files.map(({ path }) => `${manifest.producer_repo}:${path}`),
    ...(entry?.source_manifestation_sha256 ? [`layer-sha256:${entry.source_manifestation_sha256}`] : []),
    ...(context ? [`https://${context.host}`] : []),
  ]
}

/**
 * The hub's 13 fields. `manifest` is the answer of `GET /gis-workspace/manifest`; without it no provenance can be
 * named. `size` is the size of the map in px. Before the map has reported a camera the view is null.
 */
export function toCanonicalMapState(state, { registry, manifest = null, size = null }) {
  const select = selectorsFor(registry)
  const { camera, selection } = state
  const active = select.layers(state).filter((layer) => layer.visible)
  const selected = selection?.recordId ?? selection?.featureId ?? null
  return {
    view: {
      center: camera && { lon: camera.center[0], lat: camera.center[1] },
      groundResolutionM: camera && groundResolution(camera),
      // The hub counts from 0 to 360, the map from -180 to 180.
      bearing: camera && (camera.bearing + 360) % 360,
      aoi: camera && footprint(camera, size),
    },
    activeLayerIds: active.map((layer) => layer.id),
    // Only layers that are on the map: the hub refuses any other.
    layerState: Object.fromEntries(active.map(({ id, opacity }) => [id, { visible: true, opacity }])),
    selectedFeatureIds: selected === null ? [] : [selected],
    imagerySelection: select.basemap(state),
    terrainSourceId: select.terrain(state) ? registryIndex(registry).terrainLayer : null,
    time: state.time,
    filters: {
      area: state.filters.area,
      layers: Object.fromEntries(active.flatMap(({ id, filter }) => (filter ? [[id, filter]] : []))),
    },
    displayCrs: 'EPSG:4326',
    provenanceRefs: [...new Set(active.flatMap((layer) => provenanceOf(layer, manifest)))],
  }
}
