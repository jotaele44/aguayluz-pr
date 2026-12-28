// What each layer reads from the server, and how the answers become its records. Pure: no React and no map.
//
// A record is a map feature with everything the server says about it as its properties. One without a place has
// `geometry: null`: it is not on the map, but it is counted and listed.
//
// The query keys are the ones the other pages use, so what a page has read is not read again. Their hooks and the reads
// here therefore ask for the same thing and pass a failure on (`REQUIRED`): an empty list in its place would be kept
// under the key, and the map would say that there is nothing.
import {
  getAlerts, getAlertsGeojson, getAssets, getAssetsGeojson, getBarriosGeojson, getEventDensity, getEvents, getEventsPaged,
  getMunicipiosGeojson, getReadings,
} from '../../../lib/api.js'
import { getDroughtFootprint } from '../../../lib/drought-api.js'
import { getHydroAquifers, getHydroGeo, getHydroPoints, getHydroTiles, getStreamTiles } from '../../../lib/hydro-inventory-api.js'
import { getRainfall, getRiverGaugesGeojson } from '../../../lib/hydromet-api.js'
import { REQUIRED, reasonOf, unreadable } from '../../../lib/read-failures.js'
import { hasOwnWindow, recordDateValue, windowCounts, windowReach, windowTest } from '../state/dates.js'
import { recordIdOf } from '../state/selection.js'
import { placeEvents } from './eventFeatures.js'

const MINUTE = 60_000
// The inventory changes only when a maintainer builds it again.
const STATIC = { staleTime: Infinity }

// ── Reads ──

const DROUGHT = { kind: 'drought', metric: 'drought_category' }
// The newest events, and the newest rows of the alerts. There are tens of thousands of events.
const MOST = { limit: 500 }

const hydroShapes = (name) => ({ queryKey: ['hydro', 'geometry', name], load: () => getHydroGeo(name), ...STATIC })
const hydroPoints = (type) => ({ queryKey: ['hydro', 'points', type], load: () => getHydroPoints(type), ...STATIC })
// One file per subbasin. The server names those it has.
const hydroTiles = (kind, field) => ({
  queryKey: ['hydro', 'geometry', kind],
  load: async ({ client }) => {
    const tiles = await client.fetchQuery({ queryKey: ['hydro', 'stream-tiles'], queryFn: getStreamTiles, ...STATIC })
    return getHydroTiles(kind, tiles[field])
  },
  ...STATIC,
})

const POINT_TYPES = ['well', 'spring', 'gauge', 'dam', 'intake', 'treatment_plant', 'wastewater_plant', 'pump_station', 'tank']

const FIXED_READS = {
  assets: { queryKey: ['assets.geojson'], load: () => getAssetsGeojson(REQUIRED) },
  // The rows of the assets list. They hold the assets without a place as well.
  asset_rows: { queryKey: ['assets', {}], load: () => getAssets({}, REQUIRED) },
  municipios: { queryKey: ['municipios.geojson'], load: () => getMunicipiosGeojson(REQUIRED) },
  barrios: { queryKey: ['barrios.geojson'], load: () => getBarriosGeojson(REQUIRED) },
  alerts: { queryKey: ['alerts.geojson', {}], load: () => getAlertsGeojson({}, REQUIRED) },
  // The map file leaves out the alerts without a place. Whether one of them is the newest only the rows tell.
  alert_rows: { queryKey: ['alerts', MOST], load: () => getAlerts(MOST, REQUIRED) },
  river_gauges: { queryKey: ['hydromet', 'gauges.geojson'], load: () => getRiverGaugesGeojson(REQUIRED), refetchInterval: 5 * MINUTE },
  drought_footprint: {
    queryKey: ['drought-operations', 'footprint'], load: () => getDroughtFootprint(REQUIRED), refetchInterval: 30 * MINUTE,
  },
  drought: {
    queryKey: ['readings-envelope', DROUGHT],
    load: async () => {
      const answer = await getReadings(DROUGHT, REQUIRED)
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

const limitsOf = ({ since, until }) => ({ ...(since && { since }), ...(until && { until }) })
const sumOf = (counts) => Object.values(counts).reduce((sum, count) => sum + count, 0)

// One count of events out of several answers of the server, each added or taken away (`windowCounts`). An answer
// that is not one is passed on as it is, and counts as a failed read.
function countedTogether(answers, signs) {
  const damaged = answers.find((answer) => !isObject(answer?.by_geoid))
  if (damaged !== undefined || answers.length === 1) return damaged ?? answers[0]
  const together = (key) => {
    const counts = {}
    answers.forEach((answer, index) => {
      for (const [name, count] of Object.entries(answer[key] ?? {})) counts[name] = (counts[name] ?? 0) + signs[index] * count
    })
    return Object.fromEntries(Object.entries(counts).filter(([, count]) => count !== 0))
  }
  const [counts, names] = [together('by_geoid'), together('unresolved_by_name')]
  return {
    ...answers[0], by_geoid: counts, unresolved_by_name: names,
    matched_count: sumOf(counts), unresolved_count: sumOf(names), total_events: sumOf(counts) + sumOf(names),
  }
}

// These depend on the time a person chose.
const TIMED_READS = {
  // The newest events of the chosen dates: the newest of all may hold none of an earlier year. The server is asked
  // for a little more than the dates (`windowReach`), and the layer leaves out again what is not in them.
  events({ density }) {
    const limits = limitsOf(windowReach(density))
    if (!Object.keys(limits).length) return { queryKey: ['events', MOST], load: () => getEvents(MOST, REQUIRED) }
    const params = { ...MOST, ...limits }
    return { queryKey: ['events/window', params], load: () => getEventsPaged(params, REQUIRED) }
  },
  event_density({ density }) {
    const parts = windowCounts(density).map(({ sign, ...ends }) => ({ sign, limits: limitsOf(ends) }))
    const asked = parts.map(({ limits }) => limits)
    return {
      queryKey: ['municipios/event_density', ...asked],
      load: async () => countedTogether(await Promise.all(asked.map((limits) => getEventDensity(limits))), parts.map(({ sign }) => sign)),
      // Repeated by hand: the panel says that the read failed and offers it again.
      retry: false,
    }
  },
  rainfall({ rainfall }) {
    return {
      queryKey: ['hydromet', 'rainfall', '1day', rainfall ?? 'latest'],
      load: () => getRainfall({ window: '1day', date: rainfall ?? undefined }),
      refetchInterval: 60 * MINUTE,
    }
  },
}

export const READ_NAMES = [...Object.keys(FIXED_READS), ...Object.keys(TIMED_READS)]

/** The options of React Query for one read. `time` is the `time` part of the state. */
export function readOptions(name, time) {
  const { load, ...options } = FIXED_READS[name] ?? TIMED_READS[name](time)
  // Checked before it is kept, so that a damaged answer takes nothing away from a good one.
  return { ...options, queryFn: async (context) => checked(name, await load(context)) }
}

/**
 * The reads behind a layer: without the needed ones there is nothing to show, without the others only something is
 * missing. A layer from the network has none. `mode` and `time` are those of the state.
 */
export function readsOf(layer, subject, { mode, time } = {}) {
  switch (layer.dataKey) {
    case null: return { needed: [], extra: [] }
    case 'assets': return { needed: ['assets'], extra: ['asset_rows'] }
    case 'alerts': return { needed: ['alerts'], extra: hasOwnWindow({ mode, time }) ? ['alert_rows'] : [] }
    // Most events are drawn at an asset, or at the middle of a municipio's assets.
    case 'events': return { needed: ['events', 'assets'], extra: [] }
    case 'municipios': return { needed: layer.subjects ? ['municipios', subject] : ['municipios'], extra: [] }
    default: return { needed: [layer.dataKey], extra: [] }
  }
}

// ── Answers ──
// An answer can be damaged like a file. One that is not what was asked for counts as a failed read. An entry in it that
// is no record is left out, and the layer says that something is missing; the others are shown.

const isObject = (value) => typeof value === 'object' && value !== null
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value)

const FEATURES = {
  list: (answer) => answer.features,
  with: (answer, features) => ({ ...answer, features }),
  // A record whose place cannot be read is a record without a place.
  entry(feature) {
    if (!isObject(feature) || !isObject(feature.properties)) return null
    const { type, coordinates } = feature.geometry ?? {}
    const isPlaced = type === 'Point' ? isNumber(coordinates?.[0]) && isNumber(coordinates[1]) : Array.isArray(coordinates)
    return isPlaced || feature.geometry === null ? feature : { ...feature, geometry: null }
  },
}
const row = (entry) => (isObject(entry) ? entry : null)
const ROWS = { list: (answer) => answer, with: (_, rows) => rows, entry: row }
const ITEMS = { list: (answer) => answer.items, with: (answer, items) => ({ ...answer, items }), entry: row }

function partsOf(name, answer) {
  if (name === 'asset_rows' || name === 'alert_rows') return ROWS
  if (name === 'events') return Array.isArray(answer) ? ROWS : ITEMS
  return name === 'drought' || name === 'rainfall' ? ITEMS : FEATURES
}

function sound(name, answer) {
  if (name === 'event_density') return isObject(answer?.by_geoid) ? { answer, isDamaged: false } : null
  const parts = partsOf(name, answer)
  const list = isObject(answer) ? parts.list(answer) : null
  if (!Array.isArray(list)) return null
  const entries = list.map(parts.entry)
  if (entries.every((entry, index) => entry && entry === list[index])) return { answer, isDamaged: false }
  return { answer: parts.with(answer, entries.filter(Boolean)), isDamaged: entries.includes(null) }
}

const known = new WeakMap()

// The same answer gives the same object again: by it the reader sees that nothing changed.
function soundOnce(name, answer) {
  if (!isObject(answer)) return null
  if (!known.has(answer)) known.set(answer, sound(name, answer))
  return known.get(answer)
}

function checked(name, answer) {
  if (!soundOnce(name, answer)) throw unreadable(name)
  return answer
}

/**
 * What became of a read, from its query: `{ answer, reason, isDamaged }`. `answer` is undefined when there is none.
 * `reason` says why the last read failed; the answer of an earlier one stays beside it. `isDamaged`: some entries of the
 * answer were no records and are left out.
 */
export function outcomeOf(name, { data, error }) {
  const found = data === undefined ? null : soundOnce(name, data)
  const reason = error ? reasonOf(error) : data === undefined || found ? null : 'unreadable'
  return { answer: found?.answer, reason, isDamaged: found?.isDamaged ?? false }
}

// ── The values of the municipio fill ──

const numbers = (entries) => Object.fromEntries(entries.filter(([geoid, value]) => geoid && isNumber(value)))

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
  drought: (answer) => numbers([...newestDrought(answer)].map(([geoid, row]) => [geoid, row.value])),
  rainfall: ({ items }) => numbers(items.map((day) => [day.geoid, day.obs_mean_in])),
  event_density({ by_geoid: counts, unresolved_by_name: names }, municipios) {
    // A municipio that is not in the answer has no events. That holds only while the server placed every name it
    // found: an event that it could not place may belong to any of them.
    const isWhole = Object.keys(names ?? {}).every((name) => name === '__NULL__')
    const none = isWhole ? Object.fromEntries(municipios.map(({ properties }) => [properties.geoid, 0])) : {}
    return { ...none, ...numbers(Object.entries(counts)) }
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

const isPlaced = ({ geometry }) => geometry !== null

/** Records with a place and records without: `{ placed, unplaced }`. */
export const splitByPlace = (records) => ({
  placed: records.every(isPlaced) ? records : records.filter(isPlaced), unplaced: records.filter((record) => !isPlaced(record)),
})

/** The assets that are in the list and not in the map file, as records: that file leaves out those without a place. */
export function unplacedAssets(features, rows) {
  const inFile = new Set(features.map(({ properties }) => properties.asset_id))
  return rows.filter(({ asset_id: id }) => !inFile.has(id)).map((asset) => ({ type: 'Feature', geometry: null, properties: asset }))
}

/** All events as records, those without a place included. */
export const eventRecords = (events, assets) => (
  placeEvents(Array.isArray(events) ? events : events.items, splitByPlace(assets.features).placed)
)

/** How many records some features stand for: an aquifer has many outlines. One without a record id counts for itself. */
export function countRecords(layer, features, shapeRecords) {
  const ids = features.map(({ properties }) => recordIdOf(layer, properties, shapeRecords))
  return new Set(ids.filter((id) => id !== null)).size + ids.filter((id) => id === null).length
}

// ── What an answer says about itself ──

/** Whether the answers hold every record of a layer. Alerts and inventory points come without the unplaced ones. */
export function isWhole(layer, answers) {
  if (layer.dataKey === 'assets') return Boolean(answers.asset_rows)
  return ['municipios', 'barrios', 'drought_footprint'].includes(layer.dataKey)
}

/**
 * How many events there are in the chosen dates (`window`). The server counts a little more than those dates
 * (`windowReach`), so its number is not the answer. When it sent every event it counted, they are counted here.
 * Null when no dates were chosen or when it sent only the newest: not known, which is not 0.
 */
export function totalInTime(layer, answers, window) {
  const { total, items } = answers.events ?? {}
  if (layer.dataKey !== 'events' || !Number.isInteger(total) || !Array.isArray(items) || total !== items.length) return null
  const inWindow = windowTest(window)
  return items.filter((event) => inWindow(recordDateValue(event, layer.dateField))).length
}

/** The day an answer is for, when it names one. `name` is the name of its read. */
export function answerDate(name, answer) {
  if (name === 'rainfall') return answer?.data_date ?? null
  if (name === 'drought_footprint') return answer?.map_date ?? null
  if (name !== 'drought') return null
  const days = (answer?.items ?? []).map((reading) => reading.observed_date).filter(Boolean)
  return days.reduce((newest, day) => (newest === null || String(day) > String(newest) ? day : newest), null)
}
