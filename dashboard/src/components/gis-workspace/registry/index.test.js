import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MESSAGES } from '../messages.js'
import { REGISTRY, layersOfMode, validateRegistry } from './index.js'
import { WITHHELD_LAYERS } from './withheld.js'

const read = (path) => readFileSync(resolve(process.cwd(), '..', path), 'utf8')
const config = JSON.parse(read('config/gis_workspace_layers.json'))
// The config has every layer there is. The registry leaves out those that are withheld, and nothing else.
const isOffered = (id) => !WITHHELD_LAYERS.includes(id)
config.layers = config.layers.filter(({ layer_id: id }) => isOffered(id))
for (const mode of config.modes) mode.layers = Object.fromEntries(Object.entries(mode.layers).filter(([id]) => isOffered(id)))
const contextSources = new Map(config.context_sources.map((source) => [source.context_id, source]))

// No YAML reader among our dependencies. The two facts needed stand on lines of their own.
const catalog = read('config/gis_layer_catalog.yaml').split(/^ {2}- layer_id: /m).slice(1).map((entry) => ({
  layer_id: entry.slice(0, entry.indexOf('\n')).trim(),
  status: /^ {4}status: (\S+)$/m.exec(entry)?.[1] ?? null,
}))

const ids = (entries) => entries.map(({ id }) => id)
const { layers, modes, basemaps, tools, panels, groups } = REGISTRY

describe('the registry', () => {
  // The switch is for the facilities whose positions the USGS keeps back, all of them or some. Whatever else is
  // missing from the registry is a mistake, and the comparisons with the config below say so.
  it('leaves out nothing but facilities that the switch may name', () => {
    const facilities = ['tanks', 'pump_stations', 'treatment_plants', 'wastewater_plants', 'intakes', 'wells']
    expect(WITHHELD_LAYERS.filter((id) => !facilities.includes(id))).toEqual([])
    expect(new Set(WITHHELD_LAYERS).size).toBe(WITHHELD_LAYERS.length)
    const every = JSON.parse(read('config/gis_workspace_layers.json')).layers.map((layer) => layer.layer_id)
    expect(every.filter((id) => !REGISTRY.layerById[id])).toEqual(WITHHELD_LAYERS.filter((id) => every.includes(id)))
  })

  it('has no problem of its own', () => {
    expect(validateRegistry(REGISTRY, { catalog })).toEqual([])
  })

  it('has the layers of config/gis_workspace_layers.json, in its order, above the pictures from the network', () => {
    const network = layers.filter((layer) => layer.network)
    expect(ids(network)).toEqual(['nws_radar', 'nws_warnings', 'hillshade'])
    expect(ids(layers)).toEqual([...ids(network), ...config.layers.map((layer) => layer.layer_id)])
  })

  it('gives every layer the group, the subgroup, the catalog id and the name of the config', () => {
    const described = (entry) => ({
      group: entry.group_id, subgroup: entry.subgroup, catalogId: entry.catalog_layer_id ?? null, title: entry.title,
    })
    const wanted = [
      ...config.layers.map((entry) => [entry.layer_id, described(entry)]),
      ...['nws_radar', 'nws_warnings', 'hillshade'].map((id) => [id, described(contextSources.get(id))]),
    ]
    const own = wanted.map(([id]) => {
      const { group, subgroup, catalogId, titleKey } = REGISTRY.layerById[id]
      return [id, { group, subgroup, catalogId, title: MESSAGES.en[titleKey] }]
    })
    expect(own).toEqual(wanted)
  })

  it('has the groups and subgroups of the config, each with a layer in it', () => {
    expect(groups.map(({ id, subgroups }) => ({ group_id: id, subgroups: ids(subgroups) }))).toEqual(config.groups)
    for (const { id, subgroups } of groups) {
      expect(layers.some((layer) => layer.group === id), id).toBe(true)
      for (const subgroup of subgroups) {
        expect(layers.some((layer) => layer.group === id && layer.subgroup === subgroup.id), subgroup.id).toBe(true)
      }
    }
  })

  it('names the host, the owner and the terms of everything that comes from the network, as the config does', () => {
    const network = [...basemaps, ...layers].filter((entry) => entry.network).map(({ id, network: from }) => (
      { id, host: from.host, attribution: from.attribution, terms: from.termsUrl }
    ))
    expect(network).toEqual(config.context_sources.map((source) => (
      { id: source.context_id, host: source.host, attribution: source.attribution, terms: source.terms_url }
    )))
    const tilesOf = (entry) => (typeof entry.source === 'function' ? entry.source(0) : entry.source).tiles
    for (const entry of [...basemaps, ...layers].filter(({ network: from }) => from)) {
      expect(tilesOf(entry).map((address) => new URL(address).host), entry.id).toEqual([entry.network.host])
    }
  })

  it('says a layer can hold stand-in points exactly where the config does', () => {
    const own = layers.filter((layer) => layer.precision).map((layer) => layer.id)
    expect(own).toEqual(config.layers.filter((layer) => layer.placement.stand_in).map((layer) => layer.layer_id))
    for (const id of own) expect(REGISTRY.layerById[id].marks.map((mark) => mark.id), id).toContain('stand_in')
  })

  it('has a text in both languages for every key it names', () => {
    const keys = []
    const collect = (value, name) => {
      if (typeof value === 'string') {
        if (name !== 'dataKey' && /(Key|Keys|controlReasons)$/.test(name)) keys.push(value)
      } else if (Array.isArray(value)) value.forEach((item) => collect(item, name))
      else if (value && typeof value === 'object' && !value.$$typeof) {
        for (const [key, inner] of Object.entries(value)) collect(inner, name === 'controlReasons' ? name : key)
      }
    }
    collect(REGISTRY, 'registry')
    expect(new Set(keys).size).toBeGreaterThan(200)
    for (const lang of ['en', 'es-PR']) expect(keys.filter((key) => !MESSAGES[lang][key]), lang).toEqual([])
  })

  it('finds nothing under a name that is not an id', () => {
    expect([REGISTRY.layerById.constructor, REGISTRY.modeById.toString]).toEqual([undefined, undefined])
  })
})

describe('the modes', () => {
  const selectable = modes.filter((mode) => mode.selectable)

  it('are the modes of the config, with its layers, subjects and filters', () => {
    expect(modes.map(({ id, selectable: open, layers: own }) => ({ mode_id: id, selectable: open, layers: own })))
      .toEqual(config.modes.map(({ mode_id, selectable: open, layers: own }) => ({ mode_id, selectable: open, layers: own })))
  })

  it('contain only layers that exist', () => {
    for (const mode of modes) {
      expect(layersOfMode(mode.id).map((layer) => layer.id).sort(), mode.id).toEqual(Object.keys(mode.layers).sort())
    }
  })

  it('list their layers bottom to top, and an unknown mode has none', () => {
    expect(ids(layersOfMode('geology'))).toEqual(['aquifers', 'wells', 'springs'].filter(isOffered))
    expect(ids(layersOfMode('water_infrastructure')).slice(-2)).toEqual(['water_infrastructure', 'dams'])
    expect([layersOfMode('nothing'), layersOfMode('constructor'), layersOfMode()]).toEqual([[], [], []])
  })

  it('draw in the order of the registry, except that a dam lies on top of the reservoir beside it', () => {
    expect(ids(modes.filter((mode) => mode.order))).toEqual(['water_infrastructure'])
    const { order } = REGISTRY.modeById.water_infrastructure
    expect(order.filter((id) => id !== 'dams')).toEqual(ids(layers).filter((id) => id !== 'dams'))
    expect(order[order.indexOf('water_infrastructure') + 1]).toBe('dams')
  })

  it('explain why land use cannot be chosen, and offer nothing for it', () => {
    const { selectable: open, reasonKey, layers: own, panels: suggested, presets } = REGISTRY.modeById.land_use
    expect({ open, own, suggested, presets }).toEqual({ open: false, own: {}, suggested: [], presets: [] })
    expect(MESSAGES.en[reasonKey]).toBe('This repository has no land-use data.')
  })

  it('show 3D terrain exactly where they show the hillshade', () => {
    expect(ids(modes.filter((mode) => mode.terrain))).toEqual(['terrain'])
  })

  it('have presets that decide about every layer of the mode and show something', () => {
    for (const mode of selectable) {
      for (const preset of mode.presets) {
        expect(Object.keys(preset.layers), `${mode.id} ${preset.id}`).toEqual(Object.keys(mode.layers))
        expect(Object.values(preset.layers).some((settings) => settings.visible), `${mode.id} ${preset.id}`).toBe(true)
      }
    }
    expect(REGISTRY.modeById.overview.presets.find(({ id }) => id === 'event_density').layers.municipio_status)
      .toEqual({ visible: true, subject: 'event_density' })
  })

  it('name as their sources the layers they open with', () => {
    for (const { id, layers: own, narrative } of selectable) {
      expect(narrative.sourceLayerIds, id).toEqual(Object.keys(own).filter((layerId) => own[layerId].visible))
      expect(narrative.caveatKeys.length, id).toBeGreaterThan(0)
    }
  })

  it('say how much higher the terrain is drawn than it is', () => {
    const { exaggeration } = REGISTRY.layerById.hillshade.terrain
    for (const texts of Object.values(MESSAGES)) expect(texts['caveat.terrain_display']).toContain(` ${exaggeration} `)
  })
})

describe('the lists beside the layers', () => {
  it('has the panels of the rail in their order, each with the dock it opens in', () => {
    expect(panels.map(({ id, dock }) => [id, dock])).toEqual([
      ['layers', 'left'], ['filters', 'left'], ['tools', 'left'], ['analytics', 'right'], ['timeline', 'bottom'],
      ['inspector', 'right'], ['sources', 'right'], ['views', 'left'],
    ])
  })

  it('has a basemap that needs no network', () => {
    expect(basemaps.filter((basemap) => !basemap.network)).toEqual([
      { id: 'local', titleKey: 'basemap.local', network: null, source: null, paint: null },
    ])
  })

  it('never calls the outlines of municipios a coast', () => {
    for (const texts of Object.values(MESSAGES)) expect(texts['basemap.local']).not.toMatch(/coast|shore|costa|litoral/i)
  })

  it('has the tools in the order of their buttons, and names no tool that works out heights', () => {
    expect(ids(tools)).toEqual([
      'measure', 'area', 'buffer', 'nearest', 'identify', 'query', 'trace', 'scenario', 'watershed',
    ])
  })

  it('keeps the names that the browser tests look for', () => {
    const named = ['subject.event_density.short', 'panel.tools', 'tool.buffer', 'layer.river_gauges', 'subject.rainfall.short', 'layer.nws_radar', 'layer.nws_warnings']
    expect(named.map((key) => MESSAGES.en[key]))
      .toEqual(['Density', 'Spatial tools', 'Buffer', 'River gauges', 'Rainfall', 'NWS radar', 'NWS warnings'])
  })
})

describe('validateRegistry', () => {
  const dams = REGISTRY.layerById.dams
  const withLayers = (...more) => ({ ...REGISTRY, layers: [...layers, ...more] })
  const copy = (changes) => ({ ...dams, id: 'copy', style: () => [], ...changes })
  const styled = (part) => copy({ style: () => [{ id: 'copy-dot', band: 'points', type: 'circle', ...part }] })
  const withMode = (id, changes) => ({
    ...REGISTRY, modes: modes.map((mode) => (mode.id === id ? { ...mode, ...changes } : mode)),
  })
  const step = { type: 'step', field: 'value', fallback: null }
  const item = (id, min) => ({ id, min, labelKey: 'class.no_data', color: '#000000' })

  it('reads which layer the catalog blocks', () => {
    expect(catalog.filter((entry) => entry.status === 'blocked')).toEqual([{ layer_id: 'cave_karst', status: 'blocked' }])
    expect(catalog.map((entry) => entry.layer_id)).toEqual(expect.arrayContaining(layers.flatMap((layer) => layer.catalogId ?? [])))
  })

  it('accepts a sound layer more', () => {
    expect(validateRegistry(withLayers(copy()), { catalog })).toEqual([])
  })

  it.each([
    ['a blocked layer under its own name', withLayers(copy({ id: 'cave_karst' })), 'layer "cave_karst": "cave_karst" is blocked in the GIS catalog and may not be shown'],
    ['a blocked layer behind another name', withLayers(copy({ catalogId: 'cave_karst' })), 'layer "copy": "cave_karst" is blocked in the GIS catalog and may not be shown'],
    ['a catalog id that does not exist', withLayers(copy({ catalogId: 'nothing' })), 'layer "copy": "nothing" is not in the GIS catalog'],
    ['the same id twice', withLayers(dams), 'layers: the id "dams" is used twice'],
    ['a capital letter in an id', withLayers(copy({ id: 'Copy' })), 'layers: the id "Copy" is not made of a-z, 0-9 and _'],
    ['a dash in an id', withLayers(copy({ id: 'co-py' })), 'layers: the id "co-py" is not made of a-z, 0-9 and _'],
    ['a layer without an id', withLayers(copy({ id: '' })), 'layers: the id "" is not made of a-z, 0-9 and _'],
    ['an unknown group', withLayers(copy({ group: 'nothing' })), 'layer "copy": unknown group "nothing"'],
    ['a subgroup of another group', withLayers(copy({ subgroup: 'groundwater' })), 'layer "copy": unknown subgroup "groundwater" of "water_assets"'],
    ['an unknown band', withLayers(styled({ band: 'middle' })), 'layer "copy": style layer "copy-dot": unknown band "middle"'],
    ['the band of the basemap', withLayers(styled({ band: 'basemap' })), 'layer "copy": style layer "copy-dot": unknown band "basemap"'],
    ['a style layer of another layer', withLayers(styled({ id: 'dams-dot' })), 'layer "copy": style layer "dams-dot" is not one of its parts'],
    ['the same part twice', withLayers(copy({ style: () => [0, 1].map(() => ({ id: 'copy-dot', band: 'points' })) })), 'layer "copy": two of its style layers have the same id'],
    ['an unknown kind of pick', withLayers(styled({ pick: 'anything' })), 'layer "copy": style layer "copy-dot": unknown pick "anything"'],
    ['a style layer with a source', withLayers(styled({ source: 'copy' })), 'layer "copy": style layer "copy-dot" names a source; the runtime does that'],
    ['a style that fails', withLayers(copy({ style: () => { throw new Error('no paint') } })), 'layer "copy": cannot be checked (no paint)'],
    ['an opacity above 1', withLayers(copy({ opacity: 1.5 })), 'layer "copy": opacity must be between 0 and 1'],
    ['a zoom range without room', withLayers(copy({ minzoom: 9, maxzoom: 9 })), 'layer "copy": its zoom range is empty or out of bounds'],
    ['a control that is off without a reason', withLayers(copy({ controls: { color: false }, controlReasons: {} })), 'layer "copy": control "color" is off without a reason'],
    ['features without an id', withLayers(copy({ featureId: null })), 'layer "copy": its features have no id'],
    ['a layer that draws nothing', withLayers(copy({ dataKey: null })), 'layer "copy": it has neither data nor a network address'],
    ['steps that do not rise', withLayers(copy({ classes: { ...step, items: [item('high', 5), item('low', 1)] } })), 'layer "copy": steps must rise'],
    ['the same class twice', withLayers(copy({ classes: { ...step, items: [item('low', 1), item('low', 5)] } })), 'layer "copy": the id "low" is used twice'],
    ['a match without a last class', withLayers(copy({ classes: { ...step, type: 'match', items: [item('low', 1)] } })), 'layer "copy": a match needs a class for every other value'],
    ['a mode with a layer that does not exist', withMode('energy', { layers: { nothing: { visible: true } } }), 'mode "energy": unknown layer "nothing"'],
    ['an order with a layer that does not exist', withMode('energy', { order: ['nothing'] }), 'mode "energy": unknown layer "nothing"'],
    ['an order that names a layer twice', withMode('energy', { order: ['dams', 'dams'] }), 'mode "energy": in its order, the id "dams" is used twice'],
    ['a mode that changes what a layer is', withMode('energy', { layers: { municipios: { visible: true, recordType: 'asset' } } }), 'mode "energy": "recordType" of "municipios" is not a mode\'s to change'],
    ['a mode that does not say what is visible', withMode('energy', { layers: { municipios: {} } }), 'mode "energy": "municipios" does not say whether it is visible'],
    ['a subject the layer does not have', withMode('energy', { layers: { municipio_status: { visible: true, subject: 'heat' } } }), 'mode "energy": "municipio_status" has no subject "heat"'],
    ['a preset outside its mode', withMode('energy', { presets: [{ id: 'more', layers: { dams: { visible: true } } }] }), 'mode "energy": preset "more": layer "dams" is not in this mode'],
    ['an unknown panel', withMode('energy', { panels: ['nothing'] }), 'mode "energy": unknown panel "nothing"'],
    ['an unknown basemap', withMode('energy', { basemap: 'nothing' }), 'mode "energy": unknown basemap "nothing"'],
    ['terrain without its hillshade', withMode('energy', { terrain: true }), 'mode "energy": hillshade and 3D terrain are one switch'],
    ['a closed mode without a reason', withMode('land_use', { reasonKey: undefined }), 'mode "land_use": it cannot be selected and does not say why'],
    ['a closed mode with layers', withMode('land_use', { layers: { dams: { visible: true } } }), 'mode "land_use": it cannot be selected and still lists layers'],
    ['a tool without its layer', { ...REGISTRY, tools: [{ id: 'dig', layerId: 'nothing' }] }, 'tool "dig": unknown layer "nothing"'],
    ['a tool that picks on nothing', { ...REGISTRY, tools: [{ id: 'dig', layerId: 'dams', pickLayer: 'dams-hit' }] }, 'tool "dig": unknown style layer "dams-hit"'],
    ['a panel without a dock', { ...REGISTRY, panels: [...panels, { id: 'more', dock: 'top' }] }, 'panel "more": unknown dock "top"'],
  ])('refuses %s', (_, registry, problem) => {
    expect(validateRegistry(registry, { catalog })).toEqual([problem])
  })

  it('never throws', () => {
    for (const broken of [null, undefined, {}, { layers: 1 }, { ...REGISTRY, layers: [null] }, { ...REGISTRY, modes: [{ id: 'x' }] }]) {
      expect(validateRegistry(broken, { catalog }).length).toBeGreaterThan(0)
    }
  })
})
