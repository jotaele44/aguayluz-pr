// What the pointer finds on the map, told as records of the workspace. A pin that shows a number stands for all of its
// alerts, two layers can draw the same municipio, and a shape can lie in several tiles: each record counts once.
import { featuresAt } from '../../pin-info'
import { sameSelection, selectionOf } from '../state/selection.js'
import { REGISTRY } from '../registry/index.js'

/** The kinds of things there are to find, in the order that decides a click: the smallest target comes first. */
export const PICK_ORDER = ['pin', 'bubble', 'line', 'area', 'municipio']

/** `map`: the engine's map. `runtime`: its layer runtime. `shapeRecordsOf(layerId)`: `shape_records` of the manifest. */
export function createPointing({ map, runtime, shapeRecordsOf }) {
  /** The map's own copies of what one kind has at a point, topmost first. */
  const find = (kind, point) => featuresAt(map, point, runtime.pickLayers(kind))

  /**
   * The records behind those copies. A hit is a selection for the store (`selectionOf`) with its `kind` and the whole
   * record as `properties`.
   */
  function hitsOf(kind, found, lngLat) {
    const hits = []
    for (const feature of found) {
      const layer = runtime.layerOf(feature)
      for (const record of layer ? runtime.recordsOf(feature) : []) {
        const selection = selectionOf(layer, record, { lngLat, shapeRecords: shapeRecordsOf(layer.id) })
        if (!hits.some((hit) => sameSelection(hit, selection))) hits.push({ ...selection, kind, properties: record.properties })
      }
    }
    return hits
  }

  return {
    find,
    hitsOf,
    /** The registered transparent fill belongs only to this explicit tool. */
    watershedsAt(point) {
      const pickLayer = REGISTRY.tools.find(({ id }) => id === 'watershed')?.pickLayer
      if (!pickLayer) return []
      return [...new Set(featuresAt(map, point, [pickLayer])
        .filter(({ properties }) => properties?.level === 'huc10' && /^HUC10:\d{10}$/.test(properties.id))
        .map(({ properties }) => properties.id))].sort()
    },
    /** What a click on a point is about, `{ kind, found }`, or null. */
    targetAt(point) {
      for (const kind of PICK_ORDER) {
        const found = find(kind, point)
        if (found.length) return { kind, found }
      }
      return null
    },
    /** Every record at a point, `[x, y]` in px, smallest target first. A bubble is no record. */
    pickAt(point) {
      const { lng, lat } = map.unproject(point)
      return PICK_ORDER.filter((kind) => kind !== 'bubble').flatMap((kind) => hitsOf(kind, find(kind, point), [lng, lat]))
    },
  }
}
