// Every class a map layer can show: the value it stands for, its label and its colour. The map's paint, the legend,
// the charts, the table and the filters all read these sets, so they cannot disagree about a record.
//
// Colours are the ones the maps already used. Asset kinds had one colour per type; here each kind gets a shade of it,
// with the old colour on the most common kind.

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value)
// `also`: further values that belong to the class, so that a rare kind needs no colour of its own.
const valuesOf = ({ value, also = [] }) => [value, ...also].map(String)

function classSet({ field, type, items, fallback = null }) {
  const idByValue = new Map(items.flatMap((item) => valuesOf(item).map((value) => [value, item.id])))
  const idOf = {
    single: () => items[0].id,
    match: (value) => idByValue.get(String(value)),
    prefix: (value) => items.find((item) => String(value ?? '').startsWith(item.value))?.id,
    step: (value) => (isNumber(value) ? items.filter((item) => value >= item.min).at(-1)?.id : undefined),
  }[type]
  return {
    field, type, items, fallback,
    classOf: (properties) => idOf(properties?.[field]) ?? fallback?.id ?? null,
  }
}

const match = (field, items, fallback) => classSet({ field, type: 'match', items, fallback: { id: 'other', ...fallback } })
const step = (field, items, fallback) => classSet({ field, type: 'step', items, fallback })
// The value of a class is what the text of the field begins with.
const prefix = (field, items, fallback) => classSet({ field, type: 'prefix', items, fallback: { id: 'other', ...fallback } })
// A layer drawn in one colour still has one class, so that legend and counts need no special case for it.
const single = (labelKey, color) => classSet({ field: null, type: 'single', items: [{ id: 'all', labelKey, color }] })

const NO_DATA = { id: 'other', labelKey: 'class.no_data', color: '#0f172a', opacity: 0.08 }

// The one municipio fill has three subjects. `value` and `subject` are put on each municipio when its value is joined.
const STATUS = {
  drought: match('value', [
    { id: 'drought_none', value: -1, labelKey: 'class.drought.none', color: '#64748b' },
    { id: 'drought_d0', value: 0, labelKey: 'class.drought.d0', color: '#ffff00' },
    { id: 'drought_d1', value: 1, labelKey: 'class.drought.d1', color: '#fcd37f' },
    { id: 'drought_d2', value: 2, labelKey: 'class.drought.d2', color: '#ffaa00' },
    { id: 'drought_d3', value: 3, labelKey: 'class.drought.d3', color: '#e60000' },
    { id: 'drought_d4', value: 4, labelKey: 'class.drought.d4', color: '#730000' },
  ], NO_DATA),
  // Breaks near the quartiles of the counts. A municipio with 0 events was read and has none: not "1 to 79" and not
  // "no data".
  event_density: step('value', [
    { id: 'events_none', min: 0, labelKey: 'class.events.none', color: '#0f172a' },
    { id: 'events_1', min: 1, labelKey: 'class.events.from_1', color: '#1e3a5f' },
    { id: 'events_80', min: 80, labelKey: 'class.events.from_80', color: '#2563eb' },
    { id: 'events_200', min: 200, labelKey: 'class.events.from_200', color: '#f59e0b' },
    { id: 'events_450', min: 450, labelKey: 'class.events.from_450', color: '#dc2626' },
  ], NO_DATA),
  // Inches in one day. The top break is the server's heavy-rain limit (`HEAVY_RAIN_MEAN_IN`).
  rainfall: step('value', [
    { id: 'rain_0', min: 0, labelKey: 'class.rain.from_0', color: '#334155' },
    { id: 'rain_0_1', min: 0.1, labelKey: 'class.rain.from_0_1', color: '#7dd3fc' },
    { id: 'rain_0_5', min: 0.5, labelKey: 'class.rain.from_0_5', color: '#38bdf8' },
    { id: 'rain_1', min: 1, labelKey: 'class.rain.from_1', color: '#2563eb' },
    { id: 'rain_2', min: 2, labelKey: 'class.rain.from_2', color: '#7c3aed' },
    { id: 'rain_3', min: 3, labelKey: 'class.rain.from_3', color: '#db2777' },
  ], NO_DATA),
}

// A joined municipio names its own subject, so any of the three sets classes it correctly. `values` ({ geoid: value })
// classes a municipio that is not joined yet, for the set it is asked of.
function status(subject) {
  const set = STATUS[subject]
  return {
    ...set,
    classOf: (properties, values) => (values
      ? set.classOf({ value: values[properties?.geoid] })
      : (STATUS[properties?.subject] ?? set).classOf(properties)),
  }
}

export const CLASSES = {
  power_assets: match('asset_subtype', [
    { id: 'substation', value: 'Substation', labelKey: 'class.power.substation', color: '#f59e0b' },
    { id: 'transmission', value: 'Transmission Corridor', labelKey: 'class.power.transmission', color: '#ffedd5' },
    { id: 'hydro', value: 'Generation (Water)', labelKey: 'class.power.hydro', color: '#facc15' },
    { id: 'natural_gas', value: 'Generation (Natural Gas)', labelKey: 'class.power.natural_gas', color: '#f97316' },
    { id: 'fuel_oil', value: 'Generation (Fuel Oil)', labelKey: 'class.power.fuel_oil', color: '#b45309' },
    { id: 'coal', value: 'Generation (Coal)', labelKey: 'class.power.coal', color: '#ca8a04' },
    { id: 'fuel_oil_gas', value: 'Generation (Fuel Oil/Gas)', labelKey: 'class.power.fuel_oil_gas', color: '#fdba74' },
    { id: 'solar', value: 'Generation (Solar PV)', also: ['Generation (Solar+Battery)'], labelKey: 'class.power.solar', color: '#fef08a' },
  ], { labelKey: 'class.power.other', color: '#64748b' }),

  water_infrastructure: match('asset_subtype', [
    { id: 'waterworks', value: 'waterworks', labelKey: 'class.water.waterworks', color: '#38bdf8' },
    { id: 'reservoir', value: 'reservoir', labelKey: 'class.water.reservoir', color: '#2563eb' },
    { id: 'treatment', value: 'treatment', labelKey: 'class.water.treatment', color: '#e0f2fe' },
    { id: 'pumping_station', value: 'pumping_station', labelKey: 'class.water.pumping_station', color: '#818cf8' },
    { id: 'irrigation_canal', value: 'irrigation_canal', labelKey: 'class.water.irrigation_canal', color: '#0284c7' },
    { id: 'canal_feature', value: 'canal_feature', labelKey: 'class.water.canal_feature', color: '#0369a1' },
    { id: 'historic_aqueduct', value: 'historic_aqueduct', labelKey: 'class.water.historic_aqueduct', color: '#a5b4fc' },
    { id: 'historic_waterworks', value: 'historic_waterworks', labelKey: 'class.water.historic_waterworks', color: '#c7d2fe' },
  ], { labelKey: 'class.water.other', color: '#64748b' }),

  water_monitoring_sites: match('asset_subtype', [
    { id: 'water_quality', value: 'water_quality_monitoring_location', labelKey: 'class.monitoring.water_quality', color: '#0891b2' },
    { id: 'stream_gage', value: 'stream_gage', labelKey: 'class.monitoring.stream_gage', color: '#a5f3fc' },
    { id: 'groundwater_well', value: 'groundwater_well', labelKey: 'class.monitoring.groundwater_well', color: '#5eead4' },
    { id: 'drought_area', value: 'drought_monitoring_area', labelKey: 'class.monitoring.drought_area', color: '#14b8a6' },
    { id: 'lake', value: 'lake', labelKey: 'class.monitoring.lake', color: '#22d3ee' },
    { id: 'rain_gauge', value: 'precipitation_gauge', labelKey: 'class.monitoring.rain_gauge', color: '#06b6d4' },
    { id: 'tide_gauge', value: 'tide_gauge', labelKey: 'class.monitoring.tide_gauge', color: '#0f766e' },
  ], { labelKey: 'class.monitoring.other', color: '#64748b' }),

  wastewater_assets: match('asset_subtype', [
    { id: 'wastewater_treatment', value: 'wastewater_treatment', labelKey: 'class.wastewater.treatment', color: '#10b981' },
  ], { labelKey: 'class.wastewater.other', color: '#64748b' }),

  other_assets: match('asset_type', [
    { id: 'telecom', value: 'telecom', labelKey: 'class.other_assets.telecom', color: '#a78bfa' },
    { id: 'fuel', value: 'fuel', labelKey: 'class.other_assets.fuel', color: '#fb7185' },
  ], { labelKey: 'class.other_assets.other', color: '#64748b' }),

  // The producer has no event type for an earthquake: the feed of the USGS is stored as "service_interruption". Nobody
  // may read that at an epicentre, so the source decides here. The record itself stays as it is.
  service_events: prefix('source_ref', [
    { id: 'earthquake', value: 'USGS-EQ:', labelKey: 'class.event.earthquake', color: '#c084fc' },
  ], { labelKey: 'class.event.other', color: '#ef4444' }),

  // Same words and colours as `alertSeverityMeta()` in lib/format.js, so the map and the alerts list read alike.
  alerts: match('severity', [
    { id: 'severity_5', value: 5, labelKey: 'class.severity.5', color: '#dc2626' },
    { id: 'severity_4', value: 4, labelKey: 'class.severity.4', color: '#ef4444' },
    { id: 'severity_3', value: 3, labelKey: 'class.severity.3', color: '#fb923c' },
    { id: 'severity_2', value: 2, labelKey: 'class.severity.2', color: '#f59e0b' },
    { id: 'severity_1', value: 1, labelKey: 'class.severity.1', color: '#94a3b8' },
    { id: 'severity_0', value: 0, labelKey: 'class.severity.0', color: '#64748b' },
  ], { labelKey: 'class.severity.none', color: '#64748b' }),

  // Flood categories of the National Weather Service, in its colours.
  river_gauges: match('flood_category', [
    { id: 'major', value: 'major', labelKey: 'class.flood.major', color: '#d946ef' },
    { id: 'moderate', value: 'moderate', labelKey: 'class.flood.moderate', color: '#ef4444' },
    { id: 'minor', value: 'minor', labelKey: 'class.flood.minor', color: '#f97316' },
    { id: 'action', value: 'action', labelKey: 'class.flood.action', color: '#facc15' },
    { id: 'no_flooding', value: 'no_flooding', labelKey: 'class.flood.no_flooding', color: '#22c55e' },
    { id: 'low_threshold', value: 'low_threshold', labelKey: 'class.flood.low_threshold', color: '#38bdf8' },
  ], { labelKey: 'class.flood.other', color: '#64748b' }),

  // The U.S. Drought Monitor's own colours, the same five as in the municipio fill.
  drought_footprint: match('category', STATUS.drought.items.slice(1).map((item) => (
    { ...item, value: `D${item.value}` }
  )), { labelKey: 'class.drought.unknown', color: '#334155' }),

  status_drought: status('drought'),
  status_event_density: status('event_density'),
  status_rainfall: status('rainfall'),

  municipios: single('layer.municipios', '#38bdf8'),
  barrios: single('layer.barrios', '#a78bfa'),
  watersheds: single('layer.watersheds', '#e2e8f0'),

  aquifers: match('aq_code', [
    { id: 'north_coast_upper', value: '4191', labelKey: 'class.aquifer.north_coast_upper', color: '#22c55e' },
    { id: 'north_coast_lower', value: '4192', labelKey: 'class.aquifer.north_coast_lower', color: '#15803d' },
    { id: 'south_coast', value: '114', labelKey: 'class.aquifer.south_coast', color: '#f59e0b' },
    { id: 'alluvial_valley', value: '115', labelKey: 'class.aquifer.alluvial_valley', color: '#38bdf8' },
    { id: 'rock', value: '908', labelKey: 'class.aquifer.rock', color: '#a78bfa' },
  ], { labelKey: 'class.aquifer.other', color: '#334155' }),

  waterbodies: match('kind', [
    { id: 'reservoir', value: 'reservoir', labelKey: 'class.waterbody.reservoir', color: '#2563eb' },
  ], { labelKey: 'class.waterbody.other', color: '#0ea5e9' }),

  streams_canals: match('flow_type', [
    { id: 'canal', value: 'canal/ditch', labelKey: 'class.stream.canal', color: '#94a3b8' },
  ], { labelKey: 'class.stream.other', color: '#38bdf8' }),

  ponds_lakes: single('layer.ponds_lakes', '#0ea5e9'),

  // The older map had one green for all wetlands; it stays with the wooded ones.
  wetlands: match('wetland_type', [
    { id: 'estuarine', value: 'Estuarine and Marine Wetland', labelKey: 'class.wetland.estuarine', color: '#0d9488' },
    { id: 'emergent', value: 'Freshwater Emergent Wetland', labelKey: 'class.wetland.emergent', color: '#84cc16' },
    { id: 'forested', value: 'Freshwater Forested/Shrub Wetland', labelKey: 'class.wetland.forested', color: '#4d7c0f' },
  ], { labelKey: 'class.wetland.other', color: '#a3a3a3' }),

  // Readings that are not on this server say nothing about the well: that is its own class, not "no readings".
  wells: match('state', [
    { id: 'monitored_now', value: 'MONITORED_NOW', labelKey: 'class.well.monitored_now', color: '#22c55e' },
    { id: 'historical_only', value: 'HISTORICAL_ONLY', labelKey: 'class.well.historical_only', color: '#f59e0b' },
    { id: 'no_readings', value: 'NO_DATA', labelKey: 'class.well.no_readings', color: '#64748b' },
    { id: 'readings_absent', value: 'READINGS_ABSENT_ON_SERVER', labelKey: 'class.well.readings_absent', color: '#94a3b8' },
  ], { labelKey: 'class.well.other', color: '#94a3b8' }),

  springs: single('layer.springs', '#06b6d4'),
  inventory_gauges: single('layer.inventory_gauges', '#e879f9'),
  dams: single('layer.dams', '#f43f5e'),
  treatment_plants: single('layer.treatment_plants', '#facc15'),
  wastewater_plants: single('layer.wastewater_plants', '#a16207'),
  pump_stations: single('layer.pump_stations', '#fb923c'),
  tanks: single('layer.tanks', '#a3a3a3'),
  // Never drawn before, so the colour is new: far from every other inventory point.
  intakes: single('layer.intakes', '#6ee7b7'),

  // Bubbles of close points: the size says how many records they hold, the colour which layer they belong to.
  bubbles: step('point_count', [
    { id: 'bubble_small', min: 2, labelKey: 'class.bubble.small', color: null, radius: 14 },
    { id: 'bubble_medium', min: 30, labelKey: 'class.bubble.medium', color: null, radius: 18 },
    { id: 'bubble_large', min: 80, labelKey: 'class.bubble.large', color: null, radius: 24 },
  ]),

  // Links drawn by the dependency tool. One that rests on nearness alone is not a known circuit: it is dotted.
  trace_links: match('evidence_required', [
    { id: 'proximity', value: true, labelKey: 'class.trace.proximity', color: '#fb923c', dash: [1, 2] },
  ], { labelKey: 'class.trace.other', color: '#fb923c' }),
}

// One MapLibre expression from the same items the legend lists. `output` picks what a class gives: colour, radius, id.
function classExpression({ field, type, items, fallback }, output) {
  if (type === 'single') return output(items[0])
  if (type === 'match') {
    return ['match', ['to-string', ['get', field]],
      ...items.flatMap((item) => valuesOf(item).flatMap((value) => [value, output(item)])), output(fallback)]
  }
  if (type === 'prefix') {
    const begins = ({ value }) => ['==', ['slice', ['to-string', ['get', field]], 0, value.length], value]
    return ['case', ...items.flatMap((item) => [begins(item), output(item)]), output(fallback)]
  }
  const steps = ['step', ['get', field], output(items[0]),
    ...items.slice(1).flatMap((item) => [item.min, output(item)])]
  if (!fallback) return steps
  // `step` fails on a missing value, and a value that is not known must not fall into the lowest class.
  const known = ['all', ['==', ['typeof', ['get', field]], 'number'], ['>=', ['get', field], items[0].min]]
  return ['case', known, steps, output(fallback)]
}

export const colorExpression = (classes) => classExpression(classes, (item) => item.color)
export const radiusExpression = (classes) => classExpression(classes, (item) => item.radius)
// `base` is the opacity of every class that does not bring its own.
export const opacityExpression = (classes, base = 1) => (
  [...classes.items, classes.fallback].some((item) => item?.opacity !== undefined)
    ? classExpression(classes, (item) => item.opacity ?? base)
    : base
)
// The class id of a drawn feature, to dim every other class on the map.
export const classIdExpression = (classes) => classExpression(classes, (item) => item.id)

/** All classes of a set in legend order, "other" last. */
export const listClasses = (classes) => (classes ? [...classes.items, ...(classes.fallback ? [classes.fallback] : [])] : [])
