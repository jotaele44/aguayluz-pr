// For tests only: small records for the layers of the map. All of them lie at latitude 10.
export const point = (lng, properties) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lng, 10] }, properties })
export const asset = (id, lng, more) => point(lng, { asset_id: id, asset_type: 'power', ...more })
export const event = (id, lng, more) => (
  point(lng, { event_id: id, event_type: 'service_interruption', affected_area: 'Barrio Playa', evidence_tier: 'T2', ...more })
)
export const alert = (id, lng) => point(lng, { alert_id: id, source_title: `Alert ${id}`, module_id: 'sdwis' })
export const gauge = (id, lng, assetId = null) => (
  point(lng, { lid: id, name: `Gauge ${id}`, flood_category: 'action', asset_id: assetId })
)
export const municipio = () => ({
  type: 'Feature', properties: { geoid: '72113', name: 'Ponce' },
  geometry: { type: 'Polygon', coordinates: [[[0, 0], [40, 0], [40, 40], [0, 40], [0, 0]]] },
})
/** What the engine shows in the place of several points: for `map.bubbles`. */
export const bubble = (layerId, lng) => ({ source: `src-${layerId}`, ...point(lng, { cluster: true, cluster_id: 7, point_count: 12 }) })
