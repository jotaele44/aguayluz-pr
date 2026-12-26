// A small registry for the tests of this folder. It holds one layer of each sort that the state has a rule for, so
// that a new layer or another opening mode in the real registry does not touch these tests. `realRegistry.test.js`
// runs the same code on the real one.

function classes(field, ids, fallback) {
  const items = ids.map((id) => ({ id, value: id }))
  return {
    field,
    type: 'match',
    items,
    fallback: fallback && { id: fallback },
    classOf: (properties) => (ids.includes(properties[field]) ? properties[field] : fallback ?? null),
  }
}

const one = { field: null, type: 'single', items: [{ id: 'all' }], fallback: null, classOf: () => 'all' }

function layer({ id, band, parts = [[id, band]], keys = [], controls, defaults, ...spec }) {
  return {
    id,
    kind: 'vector',
    catalogId: null,
    recordType: 'hydro',
    featureId: (properties) => properties.id,
    recordId: (properties) => properties.id,
    titleField: 'name',
    fields: keys.map((key) => ({ key })),
    classes: one,
    minzoom: 5,
    maxzoom: 22,
    opacity: 1,
    controls: { color: true, size: true, labels: true, cluster: true, opacity: true, ...controls },
    defaults: { color: null, size: 1, labels: false, cluster: false, ...defaults },
    style: () => parts.map(([part, partBand]) => ({ id: part, band: partBand })),
    ...spec,
  }
}

const asset = (spec) => layer({
  band: 'points',
  catalogId: 'water_assets',
  recordType: 'asset',
  featureId: (properties) => properties.asset_id,
  recordId: (properties) => properties.asset_id,
  titleField: 'asset_name',
  municipioField: 'municipality',
  keys: ['asset_name', 'operator', 'status'],
  classes: classes('asset_subtype', ['reservoir', 'treatment'], 'other'),
  defaults: { cluster: true },
  ...spec,
})

const alert = (spec) => layer({
  band: 'points',
  catalogId: 'alerts',
  recordType: 'alert',
  featureId: (properties) => properties.alert_id,
  recordId: (properties) => properties.alert_id,
  titleField: 'source_title',
  dateField: 'start_at',
  municipioField: 'municipalities',
  keys: ['source_title', 'severity'],
  classes: classes('severity', ['high', 'low'], 'other'),
  ...spec,
})

export const FIXTURE = {
  layers: [
    // Its opacity is fixed, and it is the switch of the 3D terrain.
    layer({ id: 'relief', band: 'context', kind: 'terrain', controls: { opacity: false, color: false } }),
    layer({
      id: 'watersheds', parts: [['watersheds-hit', 'areas'], ['watersheds-line', 'lines']], keys: ['name', 'id'],
      recordId: (properties) => `WATERSHED:${properties.id}`,
    }),
    // One fill with two subjects, each with its own classes.
    layer({
      id: 'municipio_status', band: 'areas', recordType: 'municipio', municipioField: 'name',
      featureId: (properties) => properties.geoid, recordId: (properties) => properties.geoid,
      classes: classes('value', ['dry', 'wet'], 'other'),
      subjects: {
        drought: { classes: classes('value', ['dry', 'wet'], 'other') },
        rainfall: { classes: classes('value', ['rain_0', 'rain_1'], 'other') },
      },
    }),
    layer({
      id: 'municipios', parts: [['municipios-hit', 'areas'], ['municipios-line', 'lines'], ['municipios-label', 'labels']],
      catalogId: 'municipios', recordType: 'municipio', municipioField: 'name',
      featureId: (properties) => properties.geoid, recordId: (properties) => properties.geoid,
    }),
    layer({ id: 'barrios', band: 'lines', catalogId: 'barrios', recordType: 'barrio', municipioField: 'municipio' }),
    layer({ id: 'waterbodies', band: 'areas', recordId: (properties) => `WATERBODY:NHD:${properties.id}` }),
    layer({ id: 'wells', band: 'points', opacity: 0.6, classes: classes('state', ['active', 'plugged'], 'other') }),
    asset({ id: 'water_monitoring_sites' }),
    asset({ id: 'water_infrastructure' }),
    layer({
      id: 'service_events', band: 'points', recordType: 'event', dateField: 'start_time', municipioField: 'municipality',
      featureId: (properties) => properties.event_id, recordId: (properties) => properties.event_id,
    }),
    layer({ id: 'river_gauges', band: 'points', catalogId: 'river_gauges', recordType: 'gauge', municipioField: 'municipio' }),
    alert({ id: 'other_alerts' }),
    alert({ id: 'hazard_alerts' }),
  ],
  modes: [
    {
      id: 'overview',
      selectable: true,
      layers: {
        municipios: { visible: true },
        municipio_status: { visible: true, subject: 'drought' },
        barrios: { visible: false },
        water_infrastructure: { visible: true },
        water_monitoring_sites: { visible: true },
        river_gauges: { visible: true },
        hazard_alerts: { visible: false },
        other_alerts: { visible: false },
      },
      order: null,
      basemap: 'osm',
      presets: [
        { id: 'boundaries', layers: { municipios: { visible: true }, barrios: { visible: true, opacity: 0.5 }, water_infrastructure: { visible: false } } },
      ],
    },
    {
      id: 'hydrology',
      selectable: true,
      layers: {
        watersheds: { visible: true },
        wells: { visible: true, opacity: 0.4, filter: { classes: ['active'] }, style: { size: 1.5 } },
        municipio_status: { visible: false, subject: 'rainfall' },
      },
      // Wells above the alerts, the other way round than usual.
      order: ['hazard_alerts', 'wells'],
      basemap: 'satellite',
      presets: [],
    },
    { id: 'hazards', selectable: true, layers: { hazard_alerts: { visible: true }, relief: { visible: false } }, order: null, basemap: 'osm', presets: [] },
    { id: 'land_use', selectable: false, layers: {}, order: null, basemap: 'osm', presets: [] },
  ],
  basemaps: [{ id: 'osm' }, { id: 'satellite' }, { id: 'local' }],
  panels: [
    { id: 'layers', dock: 'left' }, { id: 'filters', dock: 'left' }, { id: 'analytics', dock: 'right' },
    { id: 'inspector', dock: 'right' }, { id: 'timeline', dock: 'bottom' },
  ],
}

export const layerOf = (id) => FIXTURE.layers.find((entry) => entry.id === id)
