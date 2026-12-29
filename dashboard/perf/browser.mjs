// The browser side of a run: the project's own Chromium, a new context for every
// page, and no way out to the internet.

import { chromium } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { stripVTControlCharacters } from 'node:util'
import { installPageClock } from './page-clock.mjs'

export const VIEWPORT = { width: 1280, height: 800 }
const TIMEOUT_MS = 60_000

// One pixel. What is measured is the app's handling of a tile, not a picture.
const TILE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')
const EXTERNAL = /^https?:\/\/(?!127\.0\.0\.1[:/])/
const OWN = /^http:\/\/127\.0\.0\.1:/
const RASTER_HOST = /(^|\.)(tile\.openstreetmap\.org|arcgisonline\.com)$/

export const add = (counts, name) => { counts[name] = (counts[name] ?? 0) + 1 }

// Playwright sets no limit on what it runs in a page, and a page can be busy for ever.
async function limited(work, ms, explain) {
  let timer
  const late = new Promise((_, reject) => {
    timer = setTimeout(async () => reject(new Error(`not finished after ${ms / 1000} s: ${await explain()}`)), ms)
  })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

// The two processes a page keeps busy: its own, and the one that draws for all pages.
export const cpuOf = (processes) =>
  processes.filter(({ type }) => type === 'renderer' || type === 'GPU').reduce((sum, { cpuTime }) => sum + cpuTime, 0)

const nameOf = (request) => `${request.method()} ${new URL(request.url()).pathname}`
const canChangeTheServer = (request) => !['GET', 'HEAD'].includes(request.method())

// `hosts` counts the outside hosts the pages of the run asked for: those answered here,
// those refused, and those refused only because the measure plays an offline machine.
export async function openBrowser({ hosts, timeout = TIMEOUT_MS }) {
  // A run that is asked to stop closes the browser itself, after it has marked its results.
  // Locked Playwright binary remains the default. Explicit local alternate
  // binary is recorded as a qualification deviation, never hidden.
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined
  const browser = await chromium.launch({ handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false, ...(executablePath && { executablePath }) })
  const system = await browser.newBrowserCDPSession()

  async function open({ ready, offline = false }) {
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 })
    const tab = { stubbed: 0, requests: 0, errors: [] }
    const refused = new Set()
    const saving = new Set()
    let leaving = false
    // What went wrong on the page, in words that are the same on every run. The hosts that
    // are refused here are listed on their own.
    const note = (text) => {
      if (leaving || [...refused].some((host) => text.includes(host))) return
      tab.errors.push(stripVTControlCharacters(text).split('\n')[0].replaceAll(/http:\/\/127\.0\.0\.1:\d+/g, ''))
    }
    await context.route(EXTERNAL, async (route) => {
      const { hostname } = new URL(route.request().url())
      if (offline || !RASTER_HOST.test(hostname)) refused.add(hostname)
      if (offline) {
        add(hosts.offline, hostname)
        return route.abort('internetdisconnected')
      }
      if (!RASTER_HOST.test(hostname)) {
        add(hosts.refused, hostname)
        return route.abort('connectionrefused')
      }
      tab.stubbed += 1
      add(hosts.stubbed, hostname)
      return route.fulfill({ contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: TILE })
    })
    await context.addInitScript(installPageClock, ready)
    const page = await context.newPage()
    page.setDefaultTimeout(timeout)
    page.on('pageerror', (error) => note(`uncaught: ${error.message}`))
    page.on('console', (message) => {
      // Chromium also logs every failed request; the listeners below say more about it.
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) note(`logged: ${message.text()}`)
    })
    const own = (request) => OWN.test(request.url())
    page.on('request', (request) => {
      if (!own(request)) return
      tab.requests += 1
      if (canChangeTheServer(request)) saving.add(request)
    })
    page.on('response', (response) => {
      if (own(response.request()) && response.status() >= 400) note(`${nameOf(response.request())} answered ${response.status()}`)
    })
    page.on('requestfinished', (request) => saving.delete(request))
    page.on('requestfailed', (request) => {
      saving.delete(request)
      if (!own(request)) return
      const { errorText } = request.failure()
      // The app does not wait for ever for its data. It goes on without it and says nothing.
      note(`${nameOf(request)} ${errorText === 'net::ERR_ABORTED' ? 'given up by the page' : `failed: ${errorText}`}`)
    })

    tab.page = page
    // An error of the page clock is a sentence. Playwright adds its own words and the stack.
    const evaluate = (work, arg) => page.evaluate(work, arg).catch((error) => {
      throw new Error(/^page\.evaluate: Error: (.+)/.exec(error.message)?.[1] ?? error.message)
    })
    // Calls one of the functions that page-clock.mjs leaves on window.__perf.
    tab.call = (name, ...args) => limited(
      evaluate(([method, list]) => window.__perf[method](...list), [name, args]),
      timeout,
      () => name,
    )
    // The start and stop time of the armed condition, or an error that says what was missing.
    tab.finished = () => limited(
      evaluate(() => window.__perf.run),
      timeout,
      () => Promise.race([
        page.evaluate(() => window.__perf.status().join(', ')).catch((error) => error.message),
        sleep(5000, 'the page does not answer'),
      ]),
    )
    // A save that was still on its way would reach the server after the next page has been
    // set up. From here on no request leaves the page, and a save that did is waited for.
    const saved = async () => { while (saving.size) await sleep(10) }
    tab.close = async () => {
      leaving = true
      try {
        await context.setOffline(true)
        await limited(saved(), timeout, () => [...saving].map(nameOf).join(', '))
      } finally {
        saving.clear()
        await context.close()
      }
    }
    return tab
  }

  // Seconds of CPU time used so far.
  const cpuSeconds = async () => cpuOf((await system.send('SystemInfo.getProcessInfo')).processInfo)

  // Memory only the page's process holds. Its shared part is the browser's own code.
  async function rendererMegabytes() {
    if (process.platform !== 'linux') throw new Error('the memory of the renderer process is only read on Linux')
    const { processInfo } = await system.send('SystemInfo.getProcessInfo')
    const sizes = await Promise.all(processInfo.filter(({ type }) => type === 'renderer').map(async ({ id }) => {
      const status = await readFile(`/proc/${id}/status`, 'utf8')
      const kilobytes = (name) => Number(new RegExp(`^${name}:\\s+(\\d+) kB`, 'm').exec(status)?.[1] ?? 0)
      return (kilobytes('RssAnon') + kilobytes('VmSwap')) / 1024
    }))
    // Chromium can keep an empty spare process; the page's is the larger one.
    return Math.max(...sizes)
  }

  async function describe() {
    const context = await browser.newContext()
    const page = await context.newPage()
    const webgl = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2')
      const names = gl?.getExtension('WEBGL_debug_renderer_info')
      return names ? { renderer: gl.getParameter(names.UNMASKED_RENDERER_WEBGL), vendor: gl.getParameter(names.UNMASKED_VENDOR_WEBGL) } : null
    })
    await context.close()
    return { version: browser.version(), viewport: VIEWPORT, webgl, executable_override: Boolean(executablePath) }
  }

  return { open, cpuSeconds, rendererMegabytes, describe, close: () => browser.close() }
}
