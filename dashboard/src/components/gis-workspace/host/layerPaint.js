// What the runtime adds to the paint of the registry: the opacity of the layer, and the dimming around a selected
// class. Pure.

// Hillshade is missing on purpose: the engine has no opacity for it, so the registry does not offer one.
const OPACITIES = {
  circle: ['circle-opacity', 'circle-stroke-opacity'],
  fill: ['fill-opacity'],
  line: ['line-opacity'],
  symbol: ['text-opacity', 'icon-opacity'],
  raster: ['raster-opacity'],
}

const round = (value) => Number(value.toFixed(4))

// Where a curve has its input and its first output; from there on every second entry is an output.
const CURVES = { step: { input: 1, output: 2 }, interpolate: { input: 2, output: 4 } }

function times(value, factor) {
  if (typeof value === 'number' && typeof factor === 'number') return round(value * factor)
  const curve = Array.isArray(value) && CURVES[value[0]]
  // The engine reads the zoom only in the outermost curve, so a curve over the zoom is multiplied inside.
  if (curve && value[curve.input][0] === 'zoom') {
    return value.map((entry, index) => (
      index >= curve.output && (index - curve.output) % 2 === 0 ? times(entry, factor) : entry
    ))
  }
  return ['*', value, factor]
}

/**
 * The paint of a style layer at the opacity of its layer. While a class is selected (`dimming`), every feature
 * outside it, marked `dimmed` by drawnFeatures.js, is drawn at a quarter of that.
 */
export function withOpacity({ type, paint = {} }, opacity, dimming = false) {
  if (opacity === 1 && !dimming) return paint
  const factor = dimming ? ['case', ['==', ['get', 'dimmed'], true], round(opacity / 4), opacity] : opacity
  const faded = (OPACITIES[type] ?? []).map((name) => [name, times(paint[name] ?? 1, factor)])
  return { ...paint, ...Object.fromEntries(faded) }
}
