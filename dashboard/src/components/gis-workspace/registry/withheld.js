// The one switch that takes layers off the map. A layer whose id stands here is in no list, mode, link or search of the
// workspace, and its data is not asked for. The other pages of the application do not look at this list.
//
// The owner still has to decide about the facilities whose positions the USGS keeps back: tanks, pump_stations,
// treatment_plants, wastewater_plants, intakes and wells.
export const WITHHELD_LAYERS = []
