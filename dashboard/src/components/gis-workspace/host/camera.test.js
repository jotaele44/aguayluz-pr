import { describe, expect, it, vi } from 'vitest'
import { NO_INSETS } from '../frame/overlayParts.js'
import { cameraOf, centerOnPoint, fitExtent, fitPadding, flyToPoint, home, move, openBubble, openingView, restore, tilt } from './camera.js'
import { HOME_EXTENT } from './extent.js'

const PLACE = [-66.45, 18.25]
const PANELS = { top: 60, right: 340, bottom: 0, left: 380 }

function fakeMap({ width = 1280, height = 800, source } = {}) {
  return {
    getContainer: () => ({ clientWidth: width, clientHeight: height }),
    getSource: vi.fn(() => source),
    flyTo: vi.fn(), easeTo: vi.fn(), fitBounds: vi.fn(), jumpTo: vi.fn(),
  }
}

describe('one place', () => {
  it('is reached exactly as before when nothing is covered', () => {
    const map = fakeMap()
    flyToPoint(map, PLACE)
    expect(map.flyTo.mock.calls).toEqual([[{ center: PLACE, zoom: 14, duration: 1200, offset: [0, 0] }]])
    centerOnPoint(map, PLACE, { insets: NO_INSETS })
    expect(map.easeTo.mock.calls).toEqual([[{ center: PLACE, duration: 450, offset: [0, 0] }]])
  })

  it('lands in the middle of the uncovered part', () => {
    const map = fakeMap()
    flyToPoint(map, PLACE, { insets: PANELS, zoom: 13 })
    expect(map.flyTo.mock.calls[0][0]).toMatchObject({ zoom: 13, offset: [20, 30] })
    centerOnPoint(map, PLACE, { insets: PANELS })
    expect(map.easeTo.mock.calls[0][0]).toMatchObject({ offset: [20, 30] })
  })

  // The engine keeps a padding it is given for every later move, so none of these may pass one.
  it('never leaves a padding on the map', () => {
    const map = fakeMap()
    flyToPoint(map, PLACE, { insets: PANELS })
    centerOnPoint(map, PLACE, { insets: PANELS })
    for (const [options] of [...map.flyTo.mock.calls, ...map.easeTo.mock.calls]) expect(options).not.toHaveProperty('padding')
  })
})

describe('a bubble', () => {
  const bubble = { source: 'src-power_assets', properties: { cluster_id: 7 }, geometry: { type: 'Point', coordinates: PLACE } }

  it('opens at the zoom where it comes apart', async () => {
    const source = { getClusterExpansionZoom: vi.fn(async () => 11) }
    const map = fakeMap({ source })
    await openBubble(map, bubble)
    expect(map.getSource).toHaveBeenCalledWith('src-power_assets')
    expect(source.getClusterExpansionZoom).toHaveBeenCalledWith(7)
    expect(map.easeTo.mock.calls).toEqual([[{ center: PLACE, zoom: 11 }]])
    await openBubble(map, bubble, { insets: PANELS })
    expect(map.easeTo.mock.calls[1]).toEqual([{ center: PLACE, zoom: 11, offset: [20, 30] }])
  })

  it('that is gone moves nothing', async () => {
    const gone = fakeMap({ source: { getClusterExpansionZoom: async () => { throw new Error('No cluster with the specified id.') } } })
    await openBubble(gone, bubble)
    expect(gone.easeTo).not.toHaveBeenCalled()
    const unloaded = fakeMap()
    await openBubble(unloaded, bubble)
    expect(unloaded.easeTo).not.toHaveBeenCalled()
  })
})

describe('an extent', () => {
  it('is fitted exactly as before when nothing is covered', () => {
    const map = fakeMap()
    fitExtent(map, [-66.5, 18.1, -66.2, 18.4])
    expect(map.fitBounds.mock.calls).toEqual([[[[-66.5, 18.1], [-66.2, 18.4]], { padding: 40, maxZoom: 15 }]])
  })

  it('keeps clear of every covered edge', () => {
    const map = fakeMap()
    fitExtent(map, HOME_EXTENT, { insets: PANELS })
    expect(map.fitBounds.mock.calls[0][1].padding).toEqual({ top: 100, right: 380, bottom: 40, left: 420 })
  })

  // The engine warns and does not move at all when the padding leaves no room.
  it('always leaves the engine some room', () => {
    for (const width of [1, 60, 120, 320, 390, 768, 1440]) {
      for (const height of [1, 60, 200, 568, 844]) {
        for (const insets of [NO_INSETS, PANELS, { top: 500, right: 0, bottom: 500, left: 0 }]) {
          const padding = fitPadding(insets, { width, height })
          const { top, right, bottom, left } = typeof padding === 'number'
            ? { top: padding, right: padding, bottom: padding, left: padding } : padding
          expect(Math.min(top, right, bottom, left)).toBeGreaterThanOrEqual(0)
          expect(width - left - right).toBeGreaterThan(0)
          expect(height - top - bottom).toBeGreaterThan(0)
        }
      }
    }
  })

  it('has a full margin in the smallest area the room rule leaves', () => {
    expect(fitPadding({ top: 0, right: 0, bottom: 300, left: 90 }, { width: 390, height: 500 }))
      .toEqual({ top: 40, right: 40, bottom: 340, left: 130 })
  })

  it('does without a size when the map has no box', () => {
    const map = { fitBounds: vi.fn(), getContainer: () => undefined }
    fitExtent(map, HOME_EXTENT)
    expect(map.fitBounds.mock.calls[0][1].padding).toBe(40)
  })
})

describe('home and the opening view', () => {
  const bounds = [[-68.004, 17.831], [-65.168, 18.567]]

  it('show the same extent, north up and flat', () => {
    const map = fakeMap()
    home(map, { insets: PANELS })
    const [target, options] = map.fitBounds.mock.calls[0]
    expect(target).toEqual(bounds)
    expect(options).toMatchObject({ bearing: 0, pitch: 0, padding: { top: 100, right: 380, bottom: 40, left: 420 } })
    expect(openingView({ insets: PANELS, size: { width: 1280, height: 800 } }))
      .toEqual({ bounds, fitBoundsOptions: { padding: options.padding } })
  })

  // A phone on its side, with the navigation and the assets list beside the map: 80 px between them. The whole of Puerto
  // Rico needs 129 px when the map is as far out as it goes, and the engine would open next to it.
  it('take no notice of panels that leave less room than the extent needs', () => {
    const window = { width: 844, height: 390 }
    const covered = { top: 96, right: 464, bottom: 0, left: 300 }
    expect(openingView({ insets: covered, size: window }).fitBoundsOptions.padding).toEqual({ top: 136, right: 0, bottom: 40, left: 0 })
    const map = fakeMap(window)
    home(map, { insets: covered })
    expect(map.fitBounds.mock.calls[0][1].padding).toEqual({ top: 136, right: 0, bottom: 40, left: 0 })
    // A municipio has room there.
    fitExtent(map, [-66.7, 17.9, -66.5, 18.1], { insets: covered })
    expect(map.fitBounds.mock.calls[1][1].padding).toEqual({ top: 136, right: 484, bottom: 40, left: 320 })
  })

  it('open on the stored camera when there is one, whatever is covered', () => {
    const camera = { center: PLACE, zoom: 11.3, bearing: 12, pitch: 20 }
    expect(openingView({ camera, insets: PANELS })).toEqual(camera)
    expect(openingView({ camera: { center: PLACE, zoom: 9 } })).toEqual({ center: PLACE, zoom: 9, bearing: 0, pitch: 0 })
  })
})

describe('restore', () => {
  it('is the exact view that was saved', () => {
    const map = fakeMap()
    restore(map, { center: PLACE, zoom: 11.3, bearing: 12, pitch: 20 })
    expect(map.jumpTo.mock.calls).toEqual([[{ center: PLACE, zoom: 11.3, bearing: 12, pitch: 20 }]])
  })
})

describe('a move that somebody outside the map asks for', () => {
  const CAMERA = { center: PLACE, zoom: 11.3, bearing: 12, pitch: 20 }

  it('is the same as when the map moves itself', () => {
    const [asked, own] = [fakeMap(), fakeMap()]
    const extent = [-67, 18, -66, 18.4]
    for (const command of [
      { type: 'flyTo', center: PLACE }, { type: 'center', center: PLACE }, { type: 'fit', extent }, { type: 'home' },
      { type: 'home', extent }, { type: 'restore', camera: CAMERA }, { type: 'tilt', on: true },
    ]) move(asked, command, { insets: PANELS })
    flyToPoint(own, PLACE, { insets: PANELS })
    centerOnPoint(own, PLACE, { insets: PANELS })
    fitExtent(own, extent, { insets: PANELS })
    home(own, { insets: PANELS })
    home(own, { insets: PANELS, extent })
    restore(own, CAMERA)
    tilt(own, true)
    for (const name of ['flyTo', 'easeTo', 'fitBounds', 'jumpTo']) {
      expect(own[name]).toHaveBeenCalled()
      expect(asked[name].mock.calls, name).toEqual(own[name].mock.calls)
    }
  })

  it('leads back to where the map looked', () => {
    const map = { getCenter: () => ({ lng: PLACE[0], lat: PLACE[1] }), getZoom: () => 11.3, getBearing: () => 12, getPitch: () => 20 }
    expect(cameraOf(map)).toEqual(CAMERA)
  })
})

describe('tilt', () => {
  it('tilts for terrain and lies flat without it', () => {
    const map = fakeMap()
    tilt(map, true)
    tilt(map, false)
    expect(map.easeTo.mock.calls).toEqual([[{ pitch: 55, duration: 600 }], [{ pitch: 0, duration: 600 }]])
  })
})
