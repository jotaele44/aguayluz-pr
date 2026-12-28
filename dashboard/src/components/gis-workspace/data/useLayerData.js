// The data of every layer, read when it is asked for and kept. Only the provider in WorkspaceData.jsx calls this;
// panels use the hooks there.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { getGisWorkspaceManifest, getGisWorkspaceWatershed } from '../../../lib/api.js'
import { reasonOf, unreadable } from '../../../lib/read-failures.js'
import { REGISTRY } from '../registry/index.js'
import { hasOwnWindow } from '../state/dates.js'
import { useWorkspace } from '../state/WorkspaceProvider.jsx'
import { READ_NAMES, outcomeOf, readOptions, readsOf } from './layerData.js'
import { createLayerReader } from './layerReader.js'
import { pointAreaPlan, verifyPointArea } from './watershedArea.js'

const MINUTE = 60_000

const layersOf = (state, select) => select.layers(state)

// A person who presses "Try again" twice is still waiting for the first answer.
const again = (refetch) => refetch({ cancelRefetch: false })

async function readManifest() {
  const manifest = await getGisWorkspaceManifest()
  const isWhole = Array.isArray(manifest?.layers) && manifest.layers.every((layer) => typeof layer?.layer_id === 'string')
  if (!isWhole) throw unreadable('/gis-workspace/manifest')
  return manifest
}

/**
 * What the server knows about each layer: `{ status, manifest, error }` with `loading`, `ready` or `error`. A manifest
 * that was read once stays when a later read fails.
 */
export function useManifestQuery(active) {
  const { data = null, error, refetch } = useQuery({ queryKey: ['gis-workspace', 'manifest'], queryFn: readManifest, enabled: active })
  const status = data ? 'ready' : error ? 'error' : 'loading'
  const reason = error ? reasonOf(error) : null
  const retry = useCallback(() => again(refetch), [refetch])
  return useMemo(() => ({ status, manifest: data, error: reason, retry }), [status, data, reason, retry])
}

/** Draws again once a minute while `isOn`: records start while the page is open, and the window of Hazards follows. */
function useMinutes(isOn) {
  const [, redraw] = useReducer((minutes) => minutes + 1, 0)
  useEffect(() => {
    if (!isOn) return undefined
    const timer = setInterval(redraw, MINUTE)
    return () => clearInterval(timer)
  }, [isOn])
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
  useMinutes(active && hasOwnWindow({ mode, time }))

  const wanted = new Set(layers.filter(({ id, visible }) => visible || requested.has(id)).map(({ id }) => id))
  const readsById = new Map(layers.map(({ id, subject }) => [id, readsOf(REGISTRY.layerById[id], subject, { mode, time })]))
  const needed = new Set([...wanted].flatMap((id) => [...readsById.get(id).needed, ...readsById.get(id).extra]))
  const queries = useQueries({
    queries: READ_NAMES.map((name) => ({ ...readOptions(name, time), enabled: active && needed.has(name) })),
  })

  const answers = {}
  const failures = {}
  const [damaged, fetching] = [new Set(), new Set()]
  queries.forEach((query, index) => {
    const name = READ_NAMES[index]
    const { answer, reason, isDamaged } = outcomeOf(name, query)
    answers[name] = answer
    failures[name] = reason
    if (isDamaged) damaged.add(name)
    if (query.isFetching) fetching.add(name)
  })

  // One function per layer for as long as the page lives, so that a retry button is no reason to draw a panel again.
  const latest = useRef(null)
  latest.current = { queries, failures, damaged, readsById, manifest }
  const retries = useRef(new Map())
  const retryOf = useCallback((layerId) => {
    if (!retries.current.has(layerId)) {
      retries.current.set(layerId, () => {
        const { queries: all, failures: failed, damaged: broken, readsById: reads, manifest: document } = latest.current
        const { needed: own, extra } = reads.get(layerId)
        const names = [...own, ...extra]
        const isFailed = (name) => failed[name] || broken.has(name)
        // Nothing failed on the way, so something in the answers does not work out: all of them are read again.
        const isPuzzle = !names.some(isFailed) && !document.error
        for (const name of names) if (isPuzzle || isFailed(name)) again(all[READ_NAMES.indexOf(name)].refetch)
        if (document.error) document.retry()
      })
    }
    return retries.current.get(layerId)
  }, [])

  const pointArea=usePointArea({active,area,manifest,answers,failures})
  const { entries, features, time: inForce } = read({
    layers, mode, time, area:area?.type==='watershed'&&!areaIndex&&!pointArea.areaVerified?null:area, statuses, answers, failures, damaged, fetching,
    manifest, wanted, areaIndex:areaIndex ?? pointArea.index, retryOf,
  })
  return { entries, features, time: inForce, manifest, pointArea }
}
