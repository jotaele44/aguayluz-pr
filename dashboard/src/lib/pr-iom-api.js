import { API_BASE } from '@/lib/api'

// Client for the PR-IOM infrastructure obsolescence ledger (server/backend/pr_iom_api.py).
// Read-only: the research package is edited by a maintainer, so there is no write route.
const OFFLINE = import.meta.env.VITE_OFFLINE === '1'

// What the static offline export shows: no ledger, and no claim that one exists.
export const EMPTY_PR_IOM_SUMMARY = null

export class PrIomError extends Error {
  constructor(message, { status, state } = {}) {
    super(message)
    this.name = 'PrIomError'
    this.status = status
    this.state = state
  }
}

const get = async (path) => {
  const response = await fetch(`${API_BASE}${path}`, { signal: AbortSignal.timeout(15000) })
  if (!response.ok) {
    let body = null
    try { body = await response.json() } catch { body = null }
    throw new PrIomError(body?.detail || `HTTP ${response.status} from ${path}`, { status: response.status, state: body?.state })
  }
  return response.json()
}

// A live request failure throws so the panel reaches its error state (with a retry)
// instead of reading as an empty ledger. A server without the package answers 503
// PACKAGE_ABSENT_ON_SERVER, which the page shows as such.
export const getPrIomSummary = async () => (OFFLINE ? EMPTY_PR_IOM_SUMMARY : get('/pr-iom/summary'))
export const getPrIomComponents = async () => (OFFLINE ? { records: [] } : get('/pr-iom/components'))
export const getPrIomReplacement = async () => (OFFLINE ? { entries: [], states: [] } : get('/pr-iom/replacement-status'))
export const getPrIomSources = async () => (OFFLINE ? { sources: [] } : get('/pr-iom/sources'))
export const getPrIomPw10710 = async () => (OFFLINE ? { lines: [] } : get('/pr-iom/pw10710'))
export const getPrIomCandidates = async () => (OFFLINE ? { candidates: [] } : get('/pr-iom/manufacturer-candidates'))
export const getPrIomBinding = async () => (OFFLINE ? { requests: [] } : get('/pr-iom/binding-request'))
