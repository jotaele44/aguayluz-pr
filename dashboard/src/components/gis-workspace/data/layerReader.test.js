import { afterEach, describe, expect, it, vi } from 'vitest'
import { REGISTRY } from '../registry/index.js'
import { createWorkspaceStore } from '../state/workspaceStore.js'
import { outcomeOf } from './layerData.js'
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

function setUp({ manifest = EVERYTHING, wanted = REGISTRY.layers.map(({ id }) => id), now = () => NOW, ...input } = {}) {
  const store = createWorkspaceStore({ registry: REGISTRY, now })
  const reader = createLayerReader(REGISTRY, { now })
  const retries = Object.fromEntries(REGISTRY.layers.map(({ id }) => [id, () => {}]))
  const read = (more = {}) => {
    const state = store.getState()
    return reader({
      layers: store.select.layers(state), mode: state.mode, time: state.time, area: state.filters.area, statuses: state.statuses,
      answers: {}, failures: {}, damaged: new Set(), fetching: new Set(), manifest, wanted: new Set(wanted), retryOf: (id) => retries[id],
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

  it('say that some may be missing while their list cannot be read, and keep the number of the server', () => {
    const { entry } = setUp({ manifest: manifestWith(record('power_assets', { feature_count: 7 })), answers: { assets: ASSETS } })
    expect(entry('power_assets', { failures: { asset_rows: 'http_503' } }))
      .toMatchObject({ status: 'ready', error: null, partial: 'http_503', located: 1, total: 7 })
    const damaged = entry('power_assets', { answers: { assets: ASSETS, asset_rows: ROWS }, damaged: new Set(['asset_rows']) })
    expect(damaged).toMatchObject({ status: 'ready', partial: 'unreadable', located: 1, total: 7 })
    // Another layer of the same answers is not concerned, and neither is one that has nothing to show.
    expect(entry('municipios', { failures: { asset_rows: 'http_503' }, answers: { municipios: MUNICIPIOS } }).partial).toBeNull()
    expect(entry('power_assets', { answers: {}, failures: { assets: 'network', asset_rows: 'network' } })).toMatchObject({ status: 'error', partial: null })
  })

  it('are never fewer than the ones that were read', () => {
    const { entry } = setUp({ manifest: manifestWith(record('power_assets', { feature_count: 0 })), answers: { assets: ASSETS } })
    expect(entry('power_assets')).toMatchObject({ status: 'ready', located: 1, total: 1 })
  })
})

describe('the aquifers', () => {
  const outline = (polygon_id, group_key, disposition = 'RETAINED') => ({ ...area('', ''), properties: { polygon_id, group_key, disposition } })
  const aquifers = collection(outline(1, 'HA730:114:main'), outline(2, 'HA730:114:main'), outline(3, 'HA730:114:vieques'), outline(4, 'HA730:999:main', 'NOT_AQUIFER'))

  it('are counted by their records, not by their outlines', () => {
    const { entry } = setUp({
      manifest: manifestWith(record('aquifers', { feature_count: 159, located_count: 104, shape_count: 210 })), answers: { 'hydro:aquifers': aquifers },
    })
    const { features, located, total } = entry('aquifers')
    expect([features.length, located, total]).toEqual([3, 2, 159])
  })

  it('count an outline without a record for itself', () => {
    const [first, second] = [4711, 4712].map((id) => ({ ...area('', ''), properties: { id, kind: 'lake' } }))
    const { entry } = setUp({
      manifest: manifestWith(record('waterbodies', { feature_count: 2, shape_records: { exceptions: { 4711: null, 4712: null } } })),
      answers: { 'hydro:waterbodies': collection(first, second) },
    })
    expect(entry('waterbodies')).toMatchObject({ located: 2, total: 2 })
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

  // The server is asked for a little more than the dates (`windowReach`), so its own count is not the answer.
  it('of the dates a person chose are counted when the server sent all of them, and are not known otherwise', () => {
    const { entry, actions } = setUp({ manifest: manifestWith(record('service_events', { feature_count: 26391 })) })
    actions.setTime('density', { from: '2026-12-01', to: '2026-12-31' })
    const answer = { total: 742, offset: 0, items: EVENTS }
    expect(entry('service_events', { answers: { events: answer, assets: ASSETS } }))
      .toMatchObject({ status: 'ready', located: 1, total: 26391, totalInTime: null })
    const days = EVENTS.map((event) => ({ ...event, source_ref: 'EPA SDWIS VIOLATION pwsid=PR1 violation_id=1' }))
    const all = [...EVENTS, ...days, { ...days[0], event_id: 'E3', start_time: '2027-01-01T00:00:00Z' }]
    // Midnight UTC of the first of December is the evening before for any source, and that day for these two.
    expect(entry('service_events', { answers: { events: { total: 5, offset: 0, items: all }, assets: ASSETS } }))
      .toMatchObject({ status: 'ready', total: 26391, totalInTime: 3, raw: { length: 5 } })
    // Without chosen dates the answer is the list of the newest alone.
    expect(entry('service_events', { answers: { events: EVENTS, assets: ASSETS } }).totalInTime).toBeNull()
    const none = entry('service_events', { answers: { events: { total: 0, offset: 0, items: [] }, assets: ASSETS } })
    expect(none).toMatchObject({ status: 'ready', features: [], located: 0, total: 26391, totalInTime: 0 })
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

  describe('limit the Hazards mode by its own window', () => {
    const row = (id, start_at, more) => alert(id, start_at, more).properties
    const alerts = collection(alert('OLD', '2026-11-22T00:00:00Z'), alert('NEW', '2026-12-20T00:00:00Z'))
    const inHazards = (input) => {
      const all = setUp(input)
      all.actions.setMode('hazards')
      return all
    }

    it('which ends at the newest alert that has started, also at one without a place', () => {
      const { read } = inHazards({ answers: { alerts } })
      expect(read().time.hazard.to).toBe('2026-12-20T00:00:00.000Z')
      const rows = [row('NEXT', '2026-12-29T00:00:00Z'), row('NOWHERE', '2026-12-23T10:30:00Z'), alerts.features[1].properties]
      const { time, entries } = read({ answers: { alerts, alert_rows: rows } })
      expect(time.hazard).toMatchObject({ from: '2026-11-23T10:30:00.000Z', to: '2026-12-23T10:30:00.000Z' })
      expect(ids(entries.hazard_alerts.features, 'alert_id')).toEqual(['NEW'])
      // The rows tell the date alone. They are only the newest ones, so they make no list of the alerts without a place.
      expect(entries.hazard_alerts.unlocated).toEqual([])
    })

    it('for which an outage or an example says nothing', () => {
      const rows = [row('OUTAGE', '2026-12-23T00:00:00Z', { event_type: 'water_outage' }), row('SEED', '2026-12-22T00:00:00Z', { source_ref: 'seed://1' })]
      expect(inHazards({ answers: { alerts, alert_rows: rows } }).read().time.hazard.to).toBe('2026-12-20T00:00:00.000Z')
    })

    it('which may end too early while the newest rows cannot be read', () => {
      const { entry, actions } = inHazards({ answers: { alerts }, failures: { alert_rows: 'http_500' } })
      expect(entry('hazard_alerts')).toMatchObject({ status: 'ready', error: null, partial: 'http_500' })
      actions.setTime('hazard', { from: '2026-12-01', to: null })
      expect(entry('hazard_alerts').partial).toBeNull()
    })

    it('which moves on when an announced alert starts, and else stays the same object', () => {
      let clock = NOW
      const soon = '2026-12-23T19:30:00.000Z'
      const { read } = inHazards({ now: () => clock, answers: { alerts, alert_rows: [row('SOON', soon)] } })
      const before = read()
      expect(before.time.hazard.to).toBe('2026-12-20T00:00:00.000Z')
      clock += 60 * 60_000
      expect(read()).toBe(before)
      clock = Date.parse(soon)
      expect(read().time.hazard.to).toBe(soon)
    })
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

describe('an answer with damage in it', () => {
  afterEach(() => vi.restoreAllMocks())

  const taken = (name, data) => outcomeOf(name, { data, error: null })
  const GOOD = point(POWER)

  it.each([
    ['assets', null], ['assets', []], ['assets', { type: 'FeatureCollection' }], ['assets', { features: null }], ['assets', 'x'],
    ['asset_rows', null], ['asset_rows', { items: 5 }], ['alert_rows', { items: [] }],
    ['events', { total: 2 }], ['events', null], ['drought', { quality: null }], ['rainfall', { items: 'none' }],
    ['event_density', {}], ['event_density', { by_geoid: null }], ['hydro:well', { hello: 1 }], ['alerts', 7],
  ])('is a failed read when it is not what was asked for: %s, %j', (name, data) => {
    expect(taken(name, data)).toEqual({ answer: undefined, reason: 'unreadable', isDamaged: false })
  })

  it('is taken as it is when nothing is wrong with it', () => {
    for (const [name, data] of [['assets', ASSETS], ['asset_rows', ROWS], ['events', EVENTS], ['events', { total: 2, items: EVENTS }], ['event_density', { by_geoid: {} }]]) {
      expect(taken(name, data)).toEqual({ answer: data, reason: null, isDamaged: false })
      expect(taken(name, data).answer).toBe(data)
    }
    expect(outcomeOf('assets', { data: undefined, error: null })).toEqual({ answer: undefined, reason: null, isDamaged: false })
    expect(outcomeOf('assets', { data: ASSETS, error: new Error('HTTP 502 from /assets.geojson') })).toEqual({ answer: ASSETS, reason: 'http_502', isDamaged: false })
  })

  it('loses the entries that are no records, and says so', () => {
    const file = collection(GOOD, null, { type: 'Feature' }, { type: 'Feature', geometry: null, properties: null }, 5)
    const { answer, isDamaged } = taken('assets', file)
    expect([answer.features, isDamaged]).toEqual([[GOOD], true])
    expect(taken('assets', file).answer).toBe(answer)
    expect(taken('events', { total: 3, items: [null, EVENTS[0], 5] })).toMatchObject({ answer: { total: 3, items: [EVENTS[0]] }, isDamaged: true })
    expect(taken('asset_rows', [null, POWER])).toMatchObject({ answer: [POWER], isDamaged: true })
  })

  it('keeps a record whose place cannot be read as one without a place', () => {
    const properties = { asset_id: 'A9', asset_type: 'power' }
    const broken = [{ type: 'Feature', properties }, { type: 'Feature', geometry: { type: 'Point', coordinates: ['a', null] }, properties: { ...properties, asset_id: 'A8' } }]
    const { answer, isDamaged } = taken('assets', collection(GOOD, ...broken))
    expect(isDamaged).toBe(false)
    const { entry } = setUp({ answers: { assets: answer, asset_rows: [POWER, properties] } })
    const { features, unlocated, located, total } = entry('power_assets')
    expect([ids(features, 'asset_id'), ids(unlocated, 'asset_id'), located, total]).toEqual([['A1'], ['A9', 'A8'], 1, 3])
  })

  it('ends only its own layer, however strange it is, and is told once', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const strange = { ...EVENTS[0], linked_asset_ids: 'A1' }
    const { entry, read } = setUp({ answers: { assets: ASSETS, asset_rows: ROWS, events: [strange] } })
    expect(entry('service_events')).toMatchObject({ status: 'error', error: 'unreadable', features: [], located: null, total: null })
    expect(entry('service_events').retry).toBeTypeOf('function')
    expect(read().entries.power_assets).toMatchObject({ status: 'ready', located: 1 })
    expect(errors).toHaveBeenCalledTimes(1)
  })
})

it('remembers the last answer only', () => {
  let calls = 0
  const add = remember((a, b) => { calls += 1; return a + b })
  expect([add(1, 2), add(1, 2), add(2, 2), add(1, 2), add(NaN, 1), add(NaN, 1)]).toEqual([3, 3, 4, 3, NaN, NaN])
  expect(calls).toBe(4)
})
