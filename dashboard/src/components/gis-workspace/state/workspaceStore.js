// The one owner of what a person arranged on the map (build contract, section 4). Plain data and pure actions: no
// network, no page, no map. Each change makes a new frozen snapshot, in which every part that says the same as before
// is the same object as before.
import { SIZE_RANGE } from '../registry/layers.js'
import { freeze, share } from './immutable.js'
import { bandOrder, registryIndex, selectorsFor } from './layerSettings.js'
import {
  DOCKS, DOCK_SIZES, LIMITS, PERSISTED_KEYS, cleanArea, cleanCamera, cleanDay, cleanOverride, cleanSettings, cleanView, cleanWindow,
  sanitize,
} from './sanitize.js'

export { DOCKS, DOCK_SIZES, LIMITS, PERSISTED_KEYS, persistedState, sanitize } from './sanitize.js'

export const LAYER_STATES = ['idle', 'loading', 'ready', 'empty', 'unavailable', 'error']

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const ignore = () => {}

/**
 * True when two cameras show the same view. The map reports its camera after every move and after every change of its
 * box, and what it reports can differ in the last digits from what it was given.
 */
export function sameCamera(a, b) {
  if (!a || !b) return a === b
  const near = (one, other, limit) => Math.abs(one - other) <= limit
  const turn = Math.abs(a.bearing - b.bearing) % 360
  return near(a.center[0], b.center[0], 1e-7) && near(a.center[1], b.center[1], 1e-7) && near(a.zoom, b.zoom, 1e-4)
    && Math.min(turn, 360 - turn) <= 0.01 && near(a.pitch, b.pitch, 0.01)
}

// Lists of things a person saved, and how the ids in them begin.
const SAVED = { customGroups: 'group', presets: 'preset', views: 'view' }

function freeId(list, prefix) {
  let number = list.length + 1
  while (list.some(({ id }) => id === `${prefix}-${number}`)) number += 1
  return `${prefix}-${number}`
}

/**
 * `{ getState, subscribe, actions, select }` and three things for saving. `getRevision()` counts the changes a person
 * made to what is saved. `quietly(run)` runs actions that are not such changes: the opening camera, a link that opens
 * the page. `complete(raw)`: see there. `initial` is a saved state or a part of one; `now()` gives the time in ms.
 */
export function createWorkspaceStore({ registry, initial, now = Date.now }) {
  const index = registryIndex(registry)
  const select = selectorsFor(registry)
  const listeners = new Set()
  let revision = 0
  let quiet = 0
  let state = freeze({ ...sanitize(initial, registry).state, selection: null, group: null, mapOnly: false, statuses: {} })

  // A class of one subject means nothing for another, whatever changed the subject: a person, a mode, a preset.
  function groupAfter(next) {
    const layerId = next.group?.layerId
    const lost = next.group !== null && next.group === state.group
      && select.layer(next, layerId).subject !== select.layer(state, layerId).subject
    return lost ? null : next.group
  }

  function commit(change) {
    const wanted = { ...state, ...change }
    const next = share(state, { ...wanted, group: groupAfter(wanted) })
    if (next === state) return
    if (quiet === 0 && PERSISTED_KEYS.some((key) => next[key] !== state[key])) revision += 1
    state = freeze(next)
    for (const listener of [...listeners]) listener()
  }

  function quietly(run) {
    quiet += 1
    try {
      return run()
    } finally {
      quiet -= 1
    }
  }

  const timestamp = () => new Date(now()).toISOString()

  // ── Layers of the current mode ──

  const ownSettings = () => state.overrides[state.mode] ?? { layers: {} }

  // What equals the mode's declaration and what the registry does not know is taken out on the way, so an override is
  // always a difference.
  function overridesWith(modeId, override) {
    const { [modeId]: _old, ...others } = state.overrides
    const kept = override && cleanOverride(index, modeId, override, ignore)
    return kept ? { ...others, [modeId]: kept } : others
  }

  const changeMode = (change) => commit({ overrides: overridesWith(state.mode, { ...ownSettings(), ...change }) })

  function changeLayers(ids, settings) {
    const own = ownSettings().layers
    changeMode({ layers: { ...own, ...Object.fromEntries(ids.map((id) => [id, { ...own[id], ...settings }])) } })
  }

  const visibleIds = () => select.layers(state).filter((layer) => layer.visible).map((layer) => layer.id)

  // What the map shows: every visible layer, and every other one a person changed, with what differs from the mode.
  function picture() {
    const own = ownSettings()
    const listed = select.layers(state).filter((layer) => layer.visible || layer.overridden)
    return {
      mode: state.mode,
      layers: Object.fromEntries(listed.map(({ id, visible }) => [id, { ...own.layers[id], visible }])),
      order: own.order ?? null,
      basemap: select.basemap(state),
    }
  }

  // ── Saved things and docks ──

  // Adds an entry, or changes the one with its id. Returns the id, or null when nothing was done: the gate that reads a
  // saved file decides here too, so an entry needs a name, and there is a limit to how many are kept.
  function put(key, entry) {
    const list = state[key]
    const id = entry?.id ?? freeId(list, SAVED[key])
    const isKnown = list.some((old) => old.id === id)
    const next = isKnown ? list.map((old) => (old.id === id ? { ...old, ...entry } : old)) : [...list, { ...entry, id }]
    const kept = sanitize({ [key]: next }, registry).state[key]
    if (kept.length < next.length) return null
    commit({ [key]: kept })
    return id
  }

  const remove = (key, id) => commit({ [key]: state[key].filter((entry) => entry.id !== id) })

  const setDock = (dock, change) => commit({ docks: { ...state.docks, [dock]: { ...state.docks[dock], ...change } } })

  // In the setters below `undefined` gives a setting back to the mode, and a value that cannot be right changes nothing.
  const actions = {
    /** Camera, selection and what was changed in other modes stay. */
    setMode(modeId) {
      if (index.modes.has(modeId)) commit({ mode: modeId })
    },

    setLayerVisible(layerId, visible) {
      if (visible === undefined || typeof visible === 'boolean') changeLayers([layerId], { visible })
    },

    setLayerOpacity(layerId, opacity) {
      if (opacity === undefined) changeLayers([layerId], { opacity })
      else if (Number.isFinite(opacity)) changeLayers([layerId], { opacity: Math.round(clamp(opacity, 0, 1) * 100) / 100 })
    },

    /** Null is "no filter", also in a mode that declares one. */
    setLayerFilter(layerId, filter) {
      if (filter === undefined || (typeof filter === 'object' && !Array.isArray(filter))) changeLayers([layerId], { filter })
    },

    setSubject(layerId, subject) {
      const layer = select.layer(state, layerId)
      if (!layer) return
      const next = subject ?? index.declared.get(state.mode).get(layerId).subject
      if (next === layer.subject || !Object.hasOwn(index.layers.get(layerId).subjects ?? {}, next)) return
      const { classes, ...rest } = layer.filter ?? {}
      changeLayers([layerId], { subject, ...(classes && { filter: rest }) })
    },

    /** `{ minzoom?, maxzoom? }`; without an argument the range is the registry's again. */
    setZoomRange(layerId, range) {
      const layer = select.layer(state, layerId)
      if (!layer) return
      if (!range) {
        changeLayers([layerId], { minzoom: undefined, maxzoom: undefined })
        return
      }
      const ends = [range.minzoom ?? layer.minzoom, range.maxzoom ?? layer.maxzoom]
      if (!ends.every(Number.isFinite)) return
      const [minzoom, maxzoom] = ends.map((end) => clamp(end, 0, 24)).sort((a, b) => a - b)
      if (minzoom < maxzoom) changeLayers([layerId], { minzoom, maxzoom })
    },

    /** Changes the given ones of `{ color, size, labels, cluster }`; without an argument all are the mode's again. */
    setLayerStyle(layerId, style) {
      if (!index.layers.has(layerId)) return
      if (!style) {
        changeLayers([layerId], { style: undefined })
        return
      }
      const size = Number.isFinite(style.size) ? { size: clamp(style.size, SIZE_RANGE.min, SIZE_RANGE.max) } : {}
      const valid = cleanSettings(index, layerId, { style: { ...style, ...size } }, ignore).style
      const kept = Object.entries(ownSettings().layers[layerId]?.style ?? {})
        .filter(([key]) => !Object.hasOwn(style, key) || style[key] !== undefined)
      changeLayers([layerId], { style: { ...Object.fromEntries(kept), ...valid } })
    },

    /**
     * Moves a layer inside its band: 'up', 'down', 'top', 'bottom', or its new place counted from the bottom. One step
     * passes the next layer that is on the map, because passing a hidden one would look like nothing happened.
     */
    moveLayer(layerId, to) {
      const band = index.bands.get(layerId)
      if (!band) return
      const order = bandOrder(index, state, band)
      const at = order.indexOf(layerId)
      const isShown = (id) => select.layer(state, id).visible
      const places = {
        top: () => order.length,
        bottom: () => 0,
        up: () => order.findIndex((id, place) => place > at && isShown(id)),
        down: () => order.findLastIndex((id, place) => place < at && isShown(id)),
      }
      const place = Object.hasOwn(places, to) ? places[to]() : to
      if (!Number.isInteger(place) || place < 0) return
      const next = order.filter((id) => id !== layerId)
      next.splice(place, 0, layerId)
      changeMode({ order: { ...ownSettings().order, [band]: next } })
    },

    /** Shows one layer alone. Called again on the same layer it brings back what was visible before. */
    isolateLayer(layerId) {
      if (!index.layers.has(layerId)) return
      const { layers: own, isolated } = ownSettings()
      const before = isolated?.visible ?? visibleIds()
      const again = isolated?.layerId === layerId
      const shown = again ? before : [layerId]
      changeMode({
        layers: Object.fromEntries([...index.layers.keys()].map((id) => [id, { ...own[id], visible: shown.includes(id) }])),
        isolated: again ? undefined : { layerId, visible: before },
      })
    },

    /** Shows the given layers, or all that belong to the mode. */
    showAll(ids = Object.keys(index.modes.get(state.mode).layers)) {
      changeLayers(ids, { visible: true })
    },

    /** Hides the given layers, or all. */
    hideAll(ids = [...index.layers.keys()]) {
      changeLayers(ids, { visible: false })
    },

    /** Back to what the mode declares: all of it, or one layer alone, which keeps its place in the order. */
    resetMode(modeId = state.mode, layerId) {
      const own = state.overrides[modeId]
      const { [layerId]: _reset, ...layers } = own?.layers ?? {}
      commit({ overrides: overridesWith(modeId, layerId && own && { ...own, layers }) })
    },

    /** Back to the start in every mode. The camera, the mode, the selection and everything a person saved stay. */
    resetAll() {
      const { overrides, filters, time, panels, docks, rail } = sanitize(undefined, registry).state
      commit({ overrides, filters, time, panels, docks, rail })
    },

    setBasemap(basemapId) {
      if (basemapId === undefined || index.basemaps.includes(basemapId)) changeMode({ basemap: basemapId })
    },

    setTerrain(on) {
      actions.setLayerVisible(index.terrainLayer, on)
    },

    // ── What every layer obeys ──

    /** `{ type: 'watershed' | 'municipio', id, name }`, or null for everywhere. */
    setAreaFilter(area) {
      const clean = cleanArea(area, ignore)
      if (clean || area === null) commit({ filters: { area: clean } })
    },

    /**
     * `setTime('hazard' | 'density', { from, to } | null)`, `setTime('rainfall', 'YYYY-MM-DD' | null)`. Null is what the
     * mode shows by itself, `{ from: null, to: null }` every date.
     */
    setTime(which, value) {
      if (!Object.hasOwn(state.time, which)) return
      const clean = (which === 'rainfall' ? cleanDay : cleanWindow)(value, ignore)
      if (clean || value === null) commit({ time: { ...state.time, [which]: clean } })
    },

    /** `{ center: [lon, lat], zoom, bearing, pitch }`, as the map reports it. */
    setCamera(camera) {
      const clean = cleanCamera(camera, ignore)
      if ((clean || camera === null) && !sameCamera(state.camera, clean)) commit({ camera: clean })
    },

    // ── What a person looks at; none of this is saved ──

    /** One record, `{ layerId, recordType, recordId, featureId, lngLat }` (see selection.js), or null. */
    select(selection) {
      if (!selection) commit({ selection: null })
      else if (index.layers.has(selection.layerId)) {
        const { layerId, recordType = null, recordId = null, featureId = null, lngLat = null } = selection
        commit({ selection: { layerId, recordType, recordId, featureId, lngLat: lngLat && [...lngLat] } })
      }
    },

    /** A legend class or a chart bar, `{ layerId, field, value }`, or null. */
    selectGroup(group) {
      if (!group) commit({ group: null })
      else if (index.layers.has(group.layerId)) commit({ group: { layerId: group.layerId, field: group.field, value: group.value ?? null } })
    },

    clearSelection() {
      commit({ selection: null, group: null })
    },

    setMapOnly(on) {
      commit({ mapOnly: on === true })
    },

    /**
     * How a layer or a basemap is doing: a state, or `{ state, reason?, at? }`. The same news again changes nothing, so
     * it may be reported often.
     */
    setStatus(id, status) {
      const { state: value, reason, at } = typeof status === 'string' ? { state: status } : status ?? {}
      const before = state.statuses[id]
      if (!(index.layers.has(id) || index.basemaps.includes(id)) || !LAYER_STATES.includes(value)) return
      if (at === undefined && before?.state === value && before.reason === reason) return
      const next = { state: value, ...(reason !== undefined && { reason }), at: at ?? timestamp() }
      commit({ statuses: { ...state.statuses, [id]: next } })
    },

    // ── Panels ──

    /** Opens a panel in its dock, in place of the one that is open there. */
    openPanel(panelId) {
      if (index.panels.has(panelId)) setDock(state.panels[panelId].dock, { open: panelId })
    },

    closePanel(panelId) {
      const dock = DOCKS.find((name) => state.docks[name].open === panelId)
      if (dock) setDock(dock, { open: null })
    },

    /** An open panel stays open and takes the place of the one in the new dock. */
    movePanel(panelId, dock) {
      if (!index.panels.has(panelId) || !DOCKS.includes(dock)) return
      const from = state.panels[panelId].dock
      const docks = { ...state.docks }
      if (docks[from].open === panelId) {
        docks[from] = { ...docks[from], open: null }
        docks[dock] = { ...docks[dock], open: panelId }
      }
      commit({ panels: { ...state.panels, [panelId]: { dock } }, docks })
    },

    resizeDock(dock, size) {
      if (!DOCKS.includes(dock) || !Number.isFinite(size)) return
      setDock(dock, { size: Math.round(clamp(size, DOCK_SIZES[dock].min, DOCK_SIZES[dock].max)) })
    },

    setRailCollapsed(collapsed) {
      commit({ rail: { collapsed: collapsed === true } })
    },

    // ── What a person saved ──

    toggleFavourite(layerId) {
      if (!index.layers.has(layerId)) return
      const { favourites } = state
      commit({ favourites: favourites.includes(layerId) ? favourites.filter((id) => id !== layerId) : [...favourites, layerId] })
    },

    // The three below take an entry as well: with the `id` of one that is there they change what is given, such as its
    // name, and with another id they take back one that was removed. They return the id, or null.

    /** `{ name, layers }` */
    addGroup: (group) => put('customGroups', group),

    removeGroup: (groupId) => remove('customGroups', groupId),

    /** By name: keeps the layers, their settings and order, and the basemap of the current mode. */
    savePreset: (preset) => put('presets', typeof preset === 'string' ? { name: preset, ...picture() } : preset),

    /** One of the person's presets, or one the current mode offers. A layer it does not list is as the mode declares. */
    applyPreset(presetId) {
      const preset = [...state.presets, ...index.modes.get(state.mode).presets].find(({ id }) => id === presetId)
      if (!preset) return false
      const mode = preset.mode ?? state.mode
      // A preset of the mode names layers only: basemap and order stay as the person has them.
      commit({ mode, overrides: overridesWith(mode, { ...state.overrides[mode], isolated: undefined, ...preset }) })
      return true
    },

    removePreset: (presetId) => remove('presets', presetId),

    /** By name: keeps everything that decides what the map shows, so also the camera, the filters and the time. */
    saveView: (view) => put('views', typeof view === 'string' ? {
      name: view, ...picture(), savedAt: timestamp(), camera: state.camera, filters: state.filters, time: state.time,
    } : view),

    /**
     * Shows a saved view, by id, or a view that came with a link (urlState.js). A layer that the view does not list is
     * hidden. A view without layers only moves the camera or switches the mode. False when there is nothing to show.
     */
    applyView(target) {
      const view = typeof target === 'string'
        ? state.views.find(({ id }) => id === target)
        : target && cleanView(index, { mode: state.mode, ...target }, ignore)
      const arranged = typeof target === 'string' || target?.layers !== undefined
      if (!view || !(arranged || view.camera || target.mode)) return false
      const layers = Object.fromEntries([...index.layers.keys()].map((id) => [id, { visible: false, ...view.layers[id] }]))
      commit({
        mode: view.mode,
        ...(arranged && { overrides: overridesWith(view.mode, { ...view, layers }), filters: view.filters, time: view.time }),
        ...(view.camera && { camera: view.camera }),
      })
      return true
    },

    removeView: (viewId) => remove('views', viewId),

    /** Takes over a saved state. That is not a change a person made. Returns the paths of what had to be left out. */
    replace(raw) {
      const { state: saved, dropped } = sanitize(raw, registry)
      quietly(() => commit(saved))
      return dropped
    },
  }

  /**
   * For a saved state that arrives after the first change. What is on the screen stays; what a person had saved and how
   * they had arranged the other modes is added. Without it the next save would wipe that out.
   */
  function complete(raw) {
    const { state: saved, dropped } = sanitize(raw, registry)
    const joined = Object.entries(SAVED).map(([key, prefix]) => {
      const list = [...saved[key]]
      for (const entry of state[key]) {
        const taken = list.some(({ id }) => id === entry.id)
        list.push(taken ? { ...entry, id: freeId(list, prefix) } : entry)
      }
      return [key, list.slice(0, LIMITS.saved)]
    })
    quietly(() => commit({
      overrides: { ...saved.overrides, ...state.overrides },
      favourites: [...new Set([...saved.favourites, ...state.favourites])],
      ...Object.fromEntries(joined),
    }))
    return dropped
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    actions,
    select,
    getRevision: () => revision,
    quietly,
    complete,
  }
}
