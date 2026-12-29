import { lazy, useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./Sidebar', () => ({ default: () => <nav aria-label="Main navigation" /> }))
vi.mock('@/components/StatsBar', () => ({ default: () => <div data-testid="stats-bar" /> }))
vi.mock('@/components/AiQueryPanel', () => ({ default: () => null }))

import DashboardLayout from './DashboardLayout'
import { NO_INSETS } from '@/components/gis-workspace/frame/overlayParts'
import { getShell, setShell } from '@/components/gis-workspace/shell'

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<DashboardLayout />}>
          <Route path="/map" element={<p>map page</p>} />
          <Route path="/assets" element={<p>assets page</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
})
afterEach(() => {
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

// On /map the map is a fixed full-window backdrop (MapPage); the header and the
// KPI strip float over it (index.css, "Full-window map"). Other pages scroll.
describe('DashboardLayout landmarks', () => {
  it.each(['/map', '/assets'])('labels header, status and main on %s without nesting landmarks', (route) => {
    renderAt(route)
    const banner = screen.getByRole('banner')
    const status = screen.getByRole('region', { name: 'System status summary' })
    const main = screen.getByRole('main')
    // The name beside the mark that leads home (HomeBrand).
    expect(banner).toContainElement(screen.getByText('AguaYLuz'))
    expect(banner).toContainElement(screen.getByRole('link', { name: 'Home' }))
    expect(banner).toContainElement(screen.getByRole('button', { name: 'Close navigation' }))
    expect(status).toContainElement(screen.getByTestId('stats-bar'))
    expect(main).not.toContainElement(banner)
    expect(main).not.toContainElement(status)
  })
})

describe('DashboardLayout over the map', () => {
  it('marks the shell as a map backdrop on /map and stops the page from scrolling', () => {
    const { container } = renderAt('/map')

    expect(container.querySelector('.ayl-shell')).toHaveAttribute('data-map-backdrop', 'true')
    expect(screen.getByRole('main')).toHaveClass('overflow-hidden')
    expect(screen.getByTestId('stats-bar').closest('.ayl-chrome')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Close navigation' }).closest('.ayl-chrome')).not.toBeNull()
  })

  it('keeps the usual scrolling layout on every other page', () => {
    const { container } = renderAt('/assets')

    expect(container.querySelector('.ayl-shell')).not.toHaveAttribute('data-map-backdrop')
    expect(screen.getByRole('main')).toHaveClass('overflow-auto')
  })
})

describe('DashboardLayout heading font', () => {
  it('follows the domain of the page when the page changes', () => {
    render(
      <MemoryRouter initialEntries={['/hydromet']}>
        <Routes>
          <Route element={<DashboardLayout />}>
            <Route path="/hydromet" element={<Link to="/electricity">to electricity</Link>} />
            <Route path="/electricity" element={<p>electricity page</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.getByRole('main')).toHaveAttribute('data-display', 'serif')
    fireEvent.click(screen.getByRole('link', { name: 'to electricity' }))
    expect(screen.getByText('electricity page')).toBeInTheDocument()
    expect(screen.getByRole('main')).toHaveAttribute('data-display', 'mono')
  })
})

describe('DashboardLayout around the navigation panel', () => {
  const column = () => document.querySelector('.ayl-page')

  it('pushes the page over for the open panel, except on the map', () => {
    renderAt('/assets')
    expect(column().style.paddingLeft).toBe('calc(var(--fd-layout-sidebar-panel) + 0.75rem)')
    fireEvent.click(screen.getByRole('button', { name: 'Close navigation' }))
    expect(column().style.paddingLeft).toBe('0px')
    cleanup()

    window.localStorage.clear()
    renderAt('/map')
    expect(column().style.paddingLeft).toBe('0px')
    // index.css moves what the panel covers by this mark.
    expect(document.querySelector('.ayl-shell')).toHaveAttribute('data-sidebar-open', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Close navigation' }))
    expect(document.querySelector('.ayl-shell')).not.toHaveAttribute('data-sidebar-open')
  })

  it('tells which element the toggle opens and closes', () => {
    renderAt('/assets')
    const toggle = screen.getByRole('button', { name: 'Close navigation' })
    expect(toggle).toHaveAttribute('aria-controls', 'ayl-sidebar')
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
  })
})

describe('DashboardLayout and the map workspace', () => {
  let goTo
  let broken
  let mounted
  function Workspace({ active }) {
    useState(() => { mounted += 1 })
    if (broken) throw new Error('the map broke')
    return <button type="button">{active ? 'map button' : 'hidden map button'}</button>
  }
  function Go() {
    goTo = useNavigate()
    return null
  }
  let arrive
  const Late = lazy(() => new Promise((resolve) => { arrive = () => resolve({ default: () => <p>late page</p> }) }))

  function renderApp(path) {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <Go />
        <Routes>
          <Route element={<DashboardLayout workspace={Workspace} />}>
            <Route path="/map" element={null} />
            <Route path="/assets" element={<p>assets page</p>} />
            <Route path="/late" element={<Late />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
  }
  const navigate = (to) => act(async () => goTo(to))
  const host = () => screen.queryByTestId('gw-host')

  beforeEach(() => {
    broken = false
    mounted = 0
    setShell({ headerSlot: null, mapOnly: false, insets: NO_INSETS })
  })

  it('mounts it at the first visit to /map and keeps the same one from then on', async () => {
    renderApp('/assets')
    expect(host()).toBeNull()

    await navigate('/map')
    const first = host()
    const button = screen.getByRole('button', { name: 'map button' })
    expect(first).toHaveAttribute('data-active', 'true')
    expect(screen.getByRole('main')).toContainElement(first)

    await navigate('/assets')
    expect(screen.getByText('assets page')).toBeInTheDocument()
    expect(host()).toBe(first)
    expect(first.hasAttribute('inert')).toBe(true)
    expect(button).toHaveTextContent('hidden map button')

    await navigate('/map')
    expect(host()).toBe(first)
    expect(first.hasAttribute('inert')).toBe(false)
    expect(button).toHaveTextContent('map button')
    expect(mounted).toBe(1)
  })

  it('leaves the other page usable when the hidden workspace breaks', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    renderApp('/map')
    broken = true
    await navigate('/assets')
    expect(screen.getByText('assets page')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Close navigation' })).toBeInTheDocument()
    expect(host()).toHaveTextContent('Map unavailable: the map broke')
    vi.restoreAllMocks()
  })

  it('does not wait for a page that is still loading: the frame and the workspace stay', async () => {
    renderApp('/late')
    expect(screen.getByRole('button', { name: 'Close navigation' })).toBeInTheDocument()
    expect(screen.getByRole('main').querySelector('.animate-pulse')).not.toBeNull()
    await act(async () => arrive())
    expect(screen.getByText('late page')).toBeInTheDocument()
  })

  it('offers the workspace a place in the header, on the map only', async () => {
    renderApp('/map')
    expect(getShell().headerSlot).toBe(screen.getByTestId('gw-header'))
    expect(screen.getByTestId('gw-header').closest('.ayl-header')).not.toBeNull()

    await navigate('/assets')
    expect(screen.queryByTestId('gw-header')).toBeNull()
    expect(getShell().headerSlot).toBeNull()
  })

  it('marks "map only" on the map, and never on another page', async () => {
    const { container } = renderApp('/map')
    const shell = container.querySelector('.ayl-shell')
    expect(shell).not.toHaveAttribute('data-map-only')
    act(() => setShell({ mapOnly: true }))
    expect(shell).toHaveAttribute('data-map-only', 'true')
    await navigate('/assets')
    expect(shell).not.toHaveAttribute('data-map-only')
  })
})
