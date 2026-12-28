// From the records of a layer to the features the map draws. Pure. The drawn copies carry marks that the paint tests
// (`placement`, `dimmed`, the number of a stack); records shown to a person come from the data, never from here.

import { placementOf } from '../data/classify.js'
import { buildPredicate } from '../state/predicate.js'
import { namePoints } from './localBasemap.js'

const placeOf = ({ geometry }) => geometry?.coordinates.slice(0, 2).join()

// The record a person has to see first: inside the selected class, then with the highest value of the field the
// registry names (the severity of an alert), then a critical one. Of two equal records it is the later one. Most
// layers name no such field, and their records can lie at one point all the same.
function mostImportantFirst(layer, features) {
  const topField = layer.stack?.topField
  const values = [
    ({ dimmed }) => !dimmed,
    (properties) => (topField ? properties[topField] ?? -Infinity : 0),
    (properties) => Boolean(properties.is_critical),
  ]
  const compare = (a, b) => values.map((value) => value(b.properties) - value(a.properties)).find(Boolean) ?? 0
  return [...features].reverse().sort(compare)
}

// Records at one point are one pin with their number: the last one of 242 alerts must not hide the others. A stand-in
// point is never mixed with a record's own place.
function stacked(layer, features) {
  const stacks = new Map()
  for (const feature of features) {
    const key = `${placeOf(feature)} ${feature.properties.placement}`
    if (stacks.has(key)) stacks.get(key).push(feature)
    else stacks.set(key, [feature])
  }
  return [...stacks.values()].map((members) => {
    const [first] = mostImportantFirst(layer, members)
    if (members.length === 1) return first
    return { ...first, properties: { ...first.properties, [layer.stack.field]: members.length } }
  })
}

/**
 * The features of `layer` as they are drawn. `group` is the selected legend class or chart bar of this layer, `names`
 * says that names are drawn on its areas. With nothing to add it is `features` itself.
 */
export function drawnFeatures(layer, features, { group = null, names = false } = {}) {
  const inGroup = group && buildPredicate({ layer, group })
  const marksPlacement = layer.marks.some(({ field }) => field === 'placement')
  let drawn = features
  if (inGroup || marksPlacement) {
    // Only what carries a mark is copied: there are 12,000 monitoring sites, and a few stand-ins among them.
    drawn = features.map((feature) => {
      const isStandIn = marksPlacement && placementOf(feature, layer.recordType) === 'stand_in'
      const isDimmed = inGroup && !inGroup(feature.properties)
      if (!isStandIn && !isDimmed) return feature
      const marks = { ...(isStandIn && { placement: 'stand_in' }), ...(isDimmed && { dimmed: true }) }
      return { ...feature, properties: { ...feature.properties, ...marks } }
    })
  }
  if (layer.stack) drawn = stacked(layer, drawn)
  return names ? [...drawn, ...namePoints({ features: drawn }).features] : drawn
}

/** The records one pin stands for: the drawn one, then the others at its point, the most important ones first. */
export function recordsAtPoint(layer, features, record) {
  const placement = placementOf(record, layer.recordType)
  return [record, ...mostImportantFirst(layer, features.filter((feature) => (
    feature !== record && placeOf(feature) === placeOf(record) && placementOf(feature, layer.recordType) === placement
  )))]
}
