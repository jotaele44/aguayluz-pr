import { afterEach, describe, expect, it, vi } from 'vitest'
import { getAssetsGeojson, getGisWorkspaceManifest } from './api'
import { noteRead, readFailure, reasonOf } from './read-failures'

const PATH = '/assets.geojson'

afterEach(() => {
  vi.unstubAllGlobals()
  noteRead(PATH)
})

describe('a reader that answers a failed read with an empty list', () => {
  it.each([
    ['an error status', async () => new Response('', { status: 503 }), 'http_503'],
    ['no answer', async () => { throw new TypeError('Failed to fetch') }, 'network'],
    ['an answer that is no JSON', async () => new Response('<html>'), 'network'],
  ])('leaves a note about %s', async (_, fetch, reason) => {
    vi.stubGlobal('fetch', fetch)
    expect((await getAssetsGeojson()).features).toEqual([])
    expect(readFailure(PATH)).toBe(reason)
    vi.stubGlobal('fetch', async () => new Response('{"features":[1]}'))
    expect((await getAssetsGeojson()).features).toEqual([1])
    expect(readFailure(PATH)).toBeNull()
  })
})

describe('the reason of an error', () => {
  it('is a code, also for the readers that throw', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 401 }))
    expect(reasonOf(await getGisWorkspaceManifest().catch((error) => error))).toBe('http_401')
    vi.stubGlobal('fetch', async () => { throw new DOMException('The operation timed out.', 'TimeoutError') })
    expect(reasonOf(await getGisWorkspaceManifest().catch((error) => error))).toBe('network')
  })

  it.each([
    [new Error('HTTP 404 from /hydro/aquifers.geojson'), 'http_404'],
    [new Error('Offline snapshot does not include /hydro/aquifers.geojson'), 'offline'],
    [Object.assign(new Error('GET /x failed'), { reason: 'http_500' }), 'http_500'],
    [new TypeError('Failed to fetch'), 'network'],
    ['something', 'network'],
    [undefined, 'network'],
  ])('%s → %s', (error, reason) => {
    expect(reasonOf(error)).toBe(reason)
  })
})
