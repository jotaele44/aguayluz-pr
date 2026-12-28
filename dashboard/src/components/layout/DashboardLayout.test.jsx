import { fireEvent, render, screen } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./Sidebar', () => ({ default: () => <nav aria-label="Main navigation" /> }))
vi.mock('@/components/StatsBar', () => ({ default: () => <div data-testid="stats-bar" /> }))
vi.mock('@/components/AiQueryPanel', () => ({ default: () => null }))

import DashboardLayout from './DashboardLayout'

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
  vi.stubGlobal('innerWidth', 1280)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
})
afterEach(() => vi.unstubAllGlobals())

// On /map the map is a fixed full-window backdrop (MapPage); the header and the
// KPI strip float over it (index.css, "Full-window map"). Other pages scroll.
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
