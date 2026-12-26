// The map viewer that several repositories of the owner share (GisViewerControls.jsx) is a copy that must not change
// here, and it wants to keep the layers itself. In the workspace the store keeps them. So its hook runs here without
// layers, and gives only what nobody else has: the views before and after this one, and where the pointer is.
//
// It is a component because the hook draws itself again at every move of the pointer.
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useHref } from 'react-router-dom'
import { GisViewerControls, useGisViewer } from '../../GisViewerControls'
import { deleteBookmarkResult, saveBookmarkResult } from '../../../lib/gis/mapState.js'
import { useLayers } from '../data/WorkspaceData.jsx'
import { useWorkspaceMessages } from '../messages.js'
import { REGISTRY } from '../registry/index.js'
import { bookmarkView, shareLink } from '../state/urlState.js'
import { readSession } from '../state/session.js'
import { useWorkspaceActions, useWorkspaceStore } from '../state/WorkspaceProvider.jsx'
import { cameraOf, fitExtent, flyToPoint, home } from './camera.js'
import { printView } from './printView.js'
import { changeBookmarkResult, readBookmarkResult, resolveBookmarkStorage, storageBindingReadable } from './viewerStorage.js'

const NO_LAYERS = []
const noSource = () => null
const nothing = () => {}

/**
 * `mapRef`: the map, which has loaded. `client`: from `createGisClient`. `getInsets()`: what covers the map. `pointer`:
 * from `createPointer`. `onHistory({ back, forward, canBack, canForward })` hears when a view can be returned to;
 * `onCatalog(catalog)` when the list of layers of `/gis/catalog` has arrived. `slot`: the element for the viewer's own
 * controls while they are open.
 */
export function ViewerBridge(props) {
  // The host bootstraps a null binding if storage is unavailable. An unshadowable
  // throwing accessor still cannot be passed to the protected shared hook.
  return storageBindingReadable() ? <SharedViewerBridge {...props} /> : <UnavailableViewerBridge {...props} />
}

function UnavailableViewerBridge({ pointer, onHistory, onCatalog, slot }) {
  const { t } = useWorkspaceMessages()
  useEffect(() => onHistory({ back: nothing, forward: nothing, canBack: false, canForward: false }), [onHistory])
  useEffect(() => onCatalog(null), [onCatalog])
  useEffect(() => pointer.set(null), [pointer])
  return slot ? createPortal(<p role="status">{t('workspace.viewer_storage_unavailable')}</p>, slot) : null
}

function SharedViewerBridge({ mapRef, client, getInsets, pointer, onHistory, onCatalog, slot }) {
  const viewer = useGisViewer({
    mapRef, mapReady: true, client, producerRepo: 'aguayluz-pr', activeLayers: NO_LAYERS, sourceIdFor: noSource, applyLayerVisibility: nothing,
    // Bookmark identity/layer semantics belong to the local store-aware adapter.
    // The canonical viewer must neither read nor write ambient bookmark storage.
    bookmarkStorage: null,
  })
  const { canBack, canForward, catalog, cursor } = viewer
  const latest = useRef(viewer)
  latest.current = viewer

  useEffect(() => {
    onHistory({ back: () => latest.current.goBack(), forward: () => latest.current.goForward(), canBack, canForward })
  }, [canBack, canForward, onHistory])
  useEffect(() => onCatalog(catalog), [catalog, onCatalog])
  useEffect(() => pointer.set(cursor), [cursor, pointer])

  return slot ? createPortal(<ViewerControls viewer={viewer} map={mapRef.current} getInsets={getInsets} />, slot) : null
}

/** The viewer's controls. Whatever they say about layers and views comes from the store and goes to it. */
function ViewerControls({ viewer, map, getInsets }) {
  const { t } = useWorkspaceMessages()
  const store = useWorkspaceStore()
  const actions = useWorkspaceActions()
  const shown = useLayers().filter(({ visible }) => visible)
  // "/", or "#/" in the export that opens from a file.
  const root = useHref('/').replace(/\/$/, '')
  const guest = readSession().guest
  const storage = resolveBookmarkStorage()
  const baseBookmarks = useMemo(() => readBookmarkResult(storage), [storage])
  const [bookmarkChange, setBookmarkChange] = useState(null)
  // Do not show a previous capability's entries after the host revokes or replaces it.
  const bookmarkState = bookmarkChange?.base === baseBookmarks ? bookmarkChange.result : baseBookmarks
  const [printError, setPrintError] = useState(null)

  // The names for the sliders; those of the server's list are for the search results.
  const titles = shown.map(({ id, layer }) => ({ layer_id: id, title: t(layer.titleKey) }))
  const adjustable = shown.filter(({ layer }) => layer.controls.opacity !== false)
  const flyToHit = ({ bbox, anchor }) => {
    if (bbox && (bbox[0] !== bbox[2] || bbox[1] !== bbox[3])) fitExtent(map, bbox, { insets: getInsets() })
    else if (anchor) flyToPoint(map, anchor, { insets: getInsets(), zoom: Math.max(map.getZoom(), 13) })
  }
  const saveViewToUrl = () => {
    actions.setCamera(cameraOf(map))
    const { href } = new URL(`${root}${shareLink(store.getState(), REGISTRY)}`, window.location.href)
    window.history.replaceState(window.history.state, '', href)
    return href
  }
  // Bookmarks keep the form they had before the workspace, with the names of the server's list.
  const changeBookmarks = (operation) => {
    // Recheck authority at the point of action, even if the host changed the
    // capability since the prior render. Never write to the old store.
    if (readSession().guest || resolveBookmarkStorage() !== storage) {
      setBookmarkChange({ base: baseBookmarks, result: { bookmarks: [], available: false, raw: null } })
      return false
    }
    if (!bookmarkState.available) return false
    const result = changeBookmarkResult(storage, operation)
    setBookmarkChange({ base: baseBookmarks, result })
    return result.available
  }
  const save = (name) => name.trim() ? changeBookmarks((writable) => saveBookmarkResult(writable, name, {
    ...cameraOf(map),
    layers: Object.fromEntries(shown.filter(({ layer }) => layer.catalogId).map(({ layer, opacity }) => [layer.catalogId, opacity])),
  })) : false
  const remove = (name) => changeBookmarks((writable) => deleteBookmarkResult(writable, name))

  return (
    <div data-gw-bookmarks-unavailable={bookmarkState.available ? undefined : ''}>
      {!bookmarkState.available && <p role="status" className="mb-2 text-xs text-amber-200">{t(guest ? 'workspace.bookmarks_guest' : 'workspace.bookmarks_unavailable')}</p>}
      <GisViewerControls
      {...viewer}
      catalog={{ ...viewer.catalog, layers: [...(viewer.catalog?.layers ?? []), ...titles] }}
      goHome={() => home(map, { insets: getInsets() })}
      flyToHit={flyToHit}
      layerOpacity={Object.fromEntries(adjustable.map(({ id, opacity }) => [id, opacity]))}
      setLayerOpacity={actions.setLayerOpacity}
      saveViewToUrl={saveViewToUrl}
      bookmarks={bookmarkState.bookmarks}
      bookmarksAvailable={bookmarkState.available}
      saveBookmark={save}
      deleteBookmark={remove}
      restoreBookmark={(bookmark) => actions.applyView(bookmarkView(bookmark, REGISTRY).view)}
      print={() => {
        setPrintError(null)
        printView(map, shown).catch((error) => setPrintError(String(error?.message ?? error)))
      }}
      printError={printError}
      />
    </div>
  )
}
