import { useQuery } from '@tanstack/react-query'
import {
  getDroughtAlertsGeojson,
  getDroughtFootprint,
  getDroughtOutageEvents,
  getDroughtOutageStatus,
  getDroughtReservoirReadings,
  getDroughtSummary,
} from '@/lib/drought-api'
import { REQUIRED } from '@/lib/read-failures'

// Every read takes `active`: the map view stays mounted behind the other pages and passes
// `active: false` there, so nothing is polled for a map that nobody sees.
const WEEKLY_CHECK_MS = 30 * 60_000
const RESERVOIR_CHECK_MS = 15 * 60_000
const INCIDENT_CHECK_MS = 60_000

export const useDroughtSummary = ({ active = true } = {}) => useQuery({
  queryKey: ['drought-operations', 'summary'],
  queryFn: getDroughtSummary,
  enabled: active,
  refetchInterval: WEEKLY_CHECK_MS,
})

// The map shares this answer: a failed read has to be an error, not an empty list.
export const useDroughtFootprint = ({ active = true } = {}) => useQuery({
  queryKey: ['drought-operations', 'footprint'],
  queryFn: () => getDroughtFootprint(REQUIRED),
  enabled: active,
  refetchInterval: WEEKLY_CHECK_MS,
})

export const useDroughtReservoirReadings = ({ active = true } = {}) => useQuery({
  queryKey: ['drought-operations', 'reservoir-readings'],
  queryFn: getDroughtReservoirReadings,
  enabled: active,
  refetchInterval: RESERVOIR_CHECK_MS,
})

export const useDroughtAlertsGeojson = ({ active = true } = {}) => useQuery({
  queryKey: ['drought-operations', 'alerts'],
  queryFn: getDroughtAlertsGeojson,
  enabled: active,
  refetchInterval: INCIDENT_CHECK_MS,
})

export const useDroughtOutageEvents = ({ active = true } = {}) => useQuery({
  queryKey: ['drought-operations', 'outage-events'],
  queryFn: getDroughtOutageEvents,
  enabled: active,
  refetchInterval: INCIDENT_CHECK_MS,
})

export const useDroughtOutageStatus = ({ active = true } = {}) => useQuery({
  queryKey: ['drought-operations', 'outage-status'],
  queryFn: getDroughtOutageStatus,
  enabled: active,
  refetchInterval: INCIDENT_CHECK_MS,
})
