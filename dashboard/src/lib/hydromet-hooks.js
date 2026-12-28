import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getHydrometSources,
  getHydrometSummary,
  getRainfall,
  getRiverGauges,
  getRiverGaugesGeojson,
  getRiverRise,
  postHydrometRefresh,
} from '@/lib/hydromet-api'
import { REQUIRED } from '@/lib/read-failures'

// Every read takes `active`. The map view stays mounted behind the other pages and passes
// `active: false` there, so nothing is polled for a map that nobody sees. What was already
// read stays available.

// Gauge state moves every 15 minutes upstream; poll a little slower than that.
const GAUGE_REFETCH_MS = 5 * 60_000

export const useHydrometSummary = ({ active = true } = {}) => useQuery({
  queryKey: ['hydromet', 'summary'],
  queryFn: getHydrometSummary,
  enabled: active,
  refetchInterval: GAUGE_REFETCH_MS,
})

export const useHydrometSources = ({ active = true } = {}) => useQuery({
  queryKey: ['hydromet', 'sources'],
  queryFn: getHydrometSources,
  enabled: active,
  refetchInterval: GAUGE_REFETCH_MS,
})

export const useRiverGauges = (filters = {}, { active = true } = {}) => useQuery({
  queryKey: ['hydromet', 'gauges', filters],
  queryFn: () => getRiverGauges(filters),
  enabled: active,
  refetchInterval: GAUGE_REFETCH_MS,
})

// The map shares this answer: a failed read has to be an error, not an empty list.
export const useRiverGaugesGeojson = ({ active = true } = {}) => useQuery({
  queryKey: ['hydromet', 'gauges.geojson'],
  queryFn: () => getRiverGaugesGeojson(REQUIRED),
  enabled: active,
  refetchInterval: GAUGE_REFETCH_MS,
})

// River rise is recomputed every 15-minute refresh, like the gauge state.
export const useRiverRise = (filters = {}, { active = true } = {}) => useQuery({
  queryKey: ['hydromet', 'river-rise', filters],
  queryFn: () => getRiverRise(filters),
  enabled: active,
  refetchInterval: GAUGE_REFETCH_MS,
})

// Stage IV is a once-a-day product; an hourly refetch is plenty.
const RAINFALL_REFETCH_MS = 60 * 60_000

export const useRainfall = ({ window = '1day', date, active = true } = {}) => useQuery({
  queryKey: ['hydromet', 'rainfall', window, date ?? 'latest'],
  queryFn: () => getRainfall({ window, date }),
  enabled: active,
  refetchInterval: RAINFALL_REFETCH_MS,
})

export const useHydrometRefresh = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: postHydrometRefresh,
    // A failed run still writes a FAIL receipt, so refetch either way.
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['hydromet'] })
      qc.invalidateQueries({ queryKey: ['alerts'] })
    },
  })
}
