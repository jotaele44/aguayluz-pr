// The part of the world the map opens on and returns to with Home.

/**
 * [west, south, east, north] in degrees (WGS 84): the smallest box around every municipio and HUC10 watershed shape
 * this repository bundles, to three decimals. `extent.test.js` works it out again from the two files. It is a view
 * of this map, not a boundary and not a federation constant.
 */
export const HOME_EXTENT = [-68.004, 17.831, -65.168, 18.567]

/** Far enough out for the whole extent to fit the smallest area the room rule leaves uncovered (300 x 200 px). */
export const MIN_ZOOM = 5
