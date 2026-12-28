// The header slot belongs to the persistent workspace, but the controls are drawn in the page chrome.
// The dialog is portalled to the document body so glass/overflow in the header cannot clip it.
import { useState } from 'react'
import { createPortal } from 'react-dom'
import * as Dialog from '@radix-ui/react-dialog'
import { Compass, X } from 'lucide-react'
import { REGISTRY } from '../registry'
import { useWorkspaceMessages } from '../messages'
import { useShell } from '../shell'
import { useSavingStatus, useWorkspace, useWorkspaceActions } from '../state/WorkspaceProvider'
import { shareLink } from '../state/urlState'
import LayerManager from './LayerManager'
import TimelinePanel from './TimelinePanel'
import AnalysisPanel from './AnalysisPanel'
import SourcePanel from './SourcePanel'
import WatershedPanel, { WatershedAreaNotice } from './WatershedPanel'

const MODE = (state) => state.mode
const BASEMAP = (state, select) => select.basemap(state)
const VIEWS = (state) => state.views
const PRESETS = (state) => state.presets
const AREA = (state) => state.filters.area
const LINK = (state) => shareLink(state, REGISTRY, window.location.origin)
const HEADER = (shell) => shell.headerSlot

const CONTROL = 'min-h-11 min-w-11 rounded-md border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50'
const FIELD = CONTROL + ' w-full'
const BUTTON = CONTROL + ' hover:bg-slate-800 disabled:cursor-not-allowed'

/** The mode choices are the existing registry: no second mode state, map, layer catalogue or preferences service. */
function ModeControls() {
  const { t } = useWorkspaceMessages()
  const modeId = useWorkspace(MODE)
  const basemap = useWorkspace(BASEMAP)
  const { setMode, setBasemap, applyPreset, setAreaFilter } = useWorkspaceActions()
  const area = useWorkspace(AREA)
  const mode = REGISTRY.modeById[modeId]
  return (
    <section className="space-y-3">
      {area && (
        <div className="rounded border border-slate-700 p-2 text-xs">
          <p>{t('workspace.area_active', { name: area.name })}</p>
          {area.type === 'watershed' ? <WatershedAreaNotice /> : <p className="text-slate-400">{t('workspace.municipio_scope')}</p>}
          <button type="button" className={BUTTON} onClick={() => setAreaFilter(null)}>{t('workspace.clear_area')}</button>
        </div>
      )}
      <label className="block space-y-1">
        <span className="block font-medium">{t('workspace.mode')}</span>
        <select className={FIELD} value={modeId} onChange={(event) => setMode(event.target.value)}>
          {REGISTRY.modes.map((entry) => (
            <option key={entry.id} value={entry.id} disabled={!entry.selectable}>{t(entry.titleKey)}</option>
          ))}
        </select>
      </label>
      {REGISTRY.modes.filter(({ selectable }) => !selectable).map((entry) => (
        <p key={entry.id} className="text-xs text-slate-400">{t(entry.titleKey)}: {t(entry.reasonKey)}</p>
      ))}
      <div aria-live="polite" className="rounded-md border border-slate-700 bg-slate-950/60 p-3 text-sm leading-relaxed text-slate-300">
        <p>{t(mode.narrative.bodyKey)}</p>
        <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-slate-400">
          {mode.narrative.caveatKeys.map((key) => <li key={key}>{t(key)}</li>)}
        </ul>
      </div>
      <label className="block space-y-1">
        <span className="block font-medium">{t('workspace.basemap')}</span>
        <select className={FIELD} value={basemap} onChange={(event) => setBasemap(event.target.value)}>
          {REGISTRY.basemaps.map(({ id, titleKey }) => <option key={id} value={id}>{t(titleKey)}</option>)}
        </select>
      </label>
      {mode.presets.length > 0 && (
        <div>
          <h3 className="mb-1 font-medium">{t('workspace.mode_presets')}</h3>
          <div className="flex flex-wrap gap-2">
            {mode.presets.map(({ id, labelKey }) => (
              <button className={BUTTON} key={id} type="button" onClick={() => applyPreset(id)}>{t(labelKey)}</button>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

function SavedControls() {
  const { t } = useWorkspaceMessages()
  const { saveView, applyView, removeView, savePreset, applyPreset, removePreset } = useWorkspaceActions()
  const views = useWorkspace(VIEWS)
  const presets = useWorkspace(PRESETS)
  const link = useWorkspace(LINK)
  const saving = useSavingStatus()
  const [name, setName] = useState('')
  const [feedback, setFeedback] = useState(null)
  const save = (kind) => {
    const id = kind === 'view' ? saveView(name.trim()) : savePreset(name.trim())
    setFeedback(id ? 'workspace.added' : 'workspace.save_error')
    if (id) setName('')
  }
  const choice = (kind, item) => {
    const restored = kind === 'view' ? applyView(item.id) : applyPreset(item.id)
    setFeedback(restored ? 'workspace.restored' : 'workspace.restore_error')
  }
  const remove = (kind, id) => {
    if (kind === 'view') removeView(id)
    else removePreset(id)
    setFeedback('workspace.removed')
  }
  const savingText = saving.reason ? t(`saving.${saving.reason}`) : saving.kind && t(`saving.${saving.kind}`)
  const list = (kind, items) => (
    <ul className="space-y-2">
      {items.map((item) => (
        <li key={item.id} className="flex items-center gap-2">
          <button type="button" className={BUTTON + ' flex-1 min-w-0 text-left break-all'} onClick={() => choice(kind, item)}>
            {item.name}
          </button>
          <button type="button" className={BUTTON} aria-label={t('workspace.remove_named', { name: item.name })} onClick={() => remove(kind, item.id)}>
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  )
  return (
    <section className="space-y-3 border-t border-slate-700 pt-4">
      <h3 className="font-medium">{t('panel.views')}</h3>
      {savingText && (
        <p role="status" className="rounded-md border border-slate-700 px-3 py-2 text-xs text-slate-300">{savingText}</p>
      )}
      <label className="block space-y-1">
        <span className="block font-medium">{t('workspace.name')}</span>
        <input className={FIELD} value={name} onChange={(event) => setName(event.target.value)} maxLength={80} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={BUTTON} disabled={!name.trim() || !link} onClick={() => save('view')}>{t('workspace.save_view')}</button>
        <button type="button" className={BUTTON} disabled={!name.trim()} onClick={() => save('preset')}>{t('workspace.save_preset')}</button>
      </div>
      {feedback && <p role="status" className="text-xs text-slate-300">{t(feedback)}</p>}
      {views.length ? list('view', views) : <p className="text-xs text-slate-400">{t('workspace.no_views')}</p>}
      <h3 className="font-medium">{t('workspace.saved_presets')}</h3>
      {presets.length ? list('preset', presets) : <p className="text-xs text-slate-400">{t('workspace.no_presets')}</p>}
      <label className="block space-y-1">
        <span className="block font-medium">{t('workspace.share')}</span>
        <input className={FIELD} value={link ?? ''} readOnly onFocus={(event) => event.target.select()} disabled={!link} />
        <span className="block text-xs text-slate-400">{t('workspace.share_scope')}</span>
      </label>
    </section>
  )
}

/** The dialog and the real non-modal overlay dock share one component per registered panel. */
export function WorkspacePanelContents({ panel, docked = false }) {
  if (panel === 'layers') return <LayerManager />
  if (panel === 'timeline') return <TimelinePanel />
  if (panel === 'analytics') return <AnalysisPanel />
  if (panel === 'tools') return <WatershedPanel docked={docked} />
  if (panel === 'sources') return <SourcePanel />
  if (panel === 'views') return <><ModeControls /><SavedControls /></>
  return null
}

function WorkspaceDialog() {
  const { t } = useWorkspaceMessages()
  const modeId = useWorkspace(MODE)
  const mode = REGISTRY.modeById[modeId]
  const area=useWorkspace(AREA)
  const [page, setPage] = useState('modes')
  const { openPanel, setMapOnly } = useWorkspaceActions()
  const panel = ({ modes: 'views', layers: 'layers', timeline: 'timeline', analysis: 'analytics', sources: 'sources', watershed: 'tools' })[page]
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <button type="button"
          data-gw-launcher
          aria-label={t('workspace.open')}
          title={area?.type==='watershed'?t('workspace.area_active',{name:area.name})+' · '+t('workspace.ws_filter_scope'):t(mode.titleKey)}
          className={BUTTON + ' flex ml-auto max-w-full items-center gap-2 overflow-hidden'}
        >
          <Compass className="h-5 w-5 shrink-0 text-sky-300" aria-hidden="true" />
          <span className="hidden truncate sm:inline">{t(mode.titleKey)}</span>
          {area?.type==='watershed' && <span className="text-xs text-sky-300" aria-hidden="true">HUC10</span>}
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[var(--fd-layer-modal)] bg-slate-950/50" />
        <Dialog.Content
          data-gw-menu
          className="fixed right-2 top-2 bottom-2 z-[var(--fd-layer-modal)] flex w-[calc(100%-1rem)] max-w-md flex-col rounded-xl border border-slate-600 bg-slate-900 text-slate-100 shadow-2xl"
        >
          <div className="flex shrink-0 items-start justify-between gap-2 border-b border-slate-700 p-3">
            <div className="min-w-0">
              <Dialog.Title className="font-semibold">{t('workspace.open')}</Dialog.Title>
              <Dialog.Description className="mt-1 text-xs text-slate-400">{t('workspace.description')}</Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" className={BUTTON} aria-label={t('workspace.close')}><X className="h-5 w-5" aria-hidden="true" /></button>
            </Dialog.Close>
          </div>
          <div className="grid grid-cols-2 shrink-0 gap-2 border-b border-slate-700 p-2">
            <button className={BUTTON + ' flex-1'} type="button" aria-pressed={page === 'modes'} onClick={() => setPage('modes')}>{t('workspace.modes_views')}</button>
            <button className={BUTTON + ' flex-1'} type="button" aria-pressed={page === 'layers'} onClick={() => setPage('layers')}>{t('workspace.layer_manager')}</button>
            <button className={BUTTON + ' flex-1'} type="button" aria-pressed={page === 'timeline'} onClick={() => setPage('timeline')}>{t('panel.timeline')}</button>
            <button className={BUTTON + ' flex-1'} type="button" aria-pressed={page === 'analysis'} onClick={() => setPage('analysis')}>{t('panel.analytics')}</button>
            <button className={BUTTON + ' flex-1'} type="button" aria-pressed={page === 'sources'} onClick={() => setPage('sources')}>{t('panel.sources')}</button>
            <button className={BUTTON + ' flex-1'} type="button" aria-pressed={page === 'watershed'} onClick={() => setPage('watershed')}>{t('workspace.ws_title')}</button>
            <Dialog.Close asChild>
              <button className={BUTTON + ' flex-1'} type="button" onClick={() => openPanel(panel)}>{t('workspace.dock_panel')}</button>
            </Dialog.Close>
            <Dialog.Close asChild>
              <button className={BUTTON + ' flex-1'} type="button" onClick={() => setMapOnly(true)}>{t('workspace.enter_map_only')}</button>
            </Dialog.Close>
          </div>
          <div className="min-h-0 overflow-y-auto space-y-4 p-4">
            <WorkspacePanelContents panel={panel} />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** A hidden or detached map never leaves a menu or focusable control in another route's document. */
export default function WorkspaceControls({ active }) {
  const slot = useShell(HEADER)
  return active && slot ? createPortal(<WorkspaceDialog />, slot) : null
}
