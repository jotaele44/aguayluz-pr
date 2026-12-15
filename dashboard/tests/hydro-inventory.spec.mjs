import { expect, test } from '@playwright/test'

const backendUrl = 'http://127.0.0.1:8000'

function trackRuntimeFailures(page) {
  const failures = []
  page.on('pageerror', (error) => failures.push(`page error: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 500) failures.push(`${response.status()} ${response.url()}`)
  })
  return failures
}

test('Hydro Inventory is reachable from the sidebar and shows coverage, aquifers and wells from committed data', async ({ page, request }) => {
  const failures = trackRuntimeFailures(page)
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  const link = page.locator('a[href="/hydro-inventory"]').first()
  await expect(link, 'No clickable GUI navigation reaches /hydro-inventory').toBeVisible()
  await link.click()
  await expect(page).toHaveURL(/\/hydro-inventory\/?$/)
  await expect(page.getByRole('heading', { name: 'Hydro Inventory' })).toBeVisible()

  const body = await (await request.get(`${backendUrl}/hydro/inventory/summary`)).json()
  expect(body.scope.completeness_claimed).toBe(false)
  expect(body.phase_scope.feature_types_not_enumerated).toEqual([])
  expect(body.phase_scope.feature_types_enumerated).toEqual(expect.arrayContaining(['aquifer', 'well', 'spring', 'stream', 'gauge']))
  const { aquifer, well } = body.coverage
  expect(aquifer.features_lower).toBeLessThanOrEqual(aquifer.features_upper)
  for (const ledger of Object.values(body.source_ledgers)) expect(ledger.state).toBe('PASS')

  await expect(page.getByTestId('tile-wells')).toContainText(String(well.features_upper))
  const aquifers = page.getByRole('table', { name: 'Aquifers' })
  await expect(aquifers).toBeVisible()
  await expect(aquifers.locator('tbody tr')).toHaveCount(aquifer.features_upper)

  // CI has no reading files: the page must say that instead of calling every well unmonitored.
  if (!body.monitoring.readings_present) {
    await expect(page.getByText(/property of this server, not of the wells/)).toBeVisible()
  }

  await page.getByRole('button', { name: 'Wells' }).click()
  await expect(page.getByRole('table', { name: 'Wells' }).locator('tbody tr')).toHaveCount(50)
  await page.getByRole('button', { name: 'Conflicts' }).click()
  await expect(page.getByTestId('conflict').first()).toBeVisible()
  expect(failures, failures.join('\n')).toEqual([])
})

test('a ?feature= link (an alert\'s intake link) opens that PRASA intake\'s detail', async ({ page, request }) => {
  const failures = trackRuntimeFailures(page)
  const intakes = await (await request.get(`${backendUrl}/hydro/features?type=intake&source=prasa_facilities&limit=1`)).json()
  expect(intakes.total).toBeGreaterThan(0)
  const intake = intakes.items[0]
  expect(intake.feature_id).toMatch(/^INTAKE:PRASA:/)
  await page.goto(`/hydro-inventory?feature=${encodeURIComponent(intake.feature_id)}`, { waitUntil: 'domcontentloaded' })
  const detail = page.getByTestId('feature-detail')
  await expect(detail).toBeVisible()
  await expect(detail).toContainText(intake.feature_id)
  await page.getByRole('button', { name: 'Close detail' }).click()
  await expect(detail).toHaveCount(0)
  await expect(page).toHaveURL(/\/hydro-inventory\/?$/)
  expect(failures, failures.join('\n')).toEqual([])
})

test('a plant near a HUC10 boundary shows the full-resolution check, and Sources shows the check\'s provenance', async ({ page, request }) => {
  const failures = trackRuntimeFailures(page)
  const plantId = 'PLANT:PRASA:WTP0000131CDM0701'
  const plant = await (await request.get(`${backendUrl}/hydro/features/${encodeURIComponent(plantId)}`)).json()
  const check = plant.huc10_check
  expect(check.current).toBe(true)
  expect(check.state).toBe('AGREES_NEAR_BOUNDARY')
  expect(check.distance_m).toBeLessThan(check.band_m)
  await page.goto(`/hydro-inventory?feature=${encodeURIComponent(plantId)}`, { waitUntil: 'domcontentloaded' })
  const note = page.getByTestId('feature-huc10-check')
  await expect(note).toBeVisible()
  await expect(note).toContainText('Near a HUC10 boundary')
  await expect(note).toContainText(`${check.distance_m} m from HUC10 ${check.nearest_other_huc10}`)
  await expect(note).toContainText('The source publishes no coordinate accuracy.')

  const summary = (await (await request.get(`${backendUrl}/hydro/inventory/summary`)).json()).huc10_check
  expect(summary.wbd.matches_surface_receipt).toBe(true)
  await page.getByRole('button', { name: 'Sources & coverage' }).click()
  const block = page.getByTestId('huc10-boundary-check')
  await expect(block).toContainText(`sha256 ${summary.wbd.byte_sha256.slice(0, 12)}`)
  await expect(block).toContainText(`All ${summary.inputs.length} input files match what the check read.`)
  await expect(block.getByRole('row', { name: /^All placed features/ })).toContainText(String(summary.counts.total.located))
  expect(failures, failures.join('\n')).toEqual([])
})

test('groundwater series on Monitoring can be filtered by aquifer', async ({ page, request }) => {
  const failures = trackRuntimeFailures(page)
  const wells = await (await request.get(`${backendUrl}/hydro/aquifer-wells?aquifer=AQ:USGS_AQFR:110SCPL`)).json()
  expect(wells.authoritative).toBeGreaterThan(100)
  await page.goto('/monitoring', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: /Groundwater/ }).first().click()
  await page.getByRole('combobox', { name: 'Monitoring series' }).click()
  await page.getByRole('option', { name: 'Groundwater depth (discrete)' }).click()
  const filter = page.getByTestId('aquifer-filter')
  await expect(filter).toBeVisible()
  await filter.getByRole('combobox', { name: 'Aquifer filter' }).click()
  await page.getByRole('option', { name: /South Coastal Plain Alluvial Aquifer/ }).click()
  await expect(filter).toContainText(`${wells.authoritative} assigned by a USGS aquifer code`)
  expect(failures, failures.join('\n')).toEqual([])
})

test('the Monitoring map workspace draws source geometry and the aquifer series panel explains itself', async ({ page, request }) => {
  const failures = trackRuntimeFailures(page)
  const points = await (await request.get(`${backendUrl}/hydro/points.geojson?type=well`)).json()
  expect(points.features.length).toBeGreaterThan(5000)
  expect(points.features.every((f) => f.geometry.type === 'Point')).toBe(true)
  const dams = await (await request.get(`${backendUrl}/hydro/points.geojson?type=dam`)).json()
  expect(dams.features.length).toBeGreaterThanOrEqual(30)
  const tiles = await (await request.get(`${backendUrl}/hydro/stream-tiles`)).json()
  expect(tiles.wetland_tiles.length).toBeGreaterThan(0)
  const series = await (await request.get(`${backendUrl}/hydro/aquifer-series?aquifer=AQ:USGS_AQFR:110SCPL`)).json()
  expect(series.limits).toContain('not a water-table elevation')

  await page.goto('/monitoring', { waitUntil: 'domcontentloaded' })
  const workspace = page.getByTestId('hydro-map-workspace')
  await expect(workspace).toBeVisible()
  await expect(workspace.getByRole('group', { name: 'Map layers' }).getByRole('checkbox')).toHaveCount(11)
  await expect(workspace.getByLabel('Dams (NID)')).toBeChecked()
  await expect(workspace.getByLabel('Wetlands (NWI)')).not.toBeChecked()
  await expect(workspace.locator('canvas')).toBeVisible()

  await page.getByRole('button', { name: /Groundwater/ }).first().click()
  await page.getByRole('combobox', { name: 'Monitoring series' }).click()
  await page.getByRole('option', { name: 'Groundwater depth (discrete)' }).click()
  await page.getByTestId('aquifer-filter').getByRole('combobox', { name: 'Aquifer filter' }).click()
  await page.getByRole('option', { name: /South Coastal Plain Alluvial Aquifer/ }).click()
  const panel = page.getByTestId('aquifer-series')
  await expect(panel).toContainText('Aquifer depth anomaly (median of wells)')
  if (!series.readings_present) await expect(panel).toContainText('This server holds no reading files')
  expect(failures, failures.join('\n')).toEqual([])
})
