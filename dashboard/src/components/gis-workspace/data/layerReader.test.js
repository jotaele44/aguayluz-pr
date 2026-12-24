import { describe, expect, it } from 'vitest'
import { REGISTRY } from '../registry/index.js'
import { createWorkspaceStore } from '../state/workspaceStore.js'
import { createLayerReader, remember } from './layerReader.js'

const NOW = Date.UTC(2026, 11, 23, 18)
const point = (properties, coordinates = [-66.1, 18.4]) => ({ type: 'Feature', geometry: { type: 'Point', coordinates }, properties })
const collection = (...features) => ({ type: 'FeatureCollection', features })
const area = (geoid, name) => ({
  type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[-66, 18], [-66.1, 18], [-66, 18.1], [-66, 18]]] }, properties: { geoid, name },
})

const POWER = { asset_id: 'A1', asset_name: 'Palo Seco', asset_type: 'power', municipality: 'Cataño', review_status: 'needs_review' }
const TANK = { asset_id: 'A2', asset_name: 'Tanque', asset_type: 'water', asset_subtype: 'reservoir', municipality: 'Ponce', review_status: 'reviewed' }
const SITE = { asset_id: 'A3', asset_name: 'Río', asset_type: 'water', asset_subtype: 'stream', municipality: 'Ponce', review_status: 'reviewed' }
const NOWHERE = { asset_id: 'A4', asset_name: 'Ex', asset_type: 'power', municipality: null, review_status: 'reviewed' }
const ASSETS = collection(point(POWER), point(TANK, [-66.6, 18]), point(SITE, [-66.62, 18.02]))
const ROWS = [POWER, TANK, SITE, NOWHERE]
const MUNICIPIOS = collection(area('72113', 'Ponce'), area('72021', 'Bayamón'), area('72001', 'Adjuntas'))
const EVENTS = [
  { event_id: 'E1', linked_asset_ids: ['A1'], municipality: 'Cataño', start_time: '2026-12-01T00:00:00Z' },
  { event_id: 'E2', linked_asset_ids: [], municipality: null, start_time: '2026-12-02T00:00:00Z' },
]
const alert = (id, start_at, more) => point({ alert_id: id, module_id: 'WEATHER_HAZARD', event_type: 'hazard', severity: 2, start_at, ...more })

const record = (layer_id, more) => ({ layer_id, feature_count: 0, data_available: true, unavailable_reason: null, last_refresh: '2026-12-20', ...more })
const manifestWith = (...layers) => ({ status: 'ready', manifest: { layers }, error: null })
const EVERYTHING = manifestWith(...REGISTRY.layers.map(({ id }) => record(id)))

function setUp({ manifest = EVERYTHING, wanted = REGISTRY.layers.map(({ id }) => id), ...input } = {}) {
  const store = createWorkspaceStore({ registry: REGISTRY, now: () => NOW })
  const reader = createLayerReader(REGISTRY, { now: () => NOW })
  const retries = Object.fromEntries(REGISTRY.layers.map(({ id }) => [id, () => {}]))
  const read = (more = {}) => {
    const state = store.getState()
    return reader({
      layers: store.select.layers(state), mode: state.mode, time: state.time, area: state.filters.area, statuses: state.statuses,
      answers: {}, failures: {}, fetching: new Set(), manifest, wanted: new Set(wanted), retryOf: (id) => retries[id],
      ...input, ...more,
    })
  }
  return { store, read, actions: store.actions, entry: (id, more) => read(more).entries[id] }
}
const ids = (features, key) => features.map(({ properties }) => properties[key])

describe('the assets', () => {
  it('are shared out among their layers, those without a place included', () => {
    const { read } = setUp({ answers: { assets: ASSETS, asset_rows: ROWS } })
    const { power_assets: power, water_infrastructure: water, water_monitoring_sites: sites } = read().entries
    expect(ids(power.raw, 'asset_id')).toEqual(['A1', 'A4'])
    expect([ids(power.features, 'asset_id'), ids(power.unlocated, 'asset_id')]).toEqual([['A1'], ['A4']])
    expect([power.located, power.total, power.status]).toEqual([1, 2, 'ready'])
    expect([ids(water.features, 'asset_id'), ids(sites.features, 'asset_id')]).toEqual([['A2'], ['A3']])
    expect(power.features[0]).toBe(ASSETS.features[0])
  })

  it('are drawn before their list has arrived, and are not drawn again when it has', () => {
    const { entry } = setUp({ manifest: manifestWith(record('power_assets', { feature_count: 7 })) })
    const before = entry('power_assets', { answers: { assets: ASSETS } })
    expect([before.located, before.total, before.unlocated.length]).toEqual([1, 7, 0])
    const after = entry('power_assets', { answers: { assets: ASSETS, asset_rows: ROWS } })
    expect([after.located, after.total, after.unlocated.length]).toEqual([1, 2, 1])
    expect(after.features).toBe(before.features)
  })
})

describe('the events', () => {
  it('wait for the assets they are drawn at, and keep those without a place', () => {
    const { entry } = setUp({ manifest: manifestWith(record('service_events', { feature_count: 26391 })) })
    expect(entry('service_events', { answers: { events: EVENTS } }).status).toBe('loading')
    const { features, unlocated, raw, located, total } = entry('service_events', { answers: { events: EVENTS, assets: ASSETS } })
    expect([ids(features, 'event_id'), ids(unlocated, 'event_id'), raw.length, located]).toEqual([['E1'], ['E2'], 2, 1])
    // The server sends the newest 500 only and the manifest knows how many there are.
    expect(total).toBe(26391)
  })

  it('cannot be shown when the assets failed', () => {
    const { entry } = setUp({ answers: { events: EVENTS }, failures: { assets: 'http_500' } })
    expect(entry('service_events')).toMatchObject({ status: 'error', error: 'http_500', features: [], total: 0 })
  })
})

describe('the municipio fill', () => {
  const density = (by_geoid, unresolved_by_name) => ({ by_geoid, unresolved_by_name })
  const fill = (subject, answer, answers = { municipios: MUNICIPIOS }) => {
    const { actions, entry } = setUp()
    actions.setSubject('municipio_status', subject)
    return entry('municipio_status', { answers: { ...answers, [subject]: answer } })
  }
  const values = ({ features }) => Object.fromEntries(features.map(({ properties: p }) => [p.name, [p.value, p.class]]))

  it('gives each municipio its newest drought category', () => {
    const rows = [
      { site_no: '72113', value: 1, observed_date: '2026-12-08' }, { site_no: '72113', value: 3, observed_date: '2026-12-15' },
      { site_no: '72021', value: -1, observed_date: '2026-12-15' }, { site_no: '72001', value: null, observed_date: '2026-12-15' },
    ]
    const entry = fill('drought', { items: rows })
    expect(values(entry)).toEqual({ Ponce: [3, 'drought_d3'], 'Bayamón': [-1, 'drought_none'], Adjuntas: [null, 'other'] })
    expect(entry.features[0].properties).toMatchObject({ geoid: '72113', subject: 'drought' })
    expect([entry.dataDate, entry.payload.items]).toEqual(['2026-12-15', rows])
  })

  it('takes a municipio that the event count does not name for zero, but only when every name was found', () => {
    expect(values(fill('event_density', density({ 72113: 12 }, { __NULL__: 789 })))).toMatchObject({ Ponce: [12, 'events_1'], Adjuntas: [0, 'events_none'] })
    expect(values(fill('event_density', density({ 72113: 12 }, {})))).toMatchObject({ Adjuntas: [0, 'events_none'] })
    expect(values(fill('event_density', density({ 72113: 12 }, { __NULL__: 1, Poncee: 3 })))).toMatchObject({ Ponce: [12, 'events_1'], Adjuntas: [null, 'other'] })
  })

  it('leaves a municipio without a rainfall value open, and names the day of the data', () => {
    const entry = fill('rainfall', { data_date: '2026-12-21', items: [{ geoid: '72113', obs_mean_in: 0 }, { geoid: '72021', obs_mean_in: null }] })
    expect(values(entry)).toEqual({ Ponce: [0, 'rain_0'], 'Bayamón': [null, 'other'], Adjuntas: [null, 'other'] })
    expect(entry.dataDate).toBe('2026-12-21')
  })

  it('claims nothing about any municipio when its subject has no value at all or failed', () => {
    expect(fill('drought', { items: [] })).toMatchObject({ status: 'empty', features: [], raw: [] })
    const { entry } = setUp({ answers: { municipios: MUNICIPIOS }, failures: { drought: 'network' } })
    expect(entry('municipio_status')).toMatchObject({ status: 'error', error: 'network', features: [] })
  })

  it('is as available as the subject it shows', () => {
    const subjects = [
      { subject_id: 'drought', data_available: false, unavailable_reason: 'No drought readings.', last_refresh: null },
      { subject_id: 'rainfall', data_available: true, unavailable_reason: null, last_refresh: '2026-12-21' },
    ]
    const { entry, actions } = setUp({
      manifest: manifestWith(record('municipio_status', { feature_count: 78, subjects })),
      answers: { municipios: MUNICIPIOS, drought: { items: [] } },
    })
    expect(entry('municipio_status')).toMatchObject({ status: 'unavailable', error: 'No drought readings.', total: null, dataDate: null })
    actions.setSubject('municipio_status', 'rainfall')
    expect(entry('municipio_status')).toMatchObject({ status: 'loading', dataDate: '2026-12-21', total: 78 })
  })
})

describe('the status of a layer', () => {
  const NOTHING = { alerts: collection() }
  const FULL = { alerts: collection(alert('X1', '2026-12-20T00:00:00Z')) }
  const missing = manifestWith(record('hazard_alerts', { feature_count: null, data_available: false, unavailable_reason: 'The file is not on this server.' }))
  const loading = { status: 'loading', manifest: null, error: null }
  const broken = { status: 'error', manifest: null, error: 'http_500' }

  it.each([
    ['is not asked for', { wanted: [], answers: {} }, 'idle', null],
    ['is on its way', { answers: {} }, 'loading', null],
    ['has records', { answers: FULL }, 'ready', null],
    ['has records and its last read failed', { answers: FULL, failures: { alerts: 'network' } }, 'ready', 'network'],
    ['failed', { failures: { alerts: 'http_503' } }, 'error', 'http_503'],
    ['is not in the saved copy', { failures: { alerts: 'offline' } }, 'unavailable', 'offline'],
    ['has no file', { answers: NOTHING, manifest: missing }, 'unavailable', 'The file is not on this server.'],
    ['is empty and the server says so', { answers: NOTHING }, 'empty', null],
    ['is empty before the server has said anything', { answers: NOTHING, manifest: loading }, 'loading', null],
    ['is empty and the server cannot say why', { answers: NOTHING, manifest: broken }, 'error', 'http_500'],
  ])('when it %s', (_, input, status, error) => {
    expect(setUp(input).entry('hazard_alerts')).toMatchObject({ status, error })
  })

  it.each([['has said nothing yet', loading], ['cannot say anything', broken]])(
    'is "empty" when other layers found their records in the same file, also when the server %s',
    (_, manifest) => {
      const { entry } = setUp({ manifest })
      const answers = { assets: ASSETS, asset_rows: ROWS }
      expect(entry('other_assets', { answers })).toMatchObject({ status: 'empty', error: null, located: 0, total: 0 })
      // Without the list of all assets there may be some that have no place.
      expect(entry('other_assets', { answers: { assets: ASSETS } })).toMatchObject({ status: manifest.status, total: null })
    },
  )

  it('stays "empty" when a later read fails', () => {
    expect(setUp({ answers: NOTHING, failures: { alerts: 'network' } }).entry('hazard_alerts')).toMatchObject({ status: 'empty', error: 'network', located: 0 })
  })

  it('is not "empty" when the server has records and none of them has a place', () => {
    const { entry } = setUp({ answers: NOTHING, manifest: manifestWith(record('hazard_alerts', { feature_count: 3 })) })
    expect(entry('hazard_alerts')).toMatchObject({ status: 'ready', located: 0, total: 3, features: [] })
  })

  it('never turns something unknown into a number', () => {
    const { entry } = setUp({ manifest: missing, failures: {}, answers: {}, wanted: [] })
    expect(entry('hazard_alerts')).toMatchObject({ status: 'unavailable', located: null, total: null })
    expect(setUp({ manifest: loading }).entry('hazard_alerts')).toMatchObject({ located: null, total: null })
  })

  it('says when the map could not draw a layer that has its data', () => {
    const { store, entry } = setUp({ answers: FULL })
    store.actions.setStatus('hazard_alerts', { state: 'error', reason: 'not_drawn' })
    expect(entry('hazard_alerts')).toMatchObject({ status: 'error', error: 'not_drawn' })
  })

  it('of a picture from the network is what the map says, while it is shown', () => {
    const { store, entry, actions } = setUp()
    store.actions.setStatus('nws_radar', { state: 'error', reason: 'http_502', at: '2026-12-23T18:00:00Z' })
    expect(entry('nws_radar')).toMatchObject({ status: 'idle', error: null })
    actions.setLayerVisible('nws_radar', true)
    expect(entry('nws_radar')).toMatchObject({ status: 'error', error: 'http_502', dataDate: '2026-12-23T18:00:00Z', total: null })
  })
})

describe('filters', () => {
  it('choose what is drawn and leave the records as they were read', () => {
    const { actions, entry } = setUp({ answers: { assets: ASSETS, asset_rows: [...ROWS, { ...NOWHERE, asset_id: 'A5', review_status: 'needs_review' }] } })
    actions.setLayerFilter('power_assets', { needsReview: true })
    const { features, unlocated, raw, total } = entry('power_assets')
    expect([ids(features, 'asset_id'), ids(unlocated, 'asset_id'), raw.length, total]).toEqual([['A1'], ['A5'], 3, 3])
    actions.setLayerFilter('power_assets', { text: 'nothing like this' })
    expect(entry('power_assets')).toMatchObject({ features: [], unlocated: [], status: 'ready', located: 1 })
  })

  it('limit the alerts of the Hazards mode to the 30 days before the newest one', () => {
    const alerts = collection(alert('OLD', '2026-10-01T00:00:00Z'), alert('NEW', '2026-12-20T00:00:00Z'), alert('NEXT', '2026-12-29T00:00:00Z'))
    const { actions, read } = setUp({ answers: { alerts } })
    expect(ids(read().entries.hazard_alerts.features, 'alert_id')).toEqual(['OLD', 'NEW', 'NEXT'])
    actions.setMode('hazards')
    const { entries, time } = read()
    expect(ids(entries.hazard_alerts.features, 'alert_id')).toEqual(['NEW', 'NEXT'])
    expect(time.hazard).toMatchObject({ to: '2026-12-20T00:00:00.000Z' })
    expect(entries.hazard_alerts.raw).toHaveLength(3)
  })

  it('follow the municipio chosen as the area', () => {
    const { actions, entry } = setUp({ answers: { assets: ASSETS, asset_rows: ROWS } })
    actions.setAreaFilter({ type: 'municipio', id: '72113', name: 'Ponce' })
    expect([entry('water_infrastructure').features.length, entry('power_assets').features.length]).toEqual([1, 0])
  })
})

describe('what did not change', () => {
  const answers = { assets: ASSETS, asset_rows: ROWS, municipios: MUNICIPIOS, drought: { items: [{ site_no: '72113', value: 1 }] }, alerts: collection(alert('X1', '2026-12-20T00:00:00Z')) }

  it('stays the same object, so that nothing is drawn again', () => {
    const { store, read, actions } = setUp({ answers })
    const before = read()
    actions.setLayerOpacity('power_assets', 0.4)
    actions.setLayerVisible('barrios', true)
    actions.select({ layerId: 'power_assets', recordType: 'asset', recordId: 'A1', featureId: 'A1', lngLat: null })
    store.actions.setStatus('osm', 'ready')
    expect(read()).toBe(before)
  })

  it('stays the same list under a filter that lets the same records through', () => {
    const { actions, entry } = setUp({ answers })
    const before = entry('power_assets').features
    actions.setLayerFilter('power_assets', { text: 'palo' })
    expect(entry('power_assets').features).toBe(before)
  })

  it('stays the same for every other layer when one changes', () => {
    const { actions, read } = setUp({ answers })
    const before = read().entries
    actions.setLayerFilter('power_assets', { text: 'nothing' })
    const after = read().entries
    const changed = Object.keys(after).filter((id) => after[id] !== before[id])
    expect(changed).toEqual(['power_assets'])
  })

  it('stays the same for the map while only what is said about the layers changes', () => {
    const { actions, read } = setUp({ answers })
    const before = read()
    const reading = read({ fetching: new Set(['alerts']) })
    expect(reading).not.toBe(before)
    expect(reading.features).toBe(before.features)

    actions.setLayerFilter('power_assets', { text: 'nothing' })
    const after = read()
    expect(after.features).not.toBe(before.features)
    expect(after.features.power_assets).toBe(after.entries.power_assets.features)
    expect(after.features.municipios).toBe(before.features.municipios)
  })
})

it('remembers the last answer only', () => {
  let calls = 0
  const add = remember((a, b) => { calls += 1; return a + b })
  expect([add(1, 2), add(1, 2), add(2, 2), add(1, 2), add(NaN, 1), add(NaN, 1)]).toEqual([3, 3, 4, 3, NaN, NaN])
  expect(calls).toBe(4)
})
