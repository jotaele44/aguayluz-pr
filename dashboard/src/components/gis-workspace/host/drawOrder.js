// Which style layer lies above which. Pure: the runtime asks the engine for the order it has, asks here for the
// moves, and makes them.

/** Bottom to top. A layer may be put anywhere inside its band, never into another one. */
export const BANDS = ['basemap', 'context', 'areas', 'lines', 'points', 'labels', 'overlay']

/** Every id from bottom to top. `parts` are `{ id, band }` in draw order. */
export const stackOrder = (parts) => (
  BANDS.flatMap((band) => parts.filter((part) => part.band === band).map(({ id }) => id))
)

// What others have put on the map (the spatial tools) stays above all of ours.
const aboveAll = (current, ours) => current[current.findLastIndex((id) => ours.includes(id)) + 1]

/**
 * The id that `id` has to be added below, or undefined for the top. `order`: all of our ids, `current`: every id on
 * the map, both from bottom to top.
 */
export function idAbove(order, id, current) {
  return order.slice(order.indexOf(id) + 1).find((other) => current.includes(other)) ?? aboveAll(current, order)
}

// Members of the longest run that is already in the right order.
function longestRun(ranks) {
  const length = []
  const previous = []
  let end = -1
  ranks.forEach((rank, index) => {
    length[index] = 1
    previous[index] = -1
    for (let before = 0; before < index; before += 1) {
      if (ranks[before] < rank && length[before] >= length[index]) {
        length[index] = length[before] + 1
        previous[index] = before
      }
    }
    if (end < 0 || length[index] > length[end]) end = index
  })
  const run = new Set()
  for (; end >= 0; end = previous[end]) run.add(ranks[end])
  return run
}

/**
 * The fewest `moveLayer(id, before)` calls that bring `current` into the `wanted` order, to be made in this order.
 * Ids that are in only one of the two lists are left out: they are not on the map yet, or not ours.
 */
export function movesTo(current, wanted) {
  const present = new Set(current)
  const target = wanted.filter((id) => present.has(id))
  const rank = new Map(target.map((id, index) => [id, index]))
  const staying = longestRun(current.filter((id) => rank.has(id)).map((id) => rank.get(id)))
  // From the top down, so the layer that each one goes below is already in its place.
  return target
    .map((id, index) => ({ id, before: target[index + 1] ?? aboveAll(current, target) }))
    .filter((_, index) => !staying.has(index))
    .reverse()
}
