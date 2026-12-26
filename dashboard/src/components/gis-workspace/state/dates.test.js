import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  HAZARD_DAYS, addDays, dateLabel, dateStanding, effectiveTime, hazardWindow, isDay, puertoRicoDay, readDate, sortByDate,
  tallyDates, windowBounds, windowQuery, windowTest,
} from './dates.js'

const ms = (iso) => Date.parse(iso)
const NOW = ms('2026-12-23T18:00:00Z')
const alert = (id, start) => ({ alert_id: id, start_at: start })
const ids = (records) => records.map((record) => record.alert_id)

describe('reading a date', () => {
  it('takes a date with a time and a zone as an instant', () => {
    const instant = { day: '2026-12-23', start: ms('2026-12-23T14:05:00Z'), end: ms('2026-12-23T14:05:00Z'), hasTime: true }
    for (const written of ['2026-12-23T10:05:00-04:00', '2026-12-23T14:05:00Z', '2026-12-23 14:05Z', '2026-12-23T16:05:00+0200', ' 2026-12-23T14:05:00.000z ']) {
      expect(readDate(written), written).toEqual(instant)
    }
    expect(readDate('2026-12-23T14:05:00.1234567Z').start).toBe(instant.start + 123)
  })

  it('reads every part of a time and of a zone', () => {
    for (const [written, utc] of [
      ['2026-12-23T14:05:09.25Z', '2026-12-23T14:05:09.250Z'], ['2026-12-23T23:59:59Z', '2026-12-23T23:59:59Z'],
      ['2026-12-23T10:00:00+05:45', '2026-12-23T04:15:00Z'], ['2026-12-23T10:00:00-02:30', '2026-12-23T12:30:00Z'],
      ['2026-12-23T10:00:00+14:00', '2026-12-22T20:00:00Z'], ['2026-12-23T10:00:00+00:59', '2026-12-23T09:01:00Z'],
    ]) expect(readDate(written).start, written).toBe(ms(utc))
  })

  it('takes a date alone as that whole day in Puerto Rico, never as midnight UTC', () => {
    const day = readDate('2026-12-23')
    expect(day).toEqual({ day: '2026-12-23', start: ms('2026-12-23T04:00:00Z'), end: ms('2026-12-24T03:59:59.999Z'), hasTime: false })
    // Midnight UTC is still the evening of the day before.
    expect(puertoRicoDay(ms('2026-12-23T00:00:00Z'))).toBe('2026-12-22')
  })

  it('uses only the day of a time without a zone, because nobody knows which instant it is', () => {
    expect(readDate('2026-12-23T23:30:00')).toEqual(readDate('2026-12-23'))
  })

  it('gives the Puerto Rico day of an instant, also at the turn of a year and on 29 February', () => {
    expect(readDate('2027-01-01T03:59:59Z').day).toBe('2026-12-31')
    expect(readDate('2027-01-01T04:00:00Z').day).toBe('2027-01-01')
    expect(readDate('2026-12-31T23:59:59-04:00').day).toBe('2026-12-31')
    expect(readDate('2028-03-01T00:30:00Z').day).toBe('2028-02-29')
    // No daylight saving: the offset is the same in July.
    expect(readDate('2026-07-01T03:59:59Z').day).toBe('2026-06-30')
  })

  it('reads nothing into what is not a full date', () => {
    for (const written of [
      null, undefined, '', ' ', 'soon', '1972', '2026-12', '12/23/2026', '2026-13-01', '2026-02-30', '2027-02-29', '2026-12-23T24:00:00Z',
      '2026-12-23T10:60:00Z', '2026-12-23T10:00:60Z', '2026-12-23T10:00:00+15:00', '2026-12-23T10:00:00+05:60', '2026-12-23T', '0001-01-01T00:00:00Z', 20261223, NaN, {}, ['2026-12-23'], new Date(NOW),
    ]) {
      expect(readDate(written), String(written)).toBeNull()
      expect(isDay(written), String(written)).toBe(false)
    }
    expect(isDay('2026-12-23')).toBe(true)
    expect(isDay('2026-12-23T10:05:00-04:00')).toBe(false)
  })

  it('counts days over the end of a month and of a year', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2027-01-15', -30)).toBe('2026-12-16')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
  })
})

describe('the hazard window', () => {
  it('is the 30 days that end at the newest record that has started', () => {
    const records = [alert('a', '2026-12-01T00:00:00Z'), alert('b', '2026-12-23T10:05:00-04:00'), alert('c', '2026-11-02T00:00:00Z')]
    expect(HAZARD_DAYS).toBe(30)
    expect(hazardWindow(records, { now: NOW })).toEqual({
      from: '2026-11-23T14:05:00.000Z', to: '2026-12-23T14:05:00.000Z', announced: true,
    })
    expect(hazardWindow(records, { now: new Date(NOW) })).toEqual(hazardWindow(records, { now: NOW }))
  })

  it('never ends at a record that is announced for later, and still shows it', () => {
    const records = [alert('started', '2026-12-20T00:00:00Z'), alert('later', '2026-12-24T04:00:00Z')]
    const window = hazardWindow(records, { now: NOW })
    expect(window.to).toBe('2026-12-20T00:00:00.000Z')
    expect(windowTest(window)('2026-12-24T04:00:00Z')).toBe(true)
    expect(dateStanding('2026-12-24T04:00:00Z', { window, now: NOW })).toBe('announced')
    // When its time has come the same record ends the window.
    expect(hazardWindow(records, { now: ms('2026-12-24T04:00:00Z') }).to).toBe('2026-12-24T04:00:00.000Z')
  })

  it('is made of days when the newest record is a date alone', () => {
    const window = hazardWindow([alert('a', '2026-12-22'), alert('b', '2026-12-21T10:00:00Z')], { now: NOW })
    expect(window).toEqual({ from: '2026-11-23', to: '2026-12-22', announced: true })
    // Thirty days, the first and the last one whole.
    const test = windowTest(window)
    expect(test('2026-11-23')).toBe(true)
    expect(test('2026-11-22')).toBe(false)
    expect(test('2026-12-22T23:59:59-04:00')).toBe(true)
  })

  it('counts a date alone as started from the first moment of its day', () => {
    expect(hazardWindow([alert('a', '2026-12-24')], { now: ms('2026-12-24T03:59:59Z') })).toBeNull()
    expect(hazardWindow([alert('a', '2026-12-24')], { now: ms('2026-12-24T04:00:00Z') }).to).toBe('2026-12-24')
  })

  it('crosses the turn of a year', () => {
    const window = hazardWindow([alert('a', '2027-01-10T12:00:00-04:00')], { now: ms('2027-01-11T00:00:00Z') })
    expect(window.from).toBe('2026-12-11T16:00:00.000Z')
    expect(windowTest(window)('2026-12-31')).toBe(true)
  })

  it('is missing when no record has started or none has a readable date', () => {
    for (const records of [[], [alert('a', '2027-01-01')], [alert('a', null), alert('b', '1972')]]) {
      expect(hazardWindow(records, { now: NOW })).toBeNull()
    }
  })

  it('reads map features as well as rows', () => {
    const feature = { type: 'Feature', properties: alert('a', '2026-12-23') }
    expect(hazardWindow([feature], { now: NOW }).to).toBe('2026-12-23')
  })
})

describe('the time in force', () => {
  const alerts = [alert('a', '2026-12-23')]
  const none = { hazard: null, density: null, rainfall: null }

  it('has a window of its own in Hazards only', () => {
    expect(effectiveTime({ mode: 'hazards', time: none }, { alerts, now: NOW }).hazard).toEqual(hazardWindow(alerts, { now: NOW }))
    expect(effectiveTime({ mode: 'overview', time: none }, { alerts, now: NOW })).toEqual(none)
  })

  it('is no window as long as the alerts are not there', () => {
    for (const missing of [undefined, null, []]) {
      expect(effectiveTime({ mode: 'hazards', time: none }, { alerts: missing, now: NOW })).toEqual(none)
    }
  })

  it('keeps what a person chose', () => {
    const time = { hazard: { from: '2026-01-01', to: '2026-01-31' }, density: { from: '2026-02-01', to: null }, rainfall: '2026-09-18' }
    expect(effectiveTime({ mode: 'hazards', time }, { alerts, now: NOW })).toEqual(time)
  })
})

describe('a chosen window', () => {
  const january = { from: '2026-01-01', to: '2026-01-31' }

  it('covers its days whole, in Puerto Rico', () => {
    const test = windowTest(january)
    expect(windowBounds(january)).toEqual({ start: ms('2026-01-01T04:00:00Z'), end: ms('2026-02-01T03:59:59.999Z') })
    expect(test('2026-01-31T23:59:59-04:00')).toBe(true)
    expect(test('2026-02-01T00:00:00-04:00')).toBe(false)
    expect(test('2026-02-01T03:00:00Z')).toBe(true) // still 31 January on the island
    expect(test('2026-01-01T03:59:00Z')).toBe(false) // still 31 December
    expect(test('2026-01-31')).toBe(true)
    expect(test('2026-02-01')).toBe(false)
  })

  it('without an end holds every record, also one without a date', () => {
    const everything = { from: null, to: null }
    for (const value of ['1955-01-01', '2026-12-23T10:05:00-04:00', '2099-01-01', '1972', null]) expect(windowTest(everything)(value), value).toBe(true)
    const records = [alert('a', '1955-01-01'), alert('b', null), alert('c', '2026-12-24')]
    expect(tallyDates(records, { window: everything, now: NOW })).toEqual({ inside: 1, announced: 1, outside: 0, undated: 1 })
    expect(windowQuery(everything)).toEqual({ since: null, until: null })
    // It is a choice, so Hazards does not put its own window in its place.
    const time = { hazard: everything, density: null, rainfall: null }
    expect(effectiveTime({ mode: 'hazards', time }, { alerts: records, now: NOW })).toEqual(time)
  })

  it('takes a date alone when any part of its day lies inside', () => {
    const noon = { from: '2026-01-05T12:00:00-04:00', to: '2026-01-06T12:00:00-04:00' }
    expect(['2026-01-04', '2026-01-05', '2026-01-06', '2026-01-07'].map(windowTest(noon))).toEqual([false, true, true, false])
  })

  it('holds its very first and its very last moment', () => {
    const hour = { from: '2026-01-05T12:00:00Z', to: '2026-01-05T13:00:00Z' }
    expect(['2026-01-05T11:59:59Z', hour.from, hour.to, '2026-01-05T13:00:01Z'].map(windowTest(hour))).toEqual([false, true, true, false])
  })

  it('may be open on one side', () => {
    expect(windowTest({ from: '2026-01-31', to: null })('2030-01-01')).toBe(true)
    expect(windowTest({ from: null, to: '2026-01-31' })('1990-01-01')).toBe(true)
    expect(windowTest(null)('1990-01-01')).toBe(true)
  })

  it('shows an announced record only when it reaches that far', () => {
    expect(windowTest({ from: '2026-12-01', to: '2026-12-23' })('2026-12-24')).toBe(false)
    expect(windowTest({ from: '2026-12-01', to: '2026-12-31' })('2026-12-24')).toBe(true)
  })

  it('becomes first and last moments for a server that compares instants', () => {
    expect(windowQuery(january)).toEqual({ since: '2026-01-01T04:00:00.000Z', until: '2026-02-01T03:59:59.999Z' })
    expect(windowQuery({ from: '2026-01-01', to: null })).toEqual({ since: '2026-01-01T04:00:00.000Z', until: null })
    expect(windowQuery(null)).toEqual({ since: null, until: null })
  })
})

describe('counting', () => {
  const records = [
    alert('in', '2026-12-10T00:00:00Z'), alert('day', '2026-12-11'), alert('old', '2020-01-01'), alert('later', '2026-12-30'),
    alert('none', null), alert('year', '1972'), alert('placeholder', '0001-01-01T00:00:00Z'), { alert_id: 'no field' },
  ]

  it('gives every record exactly one place', () => {
    const window = { from: '2026-12-01', to: '2026-12-23', announced: true }
    const tally = tallyDates(records, { window, now: NOW })
    expect(tally).toEqual({ inside: 2, announced: 1, outside: 1, undated: 4 })
    expect(Object.values(tally).reduce((sum, count) => sum + count)).toBe(records.length)
  })

  it('counts what starts at this very moment as started', () => {
    expect(dateStanding('2026-12-23T18:00:00Z', { now: NOW })).toBe('inside')
    expect(dateStanding('2026-12-23T18:00:00.001Z', { now: NOW })).toBe('announced')
  })

  it('counts records without a readable date also when no window is set', () => {
    expect(tallyDates(records, { now: NOW })).toEqual({ inside: 3, announced: 1, outside: 0, undated: 4 })
  })

  it('leaves a record without a readable date out of every window that has a limit', () => {
    for (const window of [{ from: '1900-01-01', to: '2100-01-01' }, { from: '1900-01-01', to: null }, { from: null, to: '2100-01-01' }]) {
      for (const value of [null, '1972', '2026-02-30']) expect(windowTest(window)(value)).toBe(false)
    }
  })
})

describe('order and words', () => {
  const records = [
    alert('undated', null), alert('morning', '2026-12-23T08:00:00-04:00'), alert('day', '2026-12-23'), alert('evening', '2026-12-23T22:00:00-04:00'),
    alert('before', '2026-12-22'), alert('year', '1972'),
  ]

  it('puts the newest first, a date alone after the timed records of its day, and undated ones last', () => {
    expect(ids(sortByDate(records))).toEqual(['evening', 'morning', 'day', 'before', 'undated', 'year'])
    expect(ids(sortByDate(records, { newestFirst: false }))).toEqual(['before', 'morning', 'evening', 'day', 'undated', 'year'])
    expect(ids(records)[0]).toBe('undated') // the list itself is not touched
  })

  it('sorts by day, then by the time within a day, and leaves equal ones in the order they came', () => {
    const at = (id, time) => alert(id, `2026-12-23T${time}:00-04:00`)
    const mixed = [
      at('noon', '12:00'), alert('the 22nd', '2026-12-22'), alert('day 1', '2026-12-23'), at('dawn', '06:00'), alert('the 24th', '2026-12-24'), at('night', '22:00'),
      alert('the 21st', '2026-12-21'), alert('day 2', '2026-12-23'), at('also noon', '12:00'), at('nine', '09:00'),
    ]
    expect(ids(sortByDate(mixed))).toEqual(['the 24th', 'night', 'noon', 'also noon', 'nine', 'dawn', 'day 1', 'day 2', 'the 22nd', 'the 21st'])
    expect(ids(sortByDate(mixed, { newestFirst: false }))).toEqual(['the 21st', 'the 22nd', 'dawn', 'nine', 'noon', 'also noon', 'night', 'day 1', 'day 2', 'the 24th'])
  })

  it('writes the Puerto Rico day, with a time only when the record has one', () => {
    expect(dateLabel('2026-12-23')).toBe('Dec 23, 2026')
    expect(dateLabel('2027-01-01T03:59:00Z')).toMatch(/^Dec 31, 2026, 11:59\sPM$/)
    expect(dateLabel('2026-12-23', 'es-PR')).toMatch(/2026/)
    expect(dateLabel('2026-12-23T10:05:00', 'en')).toBe('Dec 23, 2026')
  })

  it('shows what is no full date as it is written, and says nothing for a missing one', () => {
    expect(dateLabel('1972')).toBe('1972')
    expect(dateLabel(1972)).toBe('1972')
    expect(dateLabel(' 1972 ')).toBe('1972')
    for (const missing of [null, undefined, '', '  ', '0001-01-01T00:00:00Z', {}]) expect(dateLabel(missing)).toBeNull()
  })
})

describe('on a computer in another time zone', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('gives the same answers', () => {
    for (const zone of ['Pacific/Auckland', 'America/Los_Angeles', 'UTC']) {
      vi.stubEnv('TZ', zone)
      expect(readDate('2026-12-23').start, zone).toBe(ms('2026-12-23T04:00:00Z'))
      expect(dateLabel('2026-12-23'), zone).toBe('Dec 23, 2026')
      expect(dateLabel('2026-12-23T03:00:00Z'), zone).toMatch(/^Dec 22, 2026/)
    }
  })
})
