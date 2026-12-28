import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createExpression } from '@maplibre/maplibre-gl-style-spec'
import { describe, expect, it } from 'vitest'
import { alertSeverityMeta, droughtCategoryMeta, typeMeta } from '../../../lib/format'
import { MESSAGES } from '../messages.js'
import { CLASSES, classIdExpression, colorExpression, listClasses, opacityExpression, radiusExpression } from './classes.js'
import { LAYERS } from './layers.js'

const sets = Object.entries(CLASSES)
const evaluate = (expression, properties) => {
  const { result, value } = createExpression(expression, 'test')
  expect(result, JSON.stringify(value)).toBe('success')
  return value.evaluateWithoutErrorHandling({ zoom: 10 }, { type: 'Point', properties })
}
const english = (item) => MESSAGES.en[item.labelKey]

describe('a class set', () => {
  it.each(sets)('%s: says the same class for a record as the map', (_, classes) => {
    const limits = classes.items.flatMap((item) => (item.min === undefined ? [] : [item.min, item.min - 0.001, item.min + 0.001]))
    const values = [
      ...classes.items.flatMap((item) => [item.value, `${item.value}1`, ` ${item.value}`, ...(item.also ?? [])]), ...limits,
      null, undefined, '', 'something else', '3', 'null', -5, 0, 0.5, 1e9, true, false,
    ]
    for (const value of values) {
      const properties = value === undefined ? {} : { [classes.field ?? 'any']: value }
      const id = classes.classOf(properties)
      // A bubble always holds two records or more, so its set has no class for anything else.
      if (id === null && classes === CLASSES.bubbles) continue
      expect(evaluate(classIdExpression(classes), properties), String(value)).toBe(id)
      expect(listClasses(classes).map((item) => item.id)).toContain(id)
    }
  })

  it.each(sets)('%s: has its classes once, in order, with "other" last', (_, classes) => {
    const ids = listClasses(classes).map((item) => item.id)
    expect(new Set(ids).size).toBe(ids.length)
    // An id like "3" would jump to the front of every count.
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9_]*$/)
    if (['match', 'prefix'].includes(classes.type)) expect(ids.at(-1)).toBe('other')
    expect(ids.slice(0, -1)).not.toContain('other')
    expect(classes.items.length).toBeLessThanOrEqual(8)
  })

  it('never takes a missing value for a low one', () => {
    const status = (subject, value) => CLASSES[`status_${subject}`].classOf({ subject, value })
    expect([status('drought', null), status('drought', undefined), status('drought', -1)]).toEqual(['other', 'other', 'drought_none'])
    expect([status('event_density', null), status('event_density', 0), status('event_density', 1)]).toEqual(['other', 'events_none', 'events_1'])
    expect([status('rainfall', null), status('rainfall', 0), status('rainfall', NaN)]).toEqual(['other', 'rain_0', 'other'])
    expect([null, undefined, '', 0].map((severity) => CLASSES.alerts.classOf({ severity }))).toEqual(['other', 'other', 'other', 'severity_0'])
    expect(CLASSES.wells.classOf({ state: 'READINGS_ABSENT_ON_SERVER' })).toBe('readings_absent')
  })

  it('classes a municipio by the subject it carries, or by a list of values before it carries one', () => {
    const joined = { subject: 'rainfall', value: 1.5 }
    for (const subject of ['drought', 'event_density', 'rainfall']) expect(CLASSES[`status_${subject}`].classOf(joined)).toBe('rain_1')
    const values = { 72113: 250, 72001: 0 }
    const classOf = (geoid) => CLASSES.status_event_density.classOf({ geoid, name: 'x' }, values)
    expect([classOf('72113'), classOf('72001'), classOf('72999')]).toEqual(['events_200', 'events_none', 'other'])
  })

  it('begins at the number that the legend names', () => {
    // The top class of the rainfall begins at the heavy-rain limit of the server (HEAVY_RAIN_MEAN_IN, 3 inches).
    const limits = {
      rainfall: [[0, 'rain_0'], [0.1, 'rain_0_1'], [0.5, 'rain_0_5'], [1, 'rain_1'], [2, 'rain_2'], [2.99, 'rain_2'], [3, 'rain_3']],
      event_density: [[0, 'events_none'], [1, 'events_1'], [79, 'events_1'], [80, 'events_80'], [200, 'events_200'], [449, 'events_200'], [450, 'events_450']],
    }
    for (const [subject, values] of Object.entries(limits)) {
      for (const [value, id] of values) expect(CLASSES[`status_${subject}`].classOf({ subject, value }), `${subject} ${value}`).toBe(id)
    }
  })
})

describe('a service event', () => {
  const classOf = (properties) => CLASSES.service_events.classOf(properties)

  it('from the earthquake feed is an earthquake, whatever type it is stored with', () => {
    expect(classOf({ event_type: 'service_interruption', source_ref: 'USGS-EQ:pr71542028' })).toBe('earthquake')
    expect(english(CLASSES.service_events.items[0])).toBe('Earthquake')
  })

  it('from any other source is not', () => {
    for (const source of ['SDWIS:PR0002591', 'from USGS-EQ:1', '', null, undefined]) {
      expect(classOf({ event_type: 'service_interruption', source_ref: source }), String(source)).toBe('other')
    }
  })
})

describe('the colours of a class set', () => {
  it('tell the classes apart, except where two classes mean the same shade today', () => {
    const shared = sets.flatMap(([name, classes]) => {
      const byColor = Object.groupBy(listClasses(classes).filter((item) => item.color), (item) => `${item.color} ${item.dash ?? ''} ${item.opacity ?? ''}`)
      return Object.values(byColor).filter((items) => items.length > 1).map((items) => [name, ...items.map((item) => item.id)])
    })
    expect(shared).toEqual([['alerts', 'severity_0', 'other'], ['wells', 'readings_absent', 'other']])
  })

  it('are plain six-digit colours, which a colour field and a drawing on a canvas both take', () => {
    for (const [name, classes] of sets.filter(([key]) => key !== 'bubbles')) {
      for (const item of listClasses(classes)) expect(item.color, `${name} ${item.id}`).toMatch(/^#[0-9a-f]{6}$/)
    }
  })

  it('and the names of alert severity and drought equal those of the lists beside the map', () => {
    for (const item of CLASSES.alerts.items) {
      const { label, dot } = alertSeverityMeta(item.value)
      expect([english(item), item.color]).toEqual([`${item.value} · ${label}`, dot])
    }
    expect(CLASSES.alerts.fallback.color).toBe(alertSeverityMeta(null).dot)
    for (const item of CLASSES.status_drought.items) {
      const { label, dot } = droughtCategoryMeta(item.value)
      expect([english(item), item.color]).toEqual([label, dot])
    }
    expect(CLASSES.drought_footprint.items.map((item) => [english(item), item.color]))
      .toEqual(CLASSES.status_drought.items.slice(1).map((item) => [english(item), item.color]))
  })

  it('name every kind of power asset that the asset file has, so that no plant is an unnamed "other"', () => {
    const assets = readFileSync(resolve(process.cwd(), '../data/utility_assets.jsonl'), 'utf8').split('\n')
      .filter((line) => line.includes('"asset_type": "power"')).map((line) => JSON.parse(line))
    const names = Object.fromEntries(assets.map((asset) => [
      asset.asset_subtype, english(listClasses(CLASSES.power_assets).find(({ id }) => id === CLASSES.power_assets.classOf(asset))),
    ]))
    expect(names).toEqual({
      Substation: 'Substation',
      'Transmission Corridor': 'Transmission corridor',
      'Generation (Water)': 'Hydroelectric plant',
      'Generation (Natural Gas)': 'Natural gas plant',
      'Generation (Fuel Oil)': 'Fuel oil plant',
      'Generation (Fuel Oil/Gas)': 'Fuel oil and gas plant',
      'Generation (Coal)': 'Coal plant',
      'Generation (Solar PV)': 'Solar plant',
      'Generation (Solar+Battery)': 'Solar plant',
    })
  })

  it('keep the colour that each type of asset has everywhere else on its most common kind', () => {
    const [first, second] = CLASSES.other_assets.items
    expect([CLASSES.power_assets, CLASSES.water_infrastructure, CLASSES.wastewater_assets].map((classes) => classes.items[0].color))
      .toEqual([typeMeta('power').hex, typeMeta('water').hex, typeMeta('wastewater').hex])
    expect([first.color, second.color]).toEqual([typeMeta('telecom').hex, typeMeta('fuel').hex])
    for (const id of ['power_assets', 'water_infrastructure', 'water_monitoring_sites', 'wastewater_assets']) {
      expect(LAYERS.find((layer) => layer.id === id).color, id).toBe(CLASSES[id].items[0].color)
    }
  })
})

describe('an expression', () => {
  it('for a set in one colour is that colour', () => {
    expect([colorExpression(CLASSES.springs), opacityExpression(CLASSES.springs, 0.4)]).toEqual([CLASSES.springs.items[0].color, 0.4])
  })

  it('for opacity gives "no data" its own and every other class the base', () => {
    const opacity = opacityExpression(CLASSES.status_rainfall, 0.6)
    expect([{ value: 2 }, { value: 0 }, { value: null }, {}].map((properties) => evaluate(opacity, properties))).toEqual([0.6, 0.6, 0.08, 0.08])
  })

  it('for the radius of a bubble steps at the numbers of the legend', () => {
    expect(radiusExpression(CLASSES.bubbles)).toEqual(['step', ['get', 'point_count'], 14, 30, 18, 80, 24])
  })
})
