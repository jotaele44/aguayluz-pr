import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import SolidWasteClosure, { closureIsConsistent } from '@/components/environmental/SolidWasteClosure'
import { getSolidWasteClosure } from '@/lib/environmental-exposure-api'
import VIEW from '@/test/fixtures/solid-waste-closure-view.json'

vi.mock('@/lib/environmental-exposure-api', () => ({
  getSolidWasteClosure: vi.fn(),
}))

// The fixture is the real API response for the committed data (a Python test keeps it current).
const clone = () => structuredClone(VIEW)

function renderSection() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <SolidWasteClosure />
    </QueryClientProvider>,
  )
}

const region = () => screen.findByRole('region', { name: 'Solid-waste closure agreements' })
const rowOf = (scope, municipality) => within(scope).getByText(municipality, { selector: 'td' }).closest('tr')
const show = (scope, municipality) => fireEvent.click(
  within(scope).getByRole('button', { name: `Show evidence for ${municipality}` }),
)

beforeEach(() => {
  vi.clearAllMocks()
  getSolidWasteClosure.mockResolvedValue(clone())
})

describe('SolidWasteClosure', () => {
  it('says it is loading before it has anything to show', async () => {
    getSolidWasteClosure.mockReturnValue(new Promise(() => {}))
    renderSection()
    expect(await within(await region()).findByRole('status')).toHaveTextContent(/loading closure agreements/i)
  })

  it('lists every landfill of the response, one row each', async () => {
    renderSection()
    const section = await region()
    await within(section).findByText('Toa Baja', { selector: 'td' })
    const body = section.querySelector('tbody')
    expect(within(body).getAllByRole('row')).toHaveLength(VIEW.rows.length)
    for (const row of VIEW.rows) {
      expect(within(section).getByText(row.municipality, { selector: 'td' })).toBeInTheDocument()
    }
  })

  it('is marked OPEN and states what it does not say', async () => {
    renderSection()
    const section = await region()
    await within(section).findByText('Toa Baja', { selector: 'td' })
    expect(within(section).getByText('OPEN')).toBeInTheDocument()
    expect(section).toHaveTextContent(/retained contradiction, not a finding that either source is wrong/i)
    expect(section).toHaveTextContent(/nothing here states a landfill's status today/i)
  })

  it('never calls either source wrong anywhere it renders', async () => {
    renderSection()
    const section = await region()
    await within(section).findByText('Toa Baja', { selector: 'td' })
    for (const row of VIEW.rows) show(section, row.municipality)
    // The only place the word appears is the sentence that denies it.
    const text = section.textContent.replace(/not a finding that either source is wrong/gi, '')
    expect(text).not.toMatch(/\b(wrong|incorrect|mistake|error in|false)\b/i)
  })

  it('shows how fresh each source is', async () => {
    renderSection()
    const section = await region()
    const freshness = await within(section).findByLabelText('Freshness of the closure comparison')
    expect(freshness).toHaveTextContent('September 2016')
    expect(freshness).toHaveTextContent('2026-03-10')
    expect(freshness).toHaveTextContent('2024-09')
    expect(freshness).toHaveTextContent('2026-12-08')
  })

  it('shows the ledger and that it closes', async () => {
    renderSection()
    const section = await region()
    await within(section).findByText('Toa Baja', { selector: 'td' })
    expect(section).toHaveTextContent(`${VIEW.integrity.rows} landfills =`)
    for (const [group, count] of Object.entries(VIEW.ledger.by_group)) {
      expect(section.textContent).toContain(`${count} ${{ unresolved: 'date passed, unresolved', gap: 'no LMOP record' }[group] ?? group}`)
    }
    expect(section).toHaveTextContent(/the counts close/)
    expect(section).toHaveTextContent(
      `${VIEW.integrity.documents} agreement documents and ${VIEW.integrity.clauses} clauses read`,
    )
  })

  it('keeps the committed category id behind a readable label', async () => {
    renderSection()
    const section = await region()
    await within(section).findByText('Toa Baja', { selector: 'td' })
    const toaBaja = within(rowOf(section, 'Toa Baja'))
    const label = toaBaja.getByText('LMOP open; EPA cessation achieved')
    expect(label).toHaveAttribute('title', 'LMOP_OPEN_EPA_CESSATION_ACHIEVED')
    expect(rowOf(section, 'Toa Baja')).toHaveTextContent('Part of the landfill')
    expect(rowOf(section, 'Toa Baja')).toHaveTextContent('Area A, Area B, Area C')
    expect(rowOf(section, 'Toa Baja')).toHaveTextContent("The order's cessation deadline")
    expect(rowOf(section, 'Aguadilla')).toHaveTextContent('Whole landfill')
    expect(rowOf(section, 'Arecibo')).toHaveTextContent('A capacity estimate; the order sets no date')
  })

  it('says plainly when there is no LMOP record', async () => {
    renderSection()
    const section = await region()
    await within(section).findByText('Santa Isabel', { selector: 'td' })
    const row = rowOf(section, 'Santa Isabel')
    expect(row).toHaveTextContent('No LMOP record')
    expect(row).toHaveTextContent('no LMOP record')
  })

  it('reveals the cited clauses and the document behind a row, and hides them again', async () => {
    renderSection()
    const section = await region()
    await within(section).findByText('Toa Baja', { selector: 'td' })
    expect(within(section).queryByText(/Cited for this row/)).toBeNull()

    show(section, 'Toa Baja')
    const button = within(section).getByRole('button', { name: 'Hide evidence for Toa Baja' })
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(button).toHaveAttribute('aria-controls', 'closure-evidence-toa-baja')
    const detail = document.getElementById('closure-evidence-toa-baja')
    expect(detail).not.toBeNull()
    const toaBaja = VIEW.rows.find((row) => row.municipality === 'Toa Baja')
    expect(within(detail).getAllByText('Cited for this row')).toHaveLength(toaBaja.evidence.length)
    for (const item of toaBaja.evidence) {
      expect(detail).toHaveTextContent(`¶ ${item.paragraph}`)
      const link = within(detail).getByRole('link', { name: new RegExp(`^Document ${item.document_number}:`) })
      expect(link).toHaveAttribute('href', item.document_url)
      expect(link.getAttribute('href')).toMatch(/^https:\/\/www\.epa\.gov\//)
      expect(link).toHaveAttribute('target', '_blank')
      expect(link.getAttribute('rel')).toContain('noreferrer')
    }
    expect(detail).toHaveTextContent('read from the page image')
    expect(detail).toHaveTextContent(/SHA-256 [0-9a-f]{12}…/)

    fireEvent.click(button)
    expect(within(section).getByRole('button', { name: 'Show evidence for Toa Baja' })).toHaveAttribute('aria-expanded', 'false')
    expect(document.getElementById('closure-evidence-toa-baja')).toBeNull()
  })

  it('shows the part-against-facility caveat with its tier and confidence, on the rows that carry it', async () => {
    renderSection()
    const section = await region()
    await within(section).findByText('Toa Baja', { selector: 'td' })
    show(section, 'Toa Baja')
    show(section, 'Aguadilla')
    const caveat = within(document.getElementById('closure-evidence-toa-baja')).getByRole('note')
    expect(caveat).toHaveTextContent('Reading caveat')
    expect(caveat).toHaveTextContent('T4')
    expect(caveat).toHaveTextContent('about 80–85%')
    expect(caveat).toHaveTextContent(/Part against facility is the likelier reading/)
    expect(within(document.getElementById('closure-evidence-aguadilla')).queryByRole('note')).toBeNull()
  })

  it('lists the clauses of a row whose date no clause supplies, without inventing a citation', async () => {
    renderSection()
    const section = await region()
    await within(section).findByText('Aguadilla', { selector: 'td' })
    show(section, 'Aguadilla')
    const detail = document.getElementById('closure-evidence-aguadilla')
    expect(detail).toHaveTextContent(/10 calendar days after the effective date/)
    expect(within(detail).queryByText('Cited for this row')).toBeNull()
  })

  it('marks clauses that rest on the text layer or OCR as not checked against the page image', async () => {
    renderSection()
    const section = await region()
    await within(section).findByText('Toa Baja', { selector: 'td' })
    const weak = VIEW.documents.flatMap((doc) => doc.clauses.map((clause) => ({ doc, clause })))
      .find(({ clause }) => clause.verification === 'OCR' || clause.verification === 'TEXT_LAYER')
    expect(weak).toBeDefined()
    show(section, weak.doc.municipality)
    const detail = document.getElementById(`closure-evidence-${weak.doc.municipality.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`)
    expect(detail).toHaveTextContent(/not checked against the page image/)
  })

  it('shows the limits, the untested readings and the sources behind disclosures', async () => {
    renderSection()
    const section = await region()
    await within(section).findByText('Toa Baja', { selector: 'td' })
    expect(section).toHaveTextContent(`Limits of this comparison (${VIEW.limits.length})`)
    expect(section).toHaveTextContent(VIEW.limits[0])
    expect(section).toHaveTextContent(/T4 · about 55% · untested/)
    expect(section).toHaveTextContent(/execution not shown/)
    for (const source of VIEW.provenance.sources) {
      expect(within(section).getByRole('link', { name: source.title })).toHaveAttribute('href', source.url)
    }
  })

  it('shows an alert, no rows and a retry control when the response could not be loaded', async () => {
    getSolidWasteClosure.mockResolvedValue(null)
    renderSection()
    const section = await region()
    expect(await within(section).findByRole('alert')).toHaveTextContent(/could not be loaded/i)
    expect(within(section).queryByRole('table')).toBeNull()
    expect(within(section).getByRole('button', { name: /retry loading the closure comparison/i })).toBeEnabled()
  })

  it('recovers when the retry succeeds', async () => {
    getSolidWasteClosure.mockResolvedValueOnce(null).mockResolvedValueOnce(clone())
    renderSection()
    const section = await region()
    fireEvent.click(await within(section).findByRole('button', { name: /retry loading the closure comparison/i }))
    await within(section).findByText('Toa Baja', { selector: 'td' })
    expect(within(section).queryByRole('alert')).toBeNull()
    expect(getSolidWasteClosure).toHaveBeenCalledTimes(2)
  })

  it('disables the retry control while it is refetching', async () => {
    let release
    getSolidWasteClosure
      .mockResolvedValueOnce(null)
      .mockReturnValueOnce(new Promise((resolve) => { release = resolve }))
    renderSection()
    const section = await region()
    fireEvent.click(await within(section).findByRole('button', { name: /retry loading the closure comparison/i }))
    expect(await within(section).findByRole('button', { name: /retrying/i })).toBeDisabled()
    release(clone())
    await within(section).findByText('Toa Baja', { selector: 'td' })
  })

  const BROKEN = {
    'a verdict instead of OPEN': (view) => { view.result = 'CLOSED' },
    'no integrity block': (view) => { delete view.integrity },
    'a dropped row': (view) => { view.rows.pop() },
    'a dropped document': (view) => { view.documents.pop() },
    'an integrity block that disagrees with the rows': (view) => { view.integrity.rows += 1 },
    'an integrity block that disagrees with the documents': (view) => { view.integrity.documents += 1 },
    'a ledger that does not close': (view) => { view.integrity.ledger_closes = false },
    'a readings ledger that does not close': (view) => { view.integrity.readings_ledger_closes = false },
    'a ledger that disagrees with the rows': (view) => { view.ledger.epa_rows += 1 },
    'no rows at all': (view) => { view.rows = []; view.integrity.rows = 0 },
  }
  it.each(Object.keys(BROKEN))('treats %s as unusable and renders no table', async (name) => {
    const view = clone()
    BROKEN[name](view)
    getSolidWasteClosure.mockResolvedValue(view)
    renderSection()
    const section = await region()
    expect(await within(section).findByRole('alert')).toBeInTheDocument()
    expect(within(section).queryByRole('table')).toBeNull()
  })

  it('has no accessibility violations, collapsed or expanded', async () => {
    const { container } = renderSection()
    const section = await region()
    await within(section).findByText('Toa Baja', { selector: 'td' })
    expect(await axe(container)).toHaveNoViolations()
    show(section, 'Toa Baja')
    show(section, 'Vega Baja')
    expect(await axe(container)).toHaveNoViolations()
  })
})

describe('closureIsConsistent', () => {
  it('accepts the real response and nothing falsy', () => {
    expect(closureIsConsistent(clone())).toBe(true)
    expect(closureIsConsistent(null)).toBe(false)
    expect(closureIsConsistent(undefined)).toBe(false)
    expect(closureIsConsistent({})).toBe(false)
  })
})
