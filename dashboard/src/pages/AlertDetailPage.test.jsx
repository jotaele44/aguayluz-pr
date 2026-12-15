import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { axe } from 'vitest-axe'
import { describe, expect, it, vi } from 'vitest'

import AlertDetailPage from '@/pages/AlertDetailPage'

// A river-rise alert as scripts/build_alerts.py writes it: the gauge's utility asset, plus
// the PRASA intake and filtration plant in the gauge's HUC10, linked by their hydro-inventory
// ids (src/aguayluz/alert_promotion/river_rise.py). Ids are copied from data/hydro/.
const ALERT = {
  alert_id: 'WEATHER_HAZARD_riverrise_50111315_20260901T0600Z',
  module_id: 'WEATHER_HAZARD',
  severity: 3,
  status: 'closed',
  review_status: 'needs_review',
  source_title: 'Rapid river rise at RIO GRANDE DE LOIZA (USGS 50111315)',
  linked_asset_ids: [
    'USGS_50111315',
    'INTAKE:PRASA:WI0000003AAA0701',
    'PLANT:PRASA:WTP0000003CDM0701',
    'LOCAL_unknown',
  ],
}
const ASSETS = [
  { asset_id: 'USGS_50111315', asset_name: 'RIO GRANDE DE LOIZA', asset_type: 'monitoring', asset_subtype: 'stream_gage', municipality: 'Caguas', lat: 18.2, lon: -66.0 },
]

vi.mock('@/lib/hooks', () => ({
  useAlert: () => ({ data: ALERT, isLoading: false, isError: false }),
  useAssets: () => ({ data: ASSETS }),
  useAlertDependencies: () => ({ data: [] }),
}))

function Landing({ label }) {
  const location = useLocation()
  return <p data-testid="landing">{label} {location.pathname}{location.search}</p>
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={[`/alerts/${ALERT.alert_id}`]}>
      <Routes>
        <Route path="/alerts/:id" element={<AlertDetailPage />} />
        <Route path="/hydro-inventory" element={<Landing label="inventory" />} />
        <Route path="/map" element={<Landing label="map" />} />
        <Route path="/assets" element={<Landing label="assets" />} />
      </Routes>
    </MemoryRouter>,
  )
}

const linkTo = (name) => screen.getByRole('link', { name: new RegExp(name) })

describe('AlertDetailPage breadcrumb', () => {
  it('shows the link, the separator and the current page in three different shades', () => {
    renderPage()
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' })
    const back = screen.getByRole('link', { name: 'Alerts' })
    const current = crumbs.querySelector('[aria-current="page"]')
    const separator = crumbs.querySelector('[aria-hidden="true"]:not(svg)')
    expect(crumbs).toContainElement(back)
    expect(back).toHaveAttribute('href', '/alerts')
    expect(current).toHaveTextContent(ALERT.alert_id)
    const shade = (node) => node.className.match(/(?:^|\s)text-(?:sky|slate)-\d+/)[0].trim()
    expect(new Set([shade(back), shade(current), shade(separator)]).size).toBe(3)
    // The link is also marked on hover and keyboard focus, not by colour alone.
    expect(back.className).toMatch(/hover:underline/)
    expect(back.className).toMatch(/focus-visible:underline/)
  })
})

describe('AlertDetailPage linked assets', () => {
  it('sends a linked intake to its Hydro Inventory detail instead of an asset search that cannot find it', () => {
    renderPage()
    const intake = linkTo('INTAKE:PRASA:WI0000003AAA0701')
    expect(intake).toHaveAttribute('href', '/hydro-inventory?feature=INTAKE%3APRASA%3AWI0000003AAA0701')
    expect(intake).toHaveTextContent('Hydro inventory · intake')
    fireEvent.click(intake)
    expect(screen.getByTestId('landing')).toHaveTextContent('inventory /hydro-inventory?feature=INTAKE%3APRASA%3AWI0000003AAA0701')
  })

  it('sends a linked treatment plant to the Hydro Inventory too', () => {
    renderPage()
    const plant = linkTo('PLANT:PRASA:WTP0000003CDM0701')
    expect(plant).toHaveAttribute('href', '/hydro-inventory?feature=PLANT%3APRASA%3AWTP0000003CDM0701')
    expect(plant).toHaveTextContent('Hydro inventory · treatment plant')
  })

  it('keeps a located utility asset on the map and an unknown asset id on the asset search', () => {
    renderPage()
    expect(linkTo('RIO GRANDE DE LOIZA')).toHaveAttribute('href', '/map?flyTo=USGS_50111315&lat=18.2&lon=-66')
    const unknown = linkTo('LOCAL_unknown')
    expect(unknown).toHaveAttribute('href', '/assets?q=LOCAL_unknown')
    expect(unknown).toHaveTextContent('not in the loaded asset page')
  })

  it('has no detectable accessibility violations', async () => {
    const { container } = renderPage()
    expect(await axe(container)).toHaveNoViolations()
  })
})
