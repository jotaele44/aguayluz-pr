// The views before and after this one. The map viewer that the repositories share has such a list, but it keeps only a
// centre and a zoom of each view, and Home takes tilt and turn away: going back would end in another view.
import { cameraOf } from './camera.js'

const LIMIT = 50
// Closer than this is the same place, as in the shared viewer.
const isSamePlace = (a, b) => Math.abs(a.zoom - b.zoom) < 0.01 && a.center.every((degrees, axis) => Math.abs(degrees - b.center[axis]) < 1e-6)

/**
 * `onChange({ back, forward, canBack, canForward })` hears at once, and when a step becomes possible or ends to be.
 * Returns a function that ends the list.
 */
export function createViewHistory(map, onChange) {
  let views = [cameraOf(map)]
  let index = 0
  let isReturning = false
  let told = null

  const tell = () => {
    const [canBack, canForward] = [index > 0, index < views.length - 1]
    if (told?.canBack === canBack && told.canForward === canForward) return
    told = { back, forward, canBack, canForward }
    onChange(told)
  }
  const onRest = () => {
    const view = cameraOf(map)
    const wasReturning = isReturning
    isReturning = false
    // Tilting or turning in place makes no new view, but it is how this one is found again.
    if (isSamePlace(view, views[index])) views[index] = view
    // Somebody took hold of the map on its way back, which is no place to return to.
    else if (!wasReturning) {
      views = [...views.slice(0, index + 1), view].slice(-LIMIT)
      index = views.length - 1
    }
    tell()
  }
  const step = (by) => () => {
    // A move that is still going on ends here, and its view belongs before the one to go to.
    map.stop()
    if (!views[index + by]) return
    index += by
    isReturning = true
    tell()
    map.flyTo({ ...views[index], speed: 1.4 })
  }
  const back = step(-1)
  const forward = step(1)

  map.on('moveend', onRest)
  tell()
  return () => map.off('moveend', onRest)
}
