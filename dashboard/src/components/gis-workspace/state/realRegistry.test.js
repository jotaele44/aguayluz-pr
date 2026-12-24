// The other tests of this folder use a small registry. This one runs the same code on the real one, so that a new
// layer or mode which the state cannot save, link, filter or export is found here.
import { describe, expect, it } from 'vitest'
import { countByClass } from '../data/classify.js'
import { REGISTRY } from '../registry/index.js'
import { toCanonicalMapState } from './federationState.js'
import { areaBasis, buildPredicate } from './predicate.js'
import { LIMITS, persistedState, sanitize } from './sanitize.js'
import { readLink, shareLink } from './urlState.js'
import { createWorkspaceStore } from './workspaceStore.js'

const CAMERA = { center: [-66.4, 18.2], zoom: 9, bearing: 0, pitch: 0 }
const MODES = REGISTRY.modes.filter((mode) => mode.selectable).map((mode) => mode.id)
const SERVER_BYTES = 256 * 1024
const SERVER_DEPTH = 8

const storeIn = (mode, extra) => createWorkspaceStore({ registry: REGISTRY, initial: { mode, camera: CAMERA, ...extra } })
const visible = (store) => Object.fromEntries(
  store.select.layers(store.getState()).filter((layer) => layer.visible).map(({ id, opacity, subject }) => [id, { opacity, subject }]),
)
const throughLink = (store) => {
  const { search } = new URL(shareLink(store.getState(), REGISTRY), 'https://example.test')
  return readLink({ search }, REGISTRY)
}
const depthOf = (value) => (typeof value === 'object' && value !== null ? 1 + Math.max(0, ...Object.values(value).map(depthOf)) : 0)

describe('the real layers', () => {
  it('have ids that a link can carry', () => {
    for (const { id } of REGISTRY.layers) expect(id).toMatch(/^[a-z0-9_]+$/)
  })

  it('still have the ids that older links name', () => {
    const named = (catalogId) => REGISTRY.layers.filter((layer) => layer.catalogId === catalogId).map((layer) => layer.id).sort()
    expect(named('municipios')).toHaveLength(1)
    expect(named('barrios')).toHaveLength(1)
    expect(named('river_gauges')).toHaveLength(1)
    expect(named('alerts')).toEqual(['hazard_alerts', 'other_alerts'])
    expect(named('water_assets')).toEqual(['water_infrastructure', 'water_monitoring_sites'])
  })

  it('follow the time window that is meant for their records, and no other', () => {
    const recent = { from: '2026-12-01', to: null }
    const follows = (window) => REGISTRY.layers
      .filter((layer) => !buildPredicate({ layer, time: { [window]: recent } })({ [layer.dateField]: '1990-01-01' }))
      .map(({ id }) => id).sort()
    expect(follows('hazard')).toEqual(['hazard_alerts', 'other_alerts'])
    expect(follows('density')).toEqual(['service_events'])
    // The time of a gauge says when it was read, not when something happened.
    expect(follows('rainfall')).toEqual([])
  })

  it('can be asked for any filter, also about a record without a single field', () => {
    const filter = { classes: ['other'], text: 'x', values: { status: [null] }, needsReview: true, criticalOnly: true }
    const areas = [{ type: 'municipio', id: 'Ponce', name: 'Ponce' }, { type: 'watershed', id: 'HUC10:2101000201', name: 'x' }]
    for (const layer of REGISTRY.layers) {
      for (const area of areas) {
        expect(typeof buildPredicate({ layer, filter, filters: { area } })({ asset_id: 'A', record_id: 'A', id: 'A' }, null), layer.id).toBe('boolean')
        expect([null, 'self', 'municipio'], layer.id).toContain(areaBasis(layer, area))
      }
    }
    expect(REGISTRY.layers.filter((layer) => areaBasis(layer, areas[1]) === 'self').map(({ id }) => id)).toEqual(['watersheds'])
  })
})

describe('the municipio fill', () => {
  const layer = REGISTRY.layerById.municipio_status
  const features = (subject, values) => values.map((value, id) => ({ properties: { geoid: String(id), subject, value } }))

  it('is filtered by the same classes as its legend counts, for each subject', () => {
    for (const [subject, values] of [['drought', [-1, 0, 2, null]], ['event_density', [0, 5, 500, null]], ['rainfall', [0, 1.2, 9, null]]]) {
      const joined = features(subject, values)
      const counts = countByClass(joined, layer.subjects[subject].classes)
      for (const [id, count] of Object.entries(counts)) {
        const test = buildPredicate({ layer, filter: { classes: [id] } })
        expect(joined.filter(({ properties }) => test(properties)), `${subject} ${id}`).toHaveLength(count)
      }
      expect(Object.values(counts).reduce((sum, count) => sum + count), subject).toBe(values.length)
    }
  })
})

describe.each(MODES)('the mode %s', (mode) => {
  it('is what the state starts with, without a single difference to save', () => {
    const store = storeIn(mode)
    expect(store.getState().overrides).toEqual({})
    const layers = store.select.layers(store.getState())
    expect(layers.map(({ id }) => id).sort()).toEqual(REGISTRY.layers.map(({ id }) => id).sort())
    expect(layers.some(({ overridden }) => overridden)).toBe(false)
  })

  it('goes through a link unchanged', () => {
    const sender = storeIn(mode)
    const { view, dropped } = throughLink(sender)
    expect(dropped).toEqual([])
    const receiver = createWorkspaceStore({ registry: REGISTRY })
    receiver.actions.applyView(view)
    expect(receiver.getState()).toMatchObject({ mode, camera: CAMERA })
    expect(visible(receiver)).toEqual(visible(sender))
    expect(receiver.select.basemap(receiver.getState())).toBe(sender.select.basemap(sender.getState()))
  })

  it('has presets that can be applied, and shows what each one names', () => {
    for (const preset of REGISTRY.modeById[mode].presets) {
      const store = storeIn(mode)
      expect(store.actions.applyPreset(preset.id), preset.id).toBe(true)
      const wanted = Object.entries(preset.layers).filter(([, settings]) => settings.visible).map(([id]) => id)
      expect(Object.keys(visible(store)).sort(), preset.id).toEqual(wanted.sort())
      const saved = persistedState(store.getState())
      expect(sanitize(saved, REGISTRY), preset.id).toEqual({ state: saved, dropped: [] })
    }
  })

  it('can be told to the hub', () => {
    const exported = toCanonicalMapState(storeIn(mode).getState(), { registry: REGISTRY, size: { width: 1200, height: 800 } })
    expect(Object.keys(exported.layerState)).toEqual(exported.activeLayerIds)
    expect(exported.view.aoi.coordinates[0]).toHaveLength(5)
    expect(JSON.parse(JSON.stringify(exported))).toEqual(exported)
  })
})

describe('the largest state that a person can build by hand', () => {
  it('is one that the server takes', () => {
    const store = storeIn('hydrology')
    const { actions } = store
    for (const mode of MODES) {
      actions.setMode(mode)
      for (const layer of REGISTRY.layers) {
        actions.setLayerVisible(layer.id, true)
        actions.setLayerOpacity(layer.id, 0.55)
        actions.setLayerStyle(layer.id, { color: '#123456', size: 1.5, labels: true })
      }
      actions.moveLayer('hazard_alerts', 'bottom')
      actions.moveLayer('barrios', 'bottom')
    }
    const filter = { classes: ['other'], text: 'Represa', values: { status: ['active', 'inactive'] }, needsReview: true }
    for (const layer of ['water_infrastructure', 'hazard_alerts', 'wells']) actions.setLayerFilter(layer, filter)
    actions.setAreaFilter({ type: 'watershed', id: 'HUC10:2101000201', name: 'Río de la Plata' })
    const all = REGISTRY.layers.map(({ id }) => id)
    // Twenty of each: more than anybody needs. The hard limit of the lists is higher than what the server takes when
    // every layer of every view was changed; the page then says "too large".
    for (let count = 0; count < 20; count += 1) {
      actions.addGroup({ name: `Group ${count}`, layers: all })
      actions.savePreset(`Preset ${count}`)
      actions.saveView(`View ${count}`)
    }
    const saved = persistedState(store.getState())
    expect(saved.views).toHaveLength(20)
    expect(LIMITS.saved).toBeGreaterThanOrEqual(20)
    expect(sanitize(saved, REGISTRY)).toEqual({ state: saved, dropped: [] })
    expect(depthOf(saved)).toBeLessThanOrEqual(SERVER_DEPTH)
    expect(new TextEncoder().encode(JSON.stringify(saved)).length).toBeLessThan(SERVER_BYTES)
  })
})
