import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The engine map stands in for MapLibre: pins lie at x = lng * 10, y = lat * 10 in a 1000 x 800 map box, and the
// style, the layer runtime, the registry and the store are the real ones.
vi.mock('maplibre-gl', async () => ({
  setWorkerUrl: vi.fn(),
  Map: (await import('@/test/engineMap')).EngineMap,
  NavigationControl: class NavigationControl {},
  ScaleControl: class ScaleControl {},
}))
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url', () => ({ default: 'worker.js' }))

import { alert, asset, bubble, event, gauge, municipio } from '@/test/records'
import { callsOf, click, move, renderMap } from '@/test/renderMap'

const PLANTA = { asset_name: 'Planta Ponce', municipality: 'Ponce', operator: 'PRASA' }
const TANQUE = { asset_name: 'Tanque Juana Díaz', municipality: 'Juana Díaz', operator: 'PRASA' }
const startBuffer = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Spatial tools' }))
  fireEvent.click(screen.getByRole('button', { name: 'Buffer' }))
}

beforeEach(() => {
  // No server: what a test shows it hands to the map itself.
  vi.stubGlobal('fetch', () => new Promise(() => {}))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('AssetMap pin panel — hover', () => {
  it('previews a hovered asset at once, on the side with fewer pins, with the whole record', () => {
    const { map } = renderMap({ data: { water_monitoring_sites: [asset('ASSET_1', 80, PLANTA), asset('ASSET_2', 80.2, TANQUE)] } })

    move(map, 80)

    const panel = screen.getByRole('complementary', { name: 'Planta Ponce' })
    expect(panel).toHaveAttribute('data-mode', 'preview')
    expect(panel).toHaveAttribute('data-side', 'left')
    expect(within(panel).getAllByText('PRASA').length).toBeGreaterThan(0)
    expect(within(panel).getByText('1 / 2')).toBeInTheDocument()
  })

  it('previews service events, alerts and river gauges as well', () => {
    const { map, update } = renderMap({ on: ['other_alerts', 'river_gauges'], data: { service_events: [event('EVT_1', 20)] } })
    move(map, 20)
    expect(within(screen.getByRole('complementary')).getAllByText('Barrio Playa').length).toBeGreaterThan(0)

    update({ data: { other_alerts: [alert('ALR_1', 30)] } })
    move(map, 30)
    expect(screen.getByRole('complementary', { name: 'Alert ALR_1' })).toBeInTheDocument()

    update({ data: { river_gauges: [gauge('G1', 40)] } })
    move(map, 40)
    expect(screen.getByRole('complementary', { name: 'Gauge G1' })).toBeInTheDocument()
  })

  it('previews every alert of a pin that shows a number', () => {
    const { map } = renderMap({ on: ['hazard_alerts', 'other_alerts'], data: { other_alerts: [alert('ALR_1', 20), alert('ALR_2', 20)] } })
    move(map, 20)
    expect(within(screen.getByRole('complementary')).getByText('1 / 2')).toBeInTheDocument()
  })

  it('does not preview a cluster', () => {
    const { map } = renderMap({ data: { power_assets: [asset('ASSET_1', 60)] } })
    map.bubbles = [bubble('power_assets', 20)]
    move(map, 20)
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  })

  it('lets the preview go once the pointer leaves the pin, but not while it is on the panel', () => {
    vi.useFakeTimers()
    const { map } = renderMap({ data: { power_assets: [asset('ASSET_1', 20)] } })

    move(map, 20)
    move(map, 50, 50)
    fireEvent.mouseEnter(screen.getByRole('complementary'))
    act(() => vi.advanceTimersByTime(2000))
    expect(screen.getByRole('complementary')).toBeInTheDocument()

    fireEvent.mouseLeave(screen.getByRole('complementary'))
    act(() => vi.advanceTimersByTime(2000))
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  })

  it('previews nothing while a spatial tool holds the map', () => {
    const { map } = renderMap({ data: { power_assets: [asset('ASSET_1', 20)] } })
    startBuffer()

    move(map, 20)
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  })

  it('weighs only the pins in the uncovered part of the map and keeps clear of the covered edges', () => {
    // Over the whole box the left half is busier (x 100, 200 vs 500); with the
    // left 300px and right 400px covered only x 500 counts, right of the middle.
    const { map } = renderMap({
      data: { power_assets: [asset('ASSET_1', 50), asset('ASSET_2', 10), asset('ASSET_3', 20)] },
      insets: { top: 120, right: 400, bottom: 0, left: 300 },
    })

    move(map, 50)

    const panel = screen.getByRole('complementary')
    expect(panel).toHaveAttribute('data-side', 'left')
    expect(panel.style.left).toBe('312px')
    expect(panel.style.top).toBe('132px')
  })

  it('shows a hand over what a click opens, and none over a municipio', () => {
    const { map } = renderMap({ data: { power_assets: [asset('ASSET_1', 20)], municipios: [municipio()] } })
    move(map, 20)
    expect(map.canvas.style.cursor).toBe('pointer')
    move(map, 30, 30)
    expect(map.canvas.style.cursor).toBe('')
  })
})

describe('AssetMap pin panel — click', () => {
  it('opens the asset the preview was stepped to in the asset drawer', async () => {
    const onSelect = vi.fn()
    const { map } = renderMap({ data: { power_assets: [asset('ASSET_1', 80, PLANTA), asset('ASSET_2', 80, TANQUE)] }, onSelect })

    move(map, 80)
    fireEvent.click(screen.getByLabelText('Next location'))
    await click(map, 80)

    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({
      layerId: 'power_assets', recordType: 'asset', recordId: 'ASSET_2', kind: 'pin',
      properties: expect.objectContaining({ asset_id: 'ASSET_2', asset_name: 'Tanque Juana Díaz' }),
    }))
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  })

  it('opens the asset drawer from the preview button', () => {
    const onSelect = vi.fn()
    const { map } = renderMap({ data: { power_assets: [asset('ASSET_1', 20, PLANTA)] }, onSelect })

    move(map, 20)
    fireEvent.click(screen.getByRole('button', { name: 'Open full panel' }))

    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({
      properties: expect.objectContaining({ asset_id: 'ASSET_1', operator: 'PRASA' }),
    }))
  })

  it('opens the record the preview was stepped to from the preview button as well', () => {
    const onSelect = vi.fn()
    const { map } = renderMap({ data: { power_assets: [asset('ASSET_1', 80, PLANTA), asset('ASSET_2', 80, TANQUE)] }, onSelect })

    move(map, 80)
    fireEvent.click(screen.getByLabelText('Next location'))
    fireEvent.click(screen.getByRole('button', { name: 'Open full panel' }))

    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ recordId: 'ASSET_2' }))
  })

  it('opens a service event, which has no page of its own, as the full panel', async () => {
    const { map } = renderMap({ data: { service_events: [event('EVT_1', 20)] } })

    await click(map, 20)

    const panel = screen.getByRole('dialog')
    expect(panel).toHaveAttribute('data-mode', 'full')
    expect(within(panel).getAllByText('Barrio Playa').length).toBeGreaterThan(0)
  })

  it('opens a river gauge linked to an asset in the asset drawer, and any other gauge as the full panel', async () => {
    const onSelect = vi.fn()
    const { map } = renderMap({ on: ['river_gauges'], data: { river_gauges: [gauge('G1', 20, 'ASSET_1'), gauge('G2', 40)] }, onSelect })

    await click(map, 20)
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ properties: expect.objectContaining({ asset_id: 'ASSET_1' }) }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    // Every record that opens is also selected, so the gauge without an asset is reported as itself.
    await click(map, 40)
    expect(onSelect).toHaveBeenCalledTimes(2)
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ recordType: 'gauge', recordId: 'G2' }))
    expect(screen.getByRole('dialog', { name: 'Gauge G2' })).toBeInTheDocument()
  })

  it('opens an alert on its own page', async () => {
    const onSelect = vi.fn()
    const { map } = renderMap({ on: ['other_alerts'], data: { other_alerts: [alert('ALR_1', 20)] }, onSelect })

    await click(map, 20)

    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({
      recordType: 'alert', properties: expect.objectContaining({ alert_id: 'ALR_1' }),
    }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('resolves a click to one target: a pin before a cluster before the municipio under it', async () => {
    const onSelect = vi.fn()
    const { map } = renderMap({ data: { power_assets: [asset('ASSET_1', 20)], municipios: [municipio()] }, onSelect })
    map.bubbles = [bubble('power_assets', 20), bubble('power_assets', 30)]

    await click(map, 20)
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ recordType: 'asset' }))

    await click(map, 30)
    expect(callsOf(map, 'easeTo').map(([options]) => options)).toContainEqual({ center: [30, 10], zoom: 11 })
    expect(onSelect).toHaveBeenCalledTimes(1)

    await click(map, 20, 30)
    expect(onSelect).toHaveBeenCalledTimes(2)
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({
      recordType: 'municipio', lngLat: [20, 30], properties: expect.objectContaining({ name: 'Ponce' }),
    }))
  })

  it('ignores clicks while a spatial tool holds the map', async () => {
    const onSelect = vi.fn()
    const { map } = renderMap({ data: { power_assets: [asset('ASSET_1', 20)] }, onSelect })
    startBuffer()

    await click(map, 20)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('ends the selection when a person closes the full panel, and closes it when another record is selected', async () => {
    const onSelect = vi.fn()
    const { map, store } = renderMap({ data: { service_events: [event('EVT_1', 20), event('EVT_2', 40)] }, onSelect })
    await click(map, 20)
    fireEvent.click(screen.getByRole('button', { name: 'Close location panel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(onSelect).toHaveBeenLastCalledWith(null)

    await click(map, 40)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    act(() => store.actions.clearSelection())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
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
    const { map } = renderMap({ insets: { top: 100, right: 400, bottom: 0, left: 0 }, cameraCommand: { type: 'flyTo', center: [-66, 18] } })
    expect(callsOf(map, 'flyTo')[0]?.[0]).toMatchObject({ center: [-66, 18], offset: [-200, 50] })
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
