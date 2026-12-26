import { expect, test } from '@playwright/test'
import { freshMap } from './fresh-map.mjs'

test.beforeEach(freshMap)

const backendUrl = 'http://127.0.0.1:8000'

function trackRuntimeFailures(page) {
  const failures = []
  page.on('pageerror', (error) => failures.push(`page error: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 500) failures.push(`${response.status()} ${response.url()}`)
  })
  return failures
}

test('NWS Hydromet is reachable from the sidebar and shows freshness, provenance and gauges', async ({ page, request }) => {
  const failures = trackRuntimeFailures(page)

  await page.goto('/', { waitUntil: 'domcontentloaded' })
  const link = page.locator('a[href="/hydromet"]').first()
  await expect(link).toBeVisible()
  await link.click()
  await expect(page).toHaveURL(/\/hydromet\/?$/)

  await expect(page.getByRole('heading', { name: 'NWS Hydromet' })).toBeVisible()
  await expect(page.getByRole('note', { name: 'Hydromet scope' })).toContainText(/not confirmed damage/i)

  const card = page.getByTestId('hydromet-source-nwps_gauges')
  await expect(card).toBeVisible()
  await expect(card.getByText(/^(FRESH|STALE|FAILED|NEVER)$/)).toBeVisible()
  await expect(card.getByRole('button', { name: /refresh now/i })).toBeVisible()

  const table = page.getByRole('table', { name: 'NWPS river gauges' })
  await expect(table).toBeVisible()
  expect(await table.locator('tbody tr').count()).toBeGreaterThan(0)

  const filter = page.getByRole('button', { name: /show only gauges in flood/i })
  await filter.click()
  await expect(page.getByRole('button', { name: /showing gauges in flood/i })).toHaveAttribute('aria-pressed', 'true')

  const summary = await (await request.get(`${backendUrl}/hydromet/summary`)).json()
  expect(summary.scope.completeness_claimed).toBe(false)
  expect(summary.integrity.state).toBe('PASS')
  expect(summary.counts.gauges).toBeGreaterThan(0)

  const sources = await (await request.get(`${backendUrl}/hydromet/sources`)).json()
  const nwps = sources.sources.find((s) => s.source_id === 'nwps_gauges')
  expect(nwps.receipt.last_success.byte_sha256).toMatch(/^[0-9a-f]{64}$/)

  expect(failures, failures.join('\n')).toEqual([])
})

test('Stage IV rainfall is listed per municipio with its source health and window controls', async ({ page, request }) => {
  const failures = trackRuntimeFailures(page)
  await page.goto('/hydromet', { waitUntil: 'domcontentloaded' })

  const card = page.getByTestId('hydromet-source-stage_iv_pr')
  await expect(card).toBeVisible()
  await expect(card.getByText(/^(FRESH|STALE|FAILED|NEVER)$/)).toBeVisible()
  await expect(card.getByRole('button', { name: /refresh now/i })).toBeVisible()

  await expect(page.getByRole('heading', { name: /Rainfall by municipio/ })).toBeVisible()
  const rainfall = await (await request.get(`${backendUrl}/hydromet/rainfall`)).json()
  const table = page.getByRole('table', { name: 'Stage IV rainfall by municipio' })
  if (rainfall.items.length) {
    await expect(table).toBeVisible()
    expect(await table.locator('tbody tr').count()).toBe(rainfall.items.length)
    await expect(page.getByTestId('rainfall-provenance')).toContainText('SHA-256')
  } else {
    await expect(page.getByText(/No Stage IV rainfall ingested yet/)).toBeVisible()
  }

  const sevenDays = page.getByRole('button', { name: '7 days' })
  await sevenDays.click()
  await expect(sevenDays).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('combobox', { name: 'Rainfall data day' })).toBeVisible()

  expect(failures, failures.join('\n')).toEqual([])
})

test('river gauges layer toggles on the map without runtime errors', async ({ page }) => {
  const failures = trackRuntimeFailures(page)
  await page.goto('/map', { waitUntil: 'domcontentloaded' })
  // Until the gauges have been read the button says "…". It used to say "0" then, which this test took for the number.
  const toggle = page.getByRole('button', { name: /^River gauges [1-9]\d*$/ })
  await expect(toggle).toBeVisible({ timeout: 15_000 })
  await toggle.click()
  await expect(page.getByText('River gauges (NWS NWPS)')).toBeVisible()
  expect(failures, failures.join('\n')).toEqual([])
})

test('rainfall municipio fill states its Stage IV day or that none is ingested', async ({ page, request }) => {
  const failures = trackRuntimeFailures(page)
  const rainfall = await (await request.get(`${backendUrl}/hydromet/rainfall`)).json()
  await page.goto('/map', { waitUntil: 'domcontentloaded' })
  const fill = page.getByRole('button', { name: 'Rainfall', exact: true })
  await expect(fill).toBeVisible()
  await fill.click()
  await expect(fill).toHaveAttribute('aria-pressed', 'true')
  if (rainfall.items.length) {
    await expect(page.getByText(`${rainfall.data_date} 12Z`)).toBeVisible()
    await expect(page.getByText('Rainfall · Stage IV 1-day mean')).toBeVisible()
  } else {
    await expect(page.getByText(/No Stage IV rainfall ingested yet/)).toBeVisible()
  }
  expect(failures, failures.join('\n')).toEqual([])
})

// 1×1 transparent PNG: the CloudGIS host is stubbed so CI never depends on NWS uptime.
const CLOUDGIS_HOSTNAME = 'mapservices.weather.noaa.gov'

// Exact hostname comparison on the parsed URL (a substring test would also match
// look-alike hosts).
function isCloudGisUrl(value) {
  try {
    return new URL(value).hostname === CLOUDGIS_HOSTNAME
  } catch {
    return false
  }
}

const TRANSPARENT_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
)

test('NWS CloudGIS overlays are opt-in and request tiles only when toggled on', async ({ page }) => {
  const failures = trackRuntimeFailures(page)
  const consoleErrors = []
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const urls = [message.location()?.url, ...(message.text().match(/https?:\/\/[^\s"')]+/g) ?? [])]
    if (urls.some((url) => url && isCloudGisUrl(url))) consoleErrors.push(message.text())
  })
  const requested = []
  await page.route((url) => url.hostname === CLOUDGIS_HOSTNAME, async (route) => {
    requested.push(route.request().url())
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: { 'access-control-allow-origin': '*' },
      body: TRANSPARENT_PNG,
    })
  })

  await page.goto('/map', { waitUntil: 'domcontentloaded' })
  const radar = page.getByRole('button', { name: 'NWS radar' })
  await expect(radar).toBeVisible()
  await expect(radar).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByText(/NWS live overlays · display only/)).toBeVisible()
  // The overlay sources exist once the map style has loaded; give an off-by-default
  // source time to misbehave before asserting nothing reached NWS.
  await expect(page.locator('[data-map-ready="true"]')).toHaveCount(1)
  await page.waitForTimeout(1500)
  expect(requested).toEqual([])

  await radar.click()
  await expect(radar).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => requested.some((url) => url.includes('/radar/radar_base_reflectivity/MapServer/export'))).toBe(true)

  const warnings = page.getByRole('button', { name: 'NWS warnings' })
  await warnings.click()
  await expect(warnings).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => requested.some((url) => url.includes('/WWA/watch_warn_adv/MapServer/export'))).toBe(true)
  await expect(page.getByText(/NWS radar: live · tiles loaded/)).toBeVisible()
  await expect(page.getByText(/not stored or validated by AguaYLuz/)).toBeVisible()

  expect(consoleErrors, consoleErrors.join('\n')).toEqual([])
  expect(failures, failures.join('\n')).toEqual([])
})

test('River rise is listed on NWS Hydromet with its source health, calibration state and filter', async ({ page, request }) => {
  const failures = trackRuntimeFailures(page)
  await page.goto('/hydromet', { waitUntil: 'domcontentloaded' })

  const card = page.getByTestId('hydromet-source-usgs_river_rise')
  await expect(card).toBeVisible()
  await expect(card.getByText(/^(FRESH|STALE|FAILED|NEVER)$/)).toBeVisible()
  await expect(card.getByRole('button', { name: /refresh now/i })).toBeVisible()

  await expect(page.getByRole('heading', { name: /River rise \(USGS rate of rise\)/ })).toBeVisible()
  const body = await (await request.get(`${backendUrl}/hydromet/river-rise`)).json()
  expect(body.scope.completeness_claimed).toBe(false)
  expect(body.calibration.status).toBeTruthy()
  // A fresh checkout may hold no state file until the first scheduled refresh.
  if (body.total > 0) {
    const table = page.getByRole('table', { name: 'USGS river rate of rise' })
    await expect(table).toBeVisible()
    expect(await table.locator('tbody tr').count()).toBe(body.total)
  } else {
    await expect(page.getByText(/No river-rise state yet/)).toBeVisible()
  }
  if (!body.promotion_enabled || body.calibration.status !== 'CALIBRATED_PASS') {
    await expect(page.getByTestId('river-rise-calibration')).toBeVisible()
  }

  const filter = page.getByRole('button', { name: /show only rapid and flash rises/i })
  await filter.click()
  await expect(page.getByRole('button', { name: /showing rapid and flash rises/i })).toHaveAttribute('aria-pressed', 'true')

  expect(failures, failures.join('\n')).toEqual([])
})

test('river-rise episodes show the same-watershed intakes and plants the plane recorded, with cited files', async ({ page, request }) => {
  test.setTimeout(60000)
  const failures = trackRuntimeFailures(page)
  const rise = await (await request.get(`${backendUrl}/hydromet/river-rise`)).json()
  // Backend reads the real committed hydromet inventory. Wait for the actual
  // browser response before asserting the DOM; a slow or non-200 read still fails.
  const riverResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/hydromet/river-rise' && response.request().method() === 'GET',
    { timeout: 15000 })
  await page.goto('/hydromet', { waitUntil: 'domcontentloaded' })
  expect((await riverResponse).status()).toBe(200)

  const note = page.getByTestId('river-rise-watershed')
  await expect(note).toContainText(`${rise.watershed.edges_recorded} edge`)
  await expect(note).toContainText('not a flow path and never exposure')
  for (const file of rise.watershed.inventory_files) {
    await expect(note).toContainText(file.byte_sha256.slice(0, 12))
  }

  if (!rise.episodes.length) {
    await expect(page.getByTestId('river-rise-episodes')).toHaveCount(0)
    expect(failures, failures.join('\n')).toEqual([])
    return
  }
  const list = page.getByRole('list', { name: 'River-rise episodes' })
  await expect(list.locator(':scope > li')).toHaveCount(rise.episodes.length)

  const linked = rise.episodes.find((e) => e.watershed.intakes.length + e.watershed.plants.length > 0)
  if (linked) {
    const facility = [...linked.watershed.intakes, ...linked.watershed.plants][0]
    const row = list.locator(':scope > li').nth(rise.episodes.indexOf(linked))
    await row.locator('summary').click()
    const detailResponse = page.waitForResponse((response) =>
      decodeURIComponent(new URL(response.url()).pathname) === `/hydro/features/${facility.id}` && response.request().method() === 'GET',
      { timeout: 15000 })
    await row.getByRole('link', { name: facility.id }).click()
    expect((await detailResponse).status()).toBe(200)
    await expect(page).toHaveURL(/\/hydro-inventory\?feature=/)
    await expect(page.getByTestId('feature-detail')).toContainText(facility.id)
  }
  expect(failures, failures.join('\n')).toEqual([])
})

test('river-rise links carry the full-resolution HUC10 check: a plant near a boundary is marked', async ({ page, request }) => {
  test.setTimeout(60000)
  const failures = trackRuntimeFailures(page)
  const rise = await (await request.get(`${backendUrl}/hydromet/river-rise`)).json()
  const check = rise.watershed.boundary_check
  // Backend reads the real committed hydromet inventory. Wait for the actual
  // browser response before asserting the DOM; a slow or non-200 read still fails.
  const riverResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/hydromet/river-rise' && response.request().method() === 'GET',
    { timeout: 15000 })
  await page.goto('/hydromet', { waitUntil: 'domcontentloaded' })
  expect((await riverResponse).status()).toBe(200)
  const line = page.getByTestId('river-rise-boundary-check')
  if (!check) {
    await expect(line).toContainText('No full-resolution HUC10 boundary check on this server')
    expect(failures, failures.join('\n')).toEqual([])
    return
  }
  await expect(line).toContainText(`sha256 ${check.byte_sha256.slice(0, 12)}`)
  await expect(line).toContainText(`simplification band ${check.band_m} m`)

  const flagged = rise.episodes.flatMap((episode, index) => [...episode.watershed.intakes, ...episode.watershed.plants]
    .filter((item) => item.boundary && item.boundary.state !== 'AGREES').map((item) => ({ item, index })))
  if (flagged.length) {
    const { item, index } = flagged[0]
    const row = page.getByRole('list', { name: 'River-rise episodes' }).locator(':scope > li').nth(index)
    await expect(row.locator('summary')).toContainText('to check')
    await row.locator('summary').click()
    const link = row.getByTestId(`watershed-link-${item.id}`)
    if (item.boundary.distance_m != null) {
      await expect(link).toContainText(`${item.boundary.distance_m} m from HUC10 ${item.boundary.nearest_other_huc10}`)
    }
    if (item.boundary.state === 'AGREES_NEAR_BOUNDARY') await expect(link).toContainText('near a HUC10 boundary')
  }
  expect(failures, failures.join('\n')).toEqual([])
})
