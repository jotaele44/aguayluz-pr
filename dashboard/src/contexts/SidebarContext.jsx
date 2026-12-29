import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useMatch } from 'react-router-dom'
import { useShell } from '@/components/gis-workspace/shell'
import { useIsMobile } from '@/hooks/use-mobile'

// Glass sidebar state (federation GUI standard section 4.1, thehub-pr).
// Below 768px the panel is a full-screen overlay that always starts closed.
// From 768px it is a floating panel, open by default. The desktop choice and
// the panel opacity are remembered under `fd-sidebar:aguayluz-pr`.
//
// On the map the panel lies over the page instead of pushing it, and two things can close
// it there for a while: a map panel that needs the room (`yieldSidebar`) and "map only".
// Neither is the person's choice for the other pages, so neither is remembered.
const STORAGE_KEY = 'fd-sidebar:aguayluz-pr'
export const SIDEBAR_ID = 'ayl-sidebar'
export const SIDEBAR_OPACITY = Object.freeze({ min: 0.35, max: 1, default: 0.72 })

export function clampOpacity(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return SIDEBAR_OPACITY.default
  return Math.min(SIDEBAR_OPACITY.max, Math.max(SIDEBAR_OPACITY.min, Math.round(n * 100) / 100))
}

function readStored() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null')
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

const noop = () => {}
// `open`: the panel is shown now, whatever the remembered choice is.
// `covered`: the panel covers the whole screen (a phone), so nothing else may take focus.
// `instant`: the layout was just swapped (the breakpoint, or a change between the map and
// another page), not by a person, so nothing slides.
// `asked`: a person opened or closed the panel last, not the window, the page or the map.
// `onMap`: the map view is the page being shown. `mapOnly`: it hides everything but the map.
// `yielded`: the panel is closed because something on the map needed its room.
const SidebarCtx = createContext({
  open: false, mobile: false, covered: false, instant: false, asked: false, onMap: false, mapOnly: false, yielded: false,
  setOpen: noop, toggle: noop, yieldSidebar: noop,
  opacity: SIDEBAR_OPACITY.default, setOpacity: noop, resetOpacity: noop,
})

export const useSidebar = () => useContext(SidebarCtx)

export function SidebarProvider({ children }) {
  const mobile = useIsMobile()
  const onMap = Boolean(useMatch('/map'))
  // Only the map view can be reduced to the map: every other page keeps its header.
  const mapOnly = useShell((shell) => shell.mapOnly) && onMap
  const [stored] = useState(readStored)
  // `yielded` holds what closes the overlay that took the room, or null.
  const [desktop, setDesktop] = useState({ open: typeof stored.desktopOpen === 'boolean' ? stored.desktopOpen : true, yielded: null })
  const [mobileOpen, setMobileOpen] = useState(false)
  const [opacity, setOpacityState] = useState(() => clampOpacity(stored.opacity ?? SIDEBAR_OPACITY.default))
  const [instant, setInstant] = useState(false)
  const [asked, setAsked] = useState(false)

  // Crossing the breakpoint swaps the layout at once and never carries an open overlay along.
  // So does a change between the map and another page on a wide screen; on a phone the panel is
  // sliding away then, because the person has just chosen the page in it. `instant` holds until
  // the panel is used again.
  const [last, setLast] = useState({ mobile, onMap, mapOnly })
  if (last.mobile !== mobile || last.onMap !== onMap || last.mapOnly !== mapOnly) {
    setLast({ mobile, onMap, mapOnly })
    setAsked(false)
    if (last.mobile !== mobile) setMobileOpen(false)
    if (last.mobile !== mobile || (last.onMap !== onMap && !mobile)) setInstant(true)
    if (!onMap) setDesktop((now) => (now.yielded ? { ...now, yielded: null } : now))
  }
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ desktopOpen: desktop.open, opacity }))
    } catch {
      // Private mode or a full quota: the preference is simply not remembered.
    }
  }, [desktop.open, opacity])

  const yielded = desktop.yielded !== null
  const open = !mapOnly && (mobile ? mobileOpen : desktop.open && !yielded)
  const setOpen = useCallback((next) => {
    const wanted = (shown) => (typeof next === 'function' ? next(shown) : Boolean(next))
    setInstant(false)
    setAsked(true)
    if (mobile) setMobileOpen(wanted)
    else {
      setDesktop((now) => {
        const shown = now.open && !now.yielded
        return wanted(shown) === shown ? now : { open: !shown, yielded: null }
      })
    }
  }, [mobile])
  const toggle = useCallback(() => setOpen((value) => !value), [setOpen])
  // On a phone the panel covers the whole screen: it takes no room from anything on the map.
  const yieldSidebar = useCallback((closeOverlay) => {
    if (mobile) return
    setInstant(false)
    setAsked(false)
    setDesktop((now) => (now.open && !now.yielded ? { ...now, yielded: closeOverlay ?? noop } : now))
  }, [mobile])
  const setOpacity = useCallback((value) => setOpacityState(clampOpacity(value)), [])
  const resetOpacity = useCallback(() => setOpacityState(SIDEBAR_OPACITY.default), [])

  // A person who brings the panel back takes the room back, so what needed it closes. Leaving
  // the map brings the panel back too, and closes nothing.
  const closeOverlay = useRef(null)
  useLayoutEffect(() => {
    const close = closeOverlay.current
    closeOverlay.current = desktop.yielded
    if (close && !desktop.yielded && asked) close()
  }, [desktop.yielded, asked])

  // Ctrl/Cmd+\ shows and hides the panel from anywhere, except where only the map is shown.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === '\\' && (e.ctrlKey || e.metaKey) && !e.altKey) {
        e.preventDefault()
        if (!e.repeat && !mapOnly) toggle()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggle, mapOnly])

  const value = useMemo(
    () => ({
      open, mobile, covered: mobile && open, instant, asked, onMap, mapOnly, yielded,
      setOpen, toggle, yieldSidebar, opacity, setOpacity, resetOpacity,
    }),
    [open, mobile, instant, asked, onMap, mapOnly, yielded, setOpen, toggle, yieldSidebar, opacity, setOpacity, resetOpacity],
  )
  return <SidebarCtx.Provider value={value}>{children}</SidebarCtx.Provider>
}
