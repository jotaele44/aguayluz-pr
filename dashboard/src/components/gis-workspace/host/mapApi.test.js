import { describe, expect, it, vi } from 'vitest'
import { REGISTRY } from '../registry/index.js'
import { createMapApi, createPointer, extentOf } from './mapApi.js'

const feature = (geometry, properties = {}) => ({ type: 'Feature', geometry, properties })
const point = (lon, lat, properties) => feature({ type: 'Point', coordinates: [lon, lat] }, properties)
const INSETS = { top: 100, right: 400, bottom: 0, left: 0 }

function setUp(features = {}) {
  const map = { flyTo: vi.fn(), fitBounds: vi.fn() }
  const history = { back: vi.fn(), forward: vi.fn(), canBack: true, canForward: false }
  const pointer = createPointer()
  const pickAt = vi.fn(() => ['hit'])
  const redraw = vi.fn()
  const api = createMapApi({ map, registry: REGISTRY, pickAt, history, pointer, redraw, getInsets: () => INSETS, getFeatures: (id) => features[id] ?? [] })
  return { map, history, pointer, pickAt, redraw, api }
}

describe('extentOf', () => {
  it('goes around every point of every shape', () => {
    expect(extentOf([
      point(-66, 18),
      feature({ type: 'MultiPolygon', coordinates: [[[[-67, 17.9], [-66.5, 17.9], [-66.5, 18.1], [-67, 17.9]]]] }),
      feature({ type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [-65.5, 18.4] }] }),
    ])).toEqual([-67, 17.9, -65.5, 18.4])
  })

  it('is nothing for records without a place', () => {
    expect(extentOf([])).toBeNull()
    expect(extentOf([feature(null)])).toBeNull()
    expect(extentOf([feature(null), point(-66, 18)])).toEqual([-66, 18, -66, 18])
  })
})

describe('the map for the panels', () => {
  it('goes to a record it draws: close to a point, around a shape', () => {
    const { api, map } = setUp({
      power_assets: [point(-66, 18, { asset_id: 'A1' })],
      municipios: [feature({ type: 'Polygon', coordinates: [[[-67, 18], [-66, 18], [-66, 18.5], [-67, 18]]] }, { geoid: '72113' })],
    })
    expect(api.flyToFeature('power_assets', 'A1')).toBe(true)
    expect(map.flyTo.mock.calls[0][0]).toMatchObject({ center: [-66, 18], zoom: 14, offset: [-200, 50] })
    // Ids come from links and lists as text.
    expect(api.flyToFeature('municipios', 72113)).toBe(true)
    expect(map.fitBounds.mock.calls[0]).toMatchObject([[[-67, 18], [-66, 18.5]], { padding: { top: 140, right: 440, bottom: 40, left: 40 } }])
  })

  it('says when there is nothing to go to', () => {
    const { api, map } = setUp({ power_assets: [point(-66, 18, { asset_id: 'A1' })] })
    expect(api.flyToFeature('power_assets', 'A2')).toBe(false)
    expect(api.flyToFeature('wastewater_assets', 'A1')).toBe(false)
    expect(api.fitFeatures([feature(null)])).toBe(false)
    expect(map.flyTo).not.toHaveBeenCalled()
    expect(map.fitBounds).not.toHaveBeenCalled()
  })

  it('shows several features at once, and the whole of Puerto Rico', () => {
    const { api, map } = setUp()
    expect(api.fitFeatures([point(-67, 18), point(-66, 18.5)])).toBe(true)
    expect(map.fitBounds.mock.calls[0][0]).toEqual([[-67, 18], [-66, 18.5]])
    api.home()
    expect(map.fitBounds.mock.calls[1][0]).toEqual([[-68.004, 17.831], [-65.168, 18.567]])
  })

  it('passes on the views to go back to and what lies at a point', () => {
    const { api, history, pickAt } = setUp()
    expect([api.canBack, api.canForward]).toEqual([true, false])
    api.back()
    expect(history.back).toHaveBeenCalledTimes(1)
    expect(api.pickAt([10, 20])).toEqual(['hit'])
    expect(pickAt).toHaveBeenCalledWith([10, 20])
  })

  it('passes on the wish to draw a layer once more', () => {
    const { api, redraw } = setUp()
    api.redraw('barrios')
    expect(redraw.mock.calls).toEqual([['barrios']])
  })

  it('knows where the pointer is now, and tells who listens', () => {
    const { api, pointer } = setUp()
    const heard = vi.fn()
    const stop = api.subscribePointer(heard)
    expect(api.pointer).toBeNull()
    const place = [-66, 18]
    pointer.set(place)
    pointer.set(place)
    expect(api.pointer).toEqual([-66, 18])
    expect(heard).toHaveBeenCalledTimes(1)
    stop()
    pointer.set(null)
    expect(api.pointer).toBeNull()
    expect(heard).toHaveBeenCalledTimes(1)
  })
})
