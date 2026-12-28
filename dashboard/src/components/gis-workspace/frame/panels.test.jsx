// The panels of the workspace read the same data as the cards of the map, so they say the same about it: a part that
// could not be read is missing and not zero, a date of a record is the day its source means, and what the page closes
// by itself is no change of the person.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MapApiProvider, WorkspaceDataProvider } from '../data/WorkspaceData.jsx'
import { REGISTRY } from '../registry/index.js'
import { WorkspaceProvider } from '../state/WorkspaceProvider.jsx'
import { createWorkspaceStore } from '../state/workspaceStore.js'
import AnalysisPanel from './AnalysisPanel.jsx'
import LayerManager from './LayerManager.jsx'
import TimelinePanel from './TimelinePanel.jsx'
import WorkspaceDocks from './WorkspaceDocks.jsx'

const point = (properties) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [-66.1, 18.4] }, properties })
const collection = (...features) => ({ type: 'FeatureCollection', features })
const ASSETS = [{ asset_id: 'P1', asset_name: 'Palo Seco', asset_type: 'power' }]
// The first is a day that the import wrote as midnight UTC, the second an instant: 8 PM of the day before in Puerto Rico.
const ALERTS = [
  { alert_id: 'A1', module_id: 'sdwis', severity: 2, source_title: 'Violation', source_ref: 'EPA SDWIS VIOLATION 1', start_at: '2026-06-01T00:00:00Z' },
  { alert_id: 'A2', module_id: 'sdwis', severity: 2, source_title: 'Warning', source_ref: 'NWS 2', start_at: '2026-06-01T00:00:00Z' },
]
const SERVER = {
  '/gis-workspace/manifest': { layers: REGISTRY.layers.map(({ id }) => ({ layer_id: id, feature_count: 1, data_available: true })) },
  '/assets.geojson': collection(...ASSETS.map(point)),
  '/assets': ASSETS,
  '/alerts.geojson': collection(...ALERTS.map(point)),
}

let server
let store
beforeEach(() => {
  server = { ...SERVER }
  vi.stubGlobal('fetch', async (address) => {
    const answer = server[new URL(address, 'http://localhost').pathname]
    return typeof answer === 'number' || answer === undefined
      ? new Response('{}', { status: answer ?? 404 })
      : new Response(JSON.stringify(answer))
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function show(panel, { initial, api = null } = {}) {
  store = createWorkspaceStore({ registry: REGISTRY, initial })
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queries}>
      <WorkspaceProvider store={store}>
        <MapApiProvider api={api}>
          <WorkspaceDataProvider active>{panel}</WorkspaceDataProvider>
        </MapApiProvider>
      </WorkspaceProvider>
    </QueryClientProvider>,
  )
}
// The row of a layer that is on: its first button switches it, and is pressed.
const row = (title) => screen.getByRole('button', { name: new RegExp(`${title}$`), pressed: true }).closest('li')

describe('the list of layers', () => {
  it('says that a part of a layer is missing, beside what is shown, and reads that part again', async () => {
    // The rows hold the assets without a place. The map file, which holds the others, arrived.
    server['/assets'] = 503
    show(<LayerManager />)
    await waitFor(() => expect(row('Power assets')).toHaveTextContent('Part of this data is missing. The source answered with error 503.'))
    expect(row('Power assets')).toHaveTextContent('Mapped features after filters: 1')

    server['/assets'] = ASSETS
    fireEvent.click(within(row('Power assets')).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(row('Power assets')).not.toHaveTextContent('Part of this data is missing'))
    expect(within(row('Power assets')).queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('offers what the map refused to the map again, and no second try while there is no map', async () => {
    const api = { redraw: vi.fn() }
    const { unmount } = show(<LayerManager />, { api })
    await waitFor(() => expect(row('Power assets')).toHaveTextContent('Mapped features after filters: 1'))
    act(() => store.actions.setStatus('power_assets', { state: 'error', reason: 'not_drawn' }))
    expect(row('Power assets')).toHaveTextContent('Could not load · The map could not draw this layer.')
    fireEvent.click(within(row('Power assets')).getByRole('button', { name: 'Try again' }))
    expect(api.redraw.mock.calls).toEqual([['power_assets']])
    unmount()

    show(<LayerManager />)
    await waitFor(() => expect(row('Power assets')).toHaveTextContent('Mapped features after filters: 1'))
    act(() => store.actions.setStatus('power_assets', { state: 'error', reason: 'not_drawn' }))
    expect(within(row('Power assets')).queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })
})

describe('the table of records', () => {
  it('says that a part is missing where it counts the records without a place', async () => {
    server['/assets'] = 503
    show(<AnalysisPanel />)
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'power_assets' } })
    const note = await screen.findByText(/^Part of this data is missing\. The source answered with error 503\./)
    expect(note).toHaveAttribute('role', 'status')
    expect(screen.getByText(/Without location: 0/)).toBeInTheDocument()

    server['/assets'] = ASSETS
    fireEvent.click(within(note).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(note).not.toBeInTheDocument())
  })

  it('shows a date of a record as its source means it', async () => {
    show(<AnalysisPanel />)
    act(() => store.actions.setLayerVisible('other_alerts', true))
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'other_alerts' } })
    const started = () => screen.getByText('Start', { selector: 'dt' }).nextElementSibling
    fireEvent.click(await screen.findByRole('button', { name: /Violation/ }))
    // A day, and not the evening before it in Puerto Rico.
    expect(started()).toHaveTextContent(/^Jun 1, 2026$/)
    fireEvent.click(screen.getByRole('button', { name: /Warning/ }))
    expect(started()).toHaveTextContent(/^May 31, 2026, 8:00 PM$/)
  })
})

describe('the timeline', () => {
  // Two hazard alerts. The map file holds the one with a place. The rows hold both: the other, which is the newer one,
  // is known from them only, and the window of the mode ends at the newest alert.
  const FLOOD = { alert_id: 'H1', event_type: 'hazard', module_id: 'nws', severity: 3, source_title: 'Flood', source_ref: 'NWS 9', start_at: '2026-06-02T10:00:00Z' }
  const SURGE = { alert_id: 'H2', event_type: 'hazard', module_id: 'nws', severity: 3, source_title: 'Surge', source_ref: 'NWS 10', start_at: '2026-06-03T10:00:00Z' }
  const ROWS = { total: 2, offset: 0, items: [FLOOD, SURGE] }
  const hazards = async () => (await screen.findByRole('heading', { name: 'Hazard alerts' })).closest('section')
  beforeEach(() => { server['/alerts.geojson'] = collection(point(FLOOD)) })

  it('says that a part of the alerts is missing, before the window and the counts that were worked out without it', async () => {
    server['/alerts'] = 503
    show(<TimelinePanel />, { initial: { mode: 'hazards' } })
    const section = await hazards()
    await waitFor(() => expect(section).toHaveTextContent('Records read1'))
    expect(section).toHaveTextContent('Effective window: May 3, 2026, 6:00 AM to Jun 2, 2026, 6:00 AM')
    const note = within(section).getByRole('status')
    expect(note).toHaveTextContent(/^Part of this data is missing\. The source answered with error 503\./)
    expect(note.compareDocumentPosition(within(section).getByText(/^Effective window:/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    server['/alerts'] = ROWS
    fireEvent.click(within(note).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(within(section).queryByRole('status')).not.toBeInTheDocument())
    // The window ends at the alert without a place now: a day later than the panel said while that part was missing.
    expect(section).toHaveTextContent('Effective window: May 4, 2026, 6:00 AM to Jun 3, 2026, 6:00 AM')
  })

  it('has no such note while everything was read', async () => {
    server['/alerts'] = ROWS
    show(<TimelinePanel />, { initial: { mode: 'hazards' } })
    const section = await hazards()
    await waitFor(() => expect(section).toHaveTextContent('Effective window: May 4, 2026, 6:00 AM to Jun 3, 2026, 6:00 AM'))
    expect(section).toHaveTextContent('Records read1')
    expect(within(section).queryByRole('status')).not.toBeInTheDocument()
    expect(within(section).queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })
})

describe('a dock that has no room', () => {
  const open = () => Object.fromEntries(Object.entries(store.getState().docks).map(([side, dock]) => [side, dock.open]))

  function Frame() {
    const frameRef = useRef(null)
    return <div ref={frameRef} data-frame><WorkspaceDocks active frameRef={frameRef} onInsets={() => {}} /></div>
  }
  function showIn(width) {
    vi.stubGlobal('innerWidth', width)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function box() {
      const size = this.hasAttribute?.('data-frame') ? { width, height: 700 } : { width: 0, height: 0 }
      return { x: 0, y: 0, left: 0, top: 0, right: size.width, bottom: size.height, ...size, toJSON() {} }
    })
    show(<Frame />)
    // As when what is stored arrives, or a link is followed: both docks are open, and nobody opened them.
    act(() => store.quietly(() => ['layers', 'sources'].forEach((panel) => store.actions.openPanel(panel))))
  }

  it('is closed by the page without that being a change of the person', async () => {
    // What is stored came back into a window that is too narrow for two docks: nobody opened anything.
    showIn(900)
    await waitFor(() => expect(open()).toEqual({ left: 'layers', right: null, bottom: null }))
    expect(store.getRevision()).toBe(0)
  })

  it('is closed by the page without that being a change of the person, whatever the person changed before', async () => {
    vi.stubGlobal('innerWidth', 900)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function box() {
      const size = this.hasAttribute?.('data-frame') ? { width: 900, height: 700 } : { width: 0, height: 0 }
      return { x: 0, y: 0, left: 0, top: 0, right: size.width, bottom: size.height, ...size, toJSON() {} }
    })
    show(<Frame />)
    // One change of the person that has nothing to do with the docks, while no dock is open.
    act(() => store.actions.setLayerVisible('other_alerts', true))
    expect(store.getRevision()).toBe(1)
    // Then what is stored arrives, or a link is followed: both docks are open, and nobody opened them.
    act(() => store.quietly(() => ['layers', 'sources'].forEach((panel) => store.actions.openPanel(panel))))
    await waitFor(() => expect(open()).toEqual({ left: 'layers', right: null, bottom: null }))
    expect(store.getRevision()).toBe(1)
  })

  it('is a change of the person when it gives way to the dock that the person opens', async () => {
    showIn(900)
    await waitFor(() => expect(open()).toEqual({ left: 'layers', right: null, bottom: null }))
    act(() => store.actions.openPanel('sources'))
    await waitFor(() => expect(open()).toEqual({ left: null, right: 'sources', bottom: null }))
    // Opening one and closing the other.
    expect(store.getRevision()).toBe(2)
  })

  it('stays open in a window that has room for both', async () => {
    showIn(1400)
    await screen.findByRole('navigation', { name: 'Workspace panel rail' })
    expect(open()).toEqual({ left: 'layers', right: 'sources', bottom: null })
    expect(store.getRevision()).toBe(0)
  })
})
