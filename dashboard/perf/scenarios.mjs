// How the measures are taken, the same way for every build. A driver only says what
// to click and what must be drawn afterwards.

import { performance } from 'node:perf_hooks'
import { setTimeout as sleep } from 'node:timers/promises'
import { add } from './browser.mjs'
import { resetHome, startServer, waitForData } from './serve.mjs'
import { median, quantile } from './stats.mjs'

// Dos Bocas: no other asset within 1.6 km, so a click there can only mean this one.
export const FIXED_ASSET = 'PWR00008'
// Vieques: outside everything a page shows before the jump.
const ELSEWHERE = { center: [-65.45, 18.13], zoom: 12 }
const WHOLE_ISLAND = [[-67.3, 17.87], [-65.2, 18.55]]
// Between two cities, across the mountains, out and back in. A few long legs: a jump
// for every frame would end a camera move each time, which no user does.
export const PATH = [
  { center: [-66.1, 18.4], zoom: 11, duration: 1500 },
  { center: [-66.6, 18.05], zoom: 11, duration: 1500 },
  { center: [-66.4, 18.22], zoom: 8.25, duration: 1500 },
  { center: [-67.1, 18.2], zoom: 10, duration: 1500 },
]
// Once along the path are some 50 frames when the processor draws them, and then the
// 95th percentile is the matter of two or three of them.
const PATHS_PER_RUN = 3
// With fewer frames than this in eighteen seconds nothing can be said about their pace.
const MIN_FRAMES = 20
// Hiding features takes a few frames, so that one frame more or less is a large part of
// the time. The median of some clicks is steadier than any one of them.
const CLICKS_PER_RUN = 5
const QUIET_MS = 500
// A page repeats some of its requests: the health check every 15 s and, where it shows
// them, outages and drought alerts every minute. A window of one minute holds the same
// number of these on every run, and starts at the same moment in the life of the page.
const IDLE_START_MS = 20_000
const IDLE_MS = 60_000
const CLICK_MARGIN = 40

async function settle(tab) {
  await tab.page.waitForLoadState('networkidle')
  await tab.call('quiet', QUIET_MS)
}

// Returns the megabytes of JavaScript objects that are still in use.
async function collectGarbage({ page }) {
  const session = await page.context().newCDPSession(page)
  // The second pass collects what the first one only finalized.
  await session.send('HeapProfiler.collectGarbage')
  await session.send('HeapProfiler.collectGarbage')
  const { usedSize } = await session.send('Runtime.getHeapUsage')
  await session.detach()
  return usedSize / 2 ** 20
}

// Everything a driver may use besides Playwright's own page.
function contextOf(tab, { base, asset }) {
  const { page } = tab
  const place = [asset.lon, asset.lat]
  const ctx = {
    page,
    base,
    asset,
    jump: () => page.evaluate(({ center, zoom }) => {
      window.__perf.begin()
      window.__perf.show(center, zoom)
    }, ELSEWHERE),
    showWholeIsland: () => tab.call('fit', WHOLE_ISLAND),
    showAsset: (zoom) => tab.call('show', place, zoom),
    async pointAtAsset(pinLayers) {
      ctx.point = await tab.call('freePoint', CLICK_MARGIN)
      await tab.call('show', place, 14, ctx.point)
      await settle(tab)
      const pins = await tab.call('pinsAt', ctx.point, pinLayers)
      if (pins.length !== 1) throw new Error(`one pin should lie under the point to click, not ${pins.length} (${pins.join(', ')})`)
      // A mouse is over a pin before it clicks; what that shows is not part of the click.
      await page.mouse.move(ctx.point.x, ctx.point.y)
    },
    click: () => page.mouse.click(ctx.point.x, ctx.point.y),
  }
  return ctx
}

// One build at work: `build` is { dir, python, home, driver }, `asset` the row of
// FIXED_ASSET. At most one server runs at a time.
export function createStage({ build, browser, asset, log = () => {} }) {
  const { routes, measures } = build.driver
  const pageErrors = {}
  const writtenFiles = {}
  let server = null
  let visited = new Set()

  // What one page saved must not greet the next: a build that remembers its layers and its
  // camera would start with more to draw than a build that forgets them.
  const forget = async () => {
    for (const name of await resetHome(build.home)) add(writtenFiles, name)
  }

  const stopServer = async () => {
    await server?.stop()
    server = null
    visited = new Set()
    await forget()
  }

  const withTab = async (route, options, use) => {
    await forget()
    const tab = await browser.open({ ready: { drawn: route.drawn, atLeast: route.atLeast }, ...options })
    const leave = () => {
      for (const message of tab.errors) add(pageErrors, message)
      return tab.close()
    }
    let result
    try {
      result = await use(tab)
    } catch (error) {
      // A page that broke often cannot be closed either. The first error says why.
      await leave().catch((second) => log(`  and its page could not be closed: ${second.message}`))
      throw error
    }
    await leave()
    return result
  }
  const load = async (tab, route) => {
    tab.openedAt = performance.now()
    await tab.page.goto(server.base + route.path, { waitUntil: 'commit' })
    const { features } = await tab.finished()
    visited.add(route)
    return features
  }
  const visit = (name, use) => withTab(routes[name], {}, async (tab) => {
    await load(tab, routes[name])
    await settle(tab)
    return use(tab)
  })

  // From the moment the server's process is created until the map is drawn. One
  // clock, of this process: neither the server nor the page sees both ends.
  const coldStart = async (options = {}) => {
    await stopServer()
    return withTab(routes.map, options, async (tab) => {
      server = await startServer(build)
      const answered = performance.now()
      const features = await load(tab, routes.map)
      const drawn = performance.now()
      return [drawn - server.spawnedAt, { server_ms: answered - server.spawnedAt, page_ms: drawn - answered, features }]
    })
  }

  // The first visit of a page finds nothing prepared on the server; the measures
  // after the cold start are about the page, so that visit is not one of them.
  const warmUp = async () => {
    server ??= await startServer(build)
    await waitForData(server.base)
    for (const [name, route] of Object.entries(routes)) {
      if (!visited.has(route)) await visit(name, () => {})
    }
  }

  // One action of the driver, from its click until its stop condition holds: all of it, and
  // the time until the map had drawn it and until its text could be read.
  const act = async (tab, id) => {
    const ctx = contextOf(tab, { base: server.base, asset })
    await measures[id].prepare?.(ctx)
    await settle(tab)
    await tab.call('arm', await measures[id].stop(ctx))
    await measures[id].start(ctx)
    const { start, stop, drawnAt, readAt, features, observed } = await tab.finished()
    return { total: stop - start, drawn: drawnAt - start, read: readAt === null ? undefined : readAt - start, features, ...(observed && { observed }) }
  }

  const actRepeatedly = async (tab, id, times) => {
    const runs = [await act(tab, id)]
    while (runs.length < times) {
      await measures[id].undo(contextOf(tab, { base: server.base, asset }))
      runs.push(await act(tab, id))
    }
    return runs
  }

  return { browser, pageErrors, writtenFiles, stopServer, coldStart, warmUp, visit, act, actRepeatedly }
}

const single = (id, route = 'map') => ({
  ids: [id],
  take: ({ visit, act }, record) => visit(route, async (tab) => {
    const { total, features, observed } = await act(tab, id)
    record(id, total, { features, ...(observed && { observed }) })
  }),
})
const ACTIVATIONS = ['layer_activation.barrios', 'layer_activation.gauges', 'layer_activation.alerts']

// In the order they are run. Each one opens a page of its own, on which nothing of the
// earlier ones is left, so that `--only` gives the same numbers as a full run.
// `record(id, value, detail)` keeps a sample at once: an error later in the same scenario
// does not take it back. The detail says how much was drawn: `features` for each layer that
// was waited for, or `tiles`. The report compares these between the builds.
export const SCENARIOS = [
  {
    ids: ['offline_cold_start'],
    cold: true,
    take: async ({ coldStart }, record) => record('offline_cold_start', ...await coldStart({ offline: true })),
  },
  {
    ids: ['cold_start'],
    cold: true,
    take: async ({ coldStart }, record) => record('cold_start', ...await coldStart()),
  },
  {
    ids: ['map_init', 'sources_at_start', 'layers_at_start', 'cpu_idle'],
    take: ({ visit, browser }, record, wanted) => visit('map', async (tab) => {
      const { constructed, loaded } = await tab.call('times')
      record('map_init', loaded - constructed)
      const { sources, layers } = await tab.call('size')
      record('sources_at_start', sources)
      record('layers_at_start', layers)
      // Unrequested idle has no sample; the prior clocks are unchanged.
      if (wanted && !wanted.has('cpu_idle')) return
      // Some time after a page has loaded Chromium tidies its memory. That work would
      // fall into some of the measured windows and not into others.
      await collectGarbage(tab)
      await sleep(Math.max(1000, tab.openedAt + IDLE_START_MS - performance.now()))
      const startsAt = performance.now()
      const requests = tab.requests
      const before = await browser.cpuSeconds()
      await sleep(IDLE_MS)
      record('cpu_idle', await browser.cpuSeconds() - before, {
        window_start_ms: startsAt - tab.openedAt, window_ms: IDLE_MS, requests: tab.requests - requests,
      })
    }),
  },
  {
    ids: [...ACTIVATIONS, 'heap', 'renderer_memory'],
    take: ({ visit, act, browser }, record) => visit('map', async (tab) => {
      for (const id of ACTIVATIONS) {
        const { total, features } = await act(tab, id)
        record(id, total, { features })
      }
      await tab.call('travel', PATH)
      await settle(tab)
      record('heap', await collectGarbage(tab))
      record('renderer_memory', await browser.rendererMegabytes())
    }),
  },
  {
    ids: ['pan_zoom.median', 'pan_zoom.p95', 'cpu_pan'],
    take: ({ visit, browser }, record) => visit('map', async (tab) => {
      const before = await browser.cpuSeconds()
      const { intervals, animationFrames } = await tab.call('travel', Array(PATHS_PER_RUN).fill(PATH).flat())
      const seconds = await browser.cpuSeconds() - before
      if (intervals.length < MIN_FRAMES) throw new Error(`the map drew only ${intervals.length} frames along the path, at least ${MIN_FRAMES} are needed`)
      // Over at the second frame, however long that takes.
      await tab.call('watch', { ...PATH[0], duration: 10_000 })
      const detail = { frames: intervals.length, animation_frames: animationFrames, cpu_s: seconds }
      record('pan_zoom.median', median(intervals), detail)
      record('pan_zoom.p95', quantile(intervals, 0.95), detail)
      // The path takes a fixed time, so a build that draws more frames in it also uses
      // more CPU time. Per frame the two can be compared.
      record('cpu_pan', (seconds * 1000) / intervals.length, detail)
    }),
  },
  {
    ids: ['raster_tiles'],
    take: ({ visit, act }, record) => visit('map', async (tab) => {
      const before = tab.stubbed
      const { total } = await act(tab, 'raster_tiles')
      const tiles = tab.stubbed - before
      if (tiles === 0) throw new Error('the jump asked for no raster tile, so there was nothing to load')
      record('raster_tiles', total, { tiles })
    }),
  },
  {
    // Two values, because the slower of the two parts would hide the other one.
    ids: ['selection.record', 'selection.highlight'],
    take: ({ visit, act }, record) => visit('map', async (tab) => {
      const { read, drawn, features } = await act(tab, 'selection')
      record('selection.record', read)
      record('selection.highlight', drawn, { features })
    }),
  },
  {
    ids: ['filter'],
    take: ({ visit, actRepeatedly }, record) => visit('map', async (tab) => {
      const runs = await actRepeatedly(tab, 'filter', CLICKS_PER_RUN)
      const clicks = runs.map(({ total }) => total)
      record('filter', median(clicks), { clicks, features: runs.at(-1).features })
    }),
  },
  {
    ids: ['large_vector_layer'],
    take: ({ visit, act }, record) => visit('water', async (tab) => {
      const { total, features } = await act(tab, 'large_vector_layer')
      // The two builds show this layer on maps of different size.
      record('large_vector_layer', total, { features, canvas: await tab.call('canvasSize') })
    }),
  },
  single('mode_switch'),
  single('time_step'),
  single('panel_resize'),
]
