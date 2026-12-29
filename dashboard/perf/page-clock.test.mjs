import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installPageClock } from './page-clock.mjs'

// A map as the clock sees it: events, and the features each layer has on screen.
class StandInMap {
  constructor(shown = {}) {
    this.shown = shown
    this.heard = {}
    this.tilesLoaded = true
    this.canvas = {}
  }
  on(type, listener) { (this.heard[type] ??= new Set()).add(listener) }
  once(type, listener) {
    const wrapped = (event) => { this.off(type, wrapped); listener(event) }
    this.on(type, wrapped)
  }
  off(type, listener) { this.heard[type]?.delete(listener) }
  fire(type, event) { for (const listener of [...(this.heard[type] ?? [])]) listener(event) }
  getLayer(id) { return id in this.shown ? { id } : undefined }
  queryRenderedFeatures({ layers: [id], filter }) {
    return this.shown[id].filter((feature) => !filter || feature === filter[2])
  }
  areTilesLoaded() { return this.tilesLoaded }
  getContainer() { return { getBoundingClientRect: () => ({ left: 100, top: 50, width: 800, height: 600 }) } }
  getStyle() { return { sources: this.sources ?? { a: {}, b: {} }, layers: [{}, {}, {}] } }
  isSourceLoaded() { return this.sourceLoaded ?? true }
  getCanvas() { return this.canvas }
  getCenter() { return { lng: this.lng ?? -66, lat: 18 } }
  getZoom() { return 8 }
  getBearing() { return 0 }
  getPitch() { return 0 }
}

let now
const at = (time) => { now = time }
const click = (time) => {
  const event = new MouseEvent('click', { bubbles: true })
  Object.defineProperty(event, 'timeStamp', { value: time })
  document.body.dispatchEvent(event)
}
const open = (ready = { drawn: ['clusters'] }, shown = { clusters: ['c'] }) => {
  installPageClock(ready)
  const map = new StandInMap(shown)
  window.__perf.maps.push(map)
  return map
}
// undefined while the armed condition does not hold.
const settled = () => Promise.race([window.__perf.run, new Promise((resolve) => { setTimeout(resolve, 0) })])
// Animation frames come when the test says so, and at the time it says.
const animationFrames = () => {
  let waiting = []
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { waiting.push(callback) })
  return async (time) => {
    at(time)
    const due = waiting
    waiting = []
    for (const callback of due) callback(time)
    await Promise.resolve()
  }
}

beforeEach(() => {
  at(0)
  vi.spyOn(performance, 'now').mockImplementation(() => now)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete window.__perf
  delete Range.prototype.getBoundingClientRect
  delete document.elementFromPoint
  document.body.innerHTML = ''
})

describe('the page clock', () => {
  it('times a page from its navigation to the first idle that shows the default layers', async () => {
    const map = open(undefined, { clusters: [] })
    at(400)
    map.fire('idle')
    expect(await settled()).toBeUndefined()
    expect(window.__perf.status()).toEqual(['clusters is not drawn'])

    map.shown.clusters = ['c']
    at(900)
    map.fire('idle')
    expect(await settled()).toMatchObject({ start: 0, stop: 900 })
    at(2000)
    map.fire('idle')
    expect(await settled()).toMatchObject({ stop: 900 })
  })

  it("starts at the click's own time stamp, not when the page got round to it", async () => {
    const map = open()
    window.__perf.arm({ drawn: ['gauges-dot'] })
    expect(window.__perf.status()).toEqual(['the clock was not started'])
    at(1000)
    map.fire('idle')

    at(1080)
    click(1050)
    click(1060)
    map.shown['gauges-dot'] = ['g']
    at(1300)
    map.fire('idle')
    expect(await settled()).toMatchObject({ start: 1050, stop: 1300 })
  })

  it('refuses a condition that holds before the click', () => {
    const map = open()
    map.shown['barrios-line'] = ['b']
    expect(() => window.__perf.arm({ drawn: ['barrios-line'] })).toThrow('is there before it starts')
    map.shown['assets-dot'] = ['power']
    expect(() => window.__perf.arm({ drawn: ['assets-dot'], hidden: { layer: 'assets-dot', filter: ['==', 'type', 'water'] } })).toThrow('is there before it starts')
  })

  it('does not stop at an idle from before a scripted start', async () => {
    const map = open()
    window.__perf.arm({ tiles: true })
    at(100)
    map.fire('idle')
    window.__perf.begin()
    map.tilesLoaded = false
    at(200)
    map.fire('idle')
    expect(window.__perf.status()).toEqual(['tiles are still loading'])
    map.tilesLoaded = true
    at(300)
    map.fire('idle')
    expect(await settled()).toMatchObject({ start: 100, stop: 300 })
  })

  it('waits until hidden features are gone while the others are still drawn', async () => {
    const map = open()
    window.__perf.arm({ drawn: ['assets-dot'], hidden: { layer: 'assets-dot', filter: ['==', 'type', 'water'] } })
    click(10)
    at(50)
    map.shown['assets-dot'] = ['water', 'power']
    map.fire('idle')
    expect(window.__perf.status()).toEqual(['assets-dot still draws what was hidden'])
    // An empty map would also show no water asset, and would be wrong.
    map.shown['assets-dot'] = []
    map.fire('idle')
    expect(window.__perf.status()).toEqual(['assets-dot is not drawn'])
    map.shown['assets-dot'] = ['power']
    at(90)
    map.fire('idle')
    expect(await settled()).toMatchObject({ start: 10, stop: 90 })
  })

  it('says how many features it found, and can ask for more than one', async () => {
    const map = open({ drawn: ['clusters', 'streams'], atLeast: { streams: 3 } }, { clusters: ['c', 'd'], streams: [] })
    at(100)
    map.fire('idle')
    expect(window.__perf.status()).toEqual(['streams is not drawn'])
    map.shown.streams = ['s', 't']
    map.fire('idle')
    expect(window.__perf.status()).toEqual(['streams draws 2 of at least 3 features'])
    map.shown.streams = ['s', 't', 'u']
    at(300)
    map.fire('idle')
    // What is drawn later belongs to no measure any more.
    map.shown.clusters = []
    expect(await settled()).toMatchObject({ stop: 300, features: { clusters: 2, streams: 3 } })
  })

  it('counts a record as read only when its text is on top inside the window', async () => {
    const map = open()
    document.body.innerHTML = '<div role="dialog"><h2>Dos Bocas Hydroelectric</h2><span>PWR00008</span></div><p>PWR00008</p>'
    // jsdom lays nothing out, so the test says where the text is and what lies on top.
    let left = 2000
    let onTop = document.querySelector('[role="dialog"]')
    Range.prototype.getBoundingClientRect = () => ({ left, top: 10, right: left + 100, bottom: 30, width: 100, height: 20 })
    document.elementFromPoint = () => onTop
    const frame = () => new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(resolve)) })

    window.__perf.arm({ drawn: ['selected-ring'], text: ['Dos Bocas', 'PWR00008'], within: '[role="dialog"]' })
    click(10)
    map.shown['selected-ring'] = ['r']
    at(60)
    map.fire('idle')
    await frame()
    expect(window.__perf.status()).toEqual(['"Dos Bocas" cannot be read', '"PWR00008" cannot be read'])

    // Inside the window, but under something else.
    onTop = document.querySelector('p')
    left = 700
    await frame()
    expect(window.__perf.status()).toHaveLength(2)

    onTop = document.querySelector('[role="dialog"]')
    at(130)
    expect(await window.__perf.run).toEqual({ start: 10, stop: 130, drawnAt: 60, readAt: 130, features: { 'selected-ring': 1 } })
  })

  it('times the actual change event, requiring the precise loaded renderer data and unchanged camera', async () => {
    const map = open()
    document.body.innerHTML = '<select><option>old</option><option>new</option></select>'
    const select = document.querySelector('select')
    map.sources = { chosen: { data: { features: [{}, {}, {}] } } }
    window.__perf.arm({ startEvent: { type: 'change', selector: 'select' }, drawn: ['target'], sourceFeatures: { chosen: 2 }, retainView: true })
    click(10)
    at(20);map.fire('idle')
    expect(window.__perf.status()).toEqual(['the clock was not started'])
    const event = new Event('change', { bubbles: true })
    Object.defineProperty(event, 'timeStamp', { value: 30 })
    select.dispatchEvent(event)
    map.shown.target = ['one']
    at(40);map.fire('idle')
    expect(await settled()).toBeUndefined()
    expect(window.__perf.status()[0]).toContain('chosen has 3 of 2')
    map.sources.chosen.data.features.pop()
    map.sourceLoaded = false
    at(50);map.fire('idle')
    expect(await settled()).toBeUndefined()
    map.sourceLoaded = true
    map.lng = -65
    at(60);map.fire('idle')
    expect(window.__perf.status()).toContain('the workspace replaced its map or moved its camera')
    map.lng = -66
    at(70);map.fire('idle')
    expect(await settled()).toMatchObject({ start: 30, stop: 70, observed: { sourceFeaturesBefore: { chosen: 3 }, sourceFeatures: { chosen: 2 }, retainedMapAndCamera: true, retainedCanvas: true } })
  })

  it('times a keyboard dock resize only after two matching layout frames, not an unrelated idle', async () => {
    const map = open()
    document.body.innerHTML = '<div id="frame"></div><div role="separator" aria-valuenow="320"></div>'
    const box = document.getElementById('frame')
    const handle = document.querySelector('[role="separator"]')
    let width = 516
    box.getBoundingClientRect = () => ({ width })
    const frame = animationFrames()
    window.__perf.arm({ startEvent: { type: 'keydown', key: 'ArrowRight', selector: '[role="separator"]' },
      control: { selector: '[role="separator"]', attribute: 'aria-valuenow', value: '336' },
      frame: { selector: '#frame', width: 500 }, finishAt: 'frame', drawn: ['clusters'], retainView: true })
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    await frame(10)
    expect(window.__perf.status()).toEqual(['the clock was not started'])
    const event = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
    Object.defineProperty(event, 'timeStamp', { value: 20 })
    handle.dispatchEvent(event)
    handle.setAttribute('aria-valuenow', '336')
    at(25);map.fire('idle')
    expect(await settled()).toBeUndefined()
    width = 500
    await frame(30)
    expect(await settled()).toBeUndefined()
    width = 507
    await frame(40)
    width = 500
    await frame(50)
    expect(await settled()).toBeUndefined()
    await frame(60)
    expect(await settled()).toMatchObject({ start: 20, stop: 60, observed: { frameWidth: 500, retainedMapAndCamera: true } })
  })

  it('reads the start-up times and the size of the style', () => {
    vi.spyOn(performance, 'getEntriesByName').mockReturnValue([{ startTime: 120 }])
    const map = open()
    at(700)
    map.fire('load')
    expect(window.__perf.times()).toEqual({ constructed: 120, loaded: 700 })
    expect(window.__perf.size()).toEqual({ sources: 2, layers: 3 })
  })

  it('times the map that is shown now, not an earlier one', () => {
    vi.spyOn(performance, 'getEntriesByName').mockReturnValue([{ startTime: 120 }, { startTime: 900 }])
    const first = open()
    at(200)
    first.fire('load')
    const second = new StandInMap()
    window.__perf.maps.push(second)
    at(1500)
    second.fire('load')
    expect(window.__perf.times()).toEqual({ constructed: 900, loaded: 1500 })
  })

  it('lets go of a map the page has removed', () => {
    const map = open()
    const next = new StandInMap()
    window.__perf.maps.push(next)
    map.fire('remove')
    expect([...window.__perf.maps]).toEqual([next])
  })

  it('times the frames the map draws along the whole path, and shows how many it left out', async () => {
    const map = open()
    const frame = animationFrames()
    const legs = []
    map.easeTo = (leg) => { legs.push(leg) }
    at(100)
    const travelled = window.__perf.travel([{ zoom: 9, duration: 5 }, { zoom: 11, duration: 5 }])
    await frame(110)
    await frame(120)
    map.fire('render')
    await frame(130)
    await frame(150)
    // MapLibre says that a movement is over before it has drawn its last frame.
    map.fire('moveend')
    map.fire('render')
    await frame(160)
    await frame(200)
    map.fire('moveend')
    map.fire('render')
    expect(await travelled).toEqual({ intervals: [20, 30, 50], animationFrames: 6 })
    expect(legs.map(({ zoom, essential }) => [zoom, essential])).toEqual([[9, true], [11, true]])
    expect(map.heard.render.size).toBe(0)
  })

  it('refuses a map that shows nothing while it moves', async () => {
    const map = open()
    let picture = [0, 0]
    const gl = {
      FRAMEBUFFER: 1,
      getParameter: () => 'the framebuffer in use',
      bindFramebuffer: vi.fn(),
      readPixels: (x, y, width, height, format, type, bytes) => new Uint32Array(bytes.buffer).set(picture),
    }
    map.getCanvas = () => ({ width: 2, height: 1, getContext: (type) => (type === 'webgl2' ? gl : null) })
    map.easeTo = vi.fn()
    const watched = (...events) => {
      const result = window.__perf.watch({ zoom: 9 })
      for (const event of events) map.fire(event)
      return result
    }
    await expect(watched('render', 'render')).rejects.toThrow('the map shows nothing while it moves')
    picture = [7, 7]
    await expect(watched('render', 'render')).rejects.toThrow('the map shows nothing while it moves')
    await expect(watched('render', 'moveend')).rejects.toThrow('the map drew no second frame while it moved')
    picture = [0, 7]
    await expect(watched('render', 'render', 'moveend')).resolves.toBeUndefined()
    expect(map.easeTo).toHaveBeenCalledWith({ zoom: 9, essential: true })
    // The canvas itself is read, and the map finds its own state as it left it.
    expect(gl.bindFramebuffer.mock.calls.slice(-2)).toEqual([[1, null], [1, 'the framebuffer in use']])
  })

  it('ends every wait at once when the map loses its WebGL context', async () => {
    const map = open()
    map.easeTo = () => {}
    window.__perf.arm({ drawn: ['gauges-dot'] })
    const waits = [window.__perf.run, window.__perf.quiet(500), window.__perf.travel([{}]), window.__perf.watch({})]
    map.fire('webglcontextlost')
    for (const wait of waits) await expect(wait).rejects.toThrow('the map lost its WebGL context')
  })

  it("writes the map's own errors where the harness reads them", () => {
    const written = vi.spyOn(console, 'error').mockImplementation(() => {})
    const map = open()
    map.fire('error', { error: new Error('no such tile') })
    expect(written).toHaveBeenCalledWith('map error: no such tile')
  })

  it('is quiet only after the map has drawn nothing for the whole time', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const map = open()
    const quiet = vi.fn()
    window.__perf.quiet(500).then(quiet)
    await vi.advanceTimersByTimeAsync(300)
    map.fire('render')
    await vi.advanceTimersByTimeAsync(499)
    expect(quiet).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(quiet).toHaveBeenCalled()
  })

  it('finds the free place nearest the middle, with room around it', () => {
    const map = open()
    const canvas = document.body.appendChild(document.createElement('canvas'))
    const panel = document.body.appendChild(document.createElement('div'))
    map.getCanvas = () => canvas
    vi.stubGlobal('innerWidth', 1000)
    vi.stubGlobal('innerHeight', 800)
    // A panel over the middle that reaches further to the right.
    document.elementFromPoint = (x) => (x > 400 && x < 700 ? panel : canvas)
    expect(window.__perf.freePoint(40)).toEqual({ x: 360, y: 400 })
    document.elementFromPoint = () => panel
    expect(() => window.__perf.freePoint(40)).toThrow('no part of the map is free to click')
  })

  it('shows a place at the point that will be clicked', () => {
    const map = open()
    map.easeTo = vi.fn()
    window.__perf.show([-66, 18], 14, { x: 300, y: 200 })
    expect(map.easeTo).toHaveBeenLastCalledWith({ center: [-66, 18], zoom: 14, offset: [-200, -150], duration: 0, essential: true })
    window.__perf.show([-66, 18], 9)
    expect(map.easeTo).toHaveBeenLastCalledWith(expect.objectContaining({ zoom: 9, offset: [0, 0] }))
  })

  it('names the pins under a point of the window', () => {
    const map = open(undefined, { clusters: ['c'], 'assets-dot': ['power'] })
    map.queryRenderedFeatures = vi.fn(() => [{ layer: { id: 'assets-dot' } }])
    expect(window.__perf.pinsAt({ x: 300, y: 200 }, ['assets-dot', 'not-on-this-page'])).toEqual(['assets-dot'])
    expect(map.queryRenderedFeatures).toHaveBeenCalledWith([200, 150], { layers: ['assets-dot'] })
  })
})
