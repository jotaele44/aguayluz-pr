import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import OverviewPage from '@/pages/OverviewPage'

// Power has assets, water has none: the water card is the "untracked" state.
vi.mock('@/lib/hooks', () => ({
  useHealth: () => ({ data: null, isLoading: false }),
  useAssets: () => ({ data: [], isLoading: false }),
  useEvents: () => ({ data: [], isLoading: false }),
  useReadings: () => ({ data: [] }),
  useSummarySectors: () => ({ data: { power: { total: 12, active: 10, pct_active: 83 }, water: { total: 0 } } }),
  useCoverage: () => ({ data: null }),
  useMunicipiosGeojson: () => ({ data: null }),
  useMunicipiosSummary: () => ({ data: null }),
  useMunicipioSummary: () => ({ data: null, isLoading: false }),
}))
vi.mock('@/components/MunicipalOverviewMap', () => ({ default: () => null }))

describe('OverviewPage sector cards', () => {
  it('sets an untracked sector apart without fading its text', () => {
    render(<MemoryRouter><OverviewPage /></MemoryRouter>)
    const water = screen.getByRole('link', { name: /Water.*No assets tracked/ })
    const power = screen.getByRole('link', { name: /Power/ })
    expect(water).toHaveAttribute('data-untracked', 'true')
    expect(power).not.toHaveAttribute('data-untracked')
    // Opacity on the card took its slate-400 text to 3.31:1; the card is a live
    // link, so it is told apart by its frame instead.
    for (const node of [water, ...water.querySelectorAll('*')]) {
      expect(node.getAttribute('class') ?? '', node.outerHTML).not.toMatch(/(?:^|\s)opacity-\d+/)
    }
    expect(water.className).toMatch(/border-dashed/)
    expect(power.className).not.toMatch(/border-dashed/)
  })
})
