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

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: MINUTE } } })

function open(hook, { active = true, mode = 'overview', visible = [], hidden = [], client = newClient(), initialProps } = {}) {
  const store = createWorkspaceStore({ registry: REGISTRY, initial: { mode } })
  for (const id of visible) store.actions.setLayerVisible(id, true)
  for (const id of hidden) store.actions.setLayerVisible(id, false)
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
  it('follows the dates that a person chose for the events', async () => {
    // The server is asked from the first midnight UTC of the year: two sources write their days so, and to the
    // server the first of January would lie before a year that begins at 4:00 UTC.
    const year = '/events?limit=500&since=2024-01-01T00%3A00%3A00.000Z&until=2025-01-01T03%3A59%3A59.999Z'
    const event = (id, start, source) => ({ event_id: id, linked_asset_ids: ['A1'], start_time: start, source_ref: source })
    const items = [
      // A day of the next year, and an evening of the year before: the wider question brings both.
      event('E7', '2025-01-01T00:00:00Z', 'EPA SDWIS VIOLATION pwsid=PR1 violation_id=7'),
      event('E8', '2024-01-01T02:00:00Z', 'urn:oid:8'),
      event('E9', '2024-05-06T12:00:00Z', 'urn:oid:9'),
      event('E10', '2024-01-01T00:00:00Z', 'EPA SDWIS VIOLATION pwsid=PR1 violation_id=10'),
    ]
    answers[year] = { total: 1734, offset: 0, items }
    const { result, client, store } = open(() => useLayer('service_events'))
    await settled(client)
    expect(result.current).toMatchObject({ status: 'ready', total: 5, totalInTime: null })
    act(() => store.actions.setTime('density', { from: '2024-01-01', to: '2024-12-31' }))
    // 1734 is the server's count for more than the year, and it sent the newest only: how many the year has is not known.
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', total: 5, totalInTime: null, raw: { length: 4 } }))
    expect(result.current.features.map(({ properties }) => properties.event_id)).toEqual(['E9', 'E10'])
    act(() => store.actions.setTime('density', { from: null, to: null }))
    await settled(client)
    expect(result.current.totalInTime).toBeNull()
    expect([timesAsked('/events?limit=500'), timesAsked(year)]).toEqual([1, 1])

    // When the server sent all that it counted, the events of the year are counted here.
    const june = '/events?limit=500&since=2024-06-01T00%3A00%3A00.000Z&until=2024-07-01T03%3A59%3A59.999Z'
    answers[june] = { total: 4, offset: 0, items }
    act(() => store.actions.setTime('density', { from: '2024-06-01', to: '2024-06-30' }))
    await waitFor(() => expect(timesAsked(june)).toBe(1))
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', totalInTime: 0, features: [] }))
    const half = '/events?limit=500&since=2024-01-01T00%3A00%3A00.000Z&until=2024-07-01T03%3A59%3A59.999Z'
    answers[half] = { total: 4, offset: 0, items }
    act(() => store.actions.setTime('density', { from: '2024-01-01', to: '2024-06-30' }))
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', totalInTime: 2 }))
    expect(result.current.features.map(({ properties }) => properties.event_id)).toEqual(['E9', 'E10'])
  })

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
    const client = newClient()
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
    // The server counts by the written instant, and two sources write a day as midnight UTC: to it the first of
    // December lies before a window that begins at 4:00 UTC. So that midnight is asked for as well and added.
    const DENSITY = '/municipios/event_density'
    const first = `${DENSITY}?since=2026-12-01T00%3A00%3A00.000Z&until=2026-12-01T00%3A00%3A00.000Z`
    expect(asked.filter((path) => path.startsWith(DENSITY)).sort()).toEqual([first, `${DENSITY}?since=2026-12-01T04%3A00%3A00.000Z`])

    const month = (since, until) => `${DENSITY}?since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}`
    answers[month('2026-11-01T04:00:00.000Z', '2026-12-01T03:59:59.999Z')] = {
      by_geoid: { 72113: 5, 72001: 2 }, unresolved_by_name: { __NULL__: 1, Poncee: 1 }, matched_count: 7, unresolved_count: 2, total_events: 9,
    }
    answers[month('2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z')] = { by_geoid: { 72113: 40 }, unresolved_by_name: { __NULL__: 3 } }
    answers[month('2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')] = { by_geoid: { 72113: 4, 72001: 2 }, unresolved_by_name: { Poncee: 1 } }
    act(() => store.actions.setTime('density', { from: '2026-11-01', to: '2026-11-30' }))
    await waitFor(() => expect(result.current.payload).toMatchObject({
      by_geoid: { 72113: 41 }, unresolved_by_name: { __NULL__: 4 }, matched_count: 41, unresolved_count: 4, total_events: 45,
    }))
    expect(Object.keys(result.current.payload.by_geoid)).toEqual(['72113'])
    expect(result.current.features[0].properties).toMatchObject({ geoid: '72113', value: 41 })

    // One of the three that fails is a failed read: a count with a part missing is no count.
    answers[month('2026-10-01T04:00:00.000Z', '2026-11-01T03:59:59.999Z')] = { by_geoid: { 72113: 5 }, unresolved_by_name: {} }
    answers[month('2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z')] = 503
    act(() => store.actions.setTime('density', { from: '2026-10-01', to: '2026-10-31' }))
    await waitFor(() => expect(result.current).toMatchObject({ status: 'error', error: 'http_503' }))
  })
})

describe('the window of the Hazards mode', () => {
  const START = Date.parse('2026-12-24T03:00:00Z')
  const ROWS = '/alerts?limit=500'
  const alert = (alert_id, start_at) => ({ alert_id, event_type: 'hazard', severity: 2, start_at })
  const openHazards = async (options) => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: START })
    answers['/alerts.geojson'] = collection(point(alert('X1', '2026-12-20T00:00:00Z')))
    // Two alerts without a place: only the rows know them.
    answers[ROWS] = { total: 3, offset: 0, items: [alert('LATER', '2026-12-24T04:00:00Z'), alert('NOWHERE', '2026-12-23T10:30:00Z')] }
    const all = open(() => ({ time: useEffectiveTime(), hazards: useLayer('hazard_alerts') }), { mode: 'hazards', ...options })
    await settled(all.client)
    return all
  }

  it('ends at the newest alert that has started, wherever it is, and moves on while the page is open', async () => {
    const { result } = await openHazards()
    await waitFor(() => expect(result.current.time.hazard.to).toBe('2026-12-23T10:30:00.000Z'))
    const { time } = result.current
    await act(() => vi.advanceTimersByTimeAsync(50 * MINUTE))
    expect(result.current.time).toBe(time)
    await act(() => vi.advanceTimersByTimeAsync(11 * MINUTE))
    expect(result.current.time.hazard.to).toBe('2026-12-24T04:00:00.000Z')
    expect(timesAsked(ROWS)).toBe(1)
  })

  // The river gauges are read again every five minutes, which draws the page again by the way. Without them only the
  // clock is left to say that an announced alert has begun.
  it('moves on by the clock alone, when no read is repeated', async () => {
    const { result } = await openHazards({ hidden: ['river_gauges'] })
    await waitFor(() => expect(result.current.time.hazard.to).toBe('2026-12-23T10:30:00.000Z'))
    const reads = asked.length
    await act(() => vi.advanceTimersByTimeAsync(59 * MINUTE))
    expect(result.current.time.hazard.to).toBe('2026-12-23T10:30:00.000Z')
    await act(() => vi.advanceTimersByTimeAsync(2 * MINUTE))
    expect(result.current.time.hazard.to).toBe('2026-12-24T04:00:00.000Z')
    expect(asked).toHaveLength(reads)
  })

  it('stands still behind another page, and is right again on the way back', async () => {
    const { result, setActive } = await openHazards()
    await waitFor(() => expect(result.current.time.hazard.to).toBe('2026-12-23T10:30:00.000Z'))
    setActive(false)
    await act(() => vi.advanceTimersByTimeAsync(6 * 60 * MINUTE))
    expect(result.current.time.hazard.to).toBe('2026-12-23T10:30:00.000Z')
    setActive(true)
    expect(result.current.time.hazard.to).toBe('2026-12-24T04:00:00.000Z')
  })

  it('asks for the rows only while it is in force', async () => {
    const { client, store } = open(() => useLayer('hazard_alerts'), { visible: ['hazard_alerts'] })
    await settled(client)
    act(() => store.actions.setTime('hazard', { from: '2026-12-01', to: null }))
    act(() => store.actions.setMode('hazards'))
    await settled(client)
    expect(timesAsked(ROWS)).toBe(0)
    act(() => store.actions.setTime('hazard', null))
    await settled(client)
    expect(timesAsked(ROWS)).toBe(1)
  })
})

describe('a damaged answer', () => {
  it.each([[{}], [null], [{ layers: 5 }], [{ layers: [null] }], [{ layers: [{ title: 'no id' }] }]])('about the files is no answer: %j', async (document) => {
    const good = answers['/gis-workspace/manifest']
    answers['/gis-workspace/manifest'] = document
    const { result, client } = open(() => ({ manifest: useManifest(), power: useLayer('power_assets') }))
    await settled(client)
    expect(result.current.manifest).toMatchObject({ status: 'error', error: 'unreadable', manifest: null })
    expect(result.current.power).toMatchObject({ status: 'ready', total: 2 })
    answers['/gis-workspace/manifest'] = good
    act(() => { result.current.manifest.retry() })
    await waitFor(() => expect(result.current.manifest.status).toBe('ready'))
  })

  it.each([
    ['one file of the streams', 'streams_canals', '/hydro/geo/streams-T2.geojson', { hello: 1 }],
    ['the list of these files', 'streams_canals', '/hydro/stream-tiles', { tiles: 'T1' }],
    ['the springs', 'springs', '/hydro/points.geojson?type=spring', null],
    ['the asset file', 'power_assets', '/assets.geojson', { features: null }],
    ['the events', 'service_events', '/events?limit=500', { total: 2 }],
  ])('is an error of its layer and not an empty layer: %s', async (_, layerId, path, answer) => {
    answers[path] = answer
    const { result, client } = open(() => useLayer(layerId), { visible: [layerId] })
    await settled(client)
    expect(result.current).toMatchObject({ status: 'error', error: 'unreadable', located: null })
    answers = { ...SERVER }
    act(() => result.current.retry())
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', error: null }))
  })

  it('takes nothing away from the one before it', async () => {
    const { result, client } = open(() => useLayer('hazard_alerts'), { visible: ['hazard_alerts'] })
    await settled(client)
    answers['/alerts.geojson'] = { features: 'gone' }
    await act(() => client.refetchQueries({ queryKey: ['alerts.geojson', {}] }))
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', error: 'unreadable', located: 1 }))
  })

  it('is read again as a whole when nothing else can be blamed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    answers['/events?limit=500'] = { total: 1, items: [{ event_id: 'E1', linked_asset_ids: 'A1' }] }
    const { result, client } = open(() => useLayer('service_events'))
    await settled(client)
    expect(result.current).toMatchObject({ status: 'error', error: 'unreadable' })
    answers = { ...SERVER }
    act(() => result.current.retry())
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', located: 1 }))
    vi.restoreAllMocks()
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

  // Every hook of another page that shares its answer with the map, and a layer that is drawn from it.
  const DROUGHT = { kind: 'drought', metric: 'drought_category' }
  const SHARED = [
    ['the asset file', 'power_assets', null, () => hooks.useAssetsGeojson()],
    ['the municipios', 'municipios', null, () => hooks.useMunicipiosGeojson()],
    ['the barrios', 'barrios', null, () => hooks.useBarriosGeojson()],
    ['the events', 'service_events', null, () => hooks.useEvents()],
    ['the alerts', 'hazard_alerts', null, () => hooks.useAlertsGeojson()],
    ['the river gauges', 'river_gauges', null, () => hydrometHooks.useRiverGaugesGeojson()],
    ['the drought areas', 'drought_footprint', null, () => droughtHooks.useDroughtFootprint()],
    ['the drought readings', 'municipio_status', 'drought', () => hooks.useReadingsEnvelope(DROUGHT)],
    ['the event count', 'municipio_status', 'event_density', () => hooks.useEventDensity({})],
    ['the rainfall', 'municipio_status', 'rainfall', () => hydrometHooks.useRainfall({ window: '1day' })],
  ]

  it.each(SHARED)('is no empty layer when another page made it: %s', async (_, layerId, subject, useHook) => {
    const client = newClient()
    for (const path of Object.keys(answers)) if (path !== '/gis-workspace/manifest') answers[path] = 502
    const page = renderHook(useHook, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
    await settled(client)
    expect(page.result.current.data).toBeUndefined()

    const seen = []
    const { result, store } = open(() => {
      const view = useLayer(layerId)
      seen.push(view)
      return view
    }, { client, visible: [layerId] })
    if (subject) act(() => store.actions.setSubject(layerId, subject))
    await settled(client)
    const isError = { status: 'error', error: 'http_502', located: null }
    expect(result.current).toMatchObject(isError)
    act(() => result.current.retry())
    await settled(client)
    expect(result.current).toMatchObject(isError)

    // The server is well again, and the person is impatient.
    answers = { ...SERVER }
    act(() => {
      result.current.retry()
      result.current.retry()
    })
    await settled(client)
    expect(result.current).toMatchObject({ status: 'ready', error: null })
    expect(seen.filter(({ status, located }) => status === 'empty' || located === 0)).toEqual([])
  })

  it('takes nothing away when the page that repeats the read is another one', async () => {
    const client = newClient()
    const { result } = open(() => useLayer('hazard_alerts'), { client, visible: ['hazard_alerts'] })
    await settled(client)
    const page = renderHook(() => hooks.useAlertsGeojson(), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
    answers['/alerts.geojson'] = 502
    await act(() => page.result.current.refetch())
    expect(page.result.current.data.features).toHaveLength(1)
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', error: 'http_502', located: 1 }))
  })

  it('is asked for once, however often a person presses "Try again" while the answer is on its way', async () => {
    const { result, client } = open(() => useLayer('service_events'))
    await settled(client)
    answers['/events?limit=500'] = 503
    answers['/gis-workspace/manifest'] = 503
    await act(() => client.refetchQueries({ predicate: ({ queryKey }) => ['events', 'gis-workspace'].includes(queryKey[0]) }))
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', error: 'http_503' }))
    let letGo
    const isOpen = new Promise((resolve) => { letGo = resolve })
    const { fetch } = globalThis
    vi.stubGlobal('fetch', vi.fn(async (...request) => {
      await isOpen
      return fetch(...request)
    }))
    answers = { ...SERVER }
    for (let press = 0; press < 3; press += 1) act(() => result.current.retry())
    letGo()
    await settled(client)
    expect(result.current).toMatchObject({ status: 'ready', error: null, located: 1 })
    // The first read, the one that failed, and one for all three presses.
    expect([timesAsked('/events?limit=500'), timesAsked('/gis-workspace/manifest')]).toEqual([3, 3])
  })

  it('is told beside what is shown when it only completes the layer', async () => {
    answers['/assets'] = 503
    const { result, client } = open(() => useLayer('power_assets'))
    await settled(client)
    // One asset is on the map. Whether there are others without a place is not known, and that is not "none".
    expect(result.current).toMatchObject({ status: 'ready', error: null, partial: 'http_503', located: 1, unlocated: [], total: 5 })
    answers = { ...SERVER }
    act(() => result.current.retry())
    await waitFor(() => expect(result.current).toMatchObject({ status: 'ready', partial: null, total: 2 }))
    expect(result.current.unlocated).toHaveLength(1)
    expect(timesAsked('/assets.geojson')).toBe(1)
  })

  // The list of the page /alerts completes the hazard layer under that page's key. An empty list that the page had
  // left there would end the window too early, and nobody would be told.
  it('is told as well when another page made the read that completes the layer', async () => {
    const client = newClient()
    answers['/alerts?limit=500'] = 502
    const page = renderHook(() => hooks.useAlerts(), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
    await settled(client)
    expect(page.result.current.data).toBeUndefined()

    const { result } = open(() => useLayer('hazard_alerts'), { client, mode: 'hazards' })
    await settled(client)
    expect(result.current).toMatchObject({ status: 'ready', error: null, partial: 'http_502', located: 1 })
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
