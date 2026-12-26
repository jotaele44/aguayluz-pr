import { listClasses } from '../registry/classes.js'

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value)

/**
 * How many features each class has, `{ [classId]: count }`, with every class of the set in legend order: a class
 * without features reads 0. Only features that were read can be counted; a layer whose data is missing has no counts.
 */
export function countByClass(features, classes, values) {
  const counts = Object.fromEntries(listClasses(classes).map(({ id }) => [id, 0]))
  for (const feature of classes ? features : []) {
    const id = classes.classOf(feature.properties, values)
    if (id !== null) counts[id] = (counts[id] ?? 0) + 1
  }
  return counts
}

const RECORD_TYPES = [['alert_id', 'alert'], ['event_id', 'event'], ['lid', 'gauge'], ['asset_id', 'asset']]
const typeOf = (properties) => RECORD_TYPES.find(([key]) => key in properties)?.[1]

const OWN_LOCATION = {
  // A municipio's drought area is drawn at the municipio's centre.
  asset: (p) => p.asset_subtype !== 'drought_monitoring_area',
  alert: (p) => p.coord_confidence === 'exact',
  // Once drawn, an event says in `coordinate_source` where its point comes from; before that its own coordinates
  // decide. Null is no coordinate: `Number(null)` would be 0.
  event: (p) => p.coordinate_source === 'direct_event_coordinates' || (isNumber(p.lat) && isNumber(p.lon)),
}

/**
 * Whether a located record is drawn at its own place or at a point that only stands in for it ("somewhere in this
 * municipio", "near this asset"). The one rule of the client; `placement_of` in src/aguayluz/gis_workspace.py is the
 * server's, and one list of cases tests both. Takes a record, its properties or a map feature. The record type is
 * read from the id field when it is not given.
 */
export function placementOf(record, recordType) {
  const properties = (record?.type === 'Feature' ? record.properties : record) ?? {}
  const own = OWN_LOCATION[recordType ?? typeOf(properties)]
  return !own || own(properties) ? 'own_location' : 'stand_in'
}

/** `{ own_location, stand_in }` of located features. */
export function countByPlacement(features, recordType) {
  const counts = { own_location: 0, stand_in: 0 }
  for (const feature of features) counts[placementOf(feature, recordType)] += 1
  return counts
}
