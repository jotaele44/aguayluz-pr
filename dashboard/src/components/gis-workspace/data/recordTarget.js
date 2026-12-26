// Where a record opens in full.

/**
 * `{ type: 'asset', id }`, `{ type: 'page', path }`, or null for a record without a place of its own: that one is shown
 * whole beside the map. A river gauge opens the asset it is linked to.
 */
export function recordTarget(recordType, properties) {
  switch (recordType) {
    case 'asset':
      return { type: 'asset', id: properties.asset_id }
    case 'gauge':
      return properties.asset_id ? { type: 'asset', id: properties.asset_id } : null
    case 'alert':
      return { type: 'page', path: `/alerts/${encodeURIComponent(properties.alert_id)}` }
    case 'municipio':
      return { type: 'page', path: `/municipios/${encodeURIComponent(properties.name)}` }
    default:
      return null
  }
}
