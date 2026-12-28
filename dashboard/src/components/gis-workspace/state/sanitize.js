// The gate for everything that comes from outside: a saved file, the browser's storage, a link. What the registry
// does not know and what cannot be right is left out and named, so that an old or damaged state never stops the page.
// The store's own actions pass their results through the same functions.
import { SIZE_RANGE } from '../registry/layers.js'
import { isDay, readDate, windowBounds } from './dates.js'
import { sameValue } from './immutable.js'
import { arrange, registryIndex } from './layerSettings.js'

export const STATE_VERSION = 1

/** What is saved. Selection, group, map only and load states end with the page. */
export const PERSISTED_KEYS = [
  'version', 'mode', 'overrides', 'filters', 'time', 'camera', 'panels', 'docks', 'rail', 'favourites', 'customGroups',
  'presets', 'views',
]

// The parts that end with the page are no surprise in a full state, and nothing that a person would miss.
const KNOWN_KEYS = new Set([...PERSISTED_KEYS, 'selection', 'group', 'mapOnly', 'statuses'])

export const persistedState = (state) => Object.fromEntries(PERSISTED_KEYS.map((key) => [key, state[key]]))

/** Width of the side docks and height of the bottom one, in px. */
export const DOCK_SIZES = {
  left: { min: 260, max: 560, start: 320 },
  right: { min: 260, max: 560, start: 320 },
  bottom: { min: 160, max: 480, start: 260 },
}
export const DOCKS = Object.keys(DOCK_SIZES)

export const AREA_TYPES = ['watershed', 'municipio']

/** How much of each thing is kept: entries of a list, letters of a text. */
export const LIMITS = { saved: 50, name: 80, text: 120, fields: 10, values: 100, entries: 500, dropped: 50 }

/** Notes what is left out: `drop(path)` for one thing, `paths()` for all, each once and not too many of them. */
export function noteDropped() {
  const noted = new Set()
  return {
    drop: (path) => {
      if (noted.size < LIMITS.dropped) noted.add(path.slice(0, LIMITS.text))
    },
    paths: () => [...noted],
  }
}

// ── Single values ──
// Each function takes what it was given and `drop(path)`, which notes what is left out.

const under = (drop, path) => (rest) => drop(rest ? `${path}.${rest}` : path)

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A record to read from. Something else in its place is noted and reads as an empty one. */
function recordOf(value, drop) {
  if (isRecord(value)) return value
  if (value !== undefined && value !== null) drop('')
  return {}
}

function entriesOf(value, drop) {
  const record = recordOf(value, drop)
  return Object.keys(record).slice(0, LIMITS.entries).map((key) => [key, record[key]])
}

// Adding 0 turns -0, which JSON cannot carry, into 0.
const within = (value, min, max) => (typeof value === 'number' && value >= min && value <= max ? value + 0 : undefined)

const ifBoolean = (value) => (typeof value === 'boolean' ? value : undefined)

// Half of a character pair is no text: the server refuses a file that holds one.
const HALF = /\p{Cs}/gu

function letters(value, max) {
  if (typeof value !== 'string') return ''
  return Array.from(value.slice(0, 2 * max).replace(HALF, '')).slice(0, max).join('')
}

export const cleanName = (value) => letters(value, LIMITS.name).trim() || undefined

/** The ids of a list that `known` accepts, each once. */
function knownIds(raw, known, drop) {
  if (!Array.isArray(raw)) {
    if (raw !== undefined && raw !== null) drop('')
    return []
  }
  const ids = raw.slice(0, LIMITS.entries)
  ids.forEach((id, position) => {
    if (!known(id)) drop(typeof id === 'string' ? id : String(position))
  })
  return [...new Set(ids)].filter(known)
}

// ── Settings of one layer ──

// A field name starts with a letter, so that "__proto__" is none.
const FIELD = /^[A-Za-z][\w.-]{0,63}$/

// A value is kept whole or not at all: a shortened one would match nothing. Null stands for "nothing is known".
function filterValue(value) {
  if (value === null || value === '') return null
  if (typeof value === 'boolean' || Number.isFinite(value)) return value
  return typeof value === 'string' && letters(value, LIMITS.text) === value ? value : undefined
}

function filterValues(list) {
  const values = Array.isArray(list) ? list.slice(0, LIMITS.values).map(filterValue) : []
  return [...new Set(values)].filter((value) => value !== undefined)
}

/**
 * A filter in its one normal form, or null when it asks for nothing: an empty list asks for nothing. Undefined for
 * something that is no filter at all.
 */
export function cleanFilter(index, layerId, raw, drop) {
  if (raw === null) return null
  if (!isRecord(raw)) {
    drop('')
    return undefined
  }
  const filter = {}
  const classes = knownIds(raw.classes, (id) => index.classIds.get(layerId).has(id), under(drop, 'classes'))
  if (classes.length) filter.classes = classes
  // Kept as it is typed. Without its last space nobody could type a second word.
  const text = letters(raw.text, LIMITS.text)
  if (text.trim()) filter.text = text
  const values = entriesOf(raw.values, under(drop, 'values')).flatMap(([field, list]) => {
    const kept = filterValues(list)
    if (kept.length && FIELD.test(field)) return [[field, kept]]
    if (!Array.isArray(list) || list.length) drop(`values.${field}`)
    return []
  }).slice(0, LIMITS.fields)
  if (values.length) filter.values = Object.fromEntries(values)
  for (const flag of ['needsReview', 'criticalOnly']) if (raw[flag] === true) filter[flag] = true
  return Object.keys(filter).length ? filter : null
}

const COLOR = /^#[0-9a-f]{6}$/i

const STYLE = {
  // Null is "the colours of the classes".
  color: (value) => (typeof value === 'string' && COLOR.test(value) ? value.toLowerCase() : value === null ? null : undefined),
  size: (value) => within(value, SIZE_RANGE.min, SIZE_RANGE.max),
  labels: ifBoolean,
  cluster: ifBoolean,
}

function cleanStyle(layer, raw, drop) {
  const style = {}
  for (const [key, value] of entriesOf(raw, drop)) {
    const kept = Object.hasOwn(STYLE, key) && layer.controls[key] !== false ? STYLE[key](value) : undefined
    if (kept !== undefined) style[key] = kept
    else if (value !== undefined) drop(key)
  }
  return style
}

/** The valid settings among `raw`. A setting that the layer does not offer is left out. */
export function cleanSettings(index, layerId, raw, drop) {
  const layer = index.layers.get(layerId)
  const given = recordOf(raw, drop)
  const settings = {}
  const take = (key, value) => {
    if (value !== undefined) settings[key] = value
    else if (given[key] !== undefined) drop(key)
  }
  take('visible', ifBoolean(given.visible))
  take('opacity', layer.controls.opacity === false ? undefined : within(given.opacity, 0, 1))
  if (given.filter !== undefined) {
    const filter = cleanFilter(index, layerId, given.filter, under(drop, 'filter'))
    if (filter !== undefined) settings.filter = filter
  }
  take('subject', typeof given.subject === 'string' && Object.hasOwn(layer.subjects ?? {}, given.subject) ? given.subject : undefined)
  const [minzoom, maxzoom] = [within(given.minzoom, 0, 24), within(given.maxzoom, 0, 24)]
  // Two ends that leave no zoom between them are both wrong.
  const fits = (minzoom ?? layer.minzoom) < (maxzoom ?? layer.maxzoom)
  take('minzoom', fits ? minzoom : undefined)
  take('maxzoom', fits ? maxzoom : undefined)
  const style = cleanStyle(layer, given.style, under(drop, 'style'))
  if (Object.keys(style).length) settings.style = style
  return settings
}

// Only what differs from the mode's declaration is a change of the person's.
function difference(settings, declared) {
  const changed = Object.entries(settings).flatMap(([key, value]) => {
    if (key !== 'style') return sameValue(value, declared[key]) ? [] : [[key, value]]
    const style = Object.entries(value).filter(([name, own]) => own !== declared.style[name])
    return style.length ? [[key, Object.fromEntries(style)]] : []
  })
  return changed.length ? Object.fromEntries(changed) : undefined
}

function cleanLayers(index, raw, drop) {
  return entriesOf(raw, drop).flatMap(([id, settings]) => {
    if (index.layers.has(id)) return [[id, cleanSettings(index, id, settings, under(drop, id))]]
    drop(id)
    return []
  })
}

function cleanOrder(index, modeId, raw, drop) {
  return Object.fromEntries(entriesOf(raw, drop).flatMap(([band, wanted]) => {
    const usual = index.orders.get(modeId).get(band) ?? []
    const order = arrange(usual, knownIds(wanted, (id) => usual.includes(id), under(drop, band)))
    return sameValue(order, usual) ? [] : [[band, order]]
  }))
}

function cleanBasemap(index, raw, drop) {
  if (index.basemaps.includes(raw)) return raw
  if (raw !== undefined) drop('basemap')
  return undefined
}

/** What a person changed in one mode, or undefined when nothing is left that differs from the mode. */
export function cleanOverride(index, modeId, raw, drop) {
  const given = recordOf(raw, drop)
  const declared = index.declared.get(modeId)
  const layers = Object.fromEntries(cleanLayers(index, given.layers, under(drop, 'layers')).flatMap(([id, settings]) => {
    const changed = difference(settings, declared.get(id))
    return changed ? [[id, changed]] : []
  }))
  const override = { layers }
  const order = cleanOrder(index, modeId, given.order, under(drop, 'order'))
  if (Object.keys(order).length) override.order = order
  const basemap = cleanBasemap(index, given.basemap, drop)
  if (basemap !== undefined && basemap !== index.modes.get(modeId).basemap) override.basemap = basemap
  const { layerId, visible } = recordOf(given.isolated, under(drop, 'isolated'))
  const shown = [...index.layers.keys()].filter((id) => layers[id]?.visible ?? declared.get(id).visible)
  // Once another layer is shown or hidden by hand there is nothing to go back to.
  if (shown.length === 1 && shown[0] === layerId) {
    override.isolated = { layerId, visible: knownIds(visible, (id) => index.layers.has(id), under(drop, 'isolated')) }
  }
  return Object.keys(layers).length || Object.keys(override).length > 1 ? override : undefined
}

// ── The other parts ──

export function cleanArea(raw, drop) {
  if (raw === null || raw === undefined) return null
  const { type, name } = raw
  const id = letters(raw.id, LIMITS.text)
  // Like a value of a filter, an id is kept whole or not at all.
  if (id.trim() && id === raw.id && AREA_TYPES.includes(type)) return { type, id, name: cleanName(name) ?? id }
  drop('')
  return null
}

/**
 * A window with readable ends, the earlier one first, or null for the mode's own. One end may stay open (null). When
 * both say null it is every date, which Hazards does not show by itself.
 */
export function cleanWindow(raw, drop) {
  if (raw === null || raw === undefined) return null
  if (raw.from === null && raw.to === null) return { from: null, to: null }
  const ends = [raw.from ?? null, raw.to ?? null]
  if (ends.every((end) => end === null) || ends.some((end) => end !== null && readDate(end) === null)) {
    drop('')
    return null
  }
  const [from, to] = ends.map((end) => end?.trim() ?? null)
  const { start, end } = windowBounds({ from, to })
  return start > end ? { from: to, to: from } : { from, to }
}

export function cleanDay(raw, drop) {
  if (raw === null || raw === undefined) return null
  if (isDay(raw)) return raw
  drop('')
  return null
}

function cleanTime(raw, drop) {
  const { hazard, density, rainfall } = recordOf(raw, drop)
  return {
    hazard: cleanWindow(hazard, under(drop, 'hazard')),
    density: cleanWindow(density, under(drop, 'density')),
    rainfall: cleanDay(rainfall, under(drop, 'rainfall')),
  }
}

const cleanFilters = (raw, drop) => ({ area: cleanArea(recordOf(raw, drop).area, under(drop, 'area')) })

// The engine counts on past 180 degrees when the map is dragged around the world.
const wrap = (lon) => (typeof lon !== 'number' || Math.abs(lon) <= 180 ? lon : ((((lon + 180) % 360) + 360) % 360) - 180)

/** A camera the map can take, or null. */
export function cleanCamera(raw, drop) {
  if (raw === null || raw === undefined) return null
  const [lon, lat] = Array.isArray(raw.center) ? raw.center : []
  const camera = {
    center: [within(wrap(lon), -180, 180), within(lat, -90, 90)],
    zoom: within(raw.zoom, 0, 24),
    bearing: within(raw.bearing ?? 0, -360, 360),
    pitch: within(raw.pitch ?? 0, 0, 85),
  }
  if (![...camera.center, camera.zoom, camera.bearing, camera.pitch].includes(undefined)) return camera
  drop('')
  return null
}

// Every registered panel has a dock, also one that a later version adds.
function cleanPanels(index, raw, drop) {
  const chosen = new Map(entriesOf(raw, drop).filter(([id, panel]) => {
    const fits = index.panels.has(id) && DOCKS.includes(panel?.dock)
    if (!fits) drop(id)
    return fits
  }))
  return Object.fromEntries([...index.panels].map(([id, panel]) => [id, { dock: chosen.get(id)?.dock ?? panel.dock }]))
}

// A dock can only hold a panel that belongs to it now.
function cleanDocks(raw, panels, drop) {
  const given = recordOf(raw, drop)
  return Object.fromEntries(DOCKS.map((dock) => {
    const { min, max, start } = DOCK_SIZES[dock]
    const { open = null, size } = recordOf(given[dock], under(drop, dock))
    const fits = open === null || (typeof open === 'string' && Object.hasOwn(panels, open) && panels[open].dock === dock)
    if (!fits) drop(`${dock}.open`)
    const kept = within(size, min, max)
    if (kept === undefined && size !== undefined) drop(`${dock}.size`)
    return [dock, { open: fits ? open : null, size: kept ?? start }]
  }))
}

// ── Saved things ──

const ID = /^[\w-]{1,64}$/

// A list of things a person saved, each with an id of its own and a name.
function cleanSaved(raw, drop, clean) {
  if (!Array.isArray(raw)) {
    if (raw !== undefined && raw !== null) drop('')
    return []
  }
  if (raw.length > LIMITS.saved) drop(`${LIMITS.saved}+`)
  const seen = new Set()
  return raw.slice(0, LIMITS.saved).flatMap((item, position) => {
    const { id, name } = recordOf(item, () => {})
    const title = cleanName(name)
    const usable = title && typeof id === 'string' && ID.test(id) && !seen.has(id)
    const rest = usable ? clean(item, under(drop, id)) : undefined
    if (rest === undefined) {
      drop(String(position))
      return []
    }
    seen.add(id)
    return [{ id, name: title, ...rest }]
  })
}

/**
 * A mode with its layers and basemap, as presets and views keep them. Undefined when the mode is gone: without it the
 * layers mean nothing.
 */
function cleanPicture(index, raw, drop) {
  if (!index.modes.has(raw.mode)) return undefined
  const order = cleanOrder(index, raw.mode, raw.order, under(drop, 'order'))
  return {
    mode: raw.mode,
    layers: Object.fromEntries(cleanLayers(index, raw.layers, under(drop, 'layers'))),
    order: Object.keys(order).length ? order : null,
    basemap: cleanBasemap(index, raw.basemap, drop) ?? index.modes.get(raw.mode).basemap,
  }
}

/** What a view says beside its id and its name. */
export function cleanView(index, raw, drop) {
  const given = recordOf(raw, drop)
  const picture = cleanPicture(index, given, drop)
  const savedAt = readDate(given.savedAt)
  return picture && {
    ...picture,
    savedAt: savedAt?.hasTime ? new Date(savedAt.start).toISOString() : null,
    camera: cleanCamera(given.camera, under(drop, 'camera')),
    filters: cleanFilters(given.filters, under(drop, 'filters')),
    time: cleanTime(given.time, under(drop, 'time')),
  }
}

// ── The whole state ──

/** A state of another version may mean other things by the same words, so none of it is used. */
export const isThisVersion = (raw) => raw?.version === undefined || raw.version === STATE_VERSION

function readable(raw, drop) {
  if (raw === null || raw === undefined) return {}
  if (!isRecord(raw)) drop('state')
  else if (isThisVersion(raw)) return raw
  else drop('version')
  return {}
}

/**
 * Turns anything into a valid state. `{ state, dropped }`: the saved parts, complete, and the paths of what was left
 * out. It never throws, and what it returns is bounded whatever comes in.
 */
export function sanitize(raw, registry) {
  const index = registryIndex(registry)
  const isKnown = (id) => index.layers.has(id)
  const { drop, paths } = noteDropped()

  // Each part on its own: one that cannot be read at all takes nothing else with it.
  const attempt = (key, read, fallback) => {
    try {
      return read()
    } catch {
      drop(key)
      return fallback()
    }
  }
  const given = attempt('state', () => readable(raw, drop), () => ({}))
  const part = (key, clean) => attempt(key, () => clean(given[key], under(drop, key)), () => clean(undefined, () => {}))
  const saved = (key, clean) => part(key, (value, report) => cleanSaved(value, report, clean))

  attempt('state', () => {
    for (const key of Object.keys(given).slice(0, LIMITS.entries)) if (!KNOWN_KEYS.has(key)) drop(key)
  }, () => {})
  const panels = part('panels', (value, report) => cleanPanels(index, value, report))
  const state = {
    version: STATE_VERSION,
    mode: part('mode', (value, report) => {
      if (index.modes.has(value)) return value
      if (value !== undefined) report('')
      return index.modes.keys().next().value
    }),
    overrides: part('overrides', (value, report) => Object.fromEntries(entriesOf(value, report).flatMap(([modeId, override]) => {
      if (!index.modes.has(modeId)) {
        report(modeId)
        return []
      }
      const kept = cleanOverride(index, modeId, override, under(report, modeId))
      return kept ? [[modeId, kept]] : []
    }))),
    filters: part('filters', cleanFilters),
    time: part('time', cleanTime),
    camera: part('camera', cleanCamera),
    panels,
    docks: part('docks', (value, report) => cleanDocks(value, panels, report)),
    rail: part('rail', (value, report) => ({ collapsed: recordOf(value, report).collapsed === true })),
    favourites: part('favourites', (value, report) => knownIds(value, isKnown, report)),
    customGroups: saved('customGroups', (group, report) => ({ layers: knownIds(group.layers, isKnown, under(report, 'layers')) })),
    presets: saved('presets', (preset, report) => cleanPicture(index, preset, report)),
    views: saved('views', (view, report) => cleanView(index, view, report)),
  }
  return { state, dropped: paths() }
}
