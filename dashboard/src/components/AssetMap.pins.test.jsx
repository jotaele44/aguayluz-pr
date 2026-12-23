import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A stand-in map that records the handlers the component registers, so a test
// can play the pointer over a pin. Pins project to x = lng * 10, y = lat * 10,
// in a 1000 x 800 map box.
const state = vi.hoisted(() => ({ handlers: [], features: [], calls: [] }))
vi.mock('maplibre-gl', () => {
  class FakeMap {
    constructor() {
      return new Proxy(this, {
        get: (target, name) => {
          if (name in target) return target[name]
          if (name === 'then') return undefined
          return (...args) => { state.calls.push({ name, args }) }
        },
      })
    }
    on(event, layer, handler) {
      if (event === 'style.load') return layer()
      state.handlers.push({ event, layer: handler ? layer : null, handler: handler ?? layer })
      return undefined
    }
    off() { return undefined }
    once() { return undefined }
    getLayer(id) { return { id } }
    queryRenderedFeatures(pointOrOptions, options) {
      const layers = (options ?? pointOrOptions)?.layers
      return state.features.filter((feature) => !layers || layers.includes(feature.layer.id))
    }
    project([lng, lat]) { return { x: lng * 10, y: lat * 10 } }
    getContainer() { return { clientWidth: 1000, clientHeight: 800 } }
    getZoom() { return 8.2 }
    getCenter() { return { lng: -66.45, lat: 18.22 } }
    getStyle() { return { layers: [] } }
    getSource() {
      return { setData: () => {}, getClusterExpansionZoom: async () => 11 }
    }
    getCanvas() { return { style: {} } }
    isStyleLoaded() { return true }
  }
  return { setWorkerUrl: vi.fn(), Map: FakeMap, NavigationControl: vi.fn(), ScaleControl: vi.fn(), Popup: vi.fn() }
})
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url', () => ({ default: 'worker.js' }))

import AssetMap from './AssetMap'

const EMPTY = { type: 'FeatureCollection', features: [] }
const point = (layer, lng, properties, extra = {}) => ({
  id: properties.asset_id ?? properties.event_id ?? properties.alert_id ?? properties.gauge_id,
  layer: { id: layer },
  geometry: { type: 'Point', coordinates: [lng, 10] },
  properties,
  ...extra,
})
const asset = (id, lng) => point('assets-dot', lng, { asset_id: id, asset_type: 'water' })
const event = (id, lng) => point('events-dot', lng, { event_id: id, event_type: 'service_interruption' })
const alert = (id, lng) => point('alerts-dot', lng, { alert_id: id, source_title: `Alert ${id}`, module_id: 'sdwis' })
const gauge = (id, lng, assetId = null) => point('gauges-dot', lng, { gauge_id: id, name: `Gauge ${id}`, flood_category: 'action', asset_id: assetId })
const municipio = () => ({ layer: { id: 'muni-fill' }, geometry: { type: 'Polygon', coordinates: [] }, properties: { name: 'Ponce' } })
const cluster = (lng) => point('clusters', lng, { cluster: true, cluster_id: 7, point_count: 12 })

// The map feature carries only part of a record; the page's rows carry all of it.
const ROWS = [
  { asset_id: 'ASSET_1', asset_name: 'Planta Ponce', municipality: 'Ponce', operator: 'PRASA' },
  { asset_id: 'ASSET_2', asset_name: 'Tanque Juana Díaz', municipality: 'Juana Díaz', operator: 'PRASA' },
]
const EVENTS = [
  { event_id: 'EVT_1', event_type: 'service_interruption', affected_area: 'Barrio Playa', evidence_tier: 'T2' },
]

const fire = (name, layer, payload) => act(() => {
  state.handlers.filter((h) => h.event === name && h.layer === layer).forEach((h) => h.handler(payload))
})
const click = async (x) => {
  await act(async () => {
    for (const h of state.handlers.filter((entry) => entry.event === 'click' && entry.layer === null)) {
      await h.handler({ point: { x, y: 100 }, lngLat: { lng: x / 10, lat: 10 } })
    }
  })
}

function renderMap(props = {}) {
  return render(
    <AssetMap
      assets={EMPTY}
      assetRows={ROWS}
      municipios={EMPTY}
      barrios={EMPTY}
      events={EVENTS}
      alerts={EMPTY}
      gauges={EMPTY}
      onSelect={() => {}}
      onMunicipioSelect={() => {}}
      onAlertSelect={() => {}}
      {...props}
    />,
  )
}

beforeEach(() => {
  state.handlers = []
  state.features = []
  state.calls = []
})
afterEach(() => vi.useRealTimers())

describe('AssetMap pin panel — hover', () => {
  it('previews a hovered asset at once, on the side with fewer pins, with the whole record', () => {
    state.features = [asset('ASSET_1', 80), asset('ASSET_2', 90)]
    renderMap()

    fire('mousemove', 'assets-dot', { point: { x: 800, y: 100 } })

    const panel = screen.getByRole('complementary', { name: 'Planta Ponce' })
    expect(panel).toHaveAttribute('data-mode', 'preview')
    expect(panel).toHaveAttribute('data-side', 'left')
    // `operator` is on the asset row, not on the map feature.
    expect(within(panel).getAllByText('PRASA').length).toBeGreaterThan(0)
    expect(within(panel).getByText('1 / 2')).toBeInTheDocument()
  })

  it('previews service events, alerts and river gauges as well', () => {
    renderMap()
    state.features = [event('EVT_1', 20)]
    fire('mousemove', 'events-dot', { point: { x: 200, y: 100 } })
    expect(within(screen.getByRole('complementary')).getAllByText('Barrio Playa').length).toBeGreaterThan(0)

    state.features = [alert('ALR_1', 20)]
    fire('mousemove', 'alerts-dot', { point: { x: 200, y: 100 } })
    expect(screen.getByRole('complementary', { name: 'Alert ALR_1' })).toBeInTheDocument()

    state.features = [gauge('G1', 20)]
    fire('mousemove', 'gauges-dot', { point: { x: 200, y: 100 } })
    expect(screen.getByRole('complementary', { name: 'Gauge G1' })).toBeInTheDocument()
  })

  it('does not preview a cluster', () => {
    state.features = [cluster(20)]
    renderMap()
    fire('mousemove', 'assets-dot', { point: { x: 200, y: 100 } })
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  })

  it('lets the preview go once the pointer leaves the pin, but not while it is on the panel', () => {
    vi.useFakeTimers()
    state.features = [asset('ASSET_1', 20)]
    renderMap()

    fire('mousemove', 'assets-dot', { point: { x: 200, y: 100 } })
    fire('mouseleave', 'assets-dot', {})
    fireEvent.mouseEnter(screen.getByRole('complementary'))
    act(() => vi.advanceTimersByTime(2000))
    expect(screen.getByRole('complementary')).toBeInTheDocument()

    fireEvent.mouseLeave(screen.getByRole('complementary'))
    act(() => vi.advanceTimersByTime(2000))
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  })

  it('previews nothing while a spatial tool holds the map', () => {
    state.features = [asset('ASSET_1', 20)]
    renderMap()
    fireEvent.click(screen.getByRole('button', { name: 'Spatial tools' }))
    fireEvent.click(screen.getByRole('button', { name: 'Buffer' }))

    fire('mousemove', 'assets-dot', { point: { x: 200, y: 100 } })
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  })

  it('weighs only the pins in the uncovered part of the map and keeps clear of the covered edges', () => {
    // Over the whole box the left half is busier (x 100, 200 vs 500); with the
    // left 300px and right 400px covered only x 500 counts, right of the middle.
    state.features = [asset('ASSET_1', 50), asset('ASSET_2', 10), point('assets-dot', 20, { asset_id: 'ASSET_3' })]
    renderMap({ insets: { top: 120, right: 400, bottom: 0, left: 300 } })

    fire('mousemove', 'assets-dot', { point: { x: 500, y: 100 } })

    const panel = screen.getByRole('complementary')
    expect(panel).toHaveAttribute('data-side', 'left')
    expect(panel.style.left).toBe('312px')
    expect(panel.style.top).toBe('132px')
  })
})

describe('AssetMap pin panel — click', () => {
  it('opens the asset the preview was stepped to in the asset drawer', async () => {
    state.features = [asset('ASSET_1', 80), asset('ASSET_2', 80)]
    const onSelect = vi.fn()
    renderMap({ onSelect })

    fire('mousemove', 'assets-dot', { point: { x: 800, y: 100 } })
    fireEvent.click(screen.getByLabelText('Next location'))
    await click(800)

    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ asset_id: 'ASSET_2', asset_name: 'Tanque Juana Díaz' }))
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  })

  it('opens the asset drawer from the preview button', () => {
    state.features = [asset('ASSET_1', 20)]
    const onSelect = vi.fn()
    renderMap({ onSelect })

    fire('mousemove', 'assets-dot', { point: { x: 200, y: 100 } })
    fireEvent.click(screen.getByRole('button', { name: 'Open full panel' }))

    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ asset_id: 'ASSET_1', operator: 'PRASA' }))
  })

  it('opens a service event, which has no page of its own, as the full panel', async () => {
    state.features = [event('EVT_1', 20)]
    renderMap()

    await click(200)

    const panel = screen.getByRole('dialog')
    expect(panel).toHaveAttribute('data-mode', 'full')
    expect(within(panel).getAllByText('Barrio Playa').length).toBeGreaterThan(0)
  })

  it('opens a river gauge linked to an asset in the asset drawer, and any other gauge as the full panel', async () => {
    const onSelect = vi.fn()
    renderMap({ onSelect })

    state.features = [gauge('G1', 20, 'ASSET_1')]
    await click(200)
    expect(onSelect).toHaveBeenCalledWith({ asset_id: 'ASSET_1' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    state.features = [gauge('G2', 20, 'null')]
    await click(200)
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('dialog', { name: 'Gauge G2' })).toBeInTheDocument()
  })

  it('opens an alert on its own page', async () => {
    state.features = [alert('ALR_1', 20)]
    const onAlertSelect = vi.fn()
    renderMap({ onAlertSelect })

    await click(200)

    expect(onAlertSelect).toHaveBeenCalledWith(expect.objectContaining({ alert_id: 'ALR_1' }))
  })

  it('resolves a click to one target: a pin before a cluster before the municipio under it', async () => {
    const onSelect = vi.fn()
    const onMunicipioSelect = vi.fn()
    renderMap({ onSelect, onMunicipioSelect })

    state.features = [asset('ASSET_1', 20), municipio()]
    await click(200)
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onMunicipioSelect).not.toHaveBeenCalled()

    state.features = [cluster(20), municipio()]
    await click(200)
    expect(state.calls.filter((call) => call.name === 'easeTo').map((call) => call.args[0])).toContainEqual({ center: [20, 10], zoom: 11 })
    expect(onMunicipioSelect).not.toHaveBeenCalled()

    state.features = [municipio()]
    await click(200)
    expect(onMunicipioSelect).toHaveBeenCalledWith(expect.objectContaining({ name: 'Ponce' }))
  })

  it('ignores clicks while a spatial tool holds the map', async () => {
    state.features = [asset('ASSET_1', 20)]
    const onSelect = vi.fn()
    renderMap({ onSelect })
    fireEvent.click(screen.getByRole('button', { name: 'Spatial tools' }))
    fireEvent.click(screen.getByRole('button', { name: 'Buffer' }))

    await click(200)
    expect(onSelect).not.toHaveBeenCalled()
  })
})

describe('AssetMap over the full window', () => {
  it('hands the uncovered frame to its overlays and MapLibre controls as CSS variables', () => {
    const { container } = renderMap({ insets: { top: 96, right: 464, bottom: 0, left: 300 } })
    const root = container.querySelector('.ayl-map')
    expect(root.style.getPropertyValue('--map-inset-top')).toBe('96px')
    expect(root.style.getPropertyValue('--map-inset-right')).toBe('464px')
    expect(root.style.getPropertyValue('--map-inset-left')).toBe('300px')
    expect(root.querySelector('.ayl-map-frame')).toContainElement(screen.getByRole('button', { name: 'Layers' }))
  })

  it('offsets a fly-to so the target lands in the middle of the uncovered frame', () => {
    renderMap({ insets: { top: 100, right: 400, bottom: 0, left: 0 }, flyTo: { id: 'ASSET_1', lat: 18, lon: -66 } })
    const flyTo = state.calls.find((call) => call.name === 'flyTo')
    expect(flyTo?.args[0]).toMatchObject({ center: [-66, 18], offset: [-200, 50] })
  })

  it('folds the layer list away and back', () => {
    renderMap()
    const toggle = screen.getByRole('button', { name: 'Layers' })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: /^Density$/ })).not.toBeInTheDocument()
    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: /^Density$/ })).toBeInTheDocument()
  })
})
