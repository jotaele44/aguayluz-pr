// Dates as the workspace reads them (build contract, section 15). A value with a time and a zone is an instant. A
// value with only a date is that whole day in Puerto Rico: read as midnight UTC it would show the day before.
// Nothing here fills in a month, a day or a time that the record does not give. A date of a record is read with
// `recordDate`, `recordDateValue` or `recordDateLabel`: two sources write their days as midnight UTC.

export const HAZARD_DAYS = 30

const DAY_MS = 24 * 60 * 60 * 1000
// Puerto Rico is 4 hours behind UTC all year; it has no daylight saving.
const BEHIND_UTC_MS = 4 * 60 * 60 * 1000
const TIME_ZONE = 'America/Puerto_Rico'

const WRITTEN = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:\.(\d{1,9}))?)?(Z|[+-]\d\d:?\d\d)?)?$/i
// Some feeds write the year 1 for "no date".
const PLACEHOLDER = /^0\d{3}-/

/** The Puerto Rico day of an instant, 'YYYY-MM-DD'. */
export const puertoRicoDay = (ms) => new Date(ms - BEHIND_UTC_MS).toISOString().slice(0, 10)

const midnightUtc = (day) => Date.parse(`${day}T00:00:00Z`)

/** The calendar day `count` days after `day` (before it when negative). */
export const addDays = (day, count) => new Date(midnightUtc(day) + count * DAY_MS).toISOString().slice(0, 10)

function zoneMs(zone) {
  if (/^z$/i.test(zone)) return 0
  const [, sign, hours, minutes] = /^([+-])(\d\d):?(\d\d)$/.exec(zone)
  if (Number(hours) > 14 || Number(minutes) > 59) return null
  return (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes)) * 60_000
}

/**
 * Reads a date as it is written in the data, or returns null when it is not a full date.
 * `{ day, start, end, hasTime }`: the Puerto Rico day, and the first and last millisecond the value covers. They are
 * equal for an instant and a day apart for a date alone. A time without a zone names no instant, so only its day counts.
 */
export function readDate(value) {
  const parts = typeof value === 'string' ? WRITTEN.exec(value.trim()) : null
  if (!parts || PLACEHOLDER.test(parts[0])) return null
  const [, year, month, date, hour, minute, second = '0', fraction = '', zone] = parts
  const day = `${year}-${month}-${date}`
  const midnight = midnightUtc(day)
  // Date.parse turns 30 February into March in some engines and into nothing in others.
  if (Number.isNaN(midnight) || new Date(midnight).toISOString().slice(0, 10) !== day) return null
  if (hour !== undefined && (Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59)) return null
  if (!zone) {
    const start = midnight + BEHIND_UTC_MS
    return { day, start, end: start + DAY_MS - 1, hasTime: false }
  }
  const offset = zoneMs(zone)
  if (offset === null) return null
  const start = midnight - offset
    + ((Number(hour) * 60 + Number(minute)) * 60 + Number(second)) * 1000 + Number(fraction.padEnd(3, '0').slice(0, 3))
  return { day: puertoRicoDay(start), start, end: start, hasTime: true }
}

/** True for a calendar day alone, 'YYYY-MM-DD'. */
export const isDay = (value) => /^\d{4}-\d\d-\d\d$/.test(value) && readDate(value) !== null

// ── Dates of records ──
// Two import scripts get a day without a time and write it as midnight UTC: EPA's water-quality violations and OSHA's
// inspections, which are most events and most alerts. Read as an instant that is the evening before in Puerto Rico, and
// what began on the first of a month falls into the month before. Any other source that writes midnight UTC means it:
// many a weather warning begins at 8 PM in Puerto Rico. This is the one place that knows the rule.
const GIVES_DAYS = /^(?:EPA SDWIS VIOLATION|OSHA ENFORCEMENT)\b/
const MIDNIGHT_UTC = /T00:00:00(?:\.0+)?Z$/i

/**
 * What a record says in a date field, as its source means it: for `readDate`, `dateLabel`, `windowTest` and
 * `dateStanding`. `record` is a feature or its properties. Whoever reads a date of a record starts here, never at the
 * stored value.
 */
export function recordDateValue(record, field) {
  const properties = record?.properties ?? record
  const value = properties?.[field]
  if (typeof value !== 'string' || !GIVES_DAYS.test(properties.source_ref)) return value
  return value.trim().replace(MIDNIGHT_UTC, '')
}

/** `readDate` for a date field of a record. */
export const recordDate = (record, field) => readDate(recordDateValue(record, field))

// ── Time windows ──
// A window is `{ from, to }`, each end a day or an instant, or null for "no limit on this side"; without any limit it is
// every date. A day counts from its first to its last moment.

/** First and last millisecond of a window. */
export function windowBounds(window) {
  return { start: readDate(window?.from)?.start ?? -Infinity, end: readDate(window?.to)?.end ?? Infinity }
}

/**
 * The window of the Hazards mode: the 30 days that end at the newest record that has started. A record that starts
 * later is announced; it never ends the window, but it is shown with it, so the window carries `announced: true`.
 * Null when no record has started or none has been loaded. `now` is an instant in ms or a Date.
 */
export function hazardWindow(records, { now, field = 'start_at', days = HAZARD_DAYS }) {
  let newest = null
  for (const record of records ?? []) {
    const date = recordDate(record, field)
    if (date && date.start <= Number(now) && (newest === null || date.start > newest.start)) newest = date
  }
  if (newest === null) return null
  return newest.hasTime
    ? { from: new Date(newest.start - days * DAY_MS).toISOString(), to: new Date(newest.start).toISOString(), announced: true }
    : { from: addDays(newest.day, 1 - days), to: newest.day, announced: true }
}

/** Whether the mode's own window is in force. Only Hazards has one, and a window that a person chose replaces it. */
export const hasOwnWindow = ({ mode, time }) => mode === 'hazards' && !time.hazard

/** The time settings in force: what a person chose, or else the mode's own window. */
export function effectiveTime({ mode, time }, { alerts, now }) {
  return hasOwnWindow({ mode, time }) ? { ...time, hazard: hazardWindow(alerts, { now }) } : { ...time }
}

/**
 * A test `(value) => boolean` for a window. A value without a readable date does not pass any limit; `tallyDates` counts
 * those.
 */
export function windowTest(window) {
  const { start, end } = windowBounds(window)
  if (start === -Infinity && end === Infinity) return () => true
  return (value) => {
    const date = readDate(value)
    return date !== null && date.end >= start && (date.start <= end || window?.announced === true)
  }
}

/** Where a value stands: 'inside' the window, 'announced' for later than now, 'outside', or 'undated'. */
export function dateStanding(value, { window = null, now }) {
  const date = readDate(value)
  if (date === null) return 'undated'
  if (!windowTest(window)(value)) return 'outside'
  return date.start > Number(now) ? 'announced' : 'inside'
}

/** How many records stand where, `{ inside, announced, outside, undated }`. The four add up to all records. */
export function tallyDates(records, { window = null, now, field = 'start_at' }) {
  const tally = { inside: 0, announced: 0, outside: 0, undated: 0 }
  for (const record of records) tally[dateStanding(recordDateValue(record, field), { window, now })] += 1
  return tally
}

// ── Windows for the server ──
// The server compares the instant that is written and knows nothing of the days of the two import scripts: to it the
// first of June, written as midnight UTC, lies before a June that begins at 4:00 UTC.

const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null)
const midnight = (day) => `${day}T00:00:00.000Z`

/** The window as instants, `{ since, until }`: whole days become their first and last moment. */
export function windowQuery(window) {
  const { start, end } = windowBounds(window)
  return { since: iso(start), until: iso(end) }
}

/**
 * The window to ask a server for records, `{ since, until }`. It begins with the UTC day of its first day, so that
 * the answer also holds the records of that day that are written as midnight UTC. The answer holds too much then:
 * whoever asks filters it again with `windowTest` and `recordDateValue`.
 */
export function windowReach(window) {
  const { start, end } = windowBounds(window)
  return { since: Number.isFinite(start) ? midnight(puertoRicoDay(start)) : null, until: iso(end) }
}

/**
 * The questions that count the records of a window on such a server, `[{ since, until, sign }]`: the count of the
 * first, plus or minus the counts of the others. The first is the window as instants. It lacks the days written as
 * midnight UTC of its first day and holds those of the day after its last, so the others ask for exactly those
 * midnights. The server cannot be asked for a source: here every start written as exactly midnight UTC counts as a day.
 */
export function windowCounts(window) {
  const { start, end } = windowBounds(window)
  const only = (day, sign) => ({ since: midnight(day), until: midnight(day), sign })
  const parts = [{ since: iso(start), until: iso(end), sign: 1 }]
  if (Number.isFinite(start)) {
    for (let day = puertoRicoDay(start); midnightUtc(day) < start; day = addDays(day, 1)) parts.push(only(day, 1))
  }
  if (Number.isFinite(end)) {
    for (let day = addDays(puertoRicoDay(end), 1); midnightUtc(day) <= end; day = addDays(day, 1)) parts.push(only(day, -1))
  }
  return parts
}

// ── Order and labels ──

/**
 * A sorted copy. Records without a readable date come last in both directions. A date alone follows the timed records
 * of its day, because its place among them is not known; equal ones keep their order.
 */
export function sortByDate(records, { field = 'start_at', newestFirst = true } = {}) {
  const sign = newestFirst ? -1 : 1
  return records
    .map((record) => ({ record, date: recordDate(record, field) }))
    .sort(({ date: a }, { date: b }) => {
      if (!a || !b) return Number(!a) - Number(!b)
      if (a.day !== b.day) return a.day < b.day ? -sign : sign
      if (a.hasTime !== b.hasTime) return a.hasTime ? -1 : 1
      return sign * (a.start - b.start)
    })
    .map(({ record }) => record)
}

const formats = new Map()

function formatFor(locale, hasTime) {
  const key = `${locale} ${hasTime}`
  if (!formats.has(key)) {
    formats.set(key, new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium', ...(hasTime && { timeStyle: 'short' }), timeZone: TIME_ZONE,
    }))
  }
  return formats.get(key)
}

// A time of day is written with ordinary spaces by some engines ("6:08 a. m."), and a line then breaks inside it;
// others write a narrow space there. Here it is always the one no-break space, in every engine.
function inWords(format, ms) {
  let isTime = false
  return format.formatToParts(ms).map(({ type, value }) => {
    isTime ||= type === 'hour'
    return isTime ? value.replace(/\s/g, '\u00a0') : value
  }).join('')
}

/**
 * A date in words, in Puerto Rico time. A date alone gets no time. What is not a full date ("1972") is shown as it is
 * written. Null for a missing value and for a feed's placeholder: the caller says "no readable date". For a date of a
 * record, pass `recordDateValue(record, field)` or use `recordDateLabel`.
 */
export function dateLabel(value, locale = 'en') {
  const date = readDate(value)
  if (date) return inWords(formatFor(locale, date.hasTime), date.start)
  const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
  return text === '' || PLACEHOLDER.test(text) ? null : text
}

/** `dateLabel` for a date field of a record. */
export const recordDateLabel = (record, field, locale) => dateLabel(recordDateValue(record, field), locale)
