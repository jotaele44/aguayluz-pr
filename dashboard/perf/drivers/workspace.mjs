// Common registry map in the unfinished Claude pilot and its continuation.
// No old per-page controls, candidate-only drivers or guessed thresholds.
export const WORKSPACE_MEASURES = Object.freeze([
  'cold_start', 'offline_cold_start', 'map_init', 'sources_at_start', 'layers_at_start',
  'cpu_idle', 'pan_zoom.median', 'pan_zoom.p95', 'cpu_pan',
])
export default {
  name: 'registry workspace (common readiness)',
  // The default overview sources genuinely render these layers in both trees.
  // Do not require optional drought data or an outline hidden by raster tiles.
  routes: { map: { path: '/map', drawn: ['power_assets-cluster', 'water_monitoring_sites-cluster', 'service_events-dot'] } },
  measures: {},
}

// These actions are only present in the continuation. The old Claude tree has
// no equivalent controls; never put them in the base driver or default common
// denominator. Limits remain the owner's separate decision.
export const WORKSPACE_CANDIDATE_MEASURES = Object.freeze(['mode_switch', 'time_step', 'panel_resize'])
const dialog = (page) => page.getByRole('dialog', { name: 'Workspace modes and views' })
const open = ({ page }) => page.getByRole('button', { name: 'Workspace modes and views', exact: true }).click()
const modeControl = (page) => dialog(page).getByLabel('Map mode')
const hazard = (page) => dialog(page).getByRole('heading', { name: 'Hazard alerts', exact: true }).locator('..')
const dates = async (page, from, through) => {
  const section = hazard(page)
  await section.getByLabel('From (inclusive)').fill(from)
  await section.getByLabel('Through (inclusive)').fill(through)
}
const applyDates = (page) => hazard(page).getByRole('button', { name: 'Apply dates', exact: true }).click()
const hazardReady = (page, match) => page.waitForFunction(({ exact, smaller }) => {
  const map = window.__perf?.maps?.at(-1)
  const id = 'src-hazard_alerts'
  const count = map?.getStyle()?.sources?.[id]?.data?.features?.length
  return Number.isInteger(count) && count > 0 && (exact === undefined || count === exact) &&
    (smaller === undefined || count < smaller) && map.isSourceLoaded(id) &&
    map.getLayer('hazard_alerts-dot') && map.queryRenderedFeatures({ layers: ['hazard_alerts-dot'] }).length > 0
}, match)
const sourceCount = (page) => page.evaluate(() => window.__perf.maps.at(-1).getStyle().sources['src-hazard_alerts'].data.features.length)
const separator = (page) => page.getByRole('separator', { name: 'Resize left dock', exact: true })

export const workspaceCandidateDriver = {
  name: 'registry workspace (continuation controls)',
  routes: { map: { path: '/map', drawn: ['power_assets-cluster', 'water_monitoring_sites-cluster', 'service_events-dot'] } },
  measures: {
    mode_switch: {
      async prepare(ctx) {
        await open(ctx)
        const { page, base } = ctx
        if (await modeControl(page).inputValue() !== 'overview') throw new Error('mode timing needs the unmodified overview')
        const response = await fetch(base + '/gis-workspace/watersheds')
        if (!response.ok) throw new Error('watershed census unavailable for hydrology readiness')
        const { watersheds } = await response.json()
        if (!Array.isArray(watersheds) || !watersheds.length || new Set(watersheds.map(({ id }) => id)).size !== watersheds.length) {
          throw new Error('hydrology readiness requires a nonempty unique watershed census')
        }
        ctx.watershedCount = watersheds.length
      },
      start: ({ page }) => modeControl(page).selectOption('hydrology'),
      stop: ({ watershedCount }) => ({
        startEvent: { type: 'change', selector: 'select:has(option[value="hydrology"])' },
        control: { selector: 'select:has(option[value="hydrology"])', value: 'hydrology' },
        drawn: ['watersheds-line', 'streams_canals-line'],
        hidden: { layer: 'power_assets-cluster' },
        sourceFeatures: { 'src-watersheds': watershedCount },
        retainView: true,
      }),
    },
    time_step: {
      async prepare(ctx) {
        const { page } = ctx
        await open(ctx)
        await modeControl(page).selectOption('hazards')
        await dialog(page).getByRole('button', { name: 'Timeline', exact: true }).click()
        // All dates -> a fixed, nonempty historic week on the frozen corpus.
        // Calibrate the actual stacked renderer source, not the total raw alert
        // ledger; if the date range is absent, empty, or unchanged, fail closed.
        await dates(page, '', '')
        await applyDates(page)
        await hazard(page).getByText('Effective window: No limit to No limit', { exact: true }).waitFor()
        await hazardReady(page, {})
        await page.waitForLoadState('networkidle')
        await page.evaluate(() => window.__perf.quiet(500))
        const all = await sourceCount(page)
        const from = '2026-12-01', to = '2026-12-07'
        await dates(page, from, to)
        await applyDates(page)
        await hazardReady(page, { smaller: all })
        ctx.filteredCount = await sourceCount(page)
        if (ctx.filteredCount <= 0 || ctx.filteredCount >= all) throw new Error('time step did not reduce a nonempty source')
        await dates(page, '', '')
        await applyDates(page)
        await hazard(page).getByText('Effective window: No limit to No limit', { exact: true }).waitFor()
        await hazardReady(page, { exact: all })
        // Enter the next dates without committing; only Apply dates starts the clock.
        await dates(page, from, to)
      },
      start: ({ page }) => applyDates(page),
      stop: ({ filteredCount }) => ({
        startEvent: { type: 'click', selector: 'button' },
        drawn: ['hazard_alerts-dot'],
        sourceFeatures: { 'src-hazard_alerts': filteredCount },
        retainView: true,
      }),
    },
    panel_resize: {
      async prepare(ctx) {
        const { page } = ctx
        await open(ctx)
        await dialog(page).getByRole('button', { name: 'Layer manager', exact: true }).click()
        await dialog(page).getByRole('button', { name: 'Dock this panel', exact: true }).click()
        const handle = separator(page)
        await handle.waitFor()
        const before = Number(await handle.getAttribute('aria-valuenow'))
        const max = Number(await handle.getAttribute('aria-valuemax'))
        const frame = await page.locator('.ayl-map-frame').evaluate((node) => node.getBoundingClientRect().width)
        if (before + 16 > max || frame - 16 < 300) throw new Error('the 16px resize step has insufficient room')
        ctx.size = before + 16
        ctx.frame = frame - 16
        await handle.focus()
      },
      start: ({ page }) => separator(page).press('ArrowRight'),
      stop: ({ size, frame }) => ({
        startEvent: { type: 'keydown', key: 'ArrowRight', selector: '[role="separator"][aria-label="Resize left dock"]' },
        control: { selector: '[role="separator"][aria-label="Resize left dock"]', attribute: 'aria-valuenow', value: String(size) },
        frame: { selector: '.ayl-map-frame', width: frame },
        finishAt: 'frame',
        drawn: ['power_assets-cluster'],
        retainView: true,
      }),
    },
  },
}
