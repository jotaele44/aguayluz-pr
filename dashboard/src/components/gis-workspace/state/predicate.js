// The one test that decides which records of a layer are shown. Map, table, charts and legend counts all ask it, so
// they show the same records and the same numbers.
import { recordDate, recordDateValue, windowTest } from './dates.js'
import { classIdsOf } from './layerSettings.js'
import { featureIdOf, recordIdOf } from './selection.js'

// A missing value, an empty text and an empty list are the same: nothing is known.
const asText = (value) => (value === null || value === undefined ? '' : String(value))

// "Penuelas" finds "Peñuelas": some sources write names without their accents.
const fold = (value) => asText(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** The class a record is drawn, listed and counted in, or null. */
export const classIdOf = (layer, properties) => layer.classes?.classOf(properties) ?? null

// Which time setting limits which records.
const TIME_OF = { alert: 'hazard', event: 'density' }

const REVIEW = ['needs_review', 'review']

/** Whether a record waits for a review: what the list of assets means by it, for every reader of the workspace. */
export const needsReview = ({ review_status: review, status }) => REVIEW.includes(review) || status === 'needs_review'

// ── What a record says ──

// Under 'class' and 'month' (its month in Puerto Rico, 'YYYY-MM') something worked out, else what is stored: a list.
function valuesOf(layer, properties, field) {
  if (field === 'class') return [classIdOf(layer, properties)]
  if (field === 'month') return [recordDate(properties, layer.dateField)?.day.slice(0, 7)]
  const stored = properties[field]
  const list = Array.isArray(stored) && stored.length ? stored : [stored]
  // "Salinas/Caguas" names two municipios.
  return field === layer.municipioField ? list.flatMap((names) => asText(names).split('/').map((name) => name.trim())) : list
}

// Two values with the same key are the same value. One feed writes "Rio Grande", the others "Río Grande". Thousands of
// records share some 80 names, so each spelling is worked out once.
function keyFor(layer, field) {
  if (field !== layer.municipioField) return asText
  const keys = new Map()
  return (name) => {
    if (!keys.has(name)) keys.set(name, fold(name))
    return keys.get(name)
  }
}

function valueTest(layer, field, wanted) {
  const key = keyFor(layer, field)
  const keys = new Set(wanted.map(key))
  return (properties) => valuesOf(layer, properties, field).some((value) => keys.has(key(value)))
}

/**
 * The bars of a chart over `field` (a stored field, 'class' or 'month'), `[{ value, count }]` in the order in which the
 * values come up. A bar counts the very records that its group `{ layerId, field, value }` holds. One that names two
 * municipios is in two bars, so the counts can add up to more than the records. `value: null` is "not known".
 */
export function countByValue(layer, records, field) {
  const key = keyFor(layer, field)
  const bars = new Map()
  for (const record of records) {
    const counted = new Set()
    for (const value of valuesOf(layer, record.properties ?? record, field)) {
      const id = key(value)
      const bar = bars.get(id) ?? { value: id === '' ? null : value, count: 0 }
      bars.set(id, bar)
      // Of two spellings the one with accents stays: it is the later one in the order of characters.
      if (value > bar.value) bar.value = value
      if (!counted.has(id)) bar.count += 1
      counted.add(id)
    }
  }
  return [...bars.values()]
}

function textTest(layer, searched) {
  const wanted = fold(searched.trim())
  const keys = new Set([layer.titleField, ...layer.fields.map((field) => field.key)])
  return (properties) => {
    // One line per field: a match never runs from one into the next. This runs over every row at every keystroke, and
    // adding up a text costs a third less than joining a list.
    let text = featureIdOf(layer, properties) ?? ''
    for (const key of keys) text += `\n${properties[key] ?? ''}`
    return fold(text).includes(wanted)
  }
}

// A legend entry names a class (`field: 'class'`), a bar of a chart may name any field. The id of a class means that
// class also beside the name of the stored field: a class can hold less than the records with that stored value.
function groupTest(layer, { field, value }) {
  const isClass = field === layer.classes?.field && classIdsOf(layer).has(value)
  return valueTest(layer, isClass ? 'class' : field, [value])
}

// ── Area ──

// The layer that draws the areas themselves shows the chosen one. (A municipio names itself, see `municipioField`.)
const AREA_LAYER = { watershed: 'watersheds' }

/**
 * How a layer follows the area filter: 'records' when `areaIndex` lists what lies inside, 'self' when it draws the
 * areas, 'municipio' when each record names its municipio. Null when none is the case: such a layer stays as it is,
 * and the interface has to say so.
 */
export function areaBasis(layer, area, areaIndex) {
  if (!area) return null
  if (areaIndex?.[layer.id]) return 'records'
  if (AREA_LAYER[area.type] === layer.id) return 'self'
  return area.type === 'municipio' && layer.municipioField ? 'municipio' : null
}

function areaTest(layer, area, { areaIndex, shapeRecords }) {
  const recordId = (properties) => recordIdOf(layer, properties, shapeRecords)
  switch (areaBasis(layer, area, areaIndex)) {
    case 'records': {
      const inside = new Set(areaIndex[layer.id])
      return (properties) => inside.has(recordId(properties)) || (area.type !== 'watershed' && inside.has(featureIdOf(layer, properties)))
    }
    case 'self':
      // The area may be named by its code, its shape id or its record id: each is the end of the next.
      return (properties) => `:${recordId(properties)}`.endsWith(`:${area.id}`)
    case 'municipio':
      return valueTest(layer, layer.municipioField, [area.name])
    default:
      return null
  }
}

/**
 * Builds the test `(properties, feature) => boolean` for the features of one layer.
 *
 * `layer`: its registry entry. `filter`: its filter in force (`select.layer(state, id).filter`); it may also stand on
 * `layer`. `filters`: the state's, for the area. `time`: the time in force (`effectiveTime`), not the state's, or
 * Hazards would show every date. `group`: only for readers that list the group alone; the map leaves it out and dims
 * the rest. `areaIndex`: `{ [layerId]: ids of the records inside the area }`. `shapeRecords`: from the manifest.
 *
 * Records without a readable date do not pass a time window; `tallyDates` counts them.
 */
export function buildPredicate({ layer, filter = layer.filter, filters, time, group, areaIndex, shapeRecords }) {
  const window = time?.[TIME_OF[layer.recordType]]
  const inWindow = window && windowTest(window)
  const classes = filter?.classes && new Set(filter.classes)
  const tests = [
    classes && ((properties) => classes.has(classIdOf(layer, properties))),
    ...Object.entries(filter?.values ?? {}).map(([field, wanted]) => valueTest(layer, field, wanted)),
    filter?.needsReview && needsReview,
    filter?.criticalOnly && ((properties) => properties.is_critical === true),
    inWindow && ((properties) => inWindow(recordDateValue(properties, layer.dateField))),
    group && group.layerId === layer.id && groupTest(layer, group),
    areaTest(layer, filters?.area, { areaIndex, shapeRecords }),
    // Last, because it reads the most.
    filter?.text && textTest(layer, filter.text),
  ].filter(Boolean)
  return (properties) => tests.every((test) => test(properties))
}
