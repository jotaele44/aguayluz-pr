// Share links, and the links and bookmarks of the map before the workspace (build contract, section 4).
//
// A share link is `/map?view=v1.<value>`: the text of the mirrored `encodeMapState`, with the mode, the basemap and the
// subject behind it. It carries no filter, no time window and nothing a person saved or computed. The version stands
// in front, so that a later format can take over.
import { decodeMapState, encodeMapState } from '../../../lib/gis/mapState.js'
import { registryIndex, selectorsFor } from './layerSettings.js'
import { cleanView, noteDropped } from './sanitize.js'

const VERSION = 'v1.'

/** The value of `?view=`, already written for an address. Null until the map has reported where it looks. */
export function encodeView(state, registry) {
  if (!state.camera) return null
  const select = selectorsFor(registry)
  const visible = select.layers(state).filter((layer) => layer.visible)
  const subject = visible.find((layer) => layer.subject !== null)?.subject
  const text = [
    encodeMapState({ ...state.camera, layers: Object.fromEntries(visible.map(({ id, opacity }) => [id, opacity])) }),
    `mode=${state.mode}`,
    `basemap=${select.basemap(state)}`,
    ...(subject ? [`subject=${subject}`] : []),
  ].join('&')
  return VERSION + encodeURIComponent(text)
}

/** The address of a share link, `/map?view=…`, or null. `origin` makes it complete. */
export function shareLink(state, registry, origin = '') {
  const value = encodeView(state, registry)
  return value && `${origin}/map?view=${value}`
}

// ── Reading ──

// The text of `encodeMapState` as `{ camera, layers, params }`, or null. `layers` is null when the text has no list.
function decode(text, drop) {
  const params = new URLSearchParams(text)
  // The mirrored decoder reads an empty part of the place as 0, which is another place.
  if (params.get('map')?.split('/').some((part) => part.trim() === '')) return null
  const known = decodeMapState(text)
  if (!known) return null
  // The mirrored decoder leaves out what it cannot use without a word.
  for (const entry of (params.get('layers') ?? '').split(',')) {
    if (entry && !Object.hasOwn(known.layers, entry.split(':')[0])) drop(entry)
  }
  const { layers, ...camera } = known
  return { camera, layers: params.has('layers') ? layers : null, params }
}

function decodeAddress(text) {
  try {
    return decodeURIComponent(text)
  } catch {
    return ''
  }
}

// A layer whose opacity is fixed takes none from a link.
const shown = (layer, opacity) => ({ visible: true, ...(layer.controls.opacity !== false && { opacity }) })

const firstMode = (index) => index.modes.keys().next().value

// What `encodeView` always writes after the place. Where one is missing, the link was cut on its way.
const ALWAYS = ['layers', 'mode', 'basemap']

function readShare(value, registry, drop) {
  const text = value.startsWith(VERSION) ? value.slice(VERSION.length) : ''
  // Some programs write the value of a link a second time for an address. Reading one twice that was written once
  // changes nothing: the text holds no percent sign.
  const read = decode(decodeAddress(text), drop)
  if (!read) {
    drop('view')
    return { view: null }
  }
  const index = registryIndex(registry)
  const pick = (key, isKnown) => {
    const wanted = read.params.get(key)
    if (wanted === null || isKnown(wanted)) return wanted
    drop(`${key}=${wanted}`)
    return null
  }
  const mode = pick('mode', (id) => index.modes.has(id))
  const basemap = pick('basemap', (id) => index.basemaps.includes(id))
  const isCut = ALWAYS.some((key) => !read.params.has(key))
  // Without the list nobody knows what the link showed, so the layers stay as they are.
  if (!read.layers) return { view: { camera: read.camera, ...(mode && { mode }), ...(basemap && { basemap }) }, isCut }

  const hasSubject = (layer, id) => Object.hasOwn(layer.subjects ?? {}, id)
  const subject = pick('subject', (id) => registry.layers.some((layer) => hasSubject(layer, id)))
  const layers = Object.entries(read.layers).flatMap(([id, opacity]) => {
    const layer = index.layers.get(id)
    if (!layer) {
      drop(id)
      return []
    }
    return [[id, { ...shown(layer, opacity), ...(subject !== null && hasSubject(layer, subject) && { subject }) }]]
  })
  const shownMode = mode ?? firstMode(index)
  return {
    view: { mode: shownMode, layers: Object.fromEntries(layers), basemap: basemap ?? index.modes.get(shownMode).basemap, camera: read.camera },
    isCut,
  }
}

// An older link or bookmark names catalog ids. Two of them, `water_assets` and `alerts`, stand for two layers each today.
function legacyLayers(layers, registry, drop) {
  const catalogIds = new Set(registry.layers.map(({ catalogId }) => catalogId))
  for (const id of Object.keys(layers)) if (!catalogIds.has(id)) drop(id)
  return Object.fromEntries(registry.layers
    .filter(({ catalogId }) => catalogId !== null && Object.hasOwn(layers, catalogId))
    .map((layer) => [layer.id, shown(layer, layers[layer.catalogId])]))
}

// The layers that the older links could switch. The asset layers were always there and never listed, so their absence
// from a link says nothing.
const LEGACY_IDS = ['municipios', 'barrios', 'alerts', 'river_gauges']

function legacyView({ camera, layers }, registry, drop) {
  // Without a list the link is only a place.
  if (!layers) return { camera }
  const index = registryIndex(registry)
  const mode = firstMode(index)
  const always = registry.layers.filter(({ id, catalogId }) => !LEGACY_IDS.includes(catalogId) && index.declared.get(mode).get(id).visible)
  return {
    mode,
    layers: { ...Object.fromEntries(always.map(({ id }) => [id, { visible: true }])), ...legacyLayers(layers, registry, drop) },
    basemap: index.modes.get(mode).basemap,
    camera,
  }
}

/**
 * True when an address says what the map should show, also when nobody can read it. Takes a location of the router or
 * of the browser; in the export that opens from a file the whole address stands behind a `#`.
 */
export const isLink = ({ search = '', hash = '' }) => /[?&#](view|mode|flyTo|map)=/.test(search + hash)

/**
 * What an address asks for: `{ kind, view, dropped }`. `kind` is 'share', 'legacy', 'mode' (`/map?mode=hazards`, from
 * another page) or null when the address names no view. `view` is for `actions.applyView`; it is null when the link
 * cannot be read. `dropped` names what was left out. `isCut` is true, and otherwise not there, when a part of a share
 * link is missing. Takes a location, `{ search, hash }`.
 */
export function readLink({ search = '', hash = '' }, registry) {
  const { drop, paths } = noteDropped()
  const params = new URLSearchParams(search)
  if (params.has('view')) {
    const { view, isCut } = readShare(params.get('view'), registry, drop)
    return { kind: 'share', view, dropped: paths(), ...(isCut && { isCut }) }
  }
  const text = hash.replace(/^#/, '')
  if (new URLSearchParams(text).has('map')) {
    const read = decode(text, drop)
    if (!read) drop('map')
    return { kind: 'legacy', view: read && legacyView(read, registry, drop), dropped: paths() }
  }
  if (!params.has('mode')) return { kind: null, view: null, dropped: [] }
  const mode = params.get('mode')
  const isKnown = registryIndex(registry).modes.has(mode)
  if (!isKnown) drop(`mode=${mode}`)
  return { kind: 'mode', view: isKnown ? { mode } : null, dropped: paths() }
}

/**
 * A bookmark of the shared viewer (`readBookmarks`), as `{ view, dropped }`. One that was saved in the workspace has the
 * whole view with it (host/viewerBridge.jsx). An older one names some layers: it switches those on and leaves every
 * other one alone, as it always did.
 */
export function bookmarkView({ state }, registry) {
  const { drop, paths } = noteDropped()
  const { layers, view: saved, ...camera } = state
  const whole = saved && cleanView(registryIndex(registry), saved, drop)
  if (saved && !whole) drop('view')
  // A bookmark is a place first. When its view has lost the place, the bookmark's own still leads there.
  if (whole) return { view: { ...whole, camera: whole.camera ?? camera }, dropped: paths() }
  return { view: { camera, layers: legacyLayers(layers, registry, drop), keepsOthers: true }, dropped: paths() }
}
