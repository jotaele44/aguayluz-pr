import { describe, expect, it } from 'vitest'
import { layerOf } from './registry.fixture.js'
import { featureIdOf, recordIdOf, sameSelection, selectionOf } from './selection.js'

const waterbodies = layerOf('waterbodies')
const shapeRecords = { exceptions: { 'NHD:1': 'RESERVOIR:NHD:1', 'NHD:2': null } }

describe('from a feature to its record', () => {
  it('gives the id of the drawn feature and the id of the record behind it', () => {
    expect(featureIdOf(waterbodies, { id: 77 })).toBe('77')
    expect(recordIdOf(waterbodies, { id: 77 })).toBe('WATERBODY:NHD:77')
    expect(recordIdOf(layerOf('wells'), { id: 'W-1' })).toBe('W-1')
    expect(recordIdOf({ featureId: (properties) => properties.id }, { id: 5 })).toBe('5')
  })

  it('follows the exceptions of the manifest, also where no record was found', () => {
    expect(recordIdOf(waterbodies, { id: 'NHD:1' }, shapeRecords)).toBe('RESERVOIR:NHD:1')
    expect(recordIdOf(waterbodies, { id: 'NHD:2' }, shapeRecords)).toBeNull()
    expect(recordIdOf(waterbodies, { id: 'NHD:3' }, shapeRecords)).toBe('WATERBODY:NHD:NHD:3')
    expect(recordIdOf(waterbodies, { id: 'constructor' }, shapeRecords)).toBe('WATERBODY:NHD:constructor')
  })

  it('knows a feature without an id', () => {
    expect(featureIdOf(layerOf('wells'), {})).toBeNull()
    expect(featureIdOf({}, { id: 5 })).toBeNull()
  })
})

describe('what is selected', () => {
  it('is a point at its own place, and an area where the person clicked', () => {
    const point = { properties: { id: 'W-1' }, geometry: { type: 'Point', coordinates: [-66.1, 18.1, 12] } }
    expect(selectionOf(layerOf('wells'), point, { lngLat: [-66.2, 18.2] })).toEqual({
      layerId: 'wells', recordType: 'hydro', recordId: 'W-1', featureId: 'W-1', lngLat: [-66.1, 18.1],
    })
    const area = { properties: { id: 'NHD:1' }, geometry: { type: 'Polygon', coordinates: [] } }
    expect(selectionOf(waterbodies, area, { lngLat: [-66.2, 18.2], shapeRecords })).toMatchObject({
      recordId: 'RESERVOIR:NHD:1', featureId: 'NHD:1', lngLat: [-66.2, 18.2],
    })
    expect(selectionOf(waterbodies, { properties: { id: 'NHD:1' }, geometry: null }).lngLat).toBeNull()
  })

  it('is one record, however many layers draw it', () => {
    const outline = { layerId: 'municipios', recordType: 'municipio', recordId: '72113', featureId: '72113' }
    expect(sameSelection(outline, { ...outline, layerId: 'municipio_status' })).toBe(true)
    expect(sameSelection(outline, { ...outline, recordId: '72001' })).toBe(false)
    expect(sameSelection(outline, { ...outline, recordType: 'barrio' })).toBe(false)
    // Two shapes without a record are the same only when they are the same shape.
    const bare = { layerId: 'waterbodies', recordType: 'hydro', recordId: null, featureId: '1' }
    expect(sameSelection(bare, { ...bare })).toBe(true)
    expect(sameSelection(bare, { ...bare, featureId: '2' })).toBe(false)
    // The table may know the record of a shape for which the map found none.
    expect(sameSelection(bare, { ...bare, recordId: 'WATERBODY:NHD:1' })).toBe(true)
    expect(sameSelection(bare, null)).toBe(false)
    expect(sameSelection(null, null)).toBe(false)
  })
})
