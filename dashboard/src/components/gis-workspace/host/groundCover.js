// Nobody sees the ground of the map under loaded tiles, but it takes a fifth of the time of each picture and several
// megabytes. So it is drawn only while a tile may be missing: until the first ones are there, after one has failed,
// and where the map has stopped before its tiles came. While the map moves on from a place that was covered, an edge
// that has no tiles yet shows the sea.
import { GROUND } from './localBasemap.js'

// Tiles that are only a moment late should not make the ground flash up at every stop.
const WAIT_MS = 250

export function createGroundCover(map) {
  let source = null // the source of the tiles that cover the ground
  let hasFailed = false // one of its tiles; whether that tile is still in view, the engine does not say
  let isShown = true
  let timer = null

  function show(on) {
    clearTimeout(timer)
    // The style is missing while the graphics context is lost.
    if (on === isShown || !map.getLayer(GROUND[0].id)) return
    isShown = on
    for (const { id } of GROUND) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none')
  }

  function fail() {
    hasFailed = true
    show(true)
  }

  const listeners = {
    error: ({ sourceId, tile }) => { if (tile && sourceId === source) fail() },
    // A tile that does not exist (404) is no error for the engine: it reports it like data.
    sourcedata: ({ sourceId, tile }) => { if (sourceId === source && tile?.state === 'errored') fail() },
    // At rest every tile in view has arrived or failed.
    idle: () => { if (source && !hasFailed) show(false) },
    movestart: () => clearTimeout(timer),
    moveend() {
      clearTimeout(timer)
      if (isShown) return
      timer = setTimeout(() => { if (map.getSource(source) && !map.isSourceLoaded(source)) show(true) }, WAIT_MS)
    },
    // The style was built again after a lost graphics context, and its tiles are on their way once more.
    'style.load': () => show(true),
  }
  for (const [type, listener] of Object.entries(listeners)) map.on(type, listener)

  return {
    /** `next`: the source of the network basemap that is on the map, or null when there is none. */
    use(next) {
      if (next === source) return
      source = next
      hasFailed = false
      show(true)
    },
    destroy() {
      show(true)
      clearTimeout(timer)
      for (const [type, listener] of Object.entries(listeners)) map.off(type, listener)
    },
  }
}
