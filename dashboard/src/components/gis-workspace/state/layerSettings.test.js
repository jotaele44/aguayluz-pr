import { describe, expect, it } from 'vitest'
import { arrange, registryIndex, selectorsFor } from './layerSettings.js'
import { FIXTURE } from './registry.fixture.js'
import { createWorkspaceStore } from './workspaceStore.js'

const index = registryIndex(FIXTURE)
const select = selectorsFor(FIXTURE)
const stateOf = (initial) => createWorkspaceStore({ registry: FIXTURE, initial }).getState()
const idsIn = (state, band) => select.layers(state).filter((layer) => layer.band === band).map((layer) => layer.id)

describe('what is known about a registry', () => {
  it('is worked out once', () => {
    expect(registryIndex(FIXTURE)).toBe(index)
    expect(selectorsFor(FIXTURE)).toBe(select)
  })

  it('knows no mode that cannot be selected', () => {
    expect([...index.modes.keys()]).toEqual(['overview', 'hydrology', 'hazards'])
  })

  it('puts a layer into the band of what is seen of it, not of its click area or its names', () => {
    expect(index.bands.get('municipios')).toBe('lines')
    expect(index.bands.get('watersheds')).toBe('lines')
    expect(index.bands.get('municipio_status')).toBe('areas')
    expect(index.bands.get('wells')).toBe('points')
  })

  it('puts a layer that is nothing but names into the band of names', () => {
    const names = { ...FIXTURE.layers[0], id: 'names', style: () => [{ id: 'names-label', band: 'labels' }] }
    expect(registryIndex({ ...FIXTURE, layers: [...FIXTURE.layers, names] }).bands.get('names')).toBe('labels')
  })

  it('collects the classes of every subject', () => {
    expect([...index.classIds.get('municipio_status')].sort()).toEqual(['dry', 'other', 'rain_0', 'rain_1', 'wet'])
  })
})

describe('arrange', () => {
  it('keeps the wanted order and puts what it does not name above its usual neighbour', () => {
    expect(arrange(['a', 'b', 'c', 'd'], ['d', 'b'])).toEqual(['a', 'd', 'b', 'c'])
    expect(arrange(['a', 'b', 'c', 'd'], ['b', 'd', 'a'])).toEqual(['b', 'c', 'd', 'a'])
    expect(arrange(['a', 'b', 'c'], [])).toEqual(['a', 'b', 'c'])
    expect(arrange(['a', 'b', 'c'], ['c', 'x', 'c', 'a'])).toEqual(['c', 'a', 'b'])
  })
})

describe('the settings in force', () => {
  it('come from the registry, then from the mode, then from the person', () => {
    const settings = { opacity: 0.9, style: { labels: true } }
    const state = stateOf({ mode: 'hydrology', overrides: { hydrology: { layers: { wells: settings } } } })
    expect(select.layer(state, 'wells')).toEqual({
      id: 'wells',
      band: 'points',
      visible: true, // the mode
      opacity: 0.9, // the person; the mode says 0.4, the registry 0.6
      filter: { classes: ['active'] },
      subject: null,
      minzoom: 5,
      maxzoom: 22, // the registry
      style: { color: null, size: 1.5, labels: true, cluster: false }, // one of each
      overridden: true,
    })
    expect(select.layer(stateOf({ mode: 'hydrology' }), 'wells')).toMatchObject({ opacity: 0.4, overridden: false })
    expect(select.layer(stateOf(), 'wells')).toMatchObject({ visible: false, opacity: 0.6, filter: null })
    // A mode that names no subject gets the first one.
    expect(select.layer(stateOf({ mode: 'hazards' }), 'municipio_status').subject).toBe('drought')
  })

  it('has every layer in draw order, band by band', () => {
    expect(select.layers(stateOf()).map((layer) => layer.id)).toEqual([
      'relief', 'municipio_status', 'waterbodies', 'watersheds', 'municipios', 'barrios', 'wells', 'water_monitoring_sites', 'water_infrastructure',
      'service_events', 'river_gauges', 'other_alerts', 'hazard_alerts',
    ])
  })

  it('follows the order of the mode, and in it the order of the person', () => {
    const wellsOnTop = (state) => {
      const points = idsIn(state, 'points')
      expect([...points].sort()).toEqual(idsIn(stateOf(), 'points').sort())
      return points.indexOf('wells') > points.indexOf('hazard_alerts')
    }
    expect(wellsOnTop(stateOf())).toBe(false)
    expect(wellsOnTop(stateOf({ mode: 'hydrology' }))).toBe(true)
    const order = { points: ['wells', 'hazard_alerts'] }
    expect(wellsOnTop(stateOf({ mode: 'hydrology', overrides: { hydrology: { layers: {}, order } } }))).toBe(false)
  })

  it('gives a layer that nobody touched the same object again', () => {
    const store = createWorkspaceStore({ registry: FIXTURE })
    const before = select.layers(store.getState())
    store.actions.setLayerOpacity('wells', 0.3)
    const after = select.layers(store.getState())
    for (const layer of before.filter(({ id }) => id !== 'wells')) expect(after).toContain(layer)
    expect(after).not.toContain(before.find(({ id }) => id === 'wells'))
    store.actions.setCamera({ center: [-66, 18], zoom: 9, bearing: 0, pitch: 0 })
    expect(select.layers(store.getState())).toBe(after)
  })

  it('gives a layer that looks the same after a change of mode the same object', () => {
    const own = selectorsFor({ ...FIXTURE }) // what other tests asked for would be remembered too
    const overview = own.layers(stateOf())
    const hazards = own.layers(stateOf({ mode: 'hazards' }))
    const same = hazards.filter((layer) => overview.includes(layer)).map(({ id }) => id)
    expect(same).toEqual(['relief', 'waterbodies', 'watersheds', 'barrios', 'wells', 'service_events', 'other_alerts'])
    expect(own.layers(stateOf())).toBe(overview)
  })

  it('knows no layer that is not registered', () => {
    for (const id of ['cave_karst', '__proto__', 'constructor', undefined]) expect(select.layer(stateOf(), id)).toBeNull()
  })

  it('gives the basemap and the terrain switch', () => {
    expect(select.basemap(stateOf())).toBe('osm')
    expect(select.basemap(stateOf({ mode: 'hydrology' }))).toBe('satellite')
    expect(select.basemap(stateOf({ overrides: { overview: { basemap: 'local' } } }))).toBe('local')
    expect(select.terrain(stateOf())).toBe(false)
    expect(select.terrain(stateOf({ overrides: { overview: { layers: { relief: { visible: true } } } } }))).toBe(true)
  })
})
