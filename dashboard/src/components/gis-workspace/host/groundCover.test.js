import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StrictMap } from '@/test/strictMap'
import { createGroundCover } from './groundCover.js'
import { mapStyle } from './localBasemap.js'

const TILES = { type: 'raster', tiles: ['https://tile.example/{z}/{x}/{y}.png'], tileSize: 256 }

describe('the ground under a network basemap', () => {
  let map
  let ground
  const own = mapStyle().layers.filter(({ source }) => source).map(({ id }) => id)
  const isShown = () => {
    const [first, ...others] = own.map((id) => map.getLayer(id).layout?.visibility !== 'none')
    expect(others.every((shown) => shown === first)).toBe(true)
    return first
  }
  const tile = (type, state, sourceId = 'src-osm') => map.fire(type, { sourceId, tile: { state } })
  const settle = (...sources) => { map.settled = new Set(sources) }

  beforeEach(() => {
    vi.useFakeTimers()
    map = new StrictMap()
    map.load(mapStyle())
    map.addSource('src-osm', TILES)
    map.addSource('src-satellite', TILES)
    ground = createGroundCover(map)
    ground.use('src-osm')
  })
  afterEach(() => vi.useRealTimers())

  const cover = () => {
    settle('src-osm')
    map.fire('idle')
    expect(isShown()).toBe(false)
  }

  it('is drawn until the tiles are there, and not under them', () => {
    expect(isShown()).toBe(true)
    tile('sourcedata', 'loaded')
    expect(isShown()).toBe(true)
    cover()
  })

  it('leaves the sea, which shows at an edge that has no tiles yet', () => {
    cover()
    expect(map.getLayer('local-sea').layout?.visibility).not.toBe('none')
  })

  it('writes nothing when nothing changes', () => {
    cover()
    map.calls.length = 0
    map.fire('idle')
    ground.use('src-osm')
    expect(map.calls).toEqual([])
  })

  it('leaves the map alone while it moves, and fills the gaps where it stops', () => {
    cover()
    settle()
    map.fire('movestart')
    map.fire('moveend')
    vi.advanceTimersByTime(100)
    map.fire('movestart')
    vi.advanceTimersByTime(5000)
    expect(isShown()).toBe(false)
    map.fire('moveend')
    vi.advanceTimersByTime(249)
    expect(isShown()).toBe(false)
    vi.advanceTimersByTime(1)
    expect(isShown()).toBe(true)
    cover()
  })

  it('needs no ground where the tiles come soon after a stop', () => {
    cover()
    settle()
    map.fire('moveend')
    settle('src-osm')
    vi.advanceTimersByTime(5000)
    expect(isShown()).toBe(false)
  })

  it.each([
    ['fails', () => map.fire('error', { sourceId: 'src-osm', tile: {}, error: new Error('Failed to fetch') })],
    ['does not exist', () => tile('sourcedata', 'errored')],
  ])('is back at once when a tile %s, and as long as this basemap is used', (_, happens) => {
    cover()
    map.fire('movestart')
    happens()
    expect(isShown()).toBe(true)
    // Nobody can tell whether that tile is still in view.
    map.fire('idle')
    expect(isShown()).toBe(true)
    ground.use('src-satellite')
    settle('src-satellite')
    map.fire('idle')
    expect(isShown()).toBe(false)
  })

  it('does not mind the tiles of another layer', () => {
    cover()
    map.fire('error', { sourceId: 'src-nws_radar', tile: {}, error: new Error('Failed to fetch') })
    tile('sourcedata', 'errored', 'src-nws_radar')
    map.fire('error', { error: new Error('Something else') })
    expect(isShown()).toBe(false)
  })

  it('is drawn under another basemap until that one is there', () => {
    cover()
    ground.use('src-satellite')
    expect(isShown()).toBe(true)
    settle('src-osm', 'src-satellite')
    map.fire('idle')
    expect(isShown()).toBe(false)
  })

  it('is the map itself when no network basemap is used', () => {
    cover()
    ground.use(null)
    map.fire('idle')
    map.fire('moveend')
    vi.advanceTimersByTime(5000)
    expect(isShown()).toBe(true)
  })

  it('is back after a lost graphics context, because the tiles are loaded again', () => {
    cover()
    map.loseContext()
    expect(() => map.fire('moveend')).not.toThrow()
    expect(() => vi.advanceTimersByTime(5000)).not.toThrow()
    settle()
    map.restoreContext()
    expect(isShown()).toBe(true)
    cover()
  })

  it('leaves the ground on the map, and no timer or listener', () => {
    cover()
    map.fire('moveend')
    ground.destroy()
    expect(isShown()).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    expect(Object.values(map.listeners).flat()).toEqual([])
  })
})
