// The data of every layer, read when it is asked for and kept. Only the provider in WorkspaceData.jsx calls this;
// panels use the hooks there.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { getGisWorkspaceManifest, getGisWorkspaceWatershed } from '../../../lib/api.js'
import { reasonOf, readFailure } from '../../../lib/read-failures.js'
import { REGISTRY } from '../registry/index.js'
import { useWorkspace } from '../state/WorkspaceProvider.jsx'
import { READ_NAMES, readOptions, readsOf } from './layerData.js'
import { createLayerReader } from './layerReader.js'
import { pointAreaPlan, verifyPointArea } from './watershedArea.js'

const layersOf = (state, select) => select.layers(state)

/**
 * What the server knows about each layer: `{ status, manifest, error }` with `loading`, `ready` or `error`. A manifest
 * that was read once stays when a later read fails.
 */
export function useManifestQuery(active) {
  const { data = null, error, refetch } = useQuery({
    queryKey: ['gis-workspace', 'manifest'], queryFn: getGisWorkspaceManifest, enabled: active,
  })
  const status = data ? 'ready' : error ? 'error' : 'loading'
  const reason = error ? reasonOf(error) : null
  return useMemo(() => ({ status, manifest: data, error: reason, retry: refetch }), [status, data, reason, refetch])
}

// When another page read this first, a failure looks like a success with an empty answer: its reader hides failures. The
// record of failures tells the two apart.
function outcome({ data, dataUpdatedAt, error, isSuccess }, path) {
  if (error) return { answer: data, reason: reasonOf(error) }
  const reason = isSuccess && path ? readFailure(path, dataUpdatedAt) : null
  return { answer: reason ? undefined : data, reason }
}

function usePointArea({ active, area, manifest, answers, failures }) {
  const enabled=active && area?.type==='watershed' && /^HUC10:\d{10}$/.test(area.id)
  const scope=useQuery({
    queryKey:['gis-workspace','watershed-point-area',area?.id ?? null],
    queryFn:()=>getGisWorkspaceWatershed(area.id), enabled, staleTime:0, retry:false,
  })
  const doc=scope.isFetching || scope.isError ? null : scope.data
  const sourceManifest=manifest.error ? null : manifest.manifest
  const plan=useMemo(()=>enabled ? pointAreaPlan(area,doc,sourceManifest) : null,[enabled,area,doc,sourceManifest])
  const assets=failures.assets?undefined:answers.assets, alerts=failures.alerts?undefined:answers.alerts
  const springs=failures['hydro:spring']?undefined:answers['hydro:spring']
  const dams=failures['hydro:dam']?undefined:answers['hydro:dam']
  const gauges=failures['hydro:gauge']?undefined:answers['hydro:gauge']
  const inputs=useMemo(()=>({assets,alerts,'hydro:spring':springs,'hydro:dam':dams,'hydro:gauge':gauges}),[assets,alerts,springs,dams,gauges])
  const [checked,setChecked]=useState(null)
  useEffect(()=>{
    if (!plan) return undefined
    let current=true
    verifyPointArea(plan,inputs).then(index=>{if(current)setChecked({plan,inputs,index})},
      ()=>{if(current)setChecked({plan,inputs,index:{}})})
    return ()=>{current=false}
  },[plan,inputs])
  const matched=plan && checked?.plan===plan && checked.inputs===inputs ? checked.index : null
  return useMemo(()=>({
    index:matched ?? undefined, areaVerified:Boolean(plan),
    status:area?.type!=='watershed'?'inactive':!enabled?'unavailable':scope.isPending||scope.isFetching|| (plan&&!matched)?'checking':
      matched&&Object.keys(matched).length?'scoped':'unavailable',
    layerIds:matched?Object.keys(matched):[],
  }),[matched,plan,area?.type,enabled,scope.isPending,scope.isFetching])
}

/**
 * `{ entries, features, time, manifest }`: see `createLayerReader`. `requested`: ids of layers that are switched off
 * and whose data a panel needs all the same. While `active` is false nothing is read or repeated; what was read stays.
 */
export function useLayerData({ active, requested, areaIndex }) {
  const layers = useWorkspace(layersOf)
  const mode = useWorkspace((state) => state.mode)
  const time = useWorkspace((state) => state.time)
  const area = useWorkspace((state) => state.filters.area)
  const statuses = useWorkspace((state) => state.statuses)
  const manifest = useManifestQuery(active)
  const [read] = useState(() => createLayerReader(REGISTRY))

  const wanted = new Set(layers.filter(({ id, visible }) => visible || requested.has(id)).map(({ id }) => id))
  const readsById = new Map(layers.map(({ id, subject }) => [id, readsOf(REGISTRY.layerById[id], subject)]))
  const needed = new Set([...wanted].flatMap((id) => [...readsById.get(id).needed, ...readsById.get(id).extra]))
  const options = READ_NAMES.map((name) => readOptions(name, time))
  const queries = useQueries({
    queries: options.map(({ path: _path, ...query }, index) => ({ ...query, enabled: active && needed.has(READ_NAMES[index]) })),
  })

  const answers = {}
  const failures = {}
  const fetching = new Set()
  queries.forEach((query, index) => {
    const name = READ_NAMES[index]
    const { answer, reason } = outcome(query, options[index].path)
    answers[name] = answer
    failures[name] = reason
    if (query.isFetching) fetching.add(name)
  })

  // One function per layer for as long as the page lives, so that a retry button is no reason to draw a panel again.
  const latest = useRef(null)
  latest.current = { queries, failures, readsById, manifest }
  const retries = useRef(new Map())
  const retryOf = useCallback((layerId) => {
    if (!retries.current.has(layerId)) {
      retries.current.set(layerId, () => {
        const { queries: all, failures: failed, readsById: reads, manifest: document } = latest.current
        const { needed: own, extra } = reads.get(layerId)
        for (const name of [...own, ...extra]) if (failed[name]) all[READ_NAMES.indexOf(name)].refetch()
        if (document.error) document.retry()
      })
    }
    return retries.current.get(layerId)
  }, [])

  const pointArea=usePointArea({active,area,manifest,answers,failures})
  const { entries, features, time: inForce } = read({
    layers, mode, time, area:area?.type==='watershed'&&!areaIndex&&!pointArea.areaVerified?null:area, statuses, answers, failures, fetching, manifest, wanted,
    areaIndex:areaIndex ?? pointArea.index, retryOf,
  })
  return { entries, features, time: inForce, manifest, pointArea }
}
