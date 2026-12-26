import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const print = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('../../../lib/gis/printMap.js', async (original) => ({ ...(await original()), printMap: print }))
vi.mock('maplibre-gl', async () => ({
  setWorkerUrl: vi.fn(),
  Map: (await import('../../../test/engineMap.js')).EngineMap,
  NavigationControl: class NavigationControl {},
  ScaleControl: class ScaleControl {},
}))
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url', () => ({ default: 'worker.js' }))

import { readLink } from '../state/urlState.js'
import { installUnavailableStorageBinding } from './viewerStorage.js'
import { REGISTRY } from '../registry/index.js'
import { callsOf, renderMap } from '../../../test/renderMap.jsx'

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

describe('native optional storage through the actual map viewer entry', () => {
  it('a missing native/Guest binding admits only null and the map and URL link remain usable', () => {
    vi.stubGlobal('__PRII_SESSION__', { mode: 'guest' })
    vi.stubGlobal('localStorage', undefined)
    expect(installUnavailableStorageBinding()).toBe(true)
    expect(globalThis.localStorage).toBeNull()
    const { map } = openControls()
    expect(screen.getByText('Bookmarks cannot be saved or deleted in Guest mode. Share views by URL instead.')).toBeInTheDocument()
    expect(screen.getByText('Bookmarks cannot be saved or deleted in Guest mode. Share views by URL instead.').parentElement).toHaveAttribute('data-gw-bookmarks-unavailable')
    act(() => map.jumpTo(PONCE))
    fireEvent.click(button('Save view to URL'))
    expect(readLink(window.location, REGISTRY).view.camera).toMatchObject({ center: [-66.6, 18], zoom: 12 })
    fireEvent.change(screen.getByPlaceholderText('Bookmark name'), { target: { value: 'Refused' } })
    fireEvent.click(button('Save bookmark'))
    expect(globalThis.localStorage).toBeNull()
    expect(screen.queryByRole('button', { name: 'Refused' })).not.toBeInTheDocument()
  })
  it('a denied accessor is admitted fail-closed and real map controls stay active', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => { throw Error('denied') } })
    try {
      expect(installUnavailableStorageBinding()).toBe(true)
      const { map } = openControls()
      expect(screen.getByText('Bookmarks cannot be saved or deleted: browser storage is unavailable. Share views by URL instead.')).toBeInTheDocument()
      fireEvent.click(button('Home'))
      expect(callsOf(map, 'fitBounds')).toHaveLength(1)
    } finally {
      Object.defineProperty(globalThis, 'localStorage', descriptor)
    }
  })
  it('write refusal preserves the stored list and makes the actual control unavailable', () => {
    const stored = JSON.stringify([{ name: 'Prior', savedAt: '2026-01-01T00:00:00Z', state: { ...PONCE, layers: { power_assets: 1 } } }])
    const storage = { getItem: vi.fn(() => stored), setItem: vi.fn(() => { throw Error('denied') }) }
    vi.stubGlobal('localStorage', storage)
    openControls()
    expect(button('Prior')).toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText('Bookmark name'), { target: { value: 'Denied' } })
    fireEvent.click(button('Save bookmark'))
    expect(storage.setItem).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Bookmarks cannot be saved or deleted: browser storage is unavailable. Share views by URL instead.')).toBeInTheDocument()
    expect(button('Prior')).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Denied' })).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText('Bookmark name')).toHaveValue('Denied')
    expect(screen.getByPlaceholderText('Bookmark name')).toBeDisabled()
    expect(button('Delete bookmark Prior')).toBeDisabled()
    fireEvent.click(button('Delete bookmark Prior'))
    expect(storage.setItem).toHaveBeenCalledTimes(1)
  })
  it('Guest never exposes or changes existing stored bookmarks even if browser Storage works', () => {
    const stored = JSON.stringify([{ name: 'Operator bookmark', savedAt: '2026-01-01T00:00:00Z', state: { ...PONCE, layers: {} } }])
    localStorage.setItem('spiderweb_gis_bookmarks', stored)
    const read = vi.spyOn(Storage.prototype, 'getItem')
    const write = vi.spyOn(Storage.prototype, 'setItem')
    vi.stubGlobal('__PRII_SESSION__', { mode: 'guest' })
    try {
      openControls()
      expect(screen.queryByRole('button', { name: 'Operator bookmark' })).not.toBeInTheDocument()
      expect(screen.getByPlaceholderText('Bookmark name')).toBeDisabled()
      expect(button('Save bookmark')).toBeDisabled()
      fireEvent.click(button('Save bookmark'))
      expect(read.mock.calls.filter(([key]) => key === 'spiderweb_gis_bookmarks')).toHaveLength(0)
      expect(write.mock.calls.filter(([key]) => key === 'spiderweb_gis_bookmarks')).toHaveLength(0)
      expect(localStorage.getItem('spiderweb_gis_bookmarks')).toBe(stored)
    } finally { read.mockRestore(); write.mockRestore() }
  })
  it('revoked host capability drops prior visible bookmarks and refuses the old store at the point of action', () => {
    const stored = JSON.stringify([{ name: 'Prior capability', savedAt: '2026-01-01T00:00:00Z', state: { ...PONCE, layers: {} } }])
    const storage = { getItem: vi.fn(() => stored), setItem: vi.fn() }
    vi.stubGlobal('localStorage', storage)
    openControls()
    expect(button('Prior capability')).toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText('Bookmark name'), { target: { value: 'Must not write' } })
    vi.stubGlobal('localStorage', null)
    fireEvent.click(button('Save bookmark'))
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Prior capability' })).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText('Bookmark name')).toHaveValue('Must not write')
    expect(button('Save bookmark')).toBeDisabled()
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
