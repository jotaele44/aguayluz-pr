// Every layer of the map workspace, bottom to top inside its band: large shapes first, the points that matter most
// last. The list drives the map, the layer manager, the legend, the charts, the table and the inspector. Ids, order,
// groups and catalog ids equal config/gis_workspace_layers.json (tested).
import {
  NWS_CLOUDGIS_OVERLAYS, OVERLAY_ATTRIBUTION, OVERLAY_REFRESH_MS, overlayTileUrl,
} from '../../../lib/nws-cloudgis-overlays.js'
import { CLASSES, classIdExpression, colorExpression, opacityExpression, radiusExpression } from './classes.js'

// `style.size` is a factor on the drawn size: 1 is the size the map uses by itself.
export const SIZE_RANGE = { min: 0.5, max: 2, step: 0.25 }

const INK = '#020617'
const PAPER = '#f8fafc'

// ── What a mark looks like ──
// `swatch` holds the constants of a layer's paint, `marks` the extra signs a single record can carry. The style and
// the legend read both, so a legend entry is what the map draws. `stroke: 'class'` means the colour of the class.

// A point that only says "somewhere in this municipio" is a ring without a filling, in every mode and at every zoom.
const STAND_IN = {
  id: 'stand_in', labelKey: 'mark.stand_in', field: 'placement', value: 'stand_in',
  opacity: 0, stroke: 'class', strokeWidth: 2,
}

const DOT = { shape: 'dot', radius: [[7, 3.5], [10, 4.8], [13, 7]], opacity: 0.9, stroke: INK, strokeWidth: 1.1 }
const PIN = { ...DOT, radius: [[7, 4], [10, 6], [13, 9]] }
const smallDot = (radius, strokeWidth = 0) => ({ shape: 'dot', radius, opacity: 1, stroke: INK, strokeWidth })
const BUBBLE = { shape: 'dot', opacity: 0.85, stroke: INK, strokeWidth: 1 }

// ── Style parts ──
// A style layer is called `<layerId>-<part>`. Parts get the layer (with the paint of its current subject) and the
// settings in force, and never set a source, a visibility or the layer's opacity: those belong to the runtime.

const byZoom = (size, factor) => (Array.isArray(size)
  ? ['interpolate', ['linear'], ['zoom'], ...size.flatMap(([zoom, value]) => [zoom, value * factor])]
  : size * factor)

// The first mark that is true for a record decides; a record without one is drawn plainly.
function marked({ swatch, marks }, key, color) {
  const paint = (value) => (value === 'class' ? color : value)
  const cases = marks.filter((mark) => mark[key] !== undefined)
    .flatMap((mark) => [['==', ['get', mark.field], mark.value], paint(mark[key])])
  return cases.length ? ['case', ...cases, paint(swatch[key])] : paint(swatch[key])
}

// Light with a dark edge: readable on the dark ground, on satellite pictures and on a bubble of any colour.
const TEXT = { 'text-color': PAPER, 'text-halo-color': INK, 'text-halo-width': 1.4 }

const PARTS = {
  // Nothing to see, but a pointer still finds it: MapLibre reports features whatever their opacity.
  hit: () => ({ band: 'areas', type: 'fill', layout: {}, paint: { 'fill-color': PAPER, 'fill-opacity': 0 } }),

  fill: ({ classes, swatch }, { color }) => ({
    band: 'areas',
    type: 'fill',
    layout: {},
    paint: { 'fill-color': color, 'fill-opacity': opacityExpression(classes, swatch.opacity) },
  }),

  outline: ({ swatch: { outline } }, { color }) => ({
    band: 'areas',
    type: 'line',
    layout: {},
    paint: {
      'line-color': outline.color === 'class' ? color : outline.color,
      'line-width': outline.width,
      'line-opacity': outline.opacity,
    },
  }),

  line: ({ swatch }, { color, size }) => ({
    band: 'lines',
    type: 'line',
    layout: {},
    paint: {
      'line-color': color,
      'line-width': byZoom(swatch.width, size),
      'line-opacity': swatch.opacity,
      ...(swatch.dash && { 'line-dasharray': swatch.dash }),
    },
  }),

  cluster: ({ color }) => ({
    band: 'points',
    type: 'circle',
    filter: ['has', 'point_count'],
    layout: {},
    paint: {
      'circle-color': color,
      'circle-radius': radiusExpression(CLASSES.bubbles),
      'circle-opacity': BUBBLE.opacity,
      'circle-stroke-color': BUBBLE.stroke,
      'circle-stroke-width': BUBBLE.strokeWidth,
    },
  }),

  dot: (layer, { color, size }) => (layer.swatch.shape === 'triangle'
    ? {
      band: 'points',
      type: 'symbol',
      layout: { 'text-field': '▲', 'text-size': layer.swatch.size * size, 'text-allow-overlap': true },
      paint: { 'text-color': color, 'text-opacity': layer.swatch.opacity },
    }
    : {
      band: 'points',
      type: 'circle',
      ...(layer.cluster && { filter: ['!', ['has', 'point_count']] }),
      layout: {},
      paint: {
        'circle-color': color,
        'circle-radius': byZoom(layer.swatch.radius, size),
        'circle-opacity': marked(layer, 'opacity', color),
        'circle-stroke-color': marked(layer, 'stroke', color),
        'circle-stroke-width': marked(layer, 'strokeWidth', color),
      },
    }),

  // The number in a bubble, or beside a pin that stands for several records at one point.
  count: (layer) => (layer.stack
    ? {
      band: 'labels',
      type: 'symbol',
      filter: ['>', ['to-number', ['get', layer.stack.field]], 1],
      layout: {
        'text-field': ['to-string', ['get', layer.stack.field]], 'text-size': 11, 'text-anchor': 'left', 'text-offset': [0.9, 0],
      },
      paint: { ...TEXT },
    }
    : {
      band: 'labels',
      type: 'symbol',
      filter: ['has', 'point_count'],
      layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-size': 11 },
      paint: { ...TEXT },
    }),

  label: ({ label }, { labels }) => ({
    band: 'labels',
    type: 'symbol',
    minzoom: label.minzoom,
    layout: {
      'text-field': labels ? ['coalesce', ['get', label.field], ''] : '',
      'text-size': 11,
      'text-anchor': label.anchor,
      'text-offset': label.anchor === 'top' ? [0, 0.8] : [0, 0],
    },
    paint: { ...TEXT },
  }),

  raster: ({ swatch }) => ({ band: 'context', type: 'raster', layout: {}, paint: { 'raster-opacity': swatch.opacity } }),

  hillshade: ({ swatch }) => ({
    band: 'context', type: 'hillshade', layout: {}, paint: { 'hillshade-exaggeration': swatch.exaggeration },
  }),
}

/** The class set in force: a layer with subjects (the municipio fill) has one per subject. */
export const classesFor = (layer, subject) => layer.subjects?.[subject]?.classes ?? layer.classes

/** The constants of a layer's paint for a subject; see `swatch` above. */
export const swatchFor = (layer, subject) => ({ ...layer.swatch, ...layer.subjects?.[subject]?.swatch })

/** The class id of a drawn feature as a MapLibre expression, to dim every other class of a selected group. */
export const classIdFor = (layer, subject) => classIdExpression(classesFor(layer, subject))

function styleOf(layer) {
  return ({ style, subject } = {}) => {
    const drawn = { ...layer, classes: classesFor(layer, subject), swatch: swatchFor(layer, subject) }
    // A setting the layer does not offer has no effect, wherever it comes from.
    const chosen = (name) => (layer.controls[name] ? style?.[name] : undefined) ?? layer.defaults[name]
    const settings = {
      color: chosen('color') ?? (drawn.classes && colorExpression(drawn.classes)),
      size: Math.min(SIZE_RANGE.max, Math.max(SIZE_RANGE.min, chosen('size'))),
      labels: chosen('labels'),
    }
    return Object.entries(layer.parts).map(([part, pick]) => ({
      id: `${layer.id}-${part}`, ...PARTS[part](drawn, settings), ...(pick && { pick }),
    }))
  }
}

// ── Controls ──
// What a person may change, and the reason for what stays fixed.

const FIXED = {
  classed: { color: 'reason.color_classes', size: 'reason.size_classes' },
  area: { size: 'reason.size_area' },
  picture: { color: 'reason.color_picture', size: 'reason.size_picture', labels: 'reason.labels_picture', cluster: 'reason.cluster_picture' },
  bubbles: { color: 'reason.color_classes', size: 'reason.size_bubbles', labels: 'reason.labels_many' },
  plain: { labels: 'reason.labels_none', cluster: 'reason.cluster_none' },
}
const CONTROLS = ['color', 'size', 'labels', 'cluster', 'opacity']

function controlsOf(controlReasons) {
  return Object.fromEntries(CONTROLS.map((name) => [name, !(name in controlReasons)]))
}

// ── Fields ──

const FIELD_TYPES = {
  start_at: 'date', end_at: 'date', start_time: 'date', end_time: 'date', valid_time: 'date',
  severity: 'number', stage: 'number', area_km2: 'number', sources: 'number', value: 'number',
  confidence: 'number', reported_customers_or_users: 'number',
  is_critical: 'boolean', flooding: 'boolean', observation_stale: 'boolean', coded: 'boolean',
  municipalities: 'list', sectors_impacted: 'list',
}
// Table columns and inspector rows, in order. `type` is there for values that are not plain text.
const fields = (names) => names.split(' ').map((key) => (
  { key, labelKey: `field.${key}`, ...(FIELD_TYPES[key] && { type: FIELD_TYPES[key] }) }
))

function layer({ fixed = [], parts, ...spec }) {
  const controlReasons = Object.assign({}, ...fixed.map((name) => FIXED[name] ?? name))
  const entry = {
    subgroup: null,
    kind: 'vector',
    titleKey: `layer.${spec.id}`,
    catalogId: null,
    dataKey: null,
    recordType: null,
    featureId: null,
    recordId: null,
    titleField: null,
    fields: [],
    classes: null,
    marks: [],
    cluster: null,
    minzoom: 5,
    maxzoom: 22,
    opacity: 1,
    precision: null,
    network: null,
    selectable: true,
    parts,
    controls: controlsOf(controlReasons),
    controlReasons,
    ...spec,
    defaults: { color: null, size: 1, labels: false, cluster: Boolean(spec.cluster), ...spec.defaults },
  }
  return { ...entry, style: styleOf(entry) }
}

// ── Assets ──
// Four layers share one file. The type and the kind of an asset decide its layer, so each asset is in exactly one.

export const WATER_INFRASTRUCTURE_SUBTYPES = [
  'waterworks', 'reservoir', 'pumping_station', 'treatment', 'irrigation_canal', 'canal_feature', 'canal_system',
  'conduit_alignment', 'intake_outfall', 'historic_aqueduct', 'historic_waterworks',
]
const isWater = ({ properties }) => properties?.asset_type === 'water'
const isInfrastructure = ({ properties }) => WATER_INFRASTRUCTURE_SUBTYPES.includes(properties?.asset_subtype)

const ASSET_FIELDS = 'asset_name asset_subtype operator status municipality confidence evidence_tier review_status asset_id source_ref'

const assets = (spec) => layer({
  dataKey: 'assets',
  recordType: 'asset',
  featureId: (properties) => properties.asset_id,
  recordId: (properties) => properties.asset_id,
  titleField: 'asset_name',
  municipioField: 'municipality',
  fields: fields(ASSET_FIELDS),
  swatch: DOT,
  cluster: { maxZoom: 10, radius: 36 },
  parts: { cluster: 'bubble', dot: 'pin', count: null },
  fixed: ['bubbles'],
  ...spec,
})

// ── Alerts ──
// The seven seeded examples (`seed://`) are not alerts: no layer, table or chart may show them.

const isExample = (properties) => String(properties?.source_ref ?? '').startsWith('seed://')
const isHazard = (properties) => properties?.event_type === 'hazard'

const alerts = (spec) => layer({
  group: 'operations',
  catalogId: 'alerts',
  dataKey: 'alerts',
  recordType: 'alert',
  featureId: (properties) => properties.alert_id,
  recordId: (properties) => properties.alert_id,
  titleField: 'source_title',
  dateField: 'start_at',
  municipioField: 'municipalities',
  fields: fields('source_title event_type severity status is_critical municipalities sectors_impacted start_at end_at coord_confidence asset_name operator evidence_tier review_status alert_id source_ref'),
  classes: CLASSES.alerts,
  // Outlined in the class colour, so that alerts differ from the filled asset dots.
  swatch: { ...PIN, opacity: 0.28, stroke: 'class', strokeWidth: 1.2 },
  marks: [
    // The outline is there already, so the ring keeps its width: a critical alert stays thicker.
    { ...STAND_IN, stroke: undefined, strokeWidth: undefined },
    { id: 'critical', labelKey: 'mark.critical', field: 'is_critical', value: true, strokeWidth: 2.2 },
  ],
  // Alerts at one point are drawn once, as the one with the highest severity. The runtime puts their number in this
  // property of the drawn pin.
  stack: { field: 'stack_count', topField: 'severity', labelKey: 'mark.stack' },
  precision: { field: 'coord_confidence', exact: ['exact'] },
  parts: { dot: 'pin', count: null },
  fixed: ['classed', 'plain'],
  ...spec,
})

// ── Hydrologic inventory ──
// `recordId` gives the inventory's id of a drawn shape. The inventory merged a few shapes into records with other ids;
// the manifest lists them, and `recordIdOf` in state/selection.js asks there first.

const hydro = (spec) => layer({
  recordType: 'hydro',
  featureId: (properties) => properties.id,
  recordId: (properties) => properties.id,
  titleField: 'name',
  fixed: ['plain'],
  ...spec,
})
const hydroPoints = (spec) => hydro({ fields: fields('name id sources'), parts: { dot: 'pin' }, ...spec })
const facility = (spec) => hydroPoints({ group: 'water_assets', subgroup: 'inventory', ...spec })

const area = (opacity, outline) => ({ shape: 'area', opacity, outline })
const line = (width, opacity = 1, dash = null) => ({ shape: 'line', width, opacity, dash })

const NAMES = { cluster: 'reason.cluster_none' }

function nws(id, overlayId) {
  const overlay = NWS_CLOUDGIS_OVERLAYS.find((entry) => entry.id === overlayId)
  return layer({
    id,
    group: 'context',
    subgroup: 'nws',
    kind: 'raster',
    network: { host: 'mapservices.weather.noaa.gov', attribution: OVERLAY_ATTRIBUTION, termsUrl: null },
    // The address changes with the clock, so that a picture shown again is not an old one from the cache.
    source: (now) => ({ type: 'raster', tiles: [overlayTileUrl(overlay, now)], tileSize: 256, attribution: OVERLAY_ATTRIBUTION }),
    refreshMs: OVERLAY_REFRESH_MS,
    swatch: { shape: 'picture', opacity: overlay.opacity },
    selectable: false,
    parts: { raster: null },
    fixed: ['picture'],
  })
}

const TERRAIN_ATTRIBUTION = 'Terrain: AWS Terrarium (Mapzen/Joerd)'

export const LAYERS = [
  nws('nws_radar', 'nws-radar'),
  nws('nws_warnings', 'nws-warnings'),
  layer({
    id: 'hillshade',
    group: 'context',
    subgroup: 'terrain',
    kind: 'terrain',
    network: { host: 's3.amazonaws.com', attribution: TERRAIN_ATTRIBUTION, termsUrl: null },
    source: () => ({
      type: 'raster-dem',
      tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
      tileSize: 256,
      encoding: 'terrarium',
      attribution: TERRAIN_ATTRIBUTION,
    }),
    // For looking at only: the tiles mix elevation sources and height references, so nothing reads a height from them.
    terrain: { exaggeration: 1.3 },
    swatch: { shape: 'picture', opacity: 1, exaggeration: 0.6 },
    selectable: false,
    parts: { hillshade: null },
    fixed: ['picture', { opacity: 'reason.opacity_hillshade' }],
  }),

  layer({
    id: 'drought_footprint',
    group: 'hydromet',
    subgroup: 'observations',
    dataKey: 'drought_footprint',
    featureId: (properties) => properties.category,
    titleField: 'category',
    fields: fields('category'),
    classes: CLASSES.drought_footprint,
    swatch: area(0.76, { color: '#111827', width: 0.75, opacity: 0.7 }),
    selectable: false,
    parts: { fill: null, outline: null },
    fixed: ['classed', 'area', 'plain'],
  }),
  hydro({
    id: 'watersheds',
    group: 'hydrography',
    subgroup: 'surface_water',
    dataKey: 'hydro:watersheds',
    // The file also holds the larger basins (huc8).
    include: ({ properties }) => properties?.level === 'huc10',
    recordId: (properties) => `WATERSHED:${properties.id}`,
    fields: fields('name id level'),
    classes: CLASSES.watersheds,
    swatch: line(0.8, 1, [2, 2]),
    // The fill is there for the watershed tool alone (registry/tools.js), so an ordinary click never lands on it.
    parts: { hit: null, line: null },
  }),
  layer({
    id: 'municipio_status',
    group: 'administrative',
    dataKey: 'municipios',
    recordType: 'municipio',
    featureId: (properties) => properties.geoid,
    recordId: (properties) => properties.geoid,
    titleField: 'name',
    municipioField: 'name',
    fields: fields('name class value geoid'),
    classes: CLASSES.status_drought,
    swatch: area(0.55, null),
    subjects: {
      drought: { titleKey: 'subject.drought', classes: CLASSES.status_drought, swatch: { opacity: 0.55 }, unitKey: null },
      event_density: { titleKey: 'subject.event_density', classes: CLASSES.status_event_density, swatch: { opacity: 0.55 }, unitKey: 'unit.events' },
      rainfall: { titleKey: 'subject.rainfall', classes: CLASSES.status_rainfall, swatch: { opacity: 0.6 }, unitKey: 'unit.inches' },
    },
    parts: { fill: 'municipio' },
    fixed: ['classed', 'area', 'plain'],
  }),
  layer({
    id: 'municipios',
    group: 'administrative',
    catalogId: 'municipios',
    dataKey: 'municipios',
    recordType: 'municipio',
    featureId: (properties) => properties.geoid,
    recordId: (properties) => properties.geoid,
    titleField: 'name',
    municipioField: 'name',
    fields: fields('name geoid'),
    classes: CLASSES.municipios,
    swatch: line(0.7, 0.38),
    label: { field: 'name', minzoom: 5, anchor: 'center' },
    parts: { hit: 'municipio', line: null, label: null },
    fixed: [NAMES],
  }),
  hydro({
    id: 'aquifers',
    group: 'hydrography',
    subgroup: 'groundwater',
    dataKey: 'hydro:aquifers',
    include: ({ properties }) => properties?.disposition === 'RETAINED',
    featureId: (properties) => properties.polygon_id,
    // Many polygons, one record per aquifer and island.
    recordId: (properties) => `AQ:${properties.group_key}`,
    titleField: 'aq_name',
    fields: fields('aq_name aq_code island area_km2 group_key polygon_id'),
    classes: CLASSES.aquifers,
    swatch: area(0.28, { color: 'class', width: 0.6, opacity: 1 }),
    parts: { fill: 'area', outline: null },
    fixed: ['classed', 'area', 'plain'],
  }),
  layer({
    id: 'barrios',
    group: 'administrative',
    catalogId: 'barrios',
    dataKey: 'barrios',
    recordType: 'barrio',
    featureId: (properties) => properties.geoid,
    recordId: (properties) => properties.geoid,
    titleField: 'name',
    municipioField: 'municipio',
    fields: fields('name municipio geoid'),
    classes: CLASSES.barrios,
    swatch: line(0.5, 0.5, [1, 1.5]),
    parts: { line: null },
    fixed: ['plain'],
  }),
  hydro({
    id: 'wetlands',
    group: 'ecology',
    dataKey: 'hydro:wetlands',
    include: ({ properties }) => properties?.kind === 'wetland',
    recordId: (properties) => `WETLAND:NWI:${properties.id}`,
    titleField: 'wetland_type',
    fields: fields('wetland_type code huc8 id'),
    classes: CLASSES.wetlands,
    swatch: area(0.45, null),
    parts: { fill: 'area' },
    fixed: ['classed', 'area', 'plain'],
  }),
  hydro({
    id: 'waterbodies',
    group: 'hydrography',
    subgroup: 'surface_water',
    dataKey: 'hydro:waterbodies',
    recordId: ({ id, kind }) => `${kind === 'reservoir' ? 'RESERVOIR' : 'WATERBODY'}:NHD:${id}`,
    fields: fields('name kind id'),
    classes: CLASSES.waterbodies,
    swatch: area(0.7, null),
    parts: { fill: 'area' },
    fixed: ['classed', 'area', 'plain'],
  }),
  hydro({
    id: 'ponds_lakes',
    group: 'hydrography',
    subgroup: 'surface_water',
    dataKey: 'hydro:wetlands',
    // Ponds and lakes come in the wetland files; they are open water and never counted as wetlands.
    include: ({ properties }) => properties?.kind === 'waterbody',
    recordId: (properties) => `WATERBODY:NWI:${properties.id}`,
    titleField: 'wetland_type',
    fields: fields('wetland_type code huc8 id'),
    classes: CLASSES.ponds_lakes,
    swatch: area(0.45, null),
    parts: { fill: 'area' },
    fixed: ['area', 'plain'],
  }),
  hydro({
    id: 'streams_canals',
    group: 'hydrography',
    subgroup: 'surface_water',
    dataKey: 'hydro:streams',
    recordId: ({ id, flow_type: flowType }) => `${flowType === 'canal/ditch' ? 'CANAL' : 'STREAM'}:NHD:${id}`,
    fields: fields('name flow_type id'),
    classes: CLASSES.streams_canals,
    swatch: line(0.7),
    parts: { line: 'line' },
    fixed: ['classed', 'plain'],
  }),

  facility({ id: 'tanks', dataKey: 'hydro:tank', classes: CLASSES.tanks, swatch: smallDot(1.8) }),
  facility({ id: 'pump_stations', dataKey: 'hydro:pump_station', classes: CLASSES.pump_stations, swatch: smallDot(1.8) }),
  hydroPoints({
    id: 'wells',
    group: 'hydrography',
    subgroup: 'groundwater',
    dataKey: 'hydro:well',
    fields: fields('name state coded id sources'),
    classes: CLASSES.wells,
    swatch: { ...smallDot([[7, 1.6], [12, 4]]), stroke: PAPER },
    marks: [{ id: 'coded', labelKey: 'mark.coded', field: 'coded', value: true, strokeWidth: 0.8 }],
    fixed: ['classed', 'plain'],
  }),
  hydroPoints({
    id: 'springs', group: 'hydrography', subgroup: 'groundwater', dataKey: 'hydro:spring', classes: CLASSES.springs, swatch: smallDot(3.2, 1),
  }),
  facility({ id: 'intakes', dataKey: 'hydro:intake', classes: CLASSES.intakes, swatch: smallDot(3.2, 1) }),
  facility({ id: 'treatment_plants', dataKey: 'hydro:treatment_plant', classes: CLASSES.treatment_plants, swatch: smallDot(3.2, 1) }),
  facility({ id: 'wastewater_plants', dataKey: 'hydro:wastewater_plant', classes: CLASSES.wastewater_plants, swatch: smallDot(3.2, 1) }),
  facility({
    id: 'dams',
    dataKey: 'hydro:dam',
    classes: CLASSES.dams,
    swatch: { shape: 'triangle', size: 11, opacity: 1 },
    label: { field: 'name', minzoom: 10, anchor: 'top' },
    defaults: { labels: true },
    parts: { dot: 'pin', label: null },
    fixed: [NAMES],
  }),
  hydroPoints({
    id: 'inventory_gauges', group: 'hydrography', subgroup: 'surface_water', dataKey: 'hydro:gauge', classes: CLASSES.inventory_gauges, swatch: smallDot(2.4),
  }),

  assets({
    id: 'water_monitoring_sites',
    group: 'water_assets',
    subgroup: 'asset_file',
    catalogId: 'water_assets',
    include: (feature) => isWater(feature) && !isInfrastructure(feature),
    fields: fields(`${ASSET_FIELDS} soil_hydrologic_group soil_drainage_class`),
    classes: CLASSES.water_monitoring_sites,
    color: '#0891b2',
    // A municipio's drought area is drawn at the municipio's centre; every other site has its own place.
    marks: [STAND_IN],
    precision: { field: 'placement', exact: ['own_location'] },
  }),
  assets({
    id: 'other_assets',
    group: 'operations',
    include: ({ properties }) => !['power', 'water', 'wastewater'].includes(properties?.asset_type),
    fields: fields(ASSET_FIELDS.replace('asset_subtype', 'asset_type asset_subtype')),
    classes: CLASSES.other_assets,
    color: '#64748b',
  }),
  assets({
    id: 'water_infrastructure',
    group: 'water_assets',
    subgroup: 'asset_file',
    catalogId: 'water_assets',
    include: (feature) => isWater(feature) && isInfrastructure(feature),
    classes: CLASSES.water_infrastructure,
    color: '#38bdf8',
  }),
  assets({
    id: 'wastewater_assets',
    group: 'water_assets',
    subgroup: 'asset_file',
    catalogId: 'wastewater_assets',
    include: ({ properties }) => properties?.asset_type === 'wastewater',
    classes: CLASSES.wastewater_assets,
    color: '#10b981',
  }),
  assets({
    id: 'power_assets',
    group: 'power_assets',
    catalogId: 'power_assets',
    include: ({ properties }) => properties?.asset_type === 'power',
    classes: CLASSES.power_assets,
    color: '#f59e0b',
  }),

  layer({
    id: 'service_events',
    group: 'operations',
    dataKey: 'events',
    recordType: 'event',
    featureId: (properties) => properties.event_id,
    recordId: (properties) => properties.event_id,
    titleField: 'event_id',
    dateField: 'start_time',
    municipioField: 'municipality',
    fields: fields('event_type municipality affected_area start_time end_time status_text reported_customers_or_users coordinate_source evidence_tier review_status event_id source_ref'),
    classes: CLASSES.service_events,
    swatch: { shape: 'dot', radius: 8, opacity: 0.55, stroke: '#fbbf24', strokeWidth: 1.2 },
    marks: [STAND_IN],
    precision: { field: 'coordinate_source', exact: ['direct_event_coordinates'] },
    parts: { dot: 'pin' },
    fixed: ['classed', 'plain'],
  }),
  layer({
    id: 'river_gauges',
    group: 'hydromet',
    subgroup: 'observations',
    catalogId: 'river_gauges',
    dataKey: 'river_gauges',
    recordType: 'gauge',
    featureId: (properties) => properties.lid,
    recordId: (properties) => properties.lid,
    titleField: 'name',
    dateField: 'valid_time',
    municipioField: 'municipio',
    fields: fields('name flood_category flooding stage stage_unit valid_time observation_stale municipio lid asset_id'),
    classes: CLASSES.river_gauges,
    swatch: { ...PIN, strokeWidth: 1 },
    marks: [
      { id: 'flooding', labelKey: 'mark.flooding', field: 'flooding', value: true, stroke: '#fef3c7', strokeWidth: 2.4 },
      { id: 'stale', labelKey: 'mark.stale', field: 'observation_stale', value: true, opacity: 0.35 },
    ],
    label: { field: 'name', minzoom: 10, anchor: 'top' },
    defaults: { labels: true },
    parts: { dot: 'pin', label: null },
    fixed: ['classed', NAMES],
  }),
  alerts({ id: 'other_alerts', include: ({ properties }) => !isHazard(properties) && !isExample(properties) }),
  alerts({ id: 'hazard_alerts', include: ({ properties }) => isHazard(properties) && !isExample(properties) }),
]
