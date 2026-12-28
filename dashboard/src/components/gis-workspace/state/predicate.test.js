import { describe, expect, it } from 'vitest'
import { effectiveTime } from './dates.js'
import { areaBasis, buildPredicate, classIdOf, countByValue, needsReview } from './predicate.js'
import { FIXTURE, layerOf } from './registry.fixture.js'
import { createWorkspaceStore } from './workspaceStore.js'

const wells = layerOf('wells')
const assets = layerOf('water_infrastructure')
const alerts = layerOf('hazard_alerts')
const events = layerOf('service_events')

/** The ids of the records that pass. */
const passing = (records, options) => {
  const test = buildPredicate(options)
  return records.filter((record) => test(record, { properties: record })).map((record) => record.id ?? record.asset_id ?? record.alert_id ?? record.event_id)
}

describe('no filter', () => {
  it('lets every record pass, also an empty one', () => {
    for (const filter of [undefined, null, {}]) {
      expect(buildPredicate({ layer: wells, filter })({})).toBe(true)
    }
    expect(buildPredicate({ layer: wells, filters: { area: null }, time: { hazard: null, density: null, rainfall: null }, group: null })({})).toBe(true)
  })
})

describe('classes', () => {
  const records = [{ id: 1, state: 'active' }, { id: 2, state: 'plugged' }, { id: 3, state: 'odd' }, { id: 4 }]

  it('are the ones the map draws, with "other" for the rest', () => {
    expect(records.map((record) => classIdOf(wells, record))).toEqual(['active', 'plugged', 'other', 'other'])
    expect(passing(records, { layer: wells, filter: { classes: ['active'] } })).toEqual([1])
    expect(passing(records, { layer: wells, filter: { classes: ['active', 'other'] } })).toEqual([1, 3, 4])
  })

  it('are null for a layer without classes, which no filter then matches', () => {
    expect(classIdOf({}, {})).toBeNull()
    expect(classIdOf({ classes: { classOf: () => undefined } }, {})).toBeNull()
    expect(buildPredicate({ layer: { ...wells, classes: null }, filter: { classes: ['active'] } })(records[0])).toBe(false)
  })
})

describe('text', () => {
  const records = [
    { asset_id: 'PRASA:001', asset_name: 'Represa Dos Bocas', operator: 'AEE', status: 'active' },
    { asset_id: 'PRASA:002', asset_name: 'Planta Peñuelas', operator: null, municipality: 'Ponce' },
    { asset_id: 'PRASA:003', asset_name: 'PENUELAS II', operator: ['AAA', 'PRASA'] },
    { asset_id: 'X-4' },
  ]
  const find = (text) => passing(records, { layer: assets, filter: { text } })

  it('is found in the title, the listed fields and the id, whatever the case and the accents', () => {
    expect(find('dos bocas')).toEqual(['PRASA:001'])
    expect(find('penuelas')).toEqual(['PRASA:002', 'PRASA:003'])
    expect(find('PEÑUELAS')).toEqual(['PRASA:002', 'PRASA:003'])
    expect(find('aee')).toEqual(['PRASA:001'])
    expect(find('aaa')).toEqual(['PRASA:003'])
    expect(find('prasa:00')).toEqual(['PRASA:001', 'PRASA:002', 'PRASA:003'])
    expect(find('x-4')).toEqual(['X-4'])
  })

  it('ignores spaces around it, and a field that is not listed', () => {
    expect(find('  bocas ')).toEqual(['PRASA:001'])
    expect(find('ponce')).toEqual([])
  })

  it('does not run from one field into the next, and does not find words that nobody wrote', () => {
    expect(find('bocas aee')).toEqual([])
    expect(find('null')).toEqual([])
    expect(find('undefined')).toEqual([])
  })

  it('takes every letter as itself', () => {
    expect(find('.*')).toEqual([])
    expect(find('(')).toEqual([])
  })
})

describe('values', () => {
  const records = [
    { id: 1, county: 'Ponce', depth: 30, tags: ['a', 'b'] }, { id: 2, county: 'Moca', depth: '30', tags: [] }, { id: 3, county: null, depth: 0, tags: null },
    { id: 4, county: '', depth: null }, { id: 5, county: 'ponce', depth: false },
  ]
  const having = (values) => passing(records, { layer: wells, filter: { values } })

  it('match any one of the wanted values, exactly', () => {
    expect(having({ county: ['Ponce'] })).toEqual([1])
    expect(having({ county: ['Ponce', 'Moca'] })).toEqual([1, 2])
    expect(having({ depth: [30] })).toEqual([1, 2])
    expect(having({ depth: [0] })).toEqual([3])
    expect(having({ depth: [false] })).toEqual([5])
  })

  it('match a member of a list', () => {
    expect(having({ tags: ['b'] })).toEqual([1])
  })

  it('know "nothing is known" as a value of its own', () => {
    expect(having({ county: [null] })).toEqual([3, 4])
    expect(having({ tags: [null] })).toEqual([2, 3, 4, 5])
    expect(having({ missing: [null] })).toEqual([1, 2, 3, 4, 5])
  })

  it('of several fields all have to match', () => {
    expect(having({ county: ['Ponce', 'Moca'], tags: ['a'] })).toEqual([1])
  })
})

describe('needs review and critical only', () => {
  const records = [
    { id: 1, review_status: 'needs_review' }, { id: 2, review_status: 'review' }, { id: 3, status: 'needs_review' }, { id: 4, review_status: 'accepted', status: 'active' }, { id: 5 },
    { id: 6, is_critical: true }, { id: 7, is_critical: 'true' },
  ]

  it('take only what a source says', () => {
    expect(passing(records, { layer: wells, filter: { needsReview: true } })).toEqual([1, 2, 3])
    expect(records.filter(needsReview).map(({ id }) => id)).toEqual([1, 2, 3])
    expect(passing(records, { layer: wells, filter: { criticalOnly: true } })).toEqual([6])
    expect(passing(records, { layer: wells, filter: { needsReview: true, criticalOnly: true } })).toEqual([])
  })
})

describe('time', () => {
  const december = { from: '2026-12-01', to: '2026-12-31' }
  const records = [
    { alert_id: 'first moment', start_at: '2026-12-01T00:00:00-04:00' },
    { alert_id: 'still November', start_at: '2026-12-01T03:59:59Z' },
    { alert_id: 'first day', start_at: '2026-12-01' },
    { alert_id: 'last moment', start_at: '2026-12-31T23:59:59-04:00' },
    { alert_id: 'still December', start_at: '2027-01-01T03:59:59Z' },
    { alert_id: 'last day', start_at: '2026-12-31' },
    { alert_id: 'next year', start_at: '2027-01-01T00:00:00-04:00' },
    { alert_id: 'next day', start_at: '2027-01-01' },
    { alert_id: 'undated', start_at: null },
    { alert_id: 'year', start_at: '2026' },
  ]

  it('counts days in Puerto Rico, for instants of every zone and for a date alone', () => {
    expect(passing(records, { layer: alerts, time: { hazard: december } })).toEqual([
      'first moment', 'first day', 'last moment', 'still December', 'last day',
    ])
  })

  it('leaves records without a readable date in as long as no window is set', () => {
    for (const hazard of [null, { from: null, to: null }]) expect(passing(records, { layer: alerts, time: { hazard } })).toHaveLength(records.length)
  })

  // Two import scripts write a day as midnight UTC. Read as an instant it is the evening before in Puerto Rico.
  it('takes the days of the two sources that write them as midnight UTC for days', () => {
    const SDWIS = 'EPA SDWIS VIOLATION pwsid=PR0004825 violation_id=69280'
    const OSHA = 'OSHA ENFORCEMENT activity_nr=347858987'
    const list = [
      { alert_id: 'violation on the first', start_at: '2026-12-01T00:00:00Z', source_ref: SDWIS },
      { alert_id: 'inspection on the last', start_at: '2026-12-31T00:00:00.000Z', source_ref: OSHA },
      { alert_id: 'violation of the next year', start_at: '2027-01-01T00:00:00Z', source_ref: SDWIS },
      { alert_id: 'warning at 8 PM on 30 November', start_at: '2026-12-01T00:00:00Z', source_ref: 'urn:oid:2.49.0.1.840.0.1' },
      { alert_id: 'warning at 8 PM on 31 December', start_at: '2027-01-01T00:00:00Z', source_ref: 'urn:oid:2.49.0.1.840.0.2' },
      { alert_id: 'violation with a time', start_at: '2027-01-01T03:00:00Z', source_ref: SDWIS },
    ]
    expect(passing(list, { layer: alerts, time: { hazard: december } })).toEqual([
      'violation on the first', 'inspection on the last', 'warning at 8 PM on 31 December', 'violation with a time',
    ])
    const month = (value) => passing(list, { layer: alerts, group: { layerId: alerts.id, field: 'month', value } })
    expect(month('2026-11')).toEqual(['warning at 8 PM on 30 November'])
    expect(month('2027-01')).toEqual(['violation of the next year'])
    expect(countByValue(alerts, list, 'month').map(({ value, count }) => [value, count]).sort()).toEqual([['2026-11', 1], ['2026-12', 4], ['2027-01', 1]])
    const service = { event_id: 'E', start_time: '2026-12-01T00:00:00Z', source_ref: SDWIS }
    expect(passing([service, { ...service, event_id: 'F', source_ref: 'FEMA DR DR4671' }], { layer: events, time: { density: december } })).toEqual(['E'])
  })

  it('has one window for alerts and another one for service events', () => {
    const event = { event_id: 'E', start_time: '2026-06-01' }
    expect(passing([event], { layer: events, time: { hazard: december, density: null } })).toEqual(['E'])
    expect(passing([event], { layer: events, time: { hazard: null, density: december } })).toEqual([])
    expect(passing(records, { layer: alerts, time: { hazard: null, density: december } })).toHaveLength(records.length)
    // A layer whose records have no date of their own does not follow any window.
    expect(passing([{ id: 1 }], { layer: wells, time: { hazard: december, density: december, rainfall: '2026-09-18' } })).toEqual([1])
  })

  it('shows the hazard window of the mode with what is announced for later', () => {
    const now = Date.parse('2026-12-23T18:00:00Z')
    const list = [
      { alert_id: 'newest', start_at: '2026-12-23T10:05:00-04:00' }, { alert_id: 'announced', start_at: '2026-12-24T04:00:00Z' },
      { alert_id: 'just inside', start_at: '2026-11-23T10:05:00-04:00' }, { alert_id: 'too old', start_at: '2026-11-23T10:04:59-04:00' },
    ]
    const time = effectiveTime({ mode: 'hazards', time: { hazard: null, density: null, rainfall: null } }, { alerts: list, now })
    expect(passing(list, { layer: alerts, time })).toEqual(['newest', 'announced', 'just inside'])
  })
})

describe('area', () => {
  const ponce = { type: 'municipio', id: '72113', name: 'Ponce' }
  const basin = { type: 'watershed', id: 'HUC10:2101000201', name: 'Río de la Plata' }

  it('finds a municipio by its name, alone, in a list or beside another one', () => {
    const records = [
      { asset_id: 1, municipality: 'Ponce' }, { asset_id: 2, municipality: 'PONCE ' }, { asset_id: 3, municipality: 'Juana Díaz/Ponce' }, { asset_id: 4, municipality: 'Moca' },
      { asset_id: 5, municipality: null }, { asset_id: 6 },
    ]
    expect(areaBasis(assets, ponce)).toBe('municipio')
    expect(passing(records, { layer: assets, filters: { area: ponce } })).toEqual([1, 2, 3])
    expect(passing([{ alert_id: 'A', municipalities: ['Moca', 'Ponce'] }, { alert_id: 'B', municipalities: [] }], { layer: alerts, filters: { area: ponce } })).toEqual(['A'])
    const accents = { type: 'municipio', id: 'x', name: 'Mayagüez' }
    expect(passing([{ asset_id: 7, municipality: 'Mayaguez' }], { layer: assets, filters: { area: accents } })).toEqual([7])
  })

  it('shows the chosen municipio on the layers of municipios', () => {
    const shapes = [{ id: 1, geoid: '72113', name: 'Ponce' }, { id: 2, geoid: '72097', name: 'Mayagüez' }]
    for (const id of ['municipios', 'municipio_status']) expect(passing(shapes, { layer: layerOf(id), filters: { area: ponce } }), id).toEqual([1])
  })

  it('finds a watershed by its code, its shape id and its record id', () => {
    const shapes = [{ id: 'HUC10:2101000201' }, { id: 'HUC10:2101000202' }, { id: 'HUC8:21010002' }]
    const watersheds = layerOf('watersheds')
    for (const id of ['2101000201', 'HUC10:2101000201', 'WATERSHED:HUC10:2101000201']) {
      expect(areaBasis(watersheds, { ...basin, id })).toBe('self')
      expect(passing(shapes, { layer: watersheds, filters: { area: { ...basin, id } } }), id).toEqual(['HUC10:2101000201'])
    }
    // The end of a code is not a code.
    expect(passing(shapes, { layer: watersheds, filters: { area: { ...basin, id: '000201' } } })).toEqual([])
  })

  it('takes the list of what lies inside when there is one', () => {
    const records = [{ asset_id: 'A', municipality: 'Ponce' }, { asset_id: 'B' }]
    const areaIndex = { water_infrastructure: ['B'], waterbodies: ['WATERBODY:NHD:9'], wells: [] }
    expect(areaBasis(assets, basin, areaIndex)).toBe('records')
    expect(passing(records, { layer: assets, filters: { area: basin }, areaIndex })).toEqual(['B'])
    // The better knowledge wins over the name.
    expect(passing(records, { layer: assets, filters: { area: ponce }, areaIndex })).toEqual(['B'])
    expect(passing([{ id: 9 }, { id: 8 }], { layer: layerOf('waterbodies'), filters: { area: basin }, areaIndex })).toEqual([9])
    // An empty list says that nothing lies inside; no list says that nobody knows.
    expect(passing([{ id: 1 }], { layer: wells, filters: { area: basin }, areaIndex })).toEqual([])
  })

  it('leaves a layer that cannot follow as it is, and says so', () => {
    expect(areaBasis(wells, ponce)).toBeNull()
    expect(areaBasis(assets, basin)).toBeNull()
    expect(areaBasis(assets, null)).toBeNull()
    expect(passing([{ asset_id: 1 }], { layer: assets, filters: { area: basin } })).toEqual([1])
  })
})

describe('the bars of a chart', () => {
  const list = [
    { alert_id: 1, severity: 5, start_at: '2026-12-01', municipalities: ['Rio Grande', 'Moca'] },
    { alert_id: 2, severity: 3, start_at: '2026-12-31T23:00:00-04:00', municipalities: ['Río Grande', 'Rio Grande'] },
    { alert_id: 3, severity: null, start_at: null, municipalities: [] },
  ]

  it('count what a record says, and "not known" as a bar of its own', () => {
    expect(countByValue(alerts, list, 'severity')).toEqual([{ value: 5, count: 1 }, { value: 3, count: 1 }, { value: null, count: 1 }])
    expect(countByValue(alerts, list, 'month')).toEqual([{ value: '2026-12', count: 2 }, { value: null, count: 1 }])
    expect(countByValue(alerts, [], 'severity')).toEqual([])
  })

  it('count a municipio once per record, under the spelling with its accents', () => {
    expect(countByValue(alerts, list, 'municipalities')).toEqual([{ value: 'Río Grande', count: 2 }, { value: 'Moca', count: 1 }, { value: null, count: 1 }])
  })

  it('read map features as well as rows', () => {
    const features = list.map((properties) => ({ type: 'Feature', properties }))
    expect(countByValue(alerts, features, 'municipalities')).toEqual(countByValue(alerts, list, 'municipalities'))
  })

  it('hold as many records as they select', () => {
    for (const field of ['class', 'severity', 'month', 'municipalities', 'start_at', 'gone']) {
      for (const { value, count } of countByValue(alerts, list, field)) {
        expect(passing(list, { layer: alerts, group: { layerId: alerts.id, field, value } }), `${field} ${value}`).toHaveLength(count)
      }
    }
  })
})

describe('a selected group', () => {
  const records = [{ id: 1, state: 'active', county: 'Ponce' }, { id: 2, state: 'plugged', county: 'Moca' }, { id: 3, state: 'odd', county: null }]
  const within = (group) => passing(records, { layer: wells, group })

  it('is a class of the legend, or the value of a chart bar', () => {
    expect(within({ layerId: 'wells', field: 'class', value: 'active' })).toEqual([1])
    expect(within({ layerId: 'wells', field: 'class', value: 'other' })).toEqual([3])
    expect(within({ layerId: 'wells', field: 'state', value: 'other' })).toEqual([3])
    expect(within({ layerId: 'wells', field: 'state', value: 'odd' })).toEqual([3])
    expect(within({ layerId: 'wells', field: 'county', value: 'Moca' })).toEqual([2])
    expect(within({ layerId: 'wells', field: 'county', value: null })).toEqual([3])
  })

  it('keeps to the class where a class means less than the stored value', () => {
    // Earthquakes are stored as service interruptions, and nobody may read them as such.
    const classOf = ({ event_type: type, source_ref: ref }) => (String(ref).startsWith('USGS-EQ:') ? 'earthquake' : type === 'service_interruption' ? type : 'other')
    const items = [{ id: 'service_interruption' }, { id: 'earthquake' }]
    const layer = { ...events, classes: { ...events.classes, field: 'event_type', items, fallback: { id: 'other' }, classOf } }
    const stored = [
      { id: 1, event_type: 'service_interruption', source_ref: 'https://example.test' },
      { id: 2, event_type: 'service_interruption', source_ref: 'USGS-EQ:1' },
      { id: 3, event_type: 'unknown' },
    ]
    const group = (field, value) => passing(stored, { layer, group: { layerId: layer.id, field, value } })
    for (const field of ['class', 'event_type']) {
      expect(group(field, 'service_interruption'), field).toEqual([1])
      expect(group(field, 'earthquake'), field).toEqual([2])
      expect(group(field, 'other'), field).toEqual([3])
    }
    expect(group('event_type', 'unknown')).toEqual([3])
    expect(passing(stored, { layer, filter: { classes: ['service_interruption'] } })).toEqual([1])
  })

  it('can be a month, as it is counted in Puerto Rico', () => {
    const list = [
      { alert_id: 1, start_at: '2027-01-01T03:59:59Z' }, { alert_id: 2, start_at: '2027-01-01T04:00:00Z' }, { alert_id: 3, start_at: '2026-12-05' },
      { alert_id: 4, start_at: '2026-12' }, { alert_id: 5, start_at: null },
    ]
    const month = (value) => passing(list, { layer: alerts, group: { layerId: alerts.id, field: 'month', value } })
    expect(month('2026-12')).toEqual([1, 3])
    expect(month('2027-01')).toEqual([2])
    // "2026-12" is no full date, so nobody reads one out of it.
    expect(month(null)).toEqual([4, 5])
  })

  it('finds a municipio by the same rule as the area filter', () => {
    const list = [
      { alert_id: 1, municipalities: ['Río Grande', 'Moca'] }, { alert_id: 2, municipalities: ['Rio Grande'] }, { alert_id: 3, municipalities: ['Río Grande/Luquillo'] },
      { alert_id: 4, municipalities: ['Moca'] }, { alert_id: 5, municipalities: [] },
    ]
    const at = (value) => passing(list, { layer: alerts, group: { layerId: alerts.id, field: 'municipalities', value } })
    const area = { type: 'municipio', id: '72119', name: 'Río Grande' }
    expect(at('Río Grande')).toEqual([1, 2, 3])
    expect(at('Río Grande')).toEqual(passing(list, { layer: alerts, filters: { area } }))
    expect(at('Río Grande')).toEqual(passing(list, { layer: alerts, filter: { values: { municipalities: ['Rio Grande'] } } }))
    expect(at(null)).toEqual([5])
  })

  it('without a value is what has no class, or no value', () => {
    const layer = { ...wells, classes: { ...wells.classes, classOf: ({ state }) => (state === 'active' ? 'active' : null) } }
    expect(passing(records, { layer, group: { layerId: 'wells', field: 'class', value: null } })).toEqual([2, 3])
    expect(passing(records, { layer, group: { layerId: 'wells', field: 'county', value: null } })).toEqual([3])
  })

  it('does not take the value of another field for a class', () => {
    const twins = [{ id: 1, state: 'active', county: 'Moca' }, { id: 2, state: 'plugged', county: 'active' }]
    expect(passing(twins, { layer: wells, group: { layerId: 'wells', field: 'county', value: 'active' } })).toEqual([2])
  })

  it('says nothing about another layer', () => {
    expect(within({ layerId: 'barrios', field: 'class', value: 'active' })).toEqual([1, 2, 3])
  })
})

describe('everything together', () => {
  it('has to match at once, with the filter that is in force in the store', () => {
    const store = createWorkspaceStore({ registry: FIXTURE })
    store.actions.setLayerVisible('hazard_alerts', true)
    store.actions.setLayerFilter('hazard_alerts', { classes: ['high'], text: 'flood' })
    store.actions.setAreaFilter({ type: 'municipio', id: 'Ponce', name: 'Ponce' })
    store.actions.setTime('hazard', { from: '2026-12-01', to: '2026-12-31' })
    const state = store.getState()
    const { filter } = store.select.layer(state, 'hazard_alerts')
    const good = { alert_id: 'yes', source_title: 'Flood Warning', severity: 'high', municipalities: ['Ponce'], start_at: '2026-12-10' }
    const records = [
      good, { ...good, alert_id: 'text', source_title: 'Heat' }, { ...good, alert_id: 'class', severity: 'low' }, { ...good, alert_id: 'area', municipalities: ['Moca'] },
      { ...good, alert_id: 'time', start_at: '2026-11-10' },
    ]
    expect(passing(records, { layer: alerts, filter, filters: state.filters, time: state.time })).toEqual(['yes'])
    // The filter may also stand on the layer it is asked for.
    expect(passing(records, { layer: { ...alerts, filter }, filters: state.filters, time: state.time })).toEqual(['yes'])
  })
})
