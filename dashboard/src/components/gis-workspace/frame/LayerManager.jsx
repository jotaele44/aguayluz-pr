// The entire layer manager reads the registered layer definitions and the canonical store/data provider.
// Expanding a row does not fetch a hidden layer or change its manifest. Only the store controls visibility.
import { useMemo, useState } from 'react'
import { Star } from 'lucide-react'
import { useLayers, useMapApi } from '../data/WorkspaceData'
import { reasonText, useWorkspaceMessages } from '../messages'
import { REGISTRY, SIZE_RANGE, classesFor } from '../registry'
import { listClasses } from '../registry/classes'
import { useWorkspace, useWorkspaceActions } from '../state/WorkspaceProvider'
import { countByValue } from '../state/predicate'

const MODE = (state) => state.mode
const FAVOURITES = (state) => state.favourites
const GROUPS = (state) => state.customGroups
const BUTTON = 'min-h-11 min-w-11 rounded-md border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-slate-100 hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50'
const FIELD = BUTTON + ' w-full'
const fold = (text) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

/**
 * How a layer is doing, as the list of layers on the map says it (`Problem` in MapCards): a read that failed in part
 * is said beside what is shown, because the count is then of what was read. What the map refused to draw is offered
 * to the map again; its data is here, so reading it again would change nothing.
 */
function LayerStatus({ entry }) {
  const { t, lang } = useWorkspaceMessages()
  const api = useMapApi()
  const isKnown = ['ready', 'empty'].includes(entry.status)
  const status = t(`status.${entry.status}`)
  const error = entry.error ? reasonText(entry.error, lang) : null
  const count = isKnown && entry.located !== null
    ? t('workspace.filtered_features', { count: entry.features.length }) : null
  const partial = isKnown && entry.partial ? t('status.partial', { reason: reasonText(entry.partial, lang) }) : null
  const isRefused = entry.status === 'error' && entry.error === 'not_drawn'
  const again = isRefused ? api?.redraw && (() => api.redraw(entry.id)) : entry.retry
  return (
    <div className="text-xs text-slate-400 leading-relaxed" aria-live="polite">
      {[status, count, partial ?? error].filter(Boolean).join(' · ')}
      {(entry.status === 'error' || partial) && again && (
        <button className={BUTTON + ' ml-1'} type="button" onClick={again}>{t('status.retry')}</button>
      )}
    </div>
  )
}

function StyleControl({ entry, name, children }) {
  const { t } = useWorkspaceMessages()
  return entry.layer.controls[name]
    ? children
    : <p className="text-xs text-slate-400">{t(`workspace.style_${name}`)}: {t(entry.layer.controlReasons[name])}</p>
}

function RangeControl({ label, min, max, step, value, onChange }) {
  return (
    <label className="block text-xs space-y-1">
      <span className="flex justify-between gap-2"><span>{label}</span><span>{value}</span></span>
      <input type="range" className="block h-11 w-full accent-sky-400" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} />
    </label>
  )
}

function FieldFilter({ entry, setFilter }) {
  const { t } = useWorkspaceMessages()
  const [field, setField] = useState('')
  const fields = entry.layer.fields
  const fieldIsValid = fields.some(({ key }) => key === field)
  const values = useMemo(
    () => fieldIsValid ? countByValue(entry.layer, entry.raw, field)
      .filter(({ value }) => value === null || ['string', 'number', 'boolean'].includes(typeof value))
      .sort((a, b) => b.count - a.count || String(a.value).localeCompare(String(b.value))) : [],
    [field, fieldIsValid, entry.layer, entry.raw],
  )
  const applied = entry.filter?.values?.[field] ?? []
  const apply = (selected) => {
    const records = { ...entry.filter?.values }
    if (selected.length) records[field] = selected
    else delete records[field]
    setFilter({ ...entry.filter, values: records })
  }
  return (
    <div className="space-y-2">
      <label className="block text-xs space-y-1">
        <span>{t('workspace.field_filter')}</span>
        <select className={FIELD} value={field} onChange={(event) => setField(event.target.value)}>
          <option value="">{t('workspace.choose_field')}</option>
          {fields.map(({ key, labelKey }) => <option key={key} value={key}>{t(labelKey)}</option>)}
        </select>
      </label>
      {fieldIsValid && (
        <label className="block text-xs space-y-1">
          <span>{t('workspace.field_values')}</span>
          {!values.length && <span className="block text-xs text-slate-400">{t('workspace.values_not_read')}</span>}
          <select
            className={FIELD} multiple size={Math.min(5, Math.max(2, values.length))}
            value={applied.map((value) => JSON.stringify(value))}
            onChange={(event) => apply(Array.from(event.target.selectedOptions, (option) => JSON.parse(option.value)))}
          >
            {values.map(({ value, count }) => (
              <option value={JSON.stringify(value)} key={JSON.stringify(value)}>
                {value === null ? t('class.no_data') : String(value)} · {count}
              </option>
            ))}
          </select>
          <span className="block text-xs text-slate-400">{t('workspace.empty_filter')}</span>
        </label>
      )}
      {Object.entries(entry.filter?.values ?? {}).map(([key, chosen]) => (
        <div className="flex items-center justify-between gap-2 text-xs" key={key}>
          <span className="break-all">{fields.find(({ key: id }) => id === key)?.labelKey ? t(fields.find(({ key: id }) => id === key).labelKey) : key}: {chosen.map(String).join(', ')}</span>
          <button type="button" className={BUTTON}
            onClick={() => setFilter({ ...entry.filter, values: Object.fromEntries(Object.entries(entry.filter.values).filter(([id]) => id !== key)) })}
          >{t('workspace.clear')}</button>
        </div>
      ))}
    </div>
  )
}

function LayerSettings({ entry }) {
  const { t } = useWorkspaceMessages()
  const actions = useWorkspaceActions()
  const { id, layer, subject, filter, style, opacity, minzoom, maxzoom, manifest } = entry
  const changeFilter = (next) => actions.setLayerFilter(id, next)
  const classes = listClasses(classesFor(layer, subject))
  const color = style.color ?? classes[0]?.color ?? '#64748b'
  return (
    <div className="space-y-3 border-t border-slate-700 pt-3 text-sm">
      <div className="flex flex-wrap gap-1.5">
        {['up', 'down'].map((direction) => (
          <button key={direction} type="button" className={BUTTON} onClick={() => actions.moveLayer(id, direction)}>{t(`workspace.move_${direction}`)}</button>
        ))}
        <button type="button" className={BUTTON} onClick={() => actions.isolateLayer(id)}>{t('workspace.solo')}</button>
        <button type="button" className={BUTTON} onClick={() => actions.resetMode(undefined, id)}>{t('workspace.reset_layer')}</button>
      </div>
      {layer.subjects && (
        <label className="block text-xs space-y-1">
          <span>{t('workspace.subject')}</span>
          <select className={FIELD} value={subject} onChange={(event) => actions.setSubject(id, event.target.value)}>
            {Object.entries(layer.subjects).map(([key, value]) => <option key={key} value={key}>{t(value.titleKey)}</option>)}
          </select>
        </label>
      )}
      <StyleControl entry={entry} name="opacity">
        <RangeControl label={t('workspace.style_opacity')} min={0} max={100} step={1} value={Math.round(opacity * 100)} onChange={(value) => actions.setLayerOpacity(id, value / 100)} />
      </StyleControl>
      <div className="grid grid-cols-2 gap-2">
        {['minzoom', 'maxzoom'].map((key) => (
          <label className="block text-xs space-y-1" key={key}>
            <span>{t(`workspace.${key}`)}</span>
            <input type="number" className={FIELD} min={key === 'minzoom' ? 0 : minzoom + 1}
              max={key === 'minzoom' ? maxzoom - 1 : 24} step={1} value={key === 'minzoom' ? minzoom : maxzoom}
              onChange={(event) => {
                if (event.target.value && event.target.validity.valid) actions.setZoomRange(id, { [key]: Number(event.target.value) })
              }} />
          </label>
        ))}
      </div>
      <StyleControl entry={entry} name="color">
        <label className="flex items-center gap-2 text-xs">
          <span>{t('workspace.style_color')}</span>
          <input type="color" className="h-11 w-14" value={color} onChange={(event) => actions.setLayerStyle(id, { color: event.target.value })} />
        </label>
      </StyleControl>
      <StyleControl entry={entry} name="size">
        <RangeControl label={t('workspace.style_size')} min={SIZE_RANGE.min} max={SIZE_RANGE.max} step={SIZE_RANGE.step} value={style.size} onChange={(value) => actions.setLayerStyle(id, { size: value })} />
      </StyleControl>
      {['labels', 'cluster'].map((name) => (
        <StyleControl entry={entry} name={name} key={name}>
          <label className="flex min-h-11 items-center gap-3 text-xs">
            <input type="checkbox" checked={Boolean(style[name])} onChange={(event) => actions.setLayerStyle(id, { [name]: event.target.checked })} className="h-5 w-5 accent-sky-500" />
            {t(`workspace.style_${name}`)}
          </label>
        </StyleControl>
      ))}
      {layer.dataKey && (
        <>
          <label className="block space-y-1 text-xs">
            <span>{t('workspace.record_search')}</span>
            <input className={FIELD} type="search" value={filter?.text ?? ''} maxLength={120} onChange={(event) => changeFilter({ ...filter, text: event.target.value })} />
          </label>
          {classes.length > 1 && (
            <label className="block space-y-1 text-xs">
              <span>{t('workspace.class_filter')}</span>
              <select multiple size={Math.min(5, classes.length)} className={FIELD} value={filter?.classes ?? []}
                onChange={(event) => changeFilter({ ...filter, classes: Array.from(event.target.selectedOptions, (option) => option.value) })}>
                {classes.map(({ id, labelKey }) => <option key={id} value={id}>{t(labelKey)}</option>)}
              </select>
              <span className="block text-xs text-slate-400">{t('workspace.empty_filter')}</span>
            </label>
          )}
          <FieldFilter entry={entry} setFilter={changeFilter} />
        </>
      )}
      <dl className="space-y-1 break-words rounded border border-slate-700 p-2 text-xs text-slate-400">
        <dt className="font-medium text-slate-300">{t('panel.sources')}</dt>
        <dd>{manifest?.source_authority ?? layer.network?.attribution ?? t('status.unavailable')}</dd>
        {manifest?.source_url && <dd>{manifest.source_url}</dd>}
        {manifest?.access_class && <dd>{t('workspace.access')}: {manifest.access_class}</dd>}
        {manifest?.sensitivity_class && <dd>{t('workspace.sensitivity')}: {manifest.sensitivity_class}</dd>}
        {manifest?.sensitivity_class === 'SENSITIVE' && <dd className="text-amber-300">{t('workspace.sensitivity_review')}</dd>}
      </dl>
    </div>
  )
}

function LayerRow({ entry, favourite }) {
  const { t } = useWorkspaceMessages()
  const actions = useWorkspaceActions()
  const [expanded, setExpanded] = useState(false)
  const label = t(entry.layer.titleKey)
  return (
    <li className="space-y-2 rounded-lg border border-slate-700 p-2">
      <div className="flex items-center gap-2">
        <button type="button" aria-pressed={entry.visible} className={BUTTON + ' flex-1 min-w-0 text-left break-words'}
          onClick={() => actions.setLayerVisible(entry.id, !entry.visible)}>
          <span className={entry.visible ? 'text-sky-300' : 'text-slate-400'}>{entry.visible ? '● ' : '○ '}</span>{label}
        </button>
        <button type="button" className={BUTTON} aria-pressed={favourite} aria-label={t('workspace.favourite', { name: label })}
          onClick={() => actions.toggleFavourite(entry.id)}><Star className={favourite ? 'h-4 w-4 fill-amber-300 text-amber-300' : 'h-4 w-4'} aria-hidden="true" /></button>
      </div>
      <LayerStatus entry={entry} />
      <button type="button" className={BUTTON + ' w-full text-left'} aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>{t('workspace.layer_settings', { name: label })}</button>
      {expanded && <LayerSettings entry={entry} />}
    </li>
  )
}

/** Search and favourites only filter the controls, never the map. Group-level actions take exactly the displayed ids. */
export default function LayerManager() {
  const { t } = useWorkspaceMessages()
  const entries = useLayers()
  const actions = useWorkspaceActions()
  const favourites = useWorkspace(FAVOURITES)
  const groups = useWorkspace(GROUPS)
  const mode = useWorkspace(MODE)
  const [query, setQuery] = useState('')
  const [onlyFavourites, setOnlyFavourites] = useState(false)
  const [groupId, setGroupId] = useState('')
  const [groupName, setGroupName] = useState('')
  const [feedback, setFeedback] = useState(null)
  const customGroup = groups.find(({ id }) => id === groupId)
  const matched = entries.filter((entry) => {
    const layer = entry.layer
    return (!onlyFavourites || favourites.includes(entry.id))
      && (!customGroup || customGroup.layers.includes(entry.id))
      && fold([t(layer.titleKey), t(`group.${layer.group}`), layer.subgroup && t(`subgroup.${layer.subgroup}`), entry.id].filter(Boolean).join(' ')).includes(fold(query.trim()))
  })
  const modeMatched = matched.filter(({ id }) => Object.hasOwn(REGISTRY.modeById[mode].layers, id))
  const ids = matched.map(({ id }) => id)
  const saveGroup = () => {
    const name = groupName.trim()
    const id = actions.addGroup({ name, layers: ids })
    setFeedback(id ? 'workspace.group_added' : 'workspace.save_error')
    if (id) setGroupName('')
  }
  const renderRows = (rows) => (
    <ul className="space-y-2">{rows.map((entry) => <LayerRow key={entry.id} entry={entry} favourite={favourites.includes(entry.id)} />)}</ul>
  )
  return (
    <section className="space-y-3">
      <label className="block text-sm space-y-1">
        <span>{t('workspace.layer_search')}</span>
        <input className={FIELD} type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <input type="checkbox" className="h-5 w-5 accent-sky-500" checked={onlyFavourites} onChange={(event) => setOnlyFavourites(event.target.checked)} />
        {t('workspace.favourites_only')}
      </label>
      <label className="block text-sm space-y-1">
        <span>{t('workspace.custom_groups')}</span>
        <select className={FIELD} value={groupId} onChange={(event) => setGroupId(event.target.value)}>
          <option value="">{t('workspace.groups_all')}</option>
          {groups.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      {customGroup && <button type="button" className={BUTTON} onClick={() => { actions.removeGroup(customGroup.id); setGroupId('') }}>{t('workspace.remove_group')}</button>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={BUTTON} disabled={!modeMatched.length} onClick={() => actions.showAll(modeMatched.map(({ id }) => id))}>{t('workspace.show_mode_layers')}</button>
        <button type="button" className={BUTTON} disabled={!ids.length} onClick={() => actions.hideAll(ids)}>{t('workspace.hide_listed_layers')}</button>
      </div>
      <label className="block text-sm space-y-1">
        <span>{t('workspace.group_name')}</span>
        <input className={FIELD} value={groupName} maxLength={80} onChange={(event) => setGroupName(event.target.value)} />
      </label>
      <button type="button" className={BUTTON} disabled={!ids.length || !groupName.trim()} onClick={saveGroup}>{t('workspace.save_group')}</button>
      {feedback && <p role="status" className="text-xs text-slate-300">{t(feedback)}</p>}
      <p className="text-xs text-slate-400">{t('workspace.layer_results', { count: ids.length })}</p>
      {REGISTRY.groups.map((group) => {
        const own = matched.filter(({ layer }) => layer.group === group.id)
        if (!own.length) return null
        return (
          <section key={group.id} className="space-y-2 pt-2">
            <h3 className="font-semibold text-sm text-slate-200">{t(group.titleKey)}</h3>
            {renderRows(own.filter(({ layer }) => !layer.subgroup))}
            {group.subgroups.map((subgroup) => {
              const rows = own.filter(({ layer }) => layer.subgroup === subgroup.id)
              return rows.length > 0 && <div key={subgroup.id} className="space-y-2 pl-2 border-l border-slate-700">
                <h4 className="text-xs font-medium text-slate-400">{t(subgroup.titleKey)}</h4>
                {renderRows(rows)}
              </div>
            })}
          </section>
        )
      })}
    </section>
  )
}
