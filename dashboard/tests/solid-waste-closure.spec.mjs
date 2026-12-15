import { expect, test } from '@playwright/test'

const backendUrl = 'http://127.0.0.1:8000'
const CLOSURE = `${backendUrl}/environmental-exposure/solid-waste-closure`

// Data-driven on purpose: no landfill name or count is hard-coded, so a refreshed
// comparison does not break this test. What it pins is that the page shows exactly
// what the real API holds, keeps the comparison OPEN, and never calls either source wrong.
test('closure agreements section matches the API, stays OPEN and exposes its evidence', async ({ page, request }) => {
  const runtimeFailures = []
  page.on('pageerror', (error) => runtimeFailures.push(`page error: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 500) runtimeFailures.push(`${response.status()} ${response.url()}`)
  })

  const response = await request.get(CLOSURE)
  expect(response.status()).toBe(200)
  const view = await response.json()
  // The committed comparison is not empty; an empty one here means the fixture, not the page, is wrong.
  expect(view.result).toBe('OPEN')
  expect(view.rows.length).toBeGreaterThan(0)
  expect(view.integrity.rows).toBe(view.rows.length)
  expect(view.integrity.documents).toBe(view.documents.length)
  expect(view.integrity.ledger_closes).toBe(true)
  expect(view.integrity.readings_ledger_closes).toBe(true)

  // Read-only: nothing on this route may write.
  for (const method of ['post', 'put', 'patch', 'delete']) {
    expect((await request[method](CLOSURE)).status()).toBe(405)
  }

  await page.goto('/', { waitUntil: 'domcontentloaded' })
  const link = page.locator('a[href="/environmental-exposure"]').first()
  await expect(link).toBeVisible()
  await link.click()
  await expect(page).toHaveURL(/\/environmental-exposure\/?$/)

  const region = page.getByRole('region', { name: 'Solid-waste closure agreements' })
  await expect(region).toBeVisible()
  await expect(region.getByRole('alert')).toHaveCount(0)
  await expect(region).toContainText('OPEN')
  await expect(region).toContainText(/retained contradiction, not a finding that either source is wrong/i)
  await expect(region).toContainText(/nothing here states a landfill's status today/i)

  // Row count and ledger arithmetic equal the API's.
  const rows = region.locator('tbody tr')
  await expect(rows).toHaveCount(view.rows.length)
  await expect(region).toContainText(`${view.integrity.rows} landfills =`)
  await expect(region).toContainText(
    `${view.integrity.documents} agreement documents and ${view.integrity.clauses} clauses read`,
  )
  const names = await rows.evaluateAll((trs) => trs.map((tr) => tr.cells[0].firstChild.textContent.trim()))
  expect(names).toEqual(view.rows.map((row) => row.municipality))

  // Evidence is hidden until asked for, and keyboard-operable.
  await expect(region.getByText('Cited for this row')).toHaveCount(0)
  // `evidence` is the list of clauses the row's date rests on; a row with none cites nothing.
  const cited = view.rows.find((row) => row.evidence.length > 0)
  expect(cited, 'the committed comparison cites at least one clause').toBeTruthy()

  const toggle = region.getByRole('button', { name: `Show evidence for ${cited.municipality}` })
  await toggle.focus()
  await page.keyboard.press('Enter')
  await expect(region.getByRole('button', { name: `Hide evidence for ${cited.municipality}` }))
    .toHaveAttribute('aria-expanded', 'true')

  const first = cited.evidence[0]
  const detail = region.locator(`#closure-evidence-${cited.municipality.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`)
  await expect(detail).toBeVisible()
  await expect(detail).toContainText(`¶ ${first.paragraph}`)
  const document = detail.getByRole('link', { name: new RegExp(`^Document ${first.document_number}:`) })
  await expect(document).toHaveAttribute('href', first.document_url)
  await expect(document).toHaveAttribute('rel', /noreferrer/)

  // Collapsing removes the evidence again.
  await region.getByRole('button', { name: `Hide evidence for ${cited.municipality}` }).click()
  await expect(detail).toHaveCount(0)

  // The part-against-facility caveat appears exactly on the rows that carry one, with tier and confidence.
  const caveated = view.rows.find((row) => row.row_reading.category_caveat)
  if (caveated) {
    await region.getByRole('button', { name: `Show evidence for ${caveated.municipality}` }).click()
    const note = region.getByRole('note')
    await expect(note).toContainText(caveated.row_reading.category_caveat_tier)
    await expect(note).toContainText(`${caveated.row_reading.category_caveat_confidence_pct.join('–')}%`)
  }

  expect(runtimeFailures, runtimeFailures.join('\n')).toEqual([])
})
