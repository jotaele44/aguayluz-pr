import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation, useMatch, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { REGISTRY } from '@/components/gis-workspace/registry'
import { getShell } from '@/components/gis-workspace/shell'
import { CONTRACT_VERSION, STORAGE_KEY } from '@/components/gis-workspace/state/persistence'
import { shareLink } from '@/components/gis-workspace/state/urlState'
import { createWorkspaceStore } from '@/components/gis-workspace/state/workspaceStore'

const seen = vi.hoisted(() => ({ map: null, renders: [], table: null, drawer: null, toast: vi.fn() }))

// The map itself is covered by AssetMap's own tests; here only what the page
// hands it matters.
vi.mock('@/components/AssetMap', () => ({
  default: (props) => {
    seen.map = props
    seen.renders.push(props)
    return <div data-testid="asset-map">{props.children}</div>
  },
}))
vi.mock('@/components/AssetsTable', () => ({
  default: (props) => {
    seen.table = props
    return <table aria-label="Assets table" />
  },
}))
vi.mock('@/components/AssetDetail', () => ({
  default: (props) => {
    seen.drawer = props
    return null
  },
}))
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: seen.toast }) }))

import MapPage from './MapPage'

// ── The server ──

const EMPTY = { type: 'FeatureCollection', features: [] }
const PLANT = { asset_id: 'P1', asset_name: 'Costa Sur', asset_type: 'power', lat: 18, lon: -66.75 }
const CANAL = { asset_id: 'C1', asset_name: 'Canal de Patillas', asset_type: 'water', asset_subtype: 'irrigation_canal', lat: null, lon: null }
const MANIFEST = { contract_version: 'test', layers: [], context_sources: [] }
const NO_WORKSPACE = { enabled: false, reason: 'no_user_workspace', preferences: null, saved_at: null }
const kept = (preferences) => ({ enabled: true, reason: null, preferences, saved_at: '2026-12-01T00:00:00Z' })

/** Answers by path; a function is called with the request for its answer, everything else is not there. */
let server
let requests
const answer = async (address, init) => {
  const path = new URL(address, 'http://localhost').pathname
  requests.push([init?.method ?? 'GET', path, init?.body && JSON.parse(init.body)])
  const found = typeof server[path] === 'function' ? await server[path](init) : server[path]
  return found === undefined
    ? { ok: false, status: 404, json: async () => ({}) }
    : { ok: true, status: 200, json: async () => found }
}

// ── The page ──

// jsdom lays nothing out: give the page's frame a box (below a 96px header and
// KPI strip, right of a 300px navigation panel, in a 1280 x 800 window) and
// the assets list a size.
function layOut({ width, height, frame, list }) {
  vi.stubGlobal('innerWidth', width)
  vi.stubGlobal('innerHeight', height)
  vi.stubGlobal('matchMedia', () => ({ matches: width < 768, addEventListener() {}, removeEventListener() {} }))
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function box() {
    if (!this.classList.contains('ayl-map-overlay')) return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }
    return { ...frame, width: frame.right - frame.left, height: frame.bottom - frame.top }
  })
  const size = (key) => function get() { return this.matches?.('aside[aria-label="Assets"]') ? list[key] : 0 }
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(size('width'))
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(size('height'))
}
const DESKTOP = { width: 1280, height: 800, frame: { top: 96, left: 300, right: 1280, bottom: 800 }, list: { width: 440, height: 704 } }

let go
let place
let queries

// The page stays mounted when another address is shown, as in WorkspaceHost.
function Host() {
  go = useNavigate()
  place = useLocation()
  return <MapPage active={Boolean(useMatch('/map'))} />
}

function openPage(address = '/map') {
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<MemoryRouter initialEntries={[address]}><QueryClientProvider client={queries}><Host /></QueryClientProvider></MemoryRouter>)
}
async function renderPage(address) {
  const view = openPage(address)
  await screen.findByTestId('asset-map')
  return view
}

const HOME = { center: [-66.5, 18.2], zoom: 8, bearing: 0, pitch: 0 }
const PONCE = { center: [-66.6, 18], zoom: 12, bearing: 0, pitch: 0 }

/** The style of the map has loaded, and the map looks at `camera`. */
function mapIsReady(camera = HOME) {
  const [lng, lat] = camera.center
  const map = { getCenter: () => ({ lng, lat }), getZoom: () => camera.zoom, getBearing: () => 0, getPitch: () => 0 }
  act(() => seen.map.onReady(map))
  return map
}
const stateOf = () => window.__gisWorkspace.store.getState()
const hit = (layerId, recordType, recordId, properties) => (
  { layerId, recordType, recordId, featureId: recordId, lngLat: [-66.75, 18], kind: 'pin', properties }
)

beforeEach(() => {
  Object.assign(seen, { map: null, renders: [], table: null, drawer: null })
  localStorage.clear()
  requests = []
  server = {
    '/gis-workspace/preferences': NO_WORKSPACE,
    '/gis-workspace/manifest': MANIFEST,
    '/assets': [PLANT, CANAL],
    '/assets.geojson': EMPTY,
    '/events': { items: [] },
    '/municipios.geojson': EMPTY,
    '/summary/coverage': { assets: { total: 10, unmapped: 4 } },
  }
  vi.stubGlobal('fetch', vi.fn(answer))
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  seen.toast.mockClear()
})

describe('MapPage — the map is the backdrop', () => {
  it('puts the map in the fixed full-window host, with the coverage note drawn in its frame', async () => {
    layOut(DESKTOP)
    await renderPage()

    const host = screen.getByTestId('map-backdrop')
    expect(host).toHaveClass('ayl-map-host')
    expect(host).toContainElement(screen.getByTestId('asset-map'))
    await waitFor(() => expect(screen.getByTestId('asset-map')).toHaveTextContent('0 of 10 assets mapped · 4 without geometry'))
  })

  it('labels the existing coverage denominator inventory-wide when a watershed is selected', async () => {
    layOut(DESKTOP)
    await renderPage()
    mapIsReady()
    await act(async () => window.__gisWorkspace.store.actions.setAreaFilter({ type: 'watershed', id: 'HUC10:2101000504', name: 'Loíza' }))
    await waitFor(() => expect(screen.getByTestId('asset-map')).toHaveTextContent('Inventory-wide · 0 of 10 assets mapped'))
    await act(async () => window.__gisWorkspace.store.actions.setAreaFilter(null))
    await waitFor(() => expect(screen.getByTestId('asset-map')).not.toHaveTextContent('Inventory-wide'))
  })

  it('does not call a number 0 before it is known, or when it cannot be read', async () => {
    layOut(DESKTOP)
    let arrive
    server['/assets.geojson'] = () => new Promise((resolve) => { arrive = resolve })
    server['/assets'] = () => new Promise(() => {})
    let count
    server['/summary/coverage'] = () => new Promise((resolve) => { count = resolve })
    await renderPage()
    const map = screen.getByTestId('asset-map')
    expect(map).toHaveTextContent('… of … assets mapped')
    await act(async () => arrive(undefined))
    await waitFor(() => expect(map).toHaveTextContent('Mapped assets unavailable · colored by type'))
    await act(async () => count({ assets: { total: 10, unmapped: 4 } }))
    await waitFor(() => expect(map).toHaveTextContent('Mapped assets unavailable · 10 in the list · 4 without geometry'))
  })

  it('tells the map how much of each edge the header, navigation and assets list cover', async () => {
    layOut(DESKTOP)
    await renderPage()

    expect(screen.getByRole('complementary', { name: 'Assets' })).toBeInTheDocument()
    expect(seen.map.insets).toEqual({ top: 96, right: 440 + 24, bottom: 0, left: 300 })
  })

  it('gives the map the room back when the list is hidden, without resizing it', async () => {
    layOut(DESKTOP)
    await renderPage()
    const map = screen.getByTestId('asset-map')

    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Hide assets list' })) })

    expect(screen.queryByRole('complementary', { name: 'Assets' })).not.toBeInTheDocument()
    expect(seen.map.insets).toEqual({ top: 96, right: 0, bottom: 0, left: 300 })
    expect(screen.getByTestId('asset-map')).toBe(map)

    fireEvent.click(screen.getByRole('button', { name: 'Show assets list' }))
    expect(seen.map.insets.right).toBe(464)
  })

  it('opens map-first on a phone, with the list as a sheet along the bottom', async () => {
    layOut({ width: 390, height: 800, frame: { top: 140, left: 0, right: 390, bottom: 800 }, list: { width: 374, height: 300 } })
    await renderPage()

    expect(screen.queryByRole('complementary', { name: 'Assets' })).not.toBeInTheDocument()
    expect(seen.map.insets).toEqual({ top: 140, right: 0, bottom: 0, left: 0 })

    fireEvent.click(screen.getByRole('button', { name: 'Show assets list' }))
    expect(seen.map.insets).toEqual({ top: 140, right: 0, bottom: 300 + 12, left: 0 })
  })

  // Behind another page the frame has the box of that page.
  it('measures what is covered again with every visit, before the map goes anywhere', async () => {
    layOut(DESKTOP)
    openPage('/alerts')
    await waitFor(() => expect(requests).not.toEqual([]))
    await act(async () => {})
    expect(screen.queryByTestId('asset-map')).not.toBeInTheDocument()

    layOut({ ...DESKTOP, frame: { ...DESKTOP.frame, left: 64 } })
    await act(async () => go('/map'))
    expect(seen.map.insets).toEqual({ top: 96, right: 464, bottom: 0, left: 64 })
    mapIsReady()

    await act(async () => go('/assets'))
    layOut({ ...DESKTOP, frame: { ...DESKTOP.frame, top: 0, left: 0 } })
    act(() => { window.dispatchEvent(new Event('resize')) })
    expect(seen.map.insets.left).toBe(64)
    layOut(DESKTOP)
    seen.renders = []
    await act(async () => go('/map?flyTo=P1&lat=18&lon=-66.75'))
    const first = seen.renders.find(({ cameraCommand }) => cameraCommand)
    expect(first.cameraCommand).toEqual({ type: 'flyTo', center: [-66.75, 18] })
    expect(first.insets).toEqual({ top: 96, right: 464, bottom: 0, left: 300 })
  })

  it('claims nothing is covered when the page has not been laid out', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    await renderPage()
    expect(seen.map.insets).toEqual({ top: 0, right: 0, bottom: 0, left: 0 })
  })

  it('tells the page around it what is covered, as long as the map is the page', async () => {
    layOut(DESKTOP)
    await renderPage()
    mapIsReady()
    // The assistant's button keeps above the credits of the map, and in a narrow frame above the note about the assets.
    expect(getShell()).toMatchObject({ insets: { top: 96, right: 464, bottom: 32 + 44, left: 300 }, mapOnly: false })
    fireEvent.click(screen.getByRole('button', { name: 'Hide assets list' }))
    expect(getShell()).toMatchObject({ insets: { top: 96, right: 0, bottom: 32, left: 300 }, mapOnly: false })
    act(() => window.__gisWorkspace.store.actions.setMapOnly(true))
    expect(getShell().mapOnly).toBe(true)

    await act(async () => go('/alerts'))
    expect(getShell()).toMatchObject({ insets: { top: 0, right: 0, bottom: 0, left: 0 }, mapOnly: false })
  })

  it('tells the list that the assets are on their way, which is not the same as none', async () => {
    let arrive
    server['/assets'] = () => new Promise((resolve) => { arrive = resolve })
    await renderPage()
    expect(seen.table.isLoading).toBe(true)
    await act(async () => arrive([PLANT]))
    await waitFor(() => expect(seen.table).toMatchObject({ isLoading: false, assets: [PLANT] }))
  })

  it.each([
    ['did not arrive', undefined, 'The source answered with error 404.'],
    ['is no list', { detail: 'down' }, 'The answer of the source could not be read.'],
  ])('says that the list %s, with a way to ask again, and never shows an empty one', async (_, assets, reason) => {
    layOut(DESKTOP)
    server['/assets'] = assets
    await renderPage()
    await waitFor(() => expect(seen.table.isLoading).toBe(false))
    expect(seen.table.assets).toEqual([])
    render(seen.table.failure)
    expect(screen.getByRole('status')).toHaveTextContent(`Could not load. ${reason}`)

    let arrive
    server['/assets'] = () => new Promise((resolve) => { arrive = resolve })
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(seen.table.isLoading).toBe(true))
    await act(async () => arrive([PLANT]))
    await waitFor(() => expect(seen.table).toMatchObject({ assets: [PLANT], isLoading: false, failure: null }))
  })

  it('leaves out of the list what is no asset, and keeps the list when it cannot be read again', async () => {
    layOut(DESKTOP)
    server['/assets'] = [null, PLANT, 'C1']
    await renderPage()
    await waitFor(() => expect(seen.table).toMatchObject({ assets: [PLANT], isLoading: false, failure: null }))
    server['/assets'] = undefined
    await act(() => queries.refetchQueries({ queryKey: ['assets', {}] }))
    expect(requests.filter(([, path]) => path === '/assets')).toHaveLength(2)
    expect(seen.table).toMatchObject({ assets: [PLANT], isLoading: false, failure: null })
  })

  it('notes when the newest picture from the network arrived, for the card shows the time', async () => {
    await renderPage()
    mapIsReady()
    for (const time of ['2026-12-24T10:00:00.000Z', '2026-12-24T10:05:00.000Z']) {
      vi.setSystemTime(time)
      act(() => seen.map.onStatus('nws_radar', { state: 'ready' }))
      expect(stateOf().statuses.nws_radar).toEqual({ state: 'ready', at: time })
    }
    vi.useRealTimers()
  })
})

describe('MapPage — what is kept between visits', () => {
  it('opens the map with what was stored, and saves nothing by opening', async () => {
    server['/gis-workspace/preferences'] = kept({ mode: 'hazards', camera: PONCE })
    await renderPage()
    expect(seen.map.initialCamera).toEqual(PONCE)
    expect(seen.map.layers.find(({ id }) => id === 'hazard_alerts').visible).toBe(true)

    vi.useFakeTimers()
    mapIsReady(PONCE)
    act(() => vi.advanceTimersByTime(5000))
    expect(seen.map.cameraCommand).toBeNull()
    expect(requests.filter(([method]) => method === 'POST')).toEqual([])
  })

  it('saves what a person changes', async () => {
    server['/gis-workspace/preferences'] = kept(null)
    await renderPage()
    mapIsReady()
    vi.useFakeTimers()
    act(() => seen.map.onCamera(PONCE))
    // It is laid over what is stored at that moment, so it is read again first.
    await act(() => vi.advanceTimersByTimeAsync(600))
    expect(requests.filter(([method]) => method === 'POST').map(([, path, body]) => [path, body.preferences.camera]))
      .toEqual([['/gis-workspace/preferences', PONCE]])
  })

  it('reads what the cards count while the map still waits for the stored state', async () => {
    server['/gis-workspace/preferences'] = () => new Promise(() => {})
    openPage()
    const counted = ['/assets.geojson', '/events', '/alerts.geojson', '/hydromet/gauges.geojson']
    await waitFor(() => expect(requests.map(([, path]) => path)).toEqual(expect.arrayContaining(counted)))
    expect(screen.queryByTestId('asset-map')).not.toBeInTheDocument()
  })

  it('does not open a disconnected map after its readiness timer or a late preference reply', async () => {
    vi.useFakeTimers()
    let arrive
    server['/gis-workspace/preferences'] = () => new Promise((resolve) => { arrive = resolve })
    const view = openPage()
    await act(async () => {})
    expect(screen.queryByTestId('asset-map')).not.toBeInTheDocument()
    view.unmount()
    await act(() => vi.advanceTimersByTimeAsync(1500))
    await act(async () => arrive(kept({ mode: 'hazards', camera: PONCE })))
    expect(seen.map).toBeNull()
    expect(requests.filter(([method]) => method === 'POST')).toEqual([])
  })

  it('asks for the stored state, which the map waits for, before it asks for data', async () => {
    await renderPage()
    expect(requests[0][1]).toBe('/gis-workspace/preferences')
    expect(requests.length).toBeGreaterThan(3)
  })

  it('waits one and a half seconds for the stored state, and takes a later one as long as nobody has done anything', async () => {
    vi.useFakeTimers()
    let arrive
    server['/gis-workspace/preferences'] = () => new Promise((resolve) => { arrive = resolve })
    openPage()
    await act(() => vi.advanceTimersByTimeAsync(1400))
    expect(screen.queryByTestId('asset-map')).not.toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(100))
    expect(seen.map.initialCamera).toBeNull()
    mapIsReady()

    await act(async () => arrive(kept({ mode: 'hazards', camera: PONCE })))
    expect(seen.map.cameraCommand).toEqual({ type: 'restore', camera: PONCE })
    expect(stateOf().mode).toBe('hazards')
  })

  it('leaves the map where a person moved it when the stored state arrives later', async () => {
    vi.useFakeTimers()
    let arrive
    server['/gis-workspace/preferences'] = () => new Promise((resolve) => { arrive = resolve })
    openPage()
    await act(() => vi.advanceTimersByTimeAsync(1500))
    mapIsReady()
    act(() => seen.map.onCamera(PONCE))

    await act(async () => arrive(kept({ mode: 'hazards', camera: HOME, favourites: ['power_assets'] })))
    expect(seen.map.cameraCommand).toBeNull()
    expect(stateOf()).toMatchObject({ mode: 'overview', camera: PONCE, favourites: ['power_assets'] })
  })
})

describe('MapPage — the camera', () => {
  it('knows where the map looks, without a change of the person', async () => {
    await renderPage()
    mapIsReady()
    expect(stateOf().camera).toEqual(HOME)
    expect(window.__gisWorkspace.store.getRevision()).toBe(0)
    expect(seen.map.cameraCommand).toBeNull()
  })

  it('follows the map without sending it anywhere, and sends it where a saved view was', async () => {
    await renderPage()
    mapIsReady()
    act(() => seen.map.onCamera(PONCE))
    expect(stateOf().camera).toEqual(PONCE)
    expect(seen.map.cameraCommand).toBeNull()

    let view
    act(() => { view = window.__gisWorkspace.store.actions.saveView('Ponce') })
    act(() => seen.map.onCamera(HOME))
    act(() => window.__gisWorkspace.store.actions.applyView(view))
    expect(seen.map.cameraCommand).toEqual({ type: 'restore', camera: PONCE })
  })

  it('tilts the map when a person switches terrain, and not when a mode brings its terrain along', async () => {
    await renderPage()
    mapIsReady()
    const { actions } = window.__gisWorkspace.store
    act(() => actions.setMode('terrain'))
    expect(seen.map.terrain).toBe(true)
    act(() => actions.setMode('overview'))
    expect(seen.map.terrain).toBe(false)
    expect(seen.map.cameraCommand).toBeNull()

    act(() => actions.setTerrain(true))
    expect(seen.map.cameraCommand).toEqual({ type: 'tilt', on: true })
    act(() => actions.setTerrain(false))
    expect(seen.map.cameraCommand).toEqual({ type: 'tilt', on: false })

    // A view has a tilt of its own.
    act(() => actions.applyView({ mode: 'overview', camera: PONCE, layers: { hillshade: { visible: true } } }))
    expect(seen.map.terrain).toBe(true)
    expect(seen.map.cameraCommand).toEqual({ type: 'restore', camera: PONCE })
  })
})

describe('MapPage — links', () => {
  const VIEW = (() => {
    const store = createWorkspaceStore({ registry: REGISTRY })
    store.actions.applyView({ mode: 'energy', basemap: 'local', camera: PONCE, layers: { power_assets: { visible: true, opacity: 0.5 } } })
    return shareLink(store.getState(), REGISTRY)
  })()

  it('opens with the view of a link', async () => {
    await renderPage(VIEW)
    expect(seen.map.initialCamera).toEqual(PONCE)
    expect(seen.map.basemap).toBe('local')
    expect(seen.map.layers.filter(({ visible }) => visible).map(({ id, opacity }) => [id, opacity])).toEqual([['power_assets', 0.5]])
  })

  it('follows a link while it is there, once, and saves none of it', async () => {
    await renderPage()
    mapIsReady()
    await act(async () => go('/map?mode=hydrology'))
    expect(stateOf().mode).toBe('hydrology')

    act(() => window.__gisWorkspace.store.actions.setMode('energy'))
    await act(async () => go('/alerts'))
    await act(async () => go(-1))
    expect(stateOf().mode).toBe('energy')

    await act(async () => go(VIEW))
    expect(seen.map.cameraCommand).toEqual({ type: 'restore', camera: PONCE })
    expect(window.__gisWorkspace.store.getRevision()).toBe(1)
  })

  // The four sorts, each with what it shows.
  const LINKS = [
    ['a share link', VIEW, { mode: 'energy', camera: PONCE }],
    ['a link of the earlier map', '/map#map=12.00/18/-66.6/0/0&layers=barrios:0.5', { mode: 'overview', camera: PONCE }],
    ['a link to a mode', '/map?mode=hydrology', { mode: 'hydrology' }],
    ['a link to one place', '/map?flyTo=P1&lat=18&lon=-66.75', { camera: { center: [-66.75, 18], zoom: 14, bearing: 0, pitch: 0 } }],
  ]
  const address = () => `${place.pathname}${place.search}${place.hash}`

  const LEFT = { title: 'This view came from a link. It is not saved as your map, and a reload will not bring it back. Go back to open the link again.' }

  it.each(LINKS)('keeps %s in the address until the person changes something, and then never comes back to it', async (_, link, shown) => {
    const before = { version: 1, mode: 'hazards', camera: HOME, favourites: ['springs'] }
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ contract_version: CONTRACT_VERSION, preferences: before }))
    const { unmount } = openPage('/alerts')
    await act(async () => go(link))
    await screen.findByTestId('asset-map')
    mapIsReady(shown.camera ?? HOME)
    expect(stateOf()).toMatchObject(shown)

    // Where the flight ends and what the layers report is no change of the person.
    const landed = { ...PONCE, center: [-66.7, 18.01] }
    act(() => seen.map.onCamera(landed, seen.map.cameraCommand ?? { type: 'restore', camera: PONCE }))
    act(() => seen.map.onStatus('nws_radar', { state: 'ready' }))
    expect(window.__gisWorkspace.store.getRevision()).toBe(0)
    expect(address()).toBe(link)

    const isView = Boolean(shown.mode)
    expect(seen.toast).not.toHaveBeenCalled()
    act(() => window.__gisWorkspace.store.actions.toggleFavourite('barrios'))
    expect(address()).toBe('/map')
    // A view is not saved, so a reload will not show it again. The person is told once, and it is one step back.
    expect(seen.toast.mock.calls).toEqual(isView ? [[LEFT]] : [])
    act(() => window.__gisWorkspace.store.actions.toggleFavourite('wells'))
    expect(seen.toast.mock.calls).toEqual(isView ? [[LEFT]] : [])
    if (isView) {
      await act(async () => go(-1))
      expect(address()).toBe(link)
      expect(stateOf()).toMatchObject({ mode: shown.mode, favourites: ['springs', 'barrios', 'wells'] })
    }
    // A place was flown to once: the step back leads to the page before the link.
    await act(async () => go(-1))
    expect(address()).toBe('/alerts')
    await act(async () => go(isView ? 2 : 1))
    expect(address()).toBe('/map')
    expect(stateOf()).toMatchObject(isView ? { mode: shown.mode } : { camera: landed })

    unmount()
    await renderPage(address())
    mapIsReady(seen.map.initialCamera)
    expect(stateOf()).toMatchObject({ ...before, favourites: ['springs', 'barrios', 'wells'] })
  })

  // One click can change two things, and a slow machine draws the page late.
  it('leaves a link by one step, also when two changes come before the page is drawn again', async () => {
    const { unmount } = openPage('/alerts')
    await act(async () => go(VIEW))
    await screen.findByTestId('asset-map')
    mapIsReady(PONCE)
    act(() => {
      const { actions } = window.__gisWorkspace.store
      actions.toggleFavourite('barrios')
      actions.toggleFavourite('wells')
    })
    expect(address()).toBe('/map')
    expect(seen.toast.mock.calls).toEqual([[LEFT]])
    await act(async () => go(-1))
    expect(address()).toBe(VIEW)
    await act(async () => go(-1))
    expect(address()).toBe('/alerts')
    unmount()
  })

  // The shared viewer writes the address without telling the router.
  it('takes a saved view out of the address again with the next change, and not before', async () => {
    await renderPage()
    mapIsReady()
    const { actions } = window.__gisWorkspace.store
    act(() => actions.setMode('energy'))
    const { key } = place
    window.history.replaceState(null, '', VIEW)
    act(() => seen.map.onStatus('nws_radar', { state: 'ready' }))
    act(() => actions.setMapOnly(true))
    expect(place.key).toBe(key)
    act(() => actions.setMode('overview'))
    expect(place.key).not.toBe(key)
    expect(address()).toBe('/map')
    window.history.replaceState(null, '', '/')
    const { key: last } = place
    act(() => actions.setMode('energy'))
    expect(place.key).toBe(last)
  })

  it('shows a link that was followed while the stored state was on its way on top of it', async () => {
    vi.useFakeTimers()
    let arrive
    server['/gis-workspace/preferences'] = () => new Promise((resolve) => { arrive = resolve })
    openPage()
    await act(() => vi.advanceTimersByTimeAsync(1500))
    mapIsReady()
    await act(async () => go('/map?mode=hydrology'))
    await act(async () => arrive(kept({ mode: 'hazards', camera: PONCE, favourites: ['springs'] })))
    expect(stateOf()).toMatchObject({ mode: 'hydrology', camera: PONCE, favourites: ['springs'] })
  })

  it('says so when a link cannot be read', async () => {
    await renderPage('/map?view=v9.nothing')
    expect(seen.toast).toHaveBeenCalledWith({ title: 'This map link could not be read. The map shows your own view.' })
  })

  it.each(['&lat=95&lon=-66', '&lat=18&lon=-660', '&lat=18', ''])('says so, and moves nothing, when a link leads to no place: "%s"', async (rest) => {
    await renderPage(`/map?flyTo=P1${rest}`)
    mapIsReady()
    expect(seen.map.cameraCommand).toBeNull()
    expect(stateOf().camera).toEqual(HOME)
    expect(seen.toast.mock.calls).toEqual([[{ title: 'This map link could not be read. The map shows your own view.' }]])
  })

  it('names what a link asks for and this map does not have, when it opens the page and later', async () => {
    const text = 'map=12.00/18/-66.6/0/0&layers=power_assets:1,flights:1&mode=energy&basemap=bing'
    const link = `/map?view=v1.${encodeURIComponent(text)}`
    const said = [{ title: 'This view also names something that this map does not have: basemap=bing, flights. The rest is shown.' }]
    await renderPage(link)
    mapIsReady(PONCE)
    expect(stateOf().mode).toBe('energy')
    expect(seen.toast.mock.calls).toEqual([said])
    await act(async () => go('/map?mode=hydrology'))
    expect(seen.toast.mock.calls).toEqual([said])
    await act(async () => go(link))
    expect(seen.toast.mock.calls).toEqual([said, said])
  })

  it('does not let a link fill the page with a text of its own', async () => {
    const names = Array.from({ length: 8 }, (_, n) => `${'your_session_is_over_'.repeat(4)}${n}:1`)
    await renderPage(`/map?view=v1.${encodeURIComponent(`map=12.00/18/-66.6/0/0&layers=${names.join(',')}&mode=energy&basemap=osm`)}`)
    const [[{ title }]] = seen.toast.mock.calls
    expect(title).toMatch(/^This view also names something that this map does not have: your_session_is_over_/)
    expect(title.length).toBeLessThan(230)
  })

  it('says so when a part of a link is missing, and leaves the layers as they are', async () => {
    await renderPage()
    mapIsReady()
    act(() => window.__gisWorkspace.store.actions.setLayerVisible('barrios', true))
    await act(async () => go('/map?view=v1.map=12.00/18/-66.6/0/0'))
    expect(seen.toast.mock.calls).toEqual([[{ title: 'This map link is not complete. The map shows what is left of it.' }]])
    expect(stateOf()).toMatchObject({ mode: 'overview', camera: PONCE })
    expect(seen.map.layers.find(({ id }) => id === 'barrios').visible).toBe(true)
  })

  it('says both when a link is cut short and also names something that this map does not have', async () => {
    await renderPage(`/map?view=v1.${encodeURIComponent('map=12.00/18/-66.6/0/0&layers=power_assets:1,flights:1')}`)
    expect(seen.toast.mock.calls).toEqual([[{
      title: 'This map link is not complete. The map shows what is left of it.',
      description: 'This view also names something that this map does not have: flights. The rest is shown.',
    }]])
  })

  it('names what is stored and this map does not have', async () => {
    server['/gis-workspace/preferences'] = kept({ mode: 'hazards', favourites: ['springs', 'flights'] })
    await renderPage()
    mapIsReady()
    expect(stateOf()).toMatchObject({ mode: 'hazards', favourites: ['springs'] })
    expect(seen.toast.mock.calls).toEqual([[{ title: 'Your saved map settings also name something that this map does not have: favourites.flights. The rest is as you left it.' }]])
  })

  it('flies to the asset of a "Show on map" link, and a stored view that arrives later does not call it back', async () => {
    vi.useFakeTimers()
    let arrive
    server['/gis-workspace/preferences'] = () => new Promise((resolve) => { arrive = resolve })
    openPage('/map?flyTo=P1&lat=18&lon=-66.75')
    await act(() => vi.advanceTimersByTimeAsync(1500))
    expect(seen.map.cameraCommand).toEqual({ type: 'flyTo', center: [-66.75, 18] })
    mapIsReady()
    await act(async () => arrive(kept({ camera: PONCE })))
    expect(seen.map.cameraCommand).toEqual({ type: 'flyTo', center: [-66.75, 18] })
    expect(window.__gisWorkspace.store.getRevision()).toBe(0)
  })

  it('takes no notice of the address of another page', async () => {
    await renderPage()
    mapIsReady()
    await act(async () => go('/assets?mode=hazards&flyTo=P1&lat=18&lon=-66'))
    expect(stateOf().mode).toBe('overview')
    expect(seen.map.cameraCommand).toBeNull()
  })
})

describe('MapPage — one selected record', () => {
  it('opens an asset of the map in the drawer, with its row of the list, and brings it to the middle', async () => {
    await renderPage()
    mapIsReady()
    await waitFor(() => expect(seen.table.assets).toHaveLength(2))
    act(() => seen.map.onSelect(hit('power_assets', 'asset', 'P1', { asset_id: 'P1' })))

    expect(seen.drawer.asset).toMatchObject(PLANT)
    expect(seen.table.selectedId).toBe('P1')
    expect(seen.map.selection).toMatchObject({ layerId: 'power_assets', recordId: 'P1' })
    expect(seen.map.cameraCommand).toEqual({ type: 'center', center: [-66.75, 18] })

    act(() => seen.drawer.onClose())
    expect(seen.drawer.asset).toBeNull()
    expect(seen.map.selection).toBeNull()
  })

  it('selects a row of the list in the layer that draws it, also when it has no place', async () => {
    await renderPage()
    mapIsReady()
    act(() => seen.table.onSelect(CANAL))
    expect(seen.map.selection).toEqual({ layerId: 'water_infrastructure', recordType: 'asset', recordId: 'C1', featureId: 'C1', lngLat: null })
    expect(seen.drawer.asset).toMatchObject(CANAL)
    expect(seen.map.cameraCommand).toBeNull()

    act(() => seen.table.onSelect(PLANT))
    expect(seen.map.selection).toMatchObject({ layerId: 'power_assets', lngLat: [-66.75, 18] })
    expect(seen.drawer.asset).toMatchObject(PLANT)
  })

  it('opens the asset of a river gauge, and keeps the gauge selected', async () => {
    await renderPage()
    mapIsReady()
    await waitFor(() => expect(seen.table.assets).toHaveLength(2))
    act(() => seen.map.onSelect(hit('river_gauges', 'gauge', 'G1', { lid: 'G1', asset_id: 'P1' })))
    expect(seen.drawer.asset).toMatchObject(PLANT)
    expect(seen.map.selection).toMatchObject({ layerId: 'river_gauges', recordId: 'G1' })
  })

  it('leaves for the page of an alert or a municipio, and finds the record selected on return', async () => {
    await renderPage()
    mapIsReady()
    await act(async () => seen.map.onSelect(hit('other_alerts', 'alert', 'A/1', { alert_id: 'A/1' })))
    expect(place.pathname).toBe('/alerts/A%2F1')
    await act(async () => go(-1))
    expect(seen.map.selection).toMatchObject({ recordId: 'A/1' })

    await act(async () => seen.map.onSelect(hit('municipios', 'municipio', '72113', { geoid: '72113', name: 'Juana Díaz' })))
    expect(place.pathname).toBe('/municipios/Juana%20D%C3%ADaz')
  })

  it('closes the drawer with the page, not the selection', async () => {
    await renderPage()
    mapIsReady()
    act(() => seen.table.onSelect(PLANT))
    await act(async () => go('/alerts'))
    expect(seen.drawer.asset).toBeNull()
    expect(seen.table.active).toBe(false)
    await act(async () => go(-1))
    expect(seen.drawer.asset).toBeNull()
    expect(seen.table.active).toBe(true)
    expect(seen.map.selection).toMatchObject({ recordId: 'P1' })
  })

  it('reads no records while another page is shown', async () => {
    const paths = () => requests.map(([, path]) => path)
    openPage('/alerts')
    await waitFor(() => expect(paths()).toContain('/gis-workspace/preferences'))
    await act(async () => {})
    expect(paths()).toEqual(['/gis-workspace/preferences'])
    act(() => go('/map'))
    await waitFor(() => expect(paths()).toEqual(expect.arrayContaining(['/assets', '/assets.geojson', '/summary/coverage'])))
  })

  it('is still marked in the list on return, when its drawer is closed', async () => {
    await renderPage()
    mapIsReady()
    act(() => seen.table.onSelect(PLANT))
    await act(async () => go('/alerts'))
    await act(async () => go(-1))
    expect(seen.drawer.asset).toBeNull()
    expect(seen.table.selectedId).toBe('P1')
  })
})

describe('MapPage — with a store in this browser', () => {
  it('keeps the arrangement of a person without a user workspace here', async () => {
    const { unmount } = await renderPage()
    mapIsReady()
    act(() => window.__gisWorkspace.store.actions.setLayerVisible('barrios', true))
    unmount()
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)).preferences.overrides.overview.layers).toEqual({ barrios: { visible: true } })

    await renderPage()
    expect(seen.map.layers.find(({ id }) => id === 'barrios').visible).toBe(true)
  })
})
