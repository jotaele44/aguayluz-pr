// Whether the pictures of a network layer arrive. The engine tells about single tiles; a person asks about the layer.
// It is `ready` as soon as one tile is there, `error` when every tile that was asked for has failed, and `idle` while
// none has been asked for. Tiles are counted from one rest of the map to the next, so a connection that breaks later
// is noticed as well.

// A tile that does not exist (404) is no error for the engine: it reports it like data, in state `errored`.
export const reasonOf = (error) => (error?.status ? `http_${error.status}` : 'network')

/** `report(layerId, state, reason)` is called with `loading`, `ready`, `error` or `idle`. */
export function createNetworkStatus(map, report) {
  const watched = new Map() // source id → { layerId, loaded, failed, reason, waiting }
  const answers = new Map() // source id → [state, reason], kept while the layer is hidden

  function settle(sourceId, state, reason) {
    const entry = watched.get(sourceId)
    entry.waiting = false
    answers.set(sourceId, [state, reason])
    report(entry.layerId, state, reason)
  }

  function onTile(sourceId, reason) {
    const entry = watched.get(sourceId)
    if (!entry) return
    if (reason) Object.assign(entry, { failed: entry.failed + 1, reason })
    else entry.loaded += 1
    if (entry.loaded > 0) settle(sourceId, 'ready')
    else if (map.isSourceLoaded(sourceId)) settle(sourceId, 'error', reason)
  }

  const onData = ({ sourceId, tile }) => {
    if (tile?.state === 'loaded') onTile(sourceId)
    else if (tile?.state === 'errored') onTile(sourceId, 'http_404')
  }

  function onIdle() {
    for (const [sourceId, entry] of watched) {
      if (entry.loaded === 0 && entry.failed > 0) settle(sourceId, 'error', entry.reason)
      // No news about a layer that has just been shown: the engine still had its tiles, or still knows they failed.
      // Without an earlier answer nothing was asked for, because the view is outside the zoom range of the layer.
      else if (entry.waiting) settle(sourceId, ...(answers.get(sourceId) ?? ['idle']))
      Object.assign(entry, { loaded: 0, failed: 0 })
    }
  }

  map.on('sourcedata', onData)
  map.on('idle', onIdle)

  return {
    /** The layer has just been shown. */
    watch(sourceId, layerId) {
      if (watched.has(sourceId)) return
      watched.set(sourceId, { layerId, loaded: 0, failed: 0, waiting: true })
      report(layerId, 'loading')
    },
    /** The layer has been hidden; nobody asks for its tiles now. */
    forget(sourceId) {
      const entry = watched.get(sourceId)
      if (watched.delete(sourceId)) report(entry.layerId, 'idle')
    },
    /** An `error` event of the map that names a tile. */
    tileFailed: ({ sourceId, error }) => onTile(sourceId, reasonOf(error)),
    destroy() {
      map.off('sourcedata', onData)
      map.off('idle', onIdle)
    },
  }
}
