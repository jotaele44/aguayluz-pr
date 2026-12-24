import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_INSETS } from '@/components/gis-workspace/frame/overlayParts'
import { setShell } from '@/components/gis-workspace/shell'
import { SidebarProvider, useSidebar } from './SidebarContext'

const KEY = 'fd-sidebar:aguayluz-pr'
const stored = () => JSON.parse(window.localStorage.getItem(KEY))

let sidebar
let goTo
function Probe() {
  sidebar = useSidebar()
  goTo = useNavigate()
  return null
}

let resize
function stubWindow(width) {
  const listeners = new Set()
  const list = {
    matches: width < 768,
    addEventListener: (_, listener) => listeners.add(listener),
    removeEventListener: (_, listener) => listeners.delete(listener),
  }
  vi.stubGlobal('matchMedia', () => list)
  resize = (next) => act(() => {
    list.matches = next < 768
    listeners.forEach((listener) => listener({ matches: list.matches }))
  })
}

function start(path, { width = 1280, remembered } = {}) {
  if (remembered) window.localStorage.setItem(KEY, JSON.stringify(remembered))
  stubWindow(width)
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SidebarProvider><Probe /></SidebarProvider>
    </MemoryRouter>,
  )
}
const navigate = (to) => act(() => goTo(to))
const pressShortcut = () => fireEvent.keyDown(window, { key: '\\', ctrlKey: true })

beforeEach(() => setShell({ headerSlot: null, mapOnly: false, insets: NO_INSETS }))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

describe('the temporary closing on the map', () => {
  it('a panel closes the sidebar, the person presses the toggle, goes to another page: the choice stays "open"', () => {
    start('/map')
    const closePanel = vi.fn()
    expect([sidebar.open, sidebar.yielded, stored().desktopOpen]).toEqual([true, false, true])

    act(() => sidebar.yieldSidebar(closePanel))
    expect([sidebar.open, sidebar.yielded, stored().desktopOpen]).toEqual([false, true, true])
    expect(closePanel).not.toHaveBeenCalled()

    act(() => sidebar.toggle())
    expect([sidebar.open, sidebar.yielded, stored().desktopOpen]).toEqual([true, false, true])
    expect(closePanel).toHaveBeenCalledTimes(1)

    navigate('/assets')
    expect([sidebar.open, sidebar.yielded, stored().desktopOpen]).toEqual([true, false, true])
    expect(closePanel).toHaveBeenCalledTimes(1)
  })

  it('leaving the map without touching the toggle brings the sidebar back and closes nothing', () => {
    start('/map')
    const closePanel = vi.fn()
    act(() => sidebar.yieldSidebar(closePanel))

    navigate('/assets')
    expect([sidebar.open, sidebar.yielded, stored().desktopOpen]).toEqual([true, false, true])

    navigate('/map')
    expect([sidebar.open, sidebar.yielded]).toEqual([true, false])
    expect(closePanel).not.toHaveBeenCalled()
  })

  it('the shortcut does what the toggle does', () => {
    start('/map')
    const closePanel = vi.fn()
    act(() => sidebar.yieldSidebar(closePanel))
    pressShortcut()
    expect([sidebar.open, closePanel.mock.calls.length, stored().desktopOpen]).toEqual([true, 1, true])
  })

  it('a person who closes the sidebar again after that has made a choice, and it is remembered', () => {
    start('/map')
    act(() => sidebar.yieldSidebar())
    act(() => sidebar.toggle())
    act(() => sidebar.toggle())
    expect([sidebar.open, sidebar.yielded, stored().desktopOpen]).toEqual([false, false, false])
    navigate('/assets')
    expect([sidebar.open, stored().desktopOpen]).toEqual([false, false])
  })

  it('a sidebar that the person has closed has no room to give', () => {
    start('/map', { remembered: { desktopOpen: false, opacity: 0.5 } })
    const closePanel = vi.fn()
    act(() => sidebar.yieldSidebar(closePanel))
    expect([sidebar.open, sidebar.yielded]).toEqual([false, false])

    act(() => sidebar.toggle())
    expect(closePanel).not.toHaveBeenCalled()
    expect(stored()).toEqual({ desktopOpen: true, opacity: 0.5 })
  })

  it('asking for the closed state again, or giving room twice, changes nothing', () => {
    start('/map')
    const [first, second] = [vi.fn(), vi.fn()]
    act(() => sidebar.yieldSidebar(first))
    act(() => sidebar.yieldSidebar(second))
    act(() => sidebar.setOpen(false))
    expect([sidebar.open, sidebar.yielded, stored().desktopOpen]).toEqual([false, true, true])

    act(() => sidebar.setOpen(true))
    expect([first.mock.calls.length, second.mock.calls.length]).toEqual([1, 0])
  })

  it('on a phone the sidebar takes no room from the map, so nothing can close it that way', () => {
    start('/map', { width: 390 })
    act(() => sidebar.setOpen(true))
    act(() => sidebar.yieldSidebar())
    expect([sidebar.open, sidebar.covered, sidebar.yielded]).toEqual([true, true, false])

    resize(1280)
    expect([sidebar.open, sidebar.yielded]).toEqual([true, false])
  })
})

describe('map only', () => {
  it('hides the sidebar on the map and brings it back as it was', () => {
    start('/map')
    act(() => setShell({ mapOnly: true }))
    expect([sidebar.open, sidebar.mapOnly, stored().desktopOpen]).toEqual([false, true, true])
    act(() => setShell({ mapOnly: false }))
    expect([sidebar.open, sidebar.mapOnly, stored().desktopOpen]).toEqual([true, false, true])
  })

  it('keeps a sidebar closed that was closed before, for either reason', () => {
    start('/map')
    act(() => sidebar.yieldSidebar())
    act(() => setShell({ mapOnly: true }))
    act(() => setShell({ mapOnly: false }))
    expect([sidebar.open, sidebar.yielded]).toEqual([false, true])

    act(() => sidebar.toggle())
    act(() => sidebar.toggle())
    act(() => setShell({ mapOnly: true }))
    act(() => setShell({ mapOnly: false }))
    expect([sidebar.open, sidebar.yielded]).toEqual([false, false])
  })

  it('ignores the shortcut, which would change the choice behind the person\'s back', () => {
    start('/map')
    act(() => setShell({ mapOnly: true }))
    pressShortcut()
    expect(stored().desktopOpen).toBe(true)
    act(() => setShell({ mapOnly: false }))
    expect(sidebar.open).toBe(true)
  })

  it('never reaches another page, even when nobody has ended it', () => {
    start('/map')
    act(() => setShell({ mapOnly: true }))
    navigate('/assets')
    expect([sidebar.open, sidebar.mapOnly]).toEqual([true, false])
    pressShortcut()
    expect([sidebar.open, stored().desktopOpen]).toEqual([false, false])
  })
})

describe('who moved the sidebar, and whether it slides', () => {
  const how = () => ({ asked: sidebar.asked, instant: sidebar.instant })

  it('says so for a person, for the map, for map only and for a change of page', () => {
    start('/map')
    expect(how()).toEqual({ asked: false, instant: false })
    act(() => sidebar.toggle())
    act(() => sidebar.toggle())
    expect(how()).toEqual({ asked: true, instant: false })

    act(() => sidebar.yieldSidebar())
    expect(how()).toEqual({ asked: false, instant: false })

    act(() => sidebar.toggle())
    act(() => setShell({ mapOnly: true }))
    expect(how()).toEqual({ asked: false, instant: false })
    act(() => setShell({ mapOnly: false }))

    navigate('/assets')
    expect(how()).toEqual({ asked: false, instant: true })
    act(() => sidebar.toggle())
    expect(how()).toEqual({ asked: true, instant: false })
  })

  it('does not swap the layout between two pages that are not the map', () => {
    start('/assets')
    act(() => sidebar.toggle())
    navigate('/alerts')
    expect(how()).toEqual({ asked: true, instant: false })
  })

  it('lets the panel of a phone slide away while the page behind it changes to the map', () => {
    start('/assets', { width: 390 })
    act(() => sidebar.setOpen(true))
    act(() => sidebar.setOpen(false))
    navigate('/map')
    expect([sidebar.open, sidebar.instant]).toEqual([false, false])
  })

  it('crossing 768px swaps the layout at once and carries no open overlay along', () => {
    start('/map', { width: 390 })
    act(() => sidebar.setOpen(true))
    resize(1280)
    expect([sidebar.open, sidebar.covered, how()]).toEqual([true, false, { asked: false, instant: true }])
    resize(390)
    expect([sidebar.open, sidebar.covered, stored().desktopOpen]).toEqual([false, false, true])
  })
})

describe('what is remembered', () => {
  it('keeps the shape the other dashboards share: the choice and the opacity, nothing else', () => {
    start('/map')
    act(() => sidebar.yieldSidebar())
    expect(stored()).toEqual({ desktopOpen: true, opacity: 0.72 })
    act(() => sidebar.setOpacity(0.5))
    expect(stored()).toEqual({ desktopOpen: true, opacity: 0.5 })
  })

  it('gives a component without a provider a closed sidebar and functions that do nothing', () => {
    render(<MemoryRouter><Probe /></MemoryRouter>)
    expect([sidebar.open, sidebar.onMap, sidebar.mapOnly, sidebar.yielded]).toEqual([false, false, false, false])
    expect(() => { sidebar.toggle(); sidebar.yieldSidebar() }).not.toThrow()
  })
})
