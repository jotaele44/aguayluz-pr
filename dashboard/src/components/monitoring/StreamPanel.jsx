import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { MONITORING_SERIES_BY_KEY } from '@/lib/monitoring'
import { themeStyle } from '@/lib/monitoring-domains'
import { axisTicks, formatAge, formatMoment, formatObserved, formatReported, formatSince, parseTime, readRow, scaleFor, timeWindow } from '@/lib/monitoring-board'
import { useMonitoringHealth, useStationNames, useStream } from '@/lib/monitoring-streams'
import ChoiceGroup from './ChoiceGroup'
import DetailPanel from './DetailPanel'
import Strip from './Strip'
import TimeCursor from './TimeCursor'

const SHOWN = 10
const NARROW = 900

export const streamLabel = (stream) => stream.label ?? MONITORING_SERIES_BY_KEY[stream.key].label
const withSeries = (stream) => (stream.kind === 'reading' ? { ...MONITORING_SERIES_BY_KEY[stream.key], ...stream } : stream)

function useNow() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

function useNarrow() {
  const [narrow, setNarrow] = useState(false)
  const ref = useCallback((node) => {
    if (!node || typeof ResizeObserver !== 'function') return undefined
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < NARROW))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return [narrow, ref]
}

function Notices({ quality, notes, rows, stream }) {
  const list = [...notes]
  if (quality?.freshness === 'stale') list.push(`This series is stale: the latest observation is ${formatAge(quality.age_hours * 3_600_000)} old. Do not read it as current status.`)
  if (quality?.datum_status === 'missing') list.push('The vertical datum is not declared, so levels are not certified for comparing one station with another.')
  if (quality?.provisional_count > 0) list.push(`${quality.provisional_count.toLocaleString('en-US')} of these readings are provisional.`)
  if (rows.some((r) => r.mixed)) list.push('Some stations mix two parameter codes. They are marked "mixed codes".')
  if (!list.length) return null
  return <ul className="ayl-notices">{list.map((n) => <li key={n}>{n}</li>)}</ul>
}

function EmptyState({ stream, range, onRange }) {
  const health = useMonitoringHealth()
  const vector = stream.kind === 'reading' ? health.data?.vectors?.[`${stream.sourceKind}:${stream.metric}`] : null
  if (vector?.record_count > 0 && range !== 'all') {
    return (
      <div className="ayl-empty">
        <p>No readings in the last {range}. The latest on this server is from {formatMoment(parseTime(vector.quality?.latest_observed_at), Infinity)}.</p>
        <button type="button" className="ayl-button" onClick={() => onRange('all')}>Show all time</button>
      </div>
    )
  }
  const text = {
    reading: 'This server holds no readings for this series yet. They appear here after its next ingest run.',
    luma_snapshots: 'This server holds no captured snapshots.',
    outage_events: 'No outage reports on record.',
    hazard_alerts: 'No active alerts.',
    threshold_alerts: 'No certified reading is past an operator threshold.',
    incident_ledger: 'The incident ledger is empty.',
  }[stream.kind] ?? 'The source returned no rows.'
  return <div className="ayl-empty"><p>{text}</p></div>
}

/**
 * One stream: a row per station, one time line across them all, and a detail card.
 * `Hero` draws the card's picture and `Backdrop` sits behind each strip; both come from
 * the stream's domain.
 */
export default function StreamPanel({ domain, stream: raw, range, onRange, site, onSite, cursor, onCursor, Hero, Backdrop, heading }) {
  const stream = useMemo(() => withSeries(raw), [raw])
  const query = useStream(stream.key, range)
  const names = useStationNames(stream.kind === 'reading' && query.data?.rows.length > 0)
  const now = useNow()
  const [narrow, paneRef] = useNarrow()
  const [text, setText] = useState('')
  const [all, setAll] = useState(false)
  const [sheet, setSheet] = useState(false)
  const track = useRef(null)
  const id = useId()

  const rows = useMemo(() => (query.data?.rows ?? []).map((row) => {
    const known = row.assetId && names?.get(row.assetId)
    return known ? { ...row, name: known.name ?? row.name, place: known.place ?? row.place } : row
  }), [query.data, names])
  const [t0, t1] = useMemo(() => timeWindow(range, now, rows), [range, now, rows])
  const t = cursor == null ? t1 : Math.max(t0, Math.min(t1, cursor))
  const live = cursor == null
  // A linked pane or a neighbouring panel can set a time this range does not reach. The slack
  // is for the window's own start, which moves on with the clock.
  const outside = !live && cursor < t0 - (t1 - t0) * 0.01

  const scales = useMemo(() => {
    const inWindow = (row) => (row.points ?? []).filter((p) => p.t >= t0)
    if (stream.shared) {
      const common = scaleFor(rows.flatMap(inWindow), stream)
      return new Map(rows.map((r) => [r.id, common]))
    }
    return new Map(rows.map((r) => [r.id, scaleFor(inWindow(r), stream, stream.key === 'nws_gauges' ? r.thresholds.map((l) => l.value) : [])]))
  }, [rows, stream, t0])

  const needle = text.trim().toLowerCase()
  const found = needle ? rows.filter((r) => `${r.name} ${r.place} ${r.id}`.toLowerCase().includes(needle)) : rows
  const shown = all || needle ? found : found.slice(0, SHOWN)
  const selected = rows.find((r) => r.id === site) ?? rows[0]
  // A linked station can sit below the fold of the list; keep it visible.
  const listed = selected && site === selected.id && !shown.includes(selected) && !needle ? [...shown, selected] : shown

  const moveTo = (clientX) => {
    const box = track.current.getBoundingClientRect()
    const part = Math.max(0, Math.min(1, (clientX - box.left) / box.width))
    onCursor(part > 0.995 ? null : t0 + part * (t1 - t0))
  }
  const onPointerDown = (event) => {
    if (event.button !== 0 || !event.target.closest('[data-scrub]')) return
    const pressed = event.target.closest('[data-row]')?.dataset.row
    if (pressed) onSite(pressed)
    event.currentTarget.setPointerCapture?.(event.pointerId)
    event.currentTarget.dataset.scrubbing = 'true'
    moveTo(event.clientX)
  }
  const onPointerMove = (event) => { if (event.currentTarget.dataset.scrubbing) moveTo(event.clientX) }
  const stop = (event) => { delete event.currentTarget.dataset.scrubbing }

  const alerting = rows.filter((r) => r.status?.tone === 'alert').length
  const reporting = rows.filter((r) => (r.spans ? r.spans.some((s) => s.open || (s.t1 ?? s.t0) >= t0) : r.points.some((p) => p.t >= t0))).length
  const newest = rows.reduce((max, r) => ((r.points?.at(-1)?.t ?? 0) > (max?.t ?? 0) ? r.points.at(-1) : max), null)
  const detail = (titleId) => (
    <DetailPanel row={selected} rows={rows} stream={stream} scale={scales.get(selected?.id) ?? [0, 1]} domain={domain} t0={t0} t1={t1} t={t} live={live} now={now} Hero={Hero} titleId={titleId} />
  )

  return (
    <section className="ayl-stream" data-domain={domain.key} data-display={domain.display} style={themeStyle(domain)} ref={paneRef} data-narrow={narrow} aria-label={streamLabel(stream)}>
      <header className="ayl-stream-head">
        <div>
          {heading && <h3 className="ayl-stream-title">{streamLabel(stream)}</h3>}
          <p className="ayl-muted">{stream.note}</p>
        </div>
        <div className="ayl-tools">
          {!live && <button type="button" className="ayl-button" onClick={() => onCursor(null)}>Back to now</button>}
          <ChoiceGroup label="Board range" value={range} onChange={onRange} options={stream.ranges.map((r) => ({ value: r, label: r }))} />
        </div>
      </header>
      {query.data && <Notices quality={query.data.quality} notes={query.data.notes} rows={rows} stream={stream} />}

      {query.isPending ? (
        <div className="ayl-empty" role="status"><p>Loading {streamLabel(stream).toLowerCase()}…</p></div>
      ) : query.isError && !rows.length ? (
        <div className="ayl-empty" role="alert">
          <p>{import.meta.env.VITE_OFFLINE === '1' ? 'This offline copy does not include this stream.' : 'This stream could not be reached. That is not the same as having no data.'}</p>
          <button type="button" className="ayl-button" onClick={() => query.refetch()}>Try again</button>
        </div>
      ) : !rows.length ? <EmptyState stream={stream} range={range} onRange={onRange} /> : (
        <div className="ayl-stream-body">
          <div className="ayl-panel">
            {query.isError && <p className="ayl-notice" role="alert">The last refresh failed. These rows are from {formatMoment(query.dataUpdatedAt)}.</p>}
            {outside && <p className="ayl-notice" role="status">The time line is set to {formatMoment(cursor, now - cursor)}, before this {range} range. These readings are from {formatMoment(t0, t1 - t0)}, where the range starts.</p>}
            {rows.length > SHOWN && (
              <label className="ayl-search"><Search aria-hidden="true" /><input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Find by name or place" aria-label={`Find in ${streamLabel(stream)}`} /></label>
            )}
            <div className="ayl-rows" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={stop} onPointerCancel={stop}>
              <div className="ayl-track" ref={track} data-scrub>
                <TimeCursor t0={t0} t1={t1} value={cursor == null ? null : t} onChange={onCursor} />
              </div>
              <ul>
                {listed.map((row) => {
                  const reading = readRow(row, stream, t)
                  return (
                    <li key={row.id} data-row={row.id} className="ayl-row" data-selected={row.id === selected?.id}>
                      <button type="button" className="ayl-row-name" aria-pressed={row.id === selected?.id} onClick={() => { onSite(row.id); if (narrow) setSheet(true) }}>
                        <span className="ayl-name">{row.name}</span>
                        <span className="ayl-meta">
                          {row.status?.label && <span className="ayl-status" data-tone={row.status.tone}>{row.status.label}</span>}
                          {row.mixed && <span className="ayl-status" data-tone="stale">mixed codes</span>}
                          <span>{row.place}</span>
                        </span>
                      </button>
                      <div className="ayl-value">
                        <b>{reading.text}</b><span> {reading.unit}</span>
                        <small>{reading.at == null ? 'nothing yet' : row.spans ? formatReported(reading.at, now - reading.at) : formatSince(reading.point, live ? now : t, live ? 'ago' : 'earlier')}</small>
                      </div>
                      <div className="ayl-strip" data-scrub>
                        {Backdrop && <Backdrop stream={stream} t0={t0} t1={t1} />}
                        <Strip row={row} stream={stream} scale={scales.get(row.id)} t0={t0} t1={t1} />
                      </div>
                    </li>
                  )
                })}
              </ul>
              <div className="ayl-ticks" aria-hidden="true">{axisTicks(t0, t1, narrow ? 4 : 6).map((tick) => <span key={tick.at} style={{ left: `${tick.at * 100}%` }}>{tick.label}</span>)}</div>
            </div>
            {needle && !found.length && <p className="ayl-muted ayl-pad">Nothing matches “{text}”.</p>}
            {!needle && rows.length > SHOWN && (
              <button type="button" className="ayl-button ayl-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? `Show the first ${SHOWN}` : `Show all ${rows.length}`}</button>
            )}
            <footer className="ayl-foot">
              <span><b>{rows.length}</b> {rows.length === 1 ? 'row' : 'rows'}</span>
              <span><b>{reporting}</b> with something in this range</span>
              {alerting > 0 && <span className="ayl-foot-alert"><b>{alerting}</b> in alert</span>}
              {newest && <span>Newest {formatObserved(newest)}</span>}
              {!hasCommonScale(stream, rows) && <span>Each strip has its own scale</span>}
            </footer>
          </div>
          {narrow ? (
            <Sheet open={sheet} onOpenChange={setSheet}>
              <SheetContent side="bottom" className="ayl-sheet" style={themeStyle(domain)} data-domain={domain.key} data-display={domain.display}>
                <SheetTitle className="sr-only">{selected?.name}</SheetTitle>
                <SheetDescription className="sr-only">Detail for the chosen row.</SheetDescription>
                <div className="ayl-detail">{detail(`${id}-sheet`)}</div>
              </SheetContent>
            </Sheet>
          ) : (
            <aside className="ayl-detail" aria-labelledby={`${id}-detail`}>{detail(`${id}-detail`)}</aside>
          )}
        </div>
      )}
    </section>
  )
}

const hasCommonScale = (stream, rows) => Boolean(stream.shared || stream.fixed || rows[0]?.spans || stream.unit === '')
