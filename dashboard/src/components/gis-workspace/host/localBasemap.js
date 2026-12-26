// The ground the map draws by itself: sea, land, municipio and barrio lines and municipio names, from two files that
// ship with the app. It is always there, under the network basemaps, so the map is never empty: loaded tiles cover
// it, missing tiles let it show (groundCover.js).
//
// The two files are administrative boundaries, simplified for display. No line in them may be called anything else.

export const SEA = '#020617'

const FILES = { municipios: 'geo/pr_municipios.geojson', barrios: 'geo/pr_barrios.geojson' }
const NAMES = 'local-names'
const EMPTY = { type: 'FeatureCollection', features: [] }

/** Tells the points made by `namePoints` from the shapes they were made for. */
export const IS_NAME = ['has', 'name_width']

/** What is drawn on the sea. */
export const GROUND = [
  {
    id: 'local-land', type: 'fill', source: 'local-municipios',
    paint: { 'fill-color': '#17233a' },
  },
  {
    id: 'local-barrios', type: 'line', source: 'local-barrios',
    // 901 outlines are one grey blur on the whole archipelago; they come in as there is room for them.
    paint: {
      'line-color': '#475569', 'line-width': 0.6,
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0.15, 11, 0.9],
    },
  },
  {
    id: 'local-municipios', type: 'line', source: 'local-municipios',
    paint: { 'line-color': '#64748b', 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.7, 12, 1.6] },
  },
  {
    id: NAMES, type: 'symbol', source: NAMES,
    // Where two names do not both fit, the wider municipio keeps its name.
    layout: { 'text-field': ['get', 'name'], 'text-size': 11, 'symbol-sort-key': ['-', 0, ['get', 'name_width']] },
    paint: { 'text-color': '#cbd5e1', 'text-halo-color': SEA, 'text-halo-width': 1.2 },
  },
]
const layers = [{ id: 'local-sea', type: 'background', paint: { 'background-color': SEA } }, ...GROUND]

/** Its style layers, bottom to top. */
export const LOCAL_ORDER = layers.map(({ id }) => id)

/**
 * The style the map starts with: the local basemap. It asks for nothing outside this app: no tiles, and no `glyphs`
 * address either, so the engine draws every label itself.
 */
export function mapStyle() {
  // From the app's root, not from the page's address: the map may be built while another page is already open.
  const file = (path) => ({ type: 'geojson', data: new URL(`${import.meta.env.BASE_URL}${path}`, document.baseURI).href })
  return {
    version: 8,
    sources: {
      'local-municipios': file(FILES.municipios),
      'local-barrios': file(FILES.barrios),
      [NAMES]: { type: 'geojson', data: EMPTY },
    },
    layers,
  }
}

// The middle of the widest stretch of land on a few level lines through each polygon: a name is wide, not high.
function widestPlace({ type, coordinates }) {
  let best = { score: 0 }
  for (const rings of type === 'Polygon' ? [coordinates] : coordinates) {
    const lats = rings[0].map(([, lat]) => lat)
    const south = Math.min(...lats)
    const height = Math.max(...lats) - south
    for (let part = 0.1; part < 0.95; part += 0.1) {
      const lat = south + part * height
      const crossings = rings.flatMap((ring) => ring.slice(1).flatMap(([x, y], index) => {
        const [x0, y0] = ring[index]
        return (y0 > lat) === (y > lat) ? [] : [x0 + ((lat - y0) / (y - y0)) * (x - x0)]
      })).sort((a, b) => a - b)
      for (let index = 0; index + 1 < crossings.length; index += 2) {
        const width = crossings[index + 1] - crossings[index]
        const score = width * (1 - Math.abs(part - 0.5)) // not on an edge, if the middle is nearly as wide
        if (score > best.score) best = { score, width, center: [crossings[index] + width / 2, lat] }
      }
    }
  }
  return best
}

/**
 * One point per area for its name, with everything the area says. A name placed on the area itself is drawn once in
 * every map tile the area touches (four times "Orocovis" in one window at zoom 12), and once more on every cay.
 */
export function namePoints({ features }) {
  return {
    type: 'FeatureCollection',
    features: features.flatMap(({ properties, geometry }) => {
      const { width, center } = widestPlace(geometry)
      if (!center) return []
      return [{
        type: 'Feature', properties: { ...properties, name_width: width }, geometry: { type: 'Point', coordinates: center },
      }]
    }),
  }
}

/**
 * Puts the names on the map once the engine has read the municipio file. When it cannot, its answer never comes and
 * there are no names. The map may be gone before the answer.
 */
export async function placeNames(map) {
  const municipios = await map.getSource('local-municipios')?.getData()
  map.getSource(NAMES)?.setData(namePoints(municipios))
}

// The mean of the three channels of SEA, from 0 to 1.
const SEA_BRIGHTNESS = [2, 6, 23].reduce((sum, channel) => sum + channel / 255, 0) / 3

/**
 * The paint of a network basemap, made opaque without changing how it looks. Its tiles used to be drawn
 * see-through over an empty dark ground; over the local basemap that would mix two maps. The new brightness range
 * is the old one mixed with that dark ground.
 */
export function opaquePaint(paint = {}) {
  const { 'raster-opacity': opacity = 1, 'raster-brightness-min': min = 0, 'raster-brightness-max': max = 1 } = paint
  if (opacity === 1) return paint
  const ground = (1 - opacity) * SEA_BRIGHTNESS
  const mixed = (brightness) => Number((opacity * brightness + ground).toFixed(4))
  return { ...paint, 'raster-opacity': 1, 'raster-brightness-min': mixed(min), 'raster-brightness-max': mixed(max) }
}
