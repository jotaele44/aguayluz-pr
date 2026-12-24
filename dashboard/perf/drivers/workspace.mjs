// Common registry map in the unfinished Claude pilot and its continuation.
// No old per-page controls, candidate-only drivers or guessed thresholds.
export const WORKSPACE_MEASURES = Object.freeze([
  'cold_start', 'offline_cold_start', 'map_init', 'sources_at_start', 'layers_at_start',
  'cpu_idle', 'pan_zoom.median', 'pan_zoom.p95', 'cpu_pan',
])
export default {
  name: 'registry workspace (common readiness)',
  // The default overview sources genuinely render these layers in both trees.
  // Do not require optional drought data or an outline hidden by raster tiles.
  routes: { map: { path: '/map', drawn: ['power_assets-cluster', 'water_monitoring_sites-cluster', 'service_events-dot'] } },
  measures: {},
}
