// @vitest-environment node
import { createServer } from 'node:http'
import { chromium } from '@playwright/test'
import { build } from 'vite'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cpuOf, openBrowser } from './browser.mjs'
import { probePlugin } from './probe-plugin.mjs'

const problem = await chromium.launch().then((browser) => browser.close(), (error) => error.message.split('\n')[0])
if (problem) console.warn(`The tests with a browser are skipped, because Playwright's Chromium does not start: ${problem}`)

describe('cpuOf', () => {
  it('counts the pages and the process that draws for them, not the browser around them', () => {
    const processes = [['browser', 100], ['renderer', 1], ['renderer', 2], ['GPU', 4], ['utility', 50]]
    expect(cpuOf(processes.map(([type, cpuTime]) => ({ type, cpuTime })))).toBe(7)
  })
})

// Nothing in here may depend on how busy the machine is.
const PATIENT = { timeout: 10_000 }

describe.skipIf(problem)('in a real browser', { timeout: 30_000 }, () => {
  // The app's own server. A test puts its answers in here.
  const answers = new Map()
  const asked = []
  let server
  let base
  let browser
  let hosts
  const opened = []
  const start = async (options) => {
    hosts = { stubbed: {}, refused: {}, offline: {} }
    browser = await openBrowser({ hosts, ...options })
  }
  // Opens a page with this HTML.
  const open = async (html = '', options = {}) => {
    const tab = await browser.open({ ready: { drawn: ['pins'] }, ...options })
    opened.push(tab)
    answers.set('/', (_, response) => response.setHeader('content-type', 'text/html').end(`<!doctype html>${html}`))
    tab.page.setDefaultNavigationTimeout(PATIENT.timeout)
    await tab.page.goto(base)
    return tab
  }

  beforeAll(async () => {
    server = createServer((request, response) => {
      asked.push(`${request.method} ${request.url}`)
      const answer = answers.get(request.url)
      if (typeof answer === 'function') answer(request, response)
      else response.writeHead(204).end()
    })
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    base = `http://127.0.0.1:${server.address().port}`
    await start()
  }, 60_000)
  afterEach(() => { asked.length = 0 })
  afterAll(async () => {
    await browser.close()
    server.closeAllConnections()
    await new Promise((resolve) => { server.close(resolve) })
  })

  it('has the same window for every page, and the page clock in it before the first script', async () => {
    const tab = await open('<script>window.found = typeof window.__perf.arm</script>')
    expect(await tab.page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio, window.found])).toEqual([1280, 800, 1, 'function'])
    const { version, viewport, webgl } = await browser.describe()
    expect(version).toMatch(/^\d+\./)
    expect(viewport).toEqual({ width: 1280, height: 800 })
    expect(webgl.renderer).toEqual(expect.any(String))
    await tab.close()
  })

  const TILES = ['https://a.tile.openstreetmap.org/1/1/1.png', 'https://server.arcgisonline.com/tile/1/1/1']
  const OTHERS = ['https://fonts.example.invalid/a.woff', 'https://tile.openstreetmap.org.example.invalid/1.png']
  // What the page gets for each address: the type of the answer, or `nothing`.
  const fetched = (tab, addresses) => tab.page.evaluate((list) => Promise.all(list.map((address) =>
    fetch(address).then((answer) => answer.headers.get('content-type') ?? answer.status, () => 'nothing'))), addresses)

  it('answers the map tiles itself, and refuses and names every other outside host', async () => {
    const tab = await open()
    expect(await fetched(tab, [...TILES, ...OTHERS, `${base}/own`])).toEqual(['image/png', 'image/png', 'nothing', 'nothing', 204])
    expect(hosts).toEqual({
      stubbed: { 'a.tile.openstreetmap.org': 1, 'server.arcgisonline.com': 1 },
      refused: { 'fonts.example.invalid': 1, 'tile.openstreetmap.org.example.invalid': 1 },
      offline: {},
    })
    expect(tab.stubbed).toBe(2)
    // The page itself and /own.
    expect(tab.requests).toBe(2)
    await tab.close()
  })

  it('reaches the app alone when it plays a machine without the internet', async () => {
    const tab = await open('', { offline: true })
    expect(await fetched(tab, [TILES[0], OTHERS[0], `${base}/own`])).toEqual(['nothing', 'nothing', 204])
    expect(hosts.offline).toEqual({ 'a.tile.openstreetmap.org': 1, 'fonts.example.invalid': 1 })
    expect(tab.stubbed).toBe(0)
    await tab.close()
  })

  it('notes everything that went wrong on the page, in the same words on every run', async () => {
    answers.set('/summary?full=1', (_, response) => response.writeHead(500).end())
    answers.set('/alerts', (request) => request.socket.destroy())
    answers.set('/slow', () => {})
    const tab = await open()
    await tab.page.evaluate(async (outside) => {
      setTimeout(() => { throw new Error('x is undefined') })
      await fetch('/summary?full=1')
      await fetch('/alerts').catch(() => {})
      console.error(`cannot read ${location.origin}/alerts\nmore about it`)
      const heard = {}
      window.__perf.maps.push({ on: (type, listener) => { heard[type] = listener }, once() {} })
      heard.error({ error: new Error('no such source') })
      // As the app does it with an answer that comes too late.
      await fetch('/slow', { signal: AbortSignal.timeout(200) }).catch(() => {})
      // Neither of these belongs in the list: a refused host has a place of its own, and a
      // warning is not an error.
      await fetch(outside).catch((error) => console.error(`${error.message}: ${outside}`))
      console.warn('old browser')
    }, OTHERS[0])
    await vi.waitFor(() => expect(tab.errors.toSorted()).toEqual([
      'GET /alerts failed: net::ERR_EMPTY_RESPONSE',
      'GET /slow given up by the page',
      'GET /summary answered 500',
      'logged: cannot read /alerts',
      'logged: map error: no such source',
      'uncaught: x is undefined',
    ]), PATIENT)
    await tab.close()
  })

  it('reads the CPU time and the memory of the busy page, not of another one', async () => {
    const small = await open()
    const tab = await open()
    const [seconds, megabytes] = [await browser.cpuSeconds(), await browser.rendererMegabytes()]
    await tab.page.evaluate(() => {
      window.kept = new Uint8Array(100 * 2 ** 20).fill(1)
      // A number of steps, not a time: a busy machine gives a page little of its time.
      let x = 1
      for (let i = 0; i < 3e8; i += 1) x = Math.sqrt(x + i)
      window.result = x
    })
    expect(await browser.cpuSeconds() - seconds).toBeGreaterThan(0.1)
    expect(await browser.rendererMegabytes() - megabytes).toBeGreaterThan(90)
    await Promise.all([tab.close(), small.close()])
  })

  it('waits for what a page was saving when it is left, and lets it save nothing more', async () => {
    let answer
    answers.set('/save', (_, response) => { answer = () => response.end() })
    // Never answered. Nobody has to wait for something that only reads.
    answers.set('/slow', () => {})
    const tab = await open()
    await tab.page.evaluate(() => {
      const save = (address) => fetch(address, { method: 'POST', keepalive: true, body: '{}' })
      const saveMore = () => save('/late').catch(() => {})
      addEventListener('pagehide', saveMore)
      save('/save').then(saveMore)
      fetch('/slow').catch(() => {})
    })
    await vi.waitFor(() => expect(asked).toEqual(expect.arrayContaining(['POST /save', 'GET /slow'])), PATIENT)

    const closing = tab.close()
    await vi.waitFor(async () => expect(await tab.page.evaluate(() => navigator.onLine)).toBe(false), PATIENT)
    expect(tab.page.isClosed()).toBe(false)
    answer()
    await closing
    expect(tab.page.isClosed()).toBe(true)
    await new Promise((resolve) => { setTimeout(resolve, 200) })
    expect(asked).not.toContain('POST /late')
    // What its leaving broke is not the page's fault.
    expect(tab.errors).toEqual([])
  })

  describe('with a short time limit', () => {
    const usual = {}
    beforeAll(async () => {
      Object.assign(usual, { browser, hosts })
      await start({ timeout: 1000 })
    })
    afterAll(async () => {
      await browser.close()
      ;({ browser, hosts } = usual)
    })

    it('says what it was waiting for', async () => {
      const tab = await open()
      await tab.page.evaluate(() => {
        window.__perf.forEver = () => new Promise(() => {})
        window.__perf.broken = () => { throw new Error('the map shows nothing') }
      })
      await expect(tab.call('forEver')).rejects.toThrow('not finished after 1 s: forEver')
      await expect(tab.finished()).rejects.toThrow('not finished after 1 s: the map has not been idle')
      // An error of the page itself, without Playwright's words and without a stack.
      await expect(tab.call('broken')).rejects.toThrow(/^the map shows nothing$/)
      await tab.close()
    })

    it('closes a page whose save never ends', async () => {
      answers.set('/save', () => {})
      const tab = await open()
      await tab.page.evaluate(() => { fetch('/save', { method: 'POST' }).catch(() => {}) })
      await vi.waitFor(() => expect(asked).toContain('POST /save'), PATIENT)
      await expect(tab.close()).rejects.toThrow('not finished after 1 s: POST /save')
      expect(tab.page.isClosed()).toBe(true)
    })
  })

  // The page clock relies on when MapLibre says `idle`, `render` and `moveend`, which its
  // own tests can only assume. This page is built like the app, with the same patch.
  describe('with the real map library', () => {
    const PAGE = `
import * as maplibregl from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
maplibregl.setWorkerUrl(workerUrl)
const pins = [-66.1, -66.6].map((lon) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [lon, 18.2] } }))
const circles = (id, visibility) => ({ id, type: 'circle', source: 'pins', layout: { visibility }, paint: { 'circle-radius': 20 } })
const map = new maplibregl.Map({
  container: 'map',
  center: [-66.35, 18.2],
  zoom: 9,
  style: {
    version: 8,
    sources: { pins: { type: 'geojson', data: { type: 'FeatureCollection', features: pins } } },
    layers: [{ id: 'sea', type: 'background', paint: { 'background-color': '#246' } }, circles('pins', 'visible'), circles('more', 'none')],
  },
})
document.querySelector('button').onclick = () => map.setLayoutProperty('more', 'visibility', 'visible')
`
    let tab
    beforeAll(async () => {
      const { output } = await build({
        configFile: false,
        logLevel: 'silent',
        publicDir: false,
        build: { write: false, rollupOptions: { input: 'page' } },
        plugins: [probePlugin(), {
          name: 'page',
          resolveId: (id) => (id === 'page' ? '\0page' : undefined),
          load: (id) => (id === '\0page' ? PAGE : undefined),
        }],
      })
      for (const { fileName, code, source } of output) {
        answers.set(`/${fileName}`, (_, response) => response.setHeader('content-type', 'text/javascript').end(code ?? source))
      }
      const { fileName } = output.find(({ isEntry }) => isEntry)
      tab = await open(`<div id="map" style="position:fixed;inset:0"></div><button style="position:fixed">more</button><script type="module" src="/${fileName}"></script>`,
        { ready: { drawn: ['pins'], atLeast: { pins: 2 } } })
    }, 60_000)

    it('times the page, an action and a camera path', async () => {
      const opening = await tab.finished()
      expect(opening).toMatchObject({ start: 0, readAt: null, features: { pins: 2 } })
      const { constructed, loaded } = await tab.call('times')
      expect([0 < constructed, constructed < loaded, loaded <= opening.stop]).toEqual([true, true, true])

      await tab.call('quiet', 200)
      await tab.call('arm', { drawn: ['more'] })
      await tab.page.getByRole('button').click()
      const { start: clicked, stop, features } = await tab.finished()
      expect(clicked).toBeGreaterThan(opening.stop)
      expect(stop).toBeGreaterThan(clicked)
      expect(features).toEqual({ more: 2 })

      await tab.call('quiet', 200)
      const legs = [{ zoom: 10, duration: 1000 }, { zoom: 9, duration: 1000 }]
      const { intervals, animationFrames } = await tab.call('travel', legs)
      expect(intervals.every((interval) => interval > 0)).toBe(true)
      // The whole path, first and last frame included. A map at rest draws nothing more.
      const total = intervals.reduce((sum, interval) => sum + interval, 0)
      expect(total).toBeGreaterThan(1980)
      // It draws in animation frames, so it can leave some out but never add one.
      expect(intervals.length).toBeGreaterThanOrEqual(4)
      expect(animationFrames).toBeGreaterThanOrEqual(intervals.length - 1)
      await tab.call('watch', { zoom: 10, duration: 3000 })
      expect(tab.errors).toEqual([])
      await tab.call('quiet', 200)
    })

    it('notices when the map draws nothing, and when it cannot draw any more', async () => {
      await tab.page.evaluate(() => { window.__perf.maps.at(-1).painter.render = () => {} })
      await expect(tab.call('watch', { zoom: 9, duration: 3000 })).rejects.toThrow(/^the map shows nothing while it moves$/)
      await tab.call('quiet', 200)
      const lost = tab.call('travel', [{ zoom: 10, duration: 30_000 }])
      await tab.page.evaluate(() => {
        window.__perf.maps.at(-1).getCanvas().getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()
      })
      await expect(lost).rejects.toThrow(/^the map lost its WebGL context$/)
      await tab.close()
    })
  })
})
