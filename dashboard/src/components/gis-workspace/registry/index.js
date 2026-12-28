import { BANDS } from '../host/drawOrder.js'
import { BASEMAPS } from './basemaps.js'
import { listClasses } from './classes.js'
import { LAYER_GROUPS } from './layerGroups.js'
import { LAYERS, classesFor } from './layers.js'
import { MODES } from './modes.js'
import { DOCKS, PANELS } from './panels.js'
import { TOOLS } from './tools.js'
import { WITHHELD_LAYERS } from './withheld.js'

export { DEFAULT_BASEMAP } from './basemaps.js'
export { SIZE_RANGE, classIdFor, classesFor, swatchFor } from './layers.js'

// Without a prototype: ids also come from stored files and links, and `byId['constructor']` must be nothing.
const byId = (entries) => Object.assign(Object.create(null), Object.fromEntries(entries.map((entry) => [entry.id, entry])))

// ── Without the layers of `WITHHELD_LAYERS` ──

const isOffered = (id) => !WITHHELD_LAYERS.includes(id)
const offered = (settings) => Object.fromEntries(Object.entries(settings).filter(([id]) => isOffered(id)))
const shownBy = ({ layers }) => Object.keys(layers).filter((id) => layers[id].visible)

// A set that lost a layer goes when all it has left is in another set too: under its name nothing of its own would show.
function presetsLeft(presets) {
  const left = presets.map((preset) => ({ ...preset, layers: offered(preset.layers) }))
  const isOwn = (id, preset) => !left.some((other) => other !== preset && shownBy(other).includes(id))
  return left.filter((preset, index) => (
    shownBy(preset).length === shownBy(presets[index]).length || shownBy(preset).some((id) => isOwn(id, preset))
  ))
}

function modeLeft(mode) {
  const layers = offered(mode.layers)
  const left = { ...mode, layers, order: mode.order && mode.order.filter(isOffered), terrain: Boolean(layers.hillshade?.visible) }
  if (Object.keys(layers).length === Object.keys(mode.layers).length) return left
  const { sourceLayerIds, caveatKeys } = mode.narrative
  return {
    ...left,
    presets: presetsLeft(mode.presets),
    narrative: {
      ...mode.narrative,
      sourceLayerIds: sourceLayerIds.filter(isOffered),
      // The text of the mode still names the layers. A note with the name of a layer is about that layer alone.
      caveatKeys: ['caveat.withheld', ...caveatKeys.filter((key) => isOffered(key.replace('caveat.', '')))],
    },
  }
}

const layers = LAYERS.filter(({ id }) => isOffered(id))
const modes = MODES.map(modeLeft)

/** Everything the workspace offers. Each list is in the order it is shown; layers are bottom to top. */
export const REGISTRY = {
  layers,
  layerById: byId(layers),
  groups: LAYER_GROUPS,
  modes,
  modeById: byId(modes),
  basemaps: BASEMAPS,
  tools: TOOLS.filter(({ layerId }) => !layerId || isOffered(layerId)),
  panels: PANELS,
}

/** The layers that belong to a mode, bottom to top as the mode draws them. An unknown mode has none. */
export function layersOfMode(id) {
  const { layers = {}, order } = REGISTRY.modeById[id] ?? {}
  const drawn = order?.map((layerId) => REGISTRY.layerById[layerId]) ?? REGISTRY.layers
  return drawn.filter((layer) => Object.hasOwn(layers, layer.id))
}

// ── Checks ──

const ID = /^[a-z0-9_]+$/
const PARTS = ['hit', 'fill', 'outline', 'line', 'cluster', 'count', 'dot', 'label', 'raster', 'hillshade']
const PICKS = ['pin', 'bubble', 'line', 'area', 'municipio']
// Where a layer may draw. The lowest band is the basemap's and the top one belongs to selection and tools.
const LAYER_BANDS = BANDS.filter((band) => band !== 'basemap' && band !== 'overlay')
// What a mode or a preset may set. Everything else about a layer is not a mode's to change.
const MODE_SETTINGS = ['visible', 'opacity', 'filter', 'subject', 'style']

const isShare = (value) => typeof value === 'number' && value >= 0 && value <= 1

function checkIds(entries, report) {
  const seen = new Set()
  for (const { id } of entries) {
    if (!ID.test(String(id))) report(`the id "${id}" is not made of a-z, 0-9 and _`)
    if (seen.has(id)) report(`the id "${id}" is used twice`)
    seen.add(id)
  }
}

function checkClasses(classes, report) {
  checkIds(listClasses(classes), report)
  if (classes.type === 'match' && !classes.fallback) report('a match needs a class for every other value')
  if (classes.type === 'step' && classes.items.some((item, index) => index > 0 && item.min <= classes.items[index - 1].min)) {
    report('steps must rise')
  }
}

function checkStyle(layer, subject, styleIds, report) {
  const own = layer.style({ style: {}, subject, opacity: 1 })
  if (new Set(own.map(({ id }) => id)).size < own.length) report('two of its style layers have the same id')
  for (const { id, band, pick, ...style } of own) {
    if (!PARTS.some((part) => id === `${layer.id}-${part}`)) report(`style layer "${id}" is not one of its parts`)
    if (!LAYER_BANDS.includes(band)) report(`style layer "${id}": unknown band "${band}"`)
    if (pick !== undefined && !PICKS.includes(pick)) report(`style layer "${id}": unknown pick "${pick}"`)
    if ('source' in style) report(`style layer "${id}" names a source; the runtime does that`)
    styleIds.add(id)
  }
}

function checkLayer(layer, { groups, statusById, styleIds }, report) {
  const group = groups.find(({ id }) => id === layer.group)
  if (!group) report(`unknown group "${layer.group}"`)
  else if (layer.subgroup && !group.subgroups.some(({ id }) => id === layer.subgroup)) {
    report(`unknown subgroup "${layer.subgroup}" of "${layer.group}"`)
  }
  // Two ways in for a blocked layer: under its own name, or behind another layer's catalog id.
  if (statusById) {
    if (layer.catalogId && !statusById.has(layer.catalogId)) report(`"${layer.catalogId}" is not in the GIS catalog`)
    for (const id of new Set([layer.id, layer.catalogId])) {
      if (statusById.get(id) === 'blocked') report(`"${id}" is blocked in the GIS catalog and may not be shown`)
    }
  }
  if (!isShare(layer.opacity)) report('opacity must be between 0 and 1')
  if (!(layer.minzoom >= 0 && layer.minzoom < layer.maxzoom && layer.maxzoom <= 24)) report('its zoom range is empty or out of bounds')
  for (const [name, allowed] of Object.entries(layer.controls)) {
    if (!allowed && !layer.controlReasons[name]) report(`control "${name}" is off without a reason`)
  }
  if (layer.dataKey && !layer.featureId) report('its features have no id')
  if (!layer.dataKey && !layer.network) report('it has neither data nor a network address')
  for (const subject of layer.subjects ? Object.keys(layer.subjects) : [undefined]) {
    const classes = classesFor(layer, subject)
    if (classes) checkClasses(classes, report)
    checkStyle(layer, subject, styleIds, report)
  }
}

function checkSettings(settings, layer, report) {
  for (const name of Object.keys(settings)) {
    if (!MODE_SETTINGS.includes(name)) report(`"${name}" of "${layer.id}" is not a mode's to change`)
  }
  if (typeof settings.visible !== 'boolean') report(`"${layer.id}" does not say whether it is visible`)
  if (settings.opacity !== undefined && !isShare(settings.opacity)) report(`the opacity of "${layer.id}" must be between 0 and 1`)
  if (settings.subject !== undefined && !layer.subjects?.[settings.subject]) report(`"${layer.id}" has no subject "${settings.subject}"`)
}

function checkMode(mode, { layerById, basemaps, panels }, report) {
  if (!mode.selectable) {
    if (!mode.reasonKey) report('it cannot be selected and does not say why')
    if (Object.keys(mode.layers).length) report('it cannot be selected and still lists layers')
    return
  }
  for (const [name, layers] of [['', mode.layers], ...mode.presets.map((preset) => [`preset "${preset.id}": `, preset.layers])]) {
    for (const [id, settings] of Object.entries(layers)) {
      if (!layerById.has(id)) report(`${name}unknown layer "${id}"`)
      else if (name && !Object.hasOwn(mode.layers, id)) report(`${name}layer "${id}" is not in this mode`)
      else checkSettings(settings, layerById.get(id), (problem) => report(name + problem))
    }
  }
  checkIds(mode.presets, report)
  const order = mode.order ?? []
  checkIds(order.map((id) => ({ id })), (problem) => report(`in its order, ${problem}`))
  for (const id of [...order, ...mode.narrative.sourceLayerIds]) if (!layerById.has(id)) report(`unknown layer "${id}"`)
  if (!basemaps.some(({ id }) => id === mode.basemap)) report(`unknown basemap "${mode.basemap}"`)
  if (mode.terrain !== Boolean(mode.layers.hillshade?.visible)) report('hillshade and 3D terrain are one switch')
  for (const id of mode.panels) if (!panels.some((panel) => panel.id === id)) report(`unknown panel "${id}"`)
}

const KINDS = ['layer', 'group', 'mode', 'basemap', 'tool', 'panel']

/**
 * Every problem of a registry, as a list of sentences; an empty list means it can be used. It throws nothing: an entry
 * so broken that a check fails on it is a problem like any other. `catalog` is the list of the GIS catalog's layers,
 * `[{ layer_id, status }]`. Without it the catalog ids are not checked.
 */
export function validateRegistry(registry, { catalog } = {}) {
  const problems = []
  const check = (subject, run) => {
    const report = (problem) => problems.push(`${subject}: ${problem}`)
    try {
      run(report)
    } catch (error) {
      report(`cannot be checked (${error.message})`)
    }
  }
  check('registry', () => {
    for (const kind of KINDS) check(`${kind}s`, (report) => checkIds(registry[`${kind}s`], report))
    const context = {
      ...registry,
      layerById: new Map(registry.layers.map((layer) => [layer.id, layer])),
      statusById: catalog && new Map(catalog.map((entry) => [entry.layer_id, entry.status])),
      styleIds: new Set(),
    }
    for (const layer of registry.layers) check(`layer "${layer.id}"`, (report) => checkLayer(layer, context, report))
    for (const mode of registry.modes) check(`mode "${mode.id}"`, (report) => checkMode(mode, context, report))
    for (const { id, layerId, pickLayer } of registry.tools) {
      check(`tool "${id}"`, (report) => {
        if (layerId && !context.layerById.has(layerId)) report(`unknown layer "${layerId}"`)
        if (pickLayer && !context.styleIds.has(pickLayer)) report(`unknown style layer "${pickLayer}"`)
      })
    }
    for (const { id, dock } of registry.panels) {
      check(`panel "${id}"`, (report) => {
        if (!DOCKS.includes(dock)) report(`unknown dock "${dock}"`)
      })
    }
  })
  return problems
}
