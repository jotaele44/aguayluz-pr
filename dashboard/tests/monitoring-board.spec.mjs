import { expect, test } from '@playwright/test'

const TABS = [
  ['rivers', 'Rivers and floods'], ['reservoirs', 'Reservoirs'], ['rain', 'Rain and drought'], ['groundwater', 'Groundwater'],
  ['coastal', 'Coastal water'], ['power', 'Power'], ['incidents', 'Incidents'], ['map', 'Map and coverage'],
]

let failures
test.beforeEach(({ page }) => {
  failures = []
  page.on('pageerror', (error) => failures.push(`page error: ${error.message}`))
  page.on('response', (response) => { if (response.status() >= 500) failures.push(`${response.status()} ${response.url()}`) })
})
test.afterEach(() => { expect(failures, failures.join('\n')).toEqual([]) })

test('every monitoring tab opens from the tab list and from its link', async ({ page }) => {
  await page.goto('/monitoring', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('tab')).toHaveCount(TABS.length)
  for (const [key, title] of TABS) {
    await page.goto(`/monitoring?tab=${key}`, { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('heading', { level: 2, name: title })).toBeVisible()
  }
  await page.getByRole('tab', { name: /Rivers/ }).click()
  await expect(page.getByRole('heading', { level: 2, name: 'Rivers and floods' })).toBeVisible()
  expect(new URL(page.url()).searchParams.get('tab')).toBe('rivers')
  await page.goBack()
  await expect(page.getByRole('heading', { level: 2, name: 'Map and coverage' })).toBeVisible()
})

test('one drag of the time line reads every river row at that moment', async ({ page }) => {
  await page.goto('/monitoring?tab=rivers', { waitUntil: 'domcontentloaded' })
  const strip = page.locator('.ayl-strip').nth(1)
  await expect(strip).toBeVisible({ timeout: 20_000 })
  const line = page.getByRole('slider', { name: 'Time line' })
  await expect(line).toHaveAttribute('aria-valuetext', 'Now')
  const box = await strip.boundingBox()
  await page.mouse.move(box.x + box.width * 0.7, box.y + 10)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.5, box.y + 10, { steps: 3 })
  await page.mouse.up()
  await expect(line).not.toHaveAttribute('aria-valuetext', 'Now')
  await page.getByRole('button', { name: 'Back to now' }).click()
  await expect(line).toHaveAttribute('aria-valuetext', 'Now')
})

test('a custom tab survives a reload', async ({ page }) => {
  await page.goto('/monitoring', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'New tab' }).click()
  await page.getByLabel('Tab name').fill('Storm watch')
  await page.getByRole('checkbox', { name: 'River rise' }).check()
  await page.getByRole('checkbox', { name: 'Active alerts' }).check()
  await page.getByRole('button', { name: 'Create tab' }).click()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('tab', { name: /Storm watch/ })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('region', { name: 'River rise' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Active alerts' })).toBeVisible()
})

test('split view shows two tabs from 1280px and one below it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/monitoring?tab=rivers&split=incidents', { waitUntil: 'domcontentloaded' })
  const second = page.getByRole('region', { name: 'Second pane: Incidents' })
  await expect(second.getByRole('heading', { level: 2, name: 'Incidents' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: 'Rivers and floods' })).toBeVisible()
  await page.setViewportSize({ width: 1100, height: 900 })
  await expect(second).toHaveCount(0)
  await expect(page.getByText(/opens beside this tab on a window at least 1280/)).toBeVisible()
})

test('on a phone the board fits the screen and a row opens its detail sheet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/monitoring?tab=rivers', { waitUntil: 'domcontentloaded' })
  const row = page.locator('.ayl-row-name').first()
  await expect(row).toBeVisible({ timeout: 20_000 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  const name = await row.locator('.ayl-name').innerText()
  await row.click()
  await expect(page.getByRole('dialog', { name })).toBeVisible()
})

test('the open series menu stays on screen when the gauges above it arrive', async ({ page }) => {
  let release
  const held = new Promise((resolve) => { release = resolve })
  await page.route('**/hydromet/river-rise**', async (route) => { await held; await route.continue() })
  await page.goto('/monitoring?tab=rivers', { waitUntil: 'domcontentloaded' })
  await page.getByLabel('Monitoring series').click()
  const option = page.getByRole('option', { name: 'Annual peak streamflow' })
  await expect(option).toBeInViewport()
  release()
  await expect(page.locator('.ayl-row').first()).toBeAttached({ timeout: 20_000 })
  await expect(option).toBeInViewport()
  await option.click()
  await expect(page.getByLabel('Monitoring series')).toContainText('Annual peak streamflow')
})
