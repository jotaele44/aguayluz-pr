import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useIsMobile } from '@/hooks/use-mobile'

// Glass sidebar state (federation GUI standard section 4.1, thehub-pr).
// Below 768px the panel is a full-screen overlay that always starts closed.
// From 768px it is a floating panel, open by default. The desktop choice and
// the panel opacity are remembered under `fd-sidebar:aguayluz-pr`.
const STORAGE_KEY = 'fd-sidebar:aguayluz-pr'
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
// `covered`: the panel covers the whole screen (a phone), so nothing else may take focus.
// `instant`: the layout was just swapped by crossing the breakpoint, not by a person.
const SidebarCtx = createContext({
  open: false, mobile: false, covered: false, instant: false, setOpen: noop, toggle: noop,
  opacity: SIDEBAR_OPACITY.default, setOpacity: noop, resetOpacity: noop,
})

export const useSidebar = () => useContext(SidebarCtx)

export function SidebarProvider({ children }) {
  const mobile = useIsMobile()
  const [stored] = useState(readStored)
  const [desktopOpen, setDesktopOpen] = useState(typeof stored.desktopOpen === 'boolean' ? stored.desktopOpen : true)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [opacity, setOpacityState] = useState(() => clampOpacity(stored.opacity ?? SIDEBAR_OPACITY.default))

  // Crossing the breakpoint swaps the layout at once and never carries an open
  // overlay along. `instant` holds from then until a person uses the panel again.
  const [lastMobile, setLastMobile] = useState(mobile)
  const [instant, setInstant] = useState(false)
  if (lastMobile !== mobile) {
    setLastMobile(mobile)
    setInstant(true)
    setMobileOpen(false)
  }
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ desktopOpen, opacity }))
    } catch {
      // Private mode or a full quota: the preference is simply not remembered.
    }
  }, [desktopOpen, opacity])

  const open = mobile ? mobileOpen : desktopOpen
  const setOpen = useCallback((next) => {
    const apply = (value) => (typeof next === 'function' ? next(value) : Boolean(next))
    setInstant(false)
    if (mobile) setMobileOpen(apply)
    else setDesktopOpen(apply)
  }, [mobile])
  const toggle = useCallback(() => setOpen((value) => !value), [setOpen])
  const setOpacity = useCallback((value) => setOpacityState(clampOpacity(value)), [])
  const resetOpacity = useCallback(() => setOpacityState(SIDEBAR_OPACITY.default), [])

  // Ctrl/Cmd+\ shows and hides the panel from anywhere.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === '\\' && (e.ctrlKey || e.metaKey) && !e.altKey) {
        e.preventDefault()
        if (!e.repeat) toggle()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggle])

  const value = useMemo(
    () => ({ open, mobile, covered: mobile && open, instant, setOpen, toggle, opacity, setOpacity, resetOpacity }),
    [open, mobile, instant, setOpen, toggle, opacity, setOpacity, resetOpacity],
  )
  return <SidebarCtx.Provider value={value}>{children}</SidebarCtx.Provider>
}
