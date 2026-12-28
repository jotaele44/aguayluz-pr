import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { latest, normalizePropertyExpression, validateStyleMin } from '@maplibre/maplibre-gl-style-spec'
import { describe, expect, it, vi } from 'vitest'
import { LOCAL_ORDER, SEA, mapStyle, namePoints, opaquePaint, placeNames } from './localBasemap.js'

const municipios = JSON.parse(readFileSync(resolve(process.cwd(), 'public/geo/pr_municipios.geojson'), 'utf8'))

describe('the style the map starts with', () => {
  const style = mapStyle()

  it('is a style the engine accepts', () => {
    expect(validateStyleMin(style)).toEqual([])
  })

  it('asks for nothing outside the app', () => {
    expect(style).not.toHaveProperty('glyphs')
    expect(style).not.toHaveProperty('sprite')
    const addresses = Object.values(style.sources).map((source) => source.data).filter((data) => typeof data === 'string')
    expect(addresses).toEqual([
      `${window.location.origin}/geo/pr_municipios.geojson`, `${window.location.origin}/geo/pr_barrios.geojson`,
    ])
    expect(new Set(Object.values(style.sources).map((source) => source.type))).toEqual(new Set(['geojson']))
  })

  it('finds its files from any page of the app', () => {
    window.history.replaceState(null, '', '/assets/one/two')
    expect(mapStyle().sources['local-municipios'].data).toBe(`${window.location.origin}/geo/pr_municipios.geojson`)
    window.history.replaceState(null, '', '/')
  })

  it('draws sea, land, lines and names, and nothing else', () => {
    expect(style.layers.map((layer) => layer.id)).toEqual(['local-sea', 'local-land', 'local-barrios', 'local-municipios', 'local-names'])
    expect(LOCAL_ORDER).toEqual(style.layers.map((layer) => layer.id))
    expect(style.layers[0].paint['background-color']).toBe(SEA)
  })

  // The design allows no text under 12 px, on the map as elsewhere.
  it('writes no name smaller than 12 px', () => {
    const sizes = style.layers.filter((layer) => layer.type === 'symbol').map((layer) => [layer.id, layer.layout['text-size']])
    expect(sizes).toEqual([['local-names', 12]])
  })

  it('never calls an administrative boundary a coast', () => {
    expect(JSON.stringify(style)).not.toMatch(/coast|costa|shore/i)
  })
})

describe('municipio names', () => {
  const inside = ([x, y], rings) => rings.reduce((sum, ring) => sum + ring.slice(1).filter(([x1, y1], index) => {
    const [x0, y0] = ring[index]
    return (y0 > y) !== (y1 > y) && x < x0 + ((y - y0) / (y1 - y0)) * (x1 - x0)
  }).length, 0) % 2 === 1

  it('stand once each, on the largest piece of land of their municipio', () => {
    const { features } = namePoints(municipios)
    expect(features.map(({ properties }) => properties.name)).toEqual(municipios.features.map(({ properties }) => properties.name))
    const size = ([ring]) => Math.abs(ring.slice(1).reduce((sum, [x, y], index) => sum + ring[index][0] * y - x * ring[index][1], 0))
    municipios.features.forEach(({ geometry: { type, coordinates } }, index) => {
      const [largest] = (type === 'Polygon' ? [coordinates] : [...coordinates]).sort((a, b) => size(b) - size(a))
      expect(inside(features[index].geometry.coordinates, largest)).toBe(true)
    })
  })

  it('are written as the name of the municipio, not as its census code', () => {
    const { layout } = mapStyle().layers.find(({ id }) => id === 'local-names')
    const text = normalizePropertyExpression(layout['text-field'], 'text-field', latest.layout_symbol['text-field'])
    for (const point of namePoints(municipios).features) expect(String(text.evaluate({ zoom: 10 }, point))).toBe(point.properties.name)
  })

  it('stay out of a hole and in the wide part of a shape', () => {
    const square = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]
    const shape = (rings) => ({ features: [{ properties: { name: 'A' }, geometry: { type: 'Polygon', coordinates: rings } }] })
    const [withHole] = namePoints(shape([square(0, 0, 10, 10), square(2, 0.5, 9, 9.5)])).features
    expect(withHole).toMatchObject({ properties: { name: 'A', name_width: 2 }, geometry: { coordinates: [1, 5] } })
    // An L: a tall narrow arm, a wide low foot.
    const [foot] = namePoints(shape([[[0, 0], [10, 0], [10, 4], [1, 4], [1, 10], [0, 10], [0, 0]]])).features
    expect(foot.geometry.coordinates[1]).toBeLessThan(4)
    expect(foot.properties.name_width).toBe(10)
  })

  it('are left out where a shape has no width', () => {
    const flat = { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [0, 0]]] }
    expect(namePoints({ features: [{ properties: { name: 'A' }, geometry: flat }] }).features).toEqual([])
  })

  it('are placed from the data the engine has read', async () => {
    const setData = vi.fn()
    const sources = { 'local-municipios': { getData: async () => municipios }, 'local-names': { setData } }
    await placeNames({ getSource: (id) => sources[id] })
    expect(setData).toHaveBeenCalledWith(namePoints(municipios))
  })

  it('are left out, without an error, on a map that has gone', async () => {
    await expect(placeNames({ getSource: () => undefined })).resolves.toBeUndefined()
    const goneMeanwhile = { getSource: (id) => (id === 'local-municipios' ? { getData: async () => municipios } : undefined) }
    await expect(placeNames(goneMeanwhile)).resolves.toBeUndefined()
  })
})

describe('opaquePaint', () => {
  const osm = { 'raster-opacity': 0.74, 'raster-saturation': -0.72, 'raster-contrast': -0.15, 'raster-brightness-max': 0.68 }
  const satellite = { 'raster-opacity': 0.9 }

  it('covers what is below and keeps every other setting', () => {
    expect(opaquePaint(osm)).toEqual({
      'raster-opacity': 1, 'raster-saturation': -0.72, 'raster-contrast': -0.15,
      'raster-brightness-min': 0.0105, 'raster-brightness-max': 0.5137,
    })
    expect(opaquePaint({ 'raster-saturation': 0.2 })).toEqual({ 'raster-saturation': 0.2 })
    expect(opaquePaint()).toEqual({})
  })

  it('looks as the see-through tiles did over the empty dark ground, to 4 of 255 steps', () => {
    // The last step of the engine's raster shader, for one colour channel after saturation and contrast.
    const drawn = (paint, value, below) => {
      const { 'raster-opacity': opacity = 1, 'raster-brightness-min': min = 0, 'raster-brightness-max': max = 1 } = paint
      return opacity * (min + (max - min) * value) + (1 - opacity) * below
    }
    for (const paint of [osm, satellite]) {
      for (const below of [2, 6, 23].map((channel) => channel / 255)) {
        for (let value = 0; value <= 1; value += 0.05) {
          expect(Math.abs(drawn(opaquePaint(paint), value, 1) - drawn(paint, value, below)) * 255).toBeLessThanOrEqual(4)
        }
      }
    }
  })
})
