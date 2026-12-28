import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from './api'
import * as droughtApi from './drought-api'
import * as hydrometApi from './hydromet-api'
import { REQUIRED, reasonOf, unreadable } from './read-failures'

const HTML = '<html>'
const FAILURES = [
  ['an error status', async () => new Response('', { status: 503 }), 'http_503'],
  ['no answer', async () => { throw new TypeError('Failed to fetch') }, 'network'],
  ['an answer that is no JSON', async () => new Response(HTML), 'unreadable'],
]
const NO_FEATURES = { type: 'FeatureCollection', features: [] }
// Every reader whose answer the map shares with other pages, and what it answers to them when it fails.
const READERS = [
  ['getAssets', (options) => api.getAssets({}, options), []],
  ['getAssetsGeojson', api.getAssetsGeojson, NO_FEATURES],
  ['getMunicipiosGeojson', api.getMunicipiosGeojson, NO_FEATURES],
  ['getBarriosGeojson', api.getBarriosGeojson, null],
  ['getEvents', (options) => api.getEvents({ limit: 500 }, options), []],
  ['getEventsPaged', (options) => api.getEventsPaged({ limit: 500 }, options), { total: 0, offset: 0, items: [] }],
  ['getReadings', (options) => api.getReadings({ kind: 'drought' }, options), []],
  ['getAlerts', (options) => api.getAlerts({ limit: 500 }, options), []],
  ['getAlertsGeojson', (options) => api.getAlertsGeojson({}, options), NO_FEATURES],
  ['getRiverGaugesGeojson', hydrometApi.getRiverGaugesGeojson, NO_FEATURES],
  ['getDroughtFootprint', droughtApi.getDroughtFootprint, NO_FEATURES],
]

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetModules()
})

const errorOf = (promise) => promise.then(() => null, (error) => error)

describe.each(READERS)('a failed read of %s', (_, read, fallback) => {
  it.each(FAILURES)('is an error where it is required, after %s, and an empty answer elsewhere', async (_failure, fetch, reason) => {
    vi.stubGlobal('fetch', fetch)
    expect(reasonOf(await errorOf(read(REQUIRED)))).toBe(reason)
    await expect(read()).resolves.toEqual(fallback)
  })
})

// A failed read leaves nothing behind: the next one that works gives what the server sent, to both kinds of asker.
describe.each(READERS)('a good read of %s after a failed one', (_, read, fallback) => {
  const features = { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: null, properties: { id: 1 } }] }
  const rows = [{ id: 1 }]
  const paged = { total: 1, offset: 0, items: rows }

  it.each(FAILURES)('gives the answer, after %s', async (_failure, fetch) => {
    vi.stubGlobal('fetch', fetch)
    await errorOf(read(REQUIRED))
    await read()
    const asked = []
    vi.stubGlobal('fetch', async (address) => {
      const { pathname } = new URL(address, 'http://localhost')
      asked.push(pathname)
      if (pathname.endsWith('.geojson')) return new Response(JSON.stringify(features))
      return new Response(JSON.stringify(['/events', '/alerts'].includes(pathname) ? paged : rows))
    })
    const wanted = fallback === null || fallback.features ? features : fallback.items ? paged : rows
    await expect(read(REQUIRED)).resolves.toEqual(wanted)
    await expect(read()).resolves.toEqual(wanted)
    expect(asked).toHaveLength(2)
  })
})

describe('an answer without its list', () => {
  it.each([
    ['getEvents', (options) => api.getEvents({}, options)],
    ['getAlerts', (options) => api.getAlerts({}, options)],
  ])('is no empty list where it is required: %s', async (_, read) => {
    vi.stubGlobal('fetch', async () => new Response('{"total":2}'))
    expect(reasonOf(await errorOf(read(REQUIRED)))).toBe('unreadable')
  })
})

describe('the offline export', () => {
  const offline = async (snapshot) => {
    vi.stubEnv('VITE_OFFLINE', '1')
    vi.resetModules()
    vi.doMock('./snapshot.json', () => ({ default: snapshot }))
    const modules = { ...await import('./api'), ...await import('./drought-api'), ...await import('./hydromet-api') }
    vi.doUnmock('./snapshot.json')
    return modules
  }

  it('says that it was made without the data, where the read is required', async () => {
    const { getAssets, getAssetsGeojson, getDroughtFootprint, getRainfall, getRiverGaugesGeojson } = await offline({})
    const reads = [getAssets({}, REQUIRED), getAssetsGeojson(REQUIRED), getDroughtFootprint(REQUIRED), getRainfall(), getRiverGaugesGeojson(REQUIRED)]
    expect((await Promise.all(reads.map(errorOf))).map(reasonOf)).toEqual(Array(5).fill('offline'))
    await expect(getAssetsGeojson()).resolves.toEqual(NO_FEATURES)
  })

  it('does not pass its one answer off as the answer for chosen dates', async () => {
    const counts = { total_events: 26391, by_geoid: { 72113: 4 } }
    const { getEventDensity, getEvents, getEventsPaged } = await offline({ '/municipios/event_density': counts, '/events': { total: 3, items: [1] } })
    await expect(getEventDensity({})).resolves.toEqual(counts)
    await expect(getEvents({ limit: 500 }, REQUIRED)).resolves.toEqual([1])
    const year = { since: '2024-01-01T04:00:00.000Z', until: '2025-01-01T03:59:59.999Z' }
    expect(reasonOf(await errorOf(getEventDensity(year)))).toBe('offline')
    expect(reasonOf(await errorOf(getEventsPaged({ limit: 500, ...year }, REQUIRED)))).toBe('offline')
  })
})

describe('the reason of an error', () => {
  it('is a code, also for the readers that always throw', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 401 }))
    expect(reasonOf(await errorOf(api.getGisWorkspaceManifest()))).toBe('http_401')
    expect(reasonOf(await errorOf(hydrometApi.getRainfall()))).toBe('http_401')
    vi.stubGlobal('fetch', async () => { throw new DOMException('The operation timed out.', 'TimeoutError') })
    expect(reasonOf(await errorOf(api.getGisWorkspaceManifest()))).toBe('network')
  })

  it.each([
    [new Error('HTTP 404 from /hydro/aquifers.geojson'), 'http_404'],
    [new Error('Offline snapshot does not include /hydro/aquifers.geojson'), 'offline'],
    [Object.assign(new Error('GET /x failed'), { reason: 'http_500' }), 'http_500'],
    [unreadable('/assets'), 'unreadable'],
    [new SyntaxError('Unexpected token < in JSON at position 0'), 'unreadable'],
    [new TypeError('Failed to fetch'), 'network'],
    ['something', 'network'],
    [undefined, 'network'],
  ])('%s → %s', (error, reason) => {
    expect(reasonOf(error)).toBe(reason)
  })
})
