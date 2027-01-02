import { afterEach, describe, expect, it, vi } from 'vitest'
import { boardStatus, loadStream } from './monitoring-streams'

const ok = (data) => ({ data, isPending: false })
const down = { data: undefined, isPending: false, isError: true }
const waiting = { data: undefined, isPending: true }

const serve = (routes) => {
  const asked = []
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const { pathname, search } = new URL(url)
    asked.push(pathname + search)
    return pathname in routes ? new Response(JSON.stringify(routes[pathname])) : new Response('', { status: 503 })
  }))
  return asked
}
afterEach(() => vi.unstubAllGlobals())

describe('board status', () => {
  it('says unreachable, not empty, when a request failed', () => {
    const status = boardStatus([down, down, down, down, down, down])
    for (const tab of ['rivers', 'reservoirs', 'rain', 'groundwater', 'coastal', 'power', 'incidents']) {
      expect(status[tab].tone, tab).toBe('unreachable')
    }
  })
  it('says checking while a request is running', () => {
    expect(boardStatus(Array(6).fill(waiting)).incidents.label).toBe('Checking')
  })
  it('counts active alerts and incidents past a threshold together', () => {
    const status = boardStatus([down, ok({ items: [{ state: 'active' }, { state: 'resolved' }] }), down, down, down, ok({ total: 4 })])
    expect(status.incidents).toEqual({ tone: 'alert', label: '5 active' })
  })
  it('does not call a tab clear while threshold alerts are unknown', () => {
    const health = ok({ vectors: { 'coastal:coastal_water_level': { metric: 'coastal_water_level', record_count: 3, quality: { freshness: 'fresh' } } } })
    const status = (alerts, total = 0) => boardStatus([health, alerts, down, down, down, ok({ total })])
    for (const tab of ['incidents', 'coastal']) {
      expect(status(down)[tab], tab).toEqual({ tone: 'unreachable', label: 'Alerts unknown' })
      expect(status(waiting)[tab], tab).toEqual({ tone: 'none', label: 'Checking' })
      expect(status(ok({ items: [] }))[tab].tone, tab).toBe('ok')
    }
    expect(status(down, 4).incidents).toEqual({ tone: 'alert', label: '4 active' })
  })
  it('never calls an uncertified grid certified', () => {
    expect(boardStatus([down, down, down, down, ok({ release_certified: false, status: 'SOURCE_UNAVAILABLE' }), down]).power).toEqual({ tone: 'unverified', label: 'No source' })
  })
})

describe('streams', () => {
  it('fails instead of returning no rows when the server fails', async () => {
    serve({})
    await expect(loadStream('river_rise', '6h')).rejects.toThrow('503')
  })

  it('spaces river-rise points by the step, keeps gaps, and ends an open episode at the last reading', async () => {
    serve({ '/hydromet/river-rise': {
      items: [{ site_no: '1', name: 'Rio', series: { end: '2026-12-27T12:00:00Z', step_minutes: 15, stage_ft: [1, null, 3] }, rise_class: 'NONE' }],
      episodes: [{ site_no: '1', onset: '2026-12-27T11:30:00Z', end: null, peak_class: 'RAPID_RISE' }],
    } })
    const [row] = (await loadStream('river_rise', '6h')).rows
    const end = Date.parse('2026-12-27T12:00:00Z')
    expect(row.points.map((p) => [p.t, p.v])).toEqual([[end - 1_800_000, 1], [end, 3]])
    expect(row.marks[0].t1).toBe(end)
  })

  it('draws an outage report with no end as a report, not as still running', async () => {
    serve({ '/events': { total: 1, items: [{ event_id: 'E', start_time: '2025-03-02', end_time: null }] } })
    const [row] = (await loadStream('outage_events', 'all')).rows
    expect(row.spans[0]).toMatchObject({ t1: null, open: false })
  })

  it('leaves out readings in another unit and says so', async () => {
    const reading = { asset_id: 'A', site_no: '9', metric: 'coastal_water_level', observed_date: '2026-12-26', value: 1 }
    serve({ '/readings': { items: [{ ...reading, unit: 'ft' }, { ...reading, unit: 'm' }] }, '/monitoring/alerts': { items: [] } })
    const { rows, notes } = await loadStream('coastal_water_level', '7d')
    expect(rows[0].points).toHaveLength(1)
    expect(notes.join()).toContain('1 readings use another unit')
  })

  it('reports that alert status is missing without hiding the readings', async () => {
    serve({ '/readings': { items: [{ asset_id: 'A', site_no: '9', metric: 'reservoir_storage_pct', observed_date: '2026-12-26', value: 50, unit: '%', parameter_code: '00054' }] } })
    const { rows, notes } = await loadStream('reservoir_storage_pct', '30d')
    expect(rows).toHaveLength(1)
    expect(notes.join()).toContain('Alert status could not be loaded')
  })
})
