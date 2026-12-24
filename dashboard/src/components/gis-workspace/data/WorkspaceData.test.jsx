import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getAlertsGeojson } from '../../../lib/api'
import * as droughtHooks from '../../../lib/drought-hooks'
import * as hooks from '../../../lib/hooks'
import * as hydrometHooks from '../../../lib/hydromet-hooks'
import { REGISTRY } from '../registry/index.js'
import { WorkspaceProvider } from '../state/WorkspaceProvider.jsx'
import { createWorkspaceStore } from '../state/workspaceStore.js'
import {
  MapApiProvider, WorkspaceDataProvider, useDrawnFeatures, useEffectiveTime, useLayer, useLayers, useManifest, useMapApi, useMapPointer,
  useSelectedRecord,
} from './WorkspaceData.jsx'

const MINUTE = 60_000
const point = (properties) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [-66.1, 18.4] }, properties })
const collection = (...features) => ({ type: 'FeatureCollection', features })
const ASSET = { asset_id: 'A1', asset_name: 'Palo Seco', asset_type: 'power', municipality: 'Cataño' }

// The server of this page, one answer per address. An address that is not here answers 404.
const SERVER = {
  '/gis-workspace/manifest': { layers: REGISTRY.layers.map(({ id }) => ({ layer_id: id, feature_count: 5, data_available: true, last_refresh: '2026-12-20' })) },
  '/assets.geojson': collection(point(ASSET)),
  '/assets': [ASSET, { ...ASSET, asset_id: 'A2' }],
  '/municipios.geojson': collection(point({ geoid: '72113', name: 'Ponce' })),
  '/barrios.geojson': collection(point({ geoid: '1', name: 'Playa' })),
  '/events?limit=500': { total: 1, items: [{ event_id: 'E1', linked_asset_ids: ['A1'] }] },
  '/alerts.geojson': collection(point({ alert_id: 'X1', event_type: 'hazard', severity: 2 })),
  '/hydromet/gauges.geojson': collection(point({ lid: 'G1', name: 'Río' })),
  '/hydromet/rainfall?window=1day': { data_date: '2026-12-21', items: [{ geoid: '72113', obs_mean_in: 1.2 }] },
  '/hydromet/rainfall?window=1day&date=2026-12-01': { data_date: '2026-12-01', items: [{ geoid: '72113', obs_mean_in: 0.1 }] },
  '/drought/footprint.geojson': { ...collection(point({ category: 'D1' })), map_date: '2026-12-16' },
  '/readings?kind=drought&metric=drought_category': { items: [{ site_no: '72113', value: 2, observed_date: '2026-12-16' }] },
  '/municipios/event_density': { by_geoid: { 72113: 3 }, unresolved_by_name: {} },
  '/hydro/stream-tiles': { tiles: ['T1', 'T2'], wetland_tiles: ['T3'] },
  ...Object.fromEntries(['watersheds', 'waterbodies', 'streams-T1', 'streams-T2', 'wetlands-T3'].map((name) => [`/hydro/geo/${name}.geojson`, collection(point({ id: name }))])),
  '/hydro/aquifers.geojson': collection(point({ id: 'aquifer' })),
  ...Object.fromEntries(REGISTRY.layers.filter(({ dataKey }) => /^hydro:/.test(dataKey ?? '')).map(({ dataKey }) => [`/hydro/points.geojson?type=${dataKey.slice(6)}`, collection(point({ id: dataKey }))])),
}

let asked
let answers
const timesAsked = (path) => asked.filter((entry) => entry === path).length

beforeEach(() => {
  asked = []
  answers = { ...SERVER }
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const { pathname, search } = new URL(url)
    const path = `${pathname}${search}`
    asked.push(path)
    const answer = answers[path]
    if (answer instanceof Error) throw answer
    return typeof answer === 'number' || answer === undefined
      ? new Response('{}', { status: answer ?? 404 })
      : new Response(JSON.stringify(answer))
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function open(hook, { active = true, mode = 'overview', visible = [], client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: MINUTE } } }), initialProps } = {}) {
  const store = createWorkspaceStore({ registry: REGISTRY, initial: { mode } })
  for (const id of visible) store.actions.setLayerVisible(id, true)
  const state = { active }
  const wrapper = ({ children }) => (
    <QueryClientProvider client={client}>
      <WorkspaceProvider store={store}><WorkspaceDataProvider active={state.active}>{children}</WorkspaceDataProvider></WorkspaceProvider>
    </QueryClientProvider>
  )
  const view = renderHook(hook, { wrapper, initialProps })
  return { ...view, store, client, setActive: (next) => { state.active = next; view.rerender(initialProps) } }
}
const settled = (client) => waitFor(() => expect(client.isFetching()).toBe(0))

describe('what is read', () => {
  it('is the data of the layers that are shown, and nothing else', async () => {
    const { client, store } = open(() => useLayers())
    await settled(client)
    expect([...new Set(asked)].sort()).toEqual([
      '/assets', '/assets.geojson', '/events?limit=500', '/gis-workspace/manifest', '/municipios.geojson',
      '/readings?kind=drought&metric=drought_category',
    ])
    expect(asked).toHaveLength(6)
    act(() => store.actions.setLayerVisible('river_gauges', true))
    await settled(client)
    expect(asked.slice(6)).toEqual(['/hydromet/gauges.geojson'])
  })

  it('stays when a layer is switched off, and is not read again when it is switched on', async () => {
    const { result, client, store } = open(() => useLayer('power_assets'))
    await settled(client)
    act(() => store.actions.setLayerVisible('power_assets', false))
    expect(result.current).toMatchObject({ visible: false, status: 'ready', total: 2 })
    act(() => store.actions.setLayerVisible('power_assets', true))
    await settled(client)
    expect(timesAsked('/assets.geojson')).toBe(1)
  })

  it('also covers a layer that is off while a panel asks for it', async () => {
    const { result, client, rerender } = open(({ load }) => useLayer('barrios', { load }), { initialProps: { load: false } })
    await settled(client)
    expect([result.current.status, timesAsked('/barrios.geojson')]).toEqual(['idle', 0])
    rerender({ load: true })
    await waitFor(() => expect(result.current).toMatchObject({ visible: false, status: 'ready', located: 1 }))
    rerender({ load: false })
    expect(result.current.status).toBe('ready')
  })

  it('is nothing while the workspace is hidden', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { result, client, setActive } = open(() => useLayer('river_gauges'), { active: false, visible: ['river_gauges'] })
    await act(() => vi.advanceTimersByTimeAsync(20 * MINUTE))
    expect(asked).toEqual([])
    setActive(true)
    await waitFor(() => expect(result.current.status).toBe('ready'))
    setActive(false)
    await act(() => vi.advanceTimersByTimeAsync(20 * MINUTE))
    expect([timesAsked('/hydromet/gauges.geojson'), result.current.status]).toEqual([1, 'ready'])
    setActive(true)
    await settled(client)
    await act(() => vi.advanceTimersByTimeAsync(6 * MINUTE))
    expect(timesAsked('/hydromet/gauges.geojson')).toBeGreaterThan(2)
  })

  it('is not read a second time when another page has it, or the other way round', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: MINUTE } } })
    const wrapper = ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const drought = { kind: 'drought', metric: 'drought_category' }
    renderHook(() => {
      hooks.useAssetsGeojson()
      hooks.useAssets()
      hooks.useMunicipiosGeojson()
      hooks.useBarriosGeojson()
      hooks.useEvents({ limit: 500 })
      hooks.useAlertsGeojson()
      hooks.useReadingsEnvelope(drought)
      hooks.useEventDensity({})
      hydrometHooks.useRiverGaugesGeojson()
      hydrometHooks.useRainfall({ window: '1day' })
      droughtHooks.useDroughtFootprint()
    }, { wrapper })
    await settled(client)
    const before = asked.length
    const { store } = open(() => useLayers(), { client, visible: ['barrios', 'other_alerts', 'river_gauges', 'drought_footprint'] })
    for (const subject of ['rainfall', 'event_density']) act(() => store.actions.setSubject('municipio_status', subject))
    await settled(client)
    expect(asked.slice(before)).toEqual(['/gis-workspace/manifest'])
  })

  it('is one file per subbasin for streams and wetlands, joined into one layer', async () => {
    const { result, client } = open(() => useLayer('streams_canals'), { visible: ['streams_canals'] })
    await settled(client)
    expect(result.current.raw.map(({ properties }) => properties.id)).toEqual(['streams-T1', 'streams-T2'])
    expect(timesAsked('/hydro/stream-tiles')).toBe(1)
  })

  it('follows the chosen dates of the rainfall and of the event count', async () => {
    const { result, client, store } = open(() => useLayer('municipio_status'))
    act(() => store.actions.setSubject('municipio_status', 'rainfall'))
    await waitFor(() => expect(result.current).toMatchObject({ dataDate: '2026-12-21', payload: { data_date: '2026-12-21' } }))
    act(() => store.actions.setTime('rainfall', '2026-12-01'))
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', dataDate: '2026-12-01' }))
    act(() => {
      store.actions.setSubject('municipio_status', 'event_density')
      store.actions.setTime('density', { from: '2026-12-01', to: null })
    })
    await settled(client)
    expect(asked.at(-1)).toBe('/municipios/event_density?since=2026-12-01T04%3A00%3A00.000Z')
  })
})

describe('a read that failed', () => {
  const LAYERS = REGISTRY.layers.filter(({ dataKey }) => dataKey).flatMap((layer) => (
    Object.keys(layer.subjects ?? { [layer.id]: 1 }).map((subject) => [layer.subjects ? `${layer.id} (${subject})` : layer.id, layer.id, layer.subjects && subject])
  ))

  // An address that nobody marked as failed would show the layer as empty.
  it.each(LAYERS)('is an error for %s, never an empty layer', async (_, layerId, subject) => {
    answers = { '/gis-workspace/manifest': SERVER['/gis-workspace/manifest'], '/assets.geojson': 503, '/hydro/stream-tiles': 503 }
    for (const path of Object.keys(SERVER)) answers[path] ??= 503
    const { result, store, client } = open(() => useLayer(layerId), { visible: [layerId] })
    if (subject) act(() => store.actions.setSubject(layerId, subject))
    await settled(client)
    expect(result.current).toMatchObject({ status: 'error', error: 'http_503', raw: [], features: [], located: null })
  })

  it('is tried again on request, and only what failed', async () => {
    answers['/events?limit=500'] = new TypeError('Failed to fetch')
    const { result, client } = open(() => useLayer('service_events'))
    await waitFor(() => expect(result.current).toMatchObject({ status: 'error', error: 'network' }))
    await settled(client)
    const { retry } = result.current
    answers = { ...SERVER }
    act(() => result.current.retry())
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', error: null, located: 1 }))
    expect([timesAsked('/events?limit=500'), timesAsked('/assets.geojson')]).toEqual([2, 1])
    expect(result.current.retry).toBe(retry)
  })

  it('leaves the records of the read before it on screen, and says so', async () => {
    const { result, client } = open(() => useLayer('power_assets'))
    await settled(client)
    const { features } = result.current
    answers['/assets.geojson'] = 500
    act(() => { client.refetchQueries({ queryKey: ['assets.geojson'] }) })
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', error: 'http_500', located: 1 }))
    expect(result.current.features).toBe(features)
  })

  it('is known also when another page made it, which hides failures from its own list', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: MINUTE } } })
    answers['/alerts.geojson'] = 502
    renderHook(() => hooks.useAlertsGeojson(), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
    await settled(client)
    const { result } = open(() => useLayer('hazard_alerts'), { client, visible: ['hazard_alerts'] })
    await settled(client)
    expect(result.current).toMatchObject({ status: 'error', error: 'http_502' })
  })

  it('does not take away what was read before, when another reader of the same address fails later', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { result, client, store } = open(() => useLayer('hazard_alerts'), { visible: ['hazard_alerts'] })
    await settled(client)
    await act(() => vi.advanceTimersByTimeAsync(50))
    answers['/alerts.geojson'] = 502
    expect((await getAlertsGeojson()).features).toEqual([])
    act(() => store.actions.setLayerOpacity('hazard_alerts', 0.4))
    expect(result.current).toMatchObject({ status: 'ready', error: null, located: 1 })
  })
})

describe('the hooks', () => {
  it('give one layer with its settings, its data, its registry entry and what the server knows', async () => {
    const { result, client } = open(() => useLayer('power_assets'))
    await settled(client)
    expect(result.current).toMatchObject({
      id: 'power_assets', visible: true, opacity: expect.any(Number), status: 'ready', located: 1, total: 2,
      layer: { titleKey: 'layer.power_assets' }, manifest: { layer_id: 'power_assets', feature_count: 5 },
    })
  })

  it('give all layers in draw order, and the features that the map draws', async () => {
    const { result, client, store } = open(() => ({ layers: useLayers(), drawn: useDrawnFeatures(), time: useEffectiveTime() }))
    await settled(client)
    const { layers, drawn, time } = result.current
    expect(layers.map(({ id }) => id)).toEqual(store.select.layers(store.getState()).map(({ id }) => id))
    expect(layers.find(({ id }) => id === 'power_assets').features).toBe(drawn.power_assets)
    expect(time).toEqual({ hazard: null, density: null, rainfall: null })
  })

  it('give the selected record as it was read, also when a filter hides it', async () => {
    const { result, client, store } = open(() => useSelectedRecord())
    await settled(client)
    expect(result.current).toBeNull()
    const select = (layerId, featureId) => act(() => store.actions.select({ layerId, featureId, recordId: featureId, recordType: 'asset', lngLat: null }))
    select('power_assets', 'A1')
    expect(result.current).toMatchObject({ geometry: { type: 'Point' }, properties: ASSET })
    act(() => store.actions.setLayerFilter('power_assets', { text: 'something else' }))
    expect(result.current).toMatchObject({ properties: ASSET })
    // A record without a place is a record too.
    select('power_assets', 'A2')
    expect(result.current).toMatchObject({ geometry: null, properties: { asset_id: 'A2' } })
    select('power_assets', 'gone')
    expect(result.current).toBeNull()
  })

  it('draw a panel again only for its own layer', async () => {
    let drawn = 0
    const { client, store } = open(() => { drawn += 1; return useLayer('power_assets') })
    await settled(client)
    const before = drawn
    act(() => store.actions.setLayerOpacity('barrios', 0.3))
    act(() => store.actions.setCamera({ center: [-66, 18], zoom: 9, bearing: 0, pitch: 0 }))
    expect(drawn).toBe(before)
    act(() => store.actions.setLayerOpacity('power_assets', 0.3))
    expect(drawn).toBe(before + 1)
  })

  it('say whether the server could name the files behind the layers', async () => {
    answers['/gis-workspace/manifest'] = 500
    const { result, client } = open(() => useManifest())
    expect(result.current).toMatchObject({ status: 'loading', manifest: null, error: null })
    await settled(client)
    expect(result.current).toMatchObject({ status: 'error', manifest: null, error: 'http_500' })
    answers = { ...SERVER }
    act(() => { result.current.retry() })
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', manifest: SERVER['/gis-workspace/manifest'], error: null }))
  })

  it('name the missing provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => renderHook(() => useManifest())).toThrow('<WorkspaceDataProvider>')
  })
})

describe('the map for the panels', () => {
  const Coordinates = () => <output>{String(useMapPointer())}</output>
  const Button = ({ onDraw }) => { onDraw(); return <button type="button" onClick={() => {}}>{useMapApi() ? 'map' : 'no map'}</button> }

  it('is null without a map, and only the coordinates follow the pointer', () => {
    const onDraw = vi.fn()
    let listener
    const api = { pointer: null, subscribePointer: (next) => { listener = next; return () => {} } }
    const scene = (value) => <MapApiProvider api={value}><Coordinates /><Button onDraw={onDraw} /></MapApiProvider>
    const { rerender } = render(scene(null))
    expect([screen.getByRole('status').textContent, screen.getByRole('button').textContent]).toEqual(['null', 'no map'])
    rerender(scene(api))
    expect(screen.getByRole('button')).toHaveTextContent(/^map$/)
    const before = onDraw.mock.calls.length
    act(() => { api.pointer = [-66, 18]; listener() })
    expect(screen.getByRole('status')).toHaveTextContent('-66,18')
    expect(onDraw).toHaveBeenCalledTimes(before)
  })
})
