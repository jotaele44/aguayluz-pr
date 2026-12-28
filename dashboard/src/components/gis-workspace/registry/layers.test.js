import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { Color, featureFilter, latest, normalizePropertyExpression, validateStyleMin } from '@maplibre/maplibre-gl-style-spec'
import { describe, expect, it } from 'vitest'
import { BASEMAPS } from './basemaps.js'
import { CLASSES, listClasses } from './classes.js'
import { LAYERS, SIZE_RANGE, WATER_INFRASTRUCTURE_SUBTYPES, classIdFor, classesFor, swatchFor } from './layers.js'

const read = (path) => readFileSync(resolve(process.cwd(), '..', path), 'utf8')
const readLines = (path) => read(path).split('\n').filter(Boolean).map((line) => JSON.parse(line))
const readFeatures = (path) => JSON.parse(read(path)).features
const tiles = (kind) => readdirSync(resolve(process.cwd(), '../data/geo', kind)).map((name) => `data/geo/${kind}/${name}`)
const config = JSON.parse(read('config/gis_workspace_layers.json'))
const configOf = (id) => config.layers.find((layer) => layer.layer_id === id)
const layerOf = (id) => LAYERS.find((layer) => layer.id === id)
const subjectsOf = (layer) => (layer.subjects ? Object.keys(layer.subjects) : [undefined])
const cases = LAYERS.flatMap((layer) => subjectsOf(layer).map((subject) => [subject ? `${layer.id} (${subject})` : layer.id, layer, subject]))
const partsOf = (layer, subject, style = {}) => Object.fromEntries(
  layer.style({ subject, style, opacity: 1 }).map((part) => [part.id.slice(layer.id.length + 1), part]),
)

/** What MapLibre draws: the value of one paint or layout property for one feature at one zoom. */
function drawn(part, name, properties = {}, zoom = 12) {
  const group = name in latest[`paint_${part.type}`] ? 'paint' : 'layout'
  const spec = latest[`${group}_${part.type}`][name]
  const value = normalizePropertyExpression(part[group][name] ?? spec.default, name, spec)
    .evaluate({ zoom }, { type: 'Point', properties })
  return spec.type === 'color' ? value.toString() : value
}
const color = (text) => Color.parse(text).toString()

/** The properties of a feature that belongs to a class. */
function featureOf(classes, item, subject) {
  const known = item.value ?? item.min
  const value = known === undefined ? 'something else' : known
  return { placement: 'own_location', ...(subject && { subject }), ...(classes.field && { [classes.field]: value }) }
}

describe('the style layers', () => {
  // Every part MapLibre can check, in one style: a source of each kind stands in for the data.
  const styleWith = (layers, sources = {}) => ({
    version: 8,
    sources: { data: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }, ...sources },
    layers,
  })
  const plain = ({ band: _band, pick: _pick, ...part }, source) => ({ ...part, source })

  it.each([
    ['as they come', {}],
    ['at the smallest size, in one colour, with names, without bubbles', { color: '#ffffff', size: SIZE_RANGE.min, labels: true, cluster: false }],
    ['at the largest size, without names', { size: SIZE_RANGE.max, labels: false, cluster: true }],
  ])('pass the style validator of MapLibre %s', (_, style) => {
    for (const [name, layer, subject] of cases) {
      const sources = layer.source ? { [layer.id]: layer.source(Date.UTC(2026, 0, 1)) } : {}
      const layers = layer.style({ style, subject, opacity: 1 }).map((part) => plain(part, layer.source ? layer.id : 'data'))
      expect(layers.length, name).toBeGreaterThan(0)
      expect(validateStyleMin(styleWith(layers, sources)).map((problem) => problem.message), name).toEqual([])
    }
  })

  it('pass it for the basemaps and for the expression that finds a class on the map', () => {
    for (const { id, source, paint } of BASEMAPS.filter((basemap) => basemap.source)) {
      expect(validateStyleMin(styleWith([{ id, type: 'raster', source: id, paint }], { [id]: source })), id).toEqual([])
    }
    for (const [name, layer, subject] of cases.filter(([, layer]) => layer.classes)) {
      const dimmed = ['case', ['==', classIdFor(layer, subject), 'other'], 1, 0.25]
      const style = styleWith([{ id: 'test', type: 'circle', source: 'data', paint: { 'circle-opacity': dimmed } }])
      expect(validateStyleMin(style), name).toEqual([])
    }
  })

  it('asks the street map for no tiles closer than it has, so that the map does not lose it at the closest zooms', () => {
    expect(BASEMAPS.find(({ id }) => id === 'osm').source.maxzoom).toBe(19)
  })

  it('are new objects every time, so that a caller can change what it got', () => {
    for (const [name, layer, subject] of cases) {
      const [first, second] = [0, 1].map(() => layer.style({ style: {}, subject }))
      first.forEach((part, index) => expect(part.paint, `${name} ${part.id}`).not.toBe(second[index].paint))
      expect(first, name).toEqual(second)
    }
  })

  it('leave the opacity of the layer, its visibility and its source to the runtime', () => {
    for (const [name, layer, subject] of cases) {
      expect(layer.style({ style: {}, subject, opacity: 0.2 }), name).toEqual(layer.style({ style: {}, subject, opacity: 1 }))
      for (const part of layer.style({ style: {}, subject })) {
        expect(Object.keys(part), part.id).not.toContain('source')
        expect(Object.keys(part.layout), part.id).not.toContain('visibility')
      }
    }
  })
})

describe('the legend shows what the map draws', () => {
  const body = { dot: 'dot', triangle: 'dot', line: 'line', area: 'fill' }
  const classed = cases.filter(([, layer]) => layer.classes)

  it('has a swatch for every layer', () => {
    for (const [name, layer, subject] of cases) {
      expect(['dot', 'triangle', 'line', 'area', 'picture'], name).toContain(swatchFor(layer, subject).shape)
      expect(Boolean(layer.classes), name).toBe(swatchFor(layer, subject).shape !== 'picture')
    }
  })

  it.each(classed)('%s: the colour and the opacity of every class', (_, layer, subject) => {
    const classes = classesFor(layer, subject)
    const swatch = swatchFor(layer, subject)
    const part = partsOf(layer, subject)[body[swatch.shape]]
    const names = { circle: 'circle', symbol: 'text', line: 'line', fill: 'fill' }
    for (const item of listClasses(classes)) {
      const properties = featureOf(classes, item, subject)
      expect(classes.classOf(properties), item.id).toBe(item.id)
      expect(drawn(part, `${names[part.type]}-color`, properties), item.id).toBe(color(item.color))
      expect(drawn(part, `${names[part.type]}-opacity`, properties), item.id).toBe(item.opacity ?? swatch.opacity)
    }
  })

  it.each(classed)('%s: the size, the outline and the dashes', (_, layer, subject) => {
    const swatch = swatchFor(layer, subject)
    const parts = partsOf(layer, subject)
    const [item] = classesFor(layer, subject).items
    const properties = featureOf(classesFor(layer, subject), item, subject)
    const stops = (size) => (Array.isArray(size) ? size : [[12, size]])
    if (swatch.shape === 'dot') {
      for (const [zoom, radius] of stops(swatch.radius)) expect(drawn(parts.dot, 'circle-radius', properties, zoom)).toBe(radius)
      expect(drawn(parts.dot, 'circle-stroke-width', properties)).toBe(swatch.strokeWidth)
      expect(drawn(parts.dot, 'circle-stroke-color', properties)).toBe(color(swatch.stroke === 'class' ? item.color : swatch.stroke))
    }
    if (swatch.shape === 'triangle') expect(drawn(parts.dot, 'text-size', properties)).toBe(swatch.size)
    if (swatch.shape === 'line') {
      expect(drawn(parts.line, 'line-width', properties)).toBe(swatch.width)
      expect(parts.line.paint['line-dasharray'] ?? null).toEqual(swatch.dash)
    }
    if (swatch.shape === 'area') {
      expect(Boolean(parts.outline)).toBe(Boolean(swatch.outline))
      if (swatch.outline) {
        const { color: outline, width, opacity } = swatch.outline
        expect(drawn(parts.outline, 'line-color', properties)).toBe(color(outline === 'class' ? item.color : outline))
        expect([drawn(parts.outline, 'line-width', properties), drawn(parts.outline, 'line-opacity', properties)]).toEqual([width, opacity])
      }
    }
  })

  it.each(LAYERS.filter((layer) => layer.marks.length).map((layer) => [layer.id, layer]))('%s: every extra sign', (_, layer) => {
    const { dot } = partsOf(layer)
    const [item] = layer.classes.items
    const signs = { opacity: 'circle-opacity', stroke: 'circle-stroke-color', strokeWidth: 'circle-stroke-width' }
    for (const mark of layer.marks) {
      const properties = { ...featureOf(layer.classes, item), [mark.field]: mark.value }
      const wanted = { ...layer.swatch, ...Object.fromEntries(Object.entries(mark).filter(([, value]) => value !== undefined)) }
      if (wanted.stroke === 'class') wanted.stroke = item.color
      wanted.stroke = color(wanted.stroke)
      for (const [sign, name] of Object.entries(signs)) expect(drawn(dot, name, properties), `${mark.id} ${sign}`).toBe(wanted[sign])
      const without = { ...properties, [mark.field]: undefined, placement: 'own_location' }
      expect(Object.values(signs).some((name) => drawn(dot, name, without) !== drawn(dot, name, properties)), mark.id).toBe(true)
    }
  })

  it('draws a point that only stands in for a place as a ring without a filling, at every zoom and in any mode', () => {
    for (const layer of LAYERS.filter(({ precision }) => precision)) {
      const { dot } = partsOf(layer)
      for (const item of listClasses(layer.classes)) {
        const properties = { ...featureOf(layer.classes, item), placement: 'stand_in' }
        for (const zoom of [5, 8, 11, 14, 22]) {
          expect(drawn(dot, 'circle-opacity', properties, zoom), layer.id).toBe(0)
          expect(drawn(dot, 'circle-stroke-width', properties, zoom), layer.id).toBeGreaterThanOrEqual(1.2)
          expect(drawn(dot, 'circle-stroke-color', properties, zoom), layer.id).toBe(color(item.color))
        }
        expect(drawn(dot, 'circle-opacity', { ...properties, placement: 'own_location' }), layer.id).toBeGreaterThan(0.2)
      }
    }
  })

  it('draws a river gauge as before: its flood category in the colour of old, a light thick ring in a flood, faint when its reading is old', () => {
    const { dot } = partsOf(layerOf('river_gauges'))
    const look = (properties) => ['circle-color', 'circle-opacity', 'circle-stroke-color', 'circle-stroke-width'].map((name) => drawn(dot, name, properties))
    const colours = {
      major: '#d946ef', moderate: '#ef4444', minor: '#f97316', action: '#facc15', no_flooding: '#22c55e', low_threshold: '#38bdf8',
    }
    for (const [category, fill] of Object.entries(colours)) {
      expect(look({ flood_category: category }), category).toEqual([color(fill), 0.9, color('#020617'), 1])
    }
    expect(look({ flood_category: 'major', flooding: true })).toEqual([color('#d946ef'), 0.9, color('#fef3c7'), 2.4])
    expect(look({ flood_category: 'action', observation_stale: true })).toEqual([color('#facc15'), 0.35, color('#020617'), 1])
  })

  it('keeps a critical alert thicker, ring or not', () => {
    const { dot } = partsOf(layerOf('hazard_alerts'))
    const width = (placement, critical) => drawn(dot, 'circle-stroke-width', { severity: 5, placement, is_critical: critical })
    expect([width('own_location', false), width('stand_in', false), width('own_location', true), width('stand_in', true)])
      .toEqual([1.2, 1.2, 2.2, 2.2])
  })
})

describe('bubbles', () => {
  const bubbled = LAYERS.filter((layer) => layer.cluster)

  it('take the colour of their layer, and no two layers share one', () => {
    expect(bubbled.map((layer) => layer.id))
      .toEqual(['water_monitoring_sites', 'other_assets', 'water_infrastructure', 'wastewater_assets', 'power_assets'])
    for (const layer of bubbled) expect(drawn(partsOf(layer).cluster, 'circle-color')).toBe(color(layer.color))
    expect(new Set(bubbled.map((layer) => layer.color)).size).toBe(bubbled.length)
  })

  it('grow at 30 and at 80 records, as the legend says', () => {
    for (const layer of bubbled) {
      for (const [count, radius] of [[2, 14], [29, 14], [30, 18], [79, 18], [80, 24], [9000, 24]]) {
        expect(drawn(partsOf(layer).cluster, 'circle-radius', { point_count: count })).toBe(radius)
        expect(CLASSES.bubbles.items.find((item) => item.id === CLASSES.bubbles.classOf({ point_count: count })).radius).toBe(radius)
      }
    }
  })

  it('never draw a record twice: a bubble and a dot exclude each other', () => {
    for (const layer of bubbled) {
      const { cluster, dot, count } = partsOf(layer)
      expect([cluster.filter, count.filter, dot.filter])
        .toEqual([['has', 'point_count'], ['has', 'point_count'], ['!', ['has', 'point_count']]])
    }
  })
})

describe('alerts at one point', () => {
  it('show their number beside the pin; one alert alone shows none', () => {
    for (const layer of LAYERS.filter(({ stack }) => stack)) {
      const { count } = partsOf(layer)
      const { filter } = featureFilter(count.filter, 'filter')
      const isShown = (properties) => filter({ zoom: 10 }, { type: 1, properties })
      expect([{ stack_count: 242 }, { stack_count: 2 }, { stack_count: 1 }, {}].map(isShown), layer.id).toEqual([true, true, false, false])
      expect(String(drawn(count, 'text-field', { stack_count: 242 }))).toBe('242')
      expect([layer.stack.field, layer.stack.topField]).toEqual(['stack_count', layer.classes.field])
    }
    expect(LAYERS.filter(({ stack }) => stack).map((layer) => layer.id)).toEqual(['other_alerts', 'hazard_alerts'])
  })
})

describe('what a person may change', () => {
  const alone = { size: 2, color: '#ffffff', labels: true, cluster: false }

  it('has a reason for every control that is off', () => {
    for (const layer of LAYERS) {
      expect(Object.keys(layer.controls), layer.id).toEqual(['color', 'size', 'labels', 'cluster', 'opacity'])
      for (const [name, allowed] of Object.entries(layer.controls)) {
        expect(Boolean(layer.controlReasons[name]), `${layer.id} ${name}`).toBe(!allowed)
      }
    }
  })

  it('offers a colour only where there is one, names where names are drawn, and bubbles for assets', () => {
    for (const [name, layer, subject] of cases) {
      const single = Boolean(layer.classes) && classesFor(layer, subject).type === 'single'
      expect(layer.controls.color, name).toBe(single)
      expect(layer.controls.labels, name).toBe('label' in layer.parts)
      expect(layer.controls.cluster, name).toBe(Boolean(layer.cluster))
      expect(!layer.controls.size || (single && swatchFor(layer, subject).shape !== 'area'), name).toBe(true)
    }
  })

  it('offers opacity exactly where MapLibre has one to change', () => {
    for (const layer of LAYERS) {
      const names = layer.style({}).flatMap((part) => Object.keys(latest[`paint_${part.type}`]))
      expect(layer.controls.opacity, layer.id).toBe(names.some((name) => name.endsWith('-opacity')))
    }
    expect(LAYERS.filter((layer) => !layer.controls.opacity).map((layer) => layer.id)).toEqual(['hillshade'])
  })

  it('changes the drawing where a control is on, and nothing where it is off', () => {
    for (const [name, layer, subject] of cases) {
      const before = layer.style({ style: {}, subject })
      for (const control of ['color', 'size', 'labels']) {
        const value = control === 'labels' ? !layer.defaults.labels : alone[control]
        const after = layer.style({ style: { [control]: value }, subject })
        expect(JSON.stringify(after) !== JSON.stringify(before), `${name} ${control}`).toBe(layer.controls[control])
      }
    }
  })

  it('scales the drawn size by a factor and keeps it inside the limits', () => {
    const radius = (size) => drawn(partsOf(layerOf('springs'), undefined, { size }).dot, 'circle-radius')
    expect([radius(1), radius(2), radius(0.5)]).toEqual([3.2, 6.4, 1.6])
    expect([radius(100), radius(0), radius(-1)]).toEqual([6.4, 1.6, 1.6])
  })

  it('starts with the names of gauges and dams on, from zoom 10, and those of municipios off', () => {
    const named = LAYERS.filter((layer) => layer.controls.labels)
    expect(named.map((layer) => [layer.id, layer.defaults.labels, partsOf(layer).label.minzoom]))
      .toEqual([['municipios', false, 5], ['dams', true, 10], ['river_gauges', true, 10]])
    const textOf = (id, labels) => String(drawn(partsOf(layerOf(id), undefined, { labels }).label, 'text-field', { name: 'Ponce' }))
    expect([textOf('municipios', false), textOf('municipios', true), textOf('dams', undefined)]).toEqual(['', 'Ponce', 'Ponce'])
  })
})

describe('a pointer', () => {
  it('finds bubbles, pins, lines, areas and municipios, and nothing that only shows a picture', () => {
    const picks = LAYERS.flatMap((layer) => layer.style({}).filter((part) => part.pick).map((part) => [part.pick, part.id]))
    const of = (kind) => picks.filter(([pick]) => pick === kind).map(([, id]) => id)
    expect(of('municipio')).toEqual(['municipio_status-fill', 'municipios-hit'])
    expect(of('area')).toEqual(['aquifers-fill', 'wetlands-fill', 'waterbodies-fill', 'ponds_lakes-fill'])
    expect(of('line')).toEqual(['streams_canals-line'])
    expect(of('bubble').every((id) => id.endsWith('-cluster'))).toBe(true)
    expect(of('pin')).toEqual(LAYERS.filter((layer) => 'dot' in layer.parts).map((layer) => `${layer.id}-dot`))
    for (const layer of LAYERS.filter(({ selectable }) => !selectable)) {
      expect(layer.style({}).filter((part) => part.pick), layer.id).toEqual([])
    }
  })
})

describe('which records a layer holds', () => {
  const included = (feature, dataKey) => LAYERS.filter((layer) => layer.dataKey === dataKey && (layer.include?.(feature) ?? true))
  const feature = (properties) => ({ type: 'Feature', properties })

  it('puts every asset of the file in exactly one layer', () => {
    const counts = {}
    for (const asset of readLines('data/utility_assets.jsonl')) {
      const holders = included(feature(asset), 'assets')
      expect(holders.length, asset.asset_id).toBe(1)
      counts[holders[0].id] = (counts[holders[0].id] ?? 0) + 1
    }
    expect(Object.keys(counts)).toEqual(expect.arrayContaining(['power_assets', 'water_infrastructure', 'water_monitoring_sites', 'wastewater_assets']))
  })

  it('knows the same built water works as the server', () => {
    expect(WATER_INFRASTRUCTURE_SUBTYPES).toEqual(configOf('water_infrastructure').asset_subtypes)
  })

  it('puts every alert in one of two layers, and the seeded examples in none', () => {
    const alerts = readLines('data/alert_events.jsonl')
    for (const alert of alerts) {
      const example = String(alert.source_ref).startsWith('seed://')
      expect(included(feature(alert), 'alerts').map((layer) => layer.id), alert.alert_id)
        .toEqual(example ? [] : [alert.event_type === 'hazard' ? 'hazard_alerts' : 'other_alerts'])
    }
    expect(alerts.length).toBeGreaterThan(1000)
    expect(included(feature({ alert_id: 'x', event_type: 'hazard', source_ref: 'seed://1' }), 'alerts')).toEqual([])
  })

  it('takes only the 10-digit watersheds, only aquifers, and splits wetlands from ponds', () => {
    const shapes = (path, id) => readFeatures(path).filter((shape) => layerOf(id).include(shape))
    const watersheds = shapes('data/geo/pr_watersheds.geojson', 'watersheds')
    expect(new Set(watersheds.map((shape) => shape.properties.level))).toEqual(new Set(['huc10']))
    expect(watersheds.length).toBeLessThan(readFeatures('data/geo/pr_watersheds.geojson').length)
    expect(shapes('data/geo/pr_aquifers.geojson', 'aquifers').every((shape) => shape.properties.aq_name)).toBe(true)
    for (const shape of tiles('wetlands').flatMap(readFeatures)) expect(included(shape, 'hydro:wetlands').length).toBe(1)
  })
})

describe('the record behind a drawn shape', () => {
  const files = {
    watersheds: ['data/geo/pr_watersheds.geojson'],
    waterbodies: ['data/geo/pr_waterbodies.geojson'],
    aquifers: ['data/geo/pr_aquifers.geojson'],
    streams_canals: tiles('streams'),
    wetlands: tiles('wetlands'),
    ponds_lakes: tiles('wetlands'),
  }
  const shapesOf = (id) => files[id].flatMap(readFeatures).filter((shape) => layerOf(id).include?.(shape) ?? true)
    .map((shape) => shape.properties)

  it.each(config.layers.filter((entry) => entry.shape_records).map((entry) => [entry.layer_id, entry.shape_records.prefixes]))(
    '%s: has the id that the rule of the config gives it',
    (id, prefixes) => {
      const shapes = shapesOf(id)
      const wanted = shapes.map((properties) => (
        prefixes.find(({ when }) => !when || properties[when.field] === when.value).prefix + properties.id
      ))
      expect(shapes.length).toBeGreaterThan(0)
      expect(shapes.map((properties) => layerOf(id).recordId(properties))).toEqual(wanted)
    },
  )

  it('exists for every aquifer that is drawn', () => {
    const records = new Set(readLines('data/hydro/features_aquifer.jsonl').map((record) => record.feature_id))
    const missing = shapesOf('aquifers').map(layerOf('aquifers').recordId).filter((recordId) => !records.has(recordId))
    expect(missing).toEqual([])
  })

  it('does not decide which shape is which: every drawn shape has an id of its own', () => {
    for (const id of Object.keys(files)) {
      const shapes = shapesOf(id)
      expect(new Set(shapes.map(layerOf(id).featureId)).size, id).toBe(shapes.length)
    }
  })
})
