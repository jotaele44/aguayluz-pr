import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { axe } from 'vitest-axe'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import PrIomPage from '@/pages/PrIomPage'
import * as client from '@/lib/pr-iom-api'

vi.mock('@/lib/pr-iom-api', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    PrIomError: actual.PrIomError,
    getPrIomSummary: vi.fn(),
    getPrIomComponents: vi.fn(),
    getPrIomReplacement: vi.fn(),
    getPrIomSources: vi.fn(),
    getPrIomPw10710: vi.fn(),
    getPrIomCandidates: vi.fn(),
    getPrIomBinding: vi.fn(),
  }
})

// Shapes mirror server/backend/pr_iom_api.py; rows are copied from research/pr_iom_v0_1.
const SUMMARY = {
  investigation: 'PR-IOM-001',
  reading_rule: 'Every record is an operator statement transcribed from a regulatory filing.',
  completeness_claimed: false,
  records_requests_sent: false,
  captured_at: { component_registry: '2026-12-14', public_source_receipts: '2026-12-14' },
  records: {
    total: 47,
    by_class: { electrical_distribution: 17, thermoelectric_generation: 14, electrical_transmission: 8, industrial_instrumentation: 4, hydroelectric_generation: 4 },
    by_obsolescence_status: { O0_UNVERIFIED: 47 },
    by_identity: { UNVERIFIED: 37, CANDIDATE: 10 },
    with_manufacturer: 2,
  },
  replacement_status: { awarded: 10, funding_denied: 3 },
  sources: { total: 66, by_tier: { T1: 40 }, by_terminal_state: { EXHAUSTED: 30 } },
  manufacturer_candidates: { total: 21, coverage: {} },
  binding_request: { state: 'REQUESTED_NOT_CERTIFIED', facilities: 33 },
  pw10710: { stated_total: 123716610, line_sum: 123716610, lines: 69, linked_lines: 15, linked_value: 56711410, currency: 'USD' },
  plan: { open: 20, partial: 8 },
}
const SOURCES = { sources: [
  { source_id: 'PREB-MI20240005-COLLAB-REPORT-2026-02', publisher: 'Puerto Rico Energy Bureau (PREB)', url: 'https://energia.pr.gov/example.pdf', evidence_tier: 'T1', terminal_state: 'EXHAUSTED', retrieved_utc: '2026-12-14T00:00:00Z', sha256: 'abc123' },
  { source_id: 'PREB-MI20210014-INDEX', publisher: 'Puerto Rico Energy Bureau (PREB)', url: 'https://energia.pr.gov/numero_orden/nepr-mi-2021-0014/', evidence_tier: 'T1', terminal_state: 'EXHAUSTED', retrieved_utc: '2026-11-25T21:36:25Z', sha256: null },
] }
const COMPONENTS = { reading_rule: 'Operator statements only.', records: [
  { component_id: 'AYL_IOM_GEN_FY24CRP_02', infrastructure_class: 'thermoelectric_generation', facility_label: 'Costa Sur / Aguirre', unit_label: 'Costa Sur 5&6, Aguirre 1&2', component_description: 'Condenser circulating water pump vertical motor, 1000 HP', manufacturer: null, operator_condition_claim: 'end_of_life', obsolescence_status: 'O0_UNVERIFIED', identity_verification_status: 'CANDIDATE', evidence_tier: 'T2', source_id: 'PREB-MI20240005-COLLAB-REPORT-2026-02', source_page: 26 },
  { component_id: 'AYL_IOM_PREPA_HYDRO_YAUCO1_GOVERNOR', infrastructure_class: 'hydroelectric_generation', facility_label: 'Yauco 1', unit_label: null, component_description: 'Turbine governor', manufacturer: 'Woodward Governor Company', operator_condition_claim: 'obsolete', obsolescence_status: 'O0_UNVERIFIED', identity_verification_status: 'UNVERIFIED', evidence_tier: 'T2', source_id: 'PREB-MI20210014-INDEX', source_page: null },
] }
const PW = { source_id: 'PREB-MI20240005-COLLAB-REPORT-2026-02', stated_total: 123716610, line_sum: 123716610, version_note: 'As filed in February 2024 (version 2).', lines: [
  { line: 1, plant: 'Costa Sur 5&6/Aguirre 1&2', description: 'Air heater baskets (cold and hot)', unit_cost: 600000, units: 3, total: 1800000, pdf_page: 8, component_ids: [], match_basis: null },
] }
const CANDIDATES = { reading_rule: 'Unit-level OEM, not the component maker.', candidates: [
  { component_id: 'AYL_IOM_GEN_FY24CRP_02', unit_oem_candidate: 'GE', unit_model_candidate: null, inventory_plant: 'Costa Sur', inventory_unit: '5 & 6', identity_verification_status: 'CANDIDATE', fills_record_manufacturer: false, source_id: 'PREB-MI20210014-INDEX', source_location: "sheet 'Summary Totals', row 11", note: 'Unit-level OEM of the generating unit, not the maker of this component.' },
] }
const BINDING = { state: 'REQUESTED_NOT_CERTIFIED', requested_of: 'spiderweb-pr', requests: [
  { facility_label: 'Aguirre Combined Cycle', component_ids: ['AYL_IOM_GEN_FY24CRP_20'], relationship_type: 'located_at', binding: 'REQUESTED_NOT_CERTIFIED' },
] }

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter><PrIomPage /></MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.mocked(client.getPrIomSummary).mockResolvedValue(SUMMARY)
  vi.mocked(client.getPrIomSources).mockResolvedValue(SOURCES)
  vi.mocked(client.getPrIomComponents).mockResolvedValue(COMPONENTS)
  vi.mocked(client.getPrIomReplacement).mockResolvedValue({ entries: [], states: [] })
  vi.mocked(client.getPrIomPw10710).mockResolvedValue(PW)
  vi.mocked(client.getPrIomCandidates).mockResolvedValue(CANDIDATES)
  vi.mocked(client.getPrIomBinding).mockResolvedValue(BINDING)
})

describe('PrIomPage', () => {
  it('states the reading rule and shows the summary counts', async () => {
    renderPage()
    expect(screen.getByRole('note')).toHaveTextContent('No record is verified past O0_UNVERIFIED')
    expect(screen.getByRole('note')).toHaveTextContent('no location coordinates')
    const counts = await screen.findByLabelText('Ledger counts')
    expect(counts).toHaveTextContent('47')
    expect(counts).toHaveTextContent('$123,716,610')
    expect(screen.getByText(/REQUESTED_NOT_CERTIFIED/)).toBeInTheDocument()
  })

  it('lists component records, links their source and filters by class', async () => {
    renderPage()
    fireEvent.click(screen.getByRole('tab', { name: 'Components' }))
    const table = await screen.findByRole('table', { name: 'Component records' })
    expect(within(table).getAllByRole('row')).toHaveLength(3)
    expect(within(table).getByText('Named in filing: Woodward Governor Company (unverified)')).toBeInTheDocument()
    expect(within(table).getByRole('link', { name: 'PREB-MI20240005-COLLAB-REPORT-2026-02, p. 26' })).toHaveAttribute('href', 'https://energia.pr.gov/example.pdf')
    fireEvent.change(screen.getByLabelText('Class'), { target: { value: 'hydroelectric_generation' } })
    expect(within(table).getAllByRole('row')).toHaveLength(2)
    expect(within(table).queryByText('AYL_IOM_GEN_FY24CRP_02')).not.toBeInTheDocument()
  })

  it('shows candidates as CANDIDATE with their caveat', async () => {
    renderPage()
    fireEvent.click(screen.getByRole('tab', { name: 'Manufacturer candidates' }))
    const table = await screen.findByRole('table', { name: 'Manufacturer candidates' })
    expect(table).toHaveTextContent('CANDIDATE')
    expect(table).toHaveTextContent('not the maker of this component')
  })

  it('shows the PW 10710 list, binding request and source hashes', async () => {
    renderPage()
    fireEvent.click(screen.getByRole('tab', { name: 'PW 10710 list' }))
    expect(await screen.findByRole('table', { name: 'PW 10710 component list' })).toHaveTextContent('$1,800,000')
    fireEvent.click(screen.getByRole('tab', { name: 'Binding request' }))
    expect(await screen.findByRole('table', { name: 'Binding request' })).toHaveTextContent('Aguirre Combined Cycle')
    fireEvent.click(screen.getByRole('tab', { name: 'Sources' }))
    const sources = await screen.findByRole('table', { name: 'Source receipts' })
    expect(sources).toHaveTextContent('abc123')
    expect(sources).toHaveTextContent('not hashed')
  })

  it('says so when a section is empty', async () => {
    renderPage()
    fireEvent.click(screen.getByRole('tab', { name: 'Replacement status' }))
    expect(await screen.findByText('No replacement observations.')).toBeInTheDocument()
  })

  it('reports a server without the package and retries', async () => {
    vi.mocked(client.getPrIomSummary).mockRejectedValueOnce(new client.PrIomError('absent', { status: 503, state: 'PACKAGE_ABSENT_ON_SERVER' }))
    renderPage()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('does not hold the PR-IOM research package')
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry / Reintentar' }))
    expect(await screen.findByLabelText('Ledger counts')).toHaveTextContent('47')
  })

  it('reports a failed request with its message', async () => {
    vi.mocked(client.getPrIomComponents).mockRejectedValue(new client.PrIomError('HTTP 500 from /pr-iom/components', { status: 500 }))
    renderPage()
    fireEvent.click(screen.getByRole('tab', { name: 'Components' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('component records unavailable: HTTP 500')
  })

  it('has no detectable accessibility violations', async () => {
    const { container } = renderPage()
    await screen.findByLabelText('Ledger counts')
    expect(await axe(container)).toHaveNoViolations()
  })
})
