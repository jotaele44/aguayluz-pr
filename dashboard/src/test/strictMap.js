// For tests only: a map without pixels that is as strict as MapLibre. It refuses what the engine refuses and in the
// same way (most mistakes are an `error` event, a few are thrown), and every style goes through the engine's own
// validator. Read from maplibre-gl 6.22 (`style/style.ts`, `ui/map.ts`, `source/geojson_source.ts`).
import { latest, validateStyleMin } from '@maplibre/maplibre-gl-style-spec'

const plain = (value) => structuredClone(value)

export class StrictMap {
  constructor() {
    this.listeners = {}
    this.calls = [] // every call that changes the style or the camera: [name, ...arguments]
    this.style = null
    this.maxZoom = 22
    this.settled = new Set() // sources that have an answer for every tile
  }

  // ── Life ──

  load(style) {
    this.style = { version: 8, sources: {}, layers: plain(style.layers) }
    for (const [id, spec] of Object.entries(style.sources)) this.style.sources[id] = this.source(id, spec)
    this.fire('style.load')
  }

  loseContext() {
    this.lost = this.style
    this.style = null
  }

  /** The engine builds the style again from its description, which has the cluster options of the start. */
  restoreContext() {
    this.style = this.lost
    for (const [id, source] of Object.entries(this.style.sources)) {
      this.style.sources[id] = this.source(id, { ...source.spec, data: source.data })
    }
    this.fire('style.load')
  }

  remove() {
    this.style = null
  }

  on(type, listener) {
    (this.listeners[type] ??= []).push(listener)
  }

  off(type, listener) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((one) => one !== listener)
  }

  fire(type, event) {
    for (const listener of [...(this.listeners[type] ?? [])]) listener(event)
  }

  refuse(message, more) {
    this.fire('error', { error: new Error(message), ...more })
  }

  change(name, ...args) {
    if (!this.style) throw new Error('Style is not done loading.')
    this.calls.push([name, ...args])
  }

  // ── Sources ──

  source(id, spec) {
    const map = this
    const { cluster, clusterMaxZoom, clusterRadius } = spec
    const options = { cluster: Boolean(cluster), clusterMaxZoom, clusterRadius }
    const source = {
      spec, data: spec.data, tiles: spec.tiles,
      async setData(data) { map.change('setData', id, data); source.data = data },
      // The engine waits for a file, so without the file the answer never comes.
      getData: () => (typeof source.data === 'string' ? new Promise(() => {}) : Promise.resolve(source.data)),
      setTiles(tiles) { map.change('setTiles', id, tiles); source.tiles = tiles },
      getClusterOptions: () => ({ ...options }),
      async setClusterOptions(next) { map.change('setClusterOptions', id, next); Object.assign(options, next) },
    }
    return source
  }

  addSource(id, spec) {
    this.change('addSource', id, spec)
    if (this.style.sources[id]) throw new Error(`Source "${id}" already exists.`)
    const problems = validateStyleMin({ version: 8, sources: { [id]: spec }, layers: [] })
    if (problems.length) this.refuse(problems[0].message)
    else this.style.sources[id] = this.source(id, spec)
  }

  getSource(id) {
    return this.style?.sources[id]
  }

  removeSource(id) {
    this.change('removeSource', id)
    if (!this.style.sources[id]) throw new Error('There is no source with this ID')
    const user = this.style.layers.find((layer) => layer.source === id)
    if (user) this.refuse(`Source "${id}" cannot be removed while layer "${user.id}" is using it.`)
    else delete this.style.sources[id]
  }

  isSourceLoaded(id) {
    if (!this.getSource(id)) this.refuse(`There is no tile manager with ID '${id}'`)
    return this.settled.has(id)
  }

  // ── Layers ──

  problemsWith(layer) {
    const sources = Object.fromEntries(Object.entries(this.style.sources).map(([id, { spec }]) => (
      [id, spec.type === 'geojson' ? { ...spec, data: { type: 'FeatureCollection', features: [] } } : spec]
    )))
    return validateStyleMin({ version: 8, sources, layers: [layer] })
  }

  getLayer(id) {
    return this.style?.layers.find((layer) => layer.id === id)
  }

  getLayersOrder() {
    return this.style?.layers.map(({ id }) => id) ?? []
  }

  addLayer(layer, before) {
    this.change('addLayer', layer.id, before)
    if (this.getLayer(layer.id)) return this.refuse(`Layer "${layer.id}" already exists on this map.`)
    const [problem] = this.problemsWith(layer)
    if (problem) return this.refuse(problem.message)
    const at = before === undefined ? this.style.layers.length : this.getLayersOrder().indexOf(before)
    if (at < 0) return this.refuse(`Cannot add layer "${layer.id}" before non-existing layer "${before}".`)
    this.style.layers.splice(at, 0, plain(layer))
    return undefined
  }

  removeLayer(id) {
    this.change('removeLayer', id)
    if (this.getLayer(id)) this.style.layers = this.style.layers.filter((layer) => layer.id !== id)
    else this.refuse(`Cannot remove non-existing layer "${id}".`)
  }

  moveLayer(id, before) {
    this.change('moveLayer', id, before)
    const layer = this.getLayer(id)
    if (!layer) return this.refuse(`The layer '${id}' does not exist in the map's style and cannot be moved.`)
    if (before !== undefined && !this.getLayer(before)) {
      return this.refuse(`Cannot move layer "${id}" before non-existing layer "${before}".`)
    }
    const rest = this.style.layers.filter((one) => one !== layer)
    rest.splice(before === undefined ? rest.length : rest.findIndex((one) => one.id === before), 0, layer)
    this.style.layers = rest
    return undefined
  }

  // A value the engine does not accept is reported, and the layer stays as it was.
  edit(id, edited) {
    const layer = this.getLayer(id)
    if (!layer) return this.refuse(`Cannot style non-existing layer "${id}".`)
    const next = edited(plain(layer))
    const [problem] = this.problemsWith(next)
    if (problem) return this.refuse(problem.message, { layer: { id } })
    this.style.layers = this.style.layers.map((one) => (one === layer ? next : one))
    return undefined
  }

  setProperty(kind, id, name, value) {
    const { type } = this.getLayer(id) ?? {}
    // The engine reads the old value first, and that throws for a property this type of layer does not have.
    if (type && !latest[`${kind}_${type}`][name.replace(/-transition$/, '')]) {
      throw new TypeError(`Layer "${id}" has no ${kind} property "${name}".`)
    }
    this.edit(id, (layer) => {
      layer[kind] = { ...layer[kind], [name]: value }
      if (value === undefined || value === null) delete layer[kind][name]
      return layer
    })
  }

  setPaintProperty(id, name, value) {
    this.change('setPaintProperty', id, name, value)
    this.setProperty('paint', id, name, value)
  }

  setLayoutProperty(id, name, value) {
    this.change('setLayoutProperty', id, name, value)
    this.setProperty('layout', id, name, value)
  }

  setFilter(id, filter) {
    this.change('setFilter', id, filter)
    this.edit(id, ({ filter: _old, ...layer }) => (filter ? { ...layer, filter } : layer))
  }

  // Null and undefined leave a bound as it is.
  setLayerZoomRange(id, minzoom, maxzoom) {
    this.change('setLayerZoomRange', id, minzoom, maxzoom)
    this.edit(id, (layer) => ({ ...layer, minzoom: minzoom ?? layer.minzoom, maxzoom: maxzoom ?? layer.maxzoom }))
  }

  // ── The rest ──

  getMaxZoom() {
    return this.maxZoom
  }

  setTerrain(terrain) {
    this.change('setTerrain', terrain)
    if (terrain && !this.getSource(terrain.source)) {
      throw new Error(`cannot load terrain, because there exists no source with ID: ${terrain.source}`)
    }
    this.terrain = terrain
  }

  easeTo(options) {
    this.change('easeTo', options)
  }
}
