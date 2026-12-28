import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const print = vi.hoisted(() => vi.fn(async () => {}))
const toast = vi.hoisted(() => vi.fn())
vi.mock('../../ui/use-toast', () => ({ useToast: () => ({ toast }) }))
vi.mock('../../../lib/gis/printMap.js', async (original) => ({ ...(await original()), printMap: print }))
vi.mock('maplibre-gl', async () => ({
  setWorkerUrl: vi.fn(),
  Map: (await import('../../../test/engineMap.js')).EngineMap,
  NavigationControl: class NavigationControl {},
  ScaleControl: class ScaleControl {},
}))
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url', () => ({ default: 'worker.js' }))

import { readLink } from '../state/urlState.js'
import { REGISTRY } from '../registry/index.js'
import { callsOf, click, renderMap } from '../../../test/renderMap.jsx'

const CATALOG = {
  layers: [
    { layer_id: 'power_assets', title: 'Power assets of the server', exportable: true },
    { layer_id: 'alerts', title: 'Alerts of the server' },
  ],
}
const PONCE = { center: [-66.6, 18], zoom: 12, bearing: 0, pitch: 0 }
const INSETS = { top: 100, right: 400, bottom: 0, left: 0 }

let answers
beforeEach(() => {
  localStorage.clear()
  answers = { '/gis/catalog': CATALOG }
  vi.stubGlobal('fetch', async (address) => {
    const path = new URL(address, 'http://localhost').pathname
    return path in answers
      ? new Response(JSON.stringify(answers[path]), { headers: { 'content-type': 'application/json' } })
      : new Response('{}', { status: 404 })
  })
  print.mockClear()
  toast.mockClear()
})
afterEach(() => {
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

function openControls(props) {
  const view = renderMap(props)
  fireEvent.click(screen.getByRole('button', { name: 'Spatial tools' }))
  return view
}
const button = (name) => screen.getByRole('button', { name })
const sliders = () => screen.getAllByRole('slider').map((slider) => slider.closest('label').textContent.replace(/\s*opacity.*$/, '').trim())

describe('the shared viewer on the map of the workspace', () => {
  it('draws no layer and moves nothing by itself', () => {
    const { map } = renderMap({ basemap: 'local' })
    expect(callsOf(map, 'jumpTo')).toEqual([])
    expect(callsOf(map, 'flyTo')).toEqual([])
    expect(screen.queryByRole('slider')).not.toBeInTheDocument()
  })

  // The page has read the address. The second is a damaged link, which the page refuses and the viewer takes for a place.
  it.each(['#map=12.00/18/-66.6/0/0&layers=barrios:0.5', '#map=////&layers='])('does not follow the address on its own: %s', (hash) => {
    window.history.replaceState(null, '', `/map${hash}`)
    const onCamera = vi.fn()
    const { map } = renderMap({ initialCamera: { ...PONCE, zoom: 9 }, onCamera })
    expect(callsOf(map, 'jumpTo')).toEqual([])
    expect(map.getZoom()).toBe(9)
    expect(onCamera).not.toHaveBeenCalled()
  })

  it('goes back and forward between the views', () => {
    const { map } = openControls()
    expect(button('Back')).toBeDisabled()
    act(() => map.jumpTo(PONCE))
    act(() => map.jumpTo({ ...PONCE, zoom: 9 }))
    fireEvent.click(button('Back'))
    expect(map.getZoom()).toBe(12)
    fireEvent.click(button('Forward'))
    expect(map.getZoom()).toBe(9)
  })

  // The list of the shared viewer keeps no tilt and no turn, and Home takes both away.
  it('finds a view again as it was, tilted and turned', () => {
    const onApi = vi.fn()
    const { map } = openControls({ onApi })
    act(() => map.jumpTo(PONCE))
    act(() => map.easeTo({ pitch: 55, bearing: 30 }))
    fireEvent.click(button('Home'))
    expect(map.camera).toMatchObject({ bearing: 0, pitch: 0 })
    const home = map.camera
    fireEvent.click(button('Back'))
    expect(map.camera).toEqual({ ...PONCE, bearing: 30, pitch: 55 })
    // The buttons of the panels take the same steps.
    expect(onApi.mock.lastCall[0]).toMatchObject({ canBack: true, canForward: true })
    act(() => onApi.mock.lastCall[0].forward())
    expect(map.camera).toEqual(home)
    expect(button('Forward')).toBeDisabled()
    act(() => onApi.mock.lastCall[0].back())
    expect(map.camera).toEqual({ ...PONCE, bearing: 30, pitch: 55 })
    // Tilting the map in its place was no view of its own.
    fireEvent.click(button('Back'))
    expect(map.camera).toMatchObject({ center: map.options.bounds[0].map((west, axis) => (west + map.options.bounds[1][axis]) / 2) })
    expect(button('Back')).toBeDisabled()
  })

  it('goes home into the part that no panel covers', () => {
    const { map } = openControls({ insets: INSETS })
    fireEvent.click(button('Home'))
    expect(callsOf(map, 'fitBounds')[0]).toMatchObject([[[-68.004, 17.831], [-65.168, 18.567]], { padding: { top: 140, right: 440, bottom: 40, left: 40 } }])
  })
})

describe('what its controls say about layers', () => {
  it('is what the store says, by the names of the workspace', () => {
    const { store } = openControls()
    expect(sliders()).toContain('Power assets')
    expect(sliders()).not.toContain('Barrios')

    act(() => store.actions.setLayerVisible('barrios', true))
    expect(sliders()).toContain('Barrios')
    const slider = screen.getAllByRole('slider')[sliders().indexOf('Power assets')]
    fireEvent.change(slider, { target: { value: '0.4' } })
    expect(store.select.layer(store.getState(), 'power_assets').opacity).toBe(0.4)
  })

  it('puts the view into the address, as a link that opens it again', () => {
    const { map, store } = openControls()
    act(() => store.actions.setLayerVisible('barrios', true))
    act(() => map.jumpTo(PONCE))
    act(() => { fireEvent.click(button('Save view to URL')) })
    expect(window.location.pathname).toBe('/map')
    const { kind, view } = readLink(window.location, REGISTRY)
    expect(kind).toBe('share')
    expect(view.camera).toMatchObject({ center: [-66.6, 18], zoom: 12 })
    expect(view.layers.barrios).toMatchObject({ visible: true })
    // The link shows where the map looks now, also when it has not come to rest yet.
    expect(store.getState().camera).toMatchObject({ center: [-66.6, 18], zoom: 12 })
  })
})

describe('the query of an area', () => {
  it('offers its answer as a file, for the layers that the server gives away', async () => {
    const layers = [{ layer_id: 'power_assets', matched_count: 1 }, { layer_id: 'alerts', matched_count: 2 }]
    answers['/gis/query'] = { total_matched: 3, layers, evidence_state: 'OBSERVED' }
    const { map } = openControls()
    fireEvent.click(button('Polygon query'))
    for (const [lng, lat] of [[10, 10], [20, 10], [20, 20]]) await click(map, lng, lat)
    fireEvent.click(button('Run query'))
    expect(await screen.findByRole('button', { name: 'Export GeoJSON' })).toBeInTheDocument()
    expect(screen.getByText(/^power_assets: 1/)).not.toHaveTextContent('not exportable')
    expect(screen.getByText(/^alerts: 2/)).toHaveTextContent('not exportable')
  })
})

describe('bookmarks', () => {
  const field = () => screen.getByPlaceholderText('Bookmark name')

  it('keep the form they had, with the names of the list of the server', () => {
    const { map, store } = openControls()
    act(() => store.actions.setLayerOpacity('power_assets', 0.5))
    act(() => map.jumpTo(PONCE))
    fireEvent.change(field(), { target: { value: 'Ponce' } })
    fireEvent.click(button('Save bookmark'))
    const [saved] = JSON.parse(localStorage.getItem('spiderweb_gis_bookmarks'))
    expect(saved).toMatchObject({ name: 'Ponce', state: { center: [-66.6, 18], zoom: 12, layers: { power_assets: 0.5 } } })
    expect(Object.keys(saved.state.layers)).not.toContain('water_infrastructure')
  })

  const visible = (store) => store.select.layers(store.getState()).filter((layer) => layer.visible)
    .map(({ id, opacity, filter, style }) => ({ id, opacity, filter, style }))

  const MODES = REGISTRY.modes.filter(({ selectable }) => selectable).map(({ id }) => id)
  it.each(MODES)('open the picture that was saved in the mode %s', (mode) => {
    const { map, store } = openControls()
    const { actions, select, getState } = store
    act(() => {
      actions.setMode(mode)
      actions.setLayerVisible('water_infrastructure', false)
      actions.setLayerVisible('barrios', true)
      actions.setLayerOpacity('barrios', 0.5)
      actions.setLayerFilter('power_assets', { text: 'costa' })
      actions.setBasemap('local')
      actions.setAreaFilter({ type: 'municipio', id: 'Ponce', name: 'Ponce' })
      map.jumpTo(PONCE)
    })
    const saved = { layers: visible(store), filters: getState().filters }
    fireEvent.change(field(), { target: { value: 'My view' } })
    fireEvent.click(button('Save bookmark'))
    act(() => {
      actions.resetAll()
      actions.setMode(MODES.find((id) => id !== mode))
      actions.setBasemap('satellite')
      map.jumpTo({ ...PONCE, zoom: 7 })
    })
    fireEvent.click(button('My view'))
    expect({ layers: visible(store), filters: getState().filters }).toEqual(saved)
    expect(getState()).toMatchObject({ mode, camera: PONCE })
    expect(select.basemap(getState())).toBe('local')
    expect(toast).not.toHaveBeenCalled()
  })

  it('that were saved before the workspace change only what they name', () => {
    localStorage.setItem('spiderweb_gis_bookmarks', JSON.stringify([
      { name: 'Alerts', saved_at: '2026-01-01T00:00:00Z', state: { ...PONCE, layers: { alerts: 0.3, municipios: 1, flights: 1 } } },
    ]))
    const { store } = openControls()
    act(() => {
      store.actions.setMode('water_infrastructure')
      store.actions.setLayerVisible('water_infrastructure', false)
      store.actions.setBasemap('satellite')
    })
    const before = visible(store)
    fireEvent.click(button('Alerts'))
    expect(store.getState().mode).toBe('water_infrastructure')
    expect(store.select.basemap(store.getState())).toBe('satellite')
    const now = visible(store).map(({ id }) => id)
    expect(now).not.toContain('water_infrastructure')
    expect(now).toEqual(expect.arrayContaining([...before.map(({ id }) => id), 'other_alerts', 'hazard_alerts', 'municipios']))
    expect(toast.mock.calls).toEqual([[{ title: 'This view also names something that this map does not have: flights. The rest is shown.' }]])
  })

  it('that were saved before the workspace are opened by the store, and can be deleted', () => {
    localStorage.setItem('spiderweb_gis_bookmarks', JSON.stringify([
      { name: 'Alerts', saved_at: '2026-01-01T00:00:00Z', state: { ...PONCE, layers: { alerts: 0.3 } } },
    ]))
    const { store } = openControls()
    fireEvent.click(button('Alerts'))
    const shown = store.select.layers(store.getState()).filter(({ visible }) => visible).map(({ id, opacity }) => [id, opacity])
    expect(shown).toEqual(expect.arrayContaining([['other_alerts', 0.3], ['hazard_alerts', 0.3]]))
    // As before, a bookmark switches its own layers on and leaves the others as they are.
    expect(shown).toContainEqual(['power_assets', 1])
    expect(store.getState().camera).toMatchObject(PONCE)

    fireEvent.click(button('Delete bookmark Alerts'))
    expect(JSON.parse(localStorage.getItem('spiderweb_gis_bookmarks'))).toEqual([])
  })
})

describe('search and print', () => {
  it('shows a hit in the free part, close to a point and around a shape', async () => {
    answers['/gis/search'] = {
      hits: [
        { kind: 'feature', layer_id: 'power_assets', feature_id: 'A1', label: 'Costa Sur', anchor: [-66.75, 18] },
        { kind: 'place', layer_id: null, feature_id: null, label: 'Ponce', bbox: [-66.8, 17.9, -66.4, 18.2], anchor: [-66.6, 18] },
      ],
    }
    const { map } = openControls({ insets: INSETS })
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search the map' }), { target: { value: 'ponce' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Costa Sur · Power assets' }))
    expect(callsOf(map, 'flyTo')[0][0]).toMatchObject({ center: [-66.75, 18], zoom: 13, offset: [-200, 50] })
    fireEvent.click(screen.getByRole('button', { name: /^Ponce/ }))
    expect(callsOf(map, 'fitBounds')[0]).toMatchObject([[[-66.8, 17.9], [-66.4, 18.2]], { padding: { top: 140, right: 440 } }])
  })

  it('says why a map could not be printed, until the next try', async () => {
    openControls()
    print.mockRejectedValueOnce(new Error('canvas export failed'))
    fireEvent.click(button('Print'))
    expect(await screen.findByText(/canvas export failed/)).toBeInTheDocument()
    expect(print.mock.calls[0][1].layers.map(({ layer_id: id }) => id)).toContain('power_assets')
    fireEvent.click(button('Print'))
    await waitFor(() => expect(screen.queryByText(/canvas export failed/)).not.toBeInTheDocument())
  })
})
