// What each layer looks like right now: the registry's defaults, then what the mode declares, then what a person
// changed in that mode. The store, the links and the export ask here, so they cannot disagree.
import { BANDS } from '../host/drawOrder.js'
import { listClasses } from '../registry/classes.js'
import { freeze, share } from './immutable.js'

// ── What the store needs to know about a registry, worked out once ──

// The registry names a band for every style layer. A layer belongs to the one its body is drawn in: the shape that
// only catches clicks and the names beside it do not count.
function bandOf(layer) {
  const parts = layer.style({})
  return (parts.find(({ id, band }) => band !== 'labels' && !id.endsWith('-hit')) ?? parts[0]).band
}

/** The ids of all classes of a layer, those of every subject included. */
export function classIdsOf(layer) {
  const sets = [layer.classes, ...Object.values(layer.subjects ?? {}).map((subject) => subject.classes)]
  return new Set(sets.flatMap(listClasses).map(({ id }) => id))
}

function declaredSettings(layer, declaration = {}) {
  return freeze({
    visible: declaration.visible === true,
    opacity: declaration.opacity ?? layer.opacity,
    filter: structuredClone(declaration.filter ?? null),
    subject: declaration.subject ?? Object.keys(layer.subjects ?? {})[0] ?? null,
    minzoom: layer.minzoom,
    maxzoom: layer.maxzoom,
    style: { ...layer.defaults, ...declaration.style },
  })
}

/**
 * `wanted` in its own order; every id it does not name goes right above the one it follows in `ids`. So a layer that a
 * later version adds has a sensible place in an order that was saved before.
 */
export function arrange(ids, wanted) {
  const order = [...new Set(wanted)].filter((id) => ids.includes(id))
  const named = new Set(order)
  ids.forEach((id, index) => {
    // Nothing stands before the first one, and what is not found counts as -1: its place is 0.
    if (!named.has(id)) order.splice(order.indexOf(ids[index - 1]) + 1, 0, id)
  })
  return order
}

function buildIndex(registry) {
  const layers = new Map(registry.layers.map((layer) => [layer.id, layer]))
  // A mode that cannot be selected does not exist for the state: no click, key, link or stored value leads to it.
  const modes = new Map(registry.modes.filter((mode) => mode.selectable).map((mode) => [mode.id, mode]))
  const ids = [...layers.keys()]
  const bands = new Map(registry.layers.map((layer) => [layer.id, bandOf(layer)]))
  const inBand = (order, band) => order.filter((id) => bands.get(id) === band)
  return {
    layers,
    modes,
    bands,
    basemaps: registry.basemaps.map((basemap) => basemap.id),
    panels: new Map(registry.panels.map((panel) => [panel.id, panel])),
    classIds: new Map(registry.layers.map((layer) => [layer.id, classIdsOf(layer)])),
    terrainLayer: registry.layers.find((layer) => layer.kind === 'terrain')?.id ?? null,
    declared: new Map([...modes.values()].map((mode) => (
      [mode.id, new Map(registry.layers.map((layer) => [layer.id, declaredSettings(layer, mode.layers[layer.id])]))]
    ))),
    orders: new Map([...modes.values()].map((mode) => {
      const order = arrange(ids, mode.order ?? [])
      return [mode.id, new Map(BANDS.map((band) => [band, inBand(order, band)]))]
    })),
  }
}

const once = (build) => {
  const built = new WeakMap()
  return (registry) => {
    if (!built.has(registry)) built.set(registry, build(registry))
    return built.get(registry)
  }
}

export const registryIndex = once(buildIndex)

/** The layers of one band in a mode, bottom to top. */
export const bandOrder = (index, state, band) => (
  state.overrides[state.mode]?.order?.[band] ?? index.orders.get(state.mode).get(band)
)

// ── The settings in force ──

function buildSelectors(registry) {
  const index = registryIndex(registry)
  // Two answers may hold equal layers in different objects. Keeping the objects where that is easy spares readers work.
  const answers = new Map() // the last one per mode
  let latest = null // the last one of all, so that most layers keep their object when the mode changes

  function read(state) {
    const { mode } = state
    const override = state.overrides[mode]
    let answer = answers.get(mode)
    if (!answer || answer.override !== override) {
      const byId = new Map(BANDS.flatMap((band) => bandOrder(index, state, band)).map((id) => {
        const declared = index.declared.get(mode).get(id)
        const changed = override?.layers[id]
        return [id, freeze(share(latest?.byId.get(id), {
          id,
          band: index.bands.get(id),
          ...declared,
          ...changed,
          style: { ...declared.style, ...changed?.style },
          overridden: changed !== undefined,
        }))]
      }))
      answer = { override, byId, list: freeze(share(latest?.list, [...byId.values()])) }
      answers.set(mode, answer)
    }
    latest = answer
    return answer
  }

  return {
    /** Every layer in draw order, bottom to top, with the settings in force. */
    layers: (state) => read(state).list,
    layer: (state, id) => read(state).byId.get(id) ?? null,
    basemap: (state) => state.overrides[state.mode]?.basemap ?? index.modes.get(state.mode).basemap,
    /** Hillshade and 3D terrain are one switch: the terrain layer's visibility. */
    terrain: (state) => index.terrainLayer !== null && read(state).byId.get(index.terrainLayer).visible,
  }
}

export const selectorsFor = once(buildSelectors)
