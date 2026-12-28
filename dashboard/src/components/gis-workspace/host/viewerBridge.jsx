// The map viewer that several repositories of the owner share (GisViewerControls.jsx) is a copy that must not change
// here, and it wants to keep the layers itself. In the workspace the store keeps them. So its hook runs here without
// layers, and gives only what nobody else has: where the pointer is, and the server's list of layers.
//
// It is a component because the hook draws itself again at every move of the pointer.
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useHref } from 'react-router-dom'
import { GisViewerControls, useGisViewer } from '../../GisViewerControls'
import { useToast } from '../../ui/use-toast'
import { deleteBookmark, readBookmarks, saveBookmark } from '../../../lib/gis/mapState.js'
import { useLayers } from '../data/WorkspaceData.jsx'
import { namesText, useWorkspaceMessages } from '../messages.js'
import { REGISTRY } from '../registry/index.js'
import { bookmarkView, shareLink } from '../state/urlState.js'
import { useWorkspaceActions, useWorkspaceStore } from '../state/WorkspaceProvider.jsx'
import { cameraOf, fitExtent, flyToPoint, home } from './camera.js'
import { printView } from './printView.js'
import { createViewHistory } from './viewHistory.js'

const NO_LAYERS = []
const noSource = () => null
const nothing = () => {}

// The viewer's hook would follow an address with `#map=` by itself, also a damaged one. The page has followed it, or has
// refused it, before there was a map.
const withoutJumps = (map) => new Proxy(map, {
  get: (target, key) => {
    if (key === 'jumpTo') return nothing
    return typeof target[key] === 'function' ? target[key].bind(target) : target[key]
  },
})

/**
 * `mapRef`: the map, which has loaded. `client`: from `createGisClient`. `getInsets()`: what covers the map. `pointer`:
 * from `createPointer`. `onHistory({ back, forward, canBack, canForward })` hears when a view can be returned to
 * (`createViewHistory`); `onCatalog(catalog)` when the list of layers of `/gis/catalog` has arrived. `slot`: the element
 * for the viewer's own controls while they are open.
 */
export function ViewerBridge({ mapRef, client, getInsets, pointer, onHistory, onCatalog, slot }) {
  const stillMap = useMemo(() => ({ current: withoutJumps(mapRef.current) }), [mapRef])
  const viewer = useGisViewer({
    mapRef: stillMap, mapReady: true, client, producerRepo: 'aguayluz-pr', activeLayers: NO_LAYERS, sourceIdFor: noSource, applyLayerVisibility: nothing,
  })
  const { catalog, cursor } = viewer
  const [history, setHistory] = useState(null)

  useEffect(() => createViewHistory(mapRef.current, setHistory), [mapRef])
  useEffect(() => {
    if (history) onHistory(history)
  }, [history, onHistory])
  useEffect(() => onCatalog(catalog), [catalog, onCatalog])
  useEffect(() => pointer.set(cursor), [cursor, pointer])

  if (!slot || !history) return null
  const { back: goBack, forward: goForward, ...steps } = history
  return createPortal(<ViewerControls viewer={{ ...viewer, ...steps, goBack, goForward }} map={mapRef.current} getInsets={getInsets} />, slot)
}

/** The viewer's controls. Whatever they say about layers and views comes from the store and goes to it. */
function ViewerControls({ viewer, map, getInsets }) {
  const { t } = useWorkspaceMessages()
  const { toast } = useToast()
  const store = useWorkspaceStore()
  const actions = useWorkspaceActions()
  const shown = useLayers().filter(({ visible }) => visible)
  // "/", or "#/" in the export that opens from a file.
  const root = useHref('/').replace(/\/$/, '')
  const [bookmarks, setBookmarks] = useState(() => readBookmarks(localStorage))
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
  // A bookmark keeps the form that the shared viewer reads, with the names of the server's list. `view` beside them is all
  // that the map shows.
  const save = (name) => {
    actions.setCamera(cameraOf(map))
    setBookmarks(saveBookmark(localStorage, name, {
      ...cameraOf(map),
      layers: Object.fromEntries(shown.filter(({ layer }) => layer.catalogId).map(({ layer, opacity }) => [layer.catalogId, opacity])),
      view: store.getView(),
    }))
  }
  const open = (bookmark) => {
    const { view, dropped } = bookmarkView(bookmark, REGISTRY)
    actions.applyView(view)
    if (dropped.length) toast({ title: t('map.partly_known', { names: namesText(dropped) }) })
  }

  return (
    <GisViewerControls
      {...viewer}
      catalog={{ ...viewer.catalog, layers: [...(viewer.catalog?.layers ?? []), ...titles] }}
      goHome={() => home(map, { insets: getInsets() })}
      flyToHit={flyToHit}
      layerOpacity={Object.fromEntries(adjustable.map(({ id, opacity }) => [id, opacity]))}
      setLayerOpacity={actions.setLayerOpacity}
      saveViewToUrl={saveViewToUrl}
      bookmarks={bookmarks}
      saveBookmark={save}
      deleteBookmark={(name) => setBookmarks(deleteBookmark(localStorage, name))}
      restoreBookmark={open}
      print={() => {
        setPrintError(null)
        printView(map, shown).catch((error) => setPrintError(String(error?.message ?? error)))
      }}
      printError={printError}
    />
  )
}
