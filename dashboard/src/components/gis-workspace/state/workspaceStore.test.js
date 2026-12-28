import { describe, expect, it } from 'vitest'
import { FIXTURE } from './registry.fixture.js'
import {
  DOCK_SIZES, LAYER_STATES, LIMITS, PERSISTED_KEYS, createWorkspaceStore, persistedState, sameCamera, sanitize,
} from './workspaceStore.js'

const NOW = Date.parse('2026-12-23T18:00:00Z')
const STAMP = '2026-12-23T18:00:00.000Z'
const CAMERA = { center: [-66.45, 18.2], zoom: 9.25, bearing: -30, pitch: 45 }
const SELECTION = { layerId: 'wells', recordType: 'hydro', recordId: 'W-1', featureId: 'W-1', lngLat: [-66.1, 18.1] }
const GROUP = { layerId: 'wells', field: 'class', value: 'active' }

function setUp(initial) {
  const store = createWorkspaceStore({ registry: FIXTURE, initial, now: () => NOW })
  const { actions, select } = store
  return {
    store,
    actions,
    state: store.getState,
    layer: (id) => select.layer(store.getState(), id),
    visible: () => select.layers(store.getState()).filter((layer) => layer.visible).map((layer) => layer.id),
    band: (name) => select.layers(store.getState()).filter((layer) => layer.band === name).map((layer) => layer.id),
    basemap: () => select.basemap(store.getState()),
    terrain: () => select.terrain(store.getState()),
    /** Runs something that must not change anything. */
    unchanged(run) {
      const before = store.getState()
      const answer = run()
      expect(store.getState()).toBe(before)
      return answer
    },
  }
}

const START_LAYERS = ['municipio_status', 'municipios', 'water_monitoring_sites', 'water_infrastructure', 'river_gauges']

describe('the store', () => {
  it('has exactly the actions of the contract', () => {
    expect(Object.keys(setUp().actions).sort()).toEqual([
      'setMode', 'setLayerVisible', 'setLayerOpacity', 'setLayerFilter', 'setSubject', 'setZoomRange', 'setLayerStyle', 'moveLayer',
      'isolateLayer', 'showAll', 'hideAll', 'resetMode', 'resetAll', 'setBasemap', 'setTerrain', 'setAreaFilter', 'setTime', 'setCamera', 'select',
      'selectGroup', 'clearSelection', 'openPanel', 'closePanel', 'movePanel', 'resizeDock', 'setRailCollapsed', 'toggleFavourite', 'addGroup',
      'removeGroup', 'savePreset', 'applyPreset', 'removePreset', 'saveView', 'applyView', 'removeView', 'setMapOnly', 'setStatus', 'replace',
    ].sort())
  })

  it('starts with the first mode, nothing selected and nothing known about any layer', () => {
    const { state, visible } = setUp()
    expect(state()).toMatchObject({ version: 1, mode: 'overview', overrides: {}, camera: null, selection: null, group: null, mapOnly: false, statuses: {} })
    expect(Object.keys(state()).sort()).toEqual([...PERSISTED_KEYS, 'selection', 'group', 'mapOnly', 'statuses'].sort())
    expect(visible()).toEqual(START_LAYERS)
  })

  it('starts from what was saved, and never with what is not saved', () => {
    const { state } = setUp({ mode: 'hydrology', camera: CAMERA, selection: SELECTION, group: GROUP, mapOnly: true, statuses: { wells: { state: 'ready' } } })
    expect(state()).toMatchObject({ mode: 'hydrology', camera: CAMERA, selection: null, group: null, mapOnly: false, statuses: {} })
  })

  it('saves everything but the selection, the group, map only and the statuses', () => {
    const { actions, state } = setUp()
    actions.select(SELECTION)
    actions.selectGroup(GROUP)
    actions.setMapOnly(true)
    actions.setStatus('wells', 'ready')
    expect(Object.keys(persistedState(state()))).toEqual(PERSISTED_KEYS)
    expect(PERSISTED_KEYS.filter((key) => ['selection', 'group', 'mapOnly', 'statuses'].includes(key))).toEqual([])
  })

  it('tells each listener once per change and never without one', () => {
    const { store, actions, state } = setUp()
    const heard = []
    const stop = store.subscribe(() => heard.push(state()))
    actions.setMode('hydrology')
    actions.setMode('hydrology')
    actions.setCamera(CAMERA)
    actions.setCamera({ ...CAMERA })
    expect(heard.map(({ mode, camera }) => [mode, camera?.zoom])).toEqual([['hydrology', undefined], ['hydrology', 9.25]])
    stop()
    actions.setMode('overview')
    expect(heard).toHaveLength(2)
  })

  it('lets a listener leave, or change the state again, while the others are told', () => {
    const { store, actions, state } = setUp()
    const heard = []
    const stop = store.subscribe(() => {
      heard.push('first')
      stop()
      if (state().mode === 'hydrology') actions.setMode('hazards')
    })
    store.subscribe(() => heard.push(`second ${state().mode}`))
    actions.setMode('hydrology')
    expect(heard[0]).toBe('first')
    expect(heard.at(-1)).toBe('second hazards')
    expect(heard.filter((entry) => entry === 'first')).toHaveLength(1)
  })

  it('gives snapshots that nobody can change', () => {
    const { actions, state } = setUp()
    const selection = structuredClone(SELECTION)
    actions.select(selection)
    actions.addGroup({ name: 'Mine', layers: ['wells'] })
    selection.lngLat[0] = 0
    expect(state().selection.lngLat[0]).toBe(-66.1)
    expect(() => { state().mode = 'hazards' }).toThrow(TypeError)
    expect(() => { state().customGroups[0].layers.push('barrios') }).toThrow(TypeError)
    // What a caller passed in stays the caller's.
    selection.lngLat[0] = 1
    expect(selection.lngLat[0]).toBe(1)
  })

  it('keeps the identity of every part that did not change', () => {
    const { actions, state } = setUp()
    actions.setLayerOpacity('wells', 0.5)
    actions.setMode('hydrology')
    actions.setLayerOpacity('wells', 0.7)
    actions.saveView('One')
    const before = state()
    actions.setLayerVisible('barrios', true)
    const after = state()
    expect(after).not.toBe(before)
    for (const key of Object.keys(before).filter((name) => name !== 'overrides')) expect(after[key], key).toBe(before[key])
    expect(after.overrides.overview).toBe(before.overrides.overview)
    expect(after.overrides.hydrology).not.toBe(before.overrides.hydrology)
    expect(after.overrides.hydrology.layers.wells).toBe(before.overrides.hydrology.layers.wells)
  })
})

describe('modes', () => {
  it('keep the camera, the selection, the area and the time', () => {
    const { actions, state } = setUp()
    actions.setCamera(CAMERA)
    actions.select(SELECTION)
    actions.setAreaFilter({ type: 'municipio', id: 'Ponce', name: 'Ponce' })
    actions.setTime('density', { from: '2026-01-01', to: null })
    const before = state()
    actions.setMode('hydrology')
    expect(state().mode).toBe('hydrology')
    for (const key of ['camera', 'selection', 'filters', 'time', 'panels', 'docks']) expect(state()[key], key).toBe(before[key])
  })

  it('keep what a person changed in them, for leaving and coming back', () => {
    const { actions, layer, basemap } = setUp()
    actions.setLayerOpacity('water_infrastructure', 0.3)
    actions.setBasemap('local')
    actions.setMode('hydrology')
    expect(layer('water_infrastructure')).toMatchObject({ visible: false, opacity: 1, overridden: false })
    expect(basemap()).toBe('satellite')
    actions.setLayerOpacity('wells', 0.9)
    actions.setMode('overview')
    expect(layer('water_infrastructure')).toMatchObject({ visible: true, opacity: 0.3, overridden: true })
    expect(layer('wells')).toMatchObject({ opacity: 0.6, overridden: false })
    expect(basemap()).toBe('local')
    actions.setMode('hydrology')
    expect(layer('wells').opacity).toBe(0.9)
  })

  it('that cannot be selected or do not exist change nothing', () => {
    const { actions, unchanged } = setUp()
    for (const id of ['land_use', 'atlantis', '__proto__', undefined, null]) unchanged(() => actions.setMode(id))
  })
})

describe('the settings of a layer', () => {
  it('sets one visibility, and undefined gives it back to the mode', () => {
    const { actions, state, visible, unchanged } = setUp()
    actions.setLayerVisible('barrios', true)
    actions.setLayerVisible('municipios', false)
    expect(visible()).toContain('barrios')
    expect(visible()).not.toContain('municipios')
    actions.setLayerVisible('municipios', undefined)
    expect(visible()).toContain('municipios')
    // Back to what the mode says: no trace is left.
    actions.setLayerVisible('barrios', false)
    expect(state().overrides).toEqual({})
    for (const wrong of [null, 'yes', 1]) unchanged(() => actions.setLayerVisible('barrios', wrong))
    unchanged(() => actions.setLayerVisible('cave_karst', true))
  })

  it('keeps an opacity between 0 and 1, in hundredths', () => {
    const { actions, layer, unchanged } = setUp()
    actions.setLayerOpacity('wells', 0.123456)
    expect(layer('wells').opacity).toBe(0.12)
    actions.setLayerOpacity('wells', 7)
    expect(layer('wells').opacity).toBe(1)
    actions.setLayerOpacity('wells', -1)
    expect(layer('wells').opacity).toBe(0)
    for (const wrong of [NaN, null, '0.5', Infinity]) unchanged(() => actions.setLayerOpacity('wells', wrong))
    actions.setLayerOpacity('wells', undefined)
    expect(layer('wells')).toMatchObject({ opacity: 0.6, overridden: false })
    // The engine has no opacity for the relief.
    unchanged(() => actions.setLayerOpacity('relief', 0.5))
  })

  it('sets a filter; null is "no filter", undefined is "the filter of the mode"', () => {
    const { actions, layer, unchanged } = setUp({ mode: 'hydrology' })
    expect(layer('wells').filter).toEqual({ classes: ['active'] })
    actions.setLayerFilter('wells', { classes: ['plugged'], text: 'San ', values: { county: ['Ponce', null] }, needsReview: true, criticalOnly: true })
    expect(layer('wells').filter).toEqual({ classes: ['plugged'], text: 'San ', values: { county: ['Ponce', null] }, needsReview: true, criticalOnly: true })
    actions.setLayerFilter('wells', null)
    expect(layer('wells')).toMatchObject({ filter: null, overridden: true })
    actions.setLayerFilter('wells', undefined)
    expect(layer('wells')).toMatchObject({ filter: { classes: ['active'] }, overridden: false })
    // A class that the layer does not have is no filter that anybody could have chosen.
    actions.setLayerFilter('wells', { classes: ['active', 'gone'], text: 'x' })
    expect(layer('wells').filter).toEqual({ classes: ['active'], text: 'x' })
    for (const wrong of ['text', 5, true, []]) unchanged(() => actions.setLayerFilter('wells', wrong))
  })

  it('changes the subject and forgets the classes of the old one', () => {
    const { actions, layer, unchanged } = setUp()
    actions.setLayerFilter('municipio_status', { classes: ['dry'], text: 'Ponce' })
    actions.setSubject('municipio_status', 'rainfall')
    expect(layer('municipio_status').subject).toBe('rainfall')
    expect(layer('municipio_status').filter).toEqual({ text: 'Ponce' })
    unchanged(() => actions.setSubject('municipio_status', 'rainfall'))
    for (const wrong of ['ndvi', 'constructor', 5]) unchanged(() => actions.setSubject('municipio_status', wrong))
    unchanged(() => actions.setSubject('wells', 'drought'))
    unchanged(() => actions.setSubject('cave_karst', 'drought'))
    actions.setSubject('municipio_status', undefined)
    expect(layer('municipio_status').subject).toBe('drought')
  })

  it('sets a zoom range, puts its ends in order and refuses an empty one', () => {
    const { actions, layer, unchanged } = setUp()
    actions.setZoomRange('wells', { minzoom: 14, maxzoom: 9 })
    expect(layer('wells')).toMatchObject({ minzoom: 9, maxzoom: 14 })
    actions.setZoomRange('wells', { maxzoom: 99 })
    expect(layer('wells')).toMatchObject({ minzoom: 9, maxzoom: 24 })
    actions.setZoomRange('wells', { minzoom: -5 })
    expect(layer('wells')).toMatchObject({ minzoom: 0, maxzoom: 24 })
    for (const wrong of [{ minzoom: 24 }, { minzoom: NaN }, { maxzoom: '12' }]) unchanged(() => actions.setZoomRange('wells', wrong))
    unchanged(() => actions.setZoomRange('cave_karst', { minzoom: 5 }))
    actions.setZoomRange('wells', undefined)
    expect(layer('wells')).toMatchObject({ minzoom: 5, maxzoom: 22, overridden: false })
  })

  it('changes one style word at a time', () => {
    const { actions, layer, unchanged } = setUp()
    actions.setLayerStyle('wells', { color: '#AABBCC' })
    actions.setLayerStyle('wells', { size: 9, labels: true })
    expect(layer('wells').style).toEqual({ color: '#aabbcc', size: 2, labels: true, cluster: false })
    actions.setLayerStyle('wells', { color: undefined })
    expect(layer('wells').style).toEqual({ color: null, size: 2, labels: true, cluster: false })
    unchanged(() => actions.setLayerStyle('wells', { color: 'red', glow: 1 }))
    for (const size of [null, '1', NaN]) unchanged(() => actions.setLayerStyle('wells', { size }))
    unchanged(() => actions.setLayerStyle('cave_karst', { size: 2 }))
    unchanged(() => actions.setLayerStyle('relief', { color: '#000000' }))
    actions.setLayerStyle('wells', undefined)
    expect(layer('wells')).toMatchObject({ style: { color: null, size: 1, labels: false, cluster: false }, overridden: false })
  })
})

describe('the order', () => {
  it('moves a layer inside its band only', () => {
    const { actions, band, unchanged } = setUp()
    const points = band('points')
    const lines = band('lines')
    actions.moveLayer('wells', 'top')
    expect(band('points')).toEqual([...points.filter((id) => id !== 'wells'), 'wells'])
    expect(band('lines')).toEqual(lines)
    actions.moveLayer('wells', 'bottom')
    expect(band('points')).toEqual(points) // wells were the lowest
    actions.moveLayer('wells', 2)
    expect(band('points').indexOf('wells')).toBe(2)
    for (const wrong of [-1, 1.5, 'sideways', 'constructor', undefined]) unchanged(() => actions.moveLayer('wells', wrong))
    unchanged(() => actions.moveLayer('cave_karst', 'top'))
  })

  it('keeps the order of one band when a layer of another one moves', () => {
    const { actions, band } = setUp()
    actions.moveLayer('wells', 'top')
    const points = band('points')
    actions.moveLayer('barrios', 'bottom')
    expect(band('lines')[0]).toBe('barrios')
    expect(band('points')).toEqual(points)
  })

  it('steps past the next layer that is on the map', () => {
    const { actions, band } = setUp()
    // Among the points only these three are shown, from bottom to top.
    const shown = () => band('points').filter((id) => ['water_monitoring_sites', 'water_infrastructure', 'river_gauges'].includes(id))
    expect(shown()).toEqual(['water_monitoring_sites', 'water_infrastructure', 'river_gauges'])
    actions.moveLayer('water_monitoring_sites', 'up')
    expect(shown()).toEqual(['water_infrastructure', 'water_monitoring_sites', 'river_gauges'])
    actions.moveLayer('water_monitoring_sites', 'up')
    expect(shown()).toEqual(['water_infrastructure', 'river_gauges', 'water_monitoring_sites'])
    const top = band('points')
    actions.moveLayer('water_monitoring_sites', 'up')
    expect(band('points')).toEqual(top)
    actions.moveLayer('water_monitoring_sites', 'down')
    expect(shown()).toEqual(['water_infrastructure', 'water_monitoring_sites', 'river_gauges'])
  })

  it('belongs to the mode, and the mode has it back with resetMode', () => {
    const { actions, band, state } = setUp()
    const points = band('points')
    actions.moveLayer('wells', 'top')
    actions.setMode('hydrology')
    expect(band('points').indexOf('hazard_alerts')).toBeLessThan(band('points').indexOf('wells'))
    expect(state().overrides.hydrology).toBeUndefined()
    actions.setMode('overview')
    actions.resetMode()
    expect(band('points')).toEqual(points)
  })
})

describe('isolate', () => {
  it('shows one layer and brings back what was visible before', () => {
    const { actions, state, visible, layer } = setUp()
    actions.setLayerVisible('barrios', true)
    actions.setLayerOpacity('wells', 0.3)
    const before = state()
    actions.isolateLayer('wells')
    expect(visible()).toEqual(['wells'])
    expect(layer('wells').opacity).toBe(0.3)
    actions.isolateLayer('wells')
    expect(state()).toEqual(before)
  })

  it('goes from one layer to the next and still brings back the first picture', () => {
    const { actions, visible } = setUp()
    actions.isolateLayer('wells')
    actions.isolateLayer('barrios')
    expect(visible()).toEqual(['barrios'])
    actions.isolateLayer('barrios')
    expect(visible()).toEqual(START_LAYERS)
  })

  it('brings it back after a change to the layer, after another mode and after a reload', () => {
    const first = setUp()
    first.actions.isolateLayer('wells')
    first.actions.setLayerOpacity('wells', 0.5)
    first.actions.setMode('hydrology')
    first.actions.setMode('overview')
    const second = setUp(JSON.parse(JSON.stringify(persistedState(first.state()))))
    expect(second.visible()).toEqual(['wells'])
    second.actions.isolateLayer('wells')
    expect(second.visible()).toEqual(START_LAYERS)
    expect(second.layer('wells').opacity).toBe(0.5)
  })

  it('starts anew once a person shows something else', () => {
    const { actions, visible } = setUp()
    actions.isolateLayer('wells')
    actions.setLayerVisible('barrios', true)
    actions.isolateLayer('wells')
    expect(visible()).toEqual(['wells'])
    actions.isolateLayer('wells')
    expect(visible()).toEqual(['barrios', 'wells'])
  })

  it('works for a layer that is alone already, and not for an unknown one', () => {
    const { actions, state, visible, unchanged } = setUp()
    actions.hideAll()
    actions.setLayerVisible('wells', true)
    actions.isolateLayer('wells')
    expect(visible()).toEqual(['wells'])
    expect(state().overrides.overview.isolated.layerId).toBe('wells')
    actions.isolateLayer('wells')
    expect(visible()).toEqual(['wells'])
    expect(state().overrides.overview).not.toHaveProperty('isolated')
    unchanged(() => actions.isolateLayer('cave_karst'))
  })
})

describe('all at once', () => {
  it('shows the layers of the mode, or the given ones', () => {
    const { actions, visible } = setUp()
    actions.showAll()
    expect(visible().sort()).toEqual(Object.keys(FIXTURE.modes[0].layers).sort())
    actions.hideAll()
    expect(visible()).toEqual([])
    actions.showAll(['wells', 'cave_karst', 'barrios'])
    expect(visible()).toEqual(['barrios', 'wells'])
    actions.hideAll(['wells'])
    expect(visible()).toEqual(['barrios'])
  })

  it('resetMode can give back one layer alone', () => {
    const { actions, state, layer, band, unchanged } = setUp()
    actions.setLayerOpacity('wells', 0.25)
    actions.setLayerFilter('wells', { text: 'x' })
    actions.setLayerVisible('barrios', true)
    actions.moveLayer('wells', 'top')
    actions.setBasemap('local')
    const before = { points: band('points'), overview: state().overrides.overview }
    actions.resetMode('overview', 'wells')
    expect(layer('wells')).toMatchObject({ opacity: 0.6, filter: null, overridden: false })
    const { wells: _wells, ...others } = before.overview.layers
    expect(state().overrides.overview).toEqual({ ...before.overview, layers: others })
    expect(band('points')).toEqual(before.points)
    for (const [modeId, layerId] of [['overview', 'wells'], ['overview', 'gone'], ['hydrology', 'wells'], ['gone', 'barrios']]) unchanged(() => actions.resetMode(modeId, layerId))
    actions.resetMode(undefined, 'barrios')
    expect(layer('barrios').visible).toBe(false)
  })

  it('resetMode gives one mode back to its declaration', () => {
    const { actions, state, visible } = setUp()
    actions.hideAll()
    actions.setBasemap('local')
    actions.setMode('hydrology')
    actions.hideAll()
    actions.resetMode()
    expect(state().overrides).toHaveProperty('overview')
    expect(state().overrides).not.toHaveProperty('hydrology')
    actions.resetMode('overview')
    expect(state().overrides).toEqual({})
    actions.setMode('overview')
    expect(visible()).toEqual(START_LAYERS)
  })

  it('resetAll puts every mode, filter, window and panel back and keeps the place and what was saved', () => {
    const { actions, state } = setUp()
    const start = state()
    actions.setCamera(CAMERA)
    actions.select(SELECTION)
    actions.toggleFavourite('wells')
    actions.addGroup({ name: 'Mine', layers: ['wells'] })
    actions.setMode('hydrology')
    actions.savePreset('Preset')
    actions.saveView('View')
    const saved = state()
    actions.hideAll()
    actions.setAreaFilter({ type: 'municipio', id: 'Ponce', name: 'Ponce' })
    actions.setTime('rainfall', '2026-09-18')
    actions.movePanel('filters', 'right')
    actions.openPanel('filters')
    actions.resizeDock('left', 400)
    actions.setRailCollapsed(true)
    actions.resetAll()
    expect(state()).toEqual(saved)
    for (const key of ['overrides', 'filters', 'time', 'panels', 'docks', 'rail']) expect(state()[key]).toEqual(start[key])
  })

  it('sets the basemap and the terrain of the mode', () => {
    const { actions, basemap, terrain, visible, unchanged } = setUp()
    actions.setBasemap('local')
    actions.setTerrain(true)
    expect([basemap(), terrain(), visible()[0]]).toEqual(['local', true, 'relief'])
    for (const wrong of ['bing', null, 5]) unchanged(() => actions.setBasemap(wrong))
    unchanged(() => actions.setTerrain('on'))
    actions.setMode('hydrology')
    expect([basemap(), terrain()]).toEqual(['satellite', false])
    actions.setMode('overview')
    actions.setBasemap(undefined)
    actions.setTerrain(false)
    expect([basemap(), terrain()]).toEqual(['osm', false])
  })
})

describe('area, time and camera', () => {
  it('takes an area of a known type, or null', () => {
    const { actions, state, unchanged } = setUp()
    const area = { type: 'watershed', id: 'HUC10:2101000201', name: 'Río de la Plata' }
    actions.setAreaFilter(area)
    expect(state().filters).toEqual({ area })
    unchanged(() => actions.setAreaFilter({ ...area }))
    for (const wrong of [undefined, 'Ponce', {}, { type: 'barrio', id: 'x', name: 'x' }]) unchanged(() => actions.setAreaFilter(wrong))
    actions.setAreaFilter(null)
    expect(state().filters).toEqual({ area: null })
  })

  it('takes a window for hazards and density and a day for rainfall', () => {
    const { actions, state, unchanged } = setUp()
    actions.setTime('hazard', { from: '2026-12-20', to: '2026-12-01' })
    actions.setTime('density', { from: null, to: '2026-12-01T12:00:00-04:00' })
    actions.setTime('rainfall', '2026-09-18')
    expect(state().time).toEqual({
      hazard: { from: '2026-12-01', to: '2026-12-20' }, density: { from: null, to: '2026-12-01T12:00:00-04:00' }, rainfall: '2026-09-18',
    })
    for (const [which, wrong] of [['hazard', undefined], ['hazard', '2026-12-01'], ['hazard', {}], ['rainfall', { from: '2026-12-01', to: null }], ['rainfall', '1972'], ['drought', '2026-12-01'], ['constructor', null]]) {
      unchanged(() => actions.setTime(which, wrong))
    }
    // Every date, also in a mode that has a window of its own; null is the window of the mode.
    actions.setTime('hazard', { from: null, to: null })
    expect(state().time.hazard).toEqual({ from: null, to: null })
    actions.setTime('hazard', null)
    expect(state().time.hazard).toBeNull()
  })

  it('takes a camera as the map reports it, also from the other side of the date line', () => {
    const { actions, state, unchanged } = setUp()
    actions.setCamera({ ...CAMERA, padding: { left: 200 } })
    expect(state().camera).toEqual(CAMERA)
    for (const [lon, stored] of [[293.6, -66.4], [180.5, -179.5], [-427, -67], [720, 0]]) {
      actions.setCamera({ ...CAMERA, center: [lon, 18.2] })
      expect(state().camera.center[0]).toBeCloseTo(stored, 9)
    }
    for (const wrong of [undefined, 5, {}, { ...CAMERA, zoom: NaN }, { ...CAMERA, center: [-66, 91] }, { ...CAMERA, center: { lng: -66, lat: 18 } }]) unchanged(() => actions.setCamera(wrong))
    actions.setCamera(null)
    expect(state().camera).toBeNull()
  })

  it('does not take the last digits of a camera for a move', () => {
    const { actions, unchanged } = setUp({ camera: CAMERA })
    unchanged(() => actions.setCamera({ center: [-66.45 + 1e-9, 18.2 - 1e-9], zoom: 9.25 + 1e-6, bearing: 330, pitch: 45.001 }))
    expect(sameCamera(CAMERA, { ...CAMERA, zoom: 9.26 })).toBe(false)
    expect(sameCamera(CAMERA, { ...CAMERA, center: [-66.4501, 18.2] })).toBe(false)
    expect(sameCamera(CAMERA, { ...CAMERA, center: [-66.45, 18.2001] })).toBe(false)
    expect(sameCamera(CAMERA, { ...CAMERA, pitch: 45.5 })).toBe(false)
    expect(sameCamera(CAMERA, { ...CAMERA, bearing: -29.5 })).toBe(false)
    expect(sameCamera({ ...CAMERA, bearing: 179.999 }, { ...CAMERA, bearing: -179.999 })).toBe(true)
    expect(sameCamera(null, CAMERA)).toBe(false)
    expect(sameCamera(null, null)).toBe(true)
  })
})

describe('what a person looks at', () => {
  it('selects one record and one group, and clears both', () => {
    const { actions, state, unchanged } = setUp()
    actions.select({ ...SELECTION, extra: 1 })
    actions.selectGroup({ ...GROUP, extra: 1 })
    expect(state()).toMatchObject({ selection: SELECTION, group: GROUP })
    expect(state().selection).not.toHaveProperty('extra')
    expect(state().group).toEqual(GROUP)
    unchanged(() => actions.select({ ...SELECTION }))
    unchanged(() => actions.select({ ...SELECTION, layerId: 'cave_karst' }))
    unchanged(() => actions.selectGroup({ ...GROUP, layerId: 'cave_karst' }))
    // The records without a value are a group as well.
    actions.selectGroup({ layerId: 'wells', field: 'county' })
    expect(state().group).toStrictEqual({ layerId: 'wells', field: 'county', value: null })
    actions.select({ layerId: 'wells', featureId: 'W-2' })
    expect(state().selection).toEqual({ layerId: 'wells', recordType: null, recordId: null, featureId: 'W-2', lngLat: null })
    actions.clearSelection()
    expect(state()).toMatchObject({ selection: null, group: null })
    actions.select(SELECTION)
    actions.selectGroup(GROUP)
    actions.select(null)
    expect(state()).toMatchObject({ selection: null, group: GROUP })
    actions.selectGroup(null)
    expect(state().group).toBeNull()
  })

  it('forgets a group of another subject, however the subject changed', () => {
    const { actions, state } = setUp()
    const dry = { layerId: 'municipio_status', field: 'class', value: 'dry' }
    actions.selectGroup(dry)
    actions.setLayerOpacity('municipio_status', 0.5)
    expect(state().group).toEqual(dry)
    actions.setSubject('municipio_status', 'rainfall')
    expect(state().group).toBeNull()
    actions.resetMode()
    actions.selectGroup(dry)
    actions.setMode('hydrology') // declares rainfall
    expect(state().group).toBeNull()
    actions.selectGroup({ ...dry, value: 'rain_1' })
    actions.setMode('overview')
    expect(state().group).toBeNull()
    // A group of a layer whose subject stays is kept.
    actions.selectGroup(GROUP)
    actions.setMode('hydrology')
    expect(state().group).toEqual(GROUP)
  })

  it('turns map only on and off', () => {
    const { actions, state } = setUp()
    actions.setMapOnly(true)
    expect(state().mapOnly).toBe(true)
    actions.setMapOnly('yes')
    expect(state().mapOnly).toBe(false)
  })

  it('keeps the last news of each layer, and the time of a real change only', () => {
    let time = NOW
    const store = createWorkspaceStore({ registry: FIXTURE, now: () => time })
    const news = () => store.getState().statuses.wells
    store.actions.setStatus('wells', 'loading')
    expect(news()).toEqual({ state: 'loading', at: STAMP })
    time += 5000
    const before = store.getState()
    store.actions.setStatus('wells', { state: 'loading' })
    expect(store.getState()).toBe(before)
    store.actions.setStatus('wells', { state: 'error', reason: 'http_503' })
    expect(news()).toEqual({ state: 'error', reason: 'http_503', at: '2026-12-23T18:00:05.000Z' })
    store.actions.setStatus('wells', { state: 'error', reason: 'network' })
    expect(news().reason).toBe('network')
    store.actions.setStatus('wells', { state: 'ready', at: '2026-12-01T00:00:00Z' })
    expect(news()).toEqual({ state: 'ready', at: '2026-12-01T00:00:00Z' })
    store.actions.setStatus('barrios', 'unavailable')
    expect(Object.keys(store.getState().statuses)).toEqual(['wells', 'barrios'])
    const last = store.getState()
    for (const [id, status] of [['wells', 'fine'], ['wells', null], ['wells', undefined], ['cave_karst', 'ready'], ['wells', {}]]) {
      store.actions.setStatus(id, status)
      expect(store.getState()).toBe(last)
    }
    expect(LAYER_STATES).toEqual(['idle', 'loading', 'ready', 'empty', 'unavailable', 'error'])
  })

  it('keeps the news of a basemap as well: it comes from the network like some layers', () => {
    const { actions, state } = setUp()
    actions.setStatus('osm', { state: 'error', reason: 'network' })
    actions.setStatus('stamen', 'ready')
    expect(state().statuses).toMatchObject({ osm: { state: 'error', reason: 'network' } })
    expect(Object.keys(state().statuses)).toEqual(['osm'])
  })
})

describe('panels and docks', () => {
  it('shows one panel per dock', () => {
    const { actions, state, unchanged } = setUp()
    actions.openPanel('layers')
    actions.openPanel('inspector')
    actions.resizeDock('left', 400)
    actions.openPanel('filters')
    expect(state().docks).toEqual({ left: { open: 'filters', size: 400 }, right: { open: 'inspector', size: 320 }, bottom: { open: null, size: 260 } })
    unchanged(() => actions.closePanel('layers')) // it is not open any more
    actions.closePanel('filters')
    expect(state().docks.left.open).toBeNull()
    unchanged(() => actions.openPanel('minimap'))
    unchanged(() => actions.closePanel('minimap'))
  })

  it('moves a panel, open or closed', () => {
    const { actions, state, unchanged } = setUp()
    actions.movePanel('filters', 'bottom')
    expect(state().panels.filters).toEqual({ dock: 'bottom' })
    expect(state().docks.bottom.open).toBeNull()
    actions.openPanel('filters')
    actions.openPanel('inspector')
    actions.resizeDock('right', 400)
    actions.resizeDock('bottom', 200)
    actions.movePanel('filters', 'right')
    // Each dock keeps its size.
    expect(state().docks).toEqual({ left: { open: null, size: 320 }, right: { open: 'filters', size: 400 }, bottom: { open: null, size: 200 } })
    unchanged(() => actions.movePanel('filters', 'right'))
    unchanged(() => actions.movePanel('filters', 'top'))
    unchanged(() => actions.movePanel('minimap', 'left'))
  })

  it('keeps a dock inside its sizes', () => {
    expect(DOCK_SIZES).toEqual({
      left: { min: 260, max: 560, start: 320 }, right: { min: 260, max: 560, start: 320 }, bottom: { min: 160, max: 480, start: 260 },
    })
    const { actions, state, unchanged } = setUp()
    actions.resizeDock('left', 333.4)
    expect(state().docks.left.size).toBe(333)
    actions.resizeDock('left', 5000)
    expect(state().docks.left.size).toBe(DOCK_SIZES.left.max)
    actions.resizeDock('bottom', 0)
    expect(state().docks.bottom.size).toBe(DOCK_SIZES.bottom.min)
    for (const [dock, size] of [['left', NaN], ['left', '400'], ['top', 400], ['constructor', 400]]) unchanged(() => actions.resizeDock(dock, size))
  })

  it('collapses the rail', () => {
    const { actions, state } = setUp()
    actions.setRailCollapsed(true)
    expect(state().rail).toEqual({ collapsed: true })
    actions.setRailCollapsed(false)
    expect(state().rail).toEqual({ collapsed: false })
  })
})

describe('what a person saves', () => {
  it('adds and removes favourites in the order they were chosen', () => {
    const { actions, state, unchanged } = setUp()
    actions.toggleFavourite('wells')
    actions.toggleFavourite('barrios')
    expect(state().favourites).toEqual(['wells', 'barrios'])
    actions.toggleFavourite('wells')
    expect(state().favourites).toEqual(['barrios'])
    unchanged(() => actions.toggleFavourite('cave_karst'))
  })

  it('adds groups with an id that is free, and never one without a name', () => {
    const { actions, state, unchanged } = setUp()
    expect(actions.addGroup({ name: '  Mine ', layers: ['wells', 'wells', 'cave_karst'] })).toBe('group-1')
    expect(actions.addGroup({ name: 'Empty' })).toBe('group-2')
    expect(state().customGroups).toEqual([{ id: 'group-1', name: 'Mine', layers: ['wells'] }, { id: 'group-2', name: 'Empty', layers: [] }])
    actions.removeGroup('group-1')
    expect(actions.addGroup({ name: 'Third' })).toBe('group-3')
    for (const name of ['', '   ', null, 5]) expect(unchanged(() => actions.addGroup({ name }))).toBeNull()
    unchanged(() => actions.removeGroup('group-9'))
  })

  it('changes the entry whose id is given, in its place', () => {
    const { actions, state, unchanged } = setUp()
    for (const name of ['One', 'Two', 'Three']) actions.addGroup({ name, layers: ['wells'] })
    expect(actions.addGroup({ id: 'group-2', name: ' Better ' })).toBe('group-2')
    expect(actions.addGroup({ id: 'group-2', layers: ['barrios', 'wells', 'gone'] })).toBe('group-2')
    expect(state().customGroups.map(({ id, name, layers }) => [id, name, layers])).toEqual([
      ['group-1', 'One', ['wells']], ['group-2', 'Better', ['barrios', 'wells']], ['group-3', 'Three', ['wells']],
    ])
    // A name that is none takes nothing away.
    for (const name of ['', ' ', null]) expect(unchanged(() => actions.addGroup({ id: 'group-2', name }))).toBeNull()

    actions.setMode('hydrology')
    actions.savePreset('Preset')
    actions.saveView('View')
    const { presets: [preset], views: [view] } = state()
    actions.setMode('overview')
    expect(actions.savePreset({ id: preset.id, name: 'Rivers' })).toBe(preset.id)
    expect(actions.saveView({ id: view.id, name: 'Rivers today' })).toBe(view.id)
    // Only the name: what the entry shows and when it was saved stay.
    expect(state().presets).toEqual([{ ...preset, name: 'Rivers' }])
    expect(state().views).toEqual([{ ...view, name: 'Rivers today' }])
  })

  it('takes back an entry that was removed', () => {
    const { actions, state, visible, unchanged } = setUp()
    actions.setLayerVisible('barrios', true)
    for (const name of ['One', 'Two']) actions.saveView(name)
    const [removed] = state().views
    actions.removeView(removed.id)
    expect(actions.saveView(removed)).toBe('view-1')
    expect(state().views.map(({ id }) => id)).toEqual(['view-2', 'view-1'])
    expect(state().views[1]).toEqual(removed)
    actions.hideAll()
    actions.applyView('view-1')
    expect(visible()).toContain('barrios')
    for (const wrong of [{ id: 'view-7', name: 'No picture' }, { ...removed, id: 'not an id' }, { ...removed, id: 'view-8', mode: 'gone' }, null, undefined, 5, []]) {
      expect(unchanged(() => actions.saveView(wrong)), JSON.stringify(wrong)).toBeNull()
    }
  })

  it('stops at the limit of what is kept', () => {
    const { actions, state, unchanged } = setUp()
    for (let count = 0; count < LIMITS.saved; count += 1) expect(actions.addGroup({ name: `Group ${count}` })).not.toBeNull()
    expect(unchanged(() => actions.addGroup({ name: 'One more' }))).toBeNull()
    expect(unchanged(() => actions.addGroup({ id: 'group-99', name: 'One more' }))).toBeNull()
    expect(actions.addGroup({ id: 'group-7', name: 'Another name' })).toBe('group-7')
    expect(state().customGroups[6]).toEqual({ id: 'group-7', name: 'Another name', layers: [] })
    expect(sanitize(persistedState(state()), FIXTURE)).toEqual({ state: persistedState(state()), dropped: [] })
  })

  it('saves a preset and brings back layers, settings, order, basemap and mode', () => {
    const { actions, state, visible, band, basemap, layer, unchanged } = setUp()
    actions.setMode('hydrology')
    actions.setLayerVisible('barrios', true)
    actions.setLayerOpacity('wells', 0.25)
    actions.setLayerFilter('wells', null)
    actions.moveLayer('barrios', 'bottom')
    actions.setBasemap('local')
    const before = { visible: visible(), lines: band('lines'), wells: layer('wells') }
    const id = actions.savePreset('Mine')
    expect(id).toBe('preset-1')
    // It names what is on the map or was changed, and nothing else.
    expect(Object.keys(state().presets[0].layers).sort()).toEqual(['barrios', 'watersheds', 'wells'])
    actions.resetMode()
    actions.setCamera(CAMERA)
    actions.setMode('overview')
    expect(actions.applyPreset(id)).toBe(true)
    expect(state().mode).toBe('hydrology')
    expect({ visible: visible(), lines: band('lines'), wells: layer('wells') }).toEqual(before)
    expect(basemap()).toBe('local')
    expect(state().camera).toEqual(CAMERA) // a preset is not a place
    unchanged(() => actions.applyPreset(id))
    actions.removePreset(id)
    expect(state().presets).toEqual([])
    expect(unchanged(() => actions.applyPreset(id))).toBe(false)
  })

  it('applies a preset that the mode offers, without its basemap and order', () => {
    const { actions, visible, layer, basemap, band } = setUp()
    actions.setBasemap('local')
    actions.moveLayer('wells', 'top')
    actions.setLayerOpacity('river_gauges', 0.2)
    actions.isolateLayer('wells')
    expect(actions.applyPreset('boundaries')).toBe(true)
    // What the preset does not list is as the mode declares it.
    expect(visible()).toEqual(['municipio_status', 'municipios', 'barrios', 'water_monitoring_sites', 'river_gauges'])
    expect(layer('barrios').opacity).toBe(0.5)
    expect(layer('river_gauges').opacity).toBe(1)
    expect(basemap()).toBe('local')
    expect(band('points').at(-1)).toBe('wells')
    actions.setMode('hydrology')
    expect(actions.applyPreset('boundaries')).toBe(false)
  })

  it('saves a view with everything that decides what the map shows', () => {
    const { store, actions, state, layer, basemap } = setUp()
    actions.setCamera(CAMERA)
    actions.setLayerFilter('water_infrastructure', { text: 'dam' })
    actions.setAreaFilter({ type: 'municipio', id: 'Ponce', name: 'Ponce' })
    actions.setTime('hazard', { from: '2026-12-01', to: null })
    actions.setBasemap('satellite')
    actions.setSubject('municipio_status', 'rainfall')
    const id = actions.saveView('Dams near Ponce')
    expect(state().views[0]).toMatchObject({ id: 'view-1', name: 'Dams near Ponce', savedAt: STAMP, mode: 'overview', basemap: 'satellite', camera: CAMERA })
    expect({ ...store.getView(), id, name: 'Dams near Ponce' }).toEqual(state().views[0])
    const before = state()
    actions.resetAll()
    actions.setCamera({ ...CAMERA, zoom: 12 })
    actions.setMode('hydrology')
    actions.setLayerVisible('barrios', true)
    expect(actions.applyView(id)).toBe(true)
    for (const key of ['mode', 'camera', 'filters', 'time']) expect(state()[key], key).toEqual(before[key])
    expect(layer('water_infrastructure').filter).toEqual({ text: 'dam' })
    expect(layer('municipio_status').subject).toBe('rainfall')
    expect(basemap()).toBe('satellite')
    // The other mode keeps what was changed in it.
    actions.setMode('hydrology')
    expect(layer('barrios').visible).toBe(true)
  })

  it('hides every layer that a view does not list', () => {
    const { actions, visible } = setUp()
    actions.showAll()
    expect(actions.applyView({ mode: 'overview', layers: { wells: { visible: true, opacity: 0.4 } }, basemap: 'osm', camera: CAMERA })).toBe(true)
    expect(visible()).toEqual(['wells'])
  })

  it('takes a view without layers as a place', () => {
    const { actions, state } = setUp()
    actions.setLayerVisible('barrios', true)
    const { overrides, mode } = state()
    expect(actions.applyView({ camera: CAMERA })).toBe(true)
    expect(state().camera).toEqual(CAMERA)
    expect(state().overrides).toBe(overrides)
    expect(state().mode).toBe(mode)
  })

  it('leaves the camera where it is when a view was saved without one', () => {
    const { actions, state } = setUp()
    const id = actions.saveView('No place')
    actions.setCamera(CAMERA)
    actions.applyView(id)
    expect(state().camera).toEqual(CAMERA)
  })

  it('refuses a view that is none', () => {
    const { actions, unchanged } = setUp()
    for (const target of ['view-9', undefined, null, 5, {}, { camera: { zoom: 5 } }, { mode: 'gone', layers: {} }]) {
      expect(unchanged(() => actions.applyView(target)), JSON.stringify(target)).toBe(false)
    }
    actions.saveView('One')
    actions.removeView('view-1')
    expect(unchanged(() => actions.applyView('view-1'))).toBe(false)
  })
})

describe('what counts as a change of a person', () => {
  it('counts changes of saved parts only', () => {
    const { store, actions } = setUp()
    actions.select(SELECTION)
    actions.selectGroup(GROUP)
    actions.setMapOnly(true)
    actions.setStatus('wells', 'ready')
    actions.setMode('overview') // the mode it is in
    expect(store.getRevision()).toBe(0)
    actions.setMode('hydrology')
    actions.setCamera(CAMERA)
    expect(store.getRevision()).toBe(2)
  })

  it('does not count what runs quietly, nor a state that was loaded', () => {
    const { store, actions, state } = setUp()
    expect(store.quietly(() => {
      actions.setCamera(CAMERA)
      return 'answer'
    })).toBe('answer')
    expect(actions.replace({ mode: 'hydrology', favourites: ['wells', 'gone'] })).toEqual(['favourites.gone'])
    expect(state()).toMatchObject({ mode: 'hydrology', favourites: ['wells'], camera: null })
    expect(store.getRevision()).toBe(0)
    expect(() => store.quietly(() => { throw new Error('no') })).toThrow('no')
    actions.setMode('overview')
    expect(store.getRevision()).toBe(1)
  })

  it('says for one saved part when the person last changed it', () => {
    const { store, actions } = setUp()
    expect(store.getRevision('docks')).toBe(0)
    actions.setMode('hydrology')
    store.quietly(() => actions.openPanel('layers'))
    // The mode is a change of the person, and the dock that opened is none.
    expect([store.getRevision(), store.getRevision('mode'), store.getRevision('docks')]).toEqual([1, 1, 0])
    actions.openPanel('analytics')
    actions.setCamera(CAMERA)
    expect([store.getRevision(), store.getRevision('mode'), store.getRevision('docks')]).toEqual([3, 1, 2])
  })

  it('puts a state that is loaded under the links that were followed before', () => {
    const stored = { version: 1, mode: 'hazards', camera: { ...CAMERA, zoom: 8 }, favourites: ['wells'] }
    const { store, actions, state } = setUp()
    store.quietly(() => actions.applyView({ mode: 'hydrology' }))
    store.quietly(() => actions.applyView({ camera: CAMERA }))
    // The map has reported where it is. That is no link.
    store.quietly(() => actions.setCamera({ ...CAMERA, zoom: 3 }))
    expect(store.load(stored)).toEqual([])
    expect(state()).toMatchObject({ mode: 'hydrology', camera: CAMERA, favourites: ['wells'] })
    expect(store.getRevision()).toBe(0)
    expect(store.draft(stored).preferences).toBe(stored)
  })

  it('replaces a state with nonsense by the start', () => {
    const { actions, state } = setUp({ mode: 'hydrology' })
    expect(actions.replace('nonsense')).toEqual(['state'])
    expect(state().mode).toBe('overview')
  })

  it('keeps the selection when a saved state is loaded', () => {
    const { actions, state } = setUp()
    actions.select(SELECTION)
    actions.replace({ mode: 'hydrology' })
    expect(state().selection).toEqual(SELECTION)
  })
})

describe('a saved state that arrives after the first change', () => {
  it('adds what was saved and leaves the screen as it is', () => {
    const earlier = setUp()
    earlier.actions.setLayerOpacity('water_infrastructure', 0.2)
    earlier.actions.setMode('hydrology')
    earlier.actions.setLayerOpacity('wells', 0.2)
    earlier.actions.toggleFavourite('barrios')
    earlier.actions.addGroup({ name: 'Old group', layers: ['barrios'] })
    earlier.actions.saveView('Old view')
    const saved = JSON.parse(JSON.stringify(persistedState(earlier.state())))

    const { store, actions, state, layer } = setUp()
    actions.setLayerVisible('barrios', true)
    actions.toggleFavourite('wells')
    actions.addGroup({ name: 'New group', layers: ['wells'] })
    const before = state()
    expect(store.complete({ ...saved, theme: 'dark' })).toEqual(['theme'])
    expect(store.getRevision()).toBe(3)
    for (const key of ['mode', 'camera', 'filters', 'time', 'panels', 'docks', 'rail']) expect(state()[key], key).toBe(before[key])
    expect(layer('barrios').visible).toBe(true)
    expect(layer('water_infrastructure').opacity).toBe(1) // this mode was touched before the answer came
    expect(state().overrides.hydrology).toEqual(saved.overrides.hydrology)
    expect(state().favourites).toEqual(['barrios', 'wells'])
    expect(state().customGroups).toEqual([
      { id: 'group-1', name: 'Old group', layers: ['barrios'] }, { id: 'group-2', name: 'New group', layers: ['wells'] },
    ])
    expect(state().views.map(({ name }) => name)).toEqual(['Old view'])
    expect(sanitize(persistedState(state()), FIXTURE).dropped).toEqual([])
  })

  it('gives a new id only where one is taken, and stops at the limit', () => {
    const { store, actions, state } = setUp()
    for (const name of ['One', 'Two', 'Three']) actions.addGroup({ name })
    actions.removeGroup('group-1')
    store.complete({ customGroups: [{ id: 'group-2', name: 'Old', layers: [] }] })
    expect(state().customGroups.map(({ id, name }) => `${id} ${name}`)).toEqual(['group-2 Old', 'group-3 Two', 'group-4 Three'].sort())
    const later = setUp()
    for (const name of ['One', 'Two', 'Three']) later.actions.addGroup({ name })
    for (const id of ['group-1', 'group-2']) later.actions.removeGroup(id)
    later.store.complete({ customGroups: [{ id: 'group-1', name: 'Old', layers: [] }] })
    expect(later.state().customGroups.map(({ id }) => id)).toEqual(['group-1', 'group-3'])
    store.complete({ customGroups: Array.from({ length: LIMITS.saved }, (_, number) => ({ id: `old-${number}`, name: 'Old', layers: [] })) })
    expect(state().customGroups).toHaveLength(LIMITS.saved)
  })
})

describe('what is written in place of what is stored', () => {
  const STORED = (() => {
    const { actions, state } = setUp()
    actions.setLayerOpacity('water_infrastructure', 0.2)
    actions.setMode('hydrology')
    actions.setLayerOpacity('wells', 0.2)
    actions.setAreaFilter({ type: 'municipio', id: 'Ponce', name: 'Ponce' })
    actions.setTime('density', { from: '2024-01-01', to: '2024-12-31' })
    actions.setCamera(CAMERA)
    actions.openPanel('layers')
    actions.toggleFavourite('barrios')
    actions.saveView('Mine')
    return JSON.parse(JSON.stringify(persistedState(state())))
  })()
  const LINK = { mode: 'overview', camera: { ...CAMERA, zoom: 14 }, layers: { municipios: { visible: true, opacity: 0.3 } } }

  /** A window that has opened with what is stored. */
  function opened(stored = STORED) {
    const parts = setUp()
    parts.store.load(stored)
    return parts
  }
  const read = ({ preferences }) => JSON.parse(JSON.stringify(preferences))

  it('is the state on the screen when only this window writes', () => {
    const { store, actions, state } = opened()
    actions.setMode('hazards')
    actions.resetMode('hydrology')
    actions.removeView('view-1')
    actions.addGroup({ name: 'Mine', layers: ['wells'] })
    const { preferences, settle } = store.draft(STORED)
    expect(preferences).toEqual(persistedState(state()))
    settle()
    expect(store.draft(preferences).preferences).toBe(preferences)
    actions.setRailCollapsed(true)
    expect(store.draft(preferences).preferences).toEqual({ ...preferences, rail: { collapsed: true } })
  })

  it('has nothing of a link, only what the person did in its view', () => {
    const { store, actions, layer } = opened()
    store.quietly(() => actions.applyView(LINK))
    expect(store.draft(STORED).preferences).toBe(STORED)

    actions.setCamera({ ...CAMERA, zoom: 15 })
    expect(read(store.draft(STORED))).toEqual({ ...STORED, camera: { ...CAMERA, zoom: 15 } })
    actions.setLayerVisible('barrios', true)
    actions.setLayerOpacity('municipios', 0.6)
    expect(read(store.draft(STORED)).overrides).toEqual({
      ...STORED.overrides,
      overview: { layers: { water_infrastructure: { opacity: 0.2 }, barrios: { visible: true }, municipios: { opacity: 0.6 } } },
    })
    // Back at the opacity of the link. The person wanted this one.
    actions.setLayerOpacity('municipios', 0.3)
    expect(layer('municipios').opacity).toBe(0.3)
    expect(read(store.draft(STORED)).overrides.overview.layers).not.toHaveProperty('municipios')
  })

  it('has everything that another window wrote, and every window ends with the same', () => {
    const [here, there] = [opened(), opened()]
    there.actions.setMode('hazards')
    there.actions.setLayerVisible('barrios', true)
    there.actions.saveView('There')
    there.actions.setAreaFilter(null)
    const first = there.store.draft(STORED)
    first.settle()

    here.actions.setLayerOpacity('wells', 0.7)
    here.actions.saveView('Here')
    here.actions.toggleFavourite('wells')
    const shown = here.state()
    const second = here.store.draft(first.preferences)
    second.settle()
    expect(second.preferences).toMatchObject({
      mode: 'hazards',
      filters: { area: null },
      overrides: { hydrology: { layers: { wells: { opacity: 0.7 } } }, hazards: { layers: { barrios: { visible: true } } } },
      favourites: ['barrios', 'wells'],
    })
    expect(second.preferences.views.map(({ id, name }) => `${id} ${name}`)).toEqual(['view-1 Mine', 'view-2 There', 'view-3 Here'])
    // The list of what was saved is the person's own. How this window is arranged stays as it is.
    expect(here.state().views).toEqual(second.preferences.views)
    for (const key of ['mode', 'overrides', 'filters', 'camera']) expect(here.state()[key], key).toBe(shown[key])
    expect(here.store.getRevision()).toBe(3)

    there.actions.removeView('view-1')
    const third = there.store.draft(second.preferences)
    third.settle()
    expect(third.preferences.views.map(({ name }) => name)).toEqual(['There', 'Here'])
    expect(third.preferences.overrides).toEqual(second.preferences.overrides)
    expect(here.store.draft(third.preferences).preferences).toBe(third.preferences)
    expect(here.state().views).toEqual(third.preferences.views)
  })

  it('still has a change that was made while the write was on its way, and one that was not written', () => {
    const { store, actions } = opened()
    actions.setMode('hazards')
    const first = store.draft(STORED)
    actions.setRailCollapsed(true)
    store.quietly(() => actions.setTime('hazard', { from: '2026-12-01', to: null }))
    first.settle()
    const second = store.draft(first.preferences)
    expect(read(second)).toEqual({ ...read(first), rail: { collapsed: true } })
    // The answer got lost: the next draft holds both changes again.
    actions.setBasemap('local')
    expect(store.draft(first.preferences).preferences).toMatchObject({ rail: { collapsed: true }, overrides: { hazards: { basemap: 'local' } } })
  })

  it('is the start and the changes when nothing is stored', () => {
    const { store, actions } = setUp({ mode: 'hydrology' })
    store.quietly(() => actions.applyView(LINK))
    expect(store.draft(null).preferences).toMatchObject({ mode: 'hydrology', overrides: {}, camera: null })
    actions.setCamera(CAMERA)
    expect(store.draft(null).preferences).toMatchObject({ mode: 'hydrology', overrides: {}, camera: CAMERA })
  })

  it('has all of what was stored when that arrived late, with the clicks before it', () => {
    const { store, actions } = setUp()
    actions.setLayerVisible('barrios', true)
    store.complete(STORED)
    expect(read(store.draft(STORED))).toEqual({
      ...STORED,
      overrides: { ...STORED.overrides, overview: { layers: { ...STORED.overrides.overview.layers, barrios: { visible: true } } } },
    })
  })

  // A link hides how the person had arranged the mode. What they do with the whole mode is meant for all of it.
  it.each([
    ['is reset', ({ resetMode }) => resetMode(), undefined],
    ['is reset with every other', ({ resetAll }) => resetAll(), undefined],
    ['is reset and changed again', ({ resetMode, setLayerOpacity }) => { resetMode(); setLayerOpacity('municipios', 0.3) },
      { layers: { municipios: { opacity: 0.3 } } }],
    ['shows a preset', ({ applyPreset }) => applyPreset('boundaries'),
      { layers: { barrios: { visible: true, opacity: 0.5 }, water_infrastructure: { visible: false } } }],
    ['shows a saved view', ({ applyView }) => applyView({ mode: 'overview', layers: { water_infrastructure: { visible: true } } }),
      { layers: Object.fromEntries(['municipios', 'municipio_status', 'water_monitoring_sites', 'river_gauges'].map((id) => [id, { visible: false }])) }],
  ])('has nothing left of how a mode was arranged before when it %s', (_, act, overview) => {
    const { store, actions, state } = opened()
    store.quietly(() => actions.applyView(LINK))
    act(actions)
    expect(state().overrides.overview).toEqual(overview)
    const { preferences, settle } = store.draft(STORED)
    expect(preferences.overrides.overview).toEqual(overview)
    // What was done since the write is still to be written, and nothing twice.
    settle()
    actions.setLayerOpacity('water_infrastructure', 0.4)
    const other = { ...read({ preferences }), overrides: { overview: { layers: { barrios: { opacity: 0.7 } } } } }
    expect(store.draft(other).preferences.overrides.overview.layers).toEqual({ barrios: { opacity: 0.7 }, water_infrastructure: { opacity: 0.4 } })
  })

  it('has nothing left of one layer that is reset, and the rest of the mode as it was', () => {
    const stored = { ...STORED, overrides: { overview: { layers: { water_infrastructure: { opacity: 0.2 }, barrios: { opacity: 0.4 } } } } }
    const { store, actions } = opened(stored)
    store.quietly(() => actions.applyView(LINK))
    actions.resetMode('overview', 'water_infrastructure')
    expect(store.draft(stored).preferences.overrides).toEqual({ overview: { layers: { barrios: { opacity: 0.4 } } } })
  })

  it('has what a person took back, also when it was written in the meantime', () => {
    for (const isWritten of [false, true]) {
      const { store, actions, state } = opened()
      const before = state()
      actions.resetAll()
      let stored = STORED
      if (isWritten) {
        const { preferences, settle } = store.draft(STORED)
        settle()
        stored = read({ preferences })
        expect(stored.overrides).toEqual({})
      }
      // This is how a reset is undone: the older state, and then a change that is the person's own.
      actions.replace({ ...before, rail: { collapsed: true } })
      expect(store.getRevision()).toBe(1)
      actions.setRailCollapsed(false)
      expect(read(store.draft(stored)), String(isWritten)).toEqual(STORED)
    }
  })

  it('has a view that was shown just before a reset that was taken back', () => {
    const { store, actions, state } = opened()
    actions.applyView('view-1')
    const before = state()
    actions.resetMode()
    actions.replace({ ...before, rail: { collapsed: true } })
    actions.setRailCollapsed(false)
    expect(store.draft(STORED).preferences).toEqual(persistedState(before))
  })

  it('leaves out what is not known any more, once there is something to write', () => {
    const older = { ...STORED, theme: 'dark', overrides: { ...STORED.overrides, gone: { layers: {} } } }
    const { store, actions } = opened(older)
    expect(store.draft(older).preferences).toBe(older)
    actions.setMode('hazards')
    expect(read(store.draft(older))).toEqual({ ...STORED, mode: 'hazards' })
  })
})

// ── Any sequence of actions ──

function randomFrom(seed) {
  let value = seed
  return () => {
    value = (value * 1103515245 + 12345) % 2147483648
    return value / 2147483648
  }
}

describe('any sequence of actions', () => {
  const layerIds = FIXTURE.layers.map(({ id }) => id)
  const panelIds = FIXTURE.panels.map(({ id }) => id)

  // What the interface sends, and now and then what it never should.
  function argumentsFor(name, pick, chance) {
    const id = pick([...layerIds, ...layerIds, 'gone', undefined])
    const dock = pick(['left', 'right', 'bottom', 'top'])
    const flag = pick([true, false, undefined, 'x'])
    const number = pick([0, 0.5, 1, -3, 7.25, 12, 400, NaN])
    const window = pick([null, undefined, { from: '2026-12-01', to: '2026-12-20' }, { from: '2027-01-01', to: null }, { from: 'x', to: null }])
    const area = pick([null, undefined, { type: 'municipio', id: 'Ponce', name: 'Ponce' }, { type: 'watershed', id: 'HUC10:1', name: 'A' }, { type: 'x' }])
    const camera = pick([null, undefined, CAMERA, { ...CAMERA, zoom: 5 + chance() * 10 }, { ...CAMERA, center: [chance() * 900 - 450, 18] }, { center: 'x' }])
    const saved = pick([1, 2, 3, 4])
    return {
      setMode: [pick(['overview', 'hydrology', 'hazards', 'land_use', undefined])],
      setLayerVisible: [id, flag],
      setLayerOpacity: [id, number],
      setLayerFilter: [id, pick([null, undefined, { text: 'a ' }, { classes: ['active', 'dry', 'reservoir', 'x'] }, { values: { status: ['a', null, 5] } }, { needsReview: true }, 5])],
      setSubject: [id, pick(['drought', 'rainfall', undefined, 'x'])],
      setZoomRange: [id, pick([undefined, { minzoom: number }, { minzoom: 6, maxzoom: 12 }, { maxzoom: number }])],
      setLayerStyle: [id, pick([undefined, { size: number }, { color: '#AbCdEf', labels: flag }, { cluster: flag, color: undefined }])],
      moveLayer: [id, pick(['up', 'down', 'top', 'bottom', 0, 3, 99, 'x'])],
      isolateLayer: [id],
      showAll: [pick([undefined, [id, 'gone'], []])],
      hideAll: [pick([undefined, [id, 'gone'], []])],
      resetMode: [pick([undefined, 'hydrology', 'gone']), pick([undefined, id])],
      resetAll: [],
      setBasemap: [pick(['osm', 'satellite', 'local', undefined, 'gone'])],
      setTerrain: [flag],
      setAreaFilter: [area],
      setTime: [pick(['hazard', 'density', 'rainfall', 'x']), pick([window, '2026-09-18'])],
      setCamera: [camera],
      select: [pick([null, { ...SELECTION, layerId: id }])],
      selectGroup: [pick([null, { ...GROUP, layerId: id }])],
      clearSelection: [],
      openPanel: [pick([...panelIds, 'gone'])],
      closePanel: [pick([...panelIds, 'gone'])],
      movePanel: [pick([...panelIds, 'gone']), dock],
      resizeDock: [dock, number],
      setRailCollapsed: [flag],
      toggleFavourite: [id],
      addGroup: [{ name: pick(['A', ' B ', '', undefined]), layers: pick([undefined, [id, id]]), ...pick([{}, { id: `group-${saved}` }]) }],
      removeGroup: [`group-${saved}`],
      savePreset: [pick(['A', '', '💧'.repeat(90), { id: `preset-${saved}`, name: 'B' }])],
      applyPreset: [pick([`preset-${saved}`, 'boundaries', 'gone'])],
      removePreset: [`preset-${saved}`],
      saveView: [pick(['A', '', { id: `view-${saved}`, name: 'B' }, undefined])],
      applyView: [pick([`view-${saved}`, undefined, { camera }, { mode: 'hazards' }, { layers: { [id]: { visible: true } }, mode: 'hydrology' }])],
      removeView: [`view-${saved}`],
      setMapOnly: [flag],
      setStatus: [id, pick(['ready', { state: 'error', reason: 'network' }, 'x', null])],
      replace: [pick([undefined, { mode: 'hydrology', favourites: ['wells'] }])],
    }[name]
  }

  it('leaves a state that is valid, complete and shares what did not change', () => {
    const chance = randomFrom(20261223)
    const pick = (list) => list[Math.floor(chance() * list.length)]
    const { store, actions, state } = setUp()
    const names = Object.keys(actions)
    let told = 0
    store.subscribe(() => { told += 1 })
    let changes = 0
    for (let step = 0; step < 4000; step += 1) {
      const name = pick(names)
      // Starting over too often would hide what builds up.
      if (['resetAll', 'replace'].includes(name) && chance() < 0.8) continue
      const before = state()
      const args = argumentsFor(name, pick, chance)
      const what = `${step} ${name}(${JSON.stringify(args)})`
      actions[name](...args)
      const after = state()
      if (after !== before) {
        changes += 1
        expect(Object.keys(after).some((key) => after[key] !== before[key]), what).toBe(true)
        for (const key of Object.keys(after)) {
          if (after[key] !== before[key]) expect(JSON.stringify(after[key]), `${what} ${key}`).not.toBe(JSON.stringify(before[key]))
        }
        const saved = persistedState(after)
        expect(sanitize(JSON.parse(JSON.stringify(saved)), FIXTURE), what).toEqual({ state: saved, dropped: [] })
        expect(Object.isFrozen(after.overrides)).toBe(true)
      }
      expect(told, what).toBe(changes)
    }
    expect(changes).toBeGreaterThan(1500)
  })

  it('in two windows leaves in the store what both did, and in one window what is on its screen', () => {
    const chance = randomFrom(20261224)
    const pick = (list) => list[Math.floor(chance() * list.length)]
    const windows = [setUp(), setUp()]
    const names = Object.keys(windows[0].actions).filter((name) => name !== 'replace')
    let stored = persistedState(windows[0].state())
    const isWaiting = new Map()
    for (let step = 0; step < 600; step += 1) {
      // First one window alone, then with links, then both windows in turn.
      const { store, actions, state } = windows[step < 400 ? 0 : step % 2]
      const isLink = step >= 200 && chance() < 0.05
      const act = () => {
        const name = pick(names)
        actions[name](...argumentsFor(name, pick, chance))
        return name
      }
      const what = `${step} ${isLink ? store.quietly(act) : act()}`
      const before = stored
      const { preferences, settle } = store.draft(stored)
      if (step < 200) expect(preferences, what).toEqual(persistedState(state()))
      if (isLink && !isWaiting.get(store)) expect(preferences, what).toBe(before)
      const isWritten = chance() < 0.7
      // Now and then the person goes on while the write is on its way.
      const isBusy = chance() < 0.3
      if (isBusy) act()
      isWaiting.set(store, isBusy || (!isWritten && (isWaiting.get(store) || !isLink)))
      if (isWritten) {
        settle()
        stored = JSON.parse(JSON.stringify(preferences))
      }
      expect(sanitize(stored, FIXTURE), what).toEqual({ state: stored, dropped: [] })
      if (!isBusy) expect(state().views, what).toEqual(preferences.views)
    }
  })
})
