import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getHealth, getAssets, getAssetsGeojson, getMunicipiosGeojson, getMunicipiosSummary, getBarriosGeojson, getEventDensity,
  getEvents, getEventsPaged, getLumaOutageStatus, getAssetEvents, getEvent, getMunicipioSummary,
  getReadings, getReviewQueue, getReviewQueuePaged,
  getSummary, getSummarySectors, getCoverage, getSystemStatus,
  getAlerts, getAlertsPaged, getAlert, getAlertFacets, getAlertsGeojson,
  getAlertDependencies, getAlertGaps,
  postDecision, postRunExport,
  patchEvent, patchAsset,
} from '@/lib/api'
import { REQUIRED } from '@/lib/read-failures'

export const useHealth = () => useQuery({ queryKey: ['health'], queryFn: getHealth, refetchInterval: 15_000 })
export const useSummary = () => useQuery({ queryKey: ['summary'], queryFn: getSummary })
export const useSummarySectors = () => useQuery({ queryKey: ['summary/sectors'], queryFn: getSummarySectors })
// The map shares the answers of the reads marked REQUIRED: when one fails there is no data, and no empty list either.
// `active: false` keeps what was read and asks for nothing: the map view stays mounted behind the other pages.
export const useAssets = (f = {}, { active = true } = {}) => useQuery({ queryKey: ['assets', f], queryFn: () => getAssets(f, REQUIRED), enabled: active })
export const useAssetsGeojson = () => useQuery({ queryKey: ['assets.geojson'], queryFn: () => getAssetsGeojson(REQUIRED) })
export const useMunicipiosGeojson = () => useQuery({ queryKey: ['municipios.geojson'], queryFn: () => getMunicipiosGeojson(REQUIRED) })
export const useMunicipiosSummary = () => useQuery({ queryKey: ['municipios/summary'], queryFn: getMunicipiosSummary, retry: false })
export const useBarriosGeojson = () => useQuery({ queryKey: ['barrios.geojson'], queryFn: () => getBarriosGeojson(REQUIRED) })
export const useEventDensity = (f = {}) => useQuery({
  queryKey: ['municipios/event_density', f],
  queryFn: () => getEventDensity(f),
  retry: false,
})
export const DEFAULT_EVENT_LIMIT = 500
export const useEvents = (f = {}) => {
  const params = { limit: DEFAULT_EVENT_LIMIT, ...f }
  return useQuery({ queryKey: ['events', params], queryFn: () => getEvents(params, REQUIRED) })
}
export const useEventsPaged = (f = {}) => {
  const params = { limit: DEFAULT_EVENT_LIMIT, ...f }
  return useQuery({ queryKey: ['events/paged', params], queryFn: () => getEventsPaged(params) })
}
export const useLumaOutageStatus = (f = {}) => useQuery({
  queryKey: ['outages/status', f],
  queryFn: () => getLumaOutageStatus(f),
  refetchInterval: 60_000,
})
export const useAssetEvents = (id) => useQuery({ queryKey: ['asset-events', id], queryFn: () => getAssetEvents(id), enabled: !!id })
export const useEvent = (id) => useQuery({ queryKey: ['event', id], queryFn: () => getEvent(id), enabled: !!id })
export const useMunicipioSummary = (name) => useQuery({ queryKey: ['municipio', name], queryFn: () => getMunicipioSummary(name), enabled: !!name })
export const useReadingsEnvelope = (f = {}) => useQuery({
  queryKey: ['readings-envelope', f],
  queryFn: async () => {
    const result = await getReadings(f, REQUIRED)
    return Array.isArray(result) ? { items: result, quality: null, provenance: null } : result
  },
})
export const useReadings = (f = {}) => useQuery({
  queryKey: ['readings', f],
  queryFn: async () => {
    const result = await getReadings(f)
    return Array.isArray(result) ? result : (result?.items ?? [])
  },
})
export const useReviewQueue = (f = {}) => useQuery({ queryKey: ['review', f], queryFn: () => getReviewQueue(f) })
export const useReviewQueuePaged = (f = {}) => useQuery({ queryKey: ['review/paged', f], queryFn: () => getReviewQueuePaged(f) })
export const useCoverage = ({ active = true } = {}) => useQuery({ queryKey: ['summary/coverage'], queryFn: getCoverage, enabled: active })
export const useSystemStatus = () => useQuery({ queryKey: ['system/status'], queryFn: getSystemStatus, refetchInterval: 30_000 })

export const DEFAULT_ALERT_LIMIT = 500
export const useAlerts = (f = {}) => {
  const params = { limit: DEFAULT_ALERT_LIMIT, ...f }
  return useQuery({ queryKey: ['alerts', params], queryFn: () => getAlerts(params, REQUIRED) })
}
export const useAlertsPaged = (f = {}) => {
  const params = { limit: DEFAULT_ALERT_LIMIT, ...f }
  return useQuery({ queryKey: ['alerts/paged', params], queryFn: () => getAlertsPaged(params) })
}
export const useAlert = (id) => useQuery({ queryKey: ['alert', id], queryFn: () => getAlert(id), enabled: !!id })
export const useAlertFacets = () => useQuery({ queryKey: ['alerts/facets'], queryFn: getAlertFacets })
export const useAlertsGeojson = (f = {}) => useQuery({ queryKey: ['alerts.geojson', f], queryFn: () => getAlertsGeojson(f, REQUIRED) })
export const useAlertDependencies = (f = {}) => useQuery({ queryKey: ['alerts/dependencies', f], queryFn: () => getAlertDependencies(f) })
export const useAlertGaps = () => useQuery({ queryKey: ['alerts/gaps'], queryFn: getAlertGaps })

const dropRef = (data, ref) => {
  if (Array.isArray(data)) return data.filter((r) => r.record_ref !== ref)
  if (data?.items) {
    return { ...data, items: data.items.filter((r) => r.record_ref !== ref), total: Math.max(0, (data.total ?? data.items.length) - 1) }
  }
  return data
}

export const useDecision = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ ref, decision }) => postDecision(ref, decision),
    onMutate: async ({ ref }) => {
      await qc.cancelQueries({ queryKey: ['review'] })
      await qc.cancelQueries({ queryKey: ['review/paged'] })
      const prev = [
        ...qc.getQueriesData({ queryKey: ['review'] }),
        ...qc.getQueriesData({ queryKey: ['review/paged'] }),
      ]
      prev.forEach(([key, data]) => qc.setQueryData(key, dropRef(data, ref)))
      return { prev }
    },
    onError: (_err, _vars, context) => {
      context?.prev?.forEach(([key, data]) => qc.setQueryData(key, data))
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['review'] })
      qc.invalidateQueries({ queryKey: ['review/paged'] })
    },
  })
}

export const useRunExport = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: postRunExport,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['health'] })
      qc.invalidateQueries({ queryKey: ['review'] })
      qc.invalidateQueries({ queryKey: ['summary'] })
    },
  })
}

export const useAckEvent = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, status }) => patchEvent(id, { resolution_status: status }),
    onSuccess: (_, { id }) => {
      qc.invalidateQueries({ queryKey: ['event', id] })
      qc.invalidateQueries({ queryKey: ['events'] })
    },
  })
}

export const useFlagAsset = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, reviewStatus }) => patchAsset(id, { review_status: reviewStatus }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['assets'] })
      // The map draws the same records from this file.
      qc.invalidateQueries({ queryKey: ['assets.geojson'] })
    },
  })
}
