import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { axe } from 'vitest-axe'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import HydroInventoryPage from '@/pages/HydroInventoryPage'
import * as client from '@/lib/hydro-inventory-api'

vi.mock('@/lib/hydro-inventory-api', () => ({
  getHydroSummary: vi.fn(),
  getHydroFeatures: vi.fn(),
  getHydroFeature: vi.fn(),
  getHydroConflicts: vi.fn(),
  getHydroCandidates: vi.fn(),
  getAquiferWells: vi.fn(),
}))

// Shapes mirror server/backend/hydro_inventory_api.py; rows are copied from data/hydro/features.jsonl.
const SUMMARY = {
  scope: { statement: 'Every aquifer and well that the enumerated public sources describe for Puerto Rico. Name or distance matches are listed as candidates.', completeness_claimed: false },
  generated_at: '2026-11-15T02:00:00Z',
  phase_scope: { feature_types_enumerated: ['aquifer', 'well'], feature_types_not_enumerated: ['spring', 'stream'] },
  coverage: {
    aquifer: { features_upper: 159, features_lower: 141 },
    well: { features_upper: 7061, features_lower: 7001, unlocated: 1384, located: 5677 },
    spring: { features_upper: 223, features_lower: 223, unlocated: 0, located: 223 },
    stream: { features_upper: 15881, features_lower: 15881, unlocated: 0, located: 15881 },
    waterbody: { features_upper: 3276, features_lower: 3276, unlocated: 0 },
    reservoir: { features_upper: 798, features_lower: 798, unlocated: 0 },
    intake: { features_upper: 697, features_lower: 697, unlocated: 697 },
  },
  source_ledgers: { epa_sdwis_wells: { source: 1384, assigned_to_features: 1384, excluded_by_reason: {}, state: 'PASS' } },
  open_residue: ['PRASA production wells: EPA SDWIS lists them without coordinates'],
  datum: { used: 'EPSG:4139 Puerto Rico 1940', checks: { declared_nad27: { median_north_offset_m: 209.5 }, puerto_rico_1940: { median_m: 25.9 } } },
  monitoring: { readings_present: false, wells_by_state: { READINGS_ABSENT_ON_SERVER: 7061 } },
  conflicts: 16,
  sources: [],
  // Values from data/hydro/huc10_boundary_check.json (two types shown).
  huc10_check: {
    file: { path: 'data/hydro/huc10_boundary_check.json', byte_sha256: 'c3fdc472dc633c66582d045fd7e4ea06f8e6adedfdeda8c6b59141382dd54db6', rows: 845 },
    generated_at: '2026-12-15T14:04:30Z',
    statement: "Placement check of the hydro inventory's HUC10s against the full-resolution WBD. A HUC10 is not a flow path, and SAME_WATERSHED is never exposure.",
    band_m: 41.9,
    wbd: { byte_sha256: '8c6e1c15cfe6280e13e46bb509895aca0aed9b37414c59236e210d9191e65ae7', pinned_sha256: '8c6e1c15cfe6280e13e46bb509895aca0aed9b37414c59236e210d9191e65ae7', matches_surface_receipt: true, huc10s: 29, evidence_tier: 'T1' },
    accuracy_codes: { byte_sha256: 'fdd3754df27c4a9fc73ff3f0136740bb05b04be7344ce10a133c7759cf62dc9b', evidence_tier: 'T1' },
    inputs: [
      { path: 'data/geo/pr_watersheds.geojson', byte_sha256: '789f57f9909785b0c0b5f56c0ba2c5f63b43db3d18eefa1aa1f9461b1a4caa45', matches_committed_file: true },
      { path: 'data/hydro/features_gauge.jsonl', byte_sha256: 'd'.repeat(64), rows: 1585, matches_committed_file: true },
      { path: 'data/hydro/features_treatment_plant.jsonl', byte_sha256: 'e'.repeat(64), rows: 114, matches_committed_file: true },
    ],
    current: true,
    counts: {
      by_type: {
        gauge: { located: 1585, AGREES: 1513, AGREES_NEAR_BOUNDARY: 67, DIFFERS_UNRESOLVED: 5 },
        treatment_plant: { located: 114, AGREES: 106, AGREES_NEAR_BOUNDARY: 8 },
      },
      total: { located: 1699, AGREES: 1619, AGREES_NEAR_BOUNDARY: 75, DIFFERS_UNRESOLVED: 5 },
    },
    usgs_huc_crosscheck: { gauge: { agrees_with_both: 1430, agrees_with_full: 3, agrees_with_simplified: 2, agrees_with_neither: 62, huc8_only: 74 } },
  },
}
const AQUIFERS = { total: 2, items: [
  { feature_id: 'AQ:USGS_AQFR:110SCPL', feature_type: 'aquifer', display_name: 'South Coastal Plain Alluvial Aquifer', sources: ['usgs_aquifer_codes'], member_wells: { AUTHORITATIVE: 145, DERIVED_TOPOLOGICAL: 0 } },
  { feature_id: 'AQ:HA730:115:main:c42', feature_type: 'aquifer', display_name: 'Alluvial-valley aquifer', sources: ['usgs_ha730_aquifers_pr'], island: 'main', municipios: ['Carolina', 'San Juan', 'Toa Baja'], area_km2: 203.201, name_is_source_class_only: true, member_wells: { AUTHORITATIVE: 0, DERIVED_TOPOLOGICAL: 412 } },
] }
const WELLS = { total: 2, offset: 0, limit: 50, items: [
  { feature_id: 'WELL:USGS:175947066130601', feature_type: 'well', display_name: 'PIEZOMETER AGUIRRE HW 5B, SALINAS, PR', sources: ['usgs_monitoring_locations', 'wqp_wells'], aquifer_code: '110SCPL', lat: 17.994133, lon: -66.216, located: true, monitoring: { state: 'READINGS_ABSENT_ON_SERVER', last_observed_date: null } },
  { feature_id: 'WELL:SDWIS:PR0003373:1312', feature_type: 'well', display_name: 'CABO ROJO I', sources: ['epa_sdwis_wells'], located: false, monitoring: { state: 'NO_DATA', last_observed_date: null } },
] }
const SPRINGS = { total: 1, offset: 0, limit: 50, items: [
  { feature_id: 'SPRING:GNIS:1611576', feature_type: 'spring', display_name: 'Ojo de Agua', sources: ['usgs_gnis_names'], lat: 18.4, lon: -66.6, located: true },
] }
const STREAMS = { total: 1, offset: 0, limit: 50, items: [
  { feature_id: 'STREAM:NHD:26446092', feature_type: 'stream', display_name: 'Río Grande de Loíza', sources: ['usgs_nhd_flowlines'], flow_type: 'stream/river', lengthkm: 0.853, huc8: '21010005', lat: 18.3, lon: -65.9, located: true },
] }
const DAMS = { total: 1, offset: 0, limit: 50, items: [
  { feature_id: 'DAM:NID:PR00003', feature_type: 'dam', display_name: 'Lucchetti Dam', sources: ['usace_nid'], nid_id: 'PR00003', purpose: 'Irrigation', river: 'Yauco River', year_completed: '1952', lat: 18.091787, lon: -66.864526, located: true },
] }
const WETLANDS = { total: 1, offset: 0, limit: 50, items: [
  { feature_id: 'WETLAND:NWI:0000F43A-65EA-4423-A8C7-EB54E93F16EE', feature_type: 'wetland', display_name: 'Freshwater Forested/Shrub Wetland', name_is_source_class_only: true, sources: ['usfws_nwi'], wetland_type: 'Freshwater Forested/Shrub Wetland', nwi_code: 'PFO3A', acres: 2.206, huc8: '21010005', lat: 18.353982, lon: -65.700823, located: true },
] }
const CONFLICTS = { total: 1, items: [{
  conflict_id: 'HYC_1', attribute: 'south_coast_aquifer_units', kind: 'classification', resolution: 'UNRESOLVED_SHOWN', feature_ids: [],
  values_by_claim: [{ source_key: 'usgs_ha730_aquifers_pr', value: "one 'South coast aquifer'" }, { source_key: 'drna_pira_2016', value: 'independent valley aquifers' }],
}] }
const CANDIDATES = { total: 1, items: [{
  link_id: 'HYL_1', link_type: 'CANDIDATE_SAME_FEATURE', from: 'WELL:WQP:PREQB_GW-PAJUIL', to: 'WELL:USGS:182556066472400', from_name: 'PAJUIL', to_name: 'PAJUIL 3 WELL, HATILLO, PR', evidence_classes: ['NORMALIZED_NAME', 'PROXIMITY'], identity_tier: 'I4', distance_m: 82.8, adjudication_state: 'CANDIDATE_NOT_IDENTITY',
}] }
const DETAIL = {
  feature: { ...WELLS.items[0], identity_evidence: [] },
  claims: [{ claim_id: 'HCL_a', source_key: 'usgs_monitoring_locations', name_raw: 'PIEZOMETER AGUIRRE HW 5B, SALINAS, PR', evidence_tier: 'T1', extraction_method: 'parsed', source_feature_id: '175947066130601', lat: 17.994133, lon: -66.216, manifestation_sha256: 'a'.repeat(64) },
    { claim_id: 'HCL_b', source_key: 'wqp_wells', name_raw: 'PIEZOMETER AGUIRRE HW 5B, SALINAS, PR', evidence_tier: 'T2', extraction_method: 'parsed', source_feature_id: 'USGS-175947066130601', lat: 17.99413, lon: -66.2160, manifestation_sha256: 'b'.repeat(64) }],
  links: [{ link_id: 'HYL_w', link_type: 'WELL_IN_AQUIFER', from: 'WELL:USGS:175947066130601', to: 'AQ:USGS_AQFR:110SCPL', edge_class: 'AUTHORITATIVE' }],
  member_wells: { authoritative: 0, polygon_only: 0 },
  conflicts: [],
}
// GET /hydro/features/{id} huc10_check, as the API returns it for these features.
const CHECKED_AT = { band_m: 41.9, current: true, generated_at: '2026-12-15T14:04:30Z' }
const PLANT_CHECK = {
  feature_id: 'PLANT:PRASA:WTP0000131CDM0701', feature_type: 'treatment_plant', state: 'AGREES_NEAR_BOUNDARY',
  simplified_huc10: '2101000204', full_huc10s: ['2101000204'], distance_m: 16.0, nearest_other_huc10: '2101000205',
  accuracy_code: null, accuracy_m: null, usgs_huc: null, usgs_agrees: null, ...CHECKED_AT,
}
const GAUGE_CHECK = {
  feature_id: 'GAUGE:USGS:50093083', feature_type: 'gauge', state: 'DIFFERS_UNRESOLVED',
  simplified_huc10: '2101000405', full_huc10s: ['2101000404'], distance_m: 13.8, nearest_other_huc10: '2101000405',
  accuracy_code: 'S', accuracy_m: 30.9, accuracy_description: 'Accurate to + or - 1 sec.', usgs_huc: '210100040416', usgs_agrees: 'full', ...CHECKED_AT,
}
const withCheck = (huc10_check) => ({ ...DETAIL, huc10_check })

// Shows the router's query string so a test can see what the page put in the URL.
function SearchProbe() {
  return <output data-testid="location-search">{useLocation().search}</output>
}

function renderPage(path = '/hydro-inventory') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}><HydroInventoryPage /><SearchProbe /></MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  client.getHydroSummary.mockResolvedValue(SUMMARY)
  client.getHydroFeatures.mockImplementation((params) => Promise.resolve(
    params.type === 'aquifer' ? AQUIFERS : params.type === 'spring' ? SPRINGS : params.type === 'stream' ? STREAMS
      : params.type === 'dam' ? DAMS : params.type === 'wetland' ? WETLANDS : WELLS))
  client.getHydroFeature.mockResolvedValue(DETAIL)
  client.getHydroConflicts.mockResolvedValue(CONFLICTS)
  client.getHydroCandidates.mockResolvedValue(CANDIDATES)
})

describe('HydroInventoryPage', () => {
  it('shows coverage as ranges and says when readings are absent from the server', async () => {
    renderPage()
    expect(await screen.findByTestId('tile-aquifers')).toHaveTextContent('141–159')
    expect(screen.getByTestId('tile-wells')).toHaveTextContent('7001–7061')
    expect(screen.getByTestId('tile-unlocated')).toHaveTextContent('2081')
    expect(screen.getByTestId('tile-streams')).toHaveTextContent('15881')
    expect(screen.getByTestId('tile-lakes')).toHaveTextContent('4074')
    expect(screen.getByTestId('tile-springs')).toHaveTextContent('223')
    expect(screen.getByText(/property of this server, not of the wells/)).toBeInTheDocument()
  })

  it('lists aquifers with their coded and in-outline wells and flags unnamed map polygons', async () => {
    renderPage()
    const table = await screen.findByRole('table', { name: 'Aquifers' })
    const coded = within(screen.getByTestId('aquifer-AQ:USGS_AQFR:110SCPL'))
    expect(coded.getByText('145')).toBeInTheDocument()
    expect(within(table).getByText('unnamed in the source; labelled by location')).toBeInTheDocument()
  })

  it('lists wells with their sources, and a well without a published location says so', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Wells' }))
    const table = await screen.findByRole('table', { name: 'Wells' })
    expect(within(table).getByText('USGS + Water Quality Portal')).toBeInTheDocument()
    expect(within(table).getByText('not published by the source')).toBeInTheDocument()
    expect(within(table).getByText('USGS aquifer code 110SCPL')).toBeInTheDocument()
    expect(within(table).getByText('Readings not on this server')).toBeInTheDocument()
  })

  it('lists springs with their own sources', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Springs' }))
    const table = await screen.findByRole('table', { name: 'Springs' })
    expect(within(table).getByText('USGS GNIS')).toBeInTheDocument()
    expect(client.getHydroFeatures).toHaveBeenCalledWith(expect.objectContaining({ type: 'spring' }))
  })

  it('lists surface features by type with type-specific details', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Surface water' }))
    const table = await screen.findByRole('table', { name: 'Stream reaches' })
    expect(within(table).getByText('stream/river · 0.853 km · HUC8 21010005')).toBeInTheDocument()
    expect(within(table).getByText('USGS NHD')).toBeInTheDocument()
  })

  it('lists water infrastructure from the official registries and says the PRASA layer is a 2020 snapshot', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Water infrastructure' }))
    const table = await screen.findByRole('table', { name: 'Dams' })
    expect(within(table).getByText('PR00003 · Irrigation · Yauco River · completed 1952')).toBeInTheDocument()
    expect(within(table).getByText('USACE NID')).toBeInTheDocument()
    expect(screen.getByText(/May 2020 snapshot/)).toBeInTheDocument()
    expect(screen.getByText(/published by HORNE LLP, not by PRASA/)).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Infrastructure feature type' })).toBeInTheDocument()
  })

  it('lists NWI wetlands with their class and states the mapping vintage', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Wetlands' }))
    const table = await screen.findByRole('table', { name: 'Wetlands' })
    expect(within(table).getByText('Freshwater Forested/Shrub Wetland · PFO3A · 2.206 ac')).toBeInTheDocument()
    expect(screen.getByText(/1980s imagery/)).toBeInTheDocument()
    expect(client.getHydroFeatures).toHaveBeenCalledWith(expect.objectContaining({ type: 'wetland' }))
  })

  it('opens a feature and shows what each source says about it', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Wells' }))
    fireEvent.click(await screen.findByRole('button', { name: 'PIEZOMETER AGUIRRE HW 5B, SALINAS, PR' }))
    const detail = await screen.findByTestId('feature-detail')
    expect(within(detail).getByText('What each source says (2)')).toBeInTheDocument()
    expect(within(detail).getByText('Water Quality Portal')).toBeInTheDocument()
    expect(client.getHydroFeature).toHaveBeenCalledWith('WELL:USGS:175947066130601')
    // The open feature is in the URL, so the view can be linked to and shared.
    expect(screen.getByTestId('location-search')).toHaveTextContent('?feature=WELL%3AUSGS%3A175947066130601')
  })

  it('opens the feature named in ?feature= (alert intake and plant links land here) and closing it clears the URL', async () => {
    renderPage('/hydro-inventory?feature=INTAKE%3APRASA%3AWI0000003AAA0701')
    const detail = await screen.findByTestId('feature-detail')
    expect(client.getHydroFeature).toHaveBeenCalledWith('INTAKE:PRASA:WI0000003AAA0701')
    expect(within(detail).getByText('What each source says (2)')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close detail' }))
    expect(screen.queryByTestId('feature-detail')).not.toBeInTheDocument()
    expect(screen.getByTestId('location-search')).toBeEmptyDOMElement()
  })

  it('opens no detail without ?feature=', async () => {
    renderPage()
    await screen.findByRole('table', { name: 'Aquifers' })
    expect(screen.queryByTestId('feature-detail')).not.toBeInTheDocument()
    expect(client.getHydroFeature).not.toHaveBeenCalled()
  })

  it('shows source disagreements unresolved and candidates as unmerged', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Conflicts' }))
    const conflict = await screen.findByTestId('conflict')
    expect(conflict).toHaveTextContent('south coast aquifer units')
    expect(conflict).toHaveTextContent('unresolved, shown')
    fireEvent.click(screen.getByRole('button', { name: 'Candidates' }))
    expect(await screen.findByText(/None is merged: a name and a distance are not identity/)).toBeInTheDocument()
    expect(screen.getByTestId('candidate')).toHaveTextContent('82.8 m')
  })

  it('states the datum decision and what is not enumerated yet', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Sources & coverage' }))
    const panel = await screen.findByTestId('hydro-sources')
    expect(panel).toHaveTextContent('209.5 m north')
    expect(panel).toHaveTextContent('spring, stream')
  })

  it('shows a feature near a HUC10 boundary, and that the source publishes no coordinate accuracy', async () => {
    client.getHydroFeature.mockResolvedValue(withCheck(PLANT_CHECK))
    renderPage('/hydro-inventory?feature=PLANT%3APRASA%3AWTP0000131CDM0701')
    const note = await screen.findByTestId('feature-huc10-check')
    expect(note).toHaveAccessibleName('HUC10 boundary check')
    expect(note).toHaveTextContent('Near a HUC10 boundary')
    expect(note).toHaveTextContent('Full-resolution WBD: HUC10 2101000204 · inventory (simplified polygons): HUC10 2101000204')
    expect(note).toHaveTextContent('16 m from HUC10 2101000205')
    expect(note).toHaveTextContent('The source publishes no coordinate accuracy.')
    expect(note).toHaveTextContent('simplification band 41.9 m. A placement check, not a flow path.')
  })

  it('shows a gauge the two resolutions place differently as unresolved, with its USGS accuracy code and published HUC', async () => {
    client.getHydroFeature.mockResolvedValue(withCheck(GAUGE_CHECK))
    renderPage('/hydro-inventory?feature=GAUGE%3AUSGS%3A50093083')
    const note = await screen.findByTestId('feature-huc10-check')
    expect(note).toHaveTextContent('HUC10 placement unresolved')
    expect(note).toHaveTextContent('Full-resolution WBD: HUC10 2101000404 · inventory (simplified polygons): HUC10 2101000405')
    expect(note).toHaveTextContent('Coordinates accurate to ±30.9 m (USGS code S: Accurate to + or - 1 sec.)')
    expect(note).toHaveTextContent('USGS publishes HUC 210100040416 for this site, which agrees with the full-resolution placement.')
  })

  it('says a feature the check does not list is clear of every boundary, and says when the check is older than the inventory', async () => {
    client.getHydroFeature.mockResolvedValue(withCheck({ feature_id: 'WELL:USGS:175947066130601', state: 'AGREES', ...CHECKED_AT }))
    const { unmount } = renderPage('/hydro-inventory?feature=WELL%3AUSGS%3A175947066130601')
    let note = await screen.findByTestId('feature-huc10-check')
    expect(note).toHaveTextContent('HUC10 placement holds at full resolution')
    expect(note).toHaveTextContent('farther than 41.9 m')
    unmount()
    client.getHydroFeature.mockResolvedValue(withCheck({ feature_id: 'WELL:USGS:175947066130601', state: 'NOT_CHECKED', ...CHECKED_AT, current: false }))
    renderPage('/hydro-inventory?feature=WELL%3AUSGS%3A175947066130601')
    note = await screen.findByTestId('feature-huc10-check')
    expect(note).toHaveTextContent('Not checked against the current inventory')
    expect(note).toHaveTextContent('re-run scripts/check_hydro_huc10_boundaries.py')
  })

  it('shows no HUC10 note for a feature the inventory does not place in a HUC10', async () => {
    renderPage('/hydro-inventory?feature=WELL%3AUSGS%3A175947066130601')
    await screen.findByTestId('feature-detail')
    expect(screen.queryByTestId('feature-huc10-check')).not.toBeInTheDocument()
  })

  it('shows the HUC10 boundary check in Sources & coverage: source hash, band, counts and inputs', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Sources & coverage' }))
    const block = await screen.findByTestId('huc10-boundary-check')
    expect(block).toHaveTextContent('sha256 8c6e1c15cfe6…, the bytes the simplified polygons were made from')
    expect(block).toHaveTextContent('Simplification band: 41.9 m')
    const row = within(block).getByRole('row', { name: /^gauge/ })
    expect(within(row).getAllByRole('cell').map((c) => c.textContent)).toEqual(['1585', '1513', '67', '0', '5', '0'])
    expect(within(block).getByRole('row', { name: /^All placed features/ })).toHaveTextContent('1699')
    expect(block).toHaveTextContent('gauges 1430 agree with both, 3 with full resolution only, 2 with the simplified polygons only, 62 with neither, 74 HUC8 only')
    expect(block).toHaveTextContent('All 3 input files match what the check read.')
    expect(block).toHaveTextContent('data/hydro/huc10_boundary_check.json · sha256 c3fdc472dc63… · 845 listed features · checked 2026-12-15')
  })

  it('flags inputs that changed after the check', async () => {
    const stale = { ...SUMMARY.huc10_check, current: false,
      inputs: SUMMARY.huc10_check.inputs.map((i, n) => (n === 1 ? { ...i, matches_committed_file: false } : i)) }
    client.getHydroSummary.mockResolvedValue({ ...SUMMARY, huc10_check: stale })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Sources & coverage' }))
    const block = await screen.findByTestId('huc10-boundary-check')
    expect(within(block).getByRole('status')).toHaveTextContent('Changed since the check: data/hydro/features_gauge.jsonl. Re-run scripts/check_hydro_huc10_boundaries.py.')
  })

  it('says when no HUC10 boundary check is committed', async () => {
    client.getHydroSummary.mockResolvedValue({ ...SUMMARY, huc10_check: null })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Sources & coverage' }))
    expect(await screen.findByTestId('huc10-boundary-check')).toHaveTextContent('No HUC10 boundary check is committed on this server.')
  })

  it('has no detectable accessibility violations with the HUC10 check open', async () => {
    client.getHydroFeature.mockResolvedValue(withCheck(GAUGE_CHECK))
    const { container } = renderPage('/hydro-inventory?feature=GAUGE%3AUSGS%3A50093083')
    await screen.findByTestId('feature-huc10-check')
    fireEvent.click(screen.getByRole('button', { name: 'Sources & coverage' }))
    await screen.findByTestId('huc10-boundary-check')
    expect(await axe(container)).toHaveNoViolations()
  })

  it('offers a retry when the inventory cannot be read', async () => {
    client.getHydroSummary.mockRejectedValueOnce(new Error('HTTP 503 from /hydro/inventory/summary'))
    renderPage()
    expect(await screen.findByText(/Inventory unavailable: HTTP 503/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry inventory' }))
    expect(await screen.findByTestId('tile-aquifers')).toBeInTheDocument()
  })

  it('has no detectable accessibility violations', async () => {
    const { container } = renderPage()
    await screen.findByRole('table', { name: 'Aquifers' })
    expect(await axe(container)).toHaveNoViolations()
  })
})
