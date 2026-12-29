// @vitest-environment node
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FIXED_ASSET, PATH, SCENARIOS, createStage } from './scenarios.mjs'
import { prepareHome } from './serve.mjs'

// One clock for everything, which only the stand-ins below move on, and one list of what
// the harness asked for, in order.
const world = vi.hoisted(() => ({ now: 0, steps: [], whileAsleep: () => {} }))
vi.mock('node:timers/promises', () => ({
  setTimeout: async (ms) => {
    world.now += ms
    world.steps.push(`sleep ${ms}`)
    world.whileAsleep(ms)
  },
}))
vi.mock('./serve.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    // The tests without a folder of their own have nothing to put back.
    resetHome: (home) => (home ? actual.resetHome(home) : []),
    startServer: async () => {
      const spawnedAt = world.now
      world.now += 1500
      world.steps.push('start server')
      return { base: 'http://127.0.0.1:4321', spawnedAt, stop: async () => { world.steps.push('stop server') } }
    },
    waitForData: async () => { world.steps.push('wait for data') },
  }
})

const did = (step) => { world.steps.push(step) }
const action = (name, more) => ({
  start: async () => did(`do ${name}`),
  stop: async () => ({ drawn: [name] }),
  ...more,
})
const driver = {
  name: 'stand-in',
  routes: {
    map: { path: '/map', drawn: ['clusters'], atLeast: { clusters: 2 } },
    water: { path: '/monitoring', drawn: ['wells'] },
  },
  measures: {
    'layer_activation.barrios': action('barrios'),
    'layer_activation.gauges': action('gauges'),
    'layer_activation.alerts': action('alerts'),
    raster_tiles: { start: (ctx) => ctx.jump(), stop: async () => ({ tiles: true }) },
    selection: { prepare: (ctx) => ctx.pointAtAsset(['assets-dot']), start: (ctx) => ctx.click(), stop: async ({ asset }) => ({ text: [asset.asset_id] }) },
    filter: action('filter', { undo: async () => did('undo filter') }),
    large_vector_layer: action('streams'),
    time_step: action('step'),
  },
}

// `runs` are the times the page's clock gives for the driver's actions, one after the
// other, and `calls` what the functions of page-clock.mjs return.
function standIn({ runs = [], calls = {}, cpu = [], tilesPerJump = 0, onOpen = () => {}, home } = {}) {
  const left = { runs: [...runs], cpu: [...cpu] }
  const opened = []
  const perf = {
    begin: () => did('begin'),
    show: (...args) => did(`show ${JSON.stringify(args)}`),
  }
  vi.stubGlobal('window', { __perf: perf })
  const browser = {
    open: async (options) => {
      let loaded = false
      const tab = {
        stubbed: 0,
        requests: 7,
        errors: [],
        page: {
          goto: async (url) => {
            did(`goto ${new URL(url).pathname}`)
            await onOpen(tab)
            world.now += 500
          },
          waitForLoadState: async (state) => did(state),
          evaluate: async (work, arg) => {
            work(arg)
            tab.stubbed += tilesPerJump
          },
          context: () => ({
            newCDPSession: async () => ({
              send: async (method) => {
                did(method)
                return { usedSize: 48 * 2 ** 20 }
              },
              detach: async () => {},
            }),
          }),
          mouse: {
            move: async (x, y) => did(`mouse to ${x},${y}`),
            click: async (x, y) => did(`click ${x},${y}`),
          },
        },
        call: async (name, ...args) => {
          did(name)
          return typeof calls[name] === 'function' ? calls[name](...args) : calls[name]
        },
        // The first time it is asked for the default layers, then for the driver's actions.
        finished: async () => {
          if (loaded) return { features: { layer: 9 }, readAt: null, ...left.runs.shift() }
          loaded = true
          world.now += 3500
          return { start: 0, stop: 3500, features: { clusters: 12 } }
        },
        close: async () => did('close'),
      }
      opened.push({ options, tab })
      did('open')
      return tab
    },
    cpuSeconds: async () => {
      did('read cpu')
      return left.cpu.shift()
    },
    rendererMegabytes: async () => 351,
  }
  const log = vi.fn()
  const asset = { asset_id: FIXED_ASSET, lon: -66.67, lat: 18.33 }
  return { stage: createStage({ build: { driver, home }, browser, asset, log }), browser, opened, log }
}
const took = (stop, more) => ({ start: 1000, stop, drawnAt: stop, ...more })

// Runs the scenario that takes `id`, on a stage whose server is up and has been visited.
async function take(id, options) {
  const scenario = SCENARIOS.find(({ ids }) => ids.includes(id))
  const { stage, ...rest } = standIn(options)
  if (!scenario.cold) await stage.warmUp()
  world.steps.length = 0
  const kept = {}
  await scenario.take(stage, (measure, value, detail) => {
    expect(scenario.ids).toContain(measure)
    kept[measure] = detail === undefined ? { value } : { value, detail }
  })
  return { kept, stage, ...rest }
}

beforeEach(() => {
  world.now = 0
  world.steps.length = 0
  world.whileAsleep = () => {}
  vi.spyOn(performance, 'now').mockImplementation(() => world.now)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('a cold start', () => {
  const both = { value: 5500, detail: { server_ms: 1500, page_ms: 4000, features: { clusters: 12 } } }

  it('is timed from the creation of a new server until the map is drawn', async () => {
    const { kept, stage, opened } = await take('cold_start')
    expect(kept).toEqual({ cold_start: both })
    // Nothing is waited for between the server's answer and the page.
    expect(world.steps).toEqual(['open', 'start server', 'goto /map', 'close'])
    expect(opened[0].options).toEqual({ ready: { drawn: ['clusters'], atLeast: { clusters: 2 } } })

    world.steps.length = 0
    await stage.coldStart()
    expect(world.steps.slice(0, 3)).toEqual(['stop server', 'open', 'start server'])
  })

  it('is taken a second time without the internet', async () => {
    const { kept, opened } = await take('offline_cold_start')
    expect(kept).toEqual({ offline_cold_start: both })
    expect(opened.map(({ options }) => options.offline)).toEqual([true])
  })
})

describe('the warm-up', () => {
  it('waits for the data and opens every page once for each server', async () => {
    const { stage } = standIn()
    await stage.warmUp()
    const visit = (route) => ['open', `goto ${route}`, 'networkidle', 'quiet', 'close']
    expect(world.steps).toEqual(['start server', 'wait for data', ...visit('/map'), ...visit('/monitoring')])

    world.steps.length = 0
    await stage.warmUp()
    expect(world.steps).toEqual(['wait for data'])

    await stage.stopServer()
    world.steps.length = 0
    await stage.warmUp()
    expect(world.steps.filter((step) => step.startsWith('goto'))).toEqual(['goto /map', 'goto /monitoring'])
  })
})

describe('an action', () => {
  it('begins on a page at rest and is timed by the clock of the page', async () => {
    const quiet = vi.fn()
    const arm = vi.fn()
    const { kept } = await take('large_vector_layer', { runs: [took(1360)], calls: { quiet, arm, canvasSize: '308 × 340' } })
    expect(kept).toEqual({ large_vector_layer: { value: 360, detail: { features: { layer: 9 }, canvas: '308 × 340' } } })
    const settled = ['networkidle', 'quiet']
    expect(world.steps).toEqual(['open', 'goto /monitoring', ...settled, ...settled, 'arm', 'do streams', 'canvasSize', 'close'])
    expect(quiet).toHaveBeenLastCalledWith(500)
    expect(arm).toHaveBeenCalledExactlyOnceWith({ drawn: ['streams'] })
  })

  it('gives every layer its own time, and the memory with all of them on', async () => {
    const travel = vi.fn()
    const { kept } = await take('heap', { runs: [took(1100), took(1200), took(1300)], calls: { travel } })
    const detail = { features: { layer: 9 } }
    expect(kept).toEqual({
      'layer_activation.barrios': { value: 100, detail },
      'layer_activation.gauges': { value: 200, detail },
      'layer_activation.alerts': { value: 300, detail },
      heap: { value: 48 },
      renderer_memory: { value: 351 },
    })
    expect(travel).toHaveBeenCalledExactlyOnceWith(PATH)
    // What is no longer used must not count.
    const collected = ['HeapProfiler.collectGarbage', 'HeapProfiler.collectGarbage', 'Runtime.getHeapUsage']
    expect(world.steps.slice(-7)).toEqual(['travel', 'networkidle', 'quiet', ...collected, 'close'])
  })

  it('gives the median of five clicks on the filter, with everything shown again in between', async () => {
    const runs = [1050, 1010, 1040, 1020, 1300].map((stop) => took(stop))
    const { kept } = await take('filter', { runs })
    expect(kept).toEqual({ filter: { value: 40, detail: { clicks: [50, 10, 40, 20, 300], features: { layer: 9 } } } })
    const clicks = world.steps.filter((step) => /filter/.test(step))
    expect(clicks).toEqual(['do filter', ...Array(4).fill(['undo filter', 'do filter']).flat()])
  })

  it('keeps apart when a record can be read and when its highlight is drawn', async () => {
    const calls = { freePoint: { x: 640, y: 380 }, pinsAt: ['assets-dot'], show: vi.fn(), arm: vi.fn() }
    const run = { start: 1000, drawnAt: 1550, features: { ring: 1 } }
    const at = async (readAt) => (await take('selection.record', { calls, runs: [{ ...run, readAt, stop: Math.max(1550, readAt) }] })).kept
    const highlight = { value: 550, detail: { features: { ring: 1 } } }
    expect(await at(1200)).toEqual({ 'selection.record': { value: 200 }, 'selection.highlight': highlight })
    expect(await at(2400)).toEqual({ 'selection.record': { value: 1400 }, 'selection.highlight': highlight })

    expect(calls.show).toHaveBeenLastCalledWith([-66.67, 18.33], 14, { x: 640, y: 380 })
    expect(calls.arm).toHaveBeenLastCalledWith({ text: ['PWR00008'] })
    // The mouse is already there and what that shows is over when the clock is armed.
    expect(world.steps.slice(-6)).toEqual(['mouse to 640,380', 'networkidle', 'quiet', 'arm', 'click 640,380', 'close'])
  })

  it('has no time for a record that the driver does not wait for', async () => {
    const calls = { freePoint: { x: 1, y: 1 }, pinsAt: ['assets-dot'] }
    const { kept } = await take('selection.record', { calls, runs: [took(1550)] })
    expect(kept['selection.record']).toEqual({ value: undefined })
  })

  it('clicks only where a single pin lies', async () => {
    const calls = { freePoint: { x: 640, y: 380 }, pinsAt: ['assets-dot', 'events-dot'] }
    await expect(take('selection.record', { calls })).rejects.toThrow('one pin should lie under the point to click, not 2 (assets-dot, events-dot)')
    await expect(take('selection.record', { calls: { ...calls, pinsAt: [] } })).rejects.toThrow('not 0')
    expect(world.steps).not.toContain('click 640,380')
  })

  it('counts the tiles a jump asked for, and is no measure without one', async () => {
    const { kept } = await take('raster_tiles', { runs: [took(2500)], tilesPerJump: 24 })
    expect(kept).toEqual({ raster_tiles: { value: 1500, detail: { tiles: 24 } } })
    // The clock starts before the map moves.
    expect(world.steps.slice(-3)).toEqual(['begin', 'show [[-65.45,18.13],12]', 'close'])
    await expect(take('raster_tiles', { runs: [took(2500)] })).rejects.toThrow('the jump asked for no raster tile')
  })

  it('of the new interface is timed like any other once a driver has it', async () => {
    const { kept } = await take('time_step', { runs: [took(1080)] })
    expect(kept).toEqual({ time_step: { value: 80, detail: { features: { layer: 9 } } } })
  })
})

describe('the map page at rest', () => {
  const calls = { times: { constructed: 200, loaded: 900 }, size: { sources: 17, layers: 26 } }

  it('is read once, and its CPU time over the same minute of its life on every run', async () => {
    const onOpen = (tab) => { world.whileAsleep = (ms) => { tab.requests += Math.floor(ms / 15_000) } }
    const { kept } = await take('cpu_idle', { calls, cpu: [5, 5.25], onOpen })
    expect(kept).toEqual({
      map_init: { value: 700 },
      sources_at_start: { value: 17 },
      layers_at_start: { value: 26 },
      cpu_idle: { value: 0.25, detail: { window_start_ms: 20_000, window_ms: 60_000, requests: 4 } },
    })
    // The page was opened at 0, and took 4 s to load.
    expect(world.steps.slice(-6)).toEqual(['Runtime.getHeapUsage', 'sleep 16000', 'read cpu', 'sleep 60000', 'read cpu', 'close'])
  })

  it('has at least a second between tidying the memory and the window, and says when that began', async () => {
    const { kept } = await take('cpu_idle', { calls, cpu: [1, 1], onOpen: () => { world.now += 25_000 } })
    expect(world.steps).toContain('sleep 1000')
    expect(kept.cpu_idle.detail).toEqual({ window_start_ms: 30_000, window_ms: 60_000, requests: 0 })
  })
})

describe('the camera path', () => {
  // Nineteen frames of 100 ms and one of 500.
  const intervals = [...Array(19).fill(100), 500]
  const travelled = (drawn) => ({ travel: vi.fn(() => ({ intervals: drawn, animationFrames: 60 })), watch: vi.fn() })

  it('gives the pace of the frames and their CPU time', async () => {
    const calls = travelled(intervals)
    const { kept } = await take('cpu_pan', { calls, cpu: [2, 5] })
    const detail = { frames: 20, animation_frames: 60, cpu_s: 3 }
    expect(kept).toEqual({
      'pan_zoom.median': { value: 100, detail },
      // Rank 18.05 of 0 to 19.
      'pan_zoom.p95': { value: expect.closeTo(120, 6), detail },
      cpu_pan: { value: 150, detail },
    })
    expect(calls.travel).toHaveBeenCalledExactlyOnceWith([...PATH, ...PATH, ...PATH])
    // Looking at the picture costs time too, so it comes after the last reading. A slow
    // machine must get its two frames within the movement.
    expect(world.steps.slice(-5)).toEqual(['read cpu', 'travel', 'read cpu', 'watch', 'close'])
    expect(calls.watch.mock.lastCall[0].duration).toBeGreaterThanOrEqual(10_000)
  })

  it('is no measure when the map hardly draws, or shows nothing', async () => {
    await expect(take('cpu_pan', { calls: travelled(intervals.slice(1)), cpu: [2, 5] })).rejects.toThrow('the map drew only 19 frames along the path, at least 20 are needed')
    const blank = { ...travelled(intervals), watch: async () => { throw new Error('the map shows nothing while it moves') } }
    await expect(take('cpu_pan', { calls: blank, cpu: [2, 5] })).rejects.toThrow('the map shows nothing while it moves')
  })
})

describe('a page', () => {
  it('hands on what went wrong on it, also when the measure failed', async () => {
    const { stage } = standIn({ onOpen: (tab) => tab.errors.push('uncaught: x', 'uncaught: x', 'GET /summary answered 500') })
    await stage.warmUp()
    await expect(stage.visit('map', () => { throw new Error('no') })).rejects.toThrow('no')
    expect(stage.pageErrors).toEqual({ 'uncaught: x': 6, 'GET /summary answered 500': 3 })
  })

  it('that cannot be closed fails its measure, but does not hide an earlier error', async () => {
    const { stage, log } = standIn({ onOpen: (tab) => { tab.close = async () => { throw new Error('the browser is gone') } } })
    await expect(stage.warmUp()).rejects.toThrow('the browser is gone')
    expect(log).not.toHaveBeenCalled()
    await expect(stage.visit('map', () => { throw new Error('the page crashed') })).rejects.toThrow('the page crashed')
    expect(log).toHaveBeenCalledExactlyOnceWith('  and its page could not be closed: the browser is gone')
  })
})

// A shell script in place of Python: the app's own setup is not what is tested here.
describe.skipIf(process.platform === 'win32')('what a page saved on the server', () => {
  let root
  beforeEach(async () => { root = await mkdtemp(path.join(os.tmpdir(), 'perf-stage-')) })
  afterEach(() => rm(root, { recursive: true, force: true }))

  it('is gone when the next one opens, in the same turn and in the next', async () => {
    const python = path.join(root, 'python')
    await writeFile(python, '#!/bin/sh\n', { mode: 0o755 })
    await mkdir(path.join(root, 'data'))
    const { home, workspace } = await prepareHome({ dir: root, python, data: path.join(root, 'data'), home: path.join(root, 'home') })

    // As the app's own route does it: read when a page opens, written while it is used.
    const saved = path.join(workspace, 'preferences/map.json')
    const found = []
    const onOpen = async () => {
      await mkdir(path.dirname(saved), { recursive: true })
      // `wx` refuses to write over a file, so writing it also tells whether it was there.
      found.push(await writeFile(saved, '{"zoom":12}', { flag: 'wx' }).then(() => false, (error) => {
        if (error.code !== 'EEXIST') throw error
        return true
      }))
    }
    const { stage } = standIn({ onOpen, home })
    for (const turn of [1, 2]) {
      await stage.coldStart()
      await stage.warmUp()
      await stage.visit('map', () => {})
      await stage.stopServer()
      // One visit is the cold start's, and the map is not visited again to warm up.
      expect(found).toEqual(Array(turn * 3).fill(false))
      expect(stage.writtenFiles).toEqual({ 'workspace/preferences/map.json': turn * 3 })
    }
    expect(existsSync(saved)).toBe(false)
  })
})

it('clicks the asset that has no other one near it', () => {
  expect(FIXED_ASSET).toBe('PWR00008')
})
