// Real non-modal workspace panels. The store owns panel positions and sizes; room.js owns the
// geometry decision. Only the measured workspace frame is used, never a second map or shell.
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { House, ArrowLeft } from 'lucide-react'
import { useMapApi } from '../data/WorkspaceData'
import { useSidebar } from '../../../contexts/SidebarContext'
import { useWorkspaceMessages } from '../messages'
import { REGISTRY } from '../registry'
import { useWorkspace, useWorkspaceActions, useWorkspaceStore } from '../state/WorkspaceProvider'
import { WorkspacePanelContents } from './WorkspaceControls'
import { OverlayPanel, OverlayToggle, NO_INSETS, overlayToggleId, overlayPanelId } from './overlayParts'
import { ROOM, dockLimits, fitRoom } from './room'

const SIDES = ['left', 'right', 'bottom']
const SUPPORTED = new Set(['layers', 'timeline', 'analytics', 'views', 'sources', 'tools'])
const PANELS = REGISTRY.panels.filter(({ id }) => SUPPORTED.has(id))
const DOCKS = (state) => state.docks
const PANELS_STATE = (state) => state.panels
const BUTTON = 'min-h-11 min-w-11 rounded-md border border-slate-600 bg-slate-950 px-2 py-2 text-xs text-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400'

export function hasWorkspaceDocks(docks) {
  return SIDES.some((side) => SUPPORTED.has(docks[side].open))
}

const supportedDocks = (docks) => Object.fromEntries(SIDES.map((side) => [
  side, { ...docks[side], open: SUPPORTED.has(docks[side].open) ? docks[side].open : null },
]))
const ZERO = Object.freeze({ width: 0, height: 0, sidebar: 0 })
const sameBox = (a, b) => a.width === b.width && a.height === b.height && a.sidebar === b.sidebar

function useRoomBox(frameRef, active) {
  const [box, setBox] = useState(ZERO)
  useLayoutEffect(() => {
    if (!active || !frameRef.current) return undefined
    const frame = frameRef.current
    const update = () => {
      const rect = frame.getBoundingClientRect()
      const next = rect.width && rect.height ? {
        width: window.innerWidth, height: rect.height, sidebar: Math.max(0, rect.left),
      } : ZERO
      setBox((before) => sameBox(before, next) ? before : next)
    }
    update()
    window.addEventListener('resize', update)
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null
    observer?.observe(frame)
    return () => { window.removeEventListener('resize', update); observer?.disconnect() }
  }, [frameRef, active])
  return box
}

function useLatestOpen(docks, sidebar) {
  const [previous, setPrevious] = useState({ docks, sidebar, recent: [], opening: null })
  if (previous.docks !== docks || previous.sidebar !== sidebar) {
    const opened = SIDES.filter((side) => docks[side].open && docks[side].open !== previous.docks[side].open)
    const recent = [...opened, ...previous.recent.filter((side) => !opened.includes(side))]
    const opening = sidebar && !previous.sidebar ? 'sidebar' : opened[0] ?? (sidebar && previous.opening === 'sidebar' ? 'sidebar' : null)
    const next = { docks, sidebar, recent, opening }
    setPrevious(next)
    return next
  }
  return previous
}

function DockResize({ side, size, limits, onResize }) {
  const { t } = useWorkspaceMessages()
  const drag = useRef(null)
  const horizontal = side === 'bottom'
  const positive = side === 'left'
  const direction = positive ? 1 : -1
  const clamp = (value) => Math.min(limits.max, Math.max(limits.min, value))
  const change = (value) => onResize(clamp(value))
  const coordinate = (event) => horizontal ? event.clientY : event.clientX
  const style = horizontal
    ? { top: -22, left: 0, right: 0, height: 44, cursor: 'row-resize' }
    : { [positive ? 'right' : 'left']: -22, top: 0, bottom: 0, width: 44, cursor: 'col-resize' }
  const onKeyDown = (event) => {
    const key = event.key
    const movement = horizontal
      ? { ArrowUp: 1, ArrowDown: -1 }
      : positive ? { ArrowRight: 1, ArrowLeft: -1 } : { ArrowLeft: 1, ArrowRight: -1 }
    if (key === 'Home' || key === 'End' || Object.hasOwn(movement, key)) {
      event.preventDefault()
      change(key === 'Home' ? limits.min : key === 'End' ? limits.max : size + movement[key] * ROOM.step)
    }
  }
  return (
    <div
      role="separator" aria-label={t(`workspace.resize_${side}`)} aria-orientation={horizontal ? 'horizontal' : 'vertical'}
      aria-valuemin={limits.min} aria-valuemax={limits.max} aria-valuenow={size} tabIndex={0}
      className="absolute z-[var(--fd-layer-overlay)] pointer-events-auto flex items-center justify-center touch-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400"
      style={style}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        drag.current = { start: coordinate(event), size }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={(event) => {
        if (drag.current) change(drag.current.size + (coordinate(event) - drag.current.start) * direction)
      }}
      onLostPointerCapture={() => { drag.current = null }}
      onPointerUp={() => { drag.current = null }}
      onPointerCancel={() => { drag.current = null }}
    >
      <span aria-hidden="true" className={horizontal ? 'h-1 w-10 rounded bg-slate-500' : 'h-10 w-1 rounded bg-slate-500'} />
    </div>
  )
}

function dockStyle(side, room, mobile) {
  const { gap, rail } = ROOM
  if (mobile) return { left: gap, right: gap, bottom: rail + gap, height: Math.max(0, room.sheet.height - gap), width: 'auto' }
  if (side === 'left') return { left: rail + gap * 2, top: gap, bottom: gap, width: room.docks.left.size }
  if (side === 'right') return { right: gap, top: gap, bottom: gap, width: room.docks.right.size }
  return {
    bottom: gap, height: room.docks.bottom.size, width: 'auto',
    left: rail + gap * 2 + (room.docks.left.open ? room.docks.left.size + gap : 0),
    right: gap + (room.docks.right.open ? room.docks.right.size + gap : 0),
  }
}

export default function WorkspaceDocks({ active, frameRef, onInsets }) {
  const { t } = useWorkspaceMessages()
  const api = useMapApi()
  const storedDocks = useWorkspace(DOCKS)
  const panelState = useWorkspace(PANELS_STATE)
  const actions = useWorkspaceActions()
  const store = useWorkspaceStore()
  const sidebar = useSidebar()
  const any = hasWorkspaceDocks(storedDocks)
  const box = useRoomBox(frameRef, active && any)
  const latest = useLatestOpen(storedDocks, sidebar.open)
  const docks = supportedDocks(storedDocks)
  const mobile = box.width < ROOM.phone
  const ready = active && any && box.width > 0 && box.height > 0
  const room = ready ? fitRoom({
    ...box, sidebar: sidebar.open && !mobile ? box.sidebar : 0, docks,
    opening: sidebar.open && mobile ? 'sidebar' : latest.opening, recent: latest.recent,
  }) : null
  // Sidebar overlap is already measured by MapView's frame. Only report additional overlay edges.
  const insets = room ? { ...room.insets, left: Math.max(0, room.insets.left - box.sidebar) } : NO_INSETS
  const closePanel = useCallback((id) => {
    actions.closePanel(id)
    // Last-close removes the rail; return focus to the permanent header launcher in that case.
    requestAnimationFrame(() => {
      const rail = document.getElementById(overlayToggleId(id))
      if (rail) rail.focus()
      else document.querySelector('[data-gw-launcher]')?.focus()
    })
  }, [actions])

  useLayoutEffect(() => {
    onInsets(insets)
  }, [insets.top, insets.right, insets.bottom, insets.left, onInsets]) // edge values only; the calculation is pure
  // The docks when the room was last fitted, and the person's last change of them then. A change of anything else, made
  // while no dock was open, says nothing about who opened the docks that come next.
  const fitted = useRef({ docks: storedDocks, revision: store.getRevision('docks') })
  useLayoutEffect(() => {
    if (!room) return
    // The room rule closes a dock for the dock that a person has just opened, or by itself: the window changed, the
    // navigation took the room, or what is stored came back into a smaller window. Only the first follows from a change
    // of the person. The others are not saved, and they do not take the link of the page from the address.
    const byPerson = fitted.current.docks !== storedDocks && fitted.current.revision !== store.getRevision('docks')
    for (const closed of room.close) {
      if (closed === 'sidebar') {
        // Only the side docks consume width. Reopening navigation must close
        // the side overlay that borrowed the room, not a newer bottom dock.
        const kept = latest.recent.find((side) => side !== 'bottom' && room.docks[side]?.open)
          ?? ['left', 'right'].find((side) => room.docks[side]?.open)
        if (kept) sidebar.yieldSidebar(() => actions.closePanel(room.docks[kept].open))
      } else if (storedDocks[closed].open) {
        const id = storedDocks[closed].open
        const panel = document.getElementById(overlayPanelId(id))
        const shut = () => (panel?.contains(document.activeElement) ? closePanel(id) : actions.closePanel(id))
        if (byPerson) shut()
        else store.quietly(shut)
      }
    }
    fitted.current = { docks: store.getState().docks, revision: store.getRevision('docks') }
  }, [room, latest.recent, sidebar, storedDocks, actions, store, closePanel])

  if (!room) return null
  const railStyle = mobile
    ? { bottom: 0, left: ROOM.gap, right: ROOM.gap, height: ROOM.rail }
    : { top: ROOM.gap, left: ROOM.gap, width: ROOM.rail }
  return (
    <>
      <nav aria-label={t('workspace.dock_rail')} style={railStyle}
        className={`pointer-events-auto absolute z-[var(--fd-layer-overlay)] flex gap-1 ${mobile ? 'items-center overflow-x-auto' : 'flex-col max-h-[calc(100%-24px)] overflow-y-auto'}`}>
        <button type="button" className={BUTTON + ' shrink-0'} aria-label={t('workspace.map_home')} title={t('workspace.map_home')} disabled={!api}
          onClick={() => api.home()}><House className="h-4 w-4 mx-auto" aria-hidden="true" /></button>
        <button type="button" className={BUTTON + ' shrink-0'} aria-label={t('workspace.map_back')} title={t('workspace.map_back')} disabled={!api?.canBack}
          onClick={() => api.back()}><ArrowLeft className="h-4 w-4 mx-auto" aria-hidden="true" /></button>
        {PANELS.map(({ id, icon, titleKey }) => {
          const shown = SIDES.some((side) => room.docks[side].open === id)
          return <OverlayToggle key={id} id={id} icon={icon} label={t(titleKey)} open={shown} compact
            onToggle={() => shown ? closePanel(id) : actions.openPanel(id)} />
        })}
      </nav>
      {PANELS.filter(({ id }) => !SIDES.some((side) => room.docks[side].open === id)).map(({ id, titleKey }) => (
        <OverlayPanel key={id} id={id} title={t(titleKey)} open={false} keepMounted={false} />
      ))}
      {SIDES.map((side) => {
        const dock = room.docks[side]
        if (!dock.open || (mobile && room.sheet?.dock !== side)) return null
        const id = dock.open
        const panel = PANELS.find((entry) => entry.id === id)
        const style = dockStyle(side, room, mobile)
        const limits = dockLimits(side, { ...box, sidebar: sidebar.open ? box.sidebar : 0, docks: room.docks })
        return (
          <div key={id} className="absolute pointer-events-none" style={style}>
            <OverlayPanel id={id} title={t(panel.titleKey)} open onClose={() => closePanel(id)} closeLabel={t('workspace.close_dock', { name: t(panel.titleKey) })}
              keepMounted={false}
              style={{ inset: 0, width: '100%', height: '100%', maxHeight: '100%' }}
              className="pointer-events-auto" bodyClassName="p-3">
              {!mobile && <label className="flex items-center gap-2 mb-3 text-xs">
                <span>{t('workspace.move_panel')}</span>
                <select className={BUTTON + ' flex-1'} value={panelState[id].dock} onChange={(event) => actions.movePanel(id, event.target.value)}>
                  {SIDES.map((dockId) => <option key={dockId} value={dockId}>{t(`dock.${dockId}`)}</option>)}
                </select>
              </label>}
              <WorkspacePanelContents panel={id} docked />
            </OverlayPanel>
            {!mobile && <DockResize side={side} size={dock.size} limits={limits} onResize={(size) => actions.resizeDock(side, size)} />}
          </div>
        )
      })}
    </>
  )
}
