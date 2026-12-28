import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('maplibre-gl', async () => ({
  setWorkerUrl: vi.fn(),
  Map: (await import('@/test/engineMap')).EngineMap,
  NavigationControl: class NavigationControl {},
  ScaleControl: class ScaleControl {},
}))
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url', () => ({ default: 'worker.js' }))

import { at } from '@/test/engineMap'
import { alert, asset, event, municipio } from '@/test/records'
import { MIN_ZOOM } from '@/components/gis-workspace/host/extent'
import { callsOf, click, move, renderMap } from '@/test/renderMap'

const VIEW = { center: [-66.5, 18.2], zoom: 11, bearing: 20, pitch: 40 }
const COVERED = { top: 100, right: 400, bottom: 0, left: 0 }

beforeEach(() => vi.stubGlobal('fetch', () => new Promise(() => {})))
afterEach(() => {
  vi.unstubAllGlobals()
  document.documentElement.lang = 'en'
})

describe('AssetMap — the start', () => {
  it('opens on the whole of Puerto Rico in the uncovered part, or where it is told to', () => {
    const { map: home } = renderMap({ insets: COVERED, homeExtent: [-68, 17, -65, 19] })
    expect(home.options.bounds).toEqual([[-68, 17], [-65, 19]])
    expect(home.options.fitBoundsOptions.padding).toEqual({ top: 140, right: 440, bottom: 40, left: 40 })

    const { map: restored } = renderMap({ insets: COVERED, initialCamera: VIEW })
    expect(restored.options).toMatchObject(VIEW)
    expect(restored.options.bounds).toBeUndefined()
  })

  // Rule 3 of the GUI standard. The next move that somebody asks for lands in what is free then.
  it('stays where it is when a panel opens or closes', () => {
    const onCamera = vi.fn()
    const { map, update } = renderMap({ insets: COVERED, onCamera })
    const moves = () => ['easeTo', 'flyTo', 'jumpTo', 'fitBounds'].flatMap((name) => callsOf(map, name))
    update({ insets: { ...COVERED, right: 0 } })
    expect(moves()).toEqual([])
    expect(onCamera).not.toHaveBeenCalled()

    update({ insets: { ...COVERED, right: 0 }, cameraCommand: { type: 'home' } })
    expect(moves()).toMatchObject([[expect.anything(), { padding: { top: 140, right: 40, bottom: 40, left: 40 } }]])
  })

  it('is one map for good: it says once that it is ready, also after the graphics context was lost', () => {
    const onReady = vi.fn()
    const { container, map, update } = renderMap({ load: false, onReady })
    const box = container.querySelector('[data-map-ready]')
    expect(box).toHaveAttribute('data-map-ready', 'false')

    act(() => map.load())
    expect(box).toHaveAttribute('data-map-ready', 'true')
    act(() => {
      map.loseContext()
      map.restoreContext()
    })
    update({ insets: COVERED, initialCamera: VIEW })
    expect(onReady.mock.calls).toEqual([[map]])
    expect(container.querySelectorAll('canvas')).toHaveLength(1)
  })

  it('draws what it is told', () => {
    const { map, store, update } = renderMap({ data: { power_assets: [asset('ASSET_1', 20)] } })
    expect(map.getSource('src-power_assets').data.features).toHaveLength(1)
    expect(map.getLayer('power_assets-dot').layout.visibility).toBe('visible')

    act(() => store.actions.setLayerVisible('power_assets', false))
    expect(map.getLayer('power_assets-dot').layout.visibility).toBe('none')

    act(() => store.actions.setLayerVisible('power_assets', true))
    update({ data: { power_assets: [asset('ASSET_1', 20), asset('ASSET_2', 30)] } })
    expect(map.getSource('src-power_assets').data.features).toHaveLength(2)
  })

  it('names the parts of the engine in the language of the page', () => {
    document.documentElement.lang = 'es-PR'
    const { map } = renderMap()
    expect(map.options.locale).toMatchObject({ 'NavigationControl.ZoomIn': 'Acercar', 'NavigationControl.ZoomOut': 'Alejar' })
    expect(map.canvas).toHaveAccessibleName('Mapa interactivo')
  })

  it('cannot be zoomed out further than the whole of Puerto Rico needs', () => {
    expect(renderMap().map.options.minZoom).toBe(MIN_ZOOM)
  })

  it('calls the map by its new name when the page changes its language', async () => {
    const { map } = renderMap()
    expect(map.canvas).toHaveAccessibleName('Interactive map')
    document.documentElement.lang = 'es-PR'
    await waitFor(() => expect(map.canvas).toHaveAccessibleName('Mapa interactivo'))
  })

  it('leaves the page alive when a map without a context cannot be taken down', () => {
    const { map, unmount } = renderMap()
    map.remove = () => { throw new Error('no context') }
    expect(() => unmount()).not.toThrow()
  })
})

describe('AssetMap — the camera', () => {
  it('reports where the map came to rest, and says nothing when only its box has changed', () => {
    const onCamera = vi.fn()
    const { map } = renderMap({ onCamera })
    act(() => map.fire('moveend', {}))
    expect(onCamera).not.toHaveBeenCalled()

    act(() => map.jumpTo(VIEW))
    act(() => map.fire('moveend', {}))
    expect(onCamera.mock.calls).toEqual([[VIEW, null]])
  })

  it('says which command brought it there, and blames no command for another move', () => {
    const onCamera = vi.fn()
    const { map, update } = renderMap({ onCamera })
    // The map is still going on after the person let go of it.
    map.stop = () => {
      map.stop = () => {}
      map.jumpTo(VIEW)
    }
    const flight = { type: 'flyTo', center: [20, 10] }
    update({ cameraCommand: flight })
    expect(onCamera.mock.calls).toEqual([[VIEW, null], [{ ...VIEW, center: [20, 10], zoom: 14 }, flight]])
    onCamera.mockClear()

    act(() => map.jumpTo(VIEW))
    // It leads to where the map is, so there is nothing to report.
    update({ cameraCommand: { type: 'restore', camera: VIEW } })
    act(() => map.jumpTo({ ...VIEW, zoom: 9 }))
    expect(onCamera.mock.calls).toEqual([[VIEW, null], [{ ...VIEW, zoom: 9 }, null]])
  })

  it('carries out each command once, as soon as there is a map, and after the layers', () => {
    const command = { type: 'restore', camera: VIEW }
    const { map, update } = renderMap({ load: false, cameraCommand: command, basemap: 'satellite' })
    expect(map.calls).toEqual([])
    act(() => map.load())
    expect(callsOf(map, 'jumpTo')).toEqual([[VIEW]])
    const names = map.calls.map(([name, id]) => (name === 'jumpTo' ? name : id))
    expect(names.indexOf('jumpTo')).toBeGreaterThan(names.lastIndexOf('satellite-raster'))

    update({ insets: COVERED })
    expect(callsOf(map, 'jumpTo')).toHaveLength(1)
    update({ cameraCommand: { type: 'center', center: [-66, 18] }, insets: COVERED })
    expect(callsOf(map, 'easeTo')).toEqual([[{ center: [-66, 18], duration: 450, offset: [-200, 50] }]])
  })
})

describe('AssetMap — what others may ask', () => {
  it('gives panels an interface to the map, with the views to go back to', () => {
    const onApi = vi.fn()
    const { map } = renderMap({ onApi, data: { power_assets: [asset('ASSET_1', 20)], municipios: [municipio()] }, insets: COVERED })
    const api = () => onApi.mock.lastCall[0]
    expect(api().canBack).toBe(false)

    act(() => { expect(api().flyToFeature('power_assets', 'ASSET_1')).toBe(true) })
    expect(callsOf(map, 'flyTo')[0][0]).toMatchObject({ center: [20, 10], offset: [-200, 50] })
    act(() => { expect(api().flyToFeature('power_assets', 'nowhere')).toBe(false) })
    expect(api().canBack).toBe(true)
    act(() => api().back())
    expect(api()).toMatchObject({ canBack: false, canForward: true })

    expect(api().pickAt([200, 100]).map(({ kind, recordId }) => [kind, recordId])).toEqual([['pin', 'ASSET_1'], ['municipio', '72113']])
  })

  it('lets a panel offer a layer to the engine once more that it refused', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const [onApi, onStatus] = [vi.fn(), vi.fn()]
    const { map } = renderMap({ load: false, onApi, onStatus, data: { power_assets: [asset('ASSET_1', 20)] } })
    const { addLayer } = map
    map.addLayer = (layer, before) => {
      if (layer.id !== 'power_assets-dot') return addLayer.call(map, layer, before)
      map.addLayer = addLayer
      throw new Error('out of memory')
    }
    act(() => map.load())
    expect(map.getLayer('power_assets-dot')).toBeUndefined()
    expect(onStatus).toHaveBeenLastCalledWith('power_assets', { state: 'error', reason: 'not_drawn' })

    act(() => onApi.mock.lastCall[0].redraw('power_assets'))
    expect(map.getLayer('power_assets-dot').layout.visibility).toBe('visible')
    expect(onStatus).toHaveBeenLastCalledWith('power_assets', { state: 'ready' })
    console.error.mockRestore()
  })

  it('follows the pointer without drawing anything again', () => {
    const onApi = vi.fn()
    const { map } = renderMap({ onApi })
    const [api] = onApi.mock.lastCall
    const heard = vi.fn(() => api.pointer)
    api.subscribePointer(heard)
    move(map, 20)
    expect(heard).toHaveLastReturnedWith([20, 10])
    act(() => map.fire('mouseout', {}))
    expect(heard).toHaveLastReturnedWith(null)
    expect(onApi).toHaveBeenCalledTimes(1)
  })

  it('opens the menu of a point with everything that is there, and leaves the right button alone without one', () => {
    const originalEvent = { preventDefault: vi.fn() }
    const press = (map) => act(() => map.fire('contextmenu', { ...at(20, 10), originalEvent }))
    const { map, update } = renderMap({ on: ['other_alerts'], data: { other_alerts: [alert('A', 20)], power_assets: [asset('B', 20)] } })
    press(map)
    expect(originalEvent.preventDefault).not.toHaveBeenCalled()

    const onContextMenu = vi.fn()
    update({ onContextMenu })
    press(map)
    expect(originalEvent.preventDefault).toHaveBeenCalledTimes(1)
    expect(onContextMenu).toHaveBeenCalledWith({ point: [200, 100], lngLat: [20, 10], hits: expect.any(Array) })
    expect(onContextMenu.mock.lastCall[0].hits.map(({ recordId }) => recordId)).toEqual(['A', 'B'])
  })
})

describe('AssetMap — behind another page', () => {
  it('finds nothing, writes nothing, and closes the record that was open', async () => {
    const onSelect = vi.fn()
    const { map, store, update } = renderMap({ data: { service_events: [event('EVT_1', 20)] }, onSelect })
    await click(map, 20)
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    update({ active: false })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(store.getState().selection).toMatchObject({ recordId: 'EVT_1' })

    map.calls.length = 0
    move(map, 20)
    await click(map, 20)
    act(() => store.actions.setLayerVisible('service_events', false))
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(map.calls).toEqual([])

    update({ active: true })
    expect(map.getLayer('service_events-dot').layout.visibility).toBe('none')
  })
})

describe('AssetMap — names of records', () => {
  it('calls an earthquake an earthquake, whatever the file says', async () => {
    const { map } = renderMap({ data: { service_events: [event('EVT_1', 20, { source_ref: 'USGS-EQ:pr2026' })] } })
    move(map, 20)
    expect(screen.getByRole('complementary')).toHaveTextContent('Earthquake')
    expect(screen.getByRole('complementary')).toHaveTextContent('service_interruption')
  })
})

describe('AssetMap — the list of layers', () => {
  it('starts folded where it would hide most of the free map, and is open where there is room', () => {
    vi.stubGlobal('innerWidth', 1280)
    const list = () => screen.getByRole('button', { name: 'Layers' })
    const { unmount } = renderMap({ insets: { top: 143, right: 464, bottom: 0, left: 300 } })
    expect(list()).toHaveAttribute('aria-expanded', 'true')
    unmount()

    vi.stubGlobal('innerWidth', 1024)
    const { update } = renderMap({ insets: { top: 143, right: 464, bottom: 0, left: 300 } })
    expect(list()).toHaveAttribute('aria-expanded', 'false')
    // From then on it is the person who folds and unfolds it.
    update({ insets: { top: 143, right: 0, bottom: 0, left: 0 } })
    expect(list()).toHaveAttribute('aria-expanded', 'false')
  })
})

describe('AssetMap — spatial tools', () => {
  // The controls of the shared viewer are longer than the free part of the map in most windows.
  it('come first where they open, before the controls of the viewer', () => {
    renderMap()
    fireEvent.click(screen.getByRole('button', { name: 'Spatial tools' }))
    const [tool, viewer] = ['Buffer', 'Save view to URL'].map((name) => screen.getByRole('button', { name }))
    expect(tool.compareDocumentPosition(viewer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('count the events in reach', async () => {
    const { map } = renderMap({ data: { service_events: [event('EVT_1', 20), event('EVT_2', 20.001)] } })
    fireEvent.click(screen.getByRole('button', { name: 'Spatial tools' }))
    fireEvent.click(screen.getByRole('button', { name: 'Buffer' }))
    fireEvent.change(screen.getByLabelText('Spatial target layer'), { target: { value: 'Events' } })
    await click(map, 20)
    expect(screen.getByText(/2 (events|features|records|points)/i)).toBeInTheDocument()
  })

  it('leave out the assets of a layer that is switched off', async () => {
    const { map, store } = renderMap({ data: { power_assets: [asset('ASSET_1', 20)], water_infrastructure: [asset('ASSET_2', 20.001)] } })
    fireEvent.click(screen.getByRole('button', { name: 'Spatial tools' }))
    fireEvent.click(screen.getByRole('button', { name: 'Buffer' }))
    await click(map, 20)
    expect(screen.getByText(/2 (assets|features|records|points)/i)).toBeInTheDocument()
    act(() => store.actions.setLayerVisible('power_assets', false))
    expect(screen.getByText(/1 (asset|feature|record|point)/i)).toBeInTheDocument()
  })

  it('ask the server about the layers that are switched on, and about no other', async () => {
    const ask = vi.fn(() => new Promise(() => {}))
    vi.stubGlobal('fetch', ask)
    const { map, store } = renderMap()
    act(() => store.actions.hideAll())
    act(() => store.actions.showAll(['power_assets', 'river_gauges', 'wells']))
    fireEvent.click(screen.getByRole('button', { name: 'Spatial tools' }))
    fireEvent.click(screen.getByRole('button', { name: 'Identify' }))
    await click(map, 20)
    const [question] = ask.mock.calls.map(([url]) => String(url)).filter((url) => url.includes('/gis/identify'))
    // Wells are not in the list of the server.
    expect(new URLSearchParams(question.split('?')[1]).get('layers').split(',').sort()).toEqual(['power_assets', 'river_gauges'])
  })

  it('find the alerts of both layers', async () => {
    const { map } = renderMap({ data: { hazard_alerts: [alert('A1', 20)], other_alerts: [alert('A2', 20.001)] } })
    fireEvent.click(screen.getByRole('button', { name: 'Spatial tools' }))
    fireEvent.click(screen.getByRole('button', { name: 'Buffer' }))
    fireEvent.change(screen.getByLabelText('Spatial target layer'), { target: { value: 'Alerts' } })
    await click(map, 20)
    expect(screen.getByText(/2 (alerts|features|records|points)/i)).toBeInTheDocument()
  })

  it('can be closed where they cover the button that opened them', () => {
    renderMap()
    const opener = screen.getByRole('button', { name: 'Spatial tools' })
    fireEvent.click(opener)
    fireEvent.click(screen.getByRole('button', { name: 'Close the tools' }))
    expect(screen.queryByRole('button', { name: 'Buffer' })).not.toBeInTheDocument()
    expect(opener).toHaveAttribute('aria-pressed', 'false')
    expect(opener).toHaveFocus()
  })
})

describe('AssetMap — one-step Escape handling', () => {
  it('cancels an active tool before a preview, leaves selection alone when neither is open, and unregisters on unmount', () => {
    const escapeRef = { current: null }
    const onContextMenu = vi.fn()
    const { map, store, unmount } = renderMap({
      escapeRef, onContextMenu, data: { service_events: [event('EVT_1', 20)] },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Spatial tools' }))
    fireEvent.click(screen.getByRole('button', { name: 'Measure' }))
    expect(screen.getByRole('button', { name: 'Measure' })).toHaveAttribute('aria-pressed', 'true')
    act(() => map.fire('contextmenu', { ...at(20, 10), originalEvent: { preventDefault: vi.fn() } }))
    expect(onContextMenu).not.toHaveBeenCalled()
    act(() => expect(escapeRef.current()).toBe(true))
    expect(screen.getByRole('button', { name: 'Measure' })).toHaveAttribute('aria-pressed', 'false')

    act(() => store.actions.select({ layerId: 'service_events', recordType: 'event', recordId: 'EVT_1', featureId: 'EVT_1' }))
    move(map, 20)
    expect(screen.getByRole('complementary')).toBeInTheDocument()
    act(() => expect(escapeRef.current()).toBe(true))
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
    expect(escapeRef.current()).toBe(false)
    expect(store.getState().selection?.recordId).toBe('EVT_1')
    unmount()
    expect(escapeRef.current).toBeNull()
  })
})
