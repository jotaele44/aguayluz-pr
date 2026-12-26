// A map context menu is ephemeral: it uses the existing hit results and store actions,
// never persists pointer coordinates or fetches a second record. Body portal avoids clipping.
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { REGISTRY } from '../registry'
import { useWorkspaceMessages } from '../messages'

const BUTTON = 'flex w-full min-h-11 items-center rounded-md px-3 py-2 text-left text-sm text-slate-200 hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50'
const GAP = 8
const MAX_WIDTH = 320
const bounds = (point) => ({
  left: Math.max(GAP, Math.min(window.innerWidth - Math.min(MAX_WIDTH, window.innerWidth - GAP * 2) - GAP, point[0])),
  top: Math.max(GAP, Math.min(window.innerHeight - GAP * 2, point[1])),
})
const recordName = (hit) => {
  const preferred = hit.properties?.[REGISTRY.layerById[hit.layerId]?.titleField]
  return typeof preferred === 'string' || typeof preferred === 'number' ? String(preferred) : hit.recordId ?? hit.featureId ?? ''
}

export default function MapContextMenu({ menu, onClose, onPick, onFilterArea, onClearArea, onClearSelection, onHome, onMapOnly, hasArea, hasSelection }) {
  const { t } = useWorkspaceMessages()
  const panel = useRef(null)
  const [position, setPosition] = useState(() => bounds(menu.point))
  const municipio = menu.hits.find((hit) => hit.recordType === 'municipio' && hit.recordId && typeof hit.properties?.name === 'string')
  useLayoutEffect(() => {
    const node = panel.current
    const place = () => {
      const xy = bounds(menu.point)
      const fitted = { left: xy.left, top: Math.max(GAP, Math.min(xy.top, window.innerHeight - node.offsetHeight - GAP)) }
      setPosition((old) => old.left === fitted.left && old.top === fitted.top ? old : fitted)
    }
    const clickAway = (event) => { if (!node.contains(event.target)) onClose(false) }
    // A touch release can move focus back to the canvas/body. Escape still belongs to
    // this open context menu, independently of where focus ended up.
    const escape = (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault(); event.stopPropagation(); onClose(true)
    }
    place()
    node.querySelector('[role="menuitem"]:not(:disabled)')?.focus()
    window.addEventListener('resize', place)
    document.addEventListener('pointerdown', clickAway, true)
    document.addEventListener('keydown', escape, true)
    return () => {
      window.removeEventListener('resize', place)
      document.removeEventListener('pointerdown', clickAway, true)
      document.removeEventListener('keydown', escape, true)
    }
  }, [menu, onClose])
  const finish = (action) => { onClose(true); action() }
  const item = (title, action, disabled = false) => (
    <button type="button" role="menuitem" tabIndex={-1} className={BUTTON} disabled={disabled} onClick={() => finish(action)}>{title}</button>
  )
  return createPortal(
    <div ref={panel} role="menu" data-gw-menu aria-label={t('workspace.map_menu')}
      className="fixed z-[var(--fd-layer-modal)] max-h-[calc(100%-16px)] w-[min(320px,calc(100%-16px))] overflow-y-auto rounded-xl border border-slate-600 bg-slate-900 p-2 shadow-2xl"
      style={position}
      onKeyDown={(event) => {
        if (event.key === 'Escape' || event.key === 'Tab') {
          event.preventDefault(); event.stopPropagation(); onClose(true); return
        }
        const controls = Array.from(panel.current.querySelectorAll('[role="menuitem"]:not(:disabled)'))
        const current = controls.indexOf(document.activeElement)
        const moves = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: controls.length - 1 }
        if (Object.hasOwn(moves, event.key) && controls.length) {
          event.preventDefault(); event.stopPropagation()
          controls[(moves[event.key] + controls.length) % controls.length]?.focus()
        }
      }}
    >
      <h2 className="px-3 pb-2 pt-1 text-xs font-semibold text-slate-400">{t('workspace.map_menu')}</h2>
      {menu.hits.map((hit, i) => (
        <button key={`${hit.layerId}:${hit.featureId}:${i}`} type="button" role="menuitem" tabIndex={-1} className={BUTTON + ' flex-col items-start'}
          onClick={() => finish(() => onPick(hit))}>
          <span>{recordName(hit) || t('workspace.identity_unresolved')}</span>
          <span className="text-xs text-slate-400">{t(REGISTRY.layerById[hit.layerId].titleKey)}</span>
        </button>
      ))}
      {municipio && <>
        {item(t('workspace.filter_municipio', { name: municipio.properties.name }), () => onFilterArea(municipio))}
        <p className="px-3 py-2 text-xs text-slate-400">{t('workspace.municipio_scope')}</p>
      </>}
      <div className="mt-1 border-t border-slate-700 pt-1">
        <button type="button" role="menuitem" tabIndex={-1} className={BUTTON} onClick={() => onClose(true)}>{t('workspace.close_map_menu')}</button>
        {item(t('workspace.clear_area'), onClearArea, !hasArea)}
        {item(t('workspace.clear_selection'), onClearSelection, !hasSelection)}
        {item(t('workspace.map_home'), onHome)}
        {item(t('workspace.enter_map_only'), onMapOnly)}
      </div>
    </div>, document.body,
  )
}
