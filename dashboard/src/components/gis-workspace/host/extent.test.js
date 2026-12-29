import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HOME_EXTENT, MIN_ZOOM } from './extent.js'

const readGeo = (name) => JSON.parse(readFileSync(resolve(process.cwd(), '../data/geo', name), 'utf8')).features
const shapes = [
  ...readGeo('pr_municipios.geojson'),
  ...readGeo('pr_watersheds.geojson').filter((feature) => feature.properties.level === 'huc10'),
]
const points = shapes.flatMap((feature) => feature.geometry.coordinates.flat(feature.geometry.type === 'Polygon' ? 1 : 2))
const lons = points.map(([lon]) => lon)
const lats = points.map(([, lat]) => lat)
const least = (values) => values.reduce((a, b) => Math.min(a, b))
const most = (values) => values.reduce((a, b) => Math.max(a, b))

describe('home extent', () => {
  it('is the box around the municipio and HUC10 shapes, to three decimals', () => {
    expect(shapes.length).toBeGreaterThan(100)
    expect(HOME_EXTENT).toEqual([least(lons), least(lats), most(lons), most(lats)].map((value) => Number(value.toFixed(3))))
  })

  it('needs the watersheds: the municipio file has no Monito and stops short of the water around the islands', () => {
    const municipios = readGeo('pr_municipios.geojson')
      .flatMap((feature) => feature.geometry.coordinates.flat(feature.geometry.type === 'Polygon' ? 1 : 2))
    expect(least(municipios.map(([lon]) => lon))).toBeGreaterThan(HOME_EXTENT[0] + 0.05)
  })
})

describe('smallest zoom', () => {
  // Web Mercator: the world is 512 px wide at zoom 0, and as high as it is wide between the map's limits of latitude.
  const mercator = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)
  const [west, south, east, north] = HOME_EXTENT

  it('shows the whole extent in the smallest area the room rule leaves', () => {
    const scale = 512 * 2 ** MIN_ZOOM
    expect(((east - west) / 360) * scale).toBeLessThan(300)
    expect((mercator(north) - mercator(south)) * scale).toBeLessThan(200)
  })
})
