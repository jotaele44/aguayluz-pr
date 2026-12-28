import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CLASSES } from '../registry/classes.js'
import { countByClass, countByPlacement, placementOf } from './classify.js'

const { placement_cases: cases } = JSON.parse(readFileSync(resolve(process.cwd(), '../config/gis_workspace_layers.json'), 'utf8'))
const feature = (properties) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [-66.5, 18.2] }, properties })

describe('placementOf', () => {
  it.each(cases.map((entry) => [entry.record_type, JSON.stringify(entry.record), entry]))(
    'answers for a %s %s as the server does',
    (_type, _record, { record_type: type, record, expected }) => {
      expect(placementOf(record, type)).toBe(expected)
      expect(placementOf(feature(record), type)).toBe(expected)
    },
  )

  it('knows an alert, an event, a gauge and an asset by their id when the type is not given', () => {
    const typed = cases.filter((entry) => ['asset', 'alert', 'event', 'gauge'].includes(entry.record_type))
    expect(new Set(typed.map((entry) => entry.expected))).toEqual(new Set(['own_location', 'stand_in']))
    expect(typed.map((entry) => placementOf(entry.record))).toEqual(typed.map((entry) => entry.expected))
  })

  // `Number(null)` is 0: read that way, an event whose coordinates are null would be drawn off the coast of Africa.
  it.each([[null, null], [undefined, undefined], ['18.2', '-66.5'], [NaN, -66.5], [Infinity, -66.5], [true, true], [18.2, null]])(
    'does not take the coordinates %s, %s for a place',
    (lat, lon) => {
      expect(placementOf({ event_id: 'E', lat, lon }, 'event')).toBe('stand_in')
    },
  )

  it('accepts 0, which is a coordinate', () => {
    expect(placementOf({ event_id: 'E', lat: 0, lon: 0 }, 'event')).toBe('own_location')
  })

  it('treats a record it cannot read as one with a place of its own', () => {
    expect([placementOf(null), placementOf(undefined), placementOf({}), placementOf({ type: 'Feature', properties: null })])
      .toEqual(Array(4).fill('own_location'))
  })
})

describe('countByPlacement', () => {
  it('counts both parts, and 0 for the one that is missing', () => {
    const alerts = ['exact', 'approximate', 'unknown'].map((confidence, index) => feature({ alert_id: `A${index}`, coord_confidence: confidence }))
    expect(countByPlacement(alerts, 'alert')).toEqual({ own_location: 1, stand_in: 2 })
    expect(countByPlacement([], 'alert')).toEqual({ own_location: 0, stand_in: 0 })
  })
})

describe('countByClass', () => {
  it('lists every class in the order of the legend, with 0 for a class that has none', () => {
    const counts = countByClass([5, 2, 2, null].map((severity) => feature({ severity })), CLASSES.alerts)
    expect(Object.entries(counts)).toEqual([
      ['severity_5', 1], ['severity_4', 0], ['severity_3', 0], ['severity_2', 2], ['severity_1', 0], ['severity_0', 0], ['other', 1],
    ])
  })

  it('counts every feature once', () => {
    const features = ['Substation', 'Generation (Coal)', 'A kind of tomorrow', null].map((kind) => feature({ asset_subtype: kind }))
    const total = Object.values(countByClass(features, CLASSES.power_assets)).reduce((sum, count) => sum + count, 0)
    expect(total).toBe(features.length)
  })

  it('counts municipios by a list of values, and those without a value as "no data"', () => {
    const municipios = ['72001', '72003', '72005'].map((geoid) => feature({ geoid }))
    const counts = countByClass(municipios, CLASSES.status_event_density, { 72001: 0, 72003: 90 })
    expect([counts.events_none, counts.events_80, counts.other]).toEqual([1, 1, 1])
  })

  it('has nothing to count for a layer without classes', () => {
    expect(countByClass([feature({})], null)).toEqual({})
  })
})
