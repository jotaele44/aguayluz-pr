import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OVERLAY_REFRESH_MS } from '@/lib/nws-cloudgis-overlays'
import { StrictMap } from '@/test/strictMap'
import { REGISTRY } from '../registry/index.js'
import { selectorsFor } from '../state/layerSettings.js'
import { BANDS } from './drawOrder.js'
import { createLayerRuntime } from './layerRuntime.js'
import { LOCAL_ORDER, mapStyle } from './localBasemap.js'

const select = selectorsFor(REGISTRY)
const MODES = REGISTRY.modes.filter(({ selectable }) => selectable).map(({ id }) => id)

// ── What is asked for ──

const square = (x, y) => [[[x, y], [x + 0.1, y], [x + 0.1, y + 0.1], [x, y + 0.1], [x, y]]]
const feature = (properties, type = 'Point', coordinates = [-66.1, 18.4]) => ({ type: 'Feature', properties, geometry: { type, coordinates } })
const DATA = {
  // A layer that has nothing to draw is not put on the map, so each one has something.
  ...Object.fromEntries(REGISTRY.layers.filter(({ source }) => !source).map(({ id }) => [id, [feature({})]])),
  municipios: [feature({ geoid: '72113', name: 'Ponce' }, 'Polygon', square(-66.6, 18))],
  power_assets: [feature({ asset_id: 'P1', asset_subtype: 'Substation' }), feature({ asset_id: 'P2', asset_subtype: 'Generation (Coal)' }, 'Point', [-66.2, 18.3])],
  hazard_alerts: [
    feature({ alert_id: 'H1', severity: 3, coord_confidence: 'municipio', municipalities: ['Ponce'] }),
    feature({ alert_id: 'H2', severity: 5, coord_confidence: 'municipio', municipalities: ['Yauco'] }),
  ],
  watersheds: [feature({ id: '2101000201', level: 'huc10', name: 'Río' }, 'Polygon', square(-66.4, 18.1))],
  streams_canals: [feature({ id: 7, flow_type: 'stream' }, 'LineString', [[-66, 18], [-66.1, 18.1]])],
}

/** The arguments of `sync` for a mode, with changes to single layers: `{ power_assets: { opacity: 0.5 } }`. */
function wanted(mode = 'overview', changes = {}, more = {}) {
  const state = { mode, overrides: {} }
  const layers = select.layers(state).map((layer) => {
    const { style, ...rest } = changes[layer.id] ?? {}
    return { ...layer, ...rest, style: { ...layer.style, ...style } }
  })
  const terrain = layers.find(({ id }) => id === 'hillshade').visible
  return { layers, data: DATA, basemap: select.basemap(state), terrain, selection: null, group: null, active: true, ...more }
}

/** The registry with another style function for one layer. */
const registryWith = (id, style) => ({
  ...REGISTRY, layerById: { ...REGISTRY.layerById, [id]: { ...REGISTRY.layerById[id], style } },
})

// ── What is there ──

const layersOf = (map, id) => map.style.layers.filter((layer) => layer.source === `src-${id}`)
const isShown = (layer) => layer.layout.visibility === 'visible'
const picture = (map, without) => structuredClone(map.style.layers.filter((layer) => layer.source !== `src-${without}`))
const callsOf = (map, name) => map.calls.filter(([call]) => call === name)
const made = (map, run) => {
  map.calls.length = 0
  run()
  return map.calls.map(([name, id]) => [name, id])
}

const base = mapStyle()
const municipiosFile = { type: 'FeatureCollection', features: DATA.municipios }
const START = { ...base, sources: { ...base.sources, 'local-municipios': { type: 'geojson', data: municipiosFile } } }

describe('createLayerRuntime', () => {
  let map, runtime, statuses, clock

  const start = (options = {}) => createLayerRuntime(map, {
    registry: REGISTRY, onStatus: (id, status) => statuses.push([id, status]), now: () => clock, ...options,
  })
  const statusOf = (id) => statuses.filter(([layerId]) => layerId === id).at(-1)?.[1]

  beforeEach(() => {
    vi.useFakeTimers()
    // An error that nobody expected fails the test: the runtime writes each one here.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    clock = Date.UTC(2026, 8, 1)
    statuses = []
    map = new StrictMap()
    runtime = start()
    map.load(START)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })
  const expectNoErrors = () => expect(console.error.mock.calls).toEqual([])

  describe('the start', () => {
    it('waits for the style and then draws what was asked for last', () => {
      map = new StrictMap()
      runtime = start()
      runtime.sync(wanted('energy'))
      runtime.sync(wanted('geology'))
      expect(map.calls).toEqual([])
      map.load(START)
      expect(layersOf(map, 'aquifers').some(isShown)).toBe(true)
      expect(layersOf(map, 'power_assets')).toEqual([])
      expectNoErrors()
    })

    it('puts the municipio names of the local basemap on the map', async () => {
      await vi.waitFor(() => expect(map.getSource('local-names').data.features).toHaveLength(1))
      expect(map.getSource('local-names').data.features[0].properties.name).toBe('Ponce')
    })

    it('can come after the style has loaded', async () => {
      map = new StrictMap()
      map.load(START)
      runtime = start()
      await vi.waitFor(() => expect(map.getSource('local-names').data.features).toHaveLength(1))
      runtime.sync(wanted('energy'))
      expect(layersOf(map, 'power_assets').some(isShown)).toBe(true)
      expectNoErrors()
    })

    it('adds nothing for a layer that has never been shown', () => {
      runtime.sync(wanted('energy'))
      const sources = Object.keys(map.style.sources).filter((id) => id.startsWith('src-'))
      expect(sources.sort()).toEqual(['src-municipios', 'src-osm', 'src-power_assets'])
      expectNoErrors()
    })
  })

  describe('order', () => {
    // Read from the map: the ground, then band after band, and inside a band the draw order of the layers.
    function expectOrder({ layers }) {
      const ids = map.getLayersOrder()
      expect(ids.slice(0, LOCAL_ORDER.length)).toEqual(LOCAL_ORDER)
      const rank = new Map(layers.map(({ id }, index) => [id, index]))
      const places = ids.slice(LOCAL_ORDER.length).map((id) => {
        const layerId = id.slice(0, id.lastIndexOf('-'))
        if (REGISTRY.basemaps.some((basemap) => basemap.id === layerId)) return [BANDS.indexOf('basemap'), 0]
        if (layerId === 'selection') return [BANDS.indexOf('overlay'), 0]
        const { band } = REGISTRY.layerById[layerId].style({ style: {} }).find((part) => part.id === id)
        return [BANDS.indexOf(band), rank.get(layerId)]
      })
      expect(places.flat().every((place) => place >= 0)).toBe(true)
      expect(places).toEqual([...places].sort((a, b) => a[0] - b[0] || a[1] - b[1]))
    }

    it('is right after every change of mode, whatever was shown before', () => {
      for (const mode of [...MODES, ...MODES.toReversed()]) {
        const next = wanted(mode)
        runtime.sync(next)
        expectOrder(next)
        for (const { id, visible } of next.layers) {
          const drawn = layersOf(map, id)
          expect(drawn.every((layer) => isShown(layer) === visible), `${mode}: ${id}`).toBe(true)
          expect(drawn.length > 0 || !visible, `${mode}: ${id}`).toBe(true)
        }
      }
      expectNoErrors()
    })

    it('is right with every layer on, for each subject', () => {
      const all = Object.fromEntries(REGISTRY.layers.map(({ id }) => [id, { visible: true, style: { labels: true } }]))
      for (const subject of ['drought', 'event_density', 'rainfall']) {
        const next = wanted('overview', { ...all, municipio_status: { visible: true, subject } })
        runtime.sync(next)
        expectOrder(next)
      }
      expectNoErrors()
    })

    // The second pair is of layers that the switch for withheld layers cannot take off the map.
    it.each([
      ['water_infrastructure', {}, 'tanks', 'treatment_plants'],
      ['hydrology', { springs: { visible: true }, inventory_gauges: { visible: true } }, 'inventory_gauges', 'springs'],
    ])('moves one style layer when one layer moves: in %s', (mode, changes, moved, target) => {
      const next = wanted(mode, changes)
      runtime.sync(next)
      const order = next.layers.map(({ id }) => id)
      const [from, to] = [order.indexOf(moved), order.indexOf(target)]
      const layers = [...next.layers]
      layers.splice(to, 0, ...layers.splice(from, 1))
      expect(made(map, () => runtime.sync({ ...next, layers }))).toEqual([['moveLayer', `${moved}-dot`]])
      expectOrder({ layers })
    })

    it('leaves what the spatial tools add on top', () => {
      runtime.sync(wanted('energy'))
      map.addSource('measure', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      map.addLayer({ id: 'measure-line', type: 'line', source: 'measure' })
      for (const mode of MODES) runtime.sync(wanted(mode, {}, { selection: { layerId: 'power_assets', featureId: 'P1' } }))
      expect(map.getLayersOrder().at(-1)).toBe('measure-line')
      expectNoErrors()
    })
  })

  describe('the difference', () => {
    it('is nothing when the same is asked again', () => {
      for (const mode of MODES) {
        runtime.sync(wanted(mode, {}, { selection: { layerId: 'power_assets', featureId: 'P1' } }))
        const again = wanted(mode, {}, { selection: { layerId: 'power_assets', featureId: 'P1' } })
        expect(made(map, () => runtime.sync(again)), mode).toEqual([])
        expect(made(map, () => runtime.sync({ ...again, layers: structuredClone(again.layers) })), mode).toEqual([])
      }
    })

    it('hides one layer and touches no other', () => {
      runtime.sync(wanted())
      const others = picture(map, 'power_assets')
      const calls = made(map, () => runtime.sync(wanted('overview', { power_assets: { visible: false } })))
      expect(calls).toEqual(['cluster', 'dot', 'count'].map((part) => ['setLayoutProperty', `power_assets-${part}`]))
      expect(layersOf(map, 'power_assets').some(isShown)).toBe(false)
      expect(picture(map, 'power_assets')).toEqual(others)
    })

    it('shows a layer again without another download', () => {
      runtime.sync(wanted())
      runtime.sync(wanted('overview', { power_assets: { visible: false } }))
      expect(made(map, () => runtime.sync(wanted())))
        .toEqual(['cluster', 'dot', 'count'].map((part) => ['setLayoutProperty', `power_assets-${part}`]))
    })

    it('gives new features once, and waits with those of a hidden layer', () => {
      runtime.sync(wanted())
      const data = { ...DATA, power_assets: DATA.power_assets.slice(1) }
      expect(made(map, () => runtime.sync(wanted('overview', {}, { data })))).toEqual([['setData', 'src-power_assets']])
      expect(map.getSource('src-power_assets').data.features).toEqual(data.power_assets)
      const later = { ...DATA, power_assets: [] }
      const calls = made(map, () => runtime.sync(wanted('overview', { power_assets: { visible: false } }, { data: later })))
      expect(calls.map(([name]) => name)).not.toContain('setData')
      expect(made(map, () => runtime.sync(wanted('overview', {}, { data: later })))).toContainEqual(['setData', 'src-power_assets'])
    })

    it('puts a layer on the map as soon as there is something of it to draw', () => {
      runtime.sync(wanted('energy', {}, { data: {} }))
      expect(map.getSource('src-power_assets')).toBeUndefined()
      expect(layersOf(map, 'power_assets')).toEqual([])
      expect(made(map, () => runtime.sync(wanted('energy', {}, { data: { power_assets: [] } })))).toEqual([])
      runtime.sync(wanted('energy'))
      expect(layersOf(map, 'power_assets').every(isShown)).toBe(true)
      expect(layersOf(map, 'power_assets')).toHaveLength(3)
      expectNoErrors()
    })

    it('draws a layer that has lost its data as empty', () => {
      runtime.sync(wanted('energy'))
      runtime.sync(wanted('energy', {}, { data: {} }))
      expect(map.getSource('src-power_assets').data.features).toEqual([])
      expect(made(map, () => runtime.sync(wanted('energy', {}, { data: undefined })))).toEqual([])
      expectNoErrors()
    })

    it('changes only the opacities of a layer that fades', () => {
      runtime.sync(wanted())
      const before = picture(map)
      const calls = made(map, () => runtime.sync(wanted('overview', { power_assets: { opacity: 0.5 } })))
      expect(calls.every(([name, id]) => name === 'setPaintProperty' && id.startsWith('power_assets-'))).toBe(true)
      expect(map.getLayer('power_assets-dot').paint['circle-opacity']).toBeCloseTo(0.45)
      runtime.sync(wanted())
      const paintless = (layers) => layers.map(({ paint: _paint, ...rest }) => rest)
      expect(paintless(picture(map))).toEqual(paintless(before))
      expect(map.getLayer('power_assets-dot').paint['circle-opacity']).toBe(0.9)
      expect(map.getLayer('power_assets-dot').paint).not.toHaveProperty('circle-stroke-opacity')
    })

    it('switches the bubbles of one layer', () => {
      runtime.sync(wanted())
      expect(map.getSource('src-power_assets').spec).toMatchObject({ cluster: true, clusterMaxZoom: 10, clusterRadius: 36 })
      const calls = made(map, () => runtime.sync(wanted('overview', { power_assets: { style: { cluster: false } } })))
      expect(calls).toEqual([['setClusterOptions', 'src-power_assets']])
      expect(map.getSource('src-power_assets').getClusterOptions().cluster).toBe(false)
      expect(map.getSource('src-water_infrastructure').getClusterOptions().cluster).toBe(true)
    })

    it('keeps the radius of the bubbles for a layer that starts without them', () => {
      runtime.sync(wanted('overview', { power_assets: { style: { cluster: false } } }))
      expect(map.getSource('src-power_assets').spec).toMatchObject({ cluster: false, clusterMaxZoom: 10, clusterRadius: 36 })
    })
  })

  describe('zoom range', () => {
    it('reaches the closest zoom of the map', () => {
      runtime.sync(wanted('energy'))
      expect(map.getLayer('power_assets-dot')).toMatchObject({ minzoom: 5, maxzoom: 24 })
    })

    it('is the narrower one of the layer and its part', () => {
      runtime.sync(wanted('water_infrastructure', { dams: { minzoom: 6, maxzoom: 15 } }))
      expect(map.getLayer('dams-dot')).toMatchObject({ minzoom: 6, maxzoom: 15 })
      expect(map.getLayer('dams-label')).toMatchObject({ minzoom: 10, maxzoom: 15 })
      expect(made(map, () => runtime.sync(wanted('water_infrastructure', { dams: { minzoom: 6, maxzoom: 22 } }))))
        .toEqual([['setLayerZoomRange', 'dams-dot'], ['setLayerZoomRange', 'dams-label']])
      expect(map.getLayer('dams-dot').maxzoom).toBe(24)
    })

    it('may end sooner for one part', () => {
      const { style } = REGISTRY.layerById.dams
      runtime.destroy()
      runtime = start({ registry: registryWith('dams', (ctx) => style(ctx).map((part) => ({ ...part, maxzoom: 12 }))) })
      runtime.sync(wanted('water_infrastructure', { dams: { maxzoom: 15 } }))
      expect(map.getLayer('dams-dot').maxzoom).toBe(12)
      runtime.sync(wanted('water_infrastructure', { dams: { maxzoom: 9 } }))
      expect(map.getLayer('dams-dot').maxzoom).toBe(9)
    })
  })

  describe('a selected class', () => {
    const group = { layerId: 'power_assets', field: 'asset_subtype', value: 'coal' }

    it('dims the rest of its own layer and nothing else', () => {
      runtime.sync(wanted())
      const others = picture(map, 'power_assets')
      runtime.sync(wanted('overview', {}, { group }))
      expect(map.getSource('src-power_assets').data.features.map(({ properties }) => properties.dimmed)).toEqual([true, undefined])
      expect(map.getLayer('power_assets-dot').paint['circle-opacity'])
        .toEqual(['*', 0.9, ['case', ['==', ['get', 'dimmed'], true], 0.25, 1]])
      expect(picture(map, 'power_assets')).toEqual(others)
      const next = { ...group, value: 'substation' }
      expect(made(map, () => runtime.sync(wanted('overview', {}, { group: next })))).toEqual([['setData', 'src-power_assets']])
      runtime.sync(wanted())
      expect(map.getSource('src-power_assets').data.features).toEqual(DATA.power_assets)
      expect(map.getLayer('power_assets-dot').paint['circle-opacity']).toBe(0.9)
      expectNoErrors()
    })
  })

  describe('names on areas', () => {
    it('have no layer of their own until somebody wants them', () => {
      runtime.sync(wanted('energy'))
      expect(layersOf(map, 'municipios').map(({ id }) => id)).toEqual(['municipios-hit', 'municipios-line'])
      runtime.sync(wanted('energy', { municipios: { style: { labels: true } } }))
      expect(map.getLayersOrder().indexOf('municipios-label')).toBeGreaterThan(map.getLayersOrder().indexOf('power_assets-dot'))
      runtime.sync(wanted('energy'))
      expect(map.getLayer('municipios-label').layout['text-field']).toBe('')
      expectNoErrors()
    })

    it('stand once in each area', () => {
      runtime.sync(wanted('energy', { municipios: { style: { labels: true } } }))
      expect(map.getSource('src-municipios').data.features.map(({ geometry }) => geometry.type)).toEqual(['Polygon', 'Point'])
      expect(map.getLayer('municipios-label').filter).toEqual(['has', 'name_width'])
      runtime.sync(wanted('energy'))
      expect(map.getSource('src-municipios').data.features).toBe(DATA.municipios)
      expect(map.getLayer('municipios-label')).not.toHaveProperty('filter')
      expectNoErrors()
    })
  })

  describe('a layer that cannot be drawn', () => {
    const paintOf = (color) => () => [{ id: 'power_assets-dot', band: 'points', type: 'circle', layout: {}, paint: { 'circle-color': color } }]

    it.each([
      ['a paint the engine refuses', paintOf('not a colour')],
      ['an exception', () => { throw new Error('no style') }],
    ])('does not stop the others: %s', (_, style) => {
      runtime.destroy()
      runtime = start({ registry: registryWith('power_assets', style) })
      runtime.sync(wanted())
      expect(layersOf(map, 'power_assets')).toEqual([])
      expect(layersOf(map, 'hazard_alerts')).toEqual([])
      expect(layersOf(map, 'municipios')).toHaveLength(2)
      expect(layersOf(map, 'service_events')).toHaveLength(1)
      expect(statusOf('power_assets')).toEqual({ state: 'error', reason: 'not_drawn' })
      expect(statuses.filter(([, { state }]) => state === 'error')).toHaveLength(1)
      expect(console.error).toHaveBeenCalled()
    })

    it('is offered to the engine again only after a change', () => {
      let color = 'not a colour'
      runtime.destroy()
      runtime = start({ registry: registryWith('power_assets', () => paintOf(color)()) })
      runtime.sync(wanted())
      expect(made(map, () => runtime.sync(wanted()))).toEqual([])
      expect(statusOf('power_assets').state).toBe('error')
      // Nothing of it is on the map, so there is nothing to hide.
      expect(made(map, () => runtime.sync(wanted('overview', { power_assets: { visible: false } })))).toEqual([])
      color = '#ffffff'
      runtime.sync(wanted())
      expect(layersOf(map, 'power_assets')).toHaveLength(1)
      expect(statusOf('power_assets')).toEqual({ state: 'ready' })
    })

    // What the engine refused once it may take later: its graphics context was lost, or it was short of memory.
    describe('that the engine refused once', () => {
      const refuseOnce = (id) => {
        const { addLayer } = map
        map.addLayer = (layer, before) => {
          if (layer.id !== id) return addLayer.call(map, layer, before)
          map.addLayer = addLayer
          throw new Error('out of memory')
        }
      }
      const open = () => {
        refuseOnce('barrios-line')
        runtime.sync(wanted('overview', { barrios: { visible: true } }))
        expect(layersOf(map, 'barrios')).toEqual([])
        expect(statusOf('barrios')).toEqual({ state: 'error', reason: 'not_drawn' })
      }

      it('is drawn when the layer is switched off and on again', () => {
        open()
        runtime.sync(wanted('overview', { barrios: { visible: false } }))
        runtime.sync(wanted('overview', { barrios: { visible: true } }))
        expect(layersOf(map, 'barrios').map(isShown)).toEqual([true])
        expect(statusOf('barrios')).toEqual({ state: 'ready' })
      })

      it('is drawn when somebody asks for it again, and nothing else is written', () => {
        open()
        expect(made(map, () => runtime.redraw('barrios'))).toEqual([['addLayer', 'barrios-line']])
        expect(layersOf(map, 'barrios').map(isShown)).toEqual([true])
        expect(statusOf('barrios')).toEqual({ state: 'ready' })
        expect(made(map, () => runtime.redraw('barrios'))).toEqual([])
      })

      it('says nothing new when it is refused again', () => {
        open()
        refuseOnce('barrios-line')
        const before = statuses.length
        runtime.redraw('barrios')
        expect(statuses).toHaveLength(before)
        expect(statusOf('barrios')).toEqual({ state: 'error', reason: 'not_drawn' })
      })

      it('gets its data again when that was what the engine could not read', () => {
        runtime.sync(wanted('energy'))
        map.fire('error', { sourceId: 'src-power_assets', error: new Error('Input data is not a valid GeoJSON object.') })
        expect(statusOf('power_assets')).toEqual({ state: 'error', reason: 'not_drawn' })
        expect(made(map, () => runtime.redraw('power_assets'))).toEqual([['setData', 'src-power_assets']])
        expect(statusOf('power_assets')).toEqual({ state: 'ready' })
      })

      it('gets its data again after it was hidden as well', () => {
        runtime.sync(wanted('energy'))
        map.fire('error', { sourceId: 'src-power_assets', error: new Error('Input data is not a valid GeoJSON object.') })
        runtime.sync(wanted('energy', { power_assets: { visible: false } }))
        const calls = made(map, () => runtime.sync(wanted('energy')))
        expect(calls.filter(([name]) => name === 'setData')).toEqual([['setData', 'src-power_assets']])
        expect(statusOf('power_assets')).toEqual({ state: 'ready' })
      })
    })

    it('keeps its last good look when a change is refused, and takes the next good one whole', () => {
      let color = '#ffffff'
      runtime.destroy()
      runtime = start({ registry: registryWith('power_assets', () => paintOf(color)()) })
      runtime.sync(wanted())
      color = 'not a colour'
      runtime.sync(wanted('overview', { power_assets: { opacity: 0.5 } }))
      expect(map.getLayer('power_assets-dot').paint).toMatchObject({ 'circle-color': '#ffffff', 'circle-opacity': 0.5 })
      expect(statusOf('power_assets').state).toBe('error')
      runtime.sync(wanted('overview', { power_assets: { opacity: 0.6 } })) // the bad colour is still there
      expect(map.getLayer('power_assets-dot').paint['circle-opacity']).toBe(0.6)
      expect(statusOf('power_assets').state).toBe('error')
      color = '#ffffff'
      runtime.sync(wanted('overview', { power_assets: { opacity: 0.6 } }))
      expect(statusOf('power_assets').state).toBe('ready')
    })

    it('says so when the engine cannot read its data, until it gets other data', () => {
      runtime.sync(wanted('energy'))
      map.fire('error', { sourceId: 'src-power_assets', error: new Error('Input data is not a valid GeoJSON object.') })
      expect(statusOf('power_assets')).toEqual({ state: 'error', reason: 'not_drawn' })
      runtime.sync(wanted('energy'))
      expect(statusOf('power_assets').state).toBe('error')
      runtime.sync(wanted('energy', {}, { data: { ...DATA, power_assets: [] } }))
      expect(statusOf('power_assets').state).toBe('ready')
    })

    it('leaves what belongs to others to the console', () => {
      runtime.sync(wanted('energy'))
      const before = statuses.length
      const error = new Error('something in a tool')
      map.fire('error', { sourceId: 'measure', error })
      expect(statuses).toHaveLength(before)
      expect(console.error.mock.calls).toEqual([[error]])
    })

    it('names the local basemap when its files are missing', () => {
      map.fire('error', { sourceId: 'local-municipios', error: Object.assign(new Error('Not Found'), { status: 404 }) })
      expect(statusOf('local')).toEqual({ state: 'error', reason: 'http_404' })
    })
  })

  describe('layers from the network', () => {
    const arrive = (id) => map.fire('sourcedata', { sourceId: `src-${id}`, tile: { state: 'loaded' } })
    const fail = (id) => {
      map.settled.add(`src-${id}`)
      map.fire('error', { sourceId: `src-${id}`, tile: { state: 'errored' }, error: new TypeError('Failed to fetch') })
    }

    it('say whether their pictures arrive, the basemap as well', () => {
      runtime.sync(wanted('hazards', { nws_radar: { visible: true } }))
      expect(statusOf('osm')).toEqual({ state: 'loading' })
      expect(statusOf('nws_radar')).toEqual({ state: 'loading' })
      expect(statusOf('nws_warnings')).toBeUndefined()
      arrive('osm')
      arrive('osm')
      fail('nws_radar')
      expect(statuses.filter(([id]) => id === 'osm').map(([, { state }]) => state)).toEqual(['loading', 'ready'])
      expect(statusOf('nws_radar')).toEqual({ state: 'error', reason: 'network' })
      runtime.sync(wanted('hazards'))
      expect(statusOf('nws_radar')).toEqual({ state: 'idle' })
      expectNoErrors()
    })

    it('say nothing more once they are hidden', () => {
      runtime.sync(wanted('hazards', { nws_radar: { visible: true } }))
      runtime.sync(wanted('hazards'))
      fail('nws_radar')
      expect(statusOf('nws_radar')).toEqual({ state: 'idle' })
      expectNoErrors()
    })

    it('are not asked for with the local basemap', () => {
      runtime.sync(wanted('energy', {}, { basemap: 'local' }))
      expect(Object.values(map.style.sources).map(({ spec }) => spec.type).filter((type) => type !== 'geojson')).toEqual([])
    })

    it('change places when the basemap is changed', () => {
      runtime.sync(wanted('energy'))
      runtime.sync(wanted('energy', {}, { basemap: 'satellite' }))
      expect(layersOf(map, 'osm').some(isShown)).toBe(false)
      expect(layersOf(map, 'satellite').every(isShown)).toBe(true)
      expect(statusOf('osm')).toEqual({ state: 'idle' })
      expect(map.getLayer('satellite-raster').paint['raster-opacity']).toBe(1)
    })

    const isGroundShown = () => map.getLayer('local-land').layout?.visibility !== 'none'

    it('cover the ground of the map, which is back whenever they may be missing', () => {
      runtime.sync(wanted())
      expect(isGroundShown()).toBe(true)
      map.fire('idle')
      expect(isGroundShown()).toBe(false)
      runtime.sync(wanted('overview', {}, { basemap: 'satellite' }))
      expect(isGroundShown()).toBe(true)
      map.fire('idle')
      expect(isGroundShown()).toBe(false)
      runtime.sync(wanted('overview', {}, { basemap: 'local' }))
      map.fire('idle')
      expect(isGroundShown()).toBe(true)
      expectNoErrors()
    })

    it('cover nothing when the engine refuses them', () => {
      runtime.destroy()
      const basemaps = REGISTRY.basemaps.map((basemap) => ({ ...basemap, source: basemap.source && { ...basemap.source, tiles: 'no list' } }))
      runtime = start({ registry: { ...REGISTRY, basemaps } })
      runtime.sync(wanted())
      expect(statusOf('osm')).toEqual({ state: 'error', reason: 'not_drawn' })
      map.fire('idle')
      expect(isGroundShown()).toBe(true)
    })

    it('say again when newer pictures have arrived, so that their age can be shown', () => {
      const radar = { nws_radar: { visible: true } }
      const heard = () => statuses.filter(([id]) => id === 'nws_radar').map(([, { state }]) => state)
      runtime.sync(wanted('hazards', radar))
      arrive('nws_radar')
      arrive('nws_radar')
      expect(heard()).toEqual(['loading', 'ready'])
      clock += OVERLAY_REFRESH_MS
      vi.advanceTimersByTime(OVERLAY_REFRESH_MS)
      expect(callsOf(map, 'setTiles')).toHaveLength(1)
      expect(heard().at(-1)).not.toBe('error')
      const before = heard().length
      arrive('nws_radar')
      arrive('nws_radar')
      expect(heard().slice(before)).toEqual(['ready'])
    })

    it('are refreshed while they are visible and the map is on screen', () => {
      const radar = { nws_radar: { visible: true } }
      const pass = (ms) => { clock += ms; vi.advanceTimersByTime(ms) }
      runtime.sync(wanted('hazards', radar))
      map.calls.length = 0
      pass(OVERLAY_REFRESH_MS - 1)
      expect(map.calls).toEqual([])
      pass(1)
      expect(map.calls.map(([name, id]) => [name, id])).toEqual([['setTiles', 'src-nws_radar']])
      pass(OVERLAY_REFRESH_MS)
      expect(callsOf(map, 'setTiles')).toHaveLength(2)
      expect(callsOf(map, 'setTiles')[0][2]).not.toEqual(callsOf(map, 'setTiles')[1][2])

      runtime.sync(wanted('hazards', radar, { active: false }))
      expect(vi.getTimerCount()).toBe(0)
      pass(3 * OVERLAY_REFRESH_MS)
      expect(callsOf(map, 'setTiles')).toHaveLength(2)
      runtime.sync(wanted('hazards', radar)) // back on screen: the old picture is not shown as a new one
      expect(callsOf(map, 'setTiles')).toHaveLength(3)

      runtime.sync(wanted('hazards'))
      expect(vi.getTimerCount()).toBe(0)
      pass(OVERLAY_REFRESH_MS)
      expect(callsOf(map, 'setTiles')).toHaveLength(3)
    })
  })

  describe('terrain', () => {
    const terrainCalls = () => map.calls.filter(([name]) => name === 'setTerrain' || name === 'easeTo')

    it('touches neither mesh nor camera at a start without it', () => {
      runtime.sync(wanted())
      runtime.sync(wanted('hydrology'))
      expect(terrainCalls()).toEqual([])
    })

    it('is drawn at a start with it', () => {
      runtime.sync(wanted('terrain'))
      expect(terrainCalls()).toEqual([['setTerrain', { source: 'src-hillshade', exaggeration: 1.3 }]])
      expectNoErrors()
    })

    it('is switched without a move of the camera', () => {
      runtime.sync(wanted())
      runtime.sync(wanted('terrain'))
      runtime.sync(wanted('terrain', { watersheds: { visible: false } }))
      expect(terrainCalls()).toEqual([['setTerrain', { source: 'src-hillshade', exaggeration: 1.3 }]])
      map.calls.length = 0
      runtime.sync(wanted())
      expect(terrainCalls()).toEqual([['setTerrain', null]])
      expectNoErrors()
    })
  })

  describe('a map that is not on screen', () => {
    it('is not written to, and catches up when it is back', () => {
      runtime.sync(wanted())
      expect(made(map, () => runtime.sync(wanted('hydrology', {}, { active: false })))).toEqual([])
      runtime.sync(wanted('hydrology'))
      expect(layersOf(map, 'streams_canals').every(isShown)).toBe(true)
      expect(layersOf(map, 'power_assets').some(isShown)).toBe(false)
    })
  })

  describe('a lost graphics context', () => {
    it('is survived, with the changes made meanwhile', () => {
      const own = { power_assets: { style: { cluster: false } } }
      runtime.sync(wanted('overview', own))
      runtime.sync(wanted('overview'))
      const before = map.getLayersOrder()
      map.loseContext()
      expect(() => runtime.sync(wanted('overview', { ...own, wastewater_assets: { visible: false } }))).not.toThrow()
      expect(runtime.pickLayers('pin')).toEqual([])
      map.calls.length = 0
      map.restoreContext()
      expect(map.getLayersOrder()).toEqual(before)
      expect(map.calls.filter(([name]) => name.startsWith('add'))).toEqual([])
      expect(layersOf(map, 'wastewater_assets').some(isShown)).toBe(false)
      expect(map.getSource('src-power_assets').getClusterOptions().cluster).toBe(false)
      expectNoErrors()
    })

    it('does not bring back bubbles that were switched off', () => {
      runtime.sync(wanted())
      const off = { power_assets: { style: { cluster: false } } }
      runtime.sync(wanted('overview', off))
      map.loseContext()
      map.restoreContext()
      expect(map.getSource('src-power_assets').getClusterOptions().cluster).toBe(false)
      expect(made(map, () => runtime.sync(wanted('overview', off)))).toEqual([])
    })
  })

  describe('the selected record', () => {
    const ring = () => map.getSource('src-selection')?.data.features ?? []

    it('is marked where it is drawn, above everything', () => {
      runtime.sync(wanted('overview', {}, { selection: { layerId: 'power_assets', featureId: 'P2', lngLat: [0, 0] } }))
      expect(ring()).toEqual([DATA.power_assets[1]])
      expect(map.getLayersOrder().slice(-2)).toEqual(['selection-line', 'selection-dot'])
      runtime.sync(wanted('hydrology', {}, { selection: { layerId: 'watersheds', featureId: '2101000201' } }))
      expect(ring()[0].geometry.type).toBe('Polygon')
      expectNoErrors()
    })

    it('is marked where it was clicked when it is not among the data', () => {
      runtime.sync(wanted('overview', {}, { selection: { layerId: 'power_assets', featureId: 'P9', lngLat: [-66, 18] } }))
      expect(ring()[0].geometry).toEqual({ type: 'Point', coordinates: [-66, 18] })
      runtime.sync(wanted('overview', {}, { selection: { layerId: 'power_assets', featureId: 'P9', lngLat: null } }))
      expect(layersOf(map, 'selection').some(isShown)).toBe(false)
    })

    it('stays marked in another mode, and goes when nothing is selected', () => {
      const selection = { layerId: 'power_assets', featureId: 'P1' }
      runtime.sync(wanted('overview', {}, { selection }))
      runtime.sync(wanted('geology', {}, { selection }))
      expect(layersOf(map, 'selection').every(isShown)).toBe(true)
      runtime.sync(wanted('geology'))
      expect(layersOf(map, 'selection').some(isShown)).toBe(false)
    })
  })

  describe('what a pointer finds', () => {
    it('is topmost first, and only what can be seen', () => {
      runtime.sync(wanted('overview', { hazard_alerts: { visible: true }, wastewater_assets: { visible: false }, other_assets: { opacity: 0 } }))
      expect(runtime.pickLayers('pin')).toEqual([
        'hazard_alerts-dot', 'service_events-dot', 'power_assets-dot', 'water_infrastructure-dot', 'water_monitoring_sites-dot',
      ])
      expect(runtime.pickLayers('bubble')).toEqual(['power_assets-cluster', 'water_infrastructure-cluster', 'water_monitoring_sites-cluster'])
      expect(runtime.pickLayers('municipio')).toEqual(['municipios-hit', 'municipio_status-fill'])
      expect(runtime.pickLayers('line')).toEqual([])
    })

    it('is not the fill that only the watershed tool uses', () => {
      runtime.sync(wanted('hydrology'))
      const found = ['pin', 'bubble', 'line', 'area', 'municipio'].flatMap((kind) => runtime.pickLayers(kind))
      expect(found).toContain('streams_canals-line')
      expect(found).not.toContain('watersheds-hit')
      expect(layersOf(map, 'watersheds').every(isShown)).toBe(true)
    })

    it('leads to the records themselves', () => {
      runtime.sync(wanted('hazards'))
      const drawn = map.getSource('src-hazard_alerts').data.features
      expect(drawn).toHaveLength(1)
      // The engine returns a copy in which lists have become text.
      const found = { source: 'src-hazard_alerts', properties: { ...drawn[0].properties, municipalities: '["Yauco"]' } }
      expect(runtime.layerOf(found)).toBe(REGISTRY.layerById.hazard_alerts)
      expect(runtime.recordsOf(found)).toEqual([DATA.hazard_alerts[1], DATA.hazard_alerts[0]])
      runtime.sync(wanted('energy'))
      expect(runtime.recordsOf({ source: 'src-power_assets', properties: { asset_id: 'P2' } })).toEqual([DATA.power_assets[1]])
      expect(runtime.recordsOf({ source: 'src-power_assets', properties: { cluster_id: 3, point_count: 12 } })).toEqual([])
      expect(runtime.recordsOf({ source: 'measure', properties: {} })).toEqual([])
    })
  })

  describe('news', () => {
    it('comes after the drawing, so that it can ask for the next one', () => {
      map = new StrictMap()
      const heard = []
      runtime = createLayerRuntime(map, {
        registry: REGISTRY,
        now: () => clock,
        onStatus: (id, { state }) => {
          heard.push([id, state, layersOf(map, 'power_assets').length])
          if (state === 'loading') runtime.sync(wanted('energy', {}, { basemap: 'local' }))
        },
      })
      map.load(START)
      runtime.sync(wanted('energy'))
      expect(heard).toEqual([['osm', 'loading', 3], ['osm', 'idle', 3]])
      expect(layersOf(map, 'osm').some(isShown)).toBe(false)
      expectNoErrors()
    })
  })

  describe('destroy', () => {
    it('takes away what it added and nothing else', () => {
      map.addSource('measure', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      map.addLayer({ id: 'measure-line', type: 'line', source: 'measure' })
      const before = map.getLayersOrder()
      runtime.sync(wanted('hazards', { nws_radar: { visible: true } }))
      runtime.sync(wanted('terrain', { nws_radar: { visible: true } }))
      expect(map.terrain).toMatchObject({ source: 'src-hillshade' })
      runtime.destroy()
      expect(map.terrain).toBeNull()
      expect(map.getLayersOrder()).toEqual(before)
      expect(Object.keys(map.style.sources).filter((id) => id.startsWith('src-'))).toEqual([])
      expect(vi.getTimerCount()).toBe(0)
      expect(Object.values(map.listeners).flat()).toEqual([])
      expectNoErrors()
    })

    it('does no harm after the map itself has been removed', () => {
      runtime.sync(wanted('terrain'))
      map.remove()
      expect(() => runtime.destroy()).not.toThrow()
      expect(() => runtime.sync(wanted())).not.toThrow()
    })
  })
})
