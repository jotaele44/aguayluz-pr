import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

// The facilities whose positions the USGS keeps back. The owner decides whether the map may draw them.
const FACILITIES = vi.hoisted(() => ['tanks', 'pump_stations', 'treatment_plants', 'wastewater_plants', 'intakes', 'wells'])
const withheld = vi.hoisted(() => ({ list: null }))
vi.mock('./withheld.js', async (original) => {
  withheld.list = (await original()).WITHHELD_LAYERS
  return { WITHHELD_LAYERS: FACILITIES }
})
vi.mock('maplibre-gl', async () => ({
  setWorkerUrl: vi.fn(),
  Map: (await import('../../../test/engineMap.js')).EngineMap,
  NavigationControl: class NavigationControl {},
  ScaleControl: class ScaleControl {},
}))
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url', () => ({ default: 'worker.js' }))

import { MESSAGES } from '../messages.js'
import { WorkspaceProvider } from '../state/WorkspaceProvider.jsx'
import { WorkspaceDataProvider, useDrawnFeatures, useLayers } from '../data/WorkspaceData.jsx'
import SourcePanel from '../frame/SourcePanel.jsx'
import { bookmarkView, readLink } from '../state/urlState.js'
import { createWorkspaceStore } from '../state/workspaceStore.js'
import { point } from '../../../test/records.js'
import { renderMap } from '../../../test/renderMap.jsx'
import { REGISTRY, layersOfMode, validateRegistry } from './index.js'
import { LAYERS } from './layers.js'
import { MODES } from './modes.js'

const ids = (entries) => entries.map(({ id }) => id)
const selectable = REGISTRY.modes.filter((mode) => mode.selectable)
const CAMERA = { center: [-66.6, 18.1], zoom: 10, bearing: 0, pitch: 0 }

afterEach(() => vi.unstubAllGlobals())

describe('the list of withheld layers', () => {
  // An id with a slip of the pen would take nothing off the map, and nobody would notice.
  it('names only layers that exist', () => {
    expect(withheld.list.filter((id) => !ids(LAYERS).includes(id))).toEqual([])
    expect(FACILITIES.filter((id) => !ids(LAYERS).includes(id))).toEqual([])
  })
})

describe('a map without the facilities', () => {
  it('has a registry without a problem that names none of them', () => {
    expect(validateRegistry(REGISTRY)).toEqual([])
    expect(ids(REGISTRY.layers)).toEqual(ids(LAYERS).filter((id) => !FACILITIES.includes(id)))
    expect(FACILITIES.filter((id) => REGISTRY.layerById[id])).toEqual([])
    const named = JSON.stringify(REGISTRY.modes).match(/"[a-z_]+"/g).map((text) => text.slice(1, -1))
    expect(named.filter((name) => FACILITIES.includes(name))).toEqual([])
    for (const { id, subgroups } of REGISTRY.groups) {
      const own = REGISTRY.layers.filter(({ group }) => group === id)
      expect(own, id).not.toEqual([])
      for (const subgroup of subgroups) expect(own.some((layer) => layer.subgroup === subgroup.id), subgroup.id).toBe(true)
    }
  })

  it('keeps every mode, with all its other layers as they are', () => {
    expect(ids(REGISTRY.modes)).toEqual(ids(MODES))
    for (const mode of MODES) {
      const { layers, order, basemap, terrain, panels } = REGISTRY.modeById[mode.id]
      const left = Object.entries(mode.layers).filter(([id]) => !FACILITIES.includes(id))
      expect({ layers: Object.entries(layers), order, basemap, terrain, panels }, mode.id)
        .toEqual({ layers: left, order: mode.order && mode.order.filter((id) => !FACILITIES.includes(id)), basemap: mode.basemap, terrain: mode.terrain, panels: mode.panels })
      expect(ids(layersOfMode(mode.id)).sort(), mode.id).toEqual(left.map(([id]) => id).sort())
    }
  })

  it('offers no layer set that has nothing of its own left', () => {
    // Without the plants the set "Wastewater" would show watersheds and no more, as if there were no wastewater.
    expect(ids(REGISTRY.modeById.water_infrastructure.presets)).toEqual(['drinking_water'])
    expect(ids(REGISTRY.modeById.hydrology.presets)).toEqual(['surface_water', 'groundwater', 'rain_and_rivers'])
    expect(REGISTRY.modeById.hydrology.presets[1].layers).toMatchObject({ aquifers: { visible: true }, springs: { visible: true } })
  })

  it('says so where the text of a mode still names them, and says nothing of them otherwise', () => {
    const told = Object.fromEntries(selectable.map(({ id, narrative }) => [id, narrative.caveatKeys]))
    for (const mode of MODES.filter(({ selectable: open }) => open)) {
      const isShort = Object.keys(mode.layers).some((id) => FACILITIES.includes(id))
      expect(told[mode.id].includes('caveat.withheld'), mode.id).toBe(isShort)
    }
    expect(told.hydrology).toEqual(['caveat.withheld', 'caveat.mona', 'caveat.drought_footprint', 'caveat.wetland_age'])
    expect(MESSAGES.en['caveat.withheld']).toMatch(/not on the map/)
  })

  it('drops them from what is stored, from a link and from a bookmark, and says which', () => {
    const store = createWorkspaceStore({ registry: REGISTRY })
    const dropped = store.load({ version: 1, mode: 'water_infrastructure', overrides: { water_infrastructure: { layers: { tanks: { visible: true }, dams: { visible: false } } } }, favourites: ['wells', 'dams'] })
    expect(dropped).toEqual(['overrides.water_infrastructure.layers.tanks', 'favourites.wells'])
    expect(store.getState()).toMatchObject({ mode: 'water_infrastructure', favourites: ['dams'] })
    expect(store.select.layer(store.getState(), 'dams').visible).toBe(false)

    const link = encodeURIComponent('map=10/18.1/-66.6/0/0&layers=wells:1,aquifers:0.5&mode=geology&basemap=local')
    const read = readLink({ search: `?view=v1.${link}`, hash: '' }, REGISTRY)
    expect(read.dropped).toEqual(['wells'])
    expect(read.view.layers).toEqual({ aquifers: { visible: true, opacity: 0.5 } })
    const { dropped: gone } = bookmarkView({ state: { ...CAMERA, layers: {}, view: { ...store.getView(), layers: { intakes: { visible: true } } } } }, REGISTRY)
    expect(gone).toEqual(['layers.intakes'])
  })

  it('draws none of them and asks for none, whatever a person switches on', async () => {
    const data = Object.fromEntries([...FACILITIES, 'dams', 'springs'].map((id) => [id, [point(20, { id, name: id })]]))
    const { map, store } = renderMap({ on: ids(LAYERS), data })
    expect(map.getLayersOrder()).toEqual(expect.arrayContaining(['dams-dot', 'springs-dot']))
    const { sources, layers } = map.getStyle()
    const names = [...Object.keys(sources).map((id) => id.replace('src-', '')), ...ids(layers).map((id) => id.split('-')[0])]
    expect(names.filter((name) => FACILITIES.includes(name))).toEqual([])

    const asked = []
    vi.stubGlobal('fetch', async (address) => {
      asked.push(String(address))
      return new Response('{}', { status: 404 })
    })
    for (const { id } of selectable) {
      store.actions.setMode(id)
      store.actions.showAll(ids(LAYERS))
      const Reader = () => {
        useLayers()
        useDrawnFeatures()
        return null
      }
      render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <WorkspaceProvider store={store}><WorkspaceDataProvider active><Reader /></WorkspaceDataProvider></WorkspaceProvider>
        </QueryClientProvider>,
      )
    }
    await waitFor(() => expect(asked.filter((address) => address.endsWith('type=dam')).length).toBe(selectable.length))
    const kinds = asked.map((address) => new URL(address).searchParams.get('type')).filter(Boolean)
    expect(kinds).not.toEqual([])
    expect(kinds.filter((kind) => FACILITIES.includes(`${kind}s`))).toEqual([])
  })

  it('names none of them among the sources, though the server lists every layer it knows', async () => {
    const listed = [...FACILITIES, 'dams'].map((id) => ({ layer_id: id, dataset_id: `dataset of ${id}` }))
    vi.stubGlobal('fetch', async (address) => (String(address).includes('/gis-workspace/manifest')
      ? new Response(JSON.stringify({ contract_version: 'manifest', layers: listed }))
      : new Response('{}', { status: 404 })))
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <WorkspaceProvider store={createWorkspaceStore({ registry: REGISTRY })}>
          <WorkspaceDataProvider active><SourcePanel /></WorkspaceDataProvider>
        </WorkspaceProvider>
      </QueryClientProvider>,
    )
    expect(await screen.findByText('dataset of dams')).toBeInTheDocument()
    expect(screen.getByText(MESSAGES.en['layer.dams'])).toBeInTheDocument()
    expect(screen.queryByText(/^dataset of (?!dams)/)).not.toBeInTheDocument()
    for (const id of FACILITIES) expect(screen.queryByText(MESSAGES.en[`layer.${id}`]), id).not.toBeInTheDocument()
  })
})
