// Time edits go to the canonical workspace store. The data provider computes effective windows,
// including the hazard-mode default; nothing uses the browser's current date as a substitute for source dates.
import { useState } from 'react'
import { useEffectiveTime, useLayer } from '../data/WorkspaceData'
import { reasonText, useWorkspaceMessages } from '../messages'
import { dateLabel, readDate, tallyDates } from '../state/dates'
import { useWorkspace, useWorkspaceActions } from '../state/WorkspaceProvider'

const TIME = (state) => state.time
const BUTTON = 'min-h-11 min-w-11 rounded-md border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-slate-100 hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50'
const FIELD = BUTTON + ' w-full'
const dayOf = (value) => readDate(value)?.day ?? ''

function DateWindow({ title, kind, stored, effective, entry }) {
  const { t, lang } = useWorkspaceMessages()
  const { setTime } = useWorkspaceActions()
  const [from, setFrom] = useState(dayOf(stored?.from))
  const [to, setTo] = useState(dayOf(stored?.to))
  const invalid = Boolean(from && to && from > to)
  const ready = ['ready', 'empty'].includes(entry.status)
  const counts = ready ? tallyDates(entry.raw, { window: effective, now: Date.now(), field: entry.layer.dateField }) : null
  const describe = (end) => dateLabel(end, lang) ?? t('workspace.time_unbounded')
  const reset = () => { setFrom(''); setTo(''); setTime(kind, null) }
  return (
    <section className="space-y-3 rounded border border-slate-700 p-3">
      <h3 className="font-semibold">{title}</h3>
      {/* The window of a mode and the counts below are worked out from what was read. A part that could not be read is
          missing in both, which is said before them, as the list of layers and the table of records say it. */}
      {ready && entry.partial && (
        <p role="status" className="rounded border border-amber-600/50 p-2 text-xs text-amber-200">
          {t('status.partial', { reason: reasonText(entry.partial, lang) })}
          {entry.retry && <button className={BUTTON + ' ml-1'} type="button" onClick={entry.retry}>{t('status.retry')}</button>}
        </p>
      )}
      <p className="text-xs text-slate-400">{t('workspace.current_window', { from: describe(effective?.from), to: describe(effective?.to) })}</p>
      {!stored && <p className="text-xs text-slate-400">{t('workspace.time_default')}</p>}
      {effective?.announced && <p className="text-xs text-amber-300">{t('workspace.time_announced')}</p>}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-xs"><span>{t('workspace.time_from')}</span>
          <input type="date" className={FIELD} value={from} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label className="space-y-1 text-xs"><span>{t('workspace.time_to')}</span>
          <input type="date" className={FIELD} value={to} onChange={(event) => setTo(event.target.value)} />
        </label>
      </div>
      {invalid && <p role="alert" className="text-xs text-amber-300">{t('workspace.time_invalid')}</p>}
      <div className="flex flex-wrap gap-2">
        <button className={BUTTON} type="button" disabled={invalid} onClick={() => setTime(kind, { from: from || null, to: to || null })}>{t('workspace.apply_time')}</button>
        <button className={BUTTON} type="button" onClick={reset}>{t('workspace.reset_time')}</button>
      </div>
      <p className="text-xs text-slate-400">{t('workspace.date_ledger')}</p>
      {counts ? (
        <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-xs">
          {Object.entries(counts).map(([name, count]) => <div key={name} className="flex justify-between gap-1 border-t border-slate-700 py-1"><dt>{t(`workspace.date_${name}`)}</dt><dd>{count}</dd></div>)}
          <div className="col-span-2 flex justify-between border-t border-slate-700 py-1"><dt>{t('workspace.date_read')}</dt><dd>{entry.raw.length}</dd></div>
        </dl>
      ) : <p className="text-xs text-slate-400">{t(`status.${entry.status}`)}</p>}
    </section>
  )
}

function RainfallDate({ selected }) {
  const { t, lang } = useWorkspaceMessages()
  const { setTime } = useWorkspaceActions()
  const fill = useLayer('municipio_status')
  const [date, setDate] = useState(selected ?? '')
  // Only the rainfall subject's answer describes rainfall. A drought or density date must never be reused.
  const dataDate = fill.subject === 'rainfall' && fill.dataDate ? dateLabel(fill.dataDate, lang) : null
  return (
    <section className="space-y-3 rounded border border-slate-700 p-3">
      <h3 className="font-semibold">{t('subject.rainfall')}</h3>
      <p className="text-xs text-slate-400">{t('workspace.rainfall_note')}</p>
      <p className="text-xs text-slate-400">{t('workspace.rainfall_source_date')}: {dataDate ?? t('status.unavailable')}</p>
      <label className="block space-y-1 text-xs">
        <span>{t('workspace.rainfall_day')}</span>
        <input className={FIELD} type="date" value={date} onChange={(event) => setDate(event.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={BUTTON} disabled={!date} onClick={() => setTime('rainfall', date)}>{t('workspace.apply_time')}</button>
        <button type="button" className={BUTTON} onClick={() => { setDate(''); setTime('rainfall', null) }}>{t('workspace.reset_time')}</button>
      </div>
    </section>
  )
}

export default function TimelinePanel() {
  const { t } = useWorkspaceMessages()
  const time = useWorkspace(TIME)
  const effective = useEffectiveTime()
  const alerts = useLayer('hazard_alerts')
  const events = useLayer('service_events')
  return (
    <section className="space-y-3">
      <p className="text-xs text-slate-400">{t('workspace.timeline_scope')}</p>
      <DateWindow key={`hazard:${JSON.stringify(time.hazard)}`} title={t('layer.hazard_alerts')} kind="hazard" stored={time.hazard} effective={effective.hazard} entry={alerts} />
      <DateWindow key={`density:${JSON.stringify(time.density)}`} title={t('layer.service_events')} kind="density" stored={time.density} effective={effective.density} entry={events} />
      <RainfallDate key={time.rainfall ?? 'default'} selected={time.rainfall} />
    </section>
  )
}
