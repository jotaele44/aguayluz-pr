// The data of the map workspace for its panels. The page mounts `WorkspaceDataProvider` once, inside the
// `WorkspaceProvider`. Every panel reads through the hooks below, so a number is the same wherever it is shown.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { REGISTRY } from '../registry/index.js'
import { featureIdOf } from '../state/selection.js'
import { useWorkspace } from '../state/WorkspaceProvider.jsx'
import { useLayerData } from './useLayerData.js'

const DataContext = createContext(null)
const MapApiContext = createContext(null)
const NO_PICK = Object.freeze({ active: false, result: null })

const ALL_LAYERS = (state, select) => select.layers(state)
const SELECTION = (state) => state.selection

/**
 * Reads the data of the layers. `active`: whether the workspace is on screen; while it is not, nothing is read or
 * polled. `areaIndex`: `{ [layerId]: ids of the records inside the chosen area }`, for an area that the records do not
 * name themselves.
 */
export function WorkspaceDataProvider({ active, areaIndex, children }) {
  // How many panels ask for a layer that is switched off.
  const [requests, setRequests] = useState({})
  const [pick, setPick] = useState(NO_PICK)
  const beginWatershedPick = useCallback(() => setPick({ active: true, result: null }), [])
  const cancelWatershedPick = useCallback(() => setPick(NO_PICK), [])
  const finishWatershedPick = useCallback((ids) => setPick((before) =>
    before.active ? { active: ids.length === 0, result: ids } : before), [])
  const watershedTool = useMemo(() => ({ ...pick, begin: beginWatershedPick, cancel: cancelWatershedPick,
    finish: finishWatershedPick }), [pick, beginWatershedPick, cancelWatershedPick, finishWatershedPick])
  const request = useCallback((layerId) => {
    const add = (change) => setRequests((counts) => ({ ...counts, [layerId]: (counts[layerId] ?? 0) + change }))
    add(1)
    return () => add(-1)
  }, [])
  const requested = useMemo(() => new Set(Object.keys(requests).filter((id) => requests[id] > 0)), [requests])
  const { entries, features, time, manifest, pointArea } = useLayerData({ active, requested, areaIndex })
  const value = useMemo(() => ({ entries, features, time, manifest, request, watershedTool, pointArea }), [entries, features, time, manifest, request, watershedTool, pointArea])
  return <DataContext value={value}>{children}</DataContext>
}

function useData() {
  const data = useContext(DataContext)
  if (!data) throw new Error('This component needs a <WorkspaceDataProvider> around it.')
  return data
}

const viewOf = (settings, entry, manifest) => ({
  ...settings,
  ...entry,
  layer: REGISTRY.layerById[settings.id],
  manifest: manifest.manifest?.layers.find(({ layer_id: id }) => id === settings.id) ?? null,
})

/**
 * One layer with everything a panel needs: its settings in force (`select.layer`), its data (`createLayerReader` lists
 * the fields: `status`, `error`, `partial`, `raw`, `features`, `unlocated`, `located`, `total`, `totalInTime`,
 * `dataDate`, `retry`, …), `layer`, its registry entry, and `manifest`, what the server knows about it, or null.
 *
 * The data of a layer that is switched off is read only for `{ load: true }`, for as long as that is asked.
 */
export function useLayer(layerId, { load = false } = {}) {
  const { entries, manifest, request } = useData()
  const settings = useWorkspace(useCallback((state, select) => select.layer(state, layerId), [layerId]))
  useEffect(() => (load ? request(layerId) : undefined), [load, request, layerId])
  const entry = entries[layerId]
  return useMemo(() => viewOf(settings, entry, manifest), [settings, entry, manifest])
}

/** All layers as `useLayer` gives them, in draw order: the first one is drawn first, under all others. */
export function useLayers() {
  const { entries, manifest } = useData()
  const layers = useWorkspace(ALL_LAYERS)
  return useMemo(() => layers.map((settings) => viewOf(settings, entries[settings.id], manifest)), [layers, entries, manifest])
}

/**
 * What the server says about the files behind the layers: `{ status, manifest, error, retry }`, with `loading`, `ready`
 * or `error` as the status. A manifest from an earlier read stays beside an `error`.
 */
export const useManifest = () => useData().manifest

/** One transient explicit selection tool, never a persisted preference. */
export const useWatershedTool = () => useData().watershedTool
export const useWatershedAreaScope = () => useData().pointArea

/** The time windows in force, `{ hazard, density, rainfall }`: what a person chose, or else the window of the mode. */
export const useEffectiveTime = () => useData().time

/** The features of every layer that pass its filters, `{ [layerId]: features }`: what the map draws. */
export const useDrawnFeatures = () => useData().features

/**
 * The selected record as it was read, a feature with everything the server says about it, whether a filter hides it or
 * not. Null when nothing is selected, or when the data of its layer is not here.
 */
export function useSelectedRecord() {
  const { entries } = useData()
  const selection = useWorkspace(SELECTION)
  const raw = entries[selection?.layerId]?.raw
  return useMemo(() => {
    const layer = REGISTRY.layerById[selection?.layerId]
    return raw?.find(({ properties }) => featureIdOf(layer, properties) === selection.featureId) ?? null
  }, [raw, selection])
}

// ── The map ──

export function MapApiProvider({ api, children }) {
  return <MapApiContext value={api}>{children}</MapApiContext>
}

/** What a panel can ask of the map (`createMapApi` lists it), or null while there is no map to ask. */
export const useMapApi = () => useContext(MapApiContext)

const noNews = () => () => {}

/** Where the pointer is on the map, `[lon, lat]` or null. Only a component that calls this follows every move. */
export function useMapPointer() {
  const api = useMapApi()
  return useSyncExternalStore(api?.subscribePointer ?? noNews, () => api?.pointer ?? null)
}
