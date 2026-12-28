// Where a service event is drawn. Hardly any event says where it happened, so most of them are drawn at the asset they
// are linked to, or else at the middle of the assets of their municipio. `coordinate_source` says which it is, and the
// map draws a point that only stands in for the real place as a ring (`placementOf` in classify.js).

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value)
const pointOf = (feature) => {
  const [lon, lat] = feature?.geometry?.coordinates ?? []
  return isNumber(lon) && isNumber(lat) ? [lon, lat] : null
}

function middleOf(points) {
  const sum = points.reduce(([x, y], [lon, lat]) => [x + lon, y + lat], [0, 0])
  return points.length ? sum.map((total) => total / points.length) : null
}

// Looks a municipio's middle up once: many events name the same one.
function placesOf(assetFeatures) {
  const byAsset = new Map()
  const byMunicipio = new Map()
  for (const feature of assetFeatures) {
    const point = pointOf(feature)
    if (!point) continue
    const { asset_id: id, municipality } = feature.properties
    byAsset.set(id, point)
    if (!municipality) continue
    if (byMunicipio.has(municipality)) byMunicipio.get(municipality).push(point)
    else byMunicipio.set(municipality, [point])
  }
  const middles = new Map()
  return {
    asset: (id) => byAsset.get(id),
    municipio(name) {
      if (!middles.has(name)) middles.set(name, middleOf(byMunicipio.get(name) ?? []))
      return middles.get(name)
    },
  }
}

function placeOf(event, places) {
  // Null is no coordinate: read as a number it would be 0, a point in the sea off Africa.
  if (isNumber(event.lat) && isNumber(event.lon)) return ['direct_event_coordinates', [event.lon, event.lat]]
  const linked = (event.linked_asset_ids ?? []).map(places.asset).find(Boolean)
  if (linked) return ['linked_asset', linked]
  const middle = event.municipality ? places.municipio(event.municipality) : null
  return middle ? ['municipality_asset_average', middle] : [null, null]
}

/**
 * Every event as a feature that carries the whole record, in the order given. `coordinate_source`, `coord_confidence`
 * ('exact' or 'approximate') and `derived` say how its point was found; an event without any place has
 * `geometry: null`.
 */
export function placeEvents(events, assetFeatures) {
  const places = placesOf(assetFeatures)
  return events.map((event) => {
    const [source, coordinates] = placeOf(event, places)
    const isOwn = source === 'direct_event_coordinates'
    return {
      type: 'Feature',
      geometry: coordinates && { type: 'Point', coordinates },
      properties: {
        ...event,
        coordinate_source: source,
        coord_confidence: source && (isOwn ? 'exact' : 'approximate'),
        derived: !isOwn,
      },
    }
  })
}

/** The events that can be drawn, as a feature collection. */
export function eventFeatureCollection(events, assetFeatures) {
  return { type: 'FeatureCollection', features: placeEvents(events ?? [], assetFeatures).filter(({ geometry }) => geometry) }
}
