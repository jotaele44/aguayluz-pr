// For tests only: the strict map with a box, a camera and a pointer, for components that create the map themselves.
// A place lies at x = longitude * 10, y = latitude * 10 of a box of 1000 x 800 px. Nothing happens by itself: the test
// says when the style has loaded (`load()`) and what the pointer does (`fire('click', at(20, 10))`).
import { StrictMap } from './strictMap'

const REACH = 8 // px around a point that still hit it

const project = ([lng, lat]) => ({ x: lng * 10, y: lat * 10 })
const pointsOf = (coordinates) => (typeof coordinates[0] === 'number' ? [project(coordinates)] : coordinates.flatMap(pointsOf))

/** The event of the engine for a pointer at a place. */
export const at = (lng, lat) => ({ point: project([lng, lat]), lngLat: { lng, lat } })

export class EngineMap extends StrictMap {
  /** The map that was created last. */
  static last = null

  constructor(options) {
    super()
    EngineMap.last = this
    this.options = options
    this.controls = []
    this.bubbles = [] // what the engine would gather: features with `source` and `cluster` in their properties
    const [[west, south], [east, north]] = options.bounds ?? [[0, 0], [0, 0]]
    const { center = [(west + east) / 2, (south + north) / 2], zoom = 8, bearing = 0, pitch = 0 } = options
    this.camera = { center, zoom, bearing, pitch }
    this.canvas = document.createElement('canvas')
    this.canvas.setAttribute('aria-label', options.locale['Map.Title'])
    options.container.append(this.canvas)
  }

  load(style = this.options.style) {
    super.load(style)
  }

  remove() {
    super.remove()
    this.canvas.remove()
  }

  once(type, listener) {
    const first = (event) => {
      this.off(type, first)
      listener(event)
    }
    this.on(type, first)
  }

  addControl(control, corner) {
    this.controls.push([control, corner])
  }

  removeControl(control) {
    this.controls = this.controls.filter(([one]) => one !== control)
  }

  isStyleLoaded() {
    return this.style !== null
  }

  getStyle() {
    return { sources: Object.fromEntries(Object.entries(this.style.sources).map(([id, { spec }]) => [id, spec])), layers: this.style.layers }
  }

  source(id, spec) {
    return Object.assign(super.source(id, spec), { getClusterExpansionZoom: async () => 11 })
  }

  // ── The box and the camera ──

  getContainer() {
    return { clientWidth: 1000, clientHeight: 800 }
  }

  getCanvas() {
    return this.canvas
  }

  project(place) {
    return project(place)
  }

  unproject([x, y]) {
    return { lng: x / 10, lat: y / 10 }
  }

  getBounds() {
    return { getWest: () => 0, getSouth: () => 0, getEast: () => 100, getNorth: () => 80 }
  }

  getCenter() {
    const [lng, lat] = this.camera.center
    return { lng, lat }
  }

  getZoom() {
    return this.camera.zoom
  }

  getBearing() {
    return this.camera.bearing
  }

  getPitch() {
    return this.camera.pitch
  }

  arrive(options) {
    this.camera = { ...this.camera, ...Object.fromEntries(Object.entries(options).filter(([key]) => key in this.camera)) }
    this.fire('moveend', {})
  }

  /** Ends a move. Here each one arrives at once. */
  stop() {}

  easeTo(options) {
    super.easeTo(options)
    this.arrive(options)
  }

  flyTo(options) {
    this.change('flyTo', options)
    this.arrive(options)
  }

  jumpTo(options) {
    this.change('jumpTo', options)
    this.arrive(options)
  }

  fitBounds(bounds, options) {
    this.change('fitBounds', bounds, options)
    const [[west, south], [east, north]] = bounds
    this.arrive({ ...options, center: [(west + east) / 2, (south + north) / 2] })
  }

  // ── The pointer ──

  /** Everything the given style layers draw, or only what lies at a point; topmost first. */
  queryRenderedFeatures(...args) {
    const { layers } = args.at(-1)
    const point = args.length > 1 ? args[0] : null
    return this.getLayersOrder().filter((id) => layers.includes(id)).reverse()
      .flatMap((id) => this.drawnIn(this.getLayer(id)).filter(({ geometry }) => !point || this.isUnder(geometry, point)))
  }

  drawnIn({ id, source, filter }) {
    const isForBubbles = filter?.[0] === 'has' && filter[1] === 'point_count'
    const features = isForBubbles ? this.bubbles.filter((bubble) => bubble.source === source) : this.getSource(source).data.features
    return features.map(({ geometry, properties }) => ({ layer: { id }, source, geometry, properties: structuredClone(properties) }))
  }

  isUnder({ type, coordinates }, point) {
    const { x, y } = Array.isArray(point) ? { x: point[0], y: point[1] } : point
    const points = pointsOf(coordinates)
    if (type === 'Point') return Math.hypot(points[0].x - x, points[0].y - y) <= REACH
    const [xs, ys] = [points.map((one) => one.x), points.map((one) => one.y)]
    return x >= Math.min(...xs) && x <= Math.max(...xs) && y >= Math.min(...ys) && y <= Math.max(...ys)
  }
}
