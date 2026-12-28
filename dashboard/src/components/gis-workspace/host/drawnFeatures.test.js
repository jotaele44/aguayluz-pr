import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { REGISTRY } from '../registry/index.js'
import { drawnFeatures, recordsAtPoint } from './drawnFeatures.js'

const { hazard_alerts: hazards, streams_canals: streams, power_assets: power, water_monitoring_sites: sites, municipios } = REGISTRY.layerById
const point = (properties, coordinates = [-66, 18]) => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates } })
const alert = (id, severity, more = {}, at) => point({ alert_id: id, severity, coord_confidence: 'municipio', ...more }, at)

describe('drawnFeatures', () => {
  it('is the same list when there is nothing to add', () => {
    const lines = [point({ id: 1, flow_type: 'canal/ditch' })]
    expect(drawnFeatures(streams, lines)).toBe(lines)
    const assets = [point({ asset_id: 'A', asset_subtype: 'Substation' })]
    expect(drawnFeatures(power, assets)).toBe(assets)
  })

  it('marks a record that is drawn at a stand-in point, and leaves the records alone', () => {
    const own = point({ asset_id: 'A', asset_subtype: 'stream_gage' })
    const area = point({ asset_id: 'B', asset_subtype: 'drought_monitoring_area' })
    const before = structuredClone([own, area])
    const [first, second] = drawnFeatures(sites, [own, area])
    // Of 12,000 sites a few are stand-ins. The others are drawn as they are, not as copies.
    expect(first).toBe(own)
    expect(second.properties.placement).toBe('stand_in')
    expect([own, area]).toEqual(before)
  })

  it('marks what is outside the selected class, by the rule of the filters', () => {
    const lines = [point({ id: 1, flow_type: 'canal/ditch' }), point({ id: 2, flow_type: 'stream' })]
    const dimmed = (group) => drawnFeatures(streams, lines, { group }).map(({ properties }) => properties.dimmed)
    expect(dimmed({ layerId: 'streams_canals', field: 'flow_type', value: 'canal' })).toEqual([undefined, true])
    expect(dimmed({ layerId: 'streams_canals', field: 'class', value: 'other' })).toEqual([true, undefined])
    expect(dimmed({ layerId: 'streams_canals', field: 'id', value: 2 })).toEqual([true, undefined])
  })

  it('reads a list of municipios as the filters do', () => {
    const alerts = [alert('A', 3, { municipalities: ['Ponce', 'Yauco'] }), alert('B', 3, { municipalities: ['Lares'] }, [-66.8, 18.2])]
    const group = { layerId: 'hazard_alerts', field: 'municipalities', value: 'Ponce' }
    expect(drawnFeatures(hazards, alerts, { group }).map(({ properties }) => properties.dimmed)).toEqual([undefined, true])
  })
})

describe('alerts at one point', () => {
  it('are one pin with their number, drawn as the most severe one', () => {
    const alerts = [alert('A', 2), alert('B', 5), alert('C', 3), alert('D', 4, {}, [-66.5, 18.1])]
    expect(drawnFeatures(hazards, alerts).map(({ properties: p }) => [p.alert_id, p.stack_count])).toEqual([['B', 3], ['D', undefined]])
  })

  it('show a critical one before another of the same severity, then the later one', () => {
    const drawn = (list) => drawnFeatures(hazards, list)[0].properties.alert_id
    expect(drawn([alert('A', 4, { is_critical: true }), alert('B', 4, { is_critical: false })])).toBe('A')
    expect(drawn([alert('A', 4), alert('B', 4)])).toBe('B')
    expect(drawn([alert('A', 1), alert('B', null)])).toBe('A')
  })

  it('stay lit while one of them is in the selected class', () => {
    const group = { layerId: 'hazard_alerts', field: 'severity', value: 'severity_2' }
    const [mixed] = drawnFeatures(hazards, [alert('A', 5), alert('B', 2)], { group })
    expect(mixed.properties).toMatchObject({ alert_id: 'B', stack_count: 2 })
    expect(mixed.properties).not.toHaveProperty('dimmed')
    const [without] = drawnFeatures(hazards, [alert('A', 5), alert('B', 3)], { group })
    expect(without.properties).toMatchObject({ alert_id: 'A', dimmed: true })
  })

  it('never mix a stand-in point with a place of its own', () => {
    const alerts = [alert('A', 5), alert('B', 1, { coord_confidence: 'exact' }), alert('C', 2)]
    expect(drawnFeatures(hazards, alerts).map(({ properties: p }) => [p.alert_id, p.placement, p.stack_count]))
      .toEqual([['A', 'stand_in', 2], ['B', undefined, undefined]])
    expect(recordsAtPoint(hazards, alerts, alerts[2]).map(({ properties }) => properties.alert_id)).toEqual(['C', 'A'])
    expect(recordsAtPoint(hazards, alerts, alerts[1])).toEqual([alerts[1]])
  })

  it('are found at one point in any layer, also in one that draws no number on its pins', () => {
    expect(sites.stack).toBeUndefined()
    const here = ['A', 'B', 'C', 'D'].map((id) => point({ asset_id: id, asset_subtype: 'stream_gage', ...(id === 'B' && { is_critical: true }) }))
    const elsewhere = point({ asset_id: 'E', asset_subtype: 'stream_gage' }, [-66.5, 18.2])
    const records = recordsAtPoint(sites, [...here, elsewhere], here[0])
    // The one that was asked for, then a critical one, then the later ones first.
    expect(records.map(({ properties }) => properties.asset_id)).toEqual(['A', 'B', 'D', 'C'])
    for (const layer of REGISTRY.layers.filter(({ stack }) => !stack)) {
      const three = [1, 2, 3].map((id) => point({ id }))
      expect(recordsAtPoint(layer, three, three[0]), layer.id).toHaveLength(3)
    }
  })

  it('all count, in the file this application ships', () => {
    const rows = readFileSync(resolve(process.cwd(), '../data/alert_events.jsonl'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
    const located = rows.filter((row) => Number.isFinite(row.latitude) && Number.isFinite(row.longitude))
      .map((row) => point(row, [row.longitude, row.latitude]))
    for (const layer of [hazards, REGISTRY.layerById.other_alerts]) {
      const alerts = located.filter(layer.include)
      expect(alerts.length).toBeGreaterThan(100)
      const pins = drawnFeatures(layer, alerts)
      expect(pins.length).toBeLessThan(alerts.length)
      expect(pins.reduce((sum, { properties }) => sum + (properties.stack_count ?? 1), 0)).toBe(alerts.length)
      const topOf = new Map(pins.map((pin) => [`${pin.geometry.coordinates} ${pin.properties.placement}`, pin.properties.severity]))
      expect(topOf.size).toBe(pins.length)
      for (const pin of pins) {
        const records = recordsAtPoint(layer, alerts, alerts.find(({ properties }) => properties.alert_id === pin.properties.alert_id))
        expect(records).toHaveLength(pin.properties.stack_count ?? 1)
        expect(pin.properties.severity).toBe(Math.max(...records.map(({ properties }) => properties.severity)))
      }
    }
  })
})

describe('names on areas', () => {
  it('get a point that says everything the area says', () => {
    const square = (x, width) => [[[x, 0], [x + width, 0], [x + width, 1], [x, 1], [x, 0]]]
    const two = { type: 'Feature', properties: { geoid: '1', name: 'Culebra' }, geometry: { type: 'MultiPolygon', coordinates: [square(0, 1), square(5, 3)] } }
    const drawn = drawnFeatures(municipios, [two], { names: true, group: { layerId: 'municipios', field: 'name', value: 'Ponce' } })
    expect(drawn).toHaveLength(2)
    expect(drawn[1]).toMatchObject({
      properties: { geoid: '1', name: 'Culebra', dimmed: true, name_width: 3 }, geometry: { type: 'Point', coordinates: [6.5, 0.5] },
    })
  })
})
