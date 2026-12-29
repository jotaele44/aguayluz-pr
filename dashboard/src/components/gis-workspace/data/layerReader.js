// From the answers of the server to what each layer shows. Pure and without React, but it remembers: as long as nothing
// about a layer changed, its lists are the same objects as before. The map takes a new list for new data and loads it
// again, so this is what keeps a slider or a click from redrawing 16,000 points.
import { effectiveTime, hasOwnWindow } from '../state/dates.js'
import { buildPredicate } from '../state/predicate.js'
import {
  answerDate, countRecords, eventRecords, isWhole, joinValues, readsOf, splitByPlace, subjectValues, totalInTime, unplacedAssets,
} from './layerData.js'

const MINUTE = 60_000
const NONE = Object.freeze([])

const isSameList = (a, b) => a.length === b.length && a.every((item, index) => Object.is(item, b[index]))
const isSameWindow = (a, b) => a === b || (Boolean(a && b) && a.from === b.from && a.to === b.to && a.announced === b.announced)
const isSameTime = (a, b) => (
  isSameWindow(a.hazard, b.hazard) && Object.keys({ ...a, ...b }).every((key) => key === 'hazard' || a[key] === b[key])
)

/** `fn` with a memory of one: the same arguments get the same answer. */
export function remember(fn) {
  let last = null
  return (...args) => {
    if (!last || !isSameList(args, last.args)) last = { args, answer: fn(...args) }
    return last.answer
  }
}

// The same for a list. A filter that lets the same records through again is no change either.
function rememberList(fn) {
  let before = NONE
  return remember((...args) => {
    const list = fn(...args)
    if (!isSameList(list, before)) before = list
    return before
  })
}

// The records every layer of a file starts from. Five layers share the asset file, and the events need it as well.
function createSources() {
  const split = new Map()
  const splitOf = (name) => {
    if (!split.has(name)) split.set(name, remember(splitByPlace))
    return split.get(name)
  }
  const unplaced = remember((assets, rows, own) => (rows ? [...own, ...unplacedAssets(assets.features, rows)] : own))
  const events = remember(eventRecords)
  const values = remember(subjectValues)
  const joined = remember(joinValues)

  // `{ placed, unplaced, values? }`: the records with a place and those without. Null while a needed answer is missing.
  return function recordsOf(layer, subject, answers) {
    if (!readsOf(layer, subject).needed.every((name) => answers[name])) return null
    if (layer.dataKey === 'events') return splitOf('events')(events(answers.events, answers.assets))
    const found = splitOf(layer.dataKey)(answers[layer.dataKey].features)
    if (layer.dataKey === 'assets') return { ...found, unplaced: unplaced(answers.assets, answers.asset_rows, found.unplaced) }
    if (!layer.subjects) return found
    const known = values(subject, answers[subject], found.placed)
    return { ...found, placed: joined(layer, subject, found.placed, known), values: known }
  }
}

// What the manifest says about a layer: `record`, and `source`, the part that says whether there is data and how old it
// is. The municipio fill is as good as the subject it shows.
function manifestOf(manifest, layerId, subject) {
  const record = manifest?.layers.find((entry) => entry.layer_id === layerId) ?? null
  return { record, source: record?.subjects?.find((entry) => entry.subject_id === subject) ?? record }
}

// Missing and empty are two answers and never stand for each other. A layer without a single record is called empty only
// when its file is known to exist: the manifest says so, or other layers found their records in it (`isShared`).
function standing({ hasRecords, isShared, source, manifest, failure, isRead, isWanted, drawing }) {
  if (hasRecords) return drawing?.reason === 'not_drawn' ? ['error', 'not_drawn'] : ['ready', failure]
  if (source?.data_available === false) return ['unavailable', source.unavailable_reason]
  if (isRead && (isShared || manifest.status === 'ready')) return ['empty', failure]
  const failed = (reason) => [reason === 'offline' ? 'unavailable' : 'error', reason]
  if (failure) return failed(failure)
  if (!isRead) return [isWanted ? 'loading' : 'idle', null]
  return manifest.status === 'error' ? failed(manifest.error) : ['loading', null]
}

const FIELDS = [
  'status', 'error', 'partial', 'raw', 'features', 'unlocated', 'located', 'total', 'totalInTime', 'dataDate', 'isFetching', 'payload', 'retry',
]
const NOTHING = Object.freeze({
  status: 'idle', error: null, partial: null, raw: NONE, features: NONE, unlocated: NONE, located: null, total: null, totalInTime: null,
  dataDate: null, isFetching: false, payload: null, retry: null,
})

function createLayer(layer, recordsOf) {
  const include = () => rememberList((records) => (layer.include ? records.filter(layer.include) : records))
  const [placed, unplaced] = [include(), include()]
  const joined = remember((located, others) => (others.length ? [...located, ...others] : located))
  const count = remember((records, shapeRecords) => countRecords(layer, records, shapeRecords))
  const test = remember((filter, area, time, areaIndex, shapeRecords) => (
    buildPredicate({ layer, filter, filters: { area }, time, areaIndex, shapeRecords })
  ))
  const pass = () => rememberList((records, passes) => records.filter((record) => passes(record.properties)))
  const [shown, unlocated] = [pass(), pass()]
  const dateOf = remember(answerDate)
  const freeze = remember((...values) => Object.freeze(Object.fromEntries(FIELDS.map((field, index) => [field, values[index]]))))
  const entryOf = (more) => {
    const entry = { ...NOTHING, ...more }
    return freeze(...FIELDS.map((field) => entry[field]))
  }

  function find(subject, answers) {
    const found = recordsOf(layer, subject, answers)
    return {
      isRead: found !== null,
      inFile: found ? found.placed.length + found.unplaced.length : 0,
      values: found?.values,
      placed: placed(found?.placed ?? NONE),
      unplaced: unplaced(found?.unplaced ?? NONE),
    }
  }

  // The runtime of the map knows what became of a picture from the network.
  function readPicture(visible, drawing, retry) {
    const { state, reason = null, at = null } = (visible && drawing) || { state: 'idle' }
    return entryOf({ status: state, error: reason, dataDate: at, isFetching: state === 'loading', retry })
  }

  function read({ settings, answers, failures, damaged, fetching, manifest, drawing, isWanted, mode, time, chosen, area, areaIndex, retry }) {
    const { subject, filter, visible } = settings
    if (!layer.dataKey) return readPicture(visible, drawing, retry)
    const { needed, extra } = readsOf(layer, subject, { mode, time: chosen })
    const reads = [...needed, ...extra]
    // The read that says what the layer shows. The municipio fill draws the same shapes for every subject.
    const shownBy = layer.subjects ? subject : layer.dataKey
    const { record, source } = manifestOf(manifest.manifest, layer.id, subject)
    const shapeRecords = record?.shape_records
    const found = find(subject, answers)
    const raw = joined(found.placed, found.unplaced)
    const located = count(found.placed, shapeRecords)
    const partial = extra.map((name) => failures[name]).find(Boolean) ?? (reads.some((name) => damaged.has(name)) ? 'unreadable' : null)

    const stated = record?.feature_count ?? null
    const listed = located + found.unplaced.length
    let total = stated
    if (found.isRead && isWhole(layer, answers) && !partial) total = listed
    else if (found.isRead && stated !== null) total = Math.max(stated, listed)
    // A municipio without a value says nothing, so without a single value the fill has nothing to show, not even "no
    // data". A layer whose records all lack a place has records, though none of them was sent.
    const hasRecords = found.isRead && (found.values ? Object.keys(found.values).length > 0 : raw.length > 0 || total > 0)
    const [status, error] = standing({
      hasRecords, source, manifest, isRead: found.isRead, isWanted, drawing,
      isShared: found.inFile > 0 && !found.values && isWhole(layer, answers),
      failure: needed.map((name) => failures[name]).find(Boolean) ?? null,
    })
    const isKnown = hasRecords || status === 'empty'
    const passes = test(filter, area, time, areaIndex, shapeRecords)
    return entryOf({
      status,
      error,
      partial: isKnown ? partial : null,
      raw: hasRecords ? raw : NONE,
      features: shown(hasRecords ? found.placed : NONE, passes),
      unlocated: unlocated(found.unplaced, passes),
      located: isKnown ? located : null,
      total: isKnown ? total : status === 'unavailable' ? null : stated,
      totalInTime: isKnown ? totalInTime(layer, answers, time.density) : null,
      dataDate: dateOf(shownBy, answers[shownBy]) ?? source?.last_refresh ?? null,
      isFetching: reads.some((name) => fetching.has(name)),
      payload: (layer.subjects && answers[subject]) || null,
      retry,
    })
  }

  // A record can hold something that no code here expects. That ends its layer, and the others go on.
  let told = null
  function readSafely(input) {
    try {
      const entry = read(input)
      told = null
      return entry
    } catch (error) {
      if (told !== String(error)) console.error(error)
      told = String(error)
      return entryOf({ status: 'error', error: 'unreadable', retry: input.retry })
    }
  }

  return { read: readSafely, located: (subject, answers) => find(subject, answers).placed }
}

/**
 * The reader of all layers of a registry. `read(input)` gives `{ entries, features, time }`, the first two by layer id.
 * An entry holds:
 *
 * `status` and `error`: a state of `LAYER_STATES`, and a code or a sentence for `reasonText` (messages.js). An error
 *   beside `ready` or `empty` means that the last read failed and what an earlier one gave still stands.
 * `partial`: why something is missing in what is shown, as a code for `reasonText`, or null. A read that completes the
 *   layer failed (the list with the assets without a place; the newest alerts, without which the window of Hazards may
 *   end too early), or some entries of an answer could not be read.
 * `raw`: every record that was read, before the filters. When a person chose dates, the server sends only the events in
 *   them, and leaves out those without a readable date. `features`: those with a place that pass the filters; the map
 *   draws them and the legend counts them. `unlocated`: those without a place that pass the filters. It lists only what
 *   was read: `total` says how many records there are.
 * `located`: how many of the records read have a place. An aquifer with ten outlines is one record. `total`: how many
 *   records there are, also those the server does not send. `totalInTime`: how many of them are in the dates a person
 *   chose, where the server counts that (events). Null means "not known", which is not 0.
 * `dataDate`: the day the data is for, or else when it was last refreshed. `isFetching`: a read is on its way.
 * `payload`: the whole answer behind the municipio fill, with what the server says about its count.
 * `retry()`: reads again what failed.
 *
 * `features` holds the features of every entry once more: it changes only when the map has something new to draw.
 * `time` holds the time windows in force, which the Hazards mode works out from its alerts.
 *
 * Input: `layers` (`select.layers(state)`), and `mode`, `time`, `area` and `statuses` from the state. `answers` and
 * `failures` by the name of the read, `damaged` and `fetching` as sets of names (`outcomeOf` in layerData.js). `manifest`
 * as `useManifest` gives it. `wanted`: the ids of the layers whose data is asked for. `areaIndex`: `{ [layerId]: ids
 * inside the area }`. `retryOf(layerId)`.
 */
export function createLayerReader(registry, { now = Date.now } = {}) {
  const recordsOf = createSources()
  const layers = new Map(registry.layers.map((layer) => [layer.id, createLayer(layer, recordsOf)]))
  const hazards = registry.layerById.hazard_alerts
  // The alerts that decide where the window of Hazards ends, those without a place included.
  const started = remember((located, rows) => (
    rows ? [...located, ...rows.map((properties) => ({ properties })).filter(hazards.include)] : located
  ))
  let last = null
  const windows = remember((mode, time, alerts, minute) => {
    const next = effectiveTime({ mode, time }, { alerts, now: minute * MINUTE })
    // Most minutes change nothing. The same object says so to everything that asks for the time in force.
    if (!last || !isSameTime(last, next)) last = next
    return last
  })
  const lists = () => rememberList((...items) => items)
  const [names, all, drawn] = [lists(), lists(), lists()]
  const byId = () => remember((ids, items) => Object.freeze(Object.fromEntries(ids.map((id, index) => [id, items[index]]))))
  const [entriesById, featuresById] = [byId(), byId()]
  const answerOf = remember((entries, features, time) => Object.freeze({ entries, features, time }))

  function timeInForce({ mode, time, answers }) {
    if (!hazards || !hasOwnWindow({ mode, time })) return windows(mode, time, NONE, 0)
    const alerts = started(layers.get(hazards.id).located(null, answers), answers.alert_rows)
    return windows(mode, time, alerts, Math.floor(now() / MINUTE))
  }

  return function read(input) {
    const { layers: settings, mode, time, area, statuses, answers, failures, damaged, fetching, manifest, wanted, areaIndex, retryOf } = input
    const inForce = timeInForce(input)
    const entries = settings.map((layer) => layers.get(layer.id).read({
      settings: layer, answers, failures, damaged, fetching, manifest, drawing: statuses[layer.id], isWanted: wanted.has(layer.id),
      mode, time: inForce, chosen: time, area, areaIndex, retry: retryOf(layer.id),
    }))
    const ids = names(...settings.map(({ id }) => id))
    return answerOf(
      entriesById(ids, all(...entries)),
      featuresById(ids, drawn(...entries.map(({ features }) => features))),
      inForce,
    )
  }
}
