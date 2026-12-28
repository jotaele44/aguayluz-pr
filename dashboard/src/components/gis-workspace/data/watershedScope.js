// The API counts permitted source records using the same static registry definitions
// as the renderer. Verify both every returned class and its per-layer denominator.
import { REGISTRY, classesFor } from '../registry'
import { listClasses, WATERSHED_CLASS_LAYERS, WATERSHED_CLASSES_VERSION } from '../registry/classes'

export function verifiedClassBuckets(inside, version) {
  if (!inside || version !== WATERSHED_CLASSES_VERSION || inside.class_status !== 'ready' ||
      !inside.class_counts || !Array.isArray(inside.records) || inside.records.length !== inside.count) return null
  const buckets = new Map()
  for (const row of inside.records) {
    const layer = REGISTRY.layerById[row.layer_id]
    if (!layer || !Object.hasOwn(WATERSHED_CLASS_LAYERS, row.layer_id)) return null
    const classes = classesFor(layer)
    const id = classes?.classOf(row.class_input)
    const item = listClasses(classes).find((entry) => entry.id === id)
    if (!item || id !== row.class_id) return null
    const key = layer.id + ':' + id
    const bucket = buckets.get(key) ?? { key, layer, item, count: 0 }
    bucket.count++
    buckets.set(key, bucket)
  }
  const expected = new Map()
  for (const [layer, values] of Object.entries(inside.class_counts)) {
    if (!values || typeof values !== 'object' || !Object.hasOwn(WATERSHED_CLASS_LAYERS, layer)) return null
    for (const [id, count] of Object.entries(values)) {
      if (!Number.isSafeInteger(count) || count <= 0) return null
      expected.set(layer + ':' + id, count)
    }
  }
  if (buckets.size !== expected.size || [...buckets].some(([key, bucket]) => expected.get(key) !== bucket.count)) return null
  return [...buckets.values()]
}
