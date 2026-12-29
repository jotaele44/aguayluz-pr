// Data, layer counts, and record selection are shared with the map via WorkspaceDataProvider.
// This panel never re-fetches a table, creates a second GIS engine, or assigns a source identity.
import { useMemo, useState } from 'react'
import { countByClass, placementOf } from '../data/classify'
import { useLayers, useMapApi, useSelectedRecord } from '../data/WorkspaceData'
import { reasonText, useWorkspaceMessages } from '../messages'
import { classesFor } from '../registry'
import { listClasses } from '../registry/classes'
import { recordDateLabel } from '../state/dates'
import { buildPredicate } from '../state/predicate'
import { featureIdOf, sameSelection, selectionOf } from '../state/selection'
import { useWorkspace, useWorkspaceActions } from '../state/WorkspaceProvider'

const SELECTION = (state) => state.selection
const GROUP = (state) => state.group
const PAGE_SIZE = 20
const BUTTON = 'min-h-11 min-w-11 rounded-md border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-slate-100 hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50'
const FIELD = BUTTON + ' w-full'

const titleOf = (layer, feature) => feature.properties[layer.titleField] ?? featureIdOf(layer, feature.properties)

function ClassChart({ entry }) {
  const { t } = useWorkspaceMessages()
  const group = useWorkspace(GROUP)
  const { selectGroup } = useWorkspaceActions()
  const classes = classesFor(entry.layer, entry.subject)
  const counts = useMemo(() => countByClass(entry.features, classes), [entry.features, classes])
  const maximum = Math.max(1, ...Object.values(counts))
  return (
    <section className="space-y-2">
      <h3 className="font-semibold">{t('workspace.chart_classes')}</h3>
      <p className="text-xs text-slate-400">{t('workspace.chart_scope')}</p>
      <div className="space-y-1">
        {listClasses(classes).map(({ id, labelKey, color }) => {
          const chosen = group?.layerId === entry.id && group.field === 'class' && group.value === id
          return (
            <button key={id} className={BUTTON + ' w-full text-left'} type="button" aria-pressed={Boolean(chosen)}
              onClick={() => selectGroup(chosen ? null : { layerId: entry.id, field: 'class', value: id })}>
              <span className="flex items-center justify-between gap-2"><span>{t(labelKey)}</span><span>{counts[id] ?? 0}</span></span>
              <span aria-hidden="true" className="block h-1.5 mt-1 rounded bg-slate-800">
                <span className="block h-full rounded" style={{ width: `${(counts[id] ?? 0) / maximum * 100}%`, backgroundColor: entry.style.color ?? color }} />
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

function RecordInspector({ entry }) {
  const { t, lang } = useWorkspaceMessages()
  const selection = useWorkspace(SELECTION)
  const record = useSelectedRecord()
  const api = useMapApi()
  const { clearSelection } = useWorkspaceActions()
  if (!record || selection?.layerId !== entry.id) return <p className="text-xs text-slate-400">{t('workspace.no_record')}</p>
  const valueOf = ({ key, type }) => {
    const value = record.properties[key]
    if (value === null || value === undefined) return t('class.no_data')
    // As its source means it: a day that an import wrote as midnight UTC is that day, not the evening before.
    if (type === 'date') return recordDateLabel(record, key, lang) ?? t('class.no_data')
    if (Array.isArray(value)) return value.map(String).join(', ')
    if (typeof value === 'object') return JSON.stringify(value)
    return String(value)
  }
  const visible = Boolean(api && entry.features.some((feature) => featureIdOf(entry.layer, feature.properties) === selection.featureId))
  return (
    <section className="space-y-2 rounded border border-slate-700 p-3">
      <h3 className="font-semibold">{t('panel.inspector')}</h3>
      <p className="break-words">{titleOf(entry.layer, record) ?? t('workspace.identity_unresolved')}</p>
      <p className="break-all text-xs text-slate-400">{t('workspace.record_identity')}: {selection.recordId ?? t('workspace.identity_unresolved')}</p>
      <div className="flex flex-wrap gap-2">
        <button className={BUTTON} type="button" disabled={!visible} onClick={() => api.flyToFeature(entry.id, selection.featureId)}>{t('workspace.locate_record')}</button>
        <button className={BUTTON} type="button" onClick={clearSelection}>{t('workspace.clear_selection')}</button>
      </div>
      {!visible && <p className="text-xs text-slate-400">{t('workspace.not_on_map')}</p>}
      <dl className="space-y-2 text-xs break-words">
        {entry.layer.fields.map((field) => (
          <div key={field.key} className="border-t border-slate-700 pt-1">
            <dt className="text-slate-400">{t(field.labelKey)}</dt><dd>{valueOf(field)}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

function RecordTable({ entry }) {
  const { t } = useWorkspaceMessages()
  const group = useWorkspace(GROUP)
  const selected = useWorkspace(SELECTION)
  const { select, selectGroup } = useWorkspaceActions()
  const [page, setPage] = useState(0)
  const records = useMemo(() => {
    const filter = group?.layerId === entry.id ? buildPredicate({ layer: entry.layer, group }) : null
    const all = [...entry.features, ...entry.unlocated]
    return filter ? all.filter(({ properties }) => filter(properties)) : all
  }, [entry.id, entry.layer, entry.features, entry.unlocated, group])
  const last = Math.max(0, Math.ceil(records.length / PAGE_SIZE) - 1)
  const actualPage = Math.min(page, last)
  const rows = records.slice(actualPage * PAGE_SIZE, (actualPage + 1) * PAGE_SIZE)
  return (
    <section className="space-y-2">
      <h3 className="font-semibold">{t('workspace.record_table')}</h3>
      <p className="text-xs text-slate-400">{t('workspace.table_scope', { mapped: entry.features.length, unlocated: entry.unlocated.length })}</p>
      {group?.layerId === entry.id && <button className={BUTTON} type="button" onClick={() => selectGroup(null)}>{t('workspace.clear_group')}</button>}
      <ul className="space-y-1" aria-label={t('workspace.record_table')}>
        {rows.map((record, index) => {
          const selection = selectionOf(entry.layer, record, { shapeRecords: entry.manifest?.shape_records })
          return (
            <li key={`${selection.featureId ?? selection.recordId ?? 'unknown'}:${index}`}>
              <button className={BUTTON + ' w-full text-left break-words'} aria-pressed={Boolean(sameSelection(selection, selected))}
                type="button" disabled={selection.featureId === null} onClick={() => select(selection)}>
                <span className="block">{titleOf(entry.layer, record) ?? t('workspace.identity_unresolved')}</span>
                <span className="block text-xs text-slate-400">{record.geometry
                  ? t(`placement.${placementOf(record, entry.layer.recordType)}`) : t('placement.unlocated')}</span>
              </button>
            </li>
          )
        })}
      </ul>
      <div className="flex flex-wrap justify-between gap-2">
        <button className={BUTTON} type="button" disabled={actualPage === 0} onClick={() => setPage(actualPage - 1)}>{t('workspace.previous')}</button>
        <span className="self-center text-xs">{t('workspace.record_range', { from: records.length ? actualPage * PAGE_SIZE + 1 : 0, to: Math.min((actualPage + 1) * PAGE_SIZE, records.length), count: records.length })}</span>
        <button className={BUTTON} type="button" disabled={actualPage === last} onClick={() => setPage(actualPage + 1)}>{t('workspace.next')}</button>
      </div>
    </section>
  )
}

export default function AnalysisPanel() {
  const { t, lang } = useWorkspaceMessages()
  const selection = useWorkspace(SELECTION)
  const layers = useLayers().filter(({ visible, layer }) => visible && layer.dataKey && layer.selectable)
  const [chosen, setChosen] = useState(selection?.layerId ?? '')
  const entry = layers.find(({ id }) => id === chosen) ?? layers[0]
  if (!entry) return <p className="text-xs text-slate-400">{t('workspace.analysis_no_layers')}</p>
  const ready = ['ready', 'empty'].includes(entry.status) && entry.located !== null
  return (
    <section className="space-y-4">
      <label className="block space-y-1 text-sm">
        <span>{t('workspace.analysis_layer')}</span>
        <select className={FIELD} value={entry.id} onChange={(event) => setChosen(event.target.value)}>
          {layers.map(({ id, layer }) => <option key={id} value={id}>{t(layer.titleKey)}</option>)}
        </select>
      </label>
      {!ready ? <p className="text-xs text-slate-400">{t(`status.${entry.status}`)} · {t('workspace.legend_unknown')}</p> : (
        <>
          {/* The chart and the table count what was read. A part that could not be read is missing in them, which is not 0. */}
          {entry.partial && (
            <p role="status" className="rounded border border-amber-600/50 p-2 text-xs text-amber-200">
              {t('status.partial', { reason: reasonText(entry.partial, lang) })}
              {entry.retry && <button className={BUTTON + ' ml-1'} type="button" onClick={entry.retry}>{t('status.retry')}</button>}
            </p>
          )}
          <ClassChart entry={entry} />
          <RecordTable key={entry.id} entry={entry} />
          <RecordInspector entry={entry} />
        </>
      )}
    </section>
  )
}
