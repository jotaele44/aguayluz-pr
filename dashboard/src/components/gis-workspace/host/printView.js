// The printed map: a picture of what is on screen and a file beside it that says what it shows.
import { buildPrintSidecar, plainTextAttribution, printMap } from '../../../lib/gis/printMap.js'
import { cameraOf } from './camera.js'

/** What has to be credited on the picture: the sources that are drawn, not those that were only read. */
export function attributionOf(map) {
  const { sources, layers } = map.getStyle()
  const drawn = new Set(layers.filter(({ layout }) => layout?.visibility !== 'none').map(({ source }) => source))
  const texts = Object.entries(sources)
    .filter(([id, { attribution }]) => drawn.has(id) && attribution)
    .map(([, { attribution }]) => plainTextAttribution(attribution))
  return [...new Set(texts)].join(' · ')
}

/** Downloads both. `layers`: the settings of the layers that are shown. Rejects when the picture cannot be made. */
export function printView(map, layers) {
  const bounds = map.getBounds()
  return printMap(map, buildPrintSidecar({
    producerRepo: 'aguayluz-pr',
    bbox: [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()],
    ...cameraOf(map),
    layers: Object.fromEntries(layers.map(({ id, opacity }) => [id, opacity])),
    attribution: attributionOf(map),
  }))
}
