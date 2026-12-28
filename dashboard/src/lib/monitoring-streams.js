import { useQueries, useQuery } from '@tanstack/react-query'
import { getAssets, getRequiredJSON } from '@/lib/api'
import { filterSeriesReadings, requireMonitoringSeries } from '@/lib/monitoring'
import { RANGE_MS, findStream } from '@/lib/monitoring-domains'
import { parseTime, readingRows } from '@/lib/monitoring-board'

// Loads each monitoring stream into one shape for the board:
//   { rows: [{ id, name, place, points | spans, status, thresholds, facts }], quality, threshold, notes }
// Every request here throws on failure, so the board can say "unreachable" instead of "no data".

const REFRESH_MS = 5 * 60_000
// The board asks for several slow summaries at once, and one backend worker answers them in
// turn. The usual 8 seconds would call a busy server unreachable.
const getJSON = (path) => getRequiredJSON(path, { timeoutMs: 30_000 })
const DAY = 86_400_000
const qs = (params) => new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '')).toString()
const pretty = (value) => String(value ?? 'unknown').replaceAll('_', ' ').toLowerCase()

const FLOOD_TONE = { major: 'alert', moderate: 'alert', minor: 'alert', action: 'watch', no_flooding: 'ok', low_threshold: 'ok' }
const RISE = { FLASH_RISE: ['alert', 'flash rise'], RAPID_RISE: ['alert', 'rapid rise'], ELEVATED_RISE: ['watch', 'elevated rise'], NONE: ['ok', 'no rise'] }
const RANK = { alert: 0, watch: 1, stale: 2, ok: 3, none: 4 }
const byConcern = (a, b) => (RANK[a.status?.tone ?? 'none'] - RANK[b.status?.tone ?? 'none']) || a.name.localeCompare(b.name)

// Thresholds arrive as numbers on river rise and as { stage } on NWS gauges.
const floodThresholds = (thresholds) => ['action', 'minor', 'moderate', 'major'].flatMap((key) => {
  const raw = thresholds?.[key]
  const value = typeof raw === 'object' ? raw?.stage : raw
  return typeof value === 'number' && value > -900 ? [{ key, label: key, value }] : []
})

async function loadReading(stream, range) {
  const series = requireMonitoringSeries(stream.key)
  const { sourceKind: kind, metric, parameterCode } = series
  // A few days before the window, so a line already running enters from the left edge.
  const since = RANGE_MS[range] ? new Date(Date.now() - RANGE_MS[range] - Math.max(stream.gapMs, 3 * DAY)).toISOString() : undefined
  const [envelope, alerts] = await Promise.all([
    getJSON(`/readings?${qs({ kind, metric, parameter_code: parameterCode, since })}`),
    getJSON(`/monitoring/alerts?${qs({ kind, metric })}`).catch(() => null),
  ])
  const all = Array.isArray(envelope) ? envelope : envelope?.items ?? []
  const kept = filterSeriesReadings(all, series)
  const assetOf = new Map(kept.map((r) => [String(r.site_no), r.asset_id]))
  const alertOf = new Map((alerts?.items ?? []).filter((a) => a.state !== 'resolved').map((a) => [String(a.site_no), a]))
  const threshold = envelope?.provenance?.threshold ?? null
  const rows = readingRows(kept).map((row) => {
    const alert = alertOf.get(row.id)
    return {
      ...row,
      // For drought the parameter code is the category itself, not a different measurement.
      mixed: row.mixed && metric !== 'drought_category',
      assetId: assetOf.get(row.id) ?? null,
      status: alert ? { tone: 'alert', label: 'past threshold' } : { tone: 'none', label: '' },
      thresholds: threshold ? [{ key: 'alert', label: `alert ${threshold.direction}`, value: threshold.value }] : [],
      facts: alert ? [['Past threshold since', dayOnly(alert.first_breached_at)], ['Severity', String(alert.severity)]] : [],
    }
  }).sort(byConcern)
  const notes = []
  if (kept.length < all.length) notes.push(`${all.length - kept.length} readings use another unit and are left out.`)
  if (!alerts) notes.push('Alert status could not be loaded, so rows do not show it.')
  return { rows, quality: envelope?.quality ?? null, threshold, thresholdKnown: Boolean(envelope?.provenance), notes }
}

async function loadRiverRise() {
  const data = await getJSON('/hydromet/river-rise')
  const episodes = groupBy(data.episodes ?? [], (e) => String(e.site_no))
  const rows = (data.items ?? []).map((item) => {
    const end = parseTime(item.series?.end)
    const step = (item.series?.step_minutes ?? 15) * 60_000
    const stages = item.series?.stage_ft ?? []
    const points = end == null ? [] : stages.flatMap((v, i) => (
      typeof v === 'number' ? [{ t: end - (stages.length - 1 - i) * step, v, provisional: item.latest?.approval_status === 'Provisional' }] : []
    ))
    const [tone, label] = item.observation_stale ? ['stale', 'not current'] : RISE[item.rise_class] ?? ['none', pretty(item.rise_class)]
    return {
      id: String(item.site_no),
      name: item.name ?? `Site ${item.site_no}`,
      place: item.municipio ?? '',
      points,
      marks: (episodes.get(String(item.site_no)) ?? []).map((e) => ({ t0: parseTime(e.onset), t1: parseTime(e.end) ?? points.at(-1)?.t ?? null, label: `Rise episode, peak ${pretty(e.peak_class)}` })).filter((m) => m.t0),
      status: { tone, label },
      thresholds: item.datum_check === 'PASS' ? floodThresholds(item.nwps?.thresholds) : [],
      facts: [
        ['Change in 1 hour', item.metrics?.rise_1h_ft, 'ft'],
        ['Change in 3 hours', item.metrics?.rise_3h_ft, 'ft'],
        ['Discharge', item.latest?.discharge_cfs, 'ft³/s'],
        ['NWS category', item.nwps ? pretty(item.nwps.flood_category) : null],
        ['Why this class', item.class_reasons?.join(', ')],
      ],
    }
  }).sort(byConcern)
  return { rows, notes: [] }
}

function groupBy(items, keyOf) {
  const out = new Map()
  for (const item of items) out.set(keyOf(item), [...(out.get(keyOf(item)) ?? []), item])
  return out
}

async function loadGauges() {
  const data = await getJSON('/hydromet/gauges')
  const rows = (data.items ?? []).map((item) => {
    const t = parseTime(item.observed?.valid_time)
    const v = item.observed?.stage
    return {
      id: String(item.lid),
      name: item.name ?? item.lid,
      place: item.municipio ?? '',
      points: t != null && typeof v === 'number' && v > -900 ? [{ t, v }] : [],
      status: item.observation_stale
        ? { tone: 'stale', label: 'not current' }
        : { tone: FLOOD_TONE[item.flood_category] ?? 'none', label: pretty(item.flood_category) },
      thresholds: floodThresholds(item.thresholds),
      facts: [['Flow', item.observed?.flow > -900 ? item.observed.flow : null, 'kcfs'], ['NWS gauge', item.lid], ['USGS site', item.usgs_id]],
    }
  }).sort(byConcern)
  return { rows, notes: [] }
}

async function loadRain(_stream, range, client) {
  const day = (date) => client.fetchQuery({
    queryKey: ['board-rain', date ?? 'latest'],
    queryFn: () => getJSON(`/hydromet/rainfall?${qs({ window: '1day', date })}`),
    staleTime: date ? DAY : 60_000,
  })
  const latest = await day()
  const from = RANGE_MS[range] ? Date.now() - RANGE_MS[range] : 0
  const dates = (latest.available_dates ?? []).filter((d) => d !== latest.data_date && parseTime(d) >= from - DAY)
  const files = [latest]
  let failed = 0
  // Four at a time: one request per day, up to about a month of days.
  for (let i = 0; i < dates.length; i += 4) {
    const batch = await Promise.allSettled(dates.slice(i, i + 4).map(day))
    for (const result of batch) {
      if (result.status === 'fulfilled') files.push(result.value)
      else failed += 1
    }
  }
  const rows = new Map()
  for (const item of files.flatMap((f) => f.items ?? [])) {
    const t0 = parseTime(item.observed_from)
    const t = parseTime(item.observed_to)
    if (t == null || typeof item.obs_mean_in !== 'number') continue
    if (!rows.has(item.geoid)) rows.set(item.geoid, { id: item.geoid, name: item.municipio, place: '', points: [], facts: [] })
    rows.get(item.geoid).points.push({ t0, t, v: item.obs_mean_in, max: item.obs_max_in, normal: item.pct_of_normal, severity: item.heavy_rain_severity })
  }
  const out = [...rows.values()].map((row) => {
    row.points.sort((a, b) => a.t - b.t)
    const last = row.points.at(-1)
    const heavy = last?.severity > 0
    return {
      ...row,
      status: heavy ? { tone: 'watch', label: 'heavy rain' } : { tone: 'none', label: '' },
      facts: [['Wettest spot, latest day', last?.max, 'in'], ['Latest day against normal', last?.normal, '%']],
    }
  }).sort((a, b) => (b.points.at(-1)?.v ?? 0) - (a.points.at(-1)?.v ?? 0))
  return { rows: out, notes: failed ? [`${failed} days could not be loaded and are blank.`] : [] }
}

async function loadOutages() {
  const data = await getJSON('/events?type=outage&limit=200')
  const rows = (data.items ?? []).flatMap((e) => {
    const t0 = parseTime(e.start_time)
    if (t0 == null) return []
    const t1 = parseTime(e.end_time)
    return [{
      id: e.event_id,
      name: e.affected_area ?? e.municipality ?? e.event_id,
      place: e.municipality ?? '',
      spans: [{ t0, t1, open: false, value: e.reported_customers_or_users, tone: 'alert' }],
      status: { tone: 'none', label: t1 == null ? 'no end time reported' : '' },
      facts: [['Customers reported', e.reported_customers_or_users], ['Started', e.start_time], ['Ended', e.end_time ?? 'not reported'], ['Evidence tier', e.evidence_tier]],
      to: `/events/${encodeURIComponent(e.event_id)}`,
    }]
  }).sort((a, b) => b.spans[0].t0 - a.spans[0].t0)
  return { rows, notes: data.total > rows.length ? [`Showing ${rows.length} of ${data.total} reports.`] : [] }
}

async function loadSnapshots() {
  const data = await getJSON('/outages/status?limit=200')
  const points = (data.items ?? []).flatMap((s) => {
    const t = parseTime(s.snapshot_ts)
    return t == null ? [] : [{ t, v: 1, label: 'Captured', hash: s.payload_sha256 }]
  }).sort((a, b) => a.t - b.t)
  const rows = points.length ? [{
    id: 'miluma', name: 'MiLUMA regional status', place: 'raw snapshots', points,
    status: { tone: 'none', label: 'unverified schema' },
    facts: [['Snapshots', points.length], ['Schema', data.schema_state], ['Latest checksum', points.at(-1).hash?.slice(0, 16)]],
  }] : []
  return { rows, notes: [] }
}

async function loadHazards() {
  const data = await getJSON('/alerts?status=active&limit=200')
  const items = (data.items ?? []).filter((a) => a.status === 'active')
  const rows = items.flatMap((a) => {
    const t0 = parseTime(a.start_at)
    if (t0 == null) return []
    const t1 = parseTime(a.end_at)
    const severe = a.severity >= 4
    return [{
      id: a.alert_id,
      name: a.source_title ?? a.alert_id,
      place: a.municipalities?.length > 3 ? `${a.municipalities.length} municipios` : (a.municipalities ?? []).join(', '),
      spans: [{ t0, t1, open: t1 == null, tone: severe ? 'alert' : 'watch' }],
      status: { tone: severe ? 'alert' : 'watch', label: `severity ${a.severity}` },
      facts: [['Type', pretty(a.module_id)], ['Started', a.start_at], ['Ends', a.end_at ?? 'not reported'], ['Source', a.operator], ['Evidence tier', a.evidence_tier], ['Review', pretty(a.review_status)]],
      to: `/alerts/${encodeURIComponent(a.alert_id)}`,
    }]
  }).sort((a, b) => (a.spans[0].t0 > Date.now()) - (b.spans[0].t0 > Date.now()) || b.spans[0].t0 - a.spans[0].t0)
  return { rows, notes: data.total > rows.length ? [`Showing the ${rows.length} most recent of ${data.total} active alerts.`] : [] }
}

// The lifecycle service writes a daily reading as midnight UTC; it means the day, not 8 pm before it.
const dayOnly = (iso) => (typeof iso === 'string' ? iso.replace(/T00:00:00(\+00:00|Z)$/, '') : iso)

async function loadThresholdAlerts() {
  const data = await getJSON('/monitoring/alerts')
  const rows = (data.items ?? []).flatMap((a) => {
    const t0 = parseTime(dayOnly(a.first_breached_at))
    if (t0 == null) return []
    const open = a.state !== 'resolved'
    return [{
      id: a.incident_id,
      name: `${pretty(a.metric)}, site ${a.site_no}`,
      place: '',
      spans: [{ t0, t1: open ? null : parseTime(dayOnly(a.latest_observed_at)), open, value: a.latest_value, tone: 'alert' }],
      status: { tone: open ? 'alert' : 'none', label: pretty(a.state) },
      facts: [['Latest value', a.latest_value, a.unit], ['Threshold', typeof a.threshold === 'object' ? a.threshold?.value : a.threshold, a.unit], ['First past threshold', dayOnly(a.first_breached_at)], ['Last past threshold', dayOnly(a.last_breached_at)], ['Readings behind it', a.evidence_count]],
    }]
  })
  return { rows, notes: [] }
}

async function loadLedger() {
  const data = await getJSON('/monitoring/incidents')
  const rows = (data.items ?? []).flatMap((i) => {
    const t = parseTime(i.last_event_at)
    return [{
      id: i.incident_id,
      name: i.incident_id,
      place: i.assignee ?? 'unassigned',
      points: t == null ? [] : [{ t, v: 1, label: pretty(i.status) }],
      status: { tone: i.status === 'resolved' ? 'none' : 'watch', label: pretty(i.status) },
      facts: [['Events in ledger', i.timeline_count], ['Escalation', i.escalation_level], ['Assigned to', i.assignee ?? 'nobody']],
    }]
  })
  return { rows, notes: data.replay_equals_materialized_state === false ? ['The ledger does not replay to its stored state. Treat it as unverified.'] : [] }
}

const LOADERS = {
  reading: loadReading,
  river_rise: loadRiverRise,
  nws_gauges: loadGauges,
  stage_iv: loadRain,
  outage_events: loadOutages,
  luma_snapshots: loadSnapshots,
  hazard_alerts: loadHazards,
  threshold_alerts: loadThresholdAlerts,
  incident_ledger: loadLedger,
}

// Only these ask the server for a window; the rest always return the same set.
const RANGED = new Set(['reading', 'stage_iv'])

export const loadStream = (key, range, client) => {
  const { stream } = findStream(key)
  return LOADERS[stream.kind](stream, range, client)
}

export function useStream(key, range) {
  const { stream } = findStream(key)
  return useQuery({
    queryKey: ['board', key, RANGED.has(stream.kind) ? range : null],
    queryFn: ({ client }) => loadStream(key, range, client),
    refetchInterval: REFRESH_MS,
    placeholderData: (previous) => previous,
  })
}

/** Station names from the asset registry, asked for only when a reading stream has rows. */
export function useStationNames(enabled) {
  return useQuery({
    queryKey: ['assets', {}],
    queryFn: () => getAssets({}),
    enabled,
    staleTime: 60 * 60_000,
    select: namesByAsset,
  }).data
}
const namesByAsset = (assets) => new Map((assets ?? []).map((a) => [a.asset_id, {
  name: a.asset_name?.replace(' (USDM drought monitoring area)', ''),
  place: a.municipality === 'unknown' || a.asset_subtype === 'drought_monitoring_area' ? '' : a.municipality,
}]))

// ── tab status ───────────────────────────────────────────────────────────────

const STATUS_PATHS = ['/monitoring/health', '/monitoring/alerts', '/hydromet/summary', '/drought/summary', '/grid/status', '/alerts?status=active&limit=1']
const SERIES_VECTORS = {
  reservoirs: ['reservoir:reservoir_elevation', 'reservoir:reservoir_storage_pct'],
  groundwater: ['groundwater:groundwater_level', 'usgs_field_measurements:groundwater_level'],
  coastal: ['coastal:coastal_water_level'],
}
const S = (tone, label) => ({ tone, label })
const UNREACHABLE = S('unreachable', 'Unreachable')

/** Null once threshold alerts have loaded. Until then a tab must not read as clear. */
const alertsUnknown = (alerts) => (alerts.isPending ? S('none', 'Checking') : !alerts.data ? S('unreachable', 'Alerts unknown') : null)

function vectorStatus(keys, health, alerts) {
  if (health.isPending) return S('none', 'Checking')
  if (!health.data) return UNREACHABLE
  const vectors = keys.map((k) => health.data.vectors?.[k]).filter((v) => v?.record_count > 0)
  if (!vectors.length) return S('none', 'No data')
  const open = (alerts.data?.items ?? []).filter((a) => a.state !== 'resolved' && vectors.some((v) => v.metric === a.metric)).length
  if (open) return S('alert', `${open} past threshold`)
  return vectors.some((v) => v.quality?.freshness === 'fresh') ? alertsUnknown(alerts) ?? S('ok', 'Current') : S('stale', 'Stale')
}

function sourceState(summary, id) {
  return summary.data?.sources?.find((s) => s.source_id === id)?.freshness?.state
}

/** One status per fixed tab, from the summary endpoints. Pure, so it can be tested. */
export function boardStatus([health, alerts, hydromet, drought, grid, hazards]) {
  const status = Object.fromEntries(Object.entries(SERIES_VECTORS).map(([tab, keys]) => [tab, vectorStatus(keys, health, alerts)]))

  const counts = hydromet.data?.counts
  if (hydromet.isPending) status.rivers = status.rain = S('none', 'Checking')
  else if (!counts) status.rivers = status.rain = UNREACHABLE
  else {
    const river = ['nwps_gauges', 'usgs_river_rise'].map((id) => sourceState(hydromet, id))
    status.rivers = counts.gauges_in_flood > 0 ? S('alert', `${counts.gauges_in_flood} in flood`)
      : river.some((s) => s !== 'FRESH') ? S('stale', 'Stale')
        : counts.river_rising > 0 ? S('watch', `${counts.river_rising} rising`) : S('ok', 'Current')
    status.rain = sourceState(hydromet, 'stage_iv_pr') !== 'FRESH' ? S('stale', 'Stale')
      : counts.rainfall_heavy > 0 ? S('watch', `${counts.rainfall_heavy} heavy rain`)
        : drought.data?.status === 'unavailable' ? S('ok', 'Rain current') : S('ok', 'Current')
  }

  status.power = grid.isPending ? S('none', 'Checking') : !grid.data ? UNREACHABLE
    : grid.data.release_certified ? S('ok', 'Certified') : S('unverified', grid.data.status === 'SOURCE_UNAVAILABLE' ? 'No source' : 'Unverified')

  const active = hazards.data?.total
  const past = (alerts.data?.items ?? []).filter((a) => a.state !== 'resolved').length
  status.incidents = hazards.isPending ? S('none', 'Checking') : active == null ? UNREACHABLE
    : active + past > 0 ? S('alert', `${active + past} active`) : alertsUnknown(alerts) ?? S('ok', 'None active')
  status.map = S('none', 'Reference')
  return status
}

export const useMonitoringHealth = () => useQuery({
  queryKey: ['board-status', '/monitoring/health'], queryFn: () => getJSON('/monitoring/health'), refetchInterval: REFRESH_MS,
})
export const useGridGate = () => useQuery({
  queryKey: ['board-status', '/grid/status'], queryFn: () => getJSON('/grid/status'), refetchInterval: REFRESH_MS,
})

export function useBoardStatus() {
  return useQueries({
    queries: STATUS_PATHS.map((path) => ({
      queryKey: ['board-status', path], queryFn: () => getJSON(path), refetchInterval: 60_000,
    })),
    combine: boardStatus,
  })
}
