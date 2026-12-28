import { describe, expect, it } from 'vitest'
import { footprint, groundResolution, toCanonicalMapState } from './federationState.js'
import { FIXTURE } from './registry.fixture.js'
import { createWorkspaceStore } from './workspaceStore.js'

const CAMERA = { center: [-66.4, 18.2], zoom: 9, bearing: 0, pitch: 0 }
const MANIFEST = {
  producer_repo: 'aguayluz-pr',
  layers: [
    {
      layer_id: 'wells', source_manifestation_sha256: 'a'.repeat(64),
      provenance: [{ path: 'data/assets.jsonl', kind: 'seed' }, { path: 'data/sources.csv', kind: 'manifest' }],
    },
    {
      layer_id: 'municipio_status', provenance: [{ path: 'data/assets.jsonl' }],
      subjects: [{ subject_id: 'drought', provenance: [{ path: 'data/drought.csv' }] }, { subject_id: 'rainfall', provenance: [{ path: 'data/rain.csv' }] }],
    },
    { layer_id: 'barrios', provenance: [{ path: 'data/barrios.geojson' }], source_manifestation_sha256: 'b'.repeat(64) },
  ],
  context_sources: [{ context_id: 'relief', host: 'elevation.example.test' }, { context_id: 'osm', host: 'tiles.example.test' }],
}
// The 13 fields that two renderers of the hub have to agree on.
const FIELDS = [
  'view.center', 'view.groundResolutionM', 'view.bearing', 'view.aoi', 'activeLayerIds', 'layerState', 'selectedFeatureIds', 'imagerySelection',
  'terrainSourceId', 'time', 'filters', 'displayCrs', 'provenanceRefs',
]

function fullState() {
  const store = createWorkspaceStore({ registry: FIXTURE })
  const { actions } = store
  actions.setMode('hydrology')
  actions.setCamera({ ...CAMERA, bearing: 20 })
  actions.setTerrain(true)
  actions.setLayerVisible('municipio_status', true)
  actions.setLayerOpacity('municipio_status', 0.7)
  actions.setLayerOpacity('barrios', 0.2) // hidden, so it stays outside
  actions.setLayerFilter('barrios', { text: 'hidden' })
  actions.setAreaFilter({ type: 'municipio', id: 'Ponce', name: 'Ponce' })
  actions.setTime('hazard', { from: '2026-12-01', to: '2026-12-20' })
  actions.setTime('rainfall', '2026-09-18')
  actions.select({ layerId: 'wells', recordType: 'hydro', recordId: 'W-1', featureId: 'shape-1', lngLat: [-66, 18] })
  actions.selectGroup({ layerId: 'wells', field: 'class', value: 'active' })
  actions.openPanel('layers')
  actions.toggleFavourite('barrios')
  actions.savePreset('Preset')
  actions.saveView('View')
  actions.setStatus('wells', 'ready')
  return store.getState()
}

describe('the state in the words of the hub', () => {
  it('has exactly its 13 fields, each with the value of a full state', () => {
    const size = { width: 1000, height: 600 }
    const exported = toCanonicalMapState(fullState(), { registry: FIXTURE, manifest: MANIFEST, size })
    const { view, ...others } = exported
    expect([...Object.keys(view).map((key) => `view.${key}`), ...Object.keys(others)]).toEqual(FIELDS)
    expect(exported).toEqual({
      view: {
        center: { lon: -66.4, lat: 18.2 },
        groundResolutionM: groundResolution(CAMERA),
        bearing: 20,
        aoi: footprint({ ...CAMERA, bearing: 20 }, size),
      },
      activeLayerIds: ['relief', 'municipio_status', 'watersheds', 'wells'],
      layerState: {
        relief: { visible: true, opacity: 1 }, municipio_status: { visible: true, opacity: 0.7 }, watersheds: { visible: true, opacity: 1 }, wells: { visible: true, opacity: 0.4 },
      },
      selectedFeatureIds: ['W-1'],
      imagerySelection: 'satellite',
      terrainSourceId: 'relief',
      time: { hazard: { from: '2026-12-01', to: '2026-12-20' }, density: null, rainfall: '2026-09-18' },
      filters: { area: { type: 'municipio', id: 'Ponce', name: 'Ponce' }, layers: { wells: { classes: ['active'] } } },
      displayCrs: 'EPSG:4326',
      provenanceRefs: [
        'https://elevation.example.test', 'aguayluz-pr:data/assets.jsonl', 'aguayluz-pr:data/rain.csv', 'aguayluz-pr:data/sources.csv', `layer-sha256:${'a'.repeat(64)}`,
      ],
    })
  })

  it('keeps to what the hub refuses otherwise', () => {
    const { activeLayerIds, layerState, provenanceRefs, selectedFeatureIds } = toCanonicalMapState(fullState(), { registry: FIXTURE, manifest: MANIFEST })
    expect(Object.keys(layerState)).toEqual(activeLayerIds)
    for (const list of [activeLayerIds, provenanceRefs, selectedFeatureIds]) {
      expect(new Set(list).size).toBe(list.length)
      expect(list.every((entry) => typeof entry === 'string' && entry.trim() !== '')).toBe(true)
    }
    for (const entry of Object.values(layerState)) {
      expect(typeof entry.visible).toBe('boolean')
      expect(entry.opacity >= 0 && entry.opacity <= 1).toBe(true)
    }
  })

  it('leaves out what only this workspace knows', () => {
    const text = JSON.stringify(toCanonicalMapState(fullState(), { registry: FIXTURE, manifest: MANIFEST, size: { width: 10, height: 10 } }))
    for (const word of ['hydrology', 'barrios', 'hidden', 'Preset', 'View', 'dock', 'ready']) expect(text).not.toContain(word)
  })

  it('counts the bearing as the hub does, from 0 to 360', () => {
    const store = createWorkspaceStore({ registry: FIXTURE })
    for (const [bearing, exported] of [[-30, 330], [0, 0], [180, 180], [-180, 180], [360, 0]]) {
      store.actions.setCamera({ ...CAMERA, bearing })
      expect(toCanonicalMapState(store.getState(), { registry: FIXTURE }).view.bearing).toBe(exported)
      store.actions.setCamera(null)
    }
  })

  it('names no place and no source that it does not know', () => {
    const state = createWorkspaceStore({ registry: FIXTURE }).getState()
    const exported = toCanonicalMapState(state, { registry: FIXTURE })
    expect(exported.view).toEqual({ center: null, groundResolutionM: null, bearing: null, aoi: null })
    expect(exported).toMatchObject({ selectedFeatureIds: [], terrainSourceId: null, provenanceRefs: [], filters: { area: null, layers: {} } })
  })

  it('names the shape when no record was found for it', () => {
    const store = createWorkspaceStore({ registry: FIXTURE })
    store.actions.select({ layerId: 'waterbodies', recordType: 'hydro', recordId: null, featureId: 'NHD:2' })
    expect(toCanonicalMapState(store.getState(), { registry: FIXTURE }).selectedFeatureIds).toEqual(['NHD:2'])
  })
})

describe('ground resolution', () => {
  it('is worked out at the latitude in the middle of the map', () => {
    // The world is 512 px wide at zoom 0 and 40 075 017 m around at the equator.
    expect(groundResolution({ center: [0, 0], zoom: 0 })).toBeCloseTo(78271.517, 3)
    expect(groundResolution({ center: [0, 60], zoom: 0 })).toBeCloseTo(39135.758, 3)
    expect(groundResolution({ center: [-66.4, 18.2], zoom: 9 })).toBeCloseTo(145.22608, 5)
    // A web map ends at 85.05 degrees.
    expect(groundResolution({ center: [0, 90], zoom: 5 })).toBeCloseTo(211.00714, 4)
  })
})

describe('footprint', () => {
  const size = { width: 1024, height: 512 }
  const corners = (camera, window = size) => footprint({ ...CAMERA, ...camera }, window)?.coordinates[0]

  it('is a closed ring of the four corners of the window', () => {
    const ring = corners({})
    expect(ring).toHaveLength(5)
    expect(ring[4]).toEqual(ring[0])
    // 1024 px of 512 x 2^9 are 1.40625 degrees.
    const [topLeft, bottomLeft, bottomRight, topRight] = ring
    expect(topRight[0] - topLeft[0]).toBeCloseTo(1.40625, 5)
    expect((topLeft[0] + topRight[0]) / 2).toBeCloseTo(-66.4, 5)
    expect(topLeft[1]).toBeGreaterThan(18.2)
    expect(bottomLeft[1]).toBeLessThan(18.2)
    expect(bottomRight).toEqual([topRight[0], bottomLeft[1]])
  })

  it('turns with the map', () => {
    // Looking east, the left edge of the window is in the north.
    const [topLeft, bottomLeft, bottomRight, topRight] = corners({ bearing: 90 })
    expect(topLeft[1]).toBeGreaterThan(topRight[1])
    expect(topLeft[0]).toBeGreaterThan(bottomLeft[0])
    expect(topRight[0]).toBeCloseTo(topLeft[0], 5)
    expect(bottomRight[1]).toBeCloseTo(topRight[1], 5)
    expect(corners({ bearing: 360 })).toEqual(corners({}))
  })

  it('widens towards the horizon when the map is tilted, and is unknown once the horizon is in view', () => {
    const [topLeft, bottomLeft, bottomRight, topRight] = corners({ pitch: 60 })
    expect(topRight[0] - topLeft[0]).toBeGreaterThan(bottomRight[0] - bottomLeft[0])
    expect(topLeft[1] - 18.2).toBeGreaterThan(18.2 - bottomLeft[1])
    expect(corners({ pitch: 71 })).toBeDefined()
    expect(corners({ pitch: 72 })).toBeUndefined()
    expect(corners({ pitch: 85 })).toBeUndefined()
  })

  // The corners that MapLibre 6.22 itself gave for the same views (`map.unproject`), in a map of 1100 x 700 px.
  it.each([
    [{ center: [-66.4, 18.2], zoom: 9, bearing: 0, pitch: 0 }, [[-67.15531, 18.656], [-67.15531, 17.7428], [-65.64469, 17.7428], [-65.64469, 18.656]]],
    [{ center: [-66.45, 18.2], zoom: 9.25, bearing: -30, pitch: 45 }, [[-67.70376, 18.45267], [-66.64819, 17.6201], [-65.82312, 18.07353], [-66.05363, 19.35398]]],
    [{ center: [-65.7, 17.95], zoom: 13.4, bearing: 120, pitch: 60 }, [[-65.56438, 17.96849], [-65.71366, 17.98241], [-65.73634, 17.94504], [-65.64902, 17.82898]]],
    [{ center: [-67.1, 18.45], zoom: 7, bearing: 77, pitch: 20 }, [[-65.60465, 22.08345], [-69.48396, 20.53774], [-68.27176, 15.54725], [-64.05771, 15.74876]]],
    [{ center: [-66.4, 18.2], zoom: 11, bearing: 180, pitch: 68 }, [[-65.32081, 16.44997], [-66.29653, 18.36689], [-66.50347, 18.36689], [-67.47919, 16.44997]]],
  ])('is what the map engine shows from %o', (camera, engine) => {
    const ring = footprint(camera, { width: 1100, height: 700 }).coordinates[0]
    engine.forEach(([lon, lat], corner) => {
      expect(Math.abs(ring[corner][0] - lon)).toBeLessThan(0.00002)
      expect(Math.abs(ring[corner][1] - lat)).toBeLessThan(0.00002)
    })
  })

  it('needs the size of the map', () => {
    for (const window of [null, undefined, {}, { width: 0, height: 500 }, { width: 500, height: NaN }]) expect(footprint(CAMERA, window)).toBeNull()
  })
})
