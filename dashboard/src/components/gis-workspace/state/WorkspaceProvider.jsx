// The store for React. A component reads a part of the state and is drawn again only when that part changes.
import { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'

const WorkspaceContext = createContext(null)
const PersistenceContext = createContext(null)

/** `persistence`: from `createPersistence`, when the store is kept between visits. */
export function WorkspaceProvider({ store, persistence = null, children }) {
  return (
    <WorkspaceContext value={store}>
      <PersistenceContext value={persistence}>{children}</PersistenceContext>
    </WorkspaceContext>
  )
}

/** The store itself, for code that follows it outside React, such as the map. */
export function useWorkspaceStore() {
  const store = useContext(WorkspaceContext)
  if (!store) throw new Error('This component needs a <WorkspaceProvider> around it.')
  return store
}

/** The store's actions: always the same object, so it never draws anything again. */
export const useWorkspaceActions = () => useWorkspaceStore().actions

/**
 * `selector(state, select)`: a part of the state, or something worked out from it; `select` is the store's `select`.
 * A selector that builds a new list or object each time needs `isEqual(a, b)` to tell when it says the same.
 */
export function useWorkspace(selector, isEqual = Object.is) {
  const store = useWorkspaceStore()
  // The value this component shows now, so that an equal answer of a new selector can take its place.
  const shown = useRef(null)
  const read = useMemo(() => {
    let last = null
    return () => {
      const state = store.getState()
      if (last?.state === state) return last.value
      const value = selector(state, store.select)
      const before = last ?? shown.current
      last = { state, value: before && isEqual(before.value, value) ? before.value : value }
      return last.value
    }
  }, [store, selector, isEqual])
  const value = useSyncExternalStore(store.subscribe, read)
  useEffect(() => {
    shown.current = { value }
  }, [value])
  return value
}

const NOT_KEPT = Object.freeze({ kind: null, canWrite: false, reason: null })
const noStatus = { subscribe: () => () => {}, getStatus: () => NOT_KEPT }

/** Where the arrangement is kept and, when it is not, why: `{ kind, canWrite, reason }` (see persistence.js). */
export function useSavingStatus() {
  const { subscribe, getStatus } = useContext(PersistenceContext) ?? noStatus
  return useSyncExternalStore(subscribe, getStatus)
}
