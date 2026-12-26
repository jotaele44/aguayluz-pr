import { beforeEach, describe, expect, it, vi } from 'vitest'

const print = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('../../../lib/gis/printMap.js', async (original) => ({ ...(await original()), printMap: print }))

import { attributionOf, printView } from './printView.js'

const layer = (source, visibility) => ({ id: `${source}-layer`, source, ...(visibility && { layout: { visibility } }) })
const map = {
  getStyle: () => ({
    sources: {
      osm: { type: 'raster', attribution: '<a href="https://example.org">© OpenStreetMap contributors</a>' },
      again: { type: 'raster', attribution: '© OpenStreetMap contributors' },
      satellite: { type: 'raster', attribution: '© Esri' },
      unused: { type: 'raster', attribution: '© Nobody' },
      own: { type: 'geojson' },
    },
    layers: [layer('osm'), layer('again', 'visible'), layer('satellite', 'none'), layer('own'), { id: 'background' }],
  }),
  getBounds: () => ({ getWest: () => -67.3, getSouth: () => 17.9, getEast: () => -65.2, getNorth: () => 18.6 }),
  getCenter: () => ({ lng: -66.4, lat: 18.2 }),
  getZoom: () => 8.256,
  getBearing: () => 12.4,
  getPitch: () => 0,
}

describe('the printed map', () => {
  beforeEach(() => print.mockClear())

  it('credits the sources that are drawn, each once and as plain text', () => {
    expect(attributionOf(map)).toBe('© OpenStreetMap contributors')
  })

  it('has a file beside it that says what the picture shows', async () => {
    await printView(map, [{ id: 'power_assets', opacity: 0.5 }, { id: 'municipios', opacity: 1 }])
    const [[printed, sidecar]] = print.mock.calls
    expect(printed).toBe(map)
    expect(sidecar).toMatchObject({
      producer_repo: 'aguayluz-pr', bbox: [-67.3, 17.9, -65.2, 18.6], center: [-66.4, 18.2], zoom: 8.26, bearing: 12, pitch: 0,
      layers: [{ layer_id: 'power_assets', opacity: 0.5 }, { layer_id: 'municipios', opacity: 1 }],
      attribution: '© OpenStreetMap contributors',
    })
  })

  it('fails aloud when the picture cannot be made', async () => {
    print.mockRejectedValueOnce(new Error('canvas export failed'))
    await expect(printView(map, [])).rejects.toThrow('canvas export failed')
  })
})
