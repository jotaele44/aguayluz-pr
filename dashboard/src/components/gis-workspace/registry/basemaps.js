// What lies under the layers. The outlines of municipios and barrios are bundled and always there, at the very bottom;
// a basemap from the network covers them once its tiles arrive. Choosing `local` asks the network for nothing.

const raster = ({ id, tiles, maxzoom, network, paint }) => ({
  id,
  titleKey: `basemap.${id}`,
  network,
  source: { type: 'raster', tiles: [tiles], tileSize: 256, attribution: network.attribution, ...(maxzoom && { maxzoom }) },
  paint,
})

export const DEFAULT_BASEMAP = 'osm'

export const BASEMAPS = [
  raster({
    id: 'osm',
    tiles: 'https://a.tile.openstreetmap.org/{z}/{x}/{y}.png',
    // OpenStreetMap has no closer tiles. Closer in, the map enlarges these instead of asking for pictures that do not
    // exist, which would leave the ground of the local basemap.
    maxzoom: 19,
    network: {
      host: 'a.tile.openstreetmap.org',
      attribution: '© OpenStreetMap contributors',
      termsUrl: 'https://www.openstreetmap.org/copyright',
    },
    paint: { 'raster-opacity': 0.74, 'raster-saturation': -0.72, 'raster-contrast': -0.15, 'raster-brightness-max': 0.68 },
  }),
  raster({
    id: 'satellite',
    tiles: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    network: { host: 'server.arcgisonline.com', attribution: '© Esri World Imagery', termsUrl: null },
    paint: { 'raster-opacity': 0.9 },
  }),
  { id: 'local', titleKey: 'basemap.local', network: null, source: null, paint: null },
]
