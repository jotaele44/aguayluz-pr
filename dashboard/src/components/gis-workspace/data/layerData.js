// What each layer reads from the server, and how the answers become its records. Pure: no React and no map.
//
// A record is a map feature with everything the server says about it as its properties. One without a place has
// `geometry: null`: it is not on the map, but it is counted and listed.
//
// The query keys are the ones the other pages use, so what a page has read is not read again. Most of the functions
// behind them answer a failed read with an empty list; `lib/read-failures.js` remembers the failure, and here it
// becomes an error again.
import {
  getAlertsGeojson, getAssets, getAssetsGeojson, getBarriosGeojson, getEventDensity, getEvents, getMunicipiosGeojson, getReadings,
} from '../../../lib/api.js'
import { getDroughtFootprint } from '../../../lib/drought-api.js'
import { getHydroAquifers, getHydroGeo, getHydroPoints, getHydroTiles, getStreamTiles } from '../../../lib/hydro-inventory-api.js'
import { getRainfall, getRiverGaugesGeojson } from '../../../lib/hydromet-api.js'
import { readFailure } from '../../../lib/read-failures.js'
import { windowQuery } from '../state/dates.js'
import { placeEvents } from './eventFeatures.js'

const MINUTE = 60_000
// The inventory changes only when a maintainer builds it again.
const STATIC = { staleTime: Infinity }

// ── Reads ──

// `path` is what the function behind `load` asks for: that is where it notes a failure.
const failing = (path, load) => async (context) => {
  const answer = await load(context)
  const reason = readFailure(path)
  if (reason) throw Object.assign(new Error(`GET ${path} failed (${reason})`), { reason })
  return answer
}

const DROUGHT = { kind: 'drought', metric: 'drought_category' }
const EVENT_LIMIT = 500

const hydroShapes = (name) => ({ queryKey: ['hydro', 'geometry', name], load: () => getHydroGeo(name), ...STATIC })
const hydroPoints = (type) => ({ queryKey: ['hydro', 'points', type], load: () => getHydroPoints(type), ...STATIC })
// One file per subbasin. The server names those it has.
const hydroTiles = (kind, field) => ({
  queryKey: ['hydro', 'geometry', kind],
  load: async ({ client }) => {
    const tiles = await client.fetchQuery({ queryKey: ['hydro', 'stream-tiles'], queryFn: getStreamTiles, ...STATIC })
    return getHydroTiles(kind, tiles[field] ?? [])
  },
  ...STATIC,
})

const POINT_TYPES = ['well', 'spring', 'gauge', 'dam', 'intake', 'treatment_plant', 'wastewater_plant', 'pump_station', 'tank']

const FIXED_READS = {
  assets: { queryKey: ['assets.geojson'], path: '/assets.geojson', load: getAssetsGeojson },
  // The rows of the assets list. They hold the assets without a place as well.
  asset_rows: { queryKey: ['assets', {}], path: '/assets', load: () => getAssets() },
  municipios: { queryKey: ['municipios.geojson'], path: '/municipios.geojson', load: getMunicipiosGeojson },
  barrios: { queryKey: ['barrios.geojson'], path: '/barrios.geojson', load: getBarriosGeojson },
  alerts: { queryKey: ['alerts.geojson', {}], path: '/alerts.geojson', load: () => getAlertsGeojson() },
  events: {
    queryKey: ['events', { limit: EVENT_LIMIT }], path: `/events?limit=${EVENT_LIMIT}`, load: () => getEvents({ limit: EVENT_LIMIT }),
  },
  river_gauges: {
    queryKey: ['hydromet', 'gauges.geojson'], path: '/hydromet/gauges.geojson', load: getRiverGaugesGeojson, refetchInterval: 5 * MINUTE,
  },
  drought_footprint: {
    queryKey: ['drought-operations', 'footprint'], path: '/drought/footprint.geojson', load: getDroughtFootprint, refetchInterval: 30 * MINUTE,
  },
  drought: {
    queryKey: ['readings-envelope', DROUGHT],
    path: `/readings?${new URLSearchParams(DROUGHT)}`,
    load: async () => {
      const answer = await getReadings(DROUGHT)
      return Array.isArray(answer) ? { items: answer, quality: null, provenance: null } : answer
    },
  },
  'hydro:watersheds': hydroShapes('watersheds'),
  'hydro:waterbodies': hydroShapes('waterbodies'),
  'hydro:aquifers': { queryKey: ['hydro', 'geometry', 'aquifers'], load: getHydroAquifers, ...STATIC },
  'hydro:streams': hydroTiles('streams', 'tiles'),
  'hydro:wetlands': hydroTiles('wetlands', 'wetland_tiles'),
  ...Object.fromEntries(POINT_TYPES.map((type) => [`hydro:${type}`, hydroPoints(type)])),
}

// These two depend on the time a person chose.
const TIMED_READS = {
  event_density({ density }) {
    const limits = Object.fromEntries(Object.entries(windowQuery(density)).filter(([, limit]) => limit))
    // Repeated by hand: the panel says that the read failed and offers it again.
    return { queryKey: ['municipios/event_density', limits], load: () => getEventDensity(limits), retry: false }
  },
  rainfall({ rainfall }) {
    const query = new URLSearchParams({ window: '1day', ...(rainfall && { date: rainfall }) })
    return {
      queryKey: ['hydromet', 'rainfall', '1day', rainfall ?? 'latest'],
      path: `/hydromet/rainfall?${query}`,
      load: () => getRainfall({ window: '1day', date: rainfall ?? undefined }),
      refetchInterval: 60 * MINUTE,
    }
  },
}

export const READ_NAMES = [...Object.keys(FIXED_READS), ...Object.keys(TIMED_READS)]

/** The options of React Query for one read, and its `path`. `time` is the `time` part of the state. */
export function readOptions(name, time) {
  const { load, ...options } = FIXED_READS[name] ?? TIMED_READS[name](time)
  return { ...options, queryFn: options.path ? failing(options.path, load) : load }
}

/**
 * The reads behind a layer: without the needed ones there is nothing to show, without the others only something is
 * missing. A layer from the network has none.
 */
export function readsOf(layer, subject) {
  switch (layer.dataKey) {
    case null: return { needed: [], extra: [] }
    case 'assets': return { needed: ['assets'], extra: ['asset_rows'] }
    // Most events are drawn at an asset, or at the middle of a municipio's assets.
    case 'events': return { needed: ['events', 'assets'], extra: [] }
    case 'municipios': return { needed: layer.subjects ? ['municipios', subject] : ['municipios'], extra: [] }
    default: return { needed: [layer.dataKey], extra: [] }
  }
}

// ── The values of the municipio fill ──

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value)
const known = (entries) => Object.fromEntries(entries.filter(([geoid, value]) => geoid && isNumber(value)))

// The newest category of each municipio. Its site number is the census code of the municipio.
function newestDrought({ items }) {
  const newest = new Map()
  for (const row of items ?? []) {
    const before = newest.get(row.site_no)
    if (!before || String(row.observed_date ?? '') > String(before.observed_date ?? '')) newest.set(row.site_no, row)
  }
  return newest
}

const VALUES = {
  drought: (answer) => known([...newestDrought(answer)].map(([geoid, row]) => [geoid, row.value])),
  rainfall: ({ items }) => known((items ?? []).map((row) => [row.geoid, row.obs_mean_in])),
  event_density({ by_geoid: counts, unresolved_by_name: names }, municipios) {
    // A municipio that is not in the answer has no events. That holds only while the server placed every name it
    // found: an event that it could not place may belong to any of them.
    const isWhole = Object.keys(names ?? {}).every((name) => name === '__NULL__')
    const none = isWhole ? Object.fromEntries(municipios.map(({ properties }) => [properties.geoid, 0])) : {}
    return { ...none, ...known(Object.entries(counts ?? {})) }
  },
}

/** What a subject says about each municipio, `{ [geoid]: number }`. A municipio that is not in it is not known. */
export const subjectValues = (subject, answer, municipios) => VALUES[subject](answer, municipios)

/** The municipios with their value: `subject`, `value` (null when it is not known) and the `class` it falls in. */
export function joinValues(layer, subject, municipios, values) {
  const { classes } = layer.subjects[subject]
  return municipios.map((feature) => {
    const joined = { ...feature.properties, subject, value: values[feature.properties.geoid] ?? null }
    return { ...feature, properties: { ...joined, class: classes.classOf(joined) } }
  })
}

// ── Records ──

/** The features of a map file. An answer that is no map file has none; it must not stop the other layers. */
export const featuresOf = (file) => (Array.isArray(file?.features) ? file.features : [])

/** The assets that have no place, as records: the map file leaves them out. */
export function unplacedAssets(features, rows) {
  const placed = new Set(features.map(({ properties }) => properties.asset_id))
  return rows.filter(({ asset_id: id }) => !placed.has(id)).map((row) => ({ type: 'Feature', geometry: null, properties: row }))
}

/** All events as records, those without a place included. */
export const eventRecords = (events, assets) => placeEvents(Array.isArray(events) ? events : [], featuresOf(assets))

// ── What an answer says about itself ──

/** Whether the answers hold every record of a layer. Alerts and inventory points come without the unplaced ones. */
export function isWhole(layer, answers) {
  if (layer.dataKey === 'assets') return Boolean(answers.asset_rows)
  return ['municipios', 'barrios', 'drought_footprint'].includes(layer.dataKey)
}

/** The day an answer is for, when it names one. `name` is the name of its read. */
export function answerDate(name, answer) {
  if (name === 'rainfall') return answer?.data_date ?? null
  if (name === 'drought_footprint') return answer?.map_date ?? null
  if (name !== 'drought') return null
  const days = (answer?.items ?? []).map((row) => row.observed_date).filter(Boolean)
  return days.reduce((newest, day) => (newest === null || String(day) > String(newest) ? day : newest), null)
}
