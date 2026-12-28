import { DEFAULT_DOMAIN, DOMAIN_BY_KEY, RANGE_MS, findStream } from '@/lib/monitoring-domains'

// Pure helpers behind the monitoring board. Times are epoch milliseconds.

const TZ = 'America/Puerto_Rico'
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/** Epoch ms, or null. A bare date is midnight in Puerto Rico (UTC-4, no daylight saving). */
export function parseTime(value) {
  if (!value) return null
  const text = String(value)
  const ms = Date.parse(DATE_ONLY.test(text) ? `${text}T00:00:00-04:00` : text)
  return Number.isFinite(ms) ? ms : null
}

const fmt = (options) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, ...options })
const DAY_TIME = fmt({ month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const DAY = fmt({ month: 'short', day: 'numeric' })
const DAY_YEAR = fmt({ month: 'short', day: 'numeric', year: 'numeric' })
const YEAR = fmt({ year: 'numeric' })
const HOUR = fmt({ hour: 'numeric' })
const CLOCK = fmt({ hour: 'numeric', minute: '2-digit' })

export const formatClock = (ms) => CLOCK.format(ms)
export const formatMoment = (ms, span = 0) => (span > 200 * 86_400_000 ? DAY_YEAR : DAY_TIME).format(ms)
export const formatObserved = (point) => (point.dateOnly ? DAY_YEAR : DAY_TIME).format(point.t)

/** How long before `t` a point was observed. A daily value has a date, not an hour. */
export function formatSince(point, t, suffix) {
  return point.dateOnly ? DAY_YEAR.format(point.t) : `${formatAge(Math.max(0, t - point.t))} ${suffix}`
}

/** When a report started or ended. Midnight on the dot means the source gave only a date. */
export function formatReported(ms, age) {
  return (ms - parseTime('2000-01-01')) % 86_400_000 === 0 ? DAY_YEAR.format(ms) : formatMoment(ms, age)
}

export function formatAge(ms) {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  if (minutes < 90) return `${minutes} min`
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h`
  const days = Math.round(minutes / 1440)
  return days < 730 ? `${days} days` : `${Math.round(days / 365.25)} years`
}

export function formatValue(value) {
  if (value == null || !Number.isFinite(value)) return '—'
  const size = Math.abs(value)
  return value.toLocaleString('en-US', { maximumFractionDigits: size >= 1000 ? 0 : size >= 100 ? 1 : 2 })
}

/** Group readings into one row per station, oldest observation first. */
export function readingRows(readings, nameOf = () => null) {
  const rows = new Map()
  for (const r of readings) {
    const t = parseTime(r.observed_date)
    const v = r.value == null || r.value === '' ? Number.NaN : Number(r.value)
    if (t == null || !Number.isFinite(v)) continue
    const id = String(r.site_no ?? 'unknown')
    if (!rows.has(id)) rows.set(id, { id, name: nameOf(id) ?? `Site ${id}`, place: nameOf(id) ? id : '', points: [], codes: new Set() })
    const row = rows.get(id)
    row.codes.add(r.parameter_code ?? 'unknown')
    row.points.push({ t, v, dateOnly: DATE_ONLY.test(String(r.observed_date)), provisional: Boolean(r.provisional) })
  }
  for (const row of rows.values()) {
    row.points.sort((a, b) => a.t - b.t)
    // Two parameter codes at one station are two different measurements.
    row.mixed = row.codes.size > 1
    delete row.codes
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * The last observation at or before `t`, or null. Never interpolated.
 * An accumulation (a day of rain) has a start, `t0`, and counts from there.
 */
export function valueAt(points, t) {
  let lo = 0
  let hi = points.length - 1
  let found = null
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if ((points[mid].t0 ?? points[mid].t) <= t) { found = points[mid]; lo = mid + 1 } else hi = mid - 1
  }
  return found
}

/** Split points wherever two neighbours are further apart than `gapMs`. */
export function segments(points, gapMs) {
  const out = []
  for (const point of points) {
    const last = out.at(-1)
    if (last && point.t - last.at(-1).t <= gapMs) last.push(point)
    else out.push([point])
  }
  return out
}

/** The part of a row inside [t0, t1], plus the neighbour on each side so lines reach the edge. */
export function windowed(points, t0, t1) {
  const first = points.findIndex((p) => p.t >= t0)
  if (first === -1) return []
  let end = points.length
  while (end > 0 && points[end - 1].t > t1) end -= 1
  return points.slice(Math.max(0, first - 1), Math.min(points.length, end + 1))
}

/** The vertical scale for a set of points: the stream's fixed scale, or their own range with room. */
export function scaleFor(points, stream = {}, include = []) {
  if (stream.fixed) return stream.fixed
  const values = [...points.map((p) => p.v), ...include].filter(Number.isFinite)
  if (!values.length) return [0, 1]
  const low = Math.min(...values)
  const high = Math.max(...values)
  const short = Math.max(0, (stream.minSpan ?? 0) - (high - low)) / 2
  const pad = short + ((high - low) * 0.12 || Math.max(Math.abs(high) * 0.02, 0.05))
  return [stream.floor ?? low - pad, high + pad]
}

/** The time window for a range that ends now. 'all' starts at the first observation. */
export function timeWindow(range, now, rows = []) {
  if (RANGE_MS[range]) return [now - RANGE_MS[range], now]
  let first = now - 86_400_000
  for (const row of rows) {
    if (row.points?.[0]) first = Math.min(first, row.points[0].t)
    for (const span of row.spans ?? []) first = Math.min(first, span.t0)
  }
  return [first - (now - first) * 0.01, now]
}

export function axisTicks(t0, t1, count = 6) {
  const span = t1 - t0
  const label = span > 1500 * 86_400_000 ? YEAR : span > 200 * 86_400_000 ? DAY_YEAR : span > 36 * 3_600_000 ? DAY : HOUR
  return Array.from({ length: count }, (_, i) => {
    const at = i / (count - 1)
    return { at, label: label.format(t0 + span * at) }
  })
}

const DROUGHT = ['D0', 'D1', 'D2', 'D3', 'D4']
export const droughtLabel = (value) => (value < 0 ? 'None' : DROUGHT[value] ?? '—')

/**
 * What one row says at time `t`: { text, unit, at, dateOnly, point, tone }.
 * Rows made of spans say what was open at `t`; rows made of points give the last value.
 */
export function readRow(row, stream, t) {
  if (row.spans) {
    const started = row.spans.filter((s) => s.t0 <= t)
    const open = started.filter((s) => s.open || (s.t1 != null && s.t1 >= t))
    const last = (open.length ? open : started).at(-1)
    if (!last) return row.spans[0] ? { text: 'Upcoming', unit: '', at: row.spans[0].t0, span: row.spans[0], tone: 'none', upcoming: true } : { text: '—', at: null, tone: 'none' }
    const amount = last.value != null ? formatValue(last.value) : null
    const state = open.length ? 'Open' : last.t1 == null ? 'Reported' : 'Closed'
    return { text: amount ?? state, unit: amount ? stream.unit : '', at: last.t0, span: last, tone: open.length ? last.tone ?? 'alert' : 'none' }
  }
  const point = valueAt(row.points, t)
  if (!point) return { text: '—', at: null, tone: 'none' }
  if (point.label) return { text: point.label, unit: '', at: point.t, point, dateOnly: point.dateOnly }
  if (stream.key === 'drought_category') return { text: droughtLabel(point.v), unit: '', at: point.t, point, dateOnly: point.dateOnly }
  return { text: formatValue(point.v), unit: stream.unit, at: point.t, point, dateOnly: point.dateOnly }
}

// ── URL state ────────────────────────────────────────────────────────────────

export const CUSTOM_PREFIX = 'custom:'
const isTab = (tab, custom) => Object.hasOwn(DOMAIN_BY_KEY, tab ?? '') || custom.some((c) => CUSTOM_PREFIX + c.id === tab)

/** Read the board state from the query string. Anything unknown falls back to its default. */
export function readBoardParams(params, custom = []) {
  const tab = isTab(params.get('tab'), custom) ? params.get('tab') : DEFAULT_DOMAIN
  const split = isTab(params.get('split'), custom) && params.get('split') !== tab ? params.get('split') : null
  const own = findStream(params.get('stream'))
  return {
    tab,
    split,
    stream: own?.domain.key === tab ? own.stream.key : null,
    range: (own?.domain.key === tab ? own.stream : DOMAIN_BY_KEY[tab]?.streams[0])?.ranges.includes(params.get('range')) ? params.get('range') : null,
    site: params.get('site') || null,
  }
}

/** Apply a change to the query string. Choosing a tab drops the old tab's stream, range and station. */
export function writeBoardParams(params, patch) {
  const next = new URLSearchParams(params)
  if ('tab' in patch && patch.tab !== params.get('tab')) for (const key of ['stream', 'range', 'site']) next.delete(key)
  if ('stream' in patch) for (const key of ['range', 'site']) next.delete(key)
  for (const [key, value] of Object.entries(patch)) {
    if (value) next.set(key, value)
    else next.delete(key)
  }
  if (next.get('split') && next.get('split') === (next.get('tab') ?? DEFAULT_DOMAIN)) next.delete('split')
  return next
}

// ── custom tabs, kept in this browser ────────────────────────────────────────

const STORAGE_KEY = 'aguayluz-monitoring-tabs:v1'
export const MAX_NAME = 32

export function cleanCustomTabs(value) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  return value.flatMap((tab) => {
    const id = typeof tab?.id === 'string' ? tab.id : ''
    const name = typeof tab?.name === 'string' ? tab.name.trim().slice(0, MAX_NAME) : ''
    const streams = Array.isArray(tab?.streams) ? [...new Set(tab.streams.filter((key) => typeof key === 'string' && findStream(key)))] : []
    if (!id || !name || !streams.length || seen.has(id)) return []
    seen.add(id)
    return [{ id, name, streams }]
  })
}

export function loadCustomTabs(storage = globalThis?.localStorage) {
  try {
    return cleanCustomTabs(JSON.parse(storage.getItem(STORAGE_KEY) || '[]'))
  } catch {
    return []
  }
}

/** Returns false when the browser refuses to store them (private mode, storage full). */
export function saveCustomTabs(tabs, storage = globalThis?.localStorage) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(tabs))
    return true
  } catch {
    return false
  }
}

export function moveTab(tabs, id, step) {
  const from = tabs.findIndex((t) => t.id === id)
  const to = from + step
  if (from < 0 || to < 0 || to >= tabs.length) return tabs
  const next = [...tabs]
  next.splice(to, 0, next.splice(from, 1)[0])
  return next
}
