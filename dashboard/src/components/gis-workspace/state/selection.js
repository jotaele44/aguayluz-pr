// From a feature on the map to the record it stands for.

const text = (id) => (id === null || id === undefined ? null : String(id))

/** The id of the drawn feature itself. */
export const featureIdOf = (layer, properties) => text(layer.featureId?.(properties))

/**
 * The id of the record behind a feature. A shape carries the id of its source file, and the registry turns that into
 * a record id. For a few named waterbodies the inventory chose another record: the manifest lists them in
 * `shape_records.exceptions`, `{ [shape id]: record id | null }`. Null means that no record was found for the shape.
 */
export function recordIdOf(layer, properties, shapeRecords) {
  const featureId = featureIdOf(layer, properties)
  const exceptions = shapeRecords?.exceptions
  if (exceptions && featureId !== null && Object.hasOwn(exceptions, featureId)) return exceptions[featureId]
  return layer.recordId ? text(layer.recordId(properties)) : featureId
}

/**
 * What the store keeps for a selected record. A point is selected at its own place, a line or an area where the
 * person clicked (`lngLat`, `[lon, lat]`).
 */
export function selectionOf(layer, feature, { lngLat = null, shapeRecords } = {}) {
  const { type, coordinates } = feature.geometry ?? {}
  return {
    layerId: layer.id,
    recordType: layer.recordType,
    recordId: recordIdOf(layer, feature.properties, shapeRecords),
    featureId: featureIdOf(layer, feature.properties),
    lngLat: type === 'Point' ? coordinates.slice(0, 2) : lngLat,
  }
}

/** Whether two selections mean the same record; two layers can draw one record, as both municipio layers do. */
export function sameSelection(a, b) {
  if (!a || !b) return false
  return a.recordId !== null && b.recordId !== null
    ? a.recordType === b.recordType && a.recordId === b.recordId
    : a.layerId === b.layerId && a.featureId === b.featureId
}
