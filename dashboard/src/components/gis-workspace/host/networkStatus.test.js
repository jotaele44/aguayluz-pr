import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createNetworkStatus, reasonOf } from './networkStatus.js'

// The three things the module needs from the engine: events, and whether a source has an answer for every tile.
function mapWithTiles() {
  const listeners = new Map()
  const map = {
    done: false,
    on: (type, listener) => listeners.set(type, listener),
    off: (type, listener) => { if (listeners.get(type) === listener) listeners.delete(type) },
    fire: (type, event) => listeners.get(type)?.(event),
    isSourceLoaded: () => map.done,
    listeners,
  }
  return map
}

describe('createNetworkStatus', () => {
  let map, report, status
  const tile = (state) => map.fire('sourcedata', { sourceId: 'src-radar', tile: { state } })
  const failed = (error = new TypeError('Failed to fetch')) => status.tileFailed({ sourceId: 'src-radar', error })

  beforeEach(() => {
    map = mapWithTiles()
    report = vi.fn()
    status = createNetworkStatus(map, report)
    status.watch('src-radar', 'radar')
  })

  it('is loading until the first tile is there', () => {
    expect(report.mock.calls).toEqual([['radar', 'loading']])
    map.fire('sourcedata', { sourceId: 'src-radar' })
    tile('loading')
    expect(report).toHaveBeenCalledTimes(1)
    tile('loaded')
    expect(report).toHaveBeenLastCalledWith('radar', 'ready', undefined)
  })

  it('is an error only when every tile has failed', () => {
    failed()
    expect(report).toHaveBeenCalledTimes(1)
    map.done = true
    failed()
    expect(report).toHaveBeenLastCalledWith('radar', 'error', 'network')
  })

  it('stays ready when some tiles fail', () => {
    tile('loaded')
    map.done = true
    failed()
    expect(report).toHaveBeenLastCalledWith('radar', 'ready', undefined)
  })

  // The engine takes a 404 for "no such tile" and reports it like data.
  it('counts a tile that does not exist as failed', () => {
    map.done = true
    tile('errored')
    expect(report).toHaveBeenLastCalledWith('radar', 'error', 'http_404')
  })

  it('notices a connection that breaks after the first pictures', () => {
    tile('loaded')
    map.fire('idle')
    map.done = true
    failed({ status: 503 })
    expect(report).toHaveBeenLastCalledWith('radar', 'error', 'http_503')
    map.fire('idle')
    tile('loaded')
    expect(report).toHaveBeenLastCalledWith('radar', 'ready', undefined)
  })

  it('is ready at rest when the tiles were still in memory', () => {
    tile('loaded')
    status.forget('src-radar')
    status.watch('src-radar', 'radar')
    map.fire('idle')
    expect(report).toHaveBeenLastCalledWith('radar', 'ready', undefined)
  })

  // A layer that is drawn from zoom 10 on, switched on at zoom 8.
  it('claims nothing at rest when no tile was asked for', () => {
    map.fire('idle')
    expect(report).toHaveBeenLastCalledWith('radar', 'idle', undefined)
    tile('loaded')
    expect(report).toHaveBeenLastCalledWith('radar', 'ready', undefined)
  })

  it('does not turn an error into ready by resting', () => {
    failed()
    map.fire('idle')
    expect(report).toHaveBeenLastCalledWith('radar', 'error', 'network')
    map.fire('idle')
    expect(report).toHaveBeenLastCalledWith('radar', 'error', 'network')
  })

  it('knows nothing about a source that is hidden, late answers included', () => {
    status.forget('src-radar')
    expect(report).toHaveBeenLastCalledWith('radar', 'idle')
    const calls = report.mock.calls.length
    tile('loaded')
    failed()
    status.forget('src-radar')
    map.fire('sourcedata', { sourceId: 'src-power_assets', tile: { state: 'loaded' } })
    expect(report).toHaveBeenCalledTimes(calls)
  })

  it('starts again when the layer is shown again', () => {
    tile('loaded')
    status.forget('src-radar')
    status.watch('src-radar', 'radar')
    status.watch('src-radar', 'radar')
    expect(report.mock.calls.map(([, state]) => state)).toEqual(['loading', 'ready', 'idle', 'loading'])
  })

  // Hidden and shown again before the next frame, the tiles stay where they are, and the engine has no news of them.
  it('does not turn an error into ready by hiding and showing the layer', () => {
    map.done = true
    failed()
    status.forget('src-radar')
    status.watch('src-radar', 'radar')
    map.fire('idle')
    expect(report.mock.calls.map(([, state]) => state)).toEqual(['loading', 'error', 'idle', 'loading', 'error'])
    expect(report).toHaveBeenLastCalledWith('radar', 'error', 'network')
  })

  it('leaves no listener behind', () => {
    status.destroy()
    expect(map.listeners.size).toBe(0)
  })
})

describe('reasonOf', () => {
  it('is a code, not the text of the engine', () => {
    expect(reasonOf({ status: 403, message: 'AJAXError: Forbidden (403): https://…' })).toBe('http_403')
    expect(reasonOf(new TypeError('Failed to fetch'))).toBe('network')
    expect(reasonOf(undefined)).toBe('network')
  })
})
