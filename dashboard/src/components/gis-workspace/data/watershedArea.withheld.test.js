// A layer that is taken off the map (registry/withheld.js) has no points on it, so the filter of a watershed leaves it
// out and still holds for the other layers.
import { webcrypto } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../registry/withheld.js', () => ({ WITHHELD_LAYERS: ['water_monitoring_sites'] }))

import { REGISTRY } from '../registry/index.js'
import { WATERSHED_CLASSES_VERSION } from '../registry/classes.js'
import { pointAreaPlan, pointDigest, verifyPointArea } from './watershedArea.js'

const AREA = { type: 'watershed', id: 'HUC10:2101000504', name: 'Loiza' }
const [HASH, SHAPE] = ['a'.repeat(64), 'b'.repeat(64)]
const PLACE = [-66.1, 18.1]
const digest = (coordinates) => pointDigest(coordinates, webcrypto.subtle)
const open = (id) => ({ layer_id: id, data_available: true, access_class: 'PUBLIC', sensitivity_class: 'PUBLIC', source_manifestation_sha256: HASH })
const manifest = {
  layers: [{ ...open('watersheds'), source_manifestation_sha256: SHAPE, layer_version: '1' }, open('power_assets'), open('water_monitoring_sites')],
}

async function answer() {
  const row = {
    record_id: 'P1', record_type: 'asset', layer_id: 'power_assets', class_input: { asset_subtype: 'Substation' }, class_id: 'substation',
    point_sha256: await digest(PLACE),
  }
  const source = {
    source: 'utility_assets', status: 'ready', method: 'point_in_polygon', inputs: [{ path: 'data/utility_assets.jsonl', byte_sha256: HASH }],
    ledger: { source: 1, retained: 1, excluded: 0, unresolved: 0, accounted: 1, delta: 0, state: 'PASS' },
    counts: { in_one: 1, in_two: 0, in_none: 0, undetermined: 0, no_location: 0, unresolved: 0, withheld: 0 },
    inside: { count: 1, records: [row], class_status: 'ready', class_counts: { power_assets: { substation: 1 } } },
  }
  return {
    contract_version: 'gis-workspace-watershed/1.0', watershed: { id: AREA.id }, simplified_polygons: true, layer_version: '1',
    watershed_input: { path: 'data/geo/pr_watersheds.geojson', byte_sha256: SHAPE }, source_denominator: 22, source_count: 22,
    source_totals_are_not_additive: true, class_registry: { contract_version: WATERSHED_CLASSES_VERSION, byte_sha256: HASH },
    sources: [source, ...Array.from({ length: 21 }, (_, at) => ({ source: `unavailable${at}`, status: 'unavailable', inside: null }))],
  }
}

describe('the filter of a watershed, with a layer taken off the map', () => {
  it('leaves that layer out and holds for the others', async () => {
    expect(REGISTRY.layerById.water_monitoring_sites).toBeUndefined()
    const plan = pointAreaPlan(AREA, await answer(), manifest)
    expect(Object.keys(plan)).toEqual(['power_assets'])
    const assets = { features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: PLACE }, properties: { asset_id: 'P1', asset_type: 'power', asset_subtype: 'Substation' } }] }
    expect(await verifyPointArea(plan, { assets }, digest)).toEqual({ power_assets: ['P1'] })
  })
})
