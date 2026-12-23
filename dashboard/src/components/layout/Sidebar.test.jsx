import { useEffect } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'

// Nothing else imports Sidebar.jsx under test, so a merge that left it
// unparseable (c848ac05) passed the whole suite and was caught only by lint and
// build. These tests render it, so that breakage, or a silently dropped page,
// fails `npm run test` too.
//
// Two jsdom details shape the helper below:
// - jsdom has no window.matchMedia, which useIsMobile() reads on first render and
//   listens to afterwards, so it is stubbed with the answer for the width.
// - The /ionosphere link depends on VITE_IONOSPHERE_PREVIEW, which NAV_GROUPS
//   reads once, when the module loads. Each render therefore resets the module
//   registry and imports Sidebar and SidebarContext afresh, together, so both
//   see the same context object. React and the router are not reset.

const PREVIEW_LABEL = 'Space weather / Clima espacial'

// Every page the navigation is expected to reach with the preview flag off.
const CORE_ROUTES = [
  '/', '/grid-status', '/map', '/alerts', '/outages', '/monitoring', '/assets',
  '/water-disruption', '/hydromet', '/drought', '/aquifer-bands', '/water-use', '/hydro-inventory',
  '/electricity', '/pr-iom',
  '/environmental-exposure', '/cave-karst', '/regulatory', '/regulatory/review',
  '/review', '/analytics', '/source-intelligence', '/logs', '/system',
]

afterEach(() => {
  window.localStorage.clear()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

async function renderSidebar({ path = '/', flag = false, width = 1280, open = false } = {}) {
  vi.resetModules()
  if (flag) vi.stubEnv('VITE_IONOSPHERE_PREVIEW', '1')
  vi.stubGlobal('matchMedia', () => ({
    matches: width < 768,
    addEventListener() {},
    removeEventListener() {},
  }))
  const { default: Sidebar } = await import('./Sidebar')
  const { SidebarProvider, useSidebar } = await import('@/contexts/SidebarContext')

  // The drawer starts closed and only the context can open it.
  function OpenDrawer() {
    const { setOpen } = useSidebar()
    useEffect(() => { setOpen(true) }, [setOpen])
    return null
  }

  return render(
    <MemoryRouter initialEntries={[path]}>
      <SidebarProvider>
        {open && <OpenDrawer />}
        <Sidebar />
      </SidebarProvider>
    </MemoryRouter>,
  )
}

const linkHrefs = (nav) => within(nav).getAllByRole('link').map((a) => a.getAttribute('href'))

describe('Sidebar on desktop', () => {
  it('renders the grouped navigation', async () => {
    await renderSidebar()

    const nav = screen.getByRole('navigation', { name: 'Main' })
    const headings = within(nav).getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(headings).toEqual(['Monitor', 'Data', 'Tools'])
    expect(screen.getByText('AguaYLuz-PR')).toBeInTheDocument()
  })

  it('links every page, each once', async () => {
    await renderSidebar()

    const hrefs = linkHrefs(screen.getByRole('navigation', { name: 'Main' }))
    const repeated = hrefs.filter((href, i) => hrefs.indexOf(href) !== i)
    expect(repeated).toEqual([])
    expect(hrefs).toEqual(expect.arrayContaining(CORE_ROUTES))
  })

  it('marks the page being viewed', async () => {
    await renderSidebar({ path: '/hydromet' })

    expect(screen.getByRole('link', { name: 'NWS Hydromet' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Overview' })).not.toHaveAttribute('aria-current')
  })

  it('leaves the ionosphere preview out while its flag is off', async () => {
    await renderSidebar()

    expect(screen.queryByRole('link', { name: PREVIEW_LABEL })).not.toBeInTheDocument()
    expect(linkHrefs(screen.getByRole('navigation', { name: 'Main' }))).not.toContain('/ionosphere')
  })

  it('lists the ionosphere preview after NWS Hydromet while its flag is on', async () => {
    await renderSidebar({ flag: true })

    const preview = screen.getByRole('link', { name: PREVIEW_LABEL })
    const hydromet = screen.getByRole('link', { name: 'NWS Hydromet' })
    expect(preview).toHaveAttribute('href', '/ionosphere')
    expect(preview.closest('ul')).toBe(hydromet.closest('ul'))
    expect(hydromet.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('Sidebar on mobile', () => {
  it('is hidden and out of the accessibility tree while the overlay is closed', async () => {
    const { container } = await renderSidebar({ width: 500 })

    expect(screen.queryByRole('complementary', { name: 'Navigation' })).not.toBeInTheDocument()
    const aside = container.querySelector('aside')
    expect(aside).toHaveAttribute('data-open', 'false')
    expect(aside).toHaveAttribute('aria-hidden', 'true')
    expect(aside).toHaveAttribute('inert')
  })

  it('opens as one list holding every group, with the three first pages large', async () => {
    await renderSidebar({ path: '/hydromet', width: 500, open: true })

    const nav = within(await screen.findByRole('navigation', { name: 'Main' }))
    expect(nav.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Monitor', 'Data', 'Tools'])
    expect(nav.getByRole('link', { name: 'Overview' })).toHaveClass('text-xl')
    expect(nav.getByRole('link', { name: 'Alerts' })).not.toHaveClass('text-xl')
    expect(nav.getByRole('link', { name: 'NWS Hydromet' })).toHaveAttribute('aria-current', 'page')
    expect(nav.getByRole('link', { name: 'Review Queue' })).toBeInTheDocument()
  })

  it.each([
    ['the close button', () => fireEvent.click(screen.getByRole('button', { name: 'Close navigation' }))],
    ['the Escape key', () => fireEvent.keyDown(window, { key: 'Escape' })],
  ])('closes with %s', async (_name, close) => {
    await renderSidebar({ width: 500, open: true })
    expect(await screen.findByRole('complementary', { name: 'Navigation' })).toBeInTheDocument()

    close()

    expect(screen.queryByRole('complementary', { name: 'Navigation' })).not.toBeInTheDocument()
  })

  it('closes after a destination is chosen', async () => {
    await renderSidebar({ width: 500, open: true })

    fireEvent.click(await screen.findByRole('link', { name: 'Map' }))

    expect(screen.queryByRole('complementary', { name: 'Navigation' })).not.toBeInTheDocument()
  })
})

describe('Sidebar swipe to close', () => {
  it('closes on a leftward swipe but not when the drag starts on the opacity slider', async () => {
    await renderSidebar({ width: 500, open: true })
    const aside = await screen.findByRole('complementary', { name: 'Navigation' })

    fireEvent.click(screen.getByRole('button', { name: 'Sidebar settings' }))
    const slider = screen.getByRole('slider', { name: 'Sidebar opacity' })
    fireEvent.touchStart(slider, { touches: [{ clientX: 200 }] })
    fireEvent.touchEnd(aside, { changedTouches: [{ clientX: 100 }] })
    expect(screen.getByRole('complementary', { name: 'Navigation' })).toBeInTheDocument()

    fireEvent.touchStart(aside, { touches: [{ clientX: 200 }] })
    fireEvent.touchEnd(aside, { changedTouches: [{ clientX: 100 }] })
    expect(screen.queryByRole('complementary', { name: 'Navigation' })).not.toBeInTheDocument()
  })
})

describe('Sidebar settings', () => {
  it('sets the panel opacity from 35 to 100 percent and resets it', async () => {
    const { container } = await renderSidebar()

    fireEvent.click(screen.getByRole('button', { name: 'Sidebar settings' }))
    const slider = screen.getByRole('slider', { name: 'Sidebar opacity' })
    expect(slider).toHaveAttribute('min', '35')
    expect(slider).toHaveAttribute('max', '100')
    expect(slider).toHaveAttribute('aria-valuetext', '72%')

    fireEvent.change(slider, { target: { value: '10' } })
    expect(container.querySelector('aside').style.getPropertyValue('--fd-sidebar-opacity')).toBe('0.35')
    expect(JSON.parse(window.localStorage.getItem('fd-sidebar:aguayluz-pr')).opacity).toBe(0.35)

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(container.querySelector('aside').style.getPropertyValue('--fd-sidebar-opacity')).toBe('0.72')
  })

  it('hides and shows the desktop panel with Ctrl+Backslash and remembers it', async () => {
    const { container } = await renderSidebar()
    const aside = container.querySelector('aside')
    expect(aside).toHaveAttribute('data-open', 'true')

    fireEvent.keyDown(window, { key: '\\', ctrlKey: true })

    expect(aside).toHaveAttribute('data-open', 'false')
    expect(JSON.parse(window.localStorage.getItem('fd-sidebar:aguayluz-pr')).desktopOpen).toBe(false)
  })

  it('counts a held Ctrl+Backslash once', async () => {
    const { container } = await renderSidebar()

    fireEvent.keyDown(window, { key: '\\', ctrlKey: true })
    for (let i = 0; i < 5; i += 1) fireEvent.keyDown(window, { key: '\\', ctrlKey: true, repeat: true })

    expect(container.querySelector('aside')).toHaveAttribute('data-open', 'false')
  })

  it('closes the settings with the panel, so they are not open at the next opening', async () => {
    await renderSidebar()
    fireEvent.click(screen.getByRole('button', { name: 'Sidebar settings' }))
    expect(screen.getByRole('slider', { name: 'Sidebar opacity' })).toBeInTheDocument()

    fireEvent.keyDown(window, { key: '\\', ctrlKey: true })
    fireEvent.keyDown(window, { key: '\\', ctrlKey: true })

    expect(screen.getByRole('complementary', { name: 'Navigation' })).toBeInTheDocument()
    expect(screen.queryByRole('slider', { name: 'Sidebar opacity' })).not.toBeInTheDocument()
  })
})
