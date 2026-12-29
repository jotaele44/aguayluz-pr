// For tests only: the map component on a strict engine map, with the real registry, store and layer runtime, and no
// server. Each test file has to put `EngineMap` in the place of MapLibre itself: vitest replaces a module per file.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import AssetMap from '@/components/AssetMap'
import { WorkspaceDataProvider } from '@/components/gis-workspace/data/WorkspaceData'
import { HOME_EXTENT } from '@/components/gis-workspace/host/extent'
import { REGISTRY } from '@/components/gis-workspace/registry'
import { WorkspaceProvider, useWorkspace } from '@/components/gis-workspace/state/WorkspaceProvider'
import { createWorkspaceStore } from '@/components/gis-workspace/state/workspaceStore'
import { EngineMap, at } from './engineMap'

const LAYERS = (state, select) => select.layers(state)
const SELECTION = (state) => state.selection
const NO_DATA = {}

function Page({ store, onSelect, ...props }) {
  return (
    <AssetMap
      layers={useWorkspace(LAYERS)}
      selection={useWorkspace(SELECTION)}
      data={NO_DATA}
      basemap="local"
      terrain={false}
      homeExtent={HOME_EXTENT}
      onSelect={(hit) => {
        store.actions.select(hit)
        onSelect?.(hit)
      }}
      {...props}
    />
  )
}

/**
 * Renders the map with these props, its data among them (`{ [layerId]: features }`). `on`: layers to switch on, for
 * alerts and gauges are not shown by themselves. `load`: whether the style has loaded.
 */
export function renderMap({ on = [], load = true, ...props } = {}) {
  const store = createWorkspaceStore({ registry: REGISTRY })
  for (const id of on) store.actions.setLayerVisible(id, true)
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const page = (more) => (
    <MemoryRouter>
      <QueryClientProvider client={queries}>
        <WorkspaceProvider store={store}>
          <WorkspaceDataProvider active={false}><Page store={store} {...props} {...more} /></WorkspaceDataProvider>
        </WorkspaceProvider>
      </QueryClientProvider>
    </MemoryRouter>
  )
  const view = render(page())
  const map = EngineMap.last
  if (load) act(() => map.load())
  return { ...view, store, map, update: (more) => view.rerender(page(more)) }
}

export const move = (map, lng, lat = 10) => act(() => map.fire('mousemove', at(lng, lat)))
export const click = (map, lng, lat = 10) => act(async () => map.fire('click', at(lng, lat)))
export const callsOf = (map, name) => map.calls.filter(([call]) => call === name).map(([, ...args]) => args)
