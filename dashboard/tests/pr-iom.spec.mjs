import { expect, test } from '@playwright/test'

const backendUrl = 'http://127.0.0.1:8000'
const LOCATION_KEYS = new Set(['lat', 'lon', 'lng', 'latitude', 'longitude', 'coordinates', 'geometry'])

function keysOf(value, out = new Set()) {
  if (Array.isArray(value)) value.forEach((v) => keysOf(v, out))
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { out.add(k.toLowerCase()); keysOf(v, out) }
  return out
}

test('Infrastructure Obsolescence is reachable from the sidebar and shows the committed PR-IOM ledger', async ({ page, request }) => {
  const failures = []
  page.on('pageerror', (error) => failures.push(`page error: ${error.message}`))
  page.on('response', (response) => { if (response.status() >= 500) failures.push(`${response.status()} ${response.url()}`) })

  await page.goto('/', { waitUntil: 'domcontentloaded' })
  const link = page.locator('a[href="/pr-iom"]').first()
  await expect(link, 'No clickable GUI navigation reaches /pr-iom').toBeVisible()
  await link.click()
  await expect(page).toHaveURL(/\/pr-iom\/?$/)
  await expect(page.getByRole('heading', { name: 'Infrastructure Obsolescence / Obsolescencia de infraestructura' })).toBeVisible()
  await expect(page.getByRole('note')).toContainText('No record is verified past O0_UNVERIFIED')

  const summary = await (await request.get(`${backendUrl}/pr-iom/summary`)).json()
  expect(summary.records.by_obsolescence_status).toEqual({ O0_UNVERIFIED: summary.records.total })
  expect(summary.pw10710.line_sum).toBe(summary.pw10710.stated_total)
  await expect(page.getByLabel('Ledger counts')).toContainText('$123,716,610')

  await page.getByRole('tab', { name: 'Components' }).click()
  const components = page.getByRole('table', { name: 'Component records' })
  await expect(components.locator('tbody tr')).toHaveCount(summary.records.total)

  await page.getByRole('tab', { name: 'Manufacturer candidates' }).click()
  const candidates = page.getByRole('table', { name: 'Manufacturer candidates' })
  await expect(candidates.locator('tbody tr')).toHaveCount(summary.manufacturer_candidates.total)
  await expect(candidates).toContainText('CANDIDATE')

  await page.getByRole('tab', { name: 'PW 10710 list' }).click()
  await expect(page.getByRole('table', { name: 'PW 10710 component list' }).locator('tbody tr')).toHaveCount(summary.pw10710.lines)

  for (const path of ['summary', 'components', 'replacement-status', 'sources', 'pw10710', 'manufacturer-candidates', 'binding-request']) {
    const body = await (await request.get(`${backendUrl}/pr-iom/${path}`)).json()
    expect([...keysOf(body)].filter((k) => LOCATION_KEYS.has(k)), `/pr-iom/${path} carries a location key`).toEqual([])
  }
  expect(failures).toEqual([])

  await page.route('**/pr-iom/summary', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ state: 'PACKAGE_ABSENT_ON_SERVER', detail: 'absent' }) }))
  await page.reload()
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('does not hold the PR-IOM research package')
  await expect(alert.getByRole('button', { name: 'Retry / Reintentar' })).toBeVisible()
})
