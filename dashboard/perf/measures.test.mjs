// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import base from './drivers/base.mjs'
import candidate from './drivers/candidate.mjs'
import { MEASURES, selectMeasures } from './measures.mjs'
import { SCENARIOS } from './scenarios.mjs'

const ids = MEASURES.map(({ id }) => id)

describe('the measures', () => {
  it('allow one display frame to a time and to idle CPU, and nothing beyond 20 % to the rest', () => {
    const compared = MEASURES.filter((measure) => !measure.candidateOnly)
    expect(Object.fromEntries(compared.map(({ id, allowance }) => [id, allowance]))).toEqual({
      cold_start: 17,
      offline_cold_start: 17,
      map_init: 17,
      'layer_activation.barrios': 17,
      'layer_activation.gauges': 17,
      'layer_activation.alerts': 17,
      raster_tiles: 17,
      'pan_zoom.median': 0,
      'pan_zoom.p95': 0,
      'selection.record': 17,
      'selection.highlight': 17,
      filter: 17,
      heap: 0,
      renderer_memory: 0,
      cpu_idle: 0.017,
      cpu_pan: 0,
      sources_at_start: 0,
      layers_at_start: 0,
      large_vector_layer: 17,
    })
  })

  it('are each taken by exactly one scenario', () => {
    expect(SCENARIOS.flatMap((scenario) => scenario.ids).sort()).toEqual([...ids].sort())
  })

  it('are described in the README, in this order, with their unit and both events', () => {
    const readme = readFileSync(new URL('README.md', import.meta.url), 'utf8')
    const [, section] = /\n## Measures\n(.*?)\n## /s.exec(readme)
    const rows = section.split('\n').filter((line) => line.startsWith('| `')).map((line) => line.slice(2, -2).split(' | '))
    expect(rows.map(([id, unit]) => [id.replaceAll('`', ''), unit])).toEqual(MEASURES.map(({ id, unit }) => [id, unit]))
    for (const row of rows) expect(row.filter((cell) => cell.trim()), row[0]).toHaveLength(4)
  })
})

describe.each([['base', base], ['candidate', candidate]])('the %s driver', (_, driver) => {
  it('says where the pages are and what they show by default', () => {
    for (const name of ['map', 'water']) {
      expect(driver.routes[name].path).toMatch(/^\//)
      expect(driver.routes[name].drawn.length).toBeGreaterThan(0)
    }
  })

  it('can perform every action that is compared, and names no measure that does not exist', () => {
    // One action can give several measures, as `selection` does. Then it has the name of the group.
    for (const id of Object.keys(driver.measures)) expect(() => selectMeasures([id])).not.toThrow()
    expect(Object.keys(driver.measures)).toEqual(expect.arrayContaining([
      'layer_activation.barrios', 'layer_activation.gauges', 'layer_activation.alerts',
      'raster_tiles', 'selection', 'filter', 'large_vector_layer',
    ]))
    for (const [id, { start, stop }] of Object.entries(driver.measures)) {
      expect([typeof start, typeof stop], id).toEqual(['function', 'function'])
    }
    // The one action that is taken more than once on a page.
    expect(typeof driver.measures.filter.undo).toBe('function')
  })
})
