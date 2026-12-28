// Read-only local watershed query. The server verifies source rows and returns only
// approved identities; all classes and map selection use the existing workspace registry.
import { useEffect, useMemo, useRef, useState } from 'react'
import { getGisWorkspaceWatersheds, getGisWorkspaceWatershed } from '@/lib/api'
import { useLayer, useLayers, useMapApi, useWatershedAreaScope, useWatershedTool } from '../data/WorkspaceData'
import { useWorkspaceMessages } from '../messages'
import { REGISTRY, classesFor } from '../registry'
import { listClasses } from '../registry/classes'
import { verifiedClassBuckets } from '../data/watershedScope'
import { recordIdOf, sameSelection, selectionOf } from '../state/selection'
import { useWorkspace, useWorkspaceActions } from '../state/WorkspaceProvider'

const BUTTON = 'min-h-11 min-w-11 rounded-md border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50'
const PAGE = 20
const SELECTION = (state) => state.selection
const AREA = (state) => state.filters.area
const CONTRACT = 'gis-workspace-watershed/1.0'
const COUNTS = ['in_one', 'in_two', 'in_none', 'undetermined', 'no_location', 'unresolved', 'withheld']

function SourceAnswer({ source, classVersion }) {
  const { t } = useWorkspaceMessages()
  const layers = useLayers()
  const map = useMapApi()
  const selected = useWorkspace(SELECTION)
  const { select } = useWorkspaceActions()
  const [page, setPage] = useState(0)
  const records = source.inside?.records ?? []
  const classes = useMemo(() => verifiedClassBuckets(source.inside, classVersion), [source.inside, classVersion])
  const last = Math.max(0, Math.ceil(records.length / PAGE) - 1)
  const actual = Math.min(page, last)
  const layerById = new Map(layers.map((entry) => [entry.id, entry]))
  const rows = records.slice(actual * PAGE, (actual + 1) * PAGE)
  const countKeys = source.status === 'withheld' ? ['withheld'] : source.inside === null
    ? ['undetermined', 'no_location', 'unresolved', 'withheld'] : COUNTS
  return (
    <section className="space-y-3">
      <p className="text-sm font-semibold" role="status">
        {t(`workspace.ws_status_${source.status}`)} · {t('workspace.ws_method')}: {t(`workspace.ws_method_${source.method}`)}
      </p>
      <p className="text-xs text-slate-400">{t(`workspace.ws_scope_${source.method}`)}</p>
      {source.ledger === null ? <p className="text-sm text-amber-300">{t('workspace.ws_unavailable')}</p> : <>
        <dl className="grid grid-cols-2 gap-2 rounded border border-slate-700 p-2 text-xs">
          <div><dt className="text-slate-400">{t('workspace.ws_source_total')}</dt><dd className="text-lg">{source.ledger.source}</dd></div>
          <div><dt className="text-slate-400">{t('workspace.ws_inside')}</dt>
            <dd className="text-lg">{source.inside === null ? t('workspace.ws_not_reported') : source.inside.count}</dd>
          </div>
          {countKeys.map((key) => <div key={key}>
            <dt className="text-slate-400">{t(`workspace.ws_count_${key}`)}</dt><dd>{source.counts[key]}</dd>
          </div>)}
        </dl>
        <p className="text-xs text-slate-400">{t('workspace.ws_ledger_note')}</p>
        {source.mona_monito_approximate_alerts_excluded !== null && source.mona_monito_approximate_alerts_excluded !== undefined &&
          <p className="rounded border border-amber-600/50 p-2 text-xs text-amber-200">{t('workspace.ws_mona', { count: source.mona_monito_approximate_alerts_excluded })}</p>}
        {source.inside !== null && (
          <>
            <h4 className="font-medium">{t('workspace.ws_classes')}</h4>
            <p className="text-xs text-slate-400">{t('workspace.ws_class_note')}</p>
            {classes === null ? <p role="status" className="text-xs text-amber-200">{t('workspace.ws_classes_unverified')}</p> : classes.length ? <ul className="space-y-1">
              {classes.map(({ key, layer, item, count }) => <li key={key} className="flex items-start gap-2 text-xs">
                <span aria-hidden="true" className="mt-1 h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: layerById.get(layer.id)?.style.color ?? item.color }} />
                <span className="flex-1">{t(layer.titleKey)} · {t(item.labelKey)}</span><span>{count}</span>
              </li>)}
            </ul> : <p className="text-xs text-slate-400">{t('workspace.ws_no_records')}</p>}
            <h4 className="font-medium">{t('workspace.ws_records')}</h4>
            <p className="text-xs text-slate-400">{t('workspace.ws_selection_scope')}</p>
            <ul className="space-y-2" aria-label={t('workspace.ws_records')}>
              {rows.map((row) => {
                const entry = layerById.get(row.layer_id)
                // Only select a real visible map record that the existing canonical
                // identity resolver matches. Do not re-create shapes or invent a location.
                const found = classes !== null && entry?.visible && entry.features.find(({ properties }) =>
                  recordIdOf(entry.layer, properties, entry.manifest?.shape_records) === row.record_id &&
                  classesFor(entry.layer)?.classOf(properties) === row.class_id)
                const selection = found && selectionOf(entry.layer, found, { shapeRecords: entry.manifest?.shape_records })
                return <li key={row.layer_id + ':' + row.record_id} className="space-y-1 rounded border border-slate-700 p-2 text-xs">
                  <div className="break-all">{row.record_id}</div>
                  {classes !== null && <p className="text-slate-400">{t(listClasses(classesFor(REGISTRY.layerById[row.layer_id])).find(item => item.id === row.class_id)?.labelKey)}</p>}
                  {row.boundary_state && <div className="text-slate-400">{row.boundary_state}</div>}
                  {row.also_in.length > 0 && <div className="break-all text-slate-400">{t('workspace.ws_also_in')}: {row.also_in.join(', ')}</div>}
                  <button type="button" className={BUTTON + ' w-full'} disabled={!selection || !map}
                    aria-pressed={Boolean(selection && sameSelection(selection, selected))}
                    onClick={() => { select(selection); map.flyToFeature(selection.layerId, selection.featureId) }}>
                    {selection && map ? t('workspace.ws_select') : t('workspace.not_on_map')}
                  </button>
                </li>
              })}
            </ul>
            {!!records.length && <div className="flex flex-wrap items-center justify-between gap-2">
              <button className={BUTTON} type="button" disabled={!actual} onClick={() => setPage(actual - 1)}>{t('workspace.previous')}</button>
              <span className="text-xs">{t('workspace.record_range', { from: actual * PAGE + 1, to: Math.min((actual + 1) * PAGE, records.length), count: records.length })}</span>
              <button className={BUTTON} type="button" disabled={actual === last} onClick={() => setPage(actual + 1)}>{t('workspace.next')}</button>
            </div>}
          </>
        )}
        <details className="rounded border border-slate-700 p-2 text-xs">
          <summary className="min-h-11 cursor-pointer py-2">{t('workspace.ws_inputs')}</summary>
          {source.inputs.map((input) => <div key={input.path} className="space-y-1 border-t border-slate-700 py-2 break-all">
            <p>{input.path}</p><p>SHA-256: {input.byte_sha256}</p><p>{input.file_modified_at}</p>
          </div>)}
        </details>
      </>}
    </section>
  )
}

/** Unfiltered and unresolved layers must never be labeled as inside the HUC10. */
export function WatershedAreaNotice() {
  const {t}=useWorkspaceMessages()
  const scope=useWatershedAreaScope()
  return <div className="rounded border border-sky-800 p-2 text-xs space-y-1" role="status" data-gw-watershed-scope>
    <p>{scope.status==='checking'?t('workspace.ws_filter_checking'):
      scope.status==='scoped'?t('workspace.ws_filter_scoped'):
      scope.status==='inactive'?t('workspace.ws_filter_inactive'):t('workspace.ws_filter_unavailable')}</p>
    {scope.layerIds.length>0 && <p>{scope.layerIds.map(id=>t(REGISTRY.layerById[id].titleKey)).join(' · ')}</p>}
    <p className="text-slate-400">{t('workspace.ws_filter_scope')}</p>
  </div>
}

export default function WatershedPanel({ docked = false }) {
  const { t } = useWorkspaceMessages()
  const { raw, status } = useLayer('watersheds', { load: true })
  const tool = useWatershedTool()
  const chooseRef = useRef(null)
  const [candidates, setCandidates] = useState([])
  const api = useMapApi()
  const { setLayerVisible, setAreaFilter } = useWorkspaceActions()
  const area = useWorkspace(AREA)
  const [listing, setListing] = useState(null)
  const [retry, setRetry] = useState(0)
  const [listError, setListError] = useState(false)
  const [chosen, setChosen] = useState('')
  const areaActive = area?.type === 'watershed' && area.id === chosen
  const [request, setRequest] = useState(null)
  const [answer, setAnswer] = useState(null)
  const [answerError, setAnswerError] = useState(false)
  const [sourceId, setSourceId] = useState('')
  useEffect(() => docked ? tool.cancel : undefined, [docked, tool.cancel])
  useEffect(() => {
    if (!docked || !listing || !tool.result?.length) return
    const choices = tool.result.filter(id => listing.watersheds.some(shed => shed.id === id))
    tool.cancel()
    if (choices.length === 1) {
      const id = choices[0]
      setChosen(id); setAnswer(null); setAnswerError(false); setRequest({ id })
      requestAnimationFrame(() => chooseRef.current?.focus())
    } else {
      setCandidates(choices)
      requestAnimationFrame(() => chooseRef.current?.focus())
    }
  }, [docked, listing, tool.result, tool.cancel])
  useEffect(() => {
    let active = true
    getGisWorkspaceWatersheds().then((doc) => {
      if (!active) return
      if (doc?.contract_version !== CONTRACT || doc.watersheds?.length !== 29) { setListError(true); return }
      setListing(doc)
      setChosen(doc.watersheds[0].id)
    }, () => { if (active) setListError(true) })
    return () => { active = false }
  }, [retry])
  useEffect(() => {
    if (!request) return undefined
    let active = true
    getGisWorkspaceWatershed(request.id).then((doc) => {
      if (!active) return
      if (doc?.contract_version !== CONTRACT || doc.watershed?.id !== request.id || !Array.isArray(doc.sources)) {
        setAnswerError(true); return
      }
      setAnswer(doc)
      setSourceId(doc.sources[0]?.source ?? '')
    }, () => { if (active) setAnswerError(true) })
    return () => { active = false }
  }, [request])
  const chosenFeature = raw?.find((feature) => feature.properties?.id === chosen)
  const selectedSource = answer?.sources.find((source) => source.source === sourceId)
  const change = (id) => { tool.cancel(); setCandidates([]); setChosen(id); setRequest(null); setAnswer(null); setAnswerError(false) }
  const run = () => { setAnswer(null); setAnswerError(false); setRequest({ id: chosen }) }
  return (
    <section className="space-y-3">
      <h3 className="font-semibold">{t('workspace.ws_title')}</h3>
      <p className="text-xs text-slate-300">{t('workspace.ws_disclaimer')}</p>
      <p className="text-xs text-amber-200">{t('workspace.ws_sensitive')}</p>
      {!listing ? <div role="status" className="text-sm">
        {listError ? <>
          <p>{t('workspace.ws_unavailable')}</p>
          <button type="button" className={BUTTON} onClick={() => { setListError(false); setRetry((n) => n + 1) }}>{t('workspace.ws_retry')}</button>
        </> : t('workspace.ws_loading')}
      </div> : <>
        <label className="block space-y-1 text-sm">
          <span>{t('workspace.ws_choose')}</span>
          <select ref={chooseRef} className={BUTTON + ' w-full'} value={chosen} onChange={(event) => change(event.target.value)}>
            {listing.watersheds.map((shed) => <option key={shed.id} value={shed.id}>{shed.name} · {shed.id.slice(6)}</option>)}
          </select>
        </label>
        <p className="text-xs text-slate-400">{t('workspace.ws_simplified', { version: listing.layer_version })}</p>
        {docked ? <>
          <button data-gw-watershed-pick type="button" className={BUTTON + ' w-full'}
            disabled={!api?.watershedsAt || status !== 'ready'} aria-pressed={tool.active}
            onClick={() => {
              setCandidates([])
              if (tool.active) tool.cancel()
              else { setLayerVisible('watersheds', true); tool.begin() }
            }}>{t(tool.active ? 'workspace.ws_pick_cancel' : 'workspace.ws_pick')}</button>
          {tool.active && <p role="status" className="text-xs text-sky-200">{t(tool.result?.length === 0 ? 'workspace.ws_pick_none' : 'workspace.ws_pick_help')}</p>}
          {candidates.length > 1 && <div role="group" aria-label={t('workspace.ws_pick_multiple')} className="space-y-1">
            <p className="text-xs">{t('workspace.ws_pick_multiple')}</p>
            {candidates.map(id => <button key={id} type="button" className={BUTTON + ' w-full'} onClick={() => {
              change(id); setRequest({ id }); chooseRef.current?.focus()
            }}>{listing.watersheds.find(shed => shed.id === id).name}</button>)}
          </div>}
        </> : <p className="text-xs text-slate-400">{t('workspace.ws_pick_dock')}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={BUTTON} onClick={run} disabled={!chosen || (request && !answer && !answerError)}>{t('workspace.ws_run')}</button>
          <button type="button" className={BUTTON} disabled={!chosenFeature || !api} onClick={() => {
            setLayerVisible('watersheds', true)
            api.fitFeatures([chosenFeature])
          }}>{t('workspace.ws_fit')}</button>
        </div>
        {request && !answer && <p role="status" className="text-sm">{answerError ? t('workspace.ws_unavailable') : t('workspace.ws_loading')}</p>}
        {answer && <>
          <p className="text-sm font-medium">{answer.watershed.name}</p>
          <button data-gw-watershed-filter type="button" className={BUTTON + ' w-full'}
            aria-pressed={areaActive} onClick={()=>{
              if(areaActive) setAreaFilter(null)
              else {setLayerVisible('watersheds',true);setAreaFilter({type:'watershed',id:answer.watershed.id,name:answer.watershed.name})}
            }}>{t(areaActive?'workspace.clear_area':'workspace.ws_filter_apply')}</button>
          {areaActive && <WatershedAreaNotice />}
          <p className="text-xs text-slate-300">{t('workspace.ws_denominator', { count: answer.source_denominator, actual: answer.source_count })}</p>
          <p className="rounded border border-slate-700 p-2 text-xs" role="status">
            {answer.boundary_check.current ? t('workspace.ws_boundary_current', { count: answer.boundary_check.total_verdicts?.DIFFERS_UNRESOLVED ?? '?' })
              : t('workspace.ws_boundary_stale')}
          </p>
          <label className="block space-y-1 text-sm">
            <span>{t('workspace.ws_source')}</span>
            <select className={BUTTON + ' w-full'} value={sourceId} onChange={(event) => setSourceId(event.target.value)}>
              {answer.sources.map((source) => <option key={source.source} value={source.source}>
                {source.source} · {source.inside === null ? t(`workspace.ws_status_${source.status}`) : source.inside.count}
              </option>)}
            </select>
          </label>
          {selectedSource && <SourceAnswer key={answer.watershed.id + ':' + selectedSource.source} source={selectedSource} classVersion={answer.class_registry?.contract_version} />}
        </>}
      </>}
    </section>
  )
}
