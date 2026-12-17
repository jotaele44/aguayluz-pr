import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mapProps = vi.hoisted(() => ({ current: null }))

vi.mock('@/lib/hooks', () => ({
  useAssets: () => ({ data: [], isLoading: false }),
  useAssetsGeojson: () => ({ data: { type: 'FeatureCollection', features: [] } }),
  useMunicipiosGeojson: () => ({ data: undefined }),
  useBarriosGeojson: () => ({ data: undefined }),
  useEvents: () => ({ data: [] }),
  useEventDensity: () => ({ data: undefined, isLoading: false, isError: false, isFetching: false, refetch: () => {} }),
  useAlertsGeojson: () => ({ data: undefined }),
  useCoverage: () => ({ data: { assets: { total: 10, unmapped: 4 } } }),
  useReadingsEnvelope: () => ({ data: undefined }),
}))
vi.mock('@/lib/hydromet-hooks', () => ({
  useRainfall: () => ({ data: undefined, error: null }),
  useRiverGaugesGeojson: () => ({ data: undefined }),
}))
// The map itself is covered by AssetMap's own tests; here only what the page
// hands it matters.
vi.mock('@/components/AssetMap', () => ({
  default: (props) => {
    mapProps.current = props
    return <div data-testid="asset-map">{props.children}</div>
  },
}))
vi.mock('@/components/AssetsTable', () => ({ default: () => <table aria-label="Assets table" /> }))
vi.mock('@/components/AssetDetail', () => ({ default: () => null }))

import MapPage from './MapPage'

// jsdom lays nothing out: give the page's frame a box (below a 96px header and
// KPI strip, right of a 300px navigation panel, in a 1280 x 800 window) and
// the assets list a size.
function layOut({ width, height, frame, list }) {
  vi.stubGlobal('innerWidth', width)
  vi.stubGlobal('innerHeight', height)
  vi.stubGlobal('matchMedia', () => ({ matches: width < 768, addEventListener() {}, removeEventListener() {} }))
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function box() {
    if (!this.classList.contains('ayl-map-overlay')) return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }
    return { ...frame, width: frame.right - frame.left, height: frame.bottom - frame.top }
  })
  const size = (key) => function get() { return this.matches?.('aside[aria-label="Assets"]') ? list[key] : 0 }
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(size('width'))
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(size('height'))
}

const renderPage = () => render(<MemoryRouter initialEntries={['/map']}><MapPage /></MemoryRouter>)

beforeEach(() => { mapProps.current = null })
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('MapPage — the map is the backdrop', () => {
  it('puts the map in the fixed full-window host, with the coverage note drawn in its frame', () => {
    layOut({ width: 1280, height: 800, frame: { top: 96, left: 300, right: 1280, bottom: 800 }, list: { width: 440, height: 704 } })
    renderPage()

    const host = screen.getByTestId('map-backdrop')
    expect(host).toHaveClass('ayl-map-host')
    expect(host).toContainElement(screen.getByTestId('asset-map'))
    expect(screen.getByTestId('asset-map')).toHaveTextContent('0 of 10 assets mapped · 4 without geometry')
  })

  it('tells the map how much of each edge the header, navigation and assets list cover', () => {
    layOut({ width: 1280, height: 800, frame: { top: 96, left: 300, right: 1280, bottom: 800 }, list: { width: 440, height: 704 } })
    renderPage()

    expect(screen.getByRole('complementary', { name: 'Assets' })).toBeInTheDocument()
    expect(mapProps.current.insets).toEqual({ top: 96, right: 440 + 24, bottom: 0, left: 300 })
  })

  it('gives the map the room back when the list is hidden, without resizing it', () => {
    layOut({ width: 1280, height: 800, frame: { top: 96, left: 300, right: 1280, bottom: 800 }, list: { width: 440, height: 704 } })
    renderPage()
    const map = screen.getByTestId('asset-map')

    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Hide assets list' })) })

    expect(screen.queryByRole('complementary', { name: 'Assets' })).not.toBeInTheDocument()
    expect(mapProps.current.insets).toEqual({ top: 96, right: 0, bottom: 0, left: 300 })
    expect(screen.getByTestId('asset-map')).toBe(map)

    fireEvent.click(screen.getByRole('button', { name: 'Show assets list' }))
    expect(mapProps.current.insets.right).toBe(464)
  })

  it('opens map-first on a phone, with the list as a sheet along the bottom', () => {
    layOut({ width: 390, height: 800, frame: { top: 140, left: 0, right: 390, bottom: 800 }, list: { width: 374, height: 300 } })
    renderPage()

    expect(screen.queryByRole('complementary', { name: 'Assets' })).not.toBeInTheDocument()
    expect(mapProps.current.insets).toEqual({ top: 140, right: 0, bottom: 0, left: 0 })

    fireEvent.click(screen.getByRole('button', { name: 'Show assets list' }))
    expect(mapProps.current.insets).toEqual({ top: 140, right: 0, bottom: 300 + 12, left: 0 })
  })

  it('claims nothing is covered when the page has not been laid out', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    renderPage()
    expect(mapProps.current.insets).toEqual({ top: 0, right: 0, bottom: 0, left: 0 })
  })
})
