import { lazy, useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WorkspaceHost from './WorkspaceHost'

afterEach(() => {
  cleanup()
  document.documentElement.removeAttribute('lang')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const host = () => screen.getByTestId('gw-host')
const inMain = (element) => <main>{element}</main>

let mounted
function CountingPage({ active }) {
  const [clicks, setClicks] = useState(0)
  useState(() => { mounted += 1 })
  return <button type="button" onClick={() => setClicks((n) => n + 1)}>{`${active ? 'shown' : 'hidden'} ${clicks}`}</button>
}
beforeEach(() => { mounted = 0 })

describe('WorkspaceHost', () => {
  it('names the map view for people who cannot see it, in the language of the page', () => {
    const { unmount } = render(inMain(<WorkspaceHost page={CountingPage} active />))
    expect(screen.getByRole('region', { name: 'Map of Puerto Rico' })).toBe(host())
    expect(screen.getByRole('heading', { level: 1, name: 'Map workspace' })).toHaveClass('sr-only')
    unmount()

    document.documentElement.lang = 'es-PR'
    render(inMain(<WorkspaceHost page={CountingPage} active />))
    expect(screen.getByRole('region', { name: 'Mapa de Puerto Rico' })).toBe(host())
    expect(screen.getByRole('heading', { level: 1, name: 'Espacio de trabajo del mapa' })).toBeInTheDocument()
  })

  it('is inert while another page is shown, and keeps the page and its state', () => {
    const { rerender } = render(inMain(<WorkspaceHost page={CountingPage} active />))
    // React 19 writes `inert` from a boolean only. The attribute itself is what the browser reads.
    expect(host().hasAttribute('inert')).toBe(false)
    expect(host()).toHaveAttribute('data-active', 'true')
    const button = screen.getByRole('button', { name: 'shown 0' })
    fireEvent.click(button)

    rerender(inMain(<WorkspaceHost page={CountingPage} active={false} />))
    expect(host().hasAttribute('inert')).toBe(true)
    expect(host()).toHaveAttribute('data-active', 'false')
    expect(button).toHaveTextContent('hidden 1')

    rerender(inMain(<WorkspaceHost page={CountingPage} active />))
    expect(host().hasAttribute('inert')).toBe(false)
    expect(button).toBeInTheDocument()
    expect(button).toHaveTextContent('shown 1')
    expect(mounted).toBe(1)
  })

  it('shows a skeleton of its own while the page is loading', async () => {
    let arrive
    const Late = lazy(() => new Promise((resolve) => { arrive = () => resolve({ default: CountingPage }) }))
    render(<main><p>beside it</p><WorkspaceHost page={Late} active /></main>)
    expect(host().querySelector('.animate-pulse')).not.toBeNull()
    expect(screen.getByText('beside it')).toBeVisible()

    await act(async () => arrive())
    expect(screen.getByRole('button', { name: 'shown 0' })).toBeInTheDocument()
    expect(host().querySelector('.animate-pulse')).toBeNull()
  })
})

describe('the box of the workspace', () => {
  it('starts where <main> starts, and follows it', () => {
    let top = 144
    const observers = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback) { this.callback = callback; observers.push(this) }
      observe(element) { this.element = element }
      disconnect() { this.element = null }
    })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
      return { top: this.tagName === 'MAIN' ? top : 0 }
    })
    const { rerender } = render(inMain(<WorkspaceHost page={CountingPage} active />))
    const start = () => host().style.getPropertyValue('--gw-top')
    expect(start()).toBe('144px')
    expect(observers[0].element).toBe(screen.getByRole('main'))

    // The summary strip above it got a second line.
    top = 180
    act(() => observers[0].callback())
    expect(start()).toBe('180px')
    top = 150
    fireEvent(window, new Event('resize'))
    expect(start()).toBe('150px')

    // Behind another page it keeps its last place, and measures nothing.
    rerender(inMain(<WorkspaceHost page={CountingPage} active={false} />))
    expect(observers[0].element).toBeNull()
    top = 90
    fireEvent(window, new Event('resize'))
    expect(start()).toBe('150px')

    rerender(inMain(<WorkspaceHost page={CountingPage} active />))
    expect(start()).toBe('90px')
  })
})

describe('a map view that breaks', () => {
  let broken
  function Fragile({ active }) {
    if (broken) throw new Error('layer 7 has no source')
    return <p>{active ? 'map' : 'hidden map'}</p>
  }
  beforeEach(() => {
    broken = false
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('says why, and can be started again', () => {
    broken = true
    render(<main><p>beside it</p><WorkspaceHost page={Fragile} active /></main>)
    expect(screen.getByRole('alert')).toHaveTextContent('Map unavailable: layer 7 has no source')
    expect(screen.getByText('beside it')).toBeInTheDocument()

    broken = false
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByText('map')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('loads the page again on "Try again" when the code of the map did not arrive, and never by itself', async () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { reload })
    // React keeps this answer for as long as the page lives.
    const Missing = lazy(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')))
    render(inMain(<WorkspaceHost page={Missing} active />))
    const again = await screen.findByRole('button', { name: 'Try again' })
    expect(reload).not.toHaveBeenCalled()
    fireEvent.click(again)
    await waitFor(() => expect(reload).toHaveBeenCalledOnce())
  })

  it('says it in Spanish on a Spanish page', () => {
    document.documentElement.lang = 'es-PR'
    broken = true
    render(inMain(<WorkspaceHost page={Fragile} active />))
    expect(screen.getByRole('alert')).toHaveTextContent('Mapa no disponible: layer 7 has no source')
    expect(screen.getByRole('button', { name: 'Intentar otra vez' })).toBeInTheDocument()
  })

  it('that breaks behind another page stays inert, and leaves that page alone', () => {
    const page = (active) => <main><p>the other page</p><WorkspaceHost page={Fragile} active={active} /></main>
    const { rerender } = render(page(true))
    broken = true
    rerender(page(false))
    expect(screen.getByText('the other page')).toBeInTheDocument()
    expect(host().hasAttribute('inert')).toBe(true)
    expect(host()).toContainElement(screen.getByRole('alert'))
  })
})
