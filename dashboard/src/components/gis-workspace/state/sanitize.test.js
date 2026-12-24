import { describe, expect, it } from 'vitest'
import { FIXTURE } from './registry.fixture.js'
import { LIMITS, PERSISTED_KEYS, persistedState, sanitize } from './sanitize.js'
import { createWorkspaceStore } from './workspaceStore.js'

const clean = (raw) => sanitize(raw, FIXTURE)
const START = clean(undefined).state
const DEPTH = 8 // the most levels that the server stores

const depthOf = (value) => (typeof value === 'object' && value !== null ? 1 + Math.max(0, ...Object.values(value).map(depthOf)) : 0)
const overview = (settings) => ({ overrides: { overview: { layers: settings } } })
const layersIn = (state) => state.overrides.overview?.layers

// Written by hand. What the store made has been through the same functions, so it cannot show what they lose.
const WRITTEN = {
  version: 1,
  mode: 'hydrology',
  overrides: {
    overview: {
      layers: {
        wells: {
          visible: true, opacity: 0, minzoom: 0, maxzoom: 24,
          filter: { classes: ['active', 'other'], text: 'San Juan', values: { status: ['active', null, 3, false], operator: ['AAA'] }, needsReview: true, criticalOnly: true },
          style: { color: '#aabbcc', size: 1.25, labels: true, cluster: true },
        },
        municipio_status: { subject: 'rainfall' },
        municipios: { visible: false },
      },
      order: { points: ['water_monitoring_sites', 'water_infrastructure', 'service_events', 'river_gauges', 'other_alerts', 'hazard_alerts', 'wells'] },
      basemap: 'satellite',
    },
    hydrology: { layers: { watersheds: { visible: false } }, isolated: { layerId: 'wells', visible: ['watersheds', 'wells'] } },
  },
  filters: { area: { type: 'watershed', id: '2101000301', name: 'Río Grande de Loíza' } },
  time: { hazard: { from: '2026-12-01', to: '2026-12-20T12:00:00-04:00' }, density: { from: '2026-01-01', to: null }, rainfall: '2026-09-18' },
  camera: { center: [-66.45, 18.2], zoom: 9.25, bearing: -30, pitch: 45 },
  panels: { layers: { dock: 'left' }, filters: { dock: 'right' }, analytics: { dock: 'right' }, inspector: { dock: 'bottom' }, timeline: { dock: 'bottom' } },
  docks: { left: { open: 'layers', size: 260 }, right: { open: 'filters', size: 560 }, bottom: { open: null, size: 480 } },
  rail: { collapsed: true },
  favourites: ['wells', 'barrios'],
  customGroups: [{ id: 'group-1', name: 'Mine', layers: ['wells', 'barrios'] }],
  presets: [{
    id: 'preset-1', name: 'Wells only', mode: 'hydrology', layers: { wells: { visible: true, opacity: 0.25 }, barrios: { visible: false } },
    order: { lines: ['barrios', 'watersheds', 'municipios'] }, basemap: 'local',
  }],
  views: [{
    id: 'view-1', name: 'My view', mode: 'overview', layers: { barrios: { visible: true, opacity: 1 } }, order: null, basemap: 'osm', savedAt: '2026-12-23T18:00:00.000Z',
    camera: { center: [-66, 18], zoom: 12, bearing: 0, pitch: 0 }, filters: { area: { type: 'municipio', id: 'Ponce', name: 'Ponce' } },
    time: { hazard: { from: null, to: '2026-12-20' }, density: null, rainfall: null },
  }],
}

// A full state with something in every part, as a person could have made it.
function usedState() {
  const store = createWorkspaceStore({ registry: FIXTURE, now: () => Date.parse('2026-12-23T18:00:00Z') })
  const { actions } = store
  actions.setLayerOpacity('river_gauges', 0.5)
  actions.setLayerFilter('water_infrastructure', { classes: ['reservoir'], text: 'San Juan', values: { status: ['active', null, 3, false] }, needsReview: true })
  actions.setLayerStyle('wells', { color: '#AABBCC', size: 1.25, labels: true })
  actions.setZoomRange('barrios', { minzoom: 8, maxzoom: 14 })
  actions.moveLayer('wells', 'top')
  actions.setBasemap('satellite')
  actions.setMode('hydrology')
  actions.setSubject('municipio_status', 'drought')
  actions.isolateLayer('wells')
  actions.setAreaFilter({ type: 'municipio', id: 'Mayagüez', name: 'Mayagüez' })
  actions.setTime('hazard', { from: '2026-12-01', to: '2026-12-20T12:00:00-04:00' })
  actions.setTime('density', { from: '2026-01-01', to: null })
  actions.setTime('rainfall', '2026-09-18')
  actions.setCamera({ center: [-66.45, 18.2], zoom: 9.25, bearing: -30, pitch: 45 })
  actions.movePanel('filters', 'right')
  actions.openPanel('filters')
  actions.openPanel('layers')
  actions.resizeDock('left', 400)
  actions.setRailCollapsed(true)
  actions.toggleFavourite('wells')
  actions.addGroup({ name: 'Mine', layers: ['wells', 'barrios'] })
  actions.savePreset('Wells only')
  actions.saveView('My view')
  return persistedState(store.getState())
}

describe('a valid state', () => {
  it('that somebody wrote loses nothing', () => {
    expect(clean(WRITTEN)).toStrictEqual({ state: WRITTEN, dropped: [] })
  })

  it('may go to the very edge', () => {
    for (const camera of [{ center: [180, 90], zoom: 24, bearing: 360, pitch: 85 }, { center: [-180, -90], zoom: 0, bearing: -360, pitch: 0 }]) {
      expect(clean({ camera })).toEqual({ state: { ...START, camera }, dropped: [] })
    }
    for (const size of [0.5, 2]) expect(layersIn(clean(overview({ wells: { style: { size } } })).state)).toEqual({ wells: { style: { size } } })
  })

  it('passes unchanged, also through JSON', () => {
    const state = usedState()
    expect(Object.keys(state)).toEqual(PERSISTED_KEYS)
    expect(clean(state)).toEqual({ state, dropped: [] })
    expect(clean(JSON.parse(JSON.stringify(state)))).toEqual({ state, dropped: [] })
  })

  it('is complete when only a part is given', () => {
    const { state, dropped } = clean({ mode: 'hazards' })
    expect(dropped).toEqual([])
    expect(state).toEqual({ ...START, mode: 'hazards' })
  })

  it('starts with every panel in its dock, all docks closed and nothing saved', () => {
    expect(START).toEqual({
      version: 1,
      mode: 'overview',
      overrides: {},
      filters: { area: null },
      time: { hazard: null, density: null, rainfall: null },
      camera: null,
      panels: { layers: { dock: 'left' }, filters: { dock: 'left' }, analytics: { dock: 'right' }, inspector: { dock: 'right' }, timeline: { dock: 'bottom' } },
      docks: { left: { open: null, size: 320 }, right: { open: null, size: 320 }, bottom: { open: null, size: 260 } },
      rail: { collapsed: false },
      favourites: [],
      customGroups: [],
      presets: [],
      views: [],
    })
  })
})

describe('what is left out and named', () => {
  it('a state that is none, or of another version', () => {
    for (const raw of [null, undefined]) expect(clean(raw)).toEqual({ state: START, dropped: [] })
    for (const raw of ['text', 5, true, [], [{ mode: 'hazards' }], () => {}]) expect(clean(raw)).toEqual({ state: START, dropped: ['state'] })
    for (const version of [0, 2, '1', null, NaN]) expect(clean({ version, mode: 'hazards' })).toEqual({ state: START, dropped: ['version'] })
  })

  it('unknown parts, modes, layers and panels', () => {
    const { state, dropped } = clean({
      theme: 'dark',
      mode: 'atlantis',
      overrides: { atlantis: { layers: {} }, land_use: { layers: {} }, overview: { layers: { cave_karst: { visible: true }, wells: { visible: true } } } },
      panels: { minimap: { dock: 'left' }, layers: { dock: 'top' }, filters: { dock: 'bottom' } },
      favourites: ['wells', 'cave_karst', 'wells'],
    })
    expect(state).toEqual({
      ...START, ...overview({ wells: { visible: true } }), panels: { ...START.panels, filters: { dock: 'bottom' } }, favourites: ['wells'],
    })
    expect(dropped.sort()).toEqual([
      'favourites.cave_karst', 'mode', 'overrides.atlantis', 'overrides.land_use', 'overrides.overview.layers.cave_karst', 'panels.layers', 'panels.minimap', 'theme',
    ])
  })

  it('names that every object has', () => {
    const raw = JSON.parse(`{
      "mode": "constructor",
      "overrides": { "__proto__": { "layers": { "wells": { "visible": true } } }, "toString": {},
        "overview": { "layers": { "__proto__": { "visible": true }, "constructor": { "visible": true },
          "wells": { "style": { "__proto__": { "color": "#000000" }, "constructor": 1 }, "filter": { "values": { "__proto__": ["x"] } } },
          "municipio_status": { "subject": "constructor" } }, "order": { "__proto__": ["wells"], "constructor": ["wells"] }, "basemap": "toString" } },
      "panels": { "__proto__": { "dock": "left" }, "valueOf": { "dock": "left" } },
      "docks": { "left": { "open": "constructor" }, "__proto__": { "left": { "open": "layers" } } },
      "favourites": ["__proto__", "constructor"], "presets": [{ "id": "a", "name": "A", "mode": "__proto__", "layers": {} }]
    }`)
    const { state, dropped } = clean(raw)
    expect(state).toEqual(START)
    expect(dropped.length).toBeGreaterThan(10)
    expect({}.color).toBeUndefined()
    expect({}.visible).toBeUndefined()
  })

  it('settings that cannot be right, one by one', () => {
    const wrong = {
      visible: ['true', 1, null],
      opacity: [-0.1, 1.1, NaN, Infinity, '0.5', null, {}],
      filter: ['x', 5, [], true],
      subject: ['drought', 5, {}, 'length'],
      minzoom: [-1, 23, 'a', null],
      maxzoom: [25, 4, NaN, null],
    }
    for (const [key, values] of Object.entries(wrong)) {
      for (const value of values) {
        const { state, dropped } = clean(overview({ wells: { [key]: value, style: { labels: true } } }))
        expect(layersIn(state), `${key} ${String(value)}`).toEqual({ wells: { style: { labels: true } } })
        if (value !== null || !key.endsWith('zoom')) expect(dropped, `${key} ${String(value)}`).toEqual([`overrides.overview.layers.wells.${key}`])
      }
    }
  })

  it('lists that are none, values that match nothing, and an unknown basemap', () => {
    const filter = { classes: 'active', values: { operator: 5, 'bad name': ['x'], status: [{}], city: [] } }
    const { state, dropped } = clean({ favourites: 5, ...overview({ wells: { visible: true, filter } }), presets: null })
    expect(state).toEqual({ ...START, ...overview({ wells: { visible: true } }) })
    const wells = 'overrides.overview.layers.wells.filter'
    expect(dropped.sort()).toEqual([
      'favourites', `${wells}.classes`, `${wells}.values.bad name`, `${wells}.values.operator`, `${wells}.values.status`,
    ])
    expect(clean({ overrides: { overview: { basemap: 'moon' } } })).toStrictEqual({ state: START, dropped: ['overrides.overview.basemap'] })
    // What is undefined was not given.
    expect(clean(overview({ wells: { opacity: undefined, style: { size: undefined } } }))).toStrictEqual({ state: START, dropped: [] })
  })

  it('more saved things than are kept', () => {
    const groups = (count) => Array.from({ length: count }, (_, number) => ({ id: `group-${number}`, name: 'Mine', layers: [] }))
    expect(clean({ customGroups: groups(LIMITS.saved) }).dropped).toEqual([])
    const { state, dropped } = clean({ customGroups: groups(LIMITS.saved + 1) })
    expect(state.customGroups).toHaveLength(LIMITS.saved)
    expect(dropped).toEqual([`customGroups.${LIMITS.saved}+`])
  })

  it('names at most 50 things, each in at most 120 letters', () => {
    const { dropped } = clean({ favourites: Array.from({ length: 200 }, (_, number) => `${number} ${'x'.repeat(500)}`) })
    expect(dropped).toHaveLength(LIMITS.dropped)
    for (const path of dropped) expect(path).toHaveLength(LIMITS.text)
  })

  it('styles that a layer does not offer or that cannot be right', () => {
    const { state, dropped } = clean(overview({
      wells: { style: { color: 'red', size: 3, labels: 'yes', cluster: true, glow: 1 } },
      relief: { opacity: 0.4, style: { color: '#123456', size: 1.5 } },
    }))
    expect(layersIn(state)).toEqual({ wells: { style: { cluster: true } }, relief: { style: { size: 1.5 } } })
    expect(dropped.sort()).toEqual([
      'overrides.overview.layers.relief.opacity', 'overrides.overview.layers.relief.style.color', 'overrides.overview.layers.wells.style.color',
      'overrides.overview.layers.wells.style.glow', 'overrides.overview.layers.wells.style.labels', 'overrides.overview.layers.wells.style.size',
    ])
  })

  it('both ends of a zoom range that leaves nothing between them', () => {
    expect(layersIn(clean(overview({ wells: { minzoom: 12, maxzoom: 12 } })).state)).toBeUndefined()
    expect(layersIn(clean(overview({ wells: { minzoom: 12, maxzoom: 9 } })).state)).toBeUndefined()
    expect(layersIn(clean(overview({ wells: { minzoom: 9, maxzoom: 12 } })).state)).toEqual({ wells: { minzoom: 9, maxzoom: 12 } })
    // Without its impossible end, 23 stands against the 22 of the registry.
    expect(clean(overview({ wells: { minzoom: 23, maxzoom: 30 } })).dropped).toEqual(['overrides.overview.layers.wells.minzoom', 'overrides.overview.layers.wells.maxzoom'])
    expect(layersIn(clean(overview({ wells: { minzoom: 9, maxzoom: 30 } })).state)).toEqual({ wells: { minzoom: 9 } })
  })

  it('cameras, windows, days and areas that cannot be right', () => {
    const place = { center: [-66, 18], zoom: 9, bearing: 0, pitch: 0 }
    for (const camera of [
      5, 'x', {}, [], { ...place, center: null }, { ...place, center: [Infinity, 18] }, { ...place, center: ['200', 18] }, { ...place, center: [-66, 90.5] }, { ...place, center: [-66, -90.5] }, { ...place, center: [-66, NaN] }, { ...place, center: ['-66', 18] },
      { ...place, zoom: 25 }, { ...place, zoom: undefined }, { ...place, bearing: 361 }, { ...place, bearing: -361 }, { ...place, pitch: 86 }, { ...place, pitch: -1 }, { ...place, center: { lng: -66, lat: 18 } },
    ]) {
      expect(clean({ camera }), JSON.stringify(camera)).toEqual({ state: START, dropped: ['camera'] })
    }
    expect(clean({ camera: { center: [-66, -0], zoom: 9 } }).state.camera).toEqual({ center: [-66, 0], zoom: 9, bearing: 0, pitch: 0 })
    for (const hazard of [5, 'x', {}, { from: null }, { from: 'soon', to: '2026-01-01' }, { from: 5, to: null }]) {
      expect(clean({ time: { hazard } }), JSON.stringify(hazard)).toEqual({ state: START, dropped: ['time.hazard'] })
    }
    for (const rainfall of [5, '2026-02-30', '2026-01-01T00:00:00Z', ['2026-01-01']]) {
      expect(clean({ time: { rainfall } }), JSON.stringify(rainfall)).toEqual({ state: START, dropped: ['time.rainfall'] })
    }
    for (const area of [5, 'x', {}, { type: 'barrio', id: 'x' }, { type: 'municipio', id: '' }, { type: 'municipio', id: '  ', name: 'Ponce' }, { type: 'municipio', id: 5 }, { type: 'municipio', id: 'x'.repeat(LIMITS.text + 1) }]) {
      expect(clean({ filters: { area } }), JSON.stringify(area)).toEqual({ state: START, dropped: ['filters.area'] })
    }
  })

  it('docks with a size out of bounds or with a panel that belongs elsewhere', () => {
    const { state, dropped } = clean({
      docks: { left: { open: 'analytics', size: 100 }, right: { open: 'analytics', size: 560 }, bottom: 'x' }, rail: 'x',
    })
    expect(state.docks).toEqual({ left: { open: null, size: 320 }, right: { open: 'analytics', size: 560 }, bottom: { open: null, size: 260 } })
    expect(dropped.sort()).toEqual(['docks.bottom', 'docks.left.open', 'docks.left.size', 'rail'])
  })

  it('saved things without a name or an id of their own, or for a mode that is gone', () => {
    const good = { id: 'preset-1', name: 'Good', mode: 'overview', layers: {}, order: null, basemap: 'osm' }
    const { state, dropped } = clean({
      presets: [good, null, 'x', { ...good, id: 'preset-2', name: ' ' }, { ...good }, { ...good, id: 'a b' }, { ...good, id: 5 }, { ...good, id: 'old', mode: 'gone' }],
      views: { 0: good },
      customGroups: [{ id: 'group-1', name: 'Mine', layers: ['wells', 'gone'] }],
    })
    expect(state.presets).toEqual([good])
    expect(state.views).toEqual([])
    expect(state.customGroups).toEqual([{ id: 'group-1', name: 'Mine', layers: ['wells'] }])
    expect(dropped).toEqual(['customGroups.group-1.layers.gone', ...[1, 2, 3, 4, 5, 6, 7].map((place) => `presets.${place}`), 'views'])
  })
})

describe('the normal form', () => {
  it('writes a colour in small letters, and keeps "the colours of the classes" where the mode has one colour', () => {
    const red = { ...FIXTURE, modes: FIXTURE.modes.map((mode) => (mode.id === 'overview' ? { ...mode, layers: { ...mode.layers, wells: { style: { color: '#ff0000' } } } } : mode)) }
    const colorOf = (color) => sanitize(overview({ wells: { style: { color } } }), red).state.overrides.overview?.layers.wells.style
    expect(colorOf('#AABBCC')).toEqual({ color: '#aabbcc' })
    expect(colorOf(null)).toEqual({ color: null })
    expect(colorOf('#FF0000')).toBeUndefined()
  })

  it('takes a window without an end for "every date"', () => {
    const time = { hazard: { from: null, to: null }, density: null, rainfall: null }
    expect(clean({ time })).toStrictEqual({ state: { ...START, time }, dropped: [] })
  })

  it('counts a longitude on around the world', () => {
    const lonOf = (lon) => clean({ camera: { center: [lon, 18], zoom: 9 } }).state.camera.center[0]
    expect(lonOf(293.6)).toBeCloseTo(-66.4, 9)
    expect(lonOf(-181)).toBe(179)
    expect(lonOf(-66.4)).toBe(-66.4)
  })

  it('writes when a view was saved in one way, and invents no time', () => {
    const savedAt = (written) => clean({ views: [{ ...WRITTEN.views[0], savedAt: written }] }).state.views[0].savedAt
    expect(savedAt('2026-12-23T14:00:00-04:00')).toBe('2026-12-23T18:00:00.000Z')
    for (const written of ['2026-12-23', 'yesterday', null, undefined]) expect(savedAt(written)).toBeNull()
  })

  it('keeps no setting that says what the mode says anyway', () => {
    const { state, dropped } = clean({
      overrides: {
        overview: { layers: { municipios: { visible: true, opacity: 1, filter: null, style: { size: 1 } }, wells: {} }, order: {}, basemap: 'osm' },
        hydrology: { layers: { wells: { filter: { classes: ['active'] }, opacity: 0.4 } }, basemap: 'satellite' },
      },
    })
    expect(state.overrides).toStrictEqual({})
    expect(dropped).toEqual([])
  })

  it('knows "no filter" from "the filter of the mode"', () => {
    const wells = (filter) => clean({ overrides: { hydrology: { layers: { wells: { filter } } } } }).state.overrides
    expect(wells(null)).toEqual({ hydrology: { layers: { wells: { filter: null } } } })
    expect(wells({ classes: [], text: '  ', values: { status: [] }, needsReview: false })).toEqual(wells(null))
    expect(wells(undefined)).toEqual({})
    expect(wells('nonsense')).toEqual({}) // unreadable, so the mode's own stays
  })

  it('keeps a text as it is being typed and a value whole or not at all', () => {
    const filterOf = (filter) => layersIn(clean(overview({ wells: { filter } })).state)?.wells.filter
    expect(filterOf({ text: 'San ' })).toEqual({ text: 'San ' })
    expect(filterOf({ text: 'x'.repeat(500) }).text).toHaveLength(LIMITS.text)
    expect(filterOf({ values: { status: ['x'.repeat(500), ' a ', '', null, 'a'] } })).toEqual({ values: { status: [' a ', null, 'a'] } })
    expect(filterOf({ values: { status: [NaN, {}, undefined, 0] } })).toEqual({ values: { status: [0] } })
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, field) => [`field${field}`, Array.from({ length: 300 }, (_unused, value) => value)]))
    const kept = Object.values(filterOf({ values: many }).values)
    expect(kept.map((values) => values.length)).toEqual(Array(LIMITS.fields).fill(LIMITS.values))
  })

  it('cuts a name between letters and keeps no half letter', () => {
    const nameOf = (name) => clean({ customGroups: [{ id: 'g', name, layers: [] }] }).state.customGroups[0]?.name
    expect(nameOf('  Río Piedras  ')).toBe('Río Piedras')
    expect(nameOf('💧'.repeat(200))).toBe('💧'.repeat(LIMITS.name))
    expect(nameOf('a\ud83d')).toBe('a')
    expect(nameOf('\ud83d')).toBeUndefined()
  })

  it('completes an order and leaves it out when it is the usual one', () => {
    const orderOf = (order) => clean({ overrides: { overview: { order } } }).state.overrides.overview?.order
    expect(orderOf({ lines: ['barrios', 'watersheds'] })).toEqual({ lines: ['barrios', 'watersheds', 'municipios'] })
    expect(orderOf({ lines: ['watersheds', 'municipios', 'barrios'], points: [] })).toBeUndefined()
    expect(orderOf({ lines: ['wells', 'gone'] })).toBeUndefined() // neither belongs to the band
  })

  it('puts the ends of a window in order', () => {
    const { state } = clean({ time: { hazard: { from: ' 2026-12-31', to: '2026-12-01 ', extra: 1 }, density: { from: '2026-12-01', to: '2026-12-01' } } })
    expect(state.time.hazard).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(state.time.density).toEqual({ from: '2026-12-01', to: '2026-12-01' })
  })

  it('remembers an isolated layer only while it is alone', () => {
    const isolated = { layerId: 'wells', visible: ['municipios', 'gone'] }
    const alone = Object.fromEntries(FIXTURE.layers.map(({ id }) => [id, { visible: id === 'wells' }]))
    const kept = clean({ overrides: { overview: { layers: alone, isolated } } }).state.overrides.overview
    expect(kept.isolated).toEqual({ layerId: 'wells', visible: ['municipios'] })
    const more = { ...alone, barrios: { visible: true } }
    for (const layerId of ['wells', 'barrios', 'relief']) { // on the map, in front of it in the list, and hidden
      expect(clean({ overrides: { overview: { layers: more, isolated: { ...isolated, layerId } } } }).state.overrides.overview.isolated, layerId).toBeUndefined()
    }
    expect(clean({ overrides: { overview: { layers: alone, isolated: { ...isolated, layerId: 'barrios' } } } }).state.overrides.overview.isolated).toBeUndefined()
  })
})

// ── Anything at all ──

// A small generator with a seed, so that a failure can be repeated.
function randomFrom(seed) {
  let value = seed
  return () => {
    value = (value + 0x6d2b79f5) | 0
    let mixed = Math.imul(value ^ (value >>> 15), 1 | value)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

const WORDS = [
  ...PERSISTED_KEYS, 'overview', 'hydrology', 'land_use', 'layers', 'wells', 'municipios', 'municipio_status', 'order', 'points', 'basemap', 'satellite',
  'isolated', 'layerId', 'visible', 'opacity', 'filter', 'classes', 'text', 'values', 'subject', 'drought', 'style', 'color', 'size', 'minzoom', 'left',
  'right', 'open', 'dock', 'hazard', 'from', 'to', '2026-12-23', 'area', 'type', 'municipio', 'id', 'name', 'center', 'zoom', 'constructor', '__proto__', '',
]

function anything(random, depth) {
  const pick = (list) => list[Math.floor(random() * list.length)]
  if (depth === 0 || random() < 0.35) {
    return pick([null, undefined, true, false, 0, 1, -1, 0.5, 9, 1e308, NaN, Infinity, 'text', '#ffffff', '\ud800', pick(WORDS), pick(WORDS), Symbol('s'), 10n, () => {}])
  }
  const parts = Array.from({ length: Math.floor(random() * 7) }, () => anything(random, depth - 1))
  if (random() < 0.3) return parts
  return Object.fromEntries(parts.map((part) => [pick(WORDS), part]))
}

describe('anything at all', () => {
  const check = (raw) => {
    const { state, dropped } = clean(raw)
    expect(Object.keys(state)).toEqual(PERSISTED_KEYS)
    expect(depthOf(state)).toBeLessThanOrEqual(DEPTH)
    expect(dropped.length).toBeLessThanOrEqual(LIMITS.dropped)
    for (const path of dropped) expect(path.length).toBeLessThanOrEqual(LIMITS.text)
    // Valid, and nothing left to clean: a second pass changes nothing.
    expect(clean(JSON.parse(JSON.stringify(state)))).toEqual({ state, dropped: [] })
    return state
  }

  // A copy in which any part, small or large, may be replaced by anything.
  const damage = (random, value) => {
    if (random() < 0.03) return anything(random, 4)
    if (typeof value !== 'object' || value === null) return value
    if (Array.isArray(value)) return value.map((part) => damage(random, part))
    return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, damage(random, part)]))
  }

  it('never throws and always gives a valid state', () => {
    const random = randomFrom(20261223)
    for (let round = 0; round < 1000; round += 1) check(anything(random, 6))
    for (let round = 0; round < 500; round += 1) {
      check(Object.fromEntries(PERSISTED_KEYS.slice(1).map((key) => [key, anything(random, 5)])))
    }
  })

  it('keeps the sound parts of a damaged state', () => {
    const random = randomFrom(7)
    const used = usedState()
    const kept = { whole: 0, parts: 0 }
    for (let round = 0; round < 1000; round += 1) {
      const state = check({ ...damage(random, used), version: 1 })
      for (const key of PERSISTED_KEYS.slice(1)) {
        kept.parts += 1
        if (JSON.stringify(state[key]) === JSON.stringify(used[key])) kept.whole += 1
      }
    }
    // Most parts are whole in most rounds, and some are not: the damage is real, and it stays where it is.
    expect(kept.whole / kept.parts).toBeGreaterThan(0.5)
    expect(kept.whole / kept.parts).toBeLessThan(0.95)
  })

  it('stands very deep, very long, cyclic and unreadable input', () => {
    let deep = {}
    for (let level = 0; level < 100_000; level += 1) deep = { layers: deep, wells: deep }
    check({ overrides: { overview: deep }, views: [deep], camera: deep, favourites: deep })

    const cycle = { mode: 'hazards' }
    cycle.overrides = { overview: cycle, layers: cycle }
    expect(check(cycle).mode).toBe('hazards')

    const view = (id) => ({ id: `view-${id}`, name: 'v'.repeat(10_000), mode: 'overview', layers: { wells: { filter: { values: { a: Array(10_000).fill('x') } } } } })
    const long = check({
      favourites: Array(1_000_000).fill('wells'),
      views: Array.from({ length: 5000 }, (_, id) => view(id)),
      overrides: { overview: { layers: { wells: { filter: { text: 'x'.repeat(5_000_000), classes: Array(100_000).fill('active') } } } } },
      ...Object.fromEntries(Array.from({ length: 10_000 }, (_, id) => [`key${id}`, id])),
    })
    expect(long.views).toHaveLength(LIMITS.saved)
    expect(JSON.stringify(long).length).toBeLessThan(20_000)

    const refuses = () => { throw new Error('no') }
    const locked = Object.defineProperties({ mode: 'hazards' }, { views: { get: refuses, enumerable: true }, camera: { get: refuses, enumerable: true } })
    expect(clean(locked)).toEqual({ state: { ...START, mode: 'hazards' }, dropped: ['camera', 'views'] })
    const closed = new Proxy({}, { get: refuses, ownKeys: refuses, has: refuses, getPrototypeOf: refuses })
    expect(clean(closed).state).toEqual(START)
    // Text conversion fails for these two.
    expect(clean({ favourites: [Object.create(null), { toString: 1 }, 'wells'], mode: Object.create(null) }).state.favourites).toEqual(['wells'])
  })
})
