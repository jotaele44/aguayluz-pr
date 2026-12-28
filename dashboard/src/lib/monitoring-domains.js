// The monitoring board's tabs: which streams belong to which domain, and how each
// domain looks. One stream belongs to exactly one domain, and a panel only ever
// shows one stream, so two units never share an axis.
//
// `kind: 'reading'` streams are the series in lib/monitoring.js (same key).
// The other kinds have their own loader in lib/monitoring-streams.js.

const HOUR = 3_600_000
const DAY = 24 * HOUR

// mark: how a value is drawn. gapMs: observations further apart than this are not
// joined. fixed: a scale shared by every row; without it each row has its own, at least
// minSpan tall so sensor jitter does not read as a flood. ranges: what the picker offers.
const reading = (key, extra) => ({ key, kind: 'reading', mark: 'line', gapMs: 3 * DAY, range: '30d', ranges: RANGES, ...extra })

const RANGES = ['24h', '7d', '30d', '90d', 'all']

export const RANGE_MS = { '6h': 6 * HOUR, '24h': DAY, '7d': 7 * DAY, '30d': 30 * DAY, '90d': 90 * DAY }

export const MONITORING_DOMAINS = [
  {
    key: 'rivers',
    label: 'Rivers & Floods',
    title: 'Rivers and floods',
    intro: 'Every gauge with its own water line. Drag the time line to read them all at one moment.',
    display: 'serif',
    theme: { bg: '#04191d', pan: '#07262b', ink: '#eafbf8', mut: '#9fc4c1', acc: '#5fe0cf', deep: '#0f5c62', onAcc: '#04191d' },
    streams: [
      { key: 'river_rise', label: 'River rise', kind: 'river_rise', unit: 'ft', mark: 'line', gapMs: 45 * 60_000, range: '6h', ranges: ['6h', '24h'], minSpan: 0.5, note: 'USGS stage every 15 minutes, last 6 hours, with rise episodes. Observed, not a forecast or a warning.' },
      { key: 'nws_gauges', label: 'NWS gauges', kind: 'nws_gauges', unit: 'ft', mark: 'dot', gapMs: 0, range: '6h', ranges: ['6h', '24h', '7d'], note: 'Latest NWS stage per gauge and its flood category. The feed carries no history, so each row has one mark.' },
      reading('streamflow'),
      reading('gage_height', { minSpan: 0.5 }),
      reading('peak_streamflow', { mark: 'dot', gapMs: 0, range: 'all' }),
      reading('peak_gage_height', { mark: 'dot', gapMs: 0, range: 'all' }),
    ],
    links: [{ to: '/hydromet', label: 'NWS Hydromet' }],
  },
  {
    key: 'reservoirs',
    label: 'Reservoirs',
    title: 'Reservoirs',
    intro: 'How full each lake is, drawn as water in its own basin.',
    display: 'serif',
    theme: { bg: '#050d24', pan: '#0a1738', ink: '#eef4ff', mut: '#a5b8dc', acc: '#7db4ff', deep: '#1c4fa3', onAcc: '#050d24' },
    streams: [
      reading('reservoir_elevation', { minSpan: 1 }),
      reading('reservoir_storage_pct', { fixed: [0, 100] }),
    ],
    links: [{ to: '/drought', label: 'Drought operations' }],
  },
  {
    key: 'rain',
    label: 'Rain & Drought',
    title: 'Rain and drought',
    intro: 'Rain that fell, rain against normal, and the official drought category, one at a time.',
    display: 'serif',
    theme: { bg: '#150d22', pan: '#211535', ink: '#f8f1ff', mut: '#c0afd6', acc: '#e3b566', deep: '#6750a8', onAcc: '#150d22' },
    streams: [
      { key: 'stage_iv', label: 'Daily rainfall', kind: 'stage_iv', unit: 'in', mark: 'bar', gapMs: 0, range: '7d', ranges: ['7d', '30d'], floor: 0, shared: true, note: 'NWS Stage IV mean rainfall per municipio for each 24 hours ending 8 am. Bars share one scale. Days without a file stay blank.' },
      reading('precipitation_pct_normal_30d', { gapMs: 10 * DAY, range: '90d', floor: 0 }),
      reading('precipitation_pct_normal_90d', { gapMs: 10 * DAY, range: '90d', floor: 0 }),
      reading('drought_category', { mark: 'step', gapMs: 10 * DAY, range: '90d', fixed: [-1, 4] }),
    ],
    links: [{ to: '/hydromet', label: 'Rainfall detail' }, { to: '/drought', label: 'Drought operations' }],
  },
  {
    key: 'groundwater',
    label: 'Groundwater',
    title: 'Groundwater',
    intro: 'Depth to water below land surface. The line sinks when the water does.',
    display: 'serif',
    theme: { bg: '#1a1009', pan: '#281a10', ink: '#fff5e8', mut: '#d0b69b', acc: '#e8a65c', deep: '#5b7f8c', onAcc: '#1a1009' },
    streams: [
      reading('groundwater_level', { invert: true, gapMs: 5 * DAY }),
      reading('field_groundwater_level', { invert: true, mark: 'dot', gapMs: 0, range: 'all' }),
    ],
    links: [{ to: '/hydro-inventory', label: 'Hydro Inventory' }, { to: '/aquifer-bands', label: 'Aquifer bands' }],
  },
  {
    key: 'coastal',
    label: 'Coastal',
    title: 'Coastal water',
    intro: 'Tide-gauge level under the real sky: day, dusk and night over Puerto Rico.',
    display: 'serif',
    theme: { bg: '#070b22', pan: '#0b1030', ink: '#fdf6e3', mut: '#b9b6c4', acc: '#f0b56a', deep: '#2f8f8a', onAcc: '#1a1633' },
    streams: [reading('coastal_water_level', { range: '7d', minSpan: 0.5 })],
    links: [{ to: '/map', label: 'Map' }],
  },
  {
    key: 'power',
    label: 'Power',
    title: 'Power',
    intro: 'What the grid sources reported, and when. Nothing is inferred between reports.',
    display: 'mono',
    theme: { bg: '#0f0f10', pan: '#1a1a1c', ink: '#f7f5ee', mut: '#b5b2a8', acc: '#ffd23f', deep: '#6b5a16', onAcc: '#0f0f10' },
    streams: [
      { key: 'outage_events', label: 'Outage reports', kind: 'outage_events', unit: 'customers', mark: 'span', gapMs: 0, range: 'all', ranges: RANGES, note: 'Outage records as reported. A report without an end time is drawn as a single mark, not as an outage still running.' },
      { key: 'luma_snapshots', label: 'LUMA snapshots', kind: 'luma_snapshots', unit: '', mark: 'dot', gapMs: 0, range: '7d', ranges: RANGES, note: 'Captured regional-status snapshots. The source schema is not certified, so only the capture times are drawn.' },
    ],
    links: [{ to: '/grid-status', label: 'Electric grid' }, { to: '/outages', label: 'Outages' }],
  },
  {
    key: 'incidents',
    label: 'Incidents',
    title: 'Incidents',
    intro: 'What crossed a line, when it started, and whether it is still open.',
    display: 'mono',
    theme: { bg: '#150a0c', pan: '#221215', ink: '#fff1ef', mut: '#d0adaa', acc: '#ff8f7d', deep: '#7d2a2a', onAcc: '#150a0c' },
    streams: [
      { key: 'hazard_alerts', label: 'Active alerts', kind: 'hazard_alerts', unit: '', mark: 'span', gapMs: 0, range: '30d', ranges: RANGES, note: 'The 200 most recent active records in the operational alert layer.' },
      { key: 'threshold_alerts', label: 'Threshold alerts', kind: 'threshold_alerts', unit: '', mark: 'span', gapMs: 0, range: '90d', ranges: RANGES, note: 'Certified readings that crossed an operator threshold, one incident per station and metric.' },
      { key: 'incident_ledger', label: 'Incident ledger', kind: 'incident_ledger', unit: '', mark: 'dot', gapMs: 0, range: '90d', ranges: RANGES, note: 'Incidents in the append-only ledger, marked at their latest event.' },
    ],
    links: [{ to: '/alerts', label: 'All alerts' }],
  },
  {
    key: 'map',
    label: 'Map & Coverage',
    title: 'Map and coverage',
    intro: 'Where the water network is, and which layers can be trusted yet.',
    display: 'sans',
    theme: { bg: '#0b1220', pan: '#121b2d', ink: '#f1f5f9', mut: '#a9b6c8', acc: '#8ecbff', deep: '#334a66', onAcc: '#0b1220' },
    streams: [],
    links: [{ to: '/map', label: 'Full map' }, { to: '/hydro-inventory', label: 'Hydro Inventory' }],
  },
]

export const DOMAIN_BY_KEY = Object.fromEntries(MONITORING_DOMAINS.map((d) => [d.key, d]))
export const DEFAULT_DOMAIN = MONITORING_DOMAINS[0].key

const STREAM_INDEX = Object.fromEntries(
  MONITORING_DOMAINS.flatMap((domain) => domain.streams.map((stream) => [stream.key, { domain, stream }])),
)
export const STREAM_KEYS = Object.keys(STREAM_INDEX)
export const findStream = (key) => (Object.hasOwn(STREAM_INDEX, key) ? STREAM_INDEX[key] : null)

export const themeStyle = ({ theme }) => Object.fromEntries(
  Object.entries(theme).map(([name, value]) => [`--b-${name === 'onAcc' ? 'on-acc' : name}`, value]),
)
