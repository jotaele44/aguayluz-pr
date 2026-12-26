// @vitest-environment node
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import { build } from 'vite'
import { CONSTRUCT_MARK, probeHash, probePlugin } from './probe-plugin.mjs'

const DASHBOARD = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// The app imports the package in these three ways (src/components/AssetMap.jsx).
const APP = `
import * as maplibregl from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
maplibregl.setWorkerUrl(workerUrl)
window.made = [new maplibregl.Map({}), new maplibregl.MapLibreMap({}), new maplibregl.Marker()]
`

const bundle = async (plugins) => {
  const { output } = await build({
    root: DASHBOARD,
    configFile: false,
    logLevel: 'silent',
    publicDir: false,
    build: { write: false, minify: false, rollupOptions: { input: 'app-entry' } },
    plugins: [
      ...plugins,
      {
        name: 'app-entry',
        resolveId: (id) => (id === 'app-entry' ? '\0app-entry' : undefined),
        load: (id) => (id === '\0app-entry' ? APP : undefined),
      },
    ],
  })
  return output.map((file) => ({ name: file.fileName, text: String(file.code ?? file.source) }))
}
const isPage = ({ text }) => text.includes('window.made')

describe('the measurement patch in a real build', () => {
  let probed
  let plain
  beforeAll(async () => { [probed, plain] = [await bundle([probePlugin()]), await bundle([])] }, 120_000)

  it('marks the construction once, in the code of the page', () => {
    const marked = probed.filter(({ text }) => text.includes(CONSTRUCT_MARK))
    expect(marked.map(isPage)).toEqual([true])
    expect(marked[0].text.split(CONSTRUCT_MARK)).toHaveLength(2)
    expect(plain.some(({ text }) => text.includes(CONSTRUCT_MARK))).toBe(false)
  })

  it('replaces the class under both of its names, and only that class', () => {
    const [, made] = /window\.made = \[(.*?)\]/s.exec(probed.find(isPage).text)
    expect(made.match(/new \w+/g)).toEqual(['new ProbedMap', 'new ProbedMap', expect.not.stringContaining('ProbedMap')])
  })

  it('leaves the worker and the style sheet as they are', () => {
    // A file name ends in the hash of its contents.
    const others = (files) => files.filter((file) => !isPage(file)).map(({ name }) => name).sort()
    expect(others(probed)).toEqual(others(plain))
    expect(others(probed)).toEqual([expect.stringMatching(/\.css$/), expect.stringMatching(/maplibre-gl-worker-.*\.js$/)])
  })
})

describe('the wrapper', () => {
  // In place of the package: a map that looks for the mark while it is constructed.
  const STAND_IN = `
class Map {
  constructor(options) {
    this.options = options
    this.marks = performance.getEntriesByName('${CONSTRUCT_MARK}').length
  }
}
export { Map, Map as MapLibreMap }
export class Marker {}
export const setWorkerUrl = () => {}
`
  const standIn = {
    name: 'stand-in',
    enforce: 'pre',
    resolveId: (id) => (id === 'maplibre-gl' ? '\0stand-in' : undefined),
    load: (id) => (id === '\0stand-in' ? STAND_IN : undefined),
  }

  it('marks the moment before the map is constructed, and hands every map to the page clock', async () => {
    const page = (await bundle([probePlugin(), standIn])).find(isPage)
    const window = {}
    new Function('window', 'performance', page.text)(window, performance)
    const [first, second, marker] = window.made
    expect([first.marks, second.marks, marker.marks]).toEqual([1, 2, undefined])
    expect(first.options).toEqual({})
    expect(window.__perf.maps).toEqual([first, second])
  }, 60_000)

  it('is for the code of the app, not for that of other packages', () => {
    const { resolveId } = probePlugin()
    const wrapper = resolveId('maplibre-gl', '/app/src/components/AssetMap.jsx')
    expect(wrapper).toEqual(expect.any(String))
    for (const importer of ['/app/node_modules/some-map/index.js', 'C:\\app\\node_modules\\some-map\\index.js', wrapper, undefined]) {
      expect(resolveId('maplibre-gl', importer)).toBeUndefined()
    }
  })
})

describe('probeHash', () => {
  it('is the hash of the patch itself', () => {
    expect(probeHash()).toMatch(/^[0-9a-f]{64}$/)
    const file = readFileSync(new URL('probe-plugin.mjs', import.meta.url))
    expect(probeHash()).toBe(createHash('sha256').update(file).digest('hex'))
  })
})
