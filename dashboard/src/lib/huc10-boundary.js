// Marks for the hydro inventory's full-resolution HUC10 boundary check
// (src/aguayluz/hydro_watershed.py, data/hydro/huc10_boundary_check.json). Shared by the
// river-rise links on NWS Hydromet and the linked intakes and plants on an alert's page, so
// both word a verdict the same way.

// Every state but AGREES: AGREES is clear of every other HUC10 and carries no mark.
export const BOUNDARY_MARK = {
  AGREES_NEAR_BOUNDARY: 'near a HUC10 boundary',
  DIFFERS_SETTLED: 'the full-resolution WBD places it in another HUC10',
  DIFFERS_UNRESOLVED: 'HUC10 placement unresolved',
  ON_SHARED_EDGE: 'on a HUC10 boundary',
  FULL_ONLY: 'placed only by the full-resolution WBD',
  SIMPLIFIED_ONLY: 'placed only by the simplified polygons',
  OUTSIDE_BOTH: 'outside every HUC10',
  NOT_CHECKED: 'not checked against the current inventory',
}

// One line on a placement that is not clear of every other HUC10; null when it is (or when
// there is no verdict).
export function boundaryMark(boundary) {
  if (!boundary || boundary.state === 'AGREES') return null
  const parts = [BOUNDARY_MARK[boundary.state] ?? String(boundary.state || 'unknown').replaceAll('_', ' ').toLowerCase()]
  if (boundary.distance_m != null) parts.push(`${boundary.distance_m} m from HUC10 ${boundary.nearest_other_huc10}`)
  if (boundary.state !== 'NOT_CHECKED') {
    parts.push(boundary.accuracy_m != null ? `position ±${boundary.accuracy_m} m`
      : boundary.accuracy_code ? `USGS accuracy code ${boundary.accuracy_code}` : 'position accuracy not published')
  }
  return parts.join(' · ')
}
