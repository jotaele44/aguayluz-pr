import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { axe } from 'vitest-axe'
import { beforeEach, describe, expect, it, vi } from 'vitest'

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

// What each test renders: the alert (default ALERT) and the /hydro/huc10-check answer.
const page = vi.hoisted(() => ({ alert: null, huc10: null, huc10Ids: null }))

vi.mock('@/lib/hooks', () => ({
  useAlert: () => ({ data: page.alert ?? ALERT, isLoading: false, isError: false }),
  useAssets: () => ({ data: ASSETS }),
  useAlertDependencies: () => ({ data: [] }),
}))

vi.mock('@/lib/hydro-inventory-hooks', () => ({
  useHuc10Check: (ids) => {
    page.huc10Ids = ids
    return page.huc10 ?? { data: undefined, isLoading: false, isError: false }
  },
}))

// The committed check's provenance (data/hydro/huc10_boundary_check.json). The intake's
// verdict is the committed one (AGREES); the plant's is CONSTRUCTED near another HUC10, as
// the committed check finds PLANT:PRASA:WTP0000131CDM0701 (16.0 m from HUC10 2101000205).
const CHECK = {
  path: 'data/hydro/huc10_boundary_check.json',
  byte_sha256: 'c3fdc472dc633c66582d045fd7e4ea06f8e6adedfdeda8c6b59141382dd54db6',
  generated_at: '2026-12-15T14:04:30Z',
  band_m: 41.9,
  current: true,
}
const CLEAR = { feature_id: 'INTAKE:PRASA:WI0000003AAA0701', state: 'AGREES', band_m: 41.9, current: true }
const NEAR = {
  feature_id: 'PLANT:PRASA:WTP0000003CDM0701', state: 'AGREES_NEAR_BOUNDARY', distance_m: 16.0,
  nearest_other_huc10: '2101000205', accuracy_m: null, accuracy_code: null, band_m: 41.9, current: true,
}
const answered = (check, verdicts) => ({ data: { check, verdicts }, isLoading: false, isError: false })

beforeEach(() => {
  page.alert = null
  page.huc10 = null
  page.huc10Ids = null
})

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

describe('AlertDetailPage HUC10 boundary check', () => {
  it('asks the check about the linked intakes and plants only', () => {
    page.huc10 = answered(CHECK, { [CLEAR.feature_id]: CLEAR, [NEAR.feature_id]: NEAR })
    renderPage()
    expect(page.huc10Ids).toEqual(['INTAKE:PRASA:WI0000003AAA0701', 'PLANT:PRASA:WTP0000003CDM0701'])
  })

  it('marks a plant near another HUC10 and leaves a clear intake unmarked, both still linked', () => {
    page.huc10 = answered(CHECK, { [CLEAR.feature_id]: CLEAR, [NEAR.feature_id]: NEAR })
    renderPage()
    const plant = linkTo('PLANT:PRASA:WTP0000003CDM0701')
    expect(plant).toHaveAttribute('href', '/hydro-inventory?feature=PLANT%3APRASA%3AWTP0000003CDM0701')
    expect(screen.getByTestId('huc10-mark-PLANT:PRASA:WTP0000003CDM0701')).toHaveTextContent(
      'near a HUC10 boundary · 16 m from HUC10 2101000205 · position accuracy not published')
    expect(linkTo('INTAKE:PRASA:WI0000003AAA0701')).toHaveTextContent('Hydro inventory · intake')
    expect(screen.queryByTestId('huc10-mark-INTAKE:PRASA:WI0000003AAA0701')).toBeNull()
    // A utility asset is never asked about or marked.
    expect(screen.queryByTestId('huc10-mark-USGS_50111315')).toBeNull()
    const note = screen.getByRole('note')
    expect(note).toHaveAttribute('data-testid', 'alert-huc10-check')
    expect(note).toHaveTextContent('Intakes and plants checked against the full-resolution USGS WBD (band 41.9 m, checked')
    expect(note).toHaveTextContent('1 of 2 not clear of every other HUC10, marked below. They stay linked.')
  })

  it('says when every linked placement is clear', () => {
    page.huc10 = answered(CHECK, { [CLEAR.feature_id]: CLEAR, [NEAR.feature_id]: { ...NEAR, state: 'AGREES' } })
    renderPage()
    expect(screen.getByTestId('alert-huc10-check')).toHaveTextContent('all 2 clear of every other HUC10.')
    expect(screen.queryByTestId('huc10-mark-PLANT:PRASA:WTP0000003CDM0701')).toBeNull()
  })

  it('says when the check is stale, and marks what it did not list as not checked', () => {
    page.huc10 = answered({ ...CHECK, current: false }, {
      [CLEAR.feature_id]: { feature_id: CLEAR.feature_id, state: 'NOT_CHECKED', current: false },
      [NEAR.feature_id]: { ...NEAR, current: false },
    })
    renderPage()
    expect(screen.getByTestId('alert-huc10-check')).toHaveTextContent(
      'is stale: an input changed since it ran. Marks show what it found then; a placement it did not list is not checked.')
    expect(screen.getByTestId('huc10-mark-INTAKE:PRASA:WI0000003AAA0701'))
      .toHaveTextContent('not checked against the current inventory')
    expect(screen.getByTestId('huc10-mark-PLANT:PRASA:WTP0000003CDM0701')).toHaveTextContent('near a HUC10 boundary')
  })

  it('says when the server has no check, without marking anything clear', () => {
    page.huc10 = answered(null, { [CLEAR.feature_id]: null, [NEAR.feature_id]: null })
    renderPage()
    expect(screen.getByTestId('alert-huc10-check')).toHaveTextContent(
      'No full-resolution HUC10 boundary check on this server: these intakes and plants are placed by the simplified HUC10 polygons only.')
    expect(screen.queryByTestId('huc10-mark-PLANT:PRASA:WTP0000003CDM0701')).toBeNull()
  })

  it('says when the check cannot be loaded, or a linked id has no verdict', () => {
    page.huc10 = { data: undefined, isLoading: false, isError: true, refetch: vi.fn() }
    const { unmount } = renderPage()
    expect(screen.getByTestId('alert-huc10-check')).toHaveTextContent('could not be loaded, so these intakes and plants are not marked.')
    unmount()
    page.huc10 = answered(CHECK, { [CLEAR.feature_id]: CLEAR, [NEAR.feature_id]: null })
    renderPage()
    expect(screen.getByTestId('huc10-mark-PLANT:PRASA:WTP0000003CDM0701'))
      .toHaveTextContent('no HUC10 check verdict: not placed in the hydro inventory on this server')
  })

  it('retries a check that could not be loaded, without leaving the alert', () => {
    const refetch = vi.fn()
    page.huc10 = { data: undefined, isLoading: false, isError: true, isFetching: false, refetch }
    const { unmount } = renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Retry HUC10 check' }))
    expect(refetch).toHaveBeenCalledTimes(1)
    unmount()
    // While the retry is in flight the button cannot send a second request.
    page.huc10 = { data: undefined, isLoading: false, isError: true, isFetching: true, refetch }
    renderPage()
    expect(screen.getByRole('button', { name: 'Retrying HUC10 check…' })).toBeDisabled()
  })

  it('offers no retry once the check has loaded', () => {
    page.huc10 = answered(CHECK, { [CLEAR.feature_id]: CLEAR, [NEAR.feature_id]: NEAR })
    renderPage()
    expect(screen.queryByRole('button', { name: /HUC10 check/ })).toBeNull()
  })

  it('shows no check note on an alert without a linked intake or plant', () => {
    page.alert = { ...ALERT, linked_asset_ids: ['USGS_50111315'] }
    renderPage()
    expect(screen.queryByTestId('alert-huc10-check')).toBeNull()
    expect(page.huc10Ids).toEqual([])
  })

  it('has no detectable accessibility violations with marks shown', async () => {
    page.huc10 = answered(CHECK, { [CLEAR.feature_id]: CLEAR, [NEAR.feature_id]: NEAR })
    const { container } = renderPage()
    expect(await axe(container)).toHaveNoViolations()
  })
})
