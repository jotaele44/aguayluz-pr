import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { NavLink } from 'react-router-dom'
import {
  LayoutDashboard, Map, Database, ShieldAlert, Droplets, Leaf, Landmark, Activity,
  ClipboardList, BarChart3, ScrollText, SlidersHorizontal, Settings, X,
} from 'lucide-react'
import { SIDEBAR_ID, SIDEBAR_OPACITY, useSidebar } from '@/contexts/SidebarContext'
import { cn } from '@/lib/utils'
import brandMark from "@/assets/icon-64.png?inline";

// Tabs -> rows -> sub-links. Every routed page appears exactly once.
const NAV_GROUPS = [
  {
    id: 'monitor',
    label: 'Monitor',
    items: [
      { to: '/', end: true, icon: LayoutDashboard, label: 'Overview',
        desc: 'Current status across power, water, wastewater and telecom.' },
      { to: '/grid-status', icon: BarChart3, label: 'Electric Grid',
        desc: 'Source-backed electricity status and explicit coverage gaps.' },
      { to: '/map', icon: Map, label: 'Map',
        desc: 'Assets and hazard overlays across Puerto Rico.' },
      { to: '/alerts', icon: ShieldAlert, label: 'Alerts',
        desc: 'Active alerts, service outages and monitoring signals.',
        links: [
          { to: '/outages', label: 'Outages' },
          { to: '/monitoring', label: 'Monitoring' },
        ] },
    ],
  },
  {
    id: 'data',
    label: 'Data',
    items: [
      { to: '/assets', icon: Database, label: 'Assets',
        desc: 'Infrastructure registry with filters and detail.' },
      { to: '/water-disruption', icon: Droplets, label: 'Water & Weather',
        desc: 'Water service validation, National Weather Service hydromet, drought operations, aquifer condition bands, USGS water-use estimates and the reconciled inventory of aquifers and wells.',
        links: [
          { to: '/hydromet', label: 'NWS Hydromet' },
          { to: '/drought', label: 'Drought Operations' },
          // Staged preview (ionosphere-preview capability): listed only when the flag is on.
          ...(import.meta.env.VITE_IONOSPHERE_PREVIEW === '1' ? [{ to: '/ionosphere', label: 'Space weather / Clima espacial' }] : []),
          { to: '/aquifer-bands', label: 'Aquifer Bands' },
          { to: '/water-use', label: 'Water Use' },
          { to: '/hydro-inventory', label: 'Hydro Inventory' },
          { to: '/hydro-intelligence', label: 'Hydro Intelligence' },
        ] },
      { to: '/electricity', icon: Activity, label: 'Electricity Intelligence',
        desc: 'Audit-only electricity source evidence: candidate reviews, monthly acquisition jobs, the plant and generator registry, and the infrastructure obsolescence ledger.',
        links: [{ to: '/pr-iom', label: 'Infrastructure Obsolescence' }] },
      { to: '/environmental-exposure', icon: Leaf, label: 'Environment',
        desc: 'Exposure graph and environmental sources.',
        links: [{ to: '/cave-karst', label: 'Cave & Karst' }] },
      { to: '/regulatory', end: true, icon: Landmark, label: 'Regulatory',
        desc: 'Regulatory records and compliance context.',
        links: [{ to: '/regulatory/review', label: 'Regulatory Review' }] },
    ],
  },
  {
    id: 'tools',
    label: 'Tools',
    items: [
      { to: '/review', icon: ClipboardList, label: 'Review Queue',
        desc: 'Accept, reject or skip records awaiting review.' },
      { to: '/analytics', icon: BarChart3, label: 'Analytics',
        desc: 'Trends and summaries across sectors.' },
      { to: '/source-intelligence', icon: Database, label: 'Source Intelligence',
        desc: 'Source coverage, health, provenance and certification gaps.' },
      { to: '/logs', icon: ScrollText, label: 'Live Logs',
        desc: 'Streaming backend and ingest logs.' },
      { to: '/system', icon: SlidersHorizontal, label: 'System & Tools',
        desc: 'Integrations, exports and notifications.' },
    ],
  },
]

// The first three entries are drawn large, like the reference sidebar.
const PRIMARY_COUNT = 3

function Row({ item, index, onNavigate }) {
  const { to, end, icon: Icon, label, links = [] } = item
  const primary = index < PRIMARY_COUNT
  return (
    <li className="glass-row py-0.5" style={{ '--row-index': index }}>
      <NavLink
        to={to}
        end={end}
        onClick={onNavigate}
        className={({ isActive }) => cn(
          'flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 font-semibold',
          primary ? 'text-xl' : 'text-sm',
          isActive
            ? 'bg-sky-500/20 text-sky-300'
            : 'text-slate-200 hover:bg-slate-700/50 hover:text-white',
        )}
      >
        <Icon className={cn('shrink-0', primary ? 'h-6 w-6' : 'h-4 w-4')} />
        <span className="truncate">{label}</span>
      </NavLink>
      {links.length > 0 && (
        <ul className="ml-9 space-y-0.5">
          {links.map(link => (
            <li key={link.to}>
              <NavLink
                to={link.to}
                end
                onClick={onNavigate}
                className={({ isActive }) => cn(
                  'flex min-h-11 items-center rounded-lg px-3 text-sm',
                  isActive
                    ? 'bg-sky-500/20 font-semibold text-sky-300'
                    : 'text-slate-300 hover:bg-slate-700/50 hover:text-white',
                )}
              >
                {link.label}
              </NavLink>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

// The settings pill: a small popover with the sidebar opacity slider.
function SettingsPill() {
  const { open: panelOpen, opacity, setOpacity, resetOpacity } = useSidebar()
  const [open, setOpen] = useState(false)
  // Closing the panel closes this with it, or it would be back at the next opening.
  useEffect(() => { if (!panelOpen) setOpen(false) }, [panelOpen])
  const panelId = useId()
  const rootRef = useRef(null)
  const buttonRef = useRef(null)
  const percent = Math.round(opacity * 100)

  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
      buttonRef.current?.focus()
    }
    const onPointer = (e) => { if (!rootRef.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [open])

  return (
    <div className="relative" ref={rootRef}>
      {open && (
        // Marked as an open menu: on the map Escape closes it before anything else (gis-workspace/shell.js).
        <div
          id={panelId}
          data-gw-menu=""
          role="group"
          aria-label="Sidebar settings"
          className="absolute bottom-[calc(100%+0.6rem)] right-0 grid w-64 gap-2 rounded-2xl border border-slate-600/40 bg-slate-900/95 p-4 text-sm text-slate-200 shadow-2xl backdrop-blur-xl"
        >
          <div className="flex items-baseline justify-between">
            <label htmlFor={`${panelId}-opacity`} className="font-semibold">Sidebar opacity</label>
            <output htmlFor={`${panelId}-opacity`} className="tabular-nums text-slate-400">{percent}%</output>
          </div>
          <input
            id={`${panelId}-opacity`}
            type="range"
            min={SIDEBAR_OPACITY.min * 100}
            max={SIDEBAR_OPACITY.max * 100}
            step={1}
            value={percent}
            aria-valuetext={`${percent}%`}
            onChange={(e) => setOpacity(Number(e.target.value) / 100)}
            className="h-11 w-full accent-sky-400"
          />
          <button
            type="button"
            onClick={resetOpacity}
            className="min-h-11 justify-self-start rounded-full border border-slate-600 px-4 text-slate-200 hover:bg-slate-700/60"
          >
            Reset
          </button>
        </div>
      )}
      <div className="glass-pill">
        <button
          type="button"
          ref={buttonRef}
          aria-label="Sidebar settings"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={() => setOpen(v => !v)}
        >
          <Settings className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

export default function Sidebar() {
  const { open, mobile, instant, asked, onMap, setOpen, opacity } = useSidebar()
  const closeRef = useRef(null)
  const panelRef = useRef(null)
  const wasOpen = useRef(open)
  const hadFocus = useRef(false)
  const touchStart = useRef(null)
  const close = () => setOpen(false)
  // On a phone and on the map the panel lies over the button that opened it, so it has one of its own.
  const overToggle = mobile || onMap
  // Choosing a destination closes the overlay on a phone; the desktop panel stays.
  const onNavigate = mobile ? close : undefined

  // Esc closes the overlay of a phone.
  useEffect(() => {
    if (!open || !mobile) return undefined
    const onKey = (e) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, mobile, setOpen])

  // A person who opens the panel over its own button goes on in the panel, and is back at the button
  // when it closes. When the window, the map or another page closed it, the focus moves only if it
  // was inside: whoever is typing somewhere else keeps typing. A window that narrows to a phone also
  // gives it a place when nothing has it.
  //
  // Where the focus was is read at once, because the browser soon takes it out of a hidden panel. It
  // moves a little later, when an open sheet that the panel has just closed no longer holds it.
  useLayoutEffect(() => {
    hadFocus.current = panelRef.current?.contains(document.activeElement) ?? false
  }, [open])
  useEffect(() => {
    if (wasOpen.current === open) return
    wasOpen.current = open
    if (open) {
      if (overToggle && asked) closeRef.current?.focus()
      return
    }
    const focused = document.activeElement
    const nowhere = !focused || focused === document.body
    if (hadFocus.current || (overToggle && asked) || (mobile && nowhere)) document.querySelector('[data-sidebar-toggle]')?.focus()
  }, [open, mobile, overToggle, asked])

  let index = 0
  return (
    <aside
      ref={panelRef}
      id={SIDEBAR_ID}
      className="glass-sidebar"
      data-open={open ? 'true' : 'false'}
      data-instant={instant ? 'true' : undefined}
      aria-label="Navigation"
      aria-hidden={open ? undefined : true}
      inert={!open}
      style={{ '--fd-sidebar-opacity': opacity }}
      // A drag that starts on the opacity slider (or another field) adjusts it; it never dismisses.
      onTouchStart={(e) => { touchStart.current = e.target.closest?.('input, select, textarea, [role="slider"]') ? null : e.touches[0].clientX }}
      onTouchEnd={(e) => {
        if (mobile && touchStart.current !== null && touchStart.current - e.changedTouches[0].clientX >= 60) close()
        touchStart.current = null
      }}
    >
      <div className="flex h-14 shrink-0 items-center gap-2.5 px-4">
        <img src={brandMark} alt="" aria-hidden="true" className="h-7 w-7 shrink-0 rounded-md" />
        <div className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-slate-100">AguaYLuz-PR</span>
          <span className="block font-mono text-[10px] uppercase tracking-wider text-slate-400">PR Monitor</span>
        </div>
        {overToggle && (
          <button
            type="button"
            ref={closeRef}
            onClick={close}
            aria-label="Close navigation"
            className="flex h-11 w-11 items-center justify-center rounded-full text-slate-200 hover:bg-slate-700/60"
          >
            <X className="h-6 w-6" />
          </button>
        )}
      </div>
      <div className="glass-sidebar__scroll">
        <nav aria-label="Main" className="space-y-3 px-2 py-1">
          {NAV_GROUPS.map(g => (
            <section key={g.id}>
              <h2 className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wider text-slate-400">{g.label}</h2>
              <ul>{g.items.map(item => <Row key={item.to} item={item} index={index++} onNavigate={onNavigate} />)}</ul>
            </section>
          ))}
        </nav>
      </div>
      <div className="glass-sidebar__dock">
        <SettingsPill />
      </div>
    </aside>
  )
}
