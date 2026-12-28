import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  EMPTY_HYDRO_SUMMARY, getAquiferWells, getHuc10Check, getHydroFeature, getHydroFeatures, getHydroPoints, getHydroSummary, getHydroTiles,
} from './hydro-inventory-api'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetModules()
})

const respond = (status, body) => ({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) })

describe('hydro inventory API client', () => {
  it('reads the summary and passes list filters as query parameters, GET only', async () => {
    const fetchMock = vi.fn().mockResolvedValue(respond(200, { items: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await getHydroSummary()
    await getHydroFeatures({ type: 'well', q: 'aguirre', source: undefined, limit: 50, offset: 0 })
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/hydro\/inventory\/summary$/)
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/hydro\/features\?type=well&q=aguirre&limit=50&offset=0$/)
    for (const call of fetchMock.mock.calls) expect(call[1]?.method ?? 'GET').toBe('GET')
  })

  it('keeps the colons of a feature id readable in the path and asks for polygon wells only when told', async () => {
    const fetchMock = vi.fn().mockResolvedValue(respond(200, {}))
    vi.stubGlobal('fetch', fetchMock)
    await getHydroFeature('AQ:HA730:114:main')
    await getAquiferWells('AQ:USGS_AQFR:110SCPL', false)
    await getAquiferWells('AQ:HA730:114:main', true)
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/hydro\/features\/AQ:HA730:114:main$/)
    expect(fetchMock.mock.calls[1][0]).toMatch(/aquifer=AQ%3AUSGS_AQFR%3A110SCPL$/)
    expect(fetchMock.mock.calls[2][0]).toMatch(/include_polygon=true$/)
  })

  it('asks the HUC10 check about several feature ids in one comma-separated request', async () => {
    const fetchMock = vi.fn().mockResolvedValue(respond(200, { check: null, verdicts: {} }))
    vi.stubGlobal('fetch', fetchMock)
    await getHuc10Check(['INTAKE:PRASA:WI0000016AAA0701', 'PLANT:PRASA:WTP0000131CDM0701'])
    expect(fetchMock.mock.calls[0][0]).toMatch(
      /\/hydro\/huc10-check\?ids=INTAKE%3APRASA%3AWI0000016AAA0701%2CPLANT%3APRASA%3AWTP0000131CDM0701$/)
    expect(fetchMock.mock.calls[0][1]?.method ?? 'GET').toBe('GET')
  })

  it('reports a live failure instead of returning an empty inventory', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond(503, {})))
    await expect(getHydroSummary()).rejects.toThrow(/HTTP 503 from \/hydro\/inventory\/summary/)
    await expect(getHuc10Check(['PLANT:PRASA:WTP0000131CDM0701'])).rejects.toThrow(/HTTP 503 from \/hydro\/huc10-check/)
  })

  it('joins the files of the subbasins, and gives none of them when one cannot be read', async () => {
    const answers = { 'streams-1': { features: ['a'] }, 'streams-2': { features: ['b', 'c'] }, 'streams-3': { hello: 1 } }
    vi.stubGlobal('fetch', async (url) => respond(200, answers[url.match(/geo\/(.+)\.geojson$/)[1]]))
    await expect(getHydroTiles('streams', ['1', '2'])).resolves.toEqual({ type: 'FeatureCollection', features: ['a', 'b', 'c'] })
    await expect(getHydroTiles('streams', ['1', '3'])).rejects.toMatchObject({ reason: 'unreadable', message: expect.stringContaining('/hydro/geo/streams-3.geojson') })
    vi.stubGlobal('fetch', async () => respond(200, null))
    await expect(getHydroPoints('well')).rejects.toMatchObject({ reason: 'unreadable' })
  })

  it('claims no inventory in the static offline export, and makes no request', async () => {
    vi.stubEnv('VITE_OFFLINE', '1')
    vi.resetModules()
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const offline = await import('./hydro-inventory-api')
    await expect(offline.getHydroSummary()).resolves.toEqual(offline.EMPTY_HYDRO_SUMMARY)
    // No check offline: the alert page says so instead of reading the links as clear.
    await expect(offline.getHuc10Check(['PLANT:PRASA:WTP0000131CDM0701'])).resolves.toEqual({ check: null, verdicts: {} })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(EMPTY_HYDRO_SUMMARY.coverage).toBeNull()
  })
})
