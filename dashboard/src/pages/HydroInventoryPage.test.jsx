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
    file: { path: 'data/hydro/huc10_boundary_check.json', byte_sha256: '7c8e22ade905f8bbb0a3f3045b500a301ba3efc2823b6274fa4b21987a1a319f', rows: 1341 },
    generated_at: '2026-12-28T22:23:41Z',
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
    usgs_huc_verdicts: {
      gauge: { huc10: { agrees: 1435, beyond_accuracy: 24, retired_code: 23, within_accuracy: 15 },
        huc8: { agrees: 4, beyond_accuracy: 62, no_accuracy: 2, retired_code: 4, within_accuracy: 2 }, region_only: 0 },
      well: { huc10: { agrees: 4706, beyond_accuracy: 88, retired_code: 193, within_accuracy: 16 },
        huc8: { agrees: 4, beyond_accuracy: 426, retired_code: 1 }, region_only: 2 },
    },
    usgs_retired_codes: [
      { code: '21010006', level: 8, sites: 5, by_type: { gauge: 4, well: 1 }, full_huc10s: { 2101000403: 2, 2101000505: 1, 2101000506: 1, outside: 1 } },
      { code: '2101000601', level: 10, sites: 135, by_type: { gauge: 16, spring: 1, well: 118 }, full_huc10s: { 2101000801: 135 } },
    ],
    usgs_huc_codes: { url: 'https://api.waterdata.usgs.gov/ogcapi/v0/collections/hydrologic-unit-codes/items?f=json', byte_sha256: 'c5b530ca4a399a3c337881fba32e3055e91556619556a0a2a9785956b7273aad',
      bytes: 48731, codes: 264, matches_wbd_huc10_and_huc8: true, evidence_tier: 'T1' },
    polygon_area_floor_m2: 0.01,
    polygon_overlap: {
      reservoir: { polygon: 653, point_only: 153, verdicts: { one_huc10: 644, spans_point_majority: 9 }, slivers_below_floor: 0, with_outside_share: 0 },
      waterbody: { polygon: 4889, point_only: 60, verdicts: { one_huc10: 4767, spans_point_majority: 122 }, slivers_below_floor: 1, with_outside_share: 0 },
    },
    polygon_sources: {
      nhd_waterbodies: { url: 'https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer/12/query?where=1%3D1', matches_surface_receipt: true, polygons: 3869, claims: 3869,
        points_reproduced: 3869, features_checked: 3869, evidence_tier: 'T1',
        pages: [{ byte_sha256: '99f1a0c8a7e9b537c8dc728f6b75ce6e846545371e61383532653ea08f365883', bytes: 3316844, features: 1000 }, { byte_sha256: 'ed778c73ea51338d6576fb5992b189f2b94d9f3d5e199f46c1af520d6b0b3e6c', bytes: 42, features: 0 }] },
      nwi_waterbodies: { url: 'https://fwspublicservices.wim.usgs.gov/wetlandsmapservice/rest/services/Wetlands/MapServer/0/query', where: "WETLAND_TYPE IN ('Freshwater Pond','Lake')",
        identity: "No receipt pins this query: the polygon ids equal the claims' GlobalIDs and every claim's point is reproduced from its polygon.",
        polygons: 1673, claims: 1673, points_reproduced: 1673, features_checked: 1673, evidence_tier: 'T1',
        pages: [{ byte_sha256: '9d373d1064db' + '0'.repeat(52), bytes: 826681, features: 500 }] },
    },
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
  accuracy_code: null, accuracy_m: null, usgs_huc: null, usgs_agrees: null, usgs_level: null, usgs_verdict: null, usgs_distance_m: null, ...CHECKED_AT,
}
const GAUGE_CHECK = {
  feature_id: 'GAUGE:USGS:50093083', feature_type: 'gauge', state: 'DIFFERS_UNRESOLVED',
  simplified_huc10: '2101000405', full_huc10s: ['2101000404'], distance_m: 13.8, nearest_other_huc10: '2101000405',
  accuracy_code: 'S', accuracy_m: 30.9, accuracy_description: 'Accurate to + or - 1 sec.', usgs_huc: '210100040416', usgs_agrees: 'full',
  usgs_level: 10, usgs_verdict: 'agrees', usgs_distance_m: null, ...CHECKED_AT,
}
// Rows of data/hydro/huc10_boundary_check.json, one per verdict on the USGS-published HUC.
const usgsRow = (row) => ({ feature_type: 'gauge', accuracy_code: 'S', accuracy_m: 30.9, accuracy_description: 'Accurate to + or - 1 sec.', ...row, ...CHECKED_AT })
const USGS_ROWS = {
  beyond10: usgsRow({ feature_id: 'GAUGE:USGS:175825067021600', state: 'AGREES', simplified_huc10: '2101000406', full_huc10s: ['2101000406'], distance_m: 59.3,
    nearest_other_huc10: '2101000401', usgs_huc: '210100040108', usgs_agrees: 'neither', usgs_level: 10, usgs_verdict: 'beyond_accuracy', usgs_distance_m: 59.3 }),
  beyond8: usgsRow({ feature_id: 'GAUGE:USGS:175812067120900', state: 'AGREES', simplified_huc10: '2101000401', full_huc10s: ['2101000401'], distance_m: 1093.3,
    nearest_other_huc10: '2101000406', usgs_huc: '21010003', usgs_agrees: null, usgs_level: 8, usgs_verdict: 'beyond_accuracy', usgs_distance_m: 8357.6 }),
  within10: usgsRow({ feature_id: 'GAUGE:USGS:182940066234800', state: 'AGREES_NEAR_BOUNDARY', simplified_huc10: '2101000201', full_huc10s: ['2101000201'], distance_m: 11.1,
    nearest_other_huc10: '2101000206', accuracy_code: '5', accuracy_m: 15.4, accuracy_description: 'Accurate to + or - .5 sec (PLGR/PPS GPS).',
    usgs_huc: '210100020600', usgs_agrees: 'neither', usgs_level: 10, usgs_verdict: 'within_accuracy', usgs_distance_m: 11.1 }),
  retired10: usgsRow({ feature_id: 'GAUGE:USGS:180530067563000', state: 'AGREES', simplified_huc10: '2101000701', full_huc10s: ['2101000701'], distance_m: 52260.5,
    nearest_other_huc10: '2101000702', usgs_huc: '210100060302', usgs_agrees: 'neither', usgs_level: 10, usgs_verdict: 'retired_code', usgs_distance_m: null }),
  noAccuracy8: usgsRow({ feature_id: 'GAUGE:USGS:50043950', state: 'AGREES', simplified_huc10: '2101000507', full_huc10s: ['2101000507'], distance_m: 2487.2,
    nearest_other_huc10: '2101000506', accuracy_code: null, accuracy_m: null, accuracy_description: undefined,
    usgs_huc: '21010004', usgs_agrees: null, usgs_level: 8, usgs_verdict: 'no_accuracy', usgs_distance_m: 11838.1 }),
}
const withCheck = (huc10_check) => ({ ...DETAIL, huc10_check })
// A waterbody or reservoir and its check, as GET /hydro/features/{id} returns them.
// Copied from data/hydro/features_waterbody.jsonl: an unnamed NHD swamp/marsh.
const POND = { feature_id: 'WATERBODY:NHD:26388753', feature_type: 'waterbody', sources: ['usgs_nhd_waterbodies'], water_type: 'swamp/marsh', areasqkm: 0.0261,
  lat: 17.944761, lon: -66.921406, huc10: '2101000406', location_source: 'usgs_nhd_waterbodies', claim_ids: [] }
const pondCheck = (row) => ({ feature_id: POND.feature_id, feature_type: 'waterbody', state: 'AGREES', polygon_source: 'nhd_waterbodies', ...row, ...CHECKED_AT })
const withPond = (huc10_check, feature = POND) => ({ ...DETAIL, feature, huc10_check })
const OVERLAP_ROWS = {
  // data/hydro/huc10_boundary_check.json: placed in 2101000406 by the simplified polygons, its point in 2101000401 at full resolution.
  majority: pondCheck({ state: 'DIFFERS_UNRESOLVED', simplified_huc10: '2101000406', full_huc10s: ['2101000401'], distance_m: 0.8, nearest_other_huc10: '2101000406',
    accuracy_code: null, accuracy_m: null, overlap: 'spans_point_majority', area_shares: [['2101000401', 0.9993], ['2101000406', 0.0007]], outside_share: 0,
    outside_reach_m: 0.1, area_m2: 26085.9 }),
  // CONSTRUCTED: the verdicts the committed ledger holds no example of.
  minority: pondCheck({ simplified_huc10: '2101000406', full_huc10s: ['2101000406'], distance_m: 160.2, nearest_other_huc10: '2101000401', accuracy_code: null, accuracy_m: null,
    overlap: 'spans_point_minority', area_shares: [['2101000401', 0.7241], ['2101000406', 0.2759]], outside_share: 0, outside_reach_m: 410.5, area_m2: 6400 }),
  unlisted: pondCheck({ overlap: 'one_huc10', area_shares: null, outside_share: null, outside_reach_m: null, area_m2: null }),
  coastal: pondCheck({ simplified_huc10: '2101000406', full_huc10s: ['2101000406'], distance_m: 900, nearest_other_huc10: '2101000401', accuracy_code: null, accuracy_m: null,
    overlap: 'one_huc10', area_shares: [['2101000406', 0.9]], outside_share: 0.1, outside_reach_m: 111.2, area_m2: 1200 }),
  outside: pondCheck({ state: 'OUTSIDE_BOTH', simplified_huc10: null, full_huc10s: [], distance_m: 8000, nearest_other_huc10: '2101000406', outline_m: 900,
    accuracy_code: null, accuracy_m: null, overlap: 'outside_huc10s', area_shares: [], outside_share: 1, outside_reach_m: null, area_m2: 500 }),
  stale: pondCheck({ state: 'NOT_CHECKED', overlap: null, area_shares: null, outside_share: null, outside_reach_m: null, area_m2: null, current: false }),
}
const SPANNING = { total: 1, offset: 0, limit: 50, huc10_check_current: true, items: [
  { feature_id: POND.feature_id, feature_type: 'waterbody', sources: ['usgs_nhd_waterbodies'], water_type: 'swamp/marsh', areasqkm: 0.0261,
    lat: POND.lat, lon: POND.lon, huc10: '2101000406', located: true,
    overlap_check: { overlap: 'spans_point_majority', area_shares: [['2101000401', 0.9993], ['2101000406', 0.0007]], outside_share: 0, outside_reach_m: 0.1,
      area_m2: 26085.9, polygon_source: 'nhd_waterbodies' } }] }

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
    const placement = within(block).getByRole('table', { name: 'HUC10 boundary check' })
    const row = within(placement).getByRole('row', { name: /^gauge/ })
    expect(within(row).getAllByRole('cell').map((c) => c.textContent)).toEqual(['1585', '1513', '67', '0', '5', '0'])
    expect(within(placement).getByRole('row', { name: /^All placed features/ })).toHaveTextContent('1699')
    expect(block).toHaveTextContent('All 3 input files match what the check read.')
    expect(block).toHaveTextContent('data/hydro/huc10_boundary_check.json · sha256 7c8e22ade905… · 1341 listed features · checked 2026-12-28')
  })

  it('shows the verdicts on USGS-published site HUCs by type and level, with the code table and the retired codes', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Sources & coverage' }))
    const block = await screen.findByTestId('usgs-huc-check')
    expect(block).toHaveTextContent("checked against USGS's own current code table (sha256 c5b530ca4a39…, 264 codes, the same HUC8s and HUC10s as the WBD layer)")
    expect(block).toHaveTextContent('never used to place a feature or decide a state')
    const table = within(block).getByRole('table', { name: 'USGS-published HUC check' })
    const cells = (name) => within(within(table).getByRole('row', { name })).getAllByRole('cell').map((c) => c.textContent)
    expect(cells(/^gauge · HUC10/)).toEqual(['1435', '15', '24', '0', '23'])
    expect(cells(/^gauge · HUC8 only/)).toEqual(['4', '2', '62', '2', '4'])
    expect(cells(/^All sites · HUC10/)).toEqual(['6141', '31', '112', '0', '216'])
    expect(cells(/^All sites · HUC8 only/)).toEqual(['8', '2', '488', '2', '5'])
    expect(block).toHaveTextContent('2 more sites carry only the region code, which is not compared.')
    expect(block).toHaveTextContent('Retired codes, not compared: HUC8 21010006, 5 sites (2 in HUC10 2101000403, 1 in HUC10 2101000505, 1 in HUC10 2101000506, 1 outside every HUC10); HUC10 2101000601, 135 sites (135 in HUC10 2101000801).')
    expect(block).toHaveTextContent('not a crosswalk USGS publishes')
    expect(screen.queryByText(/62 with neither/)).not.toBeInTheDocument()
  })

  it('still words a check written before USGS verdicts with its HUC10 cross-check', async () => {
    const { usgs_huc_verdicts: _v, usgs_retired_codes: _r, usgs_huc_codes: _c, ...older } = SUMMARY.huc10_check
    client.getHydroSummary.mockResolvedValue({ ...SUMMARY, huc10_check: older })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Sources & coverage' }))
    const block = await screen.findByTestId('huc10-boundary-check')
    expect(block).toHaveTextContent('gauges 1430 agree with both, 3 with full resolution only, 2 with the simplified polygons only, 62 with neither, 74 HUC8 only')
    expect(screen.queryByTestId('usgs-huc-check')).not.toBeInTheDocument()
  })

  it.each([
    ['beyond10', 'USGS publishes HUC 210100040108 for this site: HUC10 2101000401 is 59.3 m from this site at full resolution, beyond the stated ±30.9 m coordinate accuracy. The cause is not established.'],
    ['beyond8', 'USGS publishes HUC 21010003 for this site: HUC8 21010003 is 8.4 km from this site at full resolution, beyond the stated ±30.9 m coordinate accuracy.'],
    ['within10', 'USGS publishes HUC 210100020600 for this site: HUC10 2101000206 is 11.1 m from this site at full resolution, within the stated ±15.4 m coordinate accuracy.'],
    ['retired10', "USGS publishes HUC 210100060302 for this site, but USGS’s own current code table no longer holds HUC10 2101000603, so it is not compared. At full resolution the site lies in HUC10 2101000701."],
    ['noAccuracy8', 'USGS publishes HUC 21010004 for this site: HUC8 21010004 is 11.8 km from this site at full resolution, and the coordinates carry no published accuracy.'],
  ])('words the %s verdict on the USGS-published HUC in the feature detail', async (key, sentence) => {
    client.getHydroFeature.mockResolvedValue(withCheck(USGS_ROWS[key]))
    renderPage(`/hydro-inventory?feature=${encodeURIComponent(USGS_ROWS[key].feature_id)}`)
    expect(await screen.findByTestId('feature-huc10-check')).toHaveTextContent(sentence)
  })

  it('says an unlisted site whose USGS HUC agrees names its placement, and a region-only code is not compared', async () => {
    const unlisted = { feature_id: 'WELL:USGS:175947066130601', state: 'AGREES', usgs_huc: '210100040411', usgs_level: 10, usgs_verdict: 'agrees', usgs_distance_m: null, ...CHECKED_AT }
    client.getHydroFeature.mockResolvedValue(withCheck(unlisted))
    const { unmount } = renderPage('/hydro-inventory?feature=WELL%3AUSGS%3A175947066130601')
    expect(await screen.findByTestId('feature-huc10-check')).toHaveTextContent('USGS publishes HUC 210100040411 for this site, which names the HUC10 it is placed in.')
    unmount()
    client.getHydroFeature.mockResolvedValue(withCheck({ ...unlisted, usgs_huc: '2101', usgs_level: null, usgs_verdict: null }))
    renderPage('/hydro-inventory?feature=WELL%3AUSGS%3A175947066130601')
    expect(await screen.findByTestId('feature-huc10-check')).toHaveTextContent('USGS publishes only the region code 2101 for this site, which is not compared.')
  })

  it('lists the sites behind a USGS HUC verdict with the filter on the wells list', async () => {
    const RETIRED = { total: 1, offset: 0, limit: 50, huc10_check_current: true, items: [
      { ...WELLS.items[0], feature_id: 'WELL:USGS:180818065254300', display_name: 'ISLA DE VIEQUES WELL', lat: 18.138, lon: -65.42, huc10: '2101000801',
        usgs_huc_check: { usgs_huc: '210100060101', usgs_level: 10, usgs_verdict: 'retired_code', usgs_distance_m: null } }] }
    client.getHydroFeatures.mockImplementation((params) => Promise.resolve(params.usgs_huc ? RETIRED : WELLS))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Wells' }))
    const group = await screen.findByRole('group', { name: 'USGS HUC' })
    expect(within(group).getByRole('button', { name: 'Any USGS HUC' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(group).getByRole('button', { name: 'Retired code' }))
    expect(await screen.findByText('ISLA DE VIEQUES WELL')).toBeInTheDocument()
    expect(client.getHydroFeatures).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'well', usgs_huc: 'retired_code', offset: 0 }))
    expect(screen.getByTestId('usgs-huc-filter-note')).toHaveTextContent('Wells whose USGS-published HUC is no longer in USGS’s own current code table, from the HUC10 boundary check.')
    expect(screen.getAllByTestId('well-row')[0]).toHaveTextContent('HUC10 2101000801 · USGS HUC 210100060101: retired code')
    fireEvent.click(within(group).getByRole('button', { name: 'Differs' }))
    await vi.waitFor(() => expect(client.getHydroFeatures).toHaveBeenLastCalledWith(expect.objectContaining({ usgs_huc: 'differs' })))
    fireEvent.click(within(group).getByRole('button', { name: 'Any USGS HUC' }))
    await vi.waitFor(() => expect(client.getHydroFeatures).toHaveBeenLastCalledWith(expect.objectContaining({ usgs_huc: undefined })))
  })

  it('says when the filtered list comes from a check older than the inventory', async () => {
    client.getHydroFeatures.mockImplementation((params) => Promise.resolve(params.usgs_huc ? { ...WELLS, huc10_check_current: false } : WELLS))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Wells' }))
    fireEvent.click(within(await screen.findByRole('group', { name: 'USGS HUC' })).getByRole('button', { name: 'Agrees' }))
    expect(await screen.findByTestId('usgs-huc-filter-note')).toHaveTextContent('The check is older than the inventory, so a site it does not list is not shown as agreeing.')
  })

  it('offers the USGS HUC filter only on lists USGS codes, and only when the check has verdicts', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Surface water' }))
    await screen.findByText('Río Grande de Loíza')
    expect(screen.queryByRole('group', { name: 'USGS HUC' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Gauges' }))
    expect(await screen.findByRole('group', { name: 'USGS HUC' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Springs' }))
    expect(await screen.findByRole('group', { name: 'USGS HUC' })).toBeInTheDocument()
  })

  it('hides the USGS HUC filter when no check with verdicts is committed', async () => {
    client.getHydroSummary.mockResolvedValue({ ...SUMMARY, huc10_check: null })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Wells' }))
    await screen.findByText('CABO ROJO I')
    expect(screen.queryByRole('group', { name: 'USGS HUC' })).not.toBeInTheDocument()
  })

  it('shows how the waterbody and reservoir polygons divide among the HUC10s in Sources & coverage', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Sources & coverage' }))
    const block = await screen.findByTestId('polygon-overlap-check')
    expect(block).toHaveTextContent('a share counting from 0.01 m². The area is evidence and never changes a placement or a state.')
    expect(block).toHaveTextContent('NHD waterbodies: 2 pages (first sha256 99f1a0c8a7e9…), 3869 polygons, the bytes the surface receipt pinned.')
    expect(block).toHaveTextContent("NWI ponds and lakes (WETLAND_TYPE IN ('Freshwater Pond','Lake')): 1 pages (first sha256 9d373d1064db…), 1673 polygons. No receipt pins this query")
    const table = within(block).getByRole('table', { name: 'Polygon overlap' })
    const cells = (name) => within(within(table).getByRole('row', { name })).getAllByRole('cell').map((c) => c.textContent)
    expect(cells(/^waterbody/)).toEqual(['4889', '60', '4767', '122', '0', '0', '1'])
    expect(cells(/^reservoir/)).toEqual(['653', '153', '644', '9', '0', '0', '0'])
    expect(cells(/^All waterbodies and reservoirs/)).toEqual(['5542', '213', '5411', '131', '0', '0', '1'])
  })

  it('shows no polygon-overlap table for a check written before it', async () => {
    const { polygon_overlap: _o, polygon_sources: _s, polygon_area_floor_m2: _f, ...older } = SUMMARY.huc10_check
    client.getHydroSummary.mockResolvedValue({ ...SUMMARY, huc10_check: older })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Sources & coverage' }))
    await screen.findByTestId('usgs-huc-check')
    expect(screen.queryByTestId('polygon-overlap-check')).not.toBeInTheDocument()
  })

  it.each([
    ['majority', 'Its NHD polygon spans HUC10s 2101000401 (99.93%, holding its point) and 2101000406 (0.07%), reaching 0.1 m beyond HUC10 2101000401.'],
    ['minority', 'Its NHD polygon spans HUC10s 2101000401 (72.41%) and 2101000406 (27.59%, holding its point), reaching 410.5 m beyond HUC10 2101000406. The HUC10 its point was placed in holds less of its area than another; the area is evidence and does not change the placement.'],
    ['unlisted', 'Its NHD polygon lies wholly in HUC10 2101000406.'],
    ['coastal', 'Its NHD polygon lies wholly in HUC10 2101000406, with 10% of it outside every HUC10, reaching 111.2 m beyond HUC10 2101000406.'],
    ['outside', 'Its NHD polygon lies outside every HUC10.'],
    ['stale', 'Its NHD polygon was not measured by area against the current inventory.'],
  ])('words the %s polygon-overlap verdict in the feature detail', async (key, sentence) => {
    client.getHydroFeature.mockResolvedValue(withPond(OVERLAP_ROWS[key]))
    renderPage(`/hydro-inventory?feature=${encodeURIComponent(POND.feature_id)}`)
    expect(await screen.findByTestId('feature-overlap')).toHaveTextContent(sentence)
  })

  it('keeps the point-based state beside the overlap, and says a point-placed reservoir has no polygon to measure', async () => {
    client.getHydroFeature.mockResolvedValue(withPond(OVERLAP_ROWS.majority))
    const { unmount } = renderPage(`/hydro-inventory?feature=${encodeURIComponent(POND.feature_id)}`)
    expect(await screen.findByTestId('feature-huc10-check')).toHaveTextContent('HUC10 placement unresolved')
    unmount()
    const reservoir = { ...POND, feature_id: 'RESERVOIR:REPO:R1', feature_type: 'reservoir', location_source: 'repo_utility_assets' }
    client.getHydroFeature.mockResolvedValue(withPond({ feature_id: 'RESERVOIR:REPO:R1', state: 'AGREES', ...CHECKED_AT }, reservoir))
    renderPage('/hydro-inventory?feature=RESERVOIR%3AREPO%3AR1')
    expect(await screen.findByTestId('feature-overlap')).toHaveTextContent('Placed from a point (Repository assets), with no source polygon to measure by area.')
  })

  it('lists the waterbodies behind an overlap count with the HUC10 overlap filter', async () => {
    client.getHydroFeatures.mockImplementation((params) => Promise.resolve(params.overlap ? SPANNING : params.type === 'stream' ? STREAMS : WELLS))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Surface water' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Waterbodies' }))
    const group = await screen.findByRole('group', { name: 'HUC10 overlap' })
    expect(within(group).getByRole('button', { name: 'Any overlap' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(group).getByRole('button', { name: 'Spans two or more HUC10s' }))
    expect(await screen.findByText('WATERBODY:NHD:26388753')).toBeInTheDocument()
    expect(client.getHydroFeatures).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'waterbody', overlap: 'spans', offset: 0 }))
    expect(screen.getByTestId('overlap-filter-note')).toHaveTextContent('Waterbodies whose source polygon spans two or more HUC10s, from the HUC10 boundary check. Features placed from a point have no polygon and are not listed.')
    expect(screen.getAllByTestId('waterbody-row')[0]).toHaveTextContent('HUC10 2101000406 · polygon spans 2101000401 99.93%, 2101000406 0.07%')
    fireEvent.click(within(group).getByRole('button', { name: 'Point’s HUC10 holds less' }))
    await vi.waitFor(() => expect(client.getHydroFeatures).toHaveBeenLastCalledWith(expect.objectContaining({ overlap: 'spans_point_minority' })))
    fireEvent.click(within(group).getByRole('button', { name: 'Any overlap' }))
    await vi.waitFor(() => expect(client.getHydroFeatures).toHaveBeenLastCalledWith(expect.objectContaining({ overlap: undefined })))
  })

  it('offers the HUC10 overlap filter only on waterbodies and reservoirs, and says when the check is older than the inventory', async () => {
    client.getHydroFeatures.mockImplementation((params) => Promise.resolve(params.overlap ? { ...SPANNING, huc10_check_current: false } : params.type === 'stream' ? STREAMS : WELLS))
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Surface water' }))
    await screen.findByText('Río Grande de Loíza')
    expect(screen.queryByRole('group', { name: 'HUC10 overlap' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reservoirs' }))
    const group = await screen.findByRole('group', { name: 'HUC10 overlap' })
    fireEvent.click(within(group).getByRole('button', { name: 'Wholly in one HUC10' }))
    expect(await screen.findByTestId('overlap-filter-note')).toHaveTextContent('Reservoirs whose source polygon lies wholly in the HUC10 its point was placed in, from the HUC10 boundary check. Features placed from a point have no polygon and are not listed. The check is older than the inventory, so a polygon it does not list is not shown as wholly in one HUC10.')
    fireEvent.click(screen.getByRole('button', { name: 'Gauges' }))
    await screen.findByRole('group', { name: 'USGS HUC' })
    expect(screen.queryByRole('group', { name: 'HUC10 overlap' })).not.toBeInTheDocument()
  })

  it('hides the HUC10 overlap filter when the check measured no polygons', async () => {
    const { polygon_overlap: _o, ...older } = SUMMARY.huc10_check
    client.getHydroSummary.mockResolvedValue({ ...SUMMARY, huc10_check: older })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Surface water' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Waterbodies' }))
    await screen.findByText('CABO ROJO I')
    expect(screen.queryByRole('group', { name: 'HUC10 overlap' })).not.toBeInTheDocument()
  })

  it('has no detectable accessibility violations with the overlap filter applied and a polygon detail open', async () => {
    client.getHydroFeatures.mockImplementation((params) => Promise.resolve(params.overlap ? SPANNING : WELLS))
    client.getHydroFeature.mockResolvedValue(withPond(OVERLAP_ROWS.minority))
    const { container } = renderPage(`/hydro-inventory?feature=${encodeURIComponent(POND.feature_id)}`)
    await screen.findByTestId('feature-overlap')
    fireEvent.click(await screen.findByRole('button', { name: 'Surface water' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Waterbodies' }))
    fireEvent.click(within(await screen.findByRole('group', { name: 'HUC10 overlap' })).getByRole('button', { name: 'Spans two or more HUC10s' }))
    await screen.findByTestId('overlap-filter-note')
    expect(await axe(container)).toHaveNoViolations()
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
    await screen.findByTestId('usgs-huc-check')
    expect(await axe(container)).toHaveNoViolations()
  })

  it('has no detectable accessibility violations with the USGS HUC filter applied', async () => {
    const { container } = renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Wells' }))
    fireEvent.click(within(await screen.findByRole('group', { name: 'USGS HUC' })).getByRole('button', { name: 'Beyond accuracy' }))
    await screen.findByTestId('usgs-huc-filter-note')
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
