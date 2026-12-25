import { beforeEach, describe, expect, it } from 'vitest'
import { EngineMap } from '../../../test/engineMap.js'
import { alert, asset, bubble, municipio } from '../../../test/records.js'
import { REGISTRY } from '../registry/index.js'
import { createWorkspaceStore } from '../state/workspaceStore.js'
import { createLayerRuntime } from './layerRuntime.js'
import { mapStyle } from './localBasemap.js'
import { PICK_ORDER, createPointing } from './pointing.js'

const POINT = { x: 200, y: 100 } // where lng 20, lat 10 is drawn
let map
let pointing

function draw(data, on = []) {
  const store = createWorkspaceStore({ registry: REGISTRY })
  for (const id of ['barrios', ...on]) store.actions.setLayerVisible(id, true)
  const runtime = createLayerRuntime(map, { registry: REGISTRY })
  runtime.sync({ layers: store.select.layers(store.getState()), data, basemap: 'local', terrain: false, active: true })
  pointing = createPointing({ map, runtime, shapeRecordsOf: () => undefined })
}

beforeEach(() => {
  map = new EngineMap({ container: document.createElement('div'), style: mapStyle(), locale: {} })
  map.load()
})

describe('what a click is about', () => {
  it('is the smallest thing at the point', () => {
    expect(PICK_ORDER).toEqual(['pin', 'bubble', 'line', 'area', 'municipio'])
    draw({ power_assets: [asset('A', 20)], municipios: [municipio()] })
    expect(pointing.targetAt(POINT)).toMatchObject({ kind: 'pin', found: [{ properties: { asset_id: 'A' } }] })
    expect(pointing.targetAt({ x: 300, y: 100 }).kind).toBe('municipio')
    map.bubbles = [bubble('power_assets', 30)]
    expect(pointing.targetAt({ x: 300, y: 100 }).kind).toBe('bubble')
    expect(pointing.targetAt({ x: 900, y: 700 })).toBeNull()
  })
})

describe('the records at a point', () => {
  it('are all of them, smallest target first, each once, and no bubble', () => {
    draw({
      power_assets: [asset('A', 20)], other_alerts: [alert('B', 20), alert('C', 20)],
      municipios: [municipio()], municipio_status: [municipio()],
    }, ['other_alerts'])
    map.bubbles = [bubble('power_assets', 20)]
    const hits = pointing.pickAt([200, 100])
    expect(hits.map(({ kind, recordType, recordId }) => [kind, recordType, recordId])).toEqual([
      ['pin', 'alert', 'C'], ['pin', 'alert', 'B'], ['pin', 'asset', 'A'], ['municipio', 'municipio', '72113'],
    ])
  })

  it('are selections with the whole record: a pin says where it stands, a shape where it was pointed at', () => {
    draw({ power_assets: [asset('A', 20, { operator: 'PREPA' })], municipios: [municipio()] })
    expect(pointing.pickAt([203, 100])).toEqual([
      { layerId: 'power_assets', recordType: 'asset', recordId: 'A', featureId: 'A', lngLat: [20, 10], kind: 'pin', properties: { asset_id: 'A', asset_type: 'power', operator: 'PREPA' } },
      { layerId: 'municipios', recordType: 'municipio', recordId: '72113', featureId: '72113', lngLat: [20.3, 10], kind: 'municipio', properties: { geoid: '72113', name: 'Ponce' } },
    ])
  })
})

describe('explicit watershed hit only', () => {
  it('queries only the registered HUC10 fill, deduplicates, ignores malformed or larger outlines', () => {
    const queryMap = { getLayer: id => id === 'watersheds-hit', queryRenderedFeatures: (_point, { layers }) => {
      expect(layers).toEqual(['watersheds-hit'])
      return [
        { properties: { level: 'huc10', id: 'HUC10:2101000102' } },
        { properties: { level: 'huc10', id: 'HUC10:2101000101' } },
        { properties: { level: 'huc10', id: 'HUC10:2101000102' } },
        { properties: { level: 'huc8', id: 'HUC10:2101000103' } },
        { properties: { level: 'huc10', id: 'invalid' } },
      ]
    } }
    const tool = createPointing({ map: queryMap, runtime: { pickLayers: () => [] }, shapeRecordsOf: () => undefined })
    expect(tool.watershedsAt(POINT)).toEqual(['HUC10:2101000101', 'HUC10:2101000102'])
    expect(tool.targetAt(POINT)).toBeNull()
  })
})
