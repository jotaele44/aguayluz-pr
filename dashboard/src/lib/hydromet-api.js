import { API_BASE, getApiKey } from '@/lib/api'

// Client for the NWS hydromet plane (server/backend/hydromet_api.py).
const OFFLINE = import.meta.env.VITE_OFFLINE === '1'

// A failed read answers with `fallback`. With `REQUIRED` (read-failures.js) it throws instead.
async function getJSON(path, fallback, { required = false } = {}) {
  try {
    return await getRequiredJSON(path)
  } catch (error) {
    if (required) throw error
    return fallback
  }
}

async function getRequiredJSON(path) {
  if (OFFLINE) throw new Error(`Offline snapshot does not include ${path.split('?')[0]}`)
  const response = await fetch(`${API_BASE}${path}`, { signal: AbortSignal.timeout(8000) })
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${path}`)
  return response.json()
}

// Like getJSON, but a live request failure throws so the query reaches its error state
// (and the panel shows it with a retry) instead of reading as "no data".
const getJSONOrThrow = async (path, offlineFallback) => (OFFLINE ? offlineFallback : getRequiredJSON(path))

const qs = (params) => {
  const pairs = Object.entries(params).filter(([, value]) => value != null && value !== '' && value !== false)
  return pairs.length ? `?${new URLSearchParams(pairs).toString()}` : ''
}

const EMPTY_FC = { type: 'FeatureCollection', features: [] }

export const getHydrometSummary = () => getJSON('/hydromet/summary', null)

export const getHydrometSources = () => getJSON('/hydromet/sources', null)

export const getRiverGauges = (filters = {}) => getJSON(
  `/hydromet/gauges${qs(filters)}`,
  { total: 0, items: [] },
)

export const getRiverGaugesGeojson = (options) => getJSON('/hydromet/gauges.geojson', EMPTY_FC, options)

// Stage IV rainfall per municipio for one window ('1day' | 'last7days' | 'last30days')
// and data day (YYYY-MM-DD; omitted = latest). A failed read throws, also in the offline
// export, which carries no rainfall: that is not the same as "none ingested".
export const getRainfall = ({ window = '1day', date } = {}) => getRequiredJSON(
  `/hydromet/rainfall${qs({ window, date })}`,
)

// USGS river stage rate of rise per stream gauge, with rise episodes, thresholds and
// calibration state. A live failure throws so the panel shows it with a retry.
export const getRiverRise = (filters = {}) => getJSONOrThrow(
  `/hydromet/river-rise${qs(filters)}`,
  {
    scope: null, source: null, calibration: null, promotion_enabled: false, classes: null,
    counts: null, episodes: [], total: 0, items: [],
  },
)

export const getHydrometRefreshStatus = () => getJSON('/hydromet/refresh/status', null)

// Runs the source's ingest on the backend, then rebuilds alerts. Throws on any
// non-2xx so react-query routes it to onError with an actionable message.
export const postHydrometRefresh = async (sourceId) => {
  if (OFFLINE) throw new Error('Refresh is unavailable in the offline export.')
  const key = getApiKey()
  const res = await fetch(`${API_BASE}/hydromet/refresh/${encodeURIComponent(sourceId)}`, {
    method: 'POST',
    headers: key ? { Authorization: `Bearer ${key}` } : {},
    signal: AbortSignal.timeout(300000),
  })
  if (res.status === 401) {
    throw new Error(key
      ? 'Refresh rejected: the API key set in System & Tools is not accepted by this backend.'
      : 'Refresh refused: API key auth is enabled on the backend. Set the key in System & Tools.')
  }
  if (res.status === 409) throw new Error('A hydromet refresh is already running.')
  const body = await res.json().catch(() => null)
  if (!res.ok) {
    const failed = body?.steps?.find((step) => step.return_code !== 0)
    const detail = failed ? `${failed.script}: ${(failed.stderr_tail || failed.stdout_tail || '').slice(-300)}` : ''
    throw new Error(`Refresh failed (HTTP ${res.status}). ${detail}`.trim())
  }
  return body
}
