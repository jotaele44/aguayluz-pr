import { describe, expect, it } from 'vitest'

import { MONITORING_SERIES } from './monitoring'
import { MONITORING_DOMAINS, STREAM_KEYS, findStream } from './monitoring-domains'
import {
  cleanCustomTabs, formatAge, loadCustomTabs, moveTab, parseTime, readBoardParams, formatReported, readRow, readingRows,
  saveCustomTabs, scaleFor, segments, timeWindow, valueAt, windowed, writeBoardParams,
} from './monitoring-board'

const P = (t, v = t) => ({ t, v })
const channel = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const lum = (hex) => [1, 3, 5].map((i) => channel(parseInt(hex.slice(i, i + 2), 16) / 255))
  .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0)
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }

describe('domain registry', () => {
  it('puts every monitoring series in exactly one domain', () => {
    const readings = MONITORING_DOMAINS.flatMap((d) => d.streams.filter((s) => s.kind === 'reading').map((s) => s.key))
    expect([...readings].sort()).toEqual(MONITORING_SERIES.map((s) => s.key).sort())
    expect(new Set(STREAM_KEYS).size).toBe(MONITORING_DOMAINS.flatMap((d) => d.streams).length)
  })

  it('gives every domain its own colours, readable on its own surfaces', () => {
    expect(new Set(MONITORING_DOMAINS.map((d) => d.theme.pan)).size).toBe(MONITORING_DOMAINS.length)
    expect(new Set(MONITORING_DOMAINS.map((d) => d.theme.acc)).size).toBe(MONITORING_DOMAINS.length)
    for (const { key, theme } of MONITORING_DOMAINS) {
      for (const text of ['ink', 'mut', 'acc']) {
        for (const surface of ['bg', 'pan']) expect(ratio(theme[text], theme[surface]), `${key} ${text} on ${surface}`).toBeGreaterThan(5.5)
      }
      expect(ratio(theme.onAcc, theme.acc), key).toBeGreaterThan(4.5)
      expect(ratio(theme.onAcc, theme.ink), key).toBeGreaterThan(4.5)
    }
  })

  it('does not resolve inherited object keys as streams', () => {
    expect(findStream('constructor')).toBeNull()
  })
})

describe('observations', () => {
  it('reads the last observation at or before a moment, never a later or interpolated one', () => {
    const points = [P(10), P(20), P(30)]
    expect(valueAt(points, 9)).toBeNull()
    expect(valueAt(points, 20).t).toBe(20)
    expect(valueAt(points, 29).t).toBe(20)
    expect(valueAt(points, 99).t).toBe(30)
    expect(valueAt([], 5)).toBeNull()
  })

  it('breaks the line at a gap', () => {
    expect(segments([P(0), P(5), P(20), P(24)], 5).map((s) => s.map((p) => p.t))).toEqual([[0, 5], [20, 24]])
    expect(segments([P(0), P(5)], 0)).toHaveLength(2)
  })

  it('keeps one neighbour each side of the window', () => {
    expect(windowed([P(1), P(2), P(3), P(4), P(5)], 2.5, 3.5).map((p) => p.t)).toEqual([2, 3, 4])
    expect(windowed([P(1)], 2, 3)).toEqual([])
  })

  it('makes one row per station and drops unusable values without turning them into zero', () => {
    const rows = readingRows([
      { site_no: 'B', observed_date: '2026-01-02', value: 2, parameter_code: 'x' },
      { site_no: 'B', observed_date: '2026-01-01', value: 1, parameter_code: 'y' },
      { site_no: 'A', observed_date: '2026-01-01', value: null },
      { site_no: 'C', observed_date: 'bad', value: 4 },
    ], (id) => (id === 'B' ? 'Rio B' : null))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: 'B', name: 'Rio B', mixed: true })
    expect(rows[0].points.map((p) => p.v)).toEqual([1, 2])
  })

  it('places a bare date on that day in Puerto Rico', () => {
    expect(new Date(parseTime('2026-01-02')).toISOString()).toBe('2026-01-02T04:00:00.000Z')
    expect(parseTime('')).toBeNull()
  })

  it('scales to the data unless the stream fixes a scale', () => {
    expect(scaleFor([P(0, 5)], { fixed: [0, 100] })).toEqual([0, 100])
    const [low, high] = scaleFor([P(0, 10), P(1, 20)], {}, [30])
    expect(low).toBeLessThan(10)
    expect(high).toBeGreaterThan(30)
  })

  it('ends every window now', () => {
    expect(timeWindow('24h', 1e12)).toEqual([1e12 - 86_400_000, 1e12])
    const [start, end] = timeWindow('all', 1e12, [{ points: [P(0)] }])
    expect(start).toBeLessThan(0)
    expect(end).toBe(1e12)
  })

  it('describes age in words', () => {
    expect(formatAge(20 * 60_000)).toBe('20 min')
    expect(formatAge(5 * 3_600_000)).toBe('5 h')
    expect(formatAge(3 * 86_400_000)).toBe('3 days')
  })
})

describe('board address', () => {
  const read = (q, custom) => readBoardParams(new URLSearchParams(q), custom)

  it('falls back to Rivers & Floods and ignores what it does not know', () => {
    expect(read('')).toEqual({ tab: 'rivers', split: null, stream: null, range: null, site: null })
    expect(read('tab=nope&split=__proto__&stream=toString&range=1y')).toMatchObject({ tab: 'rivers', split: null, stream: null, range: null })
  })

  it('ignores a stream from another domain, and a split of the tab with itself', () => {
    expect(read('tab=reservoirs&stream=streamflow').stream).toBeNull()
    expect(read('tab=power&split=power').split).toBeNull()
  })

  it('round-trips, and clears the old stream when the tab changes', () => {
    const a = writeBoardParams(new URLSearchParams('foo=1'), { tab: 'rivers', stream: 'streamflow' })
    const b = writeBoardParams(a, { range: '7d', site: '500' })
    expect(readBoardParams(b)).toEqual({ tab: 'rivers', split: null, stream: 'streamflow', range: '7d', site: '500' })
    const c = writeBoardParams(b, { tab: 'power' })
    expect(c.toString()).toBe('foo=1&tab=power')
  })

  it('accepts a custom tab only while it exists', () => {
    const tab = { id: 'a1', name: 'Mine', streams: ['streamflow'] }
    expect(read('tab=custom:a1', [tab]).tab).toBe('custom:a1')
    expect(read('tab=custom:a1', []).tab).toBe('rivers')
  })
})

describe('custom tabs', () => {
  const store = (initial) => { let held = initial; return { getItem: () => held, setItem: (_, v) => { held = v } } }

  it('survives corrupt storage and drops unknown streams', () => {
    expect(loadCustomTabs(store('{nope'))).toEqual([])
    expect(loadCustomTabs({ getItem() { throw new Error('denied') } })).toEqual([])
    expect(cleanCustomTabs([
      { id: 'a', name: ' Mine ', streams: ['streamflow', 'gone', 'streamflow'] },
      { id: 'b', name: 'Empty', streams: ['gone'] }, null, { id: 'a', name: 'Dup', streams: ['streamflow'] },
    ])).toEqual([{ id: 'a', name: 'Mine', streams: ['streamflow'] }])
  })

  it('saves, reloads and says when it cannot save', () => {
    const s = store(null)
    const tabs = [{ id: 'a', name: 'Mine', streams: ['streamflow'] }]
    expect(saveCustomTabs(tabs, s)).toBe(true)
    expect(loadCustomTabs(s)).toEqual(tabs)
    expect(saveCustomTabs(tabs, { setItem() { throw new Error('full') } })).toBe(false)
  })

  it('reorders within bounds', () => {
    const tabs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    expect(moveTab(tabs, 'a', 1).map((t) => t.id)).toEqual(['b', 'a', 'c'])
    expect(moveTab(tabs, 'a', -1)).toBe(tabs)
  })
})

describe('ranges', () => {
  it('gives every stream a default range it offers', () => {
    for (const key of STREAM_KEYS) {
      const { stream } = findStream(key)
      expect(stream.ranges, key).toContain(stream.range)
    }
  })

  it('drops a range the stream does not offer', () => {
    expect(readBoardParams(new URLSearchParams('tab=rivers&range=90d')).range).toBeNull()
    expect(readBoardParams(new URLSearchParams('tab=rivers&stream=streamflow&range=90d')).range).toBe('90d')
  })

  it('keeps small wobble small', () => {
    const [low, high] = scaleFor([P(0, 2.7), P(1, 2.71)], { minSpan: 0.5 })
    expect(high - low).toBeGreaterThanOrEqual(0.5)
  })
})

describe('report times', () => {
  it('shows no clock time for a report that only gave a date', () => {
    expect(formatReported(parseTime('2026-12-14'), 0)).toBe('Dec 14, 2026')
    expect(formatReported(parseTime('2026-12-14T15:30:00Z'), 0)).toMatch(/11:30/)
  })
})

describe('rows made of spans', () => {
  const row = (span) => ({ spans: [span] })
  it('says open, closed, reported or upcoming, and never keeps an ended or endless report running', () => {
    const read = (span, t) => readRow(row(span), {}, t).text
    expect(read({ t0: 10, t1: null, open: true }, 50)).toBe('Open')
    expect(read({ t0: 10, t1: 20, open: false }, 50)).toBe('Closed')
    expect(read({ t0: 10, t1: null, open: false }, 50)).toBe('Reported')
    expect(read({ t0: 60, t1: null, open: true }, 50)).toBe('Upcoming')
  })
  it('sets an all-time window without points', () => {
    expect(timeWindow('all', 1e12, [row({ t0: 5, t1: null })])[0]).toBeLessThan(6)
  })
})
