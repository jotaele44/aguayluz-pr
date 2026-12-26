// From the answers of the server to what each layer shows. Pure and without React, but it remembers: as long as nothing
// about a layer changed, its lists are the same objects as before. The map takes a new list for new data and loads it
// again, so this is what keeps a slider or a click from redrawing 16,000 points.
import { effectiveTime } from '../state/dates.js'
import { buildPredicate } from '../state/predicate.js'
import {
  answerDate, eventRecords, featuresOf, isWhole, joinValues, readsOf, subjectValues, unplacedAssets,
} from './layerData.js'

const NONE = Object.freeze([])

const isSameList = (a, b) => a.length === b.length && a.every((item, index) => Object.is(item, b[index]))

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

const isPlaced = ({ geometry }) => geometry !== null

// The records every layer of a file starts from. Five layers share the asset file, and the events need it as well.
function createSources() {
  const unplaced = remember((assets, rows) => (rows ? unplacedAssets(featuresOf(assets), rows) : NONE))
  const events = remember(eventRecords)
  const placedEvents = remember((records) => records.filter(isPlaced))
  const unplacedEvents = remember((records) => records.filter((record) => !isPlaced(record)))
  const values = remember(subjectValues)
  const joined = remember(joinValues)

  // `{ placed, unplaced, values? }`: the records with a place and those without. Null while a needed answer is missing.
  return function recordsOf(layer, subject, answers) {
    if (!readsOf(layer, subject).needed.every((name) => answers[name])) return null
    if (layer.dataKey === 'assets') {
      return { placed: featuresOf(answers.assets), unplaced: unplaced(answers.assets, answers.asset_rows) }
    }
    if (layer.dataKey === 'events') {
      const records = events(answers.events, answers.assets)
      return { placed: placedEvents(records), unplaced: unplacedEvents(records) }
    }
    if (layer.subjects) {
      const municipios = featuresOf(answers.municipios)
      const known = values(subject, answers[subject], municipios)
      return { placed: joined(layer, subject, municipios, known), unplaced: NONE, values: known }
    }
    return { placed: featuresOf(answers[layer.dataKey]), unplaced: NONE }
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

function createLayer(layer, recordsOf) {
  const include = () => rememberList((records) => (layer.include ? records.filter(layer.include) : records))
  const [placed, unplaced] = [include(), include()]
  const joined = remember((located, others) => (others.length ? [...located, ...others] : located))
  const test = remember((filter, area, time, areaIndex, shapeRecords) => (
    buildPredicate({ layer, filter, filters: { area }, time, areaIndex, shapeRecords })
  ))
  const pass = () => rememberList((records, passes) => records.filter((record) => passes(record.properties)))
  const [shown, unlocated] = [pass(), pass()]
  const dateOf = remember(answerDate)
  const entryOf = remember((status, error, raw, features, others, located, total, dataDate, isFetching, payload, retry) => (
    Object.freeze({ status, error, raw, features, unlocated: others, located, total, dataDate, isFetching, payload, retry })
  ))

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
    return entryOf(state, reason, NONE, NONE, NONE, null, null, at, state === 'loading', null, retry)
  }

  function read({ settings, answers, failures, fetching, manifest, drawing, isWanted, time, area, areaIndex, retry }) {
    const { subject, filter, visible } = settings
    if (!layer.dataKey) return readPicture(visible, drawing, retry)
    const { needed, extra } = readsOf(layer, subject)
    // The read that says what the layer shows. The municipio fill draws the same shapes for every subject.
    const shownBy = layer.subjects ? subject : layer.dataKey
    const { record, source } = manifestOf(manifest.manifest, layer.id, subject)
    const found = find(subject, answers)
    const raw = joined(found.placed, found.unplaced)

    const stated = record?.feature_count ?? null
    let total = stated
    if (found.isRead) total = isWhole(layer, answers) ? raw.length : stated && Math.max(stated, raw.length)
    // A municipio without a value says nothing, so without a single value the fill has nothing to show, not even "no
    // data". A layer whose records all lack a place has records, though none of them was sent.
    const hasRecords = found.isRead && (found.values ? Object.keys(found.values).length > 0 : raw.length > 0 || total > 0)
    const [status, error] = standing({
      hasRecords, source, manifest, isRead: found.isRead, isWanted, drawing,
      isShared: found.inFile > 0 && !found.values && isWhole(layer, answers),
      failure: needed.map((name) => failures[name]).find(Boolean) ?? null,
    })
    const isKnown = hasRecords || status === 'empty'
    const passes = test(filter, area, time, areaIndex, record?.shape_records)
    return entryOf(
      status,
      error,
      hasRecords ? raw : NONE,
      shown(hasRecords ? found.placed : NONE, passes),
      unlocated(found.unplaced, passes),
      isKnown ? found.placed.length : null,
      isKnown ? total : status === 'unavailable' ? null : stated,
      dateOf(shownBy, answers[shownBy]) ?? source?.last_refresh ?? null,
      [...needed, ...extra].some((name) => fetching.has(name)),
      (layer.subjects && answers[subject]) ?? null,
      retry,
    )
  }

  return { read, located: (subject, answers) => find(subject, answers).placed }
}

/**
 * The reader of all layers of a registry. `read(input)` gives `{ entries, features, time }`, the first two by layer id.
 * An entry holds:
 *
 * `status` and `error`: a state of `LAYER_STATES`, and a code or a sentence for `reasonText` (messages.js). An error
 *   beside `ready` or `empty` means that the last read failed and what an earlier one gave still stands.
 * `raw`: every record that was read, before the filters. `features`: those with a place that pass the filters; the map
 *   draws them and the legend counts them. `unlocated`: those without a place that pass the filters.
 * `located`: how many of `raw` have a place. `total`: how many records there are, also those the server does not send.
 *   Null means "not known", which is not 0.
 * `dataDate`: the day the data is for, or else when it was last refreshed. `isFetching`: a read is on its way.
 * `payload`: the whole answer behind the municipio fill, with what the server says about its count.
 * `retry()`: reads again what failed.
 *
 * `features` holds the features of every entry once more: it changes only when the map has something new to draw.
 * `time` holds the time windows in force, which the Hazards mode works out from its alerts.
 *
 * Input: `layers` (`select.layers(state)`), and `mode`, `time`, `area` and `statuses` from the state. `answers` and
 * `failures` by the name of the read, `fetching` as a set of names. `manifest` as `useManifest` gives it. `wanted`: the
 * ids of the layers whose data is asked for. `areaIndex`: `{ [layerId]: ids inside the area }`. `retryOf(layerId)`.
 */
export function createLayerReader(registry, { now = Date.now } = {}) {
  const recordsOf = createSources()
  const layers = new Map(registry.layers.map((layer) => [layer.id, createLayer(layer, recordsOf)]))
  const windows = remember((mode, time, alerts) => effectiveTime({ mode, time }, { alerts, now: now() }))
  const lists = () => rememberList((...items) => items)
  const [names, all, drawn] = [lists(), lists(), lists()]
  const byId = () => remember((ids, items) => Object.freeze(Object.fromEntries(ids.map((id, index) => [id, items[index]]))))
  const [entriesById, featuresById] = [byId(), byId()]
  const answerOf = remember((entries, features, time) => Object.freeze({ entries, features, time }))

  return function read({ layers: settings, mode, time, area, statuses, answers, failures, fetching, manifest, wanted, areaIndex, retryOf }) {
    const inForce = windows(mode, time, layers.get('hazard_alerts')?.located(null, answers) ?? NONE)
    const entries = settings.map((layer) => layers.get(layer.id).read({
      settings: layer, answers, failures, fetching, manifest, drawing: statuses[layer.id], isWanted: wanted.has(layer.id),
      time: inForce, area, areaIndex, retry: retryOf(layer.id),
    }))
    const ids = names(...settings.map(({ id }) => id))
    return answerOf(
      entriesById(ids, all(...entries)),
      featuresById(ids, drawn(...entries.map(({ features }) => features))),
      inForce,
    )
  }
}
