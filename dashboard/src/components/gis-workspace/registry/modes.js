// The map modes. A mode is a view of the same map: which layers it shows, how, and what it can and cannot tell. It
// never changes what a layer is: its source, its shapes, its precision, its terms and who may see it stay the layer's.
//
// Listed layers belong to the mode; the ones that are not visible are offered first in the layer manager. Any other
// layer can still be switched on.
import {
  Droplets, LandPlot, Leaf, Map as MapIcon, Mountain, Pickaxe, Shell, TriangleAlert, Waves, Zap,
} from 'lucide-react'
import { DEFAULT_BASEMAP } from './basemaps.js'
import { LAYERS } from './layers.js'

const on = { visible: true }
const off = { visible: false }

// A preset names the layers it shows; every other layer of the mode is hidden, so it always gives the same picture.
function preset(layers, id, shown, settings = {}) {
  return {
    id,
    labelKey: `preset.${id}`,
    layers: Object.fromEntries(Object.entries(layers).map(([layerId, own]) => (
      [layerId, { ...own, ...settings[layerId], visible: shown.includes(layerId) }]
    ))),
  }
}

// The order of the registry, with one layer moved to lie right on top of another.
const raised = (id, above) => LAYERS.map((layer) => layer.id).filter((other) => other !== id)
  .flatMap((other) => (other === above ? [other, id] : [other]))

function mode({ id, icon, layers, order = null, panels, presets = [], caveats }) {
  return {
    id,
    titleKey: `mode.${id}`,
    icon,
    selectable: true,
    layers,
    order,
    basemap: DEFAULT_BASEMAP,
    // Hillshade and 3D terrain are one switch.
    terrain: Boolean(layers.hillshade?.visible),
    panels,
    presets: presets.map((args) => preset(layers, ...args)),
    narrative: {
      titleKey: `mode.${id}`,
      bodyKey: `narrative.${id}`,
      sourceLayerIds: Object.keys(layers).filter((layerId) => layers[layerId].visible),
      caveatKeys: caveats.map((name) => `caveat.${name}`),
    },
  }
}

export const MODES = [
  // What /map has always opened with.
  mode({
    id: 'overview',
    icon: MapIcon,
    layers: {
      municipios: on,
      municipio_status: { ...on, subject: 'drought' },
      power_assets: on,
      water_infrastructure: on,
      water_monitoring_sites: on,
      wastewater_assets: on,
      other_assets: on,
      service_events: on,
      barrios: off,
      hazard_alerts: off,
      other_alerts: off,
      river_gauges: off,
    },
    panels: ['layers', 'inspector'],
    presets: [
      ['assets', ['municipios', 'power_assets', 'water_infrastructure', 'water_monitoring_sites', 'wastewater_assets', 'other_assets']],
      ['event_density', ['municipios', 'municipio_status'], { municipio_status: { subject: 'event_density' } }],
    ],
    caveats: ['unlocated', 'drought_status', 'events_sample', 'stand_in'],
  }),
  mode({
    id: 'hydrology',
    icon: Waves,
    layers: {
      watersheds: on,
      waterbodies: on,
      streams_canals: on,
      river_gauges: on,
      aquifers: off,
      wetlands: off,
      ponds_lakes: off,
      wells: off,
      springs: off,
      municipio_status: { ...off, subject: 'rainfall' },
      drought_footprint: off,
    },
    panels: ['layers', 'tools', 'analytics'],
    presets: [
      ['surface_water', ['watersheds', 'waterbodies', 'ponds_lakes', 'streams_canals', 'river_gauges']],
      ['groundwater', ['watersheds', 'aquifers', 'wells', 'springs']],
      ['rain_and_rivers', ['municipio_status', 'streams_canals', 'river_gauges']],
    ],
    caveats: ['mona', 'drought_footprint', 'wells', 'wetland_age'],
  }),
  mode({
    id: 'water_infrastructure',
    icon: Droplets,
    layers: {
      water_infrastructure: on,
      dams: on,
      treatment_plants: on,
      wastewater_plants: on,
      pump_stations: on,
      tanks: on,
      watersheds: on,
      water_monitoring_sites: off,
    },
    // The asset file has a larger dot for the reservoir at many dams; below it the dam could not be seen.
    order: raised('dams', 'water_infrastructure'),
    panels: ['layers', 'analytics'],
    presets: [
      ['drinking_water', ['water_infrastructure', 'dams', 'treatment_plants', 'pump_stations', 'tanks', 'watersheds']],
      ['wastewater', ['wastewater_plants', 'watersheds']],
    ],
    caveats: ['unlocated', 'two_sources'],
  }),
  mode({
    id: 'energy',
    icon: Zap,
    layers: { power_assets: on, municipios: on },
    panels: ['layers', 'tools'],
    caveats: ['few_power', 'proximity'],
  }),
  mode({
    id: 'hazards',
    icon: TriangleAlert,
    layers: {
      hazard_alerts: on,
      river_gauges: on,
      other_alerts: off,
      municipio_status: { ...off, subject: 'rainfall' },
      drought_footprint: off,
      nws_radar: off,
      nws_warnings: off,
    },
    panels: ['timeline', 'layers'],
    presets: [
      ['rain_and_rivers', ['municipio_status', 'river_gauges']],
      ['live_weather', ['hazard_alerts', 'river_gauges', 'nws_radar', 'nws_warnings']],
    ],
    caveats: ['time_window', 'stand_in', 'stack', 'unlocated', 'nws'],
  }),
  mode({
    id: 'biodiversity',
    icon: Leaf,
    layers: { wetlands: on, waterbodies: on, watersheds: on, ponds_lakes: off },
    panels: ['layers', 'analytics'],
    caveats: ['wetlands_only', 'wetland_age'],
  }),
  mode({
    id: 'marine_coastal',
    icon: Shell,
    layers: {
      wetlands: { ...on, filter: { values: { wetland_type: ['Estuarine and Marine Wetland'] } } },
      waterbodies: on,
      nws_warnings: off,
    },
    panels: ['layers', 'analytics'],
    caveats: ['no_open_water', 'wetland_age', 'nws'],
  }),
  mode({
    id: 'geology',
    icon: Pickaxe,
    layers: { aquifers: on, wells: on, springs: on },
    panels: ['layers', 'analytics'],
    caveats: ['caves', 'wells'],
  }),
  mode({
    id: 'terrain',
    icon: Mountain,
    layers: { hillshade: on, watersheds: on, streams_canals: on },
    panels: ['layers'],
    caveats: ['terrain_display', 'terrain_network'],
  }),
  // Listed, so that its absence is explained, and never selectable.
  {
    id: 'land_use',
    titleKey: 'mode.land_use',
    icon: LandPlot,
    selectable: false,
    reasonKey: 'reason.no_land_use',
    layers: {},
    order: null,
    basemap: DEFAULT_BASEMAP,
    terrain: false,
    panels: [],
    presets: [],
    narrative: null,
  },
]
