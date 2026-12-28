import { describe, expect, it } from 'vitest'
import { placementOf } from './classify'
import { eventFeatureCollection, placeEvents } from './eventFeatures'

const ASSET_FEATURES = [
  {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [-66.5, 18.3] },
    properties: { asset_id: 'ASSET_1', municipality: 'Ponce' },
  },
  {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [-66.3, 18.1] },
    properties: { asset_id: 'ASSET_2', municipality: 'Ponce' },
  },
]

describe('eventFeatureCollection', () => {
  it('renders direct event lat/lon before asset or municipio approximations', () => {
    const geo = eventFeatureCollection([
      {
        event_id: 'AYL_EVT_20260802_NHC-al052026-adv014',
        event_type: 'service_interruption',
        affected_area: 'Puerto Rico approach corridor',
        evidence_tier: 'T1',
        municipality: null,
        linked_asset_ids: [],
        lat: 17.4,
        lon: -64.2,
      },
    ], ASSET_FEATURES)

    expect(geo.features).toHaveLength(1)
    expect(geo.features[0].geometry.coordinates).toEqual([-64.2, 17.4])
    expect(geo.features[0].properties.coordinate_source).toBe('direct_event_coordinates')
    expect(geo.features[0].properties.coord_confidence).toBe('exact')
    expect(geo.features[0].properties.derived).toBe(false)
  })

  it('falls back to linked asset coordinates when direct coordinates are absent', () => {
    const geo = eventFeatureCollection([
      { event_id: 'linked', linked_asset_ids: ['ASSET_1'], municipality: 'Ponce' },
    ], ASSET_FEATURES)

    expect(geo.features).toHaveLength(1)
    expect(geo.features[0].geometry.coordinates).toEqual([-66.5, 18.3])
    expect(geo.features[0].properties.coordinate_source).toBe('linked_asset')
    expect(geo.features[0].properties.coord_confidence).toBe('approximate')
    expect(geo.features[0].properties.derived).toBe(true)
  })

  it('falls back to municipio asset averages when no linked asset resolves', () => {
    const geo = eventFeatureCollection([
      { event_id: 'muni', linked_asset_ids: ['missing'], municipality: 'Ponce' },
    ], ASSET_FEATURES)

    expect(geo.features).toHaveLength(1)
    expect(geo.features[0].geometry.coordinates[0]).toBeCloseTo(-66.4)
    expect(geo.features[0].geometry.coordinates[1]).toBeCloseTo(18.2)
    expect(geo.features[0].properties.coordinate_source).toBe('municipality_asset_average')
    expect(geo.features[0].properties.coord_confidence).toBe('approximate')
    expect(geo.features[0].properties.derived).toBe(true)
  })

  it('ignores malformed direct coordinates rather than synthesizing a point', () => {
    const geo = eventFeatureCollection([
      { event_id: 'bad', linked_asset_ids: [], municipality: null, lat: 'north', lon: -64.2 },
    ], ASSET_FEATURES)

    expect(geo.features).toHaveLength(0)
  })

  it('does not read missing coordinates as 0, 0', () => {
    const [event] = eventFeatureCollection([
      { event_id: 'null', linked_asset_ids: ['ASSET_1'], municipality: 'Ponce', lat: null, lon: null },
    ], ASSET_FEATURES).features

    expect(event.geometry.coordinates).toEqual([-66.5, 18.3])
    expect(eventFeatureCollection([{ event_id: 'nowhere', lat: null, lon: null }], ASSET_FEATURES).features).toEqual([])
  })
})

describe('placeEvents', () => {
  const event = { event_id: 'E1', start_time: '2026-12-01T00:00:00Z', review_status: 'accepted', source_ref: 'SDWIS:1', municipality: 'Lares' }

  it('keeps an event without a place, so that it can be counted and listed', () => {
    expect(placeEvents([event], ASSET_FEATURES)).toEqual([{
      type: 'Feature',
      geometry: null,
      properties: { ...event, coordinate_source: null, coord_confidence: null, derived: true },
    }])
  })

  it('carries the whole record and says whether the point is the event\'s own', () => {
    const [own, stand] = placeEvents([{ ...event, lat: 18.1, lon: -67.1 }, { ...event, municipality: 'Ponce' }], ASSET_FEATURES)

    expect(own.properties).toMatchObject(event)
    expect([own, stand].map((feature) => placementOf(feature, 'event'))).toEqual(['own_location', 'stand_in'])
  })

  it('takes the middle of the assets that have a place only', () => {
    const unplaced = { type: 'Feature', geometry: null, properties: { asset_id: 'ASSET_3', municipality: 'Ponce' } }
    const [placed] = placeEvents([{ event_id: 'E2', municipality: 'Ponce' }], [...ASSET_FEATURES, unplaced])

    expect(placed.geometry.coordinates[0]).toBeCloseTo(-66.4)
  })
})
