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

test('the USGS HUC filter lists the wells behind a verdict count, and a listed well words its verdict', async ({ page, request }) => {
  const failures = trackRuntimeFailures(page)
  const summary = (await (await request.get(`${backendUrl}/hydro/inventory/summary`)).json()).huc10_check
  const well = summary.usgs_huc_verdicts.well
  const retired = (well.huc10.retired_code ?? 0) + (well.huc8.retired_code ?? 0)
  expect(retired).toBeGreaterThan(0)
  const live = await (await request.get(`${backendUrl}/hydro/features?type=well&usgs_huc=retired_code&limit=1`)).json()
  expect(live.total).toBe(retired) // the list closes against the summary's count
  const first = live.items[0].usgs_huc_check
  await page.goto('/hydro-inventory', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Wells' }).click()
  await page.getByRole('group', { name: 'USGS HUC' }).getByRole('button', { name: 'Retired code' }).click()
  await expect(page.getByTestId('usgs-huc-filter-note')).toContainText('no longer in USGS’s own current code table')
  await expect(page.getByText(`${retired} wells`, { exact: true })).toBeVisible()
  const row = page.getByTestId('well-row').first()
  await expect(row).toContainText(`USGS HUC ${first.usgs_huc}: retired code`)
  await row.getByRole('button').first().click()
  await expect(page.getByTestId('feature-huc10-check')).toContainText(`USGS publishes HUC ${first.usgs_huc} for this site, but USGS’s own current code table no longer holds`)

  await page.getByRole('button', { name: 'Sources & coverage' }).click()
  const usgs = page.getByTestId('usgs-huc-check')
  await expect(usgs).toContainText(`sha256 ${summary.usgs_huc_codes.byte_sha256.slice(0, 12)}`)
  const cells = usgs.getByRole('row', { name: /^well · HUC10/ }).getByRole('cell')
  await expect(cells).toHaveText([String(well.huc10.agrees ?? 0), String(well.huc10.within_accuracy ?? 0),
    String(well.huc10.beyond_accuracy ?? 0), String(well.huc10.no_accuracy ?? 0), String(well.huc10.retired_code ?? 0)])
  expect(failures, failures.join('\n')).toEqual([])
})

test('the HUC10 overlap filter lists the waterbodies whose polygon spans two HUC10s, and one words its shares', async ({ page, request }) => {
  const failures = trackRuntimeFailures(page)
  const summary = (await (await request.get(`${backendUrl}/hydro/inventory/summary`)).json()).huc10_check
  const waterbody = summary.polygon_overlap.waterbody
  const spans = (waterbody.verdicts.spans_point_majority ?? 0) + (waterbody.verdicts.spans_point_minority ?? 0)
  expect(spans).toBeGreaterThan(0)
  const live = await (await request.get(`${backendUrl}/hydro/features?type=waterbody&overlap=spans&limit=1`)).json()
  expect(live.total).toBe(spans) // the list closes against the summary's count
  const [[firstHuc, firstShare]] = live.items[0].overlap_check.area_shares
  const percent = `${+(firstShare * 100).toFixed(2)}%`
  await page.goto('/hydro-inventory', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Surface water' }).click()
  await page.getByRole('button', { name: 'Waterbodies' }).click()
  await page.getByRole('group', { name: 'HUC10 overlap' }).getByRole('button', { name: 'Spans two or more HUC10s' }).click()
  await expect(page.getByTestId('overlap-filter-note')).toContainText('whose source polygon spans two or more HUC10s')
  await expect(page.getByText(`${spans} waterbodies`, { exact: true })).toBeVisible()
  const row = page.getByTestId('waterbody-row').first()
  await expect(row).toContainText(`polygon spans ${firstHuc} ${percent}`)
  await row.getByRole('button').first().click()
  await expect(page.getByTestId('feature-overlap')).toContainText(`polygon spans HUC10s ${firstHuc} (${percent}`)

  await page.getByRole('button', { name: 'Sources & coverage' }).click()
  const block = page.getByTestId('polygon-overlap-check')
  await expect(block).toContainText('the bytes the surface receipt pinned')
  const cells = block.getByRole('row', { name: /^waterbody/ }).getByRole('cell')
  await expect(cells).toHaveText([String(waterbody.polygon), String(waterbody.point_only), String(waterbody.verdicts.one_huc10 ?? 0),
    String(waterbody.verdicts.spans_point_majority ?? 0), String(waterbody.verdicts.spans_point_minority ?? 0),
    String(waterbody.verdicts.outside_huc10s ?? 0), String(waterbody.slivers_below_floor)])
  expect(failures, failures.join('\n')).toEqual([])
})

// Ids copied from data/hydro/ (HUC10 2101000204, gauge USGS 50027600). The alert itself is
// served by page.route so the tests do not depend on which rises are within retention;
// /hydro/huc10-check stays live on the committed boundary check unless a test says otherwise.
const near = 'PLANT:PRASA:WTP0000131CDM0701' // Santa Isabel
const intake = 'INTAKE:PRASA:WI0000016AAA0701' // Esperanza
const alertId = 'AYL_ALR_20261205_riverrise_50027600_2315'

async function routeRiverRiseAlert(page) {
  // The page and the API share the /alerts/<id> path: answer only the API fetch.
  await page.route(`**/alerts/${alertId}`, (route) => (route.request().resourceType() === 'document' ? route.continue() : route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      alert_id: alertId, module_id: 'WEATHER_HAZARD', event_type: 'hazard', status: 'closed', severity: 2,
      review_status: 'needs_review', gap_status: 'minor', evidence_tier: 'T2', confidence: 60,
      source_title: 'Rio Coamo At Coamo, Pr — rapid rise (river stage)', operator: 'USGS',
      covert_flags: ['watershed_effect', 'intake_dependency'], municipalities: ['Coamo'], sectors_impacted: ['water'],
      linked_asset_ids: [intake, near],
    }),
  })))
}

test('a river-rise alert marks its linked plant near a HUC10 boundary from the live check', async ({ page, request }) => {
  const failures = trackRuntimeFailures(page)
  const live = await (await request.get(`${backendUrl}/hydro/huc10-check?ids=${encodeURIComponent(`${intake},${near}`)}`)).json()
  expect(live.check.current).toBe(true)
  expect(live.verdicts[near].state).toBe('AGREES_NEAR_BOUNDARY')
  expect(live.verdicts[intake].state).toBe('AGREES')
  await routeRiverRiseAlert(page)
  await page.goto(`/alerts/${alertId}`, { waitUntil: 'domcontentloaded' })
  const note = page.getByTestId('alert-huc10-check')
  await expect(note).toContainText(`Intakes and plants checked against the full-resolution USGS WBD (band ${live.check.band_m} m`)
  await expect(note).toContainText('1 of 2 not clear of every other HUC10, marked below. They stay linked.')
  const mark = page.getByTestId(`huc10-mark-${near}`)
  await expect(mark).toContainText(`near a HUC10 boundary · ${live.verdicts[near].distance_m} m from HUC10 ${live.verdicts[near].nearest_other_huc10}`)
  await expect(page.getByTestId(`huc10-mark-${intake}`)).toHaveCount(0)
  // Marked, not filtered: the plant still opens its Hydro Inventory detail.
  await page.getByRole('link', { name: new RegExp(near) }).click()
  await expect(page).toHaveURL(new RegExp(`/hydro-inventory\\?feature=${encodeURIComponent(near)}`))
  await expect(page.getByTestId('feature-huc10-check')).toContainText('Near a HUC10 boundary')
  expect(failures, failures.join('\n')).toEqual([])
})

test('a river-rise alert whose boundary check failed to load retries it in place', async ({ page }) => {
  const failures = trackRuntimeFailures(page)
  await routeRiverRiseAlert(page)
  // The check is unreachable (the automatic retry fails too) until the user retries.
  let reachable = false
  await page.route(/\/hydro\/huc10-check\?/, (route) => (reachable ? route.continue() : route.abort('failed')))
  await page.goto(`/alerts/${alertId}`, { waitUntil: 'domcontentloaded' })
  const note = page.getByTestId('alert-huc10-check')
  await expect(note).toContainText('could not be loaded, so these intakes and plants are not marked.')
  await expect(page.getByTestId(`huc10-mark-${near}`)).toHaveCount(0)
  reachable = true
  await page.getByRole('button', { name: 'Retry HUC10 check' }).click()
  await expect(note).toContainText('1 of 2 not clear of every other HUC10, marked below. They stay linked.')
  await expect(page.getByTestId(`huc10-mark-${near}`)).toContainText('near a HUC10 boundary')
  await expect(page.getByRole('button', { name: /HUC10 check/ })).toHaveCount(0)
  expect(failures, failures.join('\n')).toEqual([])
})

test('groundwater series on Monitoring can be filtered by aquifer', async ({ page, request }) => {
  const failures = trackRuntimeFailures(page)
  const wells = await (await request.get(`${backendUrl}/hydro/aquifer-wells?aquifer=AQ:USGS_AQFR:110SCPL`)).json()
  expect(wells.authoritative).toBeGreaterThan(100)
  await page.goto('/monitoring?tab=groundwater', { waitUntil: 'domcontentloaded' })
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

  await page.goto('/monitoring?tab=map', { waitUntil: 'domcontentloaded' })
  const workspace = page.getByTestId('hydro-map-workspace')
  await expect(workspace).toBeVisible()
  await expect(workspace.getByRole('group', { name: 'Map layers' }).getByRole('checkbox')).toHaveCount(11)
  await expect(workspace.getByLabel('Dams (NID)')).toBeChecked()
  await expect(workspace.getByLabel('Wetlands (NWI)')).not.toBeChecked()
  await expect(workspace.locator('canvas')).toBeVisible()

  await page.getByRole('tab', { name: /Groundwater/ }).click()
  await page.getByRole('combobox', { name: 'Monitoring series' }).click()
  await page.getByRole('option', { name: 'Groundwater depth (discrete)' }).click()
  await page.getByTestId('aquifer-filter').getByRole('combobox', { name: 'Aquifer filter' }).click()
  await page.getByRole('option', { name: /South Coastal Plain Alluvial Aquifer/ }).click()
  const panel = page.getByTestId('aquifer-series')
  await expect(panel).toContainText('Aquifer depth anomaly (median of wells)')
  if (!series.readings_present) await expect(panel).toContainText('This server holds no reading files')
  expect(failures, failures.join('\n')).toEqual([])
})
