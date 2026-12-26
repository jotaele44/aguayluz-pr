import { latest, normalizePropertyExpression, validateStyleMin } from '@maplibre/maplibre-gl-style-spec'
import { describe, expect, it } from 'vitest'
import { REGISTRY } from '../registry/index.js'
import { withOpacity } from './layerPaint.js'

/** What the engine makes of one paint property for one feature. */
function drawn(type, paint, name, properties = {}, zoom = 12) {
  const spec = latest[`paint_${type}`][name]
  return normalizePropertyExpression(paint[name] ?? spec.default, name, spec).evaluate({ zoom }, { type: 'Point', properties })
}

const OPACITY = /opacity$/

describe('withOpacity', () => {
  it('leaves the paint as it is when there is nothing to change', () => {
    const paint = { 'fill-opacity': 0.4 }
    expect(withOpacity({ type: 'fill', paint }, 1)).toBe(paint)
  })

  it('multiplies numbers, and counts a missing opacity as 1', () => {
    expect(withOpacity({ type: 'circle', paint: { 'circle-color': '#fff', 'circle-opacity': 0.9 } }, 0.3))
      .toEqual({ 'circle-color': '#fff', 'circle-opacity': 0.27, 'circle-stroke-opacity': 0.3 })
    expect(withOpacity({ type: 'raster', paint: { 'raster-opacity': 0.7 } }, 0.5)).toEqual({ 'raster-opacity': 0.35 })
    expect(withOpacity({ type: 'line' }, 0)).toEqual({ 'line-opacity': 0 })
  })

  it('multiplies a curve over the zoom inside the curve, where the engine allows it', () => {
    const curve = ['interpolate', ['linear'], ['zoom'], 8, 0.2, 12, ['case', ['has', 'big'], 1, 0.6]]
    const stairs = ['step', ['zoom'], 0, 9, 0.8]
    for (const [type, name, value] of [['line', 'line-opacity', curve], ['fill', 'fill-opacity', stairs]]) {
      for (const dimming of [false, true]) {
        const paint = withOpacity({ type, paint: { [name]: value } }, 0.5, dimming)
        for (const zoom of [7, 8.5, 9, 11, 14]) {
          for (const properties of [{}, { big: true }]) {
            expect(drawn(type, paint, name, properties, zoom)).toBeCloseTo(drawn(type, { [name]: value }, name, properties, zoom) * 0.5, 6)
          }
        }
      }
    }
  })

  it('draws what is outside the selected class at a quarter', () => {
    const paint = withOpacity({ type: 'circle', paint: { 'circle-opacity': 0.8 } }, 0.5, true)
    expect(drawn('circle', paint, 'circle-opacity', {})).toBeCloseTo(0.4, 6)
    expect(drawn('circle', paint, 'circle-opacity', { dimmed: true })).toBeCloseTo(0.1, 6)
    expect(drawn('circle', paint, 'circle-stroke-opacity', { dimmed: true })).toBeCloseTo(0.125, 6)
    const full = withOpacity({ type: 'line' }, 1, true)
    expect(drawn('line', full, 'line-opacity', {})).toBe(1)
    expect(drawn('line', full, 'line-opacity', { dimmed: true })).toBe(0.25)
  })

  // Every style layer of the registry, so that no paint can be added whose opacity the engine would refuse.
  it.each(REGISTRY.layers.map((layer) => [layer.id, layer]))('gives the engine a valid paint for %s at half opacity', (_, layer) => {
    const sources = { data: layer.source?.(0) ?? { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } }
    for (const subject of layer.subjects ? Object.keys(layer.subjects) : [undefined]) {
      for (const { id, band: _band, pick: _pick, ...part } of layer.style({ style: {}, subject, opacity: 1 })) {
        for (const dimming of [false, true]) {
          const paint = withOpacity(part, 0.5, dimming && !layer.source)
          expect(validateStyleMin({ version: 8, sources, layers: [{ id, ...part, paint, source: 'data' }] })).toEqual([])
          for (const name of Object.keys(paint).filter((key) => OPACITY.test(key))) {
            const properties = { subject, placement: 'stand_in' }
            expect(drawn(part.type, paint, name, properties)).toBeCloseTo(drawn(part.type, part.paint, name, properties) * 0.5, 4)
          }
        }
      }
    }
  })
})
