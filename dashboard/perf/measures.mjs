// What is measured. README.md gives the start and stop event of each one; a test
// keeps the two lists equal.
//
// Lower is better for all of them. `allowance` is how far the candidate may lie above
// the base, in the measure's own unit, when 20 % would be too little to mean anything:
// one display frame. What is counted per frame has none: a whole frame more on each
// frame can be half the frame rate.

const FRAME_MS = 17

const time = (id) => ({ id, unit: 'ms', allowance: FRAME_MS })
const plain = (unit) => (id) => ({ id, unit, allowance: 0 })
const frames = plain('ms/frame')
const megabytes = plain('MB')
const count = plain('count')

// These exist only in the new interface, so they are judged against a limit instead
// of the base. No limit has been set yet.
const candidateOnly = (id) => ({ id, unit: 'ms', candidateOnly: true, limit: null })

export const MEASURES = [
  time('cold_start'),
  time('offline_cold_start'),
  time('map_init'),
  time('layer_activation.barrios'),
  time('layer_activation.gauges'),
  time('layer_activation.alerts'),
  time('raster_tiles'),
  frames('pan_zoom.median'),
  frames('pan_zoom.p95'),
  time('selection.record'),
  time('selection.highlight'),
  time('filter'),
  megabytes('heap'),
  megabytes('renderer_memory'),
  { id: 'cpu_idle', unit: 'CPU s', allowance: FRAME_MS / 1000 },
  plain('CPU ms/frame')('cpu_pan'),
  count('sources_at_start'),
  count('layers_at_start'),
  time('large_vector_layer'),
  candidateOnly('mode_switch'),
  candidateOnly('time_step'),
  candidateOnly('panel_resize'),
]

// `layer_activation` stands for its three rows, `layer_activation.alerts` for one.
export function selectMeasures(only) {
  if (!only?.length) return MEASURES
  const matches = (name) => MEASURES.filter(({ id }) => id === name || id.startsWith(`${name}.`))
  const unknown = only.filter((name) => matches(name).length === 0)
  if (unknown.length) {
    throw new Error(`unknown measure: ${unknown.join(', ')}. Known: ${MEASURES.map(({ id }) => id).join(', ')}`)
  }
  const wanted = new Set(only.flatMap(matches))
  return MEASURES.filter((measure) => wanted.has(measure))
}
