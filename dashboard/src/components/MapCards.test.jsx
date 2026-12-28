import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MapApiProvider, WorkspaceDataProvider } from './gis-workspace/data/WorkspaceData'
import { NO_INSETS } from './gis-workspace/frame/overlayParts'
import { t } from './gis-workspace/messages'
import { REGISTRY } from './gis-workspace/registry'
import { WorkspaceProvider } from './gis-workspace/state/WorkspaceProvider'
import { createWorkspaceStore } from './gis-workspace/state/workspaceStore'
import { IntelCard, LeftCards } from './MapCards'

const point = (properties, place = [-66.1, 18.4]) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: place }, properties })
const collection = (...features) => ({ type: 'FeatureCollection', features })
const area = (geoid, name) => ({
  type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[-66, 18], [-66.1, 18], [-66, 18.1], [-66, 18]]] }, properties: { geoid, name },
})
const ASSETS = [
  { asset_id: 'P1', asset_name: 'Palo Seco', asset_type: 'power', review_status: 'needs_review' },
  { asset_id: 'W1', asset_name: 'La Plata', asset_type: 'water', asset_subtype: 'reservoir' },
  { asset_id: 'S1', asset_name: 'Río', asset_type: 'water', asset_subtype: 'stream' },
  { asset_id: 'S2', asset_name: 'Lago', asset_type: 'water', asset_subtype: 'lake' },
]
const alert = (alert_id, more) => point({ alert_id, module_id: 'sdwis', severity: 2, ...more })

// One answer per address; an address that is not here answers 404.
const SERVER = {
  '/gis-workspace/manifest': { layers: REGISTRY.layers.map(({ id }) => ({ layer_id: id, feature_count: 1, data_available: true })) },
  '/assets.geojson': collection(...ASSETS.map((asset) => point(asset))),
  '/assets': ASSETS,
  '/municipios.geojson': collection(area('72113', 'Ponce'), area('72021', 'Bayamón')),
  '/barrios.geojson': collection(area('1', 'Playa')),
  '/events': { items: [{ event_id: 'E1', linked_asset_ids: ['P1'] }, { event_id: 'E2', linked_asset_ids: [] }] },
  '/alerts.geojson': collection(alert('A1', { is_critical: true }), alert('A2'), alert('A3'), alert('H1', { module_id: 'WEATHER_HAZARD', event_type: 'hazard' })),
  '/hydromet/gauges.geojson': collection(point({ lid: 'G1', name: 'Río', flood_category: 'minor' })),
  '/hydromet/rainfall': { data_date: '2026-12-21', items: [{ geoid: '72113', obs_mean_in: 1.2 }] },
  '/readings': { items: [{ site_no: '72113', value: 2, observed_date: '2026-12-16' }] },
  '/municipios/event_density': {
    by_geoid: { 72113: 3 }, unresolved_by_name: { Nowhere: 1 }, matched_count: 3, unresolved_count: 1, total_events: 4, scope: { identity_effect: 'NONE' },
  },
}

let server
let store
beforeEach(() => {
  server = { ...SERVER }
  vi.stubGlobal('fetch', async (address) => {
    const answer = server[new URL(address, 'http://localhost').pathname]
    if (answer === 'never') return new Promise(() => {})
    return typeof answer === 'number' || answer === undefined
      ? new Response('{}', { status: answer ?? 404 })
      : new Response(JSON.stringify(answer))
  })
})
afterEach(() => vi.unstubAllGlobals())

function show({ on = [], api = null } = {}) {
  store = createWorkspaceStore({ registry: REGISTRY })
  for (const id of on) store.actions.setLayerVisible(id, true)
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queries}>
      <WorkspaceProvider store={store}>
        <MapApiProvider api={api}>
          <WorkspaceDataProvider active>
            <LeftCards insets={NO_INSETS} toolsOpen={false} onToggleTools={() => {}} />
            <IntelCard />
          </WorkspaceDataProvider>
        </MapApiProvider>
      </WorkspaceProvider>
    </QueryClientProvider>,
  )
}
const button = (name) => screen.getByRole('button', { name })
const rgb = (hex) => `rgb(${[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(', ')})`
const legend = () => screen.getByRole('group', { name: 'Map legend' })
// The title of a layer in the note of what cannot be shown. The legend names every layer that is on, in a span of its own.
const PROBLEM = 'span.text-red-300'
const settings = (id) => store.select.layer(store.getState(), id)
const setStatus = (id, status) => act(() => store.actions.setStatus(id, status))

describe('the numbers on the buttons', () => {
  it('count the records with a place, also of layers that are off', async () => {
    show()
    await waitFor(() => expect(button('Alerts 4')).toHaveAttribute('aria-pressed', 'false'))
    expect(await screen.findByRole('button', { name: 'River gauges 1' })).toHaveAttribute('aria-pressed', 'false')
    // Two layers share this file and one button.
    expect(button('Water 3')).toHaveAttribute('aria-pressed', 'true')
    expect(button('Power 1')).toBeInTheDocument()
    expect(button('Events (sample) 1')).toBeInTheDocument()
    expect(screen.getByText('4/4')).toBeInTheDocument()
  })

  it('are not 0 while nothing is known, nor when the file could not be read', async () => {
    server['/assets.geojson'] = 503
    server['/alerts.geojson'] = 'never'
    server['/hydromet/gauges.geojson'] = collection()
    show()
    expect(button('Power …')).toBeInTheDocument()
    expect(button('River gauges …')).toBeInTheDocument()
    await waitFor(() => expect(button('Power unavailable')).toBeInTheDocument())
    expect(button('Events (sample) unavailable')).toBeInTheDocument()
    expect(button('Alerts …')).toBeInTheDocument()
    // This one was read, and there is none.
    await waitFor(() => expect(button('River gauges 0')).toBeInTheDocument())
  })

  it('are known without the manifest when the file has records, a kind without any included', async () => {
    server['/gis-workspace/manifest'] = 500
    show()
    expect(await screen.findByRole('button', { name: 'Other 0' })).toBeInTheDocument()
    expect(screen.getByText('4/4')).toBeInTheDocument()
  })

  it('tell how many assets are drawn of those that are switched on', async () => {
    show()
    await screen.findByText('4/4')
    fireEvent.click(button('Water 3'))
    expect([settings('water_infrastructure').visible, settings('water_monitoring_sites').visible]).toEqual([false, false])
    expect(screen.getByText('1/4')).toBeInTheDocument()
    fireEvent.click(button('Water 3'))
    expect([settings('water_infrastructure').visible, settings('water_monitoring_sites').visible]).toEqual([true, true])
  })
})

describe('the filters', () => {
  it('leave the critical alerts, in both alert layers, and nothing else of their filters', async () => {
    show()
    await screen.findByRole('button', { name: 'Alerts 4' })
    expect(screen.queryByRole('button', { name: 'Life-safety critical alerts only' })).not.toBeInTheDocument()
    fireEvent.click(button('Alerts 4'))
    act(() => store.actions.setLayerFilter('other_alerts', { text: 'A' }))

    fireEvent.click(button('Life-safety critical alerts only'))
    expect(settings('other_alerts').filter).toEqual({ text: 'A', criticalOnly: true })
    expect(settings('hazard_alerts').filter).toEqual({ criticalOnly: true })
    expect(button('Alerts 1')).toBeInTheDocument()

    fireEvent.click(button('Life-safety critical alerts only'))
    expect(settings('other_alerts').filter).toEqual({ text: 'A' })
    expect(settings('hazard_alerts').filter).toBeNull()
  })

  it('leave the assets that need a review', async () => {
    show()
    await screen.findByText('4/4')
    fireEvent.click(button('Review-needed assets only'))
    expect(button('Review-needed assets only')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('1/4')).toBeInTheDocument()
    expect(button('Water 3')).toBeInTheDocument()
  })
})

describe('a button', () => {
  it('switches terrain on, and off again', () => {
    show()
    for (const isOn of [true, false]) {
      fireEvent.click(button('Terrain'))
      expect(store.select.terrain(store.getState())).toBe(isOn)
      expect(button('Terrain')).toHaveAttribute('aria-pressed', String(isOn))
    }
  })

  it('of two layers does the same to both, also when only one was on', async () => {
    show()
    await screen.findByText('4/4')
    const both = () => ['water_infrastructure', 'water_monitoring_sites'].map((id) => settings(id).visible)
    act(() => store.actions.setLayerVisible('water_monitoring_sites', false))
    fireEvent.click(button('Water 3'))
    expect(both()).toEqual([false, false])
    fireEvent.click(button('Water 3'))
    expect(both()).toEqual([true, true])
  })
})

describe('a layer that cannot be shown', () => {
  it('says why, and is read again on request', async () => {
    server['/barrios.geojson'] = 503
    show()
    expect(screen.queryByText('Barrios', { selector: 'span' })).not.toBeInTheDocument()
    fireEvent.click(button('Barrios'))
    const problem = (await screen.findByText('Barrios', { selector: PROBLEM })).parentElement
    expect(problem).toHaveTextContent('Could not load. The source answered with error 503.')

    server['/barrios.geojson'] = SERVER['/barrios.geojson']
    fireEvent.click(within(problem).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(problem).not.toBeInTheDocument())
  })

  it.each([
    ['/assets.geojson', 'power_assets'], ['/municipios.geojson', 'municipios'], ['/events', 'service_events'],
    ['/alerts.geojson', 'hazard_alerts'], ['/hydromet/gauges.geojson', 'river_gauges'],
    // It has no button here. A link or another mode shows it.
    ['/hydro/points.geojson', 'springs'],
  ])('is named when %s cannot be read', async (path, id) => {
    server[path] = 503
    show({ on: [id] })
    const problem = (await screen.findByText(t(REGISTRY.layerById[id].titleKey), { selector: PROBLEM })).parentElement
    expect(problem).toHaveTextContent('Could not load. The source answered with error 503.')
  })

  it('says that a part of it is missing, beside what is shown, until that part has been read', async () => {
    // The rows hold the assets without a place. The map file, which holds the others, arrived.
    server['/assets'] = 503
    show()
    const problem = (await screen.findByText('Wastewater assets', { selector: PROBLEM })).parentElement
    expect(problem).toHaveTextContent('Part of this data is missing. The source answered with error 503.')
    expect(button('Wastewater 0')).toHaveAttribute('aria-pressed', 'true')

    server['/assets'] = ASSETS
    fireEvent.click(within(problem).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(problem).not.toBeInTheDocument())
  })

  it('offers what the map refused to the map again, and does not read the same data once more', async () => {
    const api = { redraw: vi.fn() }
    const asked = []
    const answer = fetch
    vi.stubGlobal('fetch', (address) => {
      asked.push(new URL(address, 'http://localhost').pathname)
      return answer(address)
    })
    show({ on: ['barrios'], api })
    await waitFor(() => expect(button('Barrios')).toHaveAttribute('aria-pressed', 'true'))
    setStatus('barrios', { state: 'error', reason: 'not_drawn' })
    const problem = (await screen.findByText('Barrios', { selector: PROBLEM })).parentElement
    expect(problem).toHaveTextContent('Could not load. The map could not draw this layer.')
    const reads = asked.length
    fireEvent.click(within(problem).getByRole('button', { name: 'Try again' }))
    expect(api.redraw.mock.calls).toEqual([['barrios']])
    expect(asked).toHaveLength(reads)
    // The map says how it went. Until then the note stays.
    expect(problem).toBeInTheDocument()
    setStatus('barrios', { state: 'ready' })
    await waitFor(() => expect(problem).not.toBeInTheDocument())
  })

  it('offers no second try for it while there is no map to ask', async () => {
    show({ on: ['barrios'] })
    await waitFor(() => expect(button('Barrios')).toHaveAttribute('aria-pressed', 'true'))
    setStatus('barrios', { state: 'error', reason: 'not_drawn' })
    const problem = (await screen.findByText('Barrios', { selector: PROBLEM })).parentElement
    expect(within(problem).queryByRole('button')).not.toBeInTheDocument()
  })

  it('says it for the drought as well, where the map was just empty before', async () => {
    server['/gis-workspace/manifest'] = {
      layers: [{ layer_id: 'municipio_status', data_available: true, subjects: [{ subject_id: 'drought', data_available: false, unavailable_reason: 'drought_conditions.jsonl is missing.' }] }],
    }
    server['/readings'] = { items: [] }
    show()
    expect(await screen.findByText('Unavailable: drought_conditions.jsonl is missing.', { exact: false })).toBeInTheDocument()
    expect(within(legend()).queryByText('Drought (USDM)')).not.toBeInTheDocument()
  })
})

describe('the municipio fill', () => {
  it('shows one subject at a time, or none', async () => {
    show()
    expect(button('Drought')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(button('Rainfall'))
    expect(settings('municipio_status')).toMatchObject({ visible: true, subject: 'rainfall' })
    expect(await screen.findByText('2026-12-21 12Z')).toBeInTheDocument()
    expect(screen.getByText(/1 municipios/)).toBeInTheDocument()
    expect(within(legend()).getByText('Rainfall · Stage IV 1-day mean')).toBeInTheDocument()

    fireEvent.click(button('Off'))
    expect(settings('municipio_status').visible).toBe(false)
    expect(button('Rainfall')).toHaveAttribute('aria-pressed', 'false')
    expect(within(legend()).queryByText(/Rainfall/)).not.toBeInTheDocument()
    fireEvent.click(button('Rainfall'))
    expect(settings('municipio_status')).toMatchObject({ visible: true, subject: 'rainfall' })
  })

  it('makes nothing of a density that could not be read, and says what the numbers cover when it could', async () => {
    server['/municipios/event_density'] = 503
    show()
    fireEvent.click(button('Density'))
    expect(await screen.findByText('Density unavailable; no zero-event inference was made.')).toBeInTheDocument()
    expect(within(legend()).queryByText(/Event density/)).not.toBeInTheDocument()

    server['/municipios/event_density'] = SERVER['/municipios/event_density']
    fireEvent.click(button('Retry density'))
    expect(await screen.findByText('3 matched · 1 unresolved · 4 total')).toBeInTheDocument()
    expect(screen.getByText(/identity effect/)).toHaveTextContent('Aggregation: exact source string · identity effect NONE')
    expect(screen.queryByText(/Density unavailable/)).not.toBeInTheDocument()
    expect(within(legend()).getByText('Event density (full corpus)')).toBeInTheDocument()
  })

  it('says when the rainfall could not be read, which is not the same as none yet', async () => {
    server['/hydromet/rainfall'] = 503
    show()
    fireEvent.click(button('Rainfall'))
    expect(await screen.findByText(/^Rainfall unavailable \(.*error 503.*\); no fill is shown\.$/)).toBeInTheDocument()
    expect(screen.queryByText(/No Stage IV rainfall ingested yet/)).not.toBeInTheDocument()
  })

  it('says when the drought file has no records', async () => {
    server['/readings'] = { items: [] }
    show()
    expect(await screen.findByText(/No records/)).toBeInTheDocument()
  })

  it('says that the density is on its way', async () => {
    server['/municipios/event_density'] = 'never'
    show()
    fireEvent.click(button('Density'))
    expect(await screen.findByText('Loading full-corpus density…')).toBeInTheDocument()
  })

  it('says when there is no rainfall yet', async () => {
    server['/hydromet/rainfall'] = { data_date: null, items: [] }
    show()
    fireEvent.click(button('Rainfall'))
    expect(await screen.findByText('No Stage IV rainfall ingested yet; refresh it from the NWS Hydromet page.')).toBeInTheDocument()
  })

  it('says that the rainfall is on its way, which is not the same as none yet', () => {
    server['/hydromet/rainfall'] = 'never'
    show()
    fireEvent.click(button('Rainfall'))
    expect(screen.getByText('Loading rainfall…')).toBeInTheDocument()
    expect(screen.queryByText(/No Stage IV rainfall ingested yet/)).not.toBeInTheDocument()
  })

  it('says when the rainfall on the map is from an earlier read', async () => {
    show()
    fireEvent.click(button('Rainfall'))
    await screen.findByText('2026-12-21 12Z')
    server['/hydromet/rainfall'] = 503
    // The person comes back to this window, so the page reads its data again.
    act(() => { focusManager.setFocused(false); focusManager.setFocused(true) })
    expect(await screen.findByText(/not updated \(.*error 503.*\)/)).toBeInTheDocument()
    expect(screen.getByText('2026-12-21 12Z')).toBeInTheDocument()
    focusManager.setFocused(undefined)
  })
})

describe('the legend', () => {
  it('lists the kinds that are on the map now', async () => {
    show()
    await screen.findByText('4/4')
    const kinds = () => Array.from(legend().querySelectorAll('[data-legend-title]')).map((title) => title.textContent)
    expect(kinds()).toEqual(['Power assets', 'Water infrastructure', 'Water monitoring sites', 'Service events'])
    fireEvent.click(button('Power 1'))
    expect(kinds()).toEqual(['Water infrastructure', 'Water monitoring sites', 'Service events'])
    // The event is drawn at its asset, which is not its own place.
    expect(within(legend()).getByText('Ring: approximate place')).toBeInTheDocument()
  })

  it('shows each class in the colour that the map gives it', async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Alerts 4' }))
    fireEvent.click(button('River gauges 1'))
    const { hazard_alerts: alerts, river_gauges: gauges, municipio_status: fill } = REGISTRY.layerById
    await within(legend()).findByText('Drought (USDM)')
    for (const [classes, side] of [[alerts.classes, 'borderColor'], [gauges.classes, 'backgroundColor'], [fill.subjects.drought.classes, 'backgroundColor']]) {
      for (const { labelKey, color } of classes.items) {
        const names = within(legend()).getAllByText(t(labelKey))
        expect(names.some((name) => name.previousElementSibling?.style[side] === rgb(color)), labelKey).toBe(true)
        // An alert is a ring on the map: its mark has no filling in another colour, and nothing else has a ring.
        const filled = names.some((name) => name.previousElementSibling?.style.backgroundColor === rgb(color))
        expect(filled, labelKey).toBe(side === 'backgroundColor')
      }
    }
  })

  it('explains the colour of a municipio without a value, as long as there is one', async () => {
    // Bayamón is not among the readings.
    const { unmount } = show()
    expect(await within(legend()).findByText('No data')).toBeInTheDocument()
    unmount()
    server['/readings'] = { items: ['72113', '72021'].map((site_no) => ({ site_no, value: 2, observed_date: '2026-12-16' })) }
    show()
    await within(legend()).findByText('Drought (USDM)')
    expect(within(legend()).queryByText('No data')).not.toBeInTheDocument()
  })

  it('starts the compact legend folded at phone width and exposes an accessible 44px toggle', async () => {
    const original = window.innerWidth
    vi.stubGlobal('innerWidth', 390)
    try {
      show()
      const toggle = within(legend()).getByRole('button', { name: 'Map legend' })
      expect(toggle).toHaveAttribute('aria-expanded', 'false')
      expect(document.getElementById(toggle.getAttribute('aria-controls'))).not.toBeVisible()
      fireEvent.click(toggle)
      expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await waitFor(() => expect(within(legend()).getByText('Power assets', { exact: true })).toBeVisible())
      fireEvent.click(toggle)
      expect(toggle).toHaveAttribute('aria-expanded', 'false')
    } finally {
      vi.stubGlobal('innerWidth', original)
    }
  })

  it('counts filtered classes from the real shared data, and reflects registry color and size changes', async () => {
    show({ on: ['barrios'] })
    await screen.findByText('4/4')
    const title = within(legend()).getByText('Power assets', { exact: true })
    const group = title.closest('details')
    expect(group.querySelector('summary')).toHaveTextContent('1')
    fireEvent.click(group.querySelector('summary'))
    const row = within(group).getByText('Other power assets').parentElement
    expect(row).toHaveTextContent('1')
    const municipios = Array.from(legend().querySelectorAll('details')).find((entry) => entry.querySelector('summary')?.textContent.startsWith('Municipios'))
    await waitFor(() => expect(municipios.querySelector('summary')).toHaveTextContent('2'))
    fireEvent.click(municipios.querySelector('summary'))
    act(() => store.actions.setLayerStyle('municipios', { color: '#ff00ff', size: 2 }))
    const mark = municipios.querySelector('li button [aria-hidden="true"]')
    expect(mark).toHaveStyle({ backgroundColor: '#ff00ff', width: '20px' })
    const barrios = Array.from(legend().querySelectorAll('details')).find((entry) => entry.querySelector('summary')?.textContent.startsWith('Barrios'))
    await waitFor(() => expect(barrios.querySelector('summary')).toHaveTextContent('1'))
    act(() => store.actions.setLayerFilter('power_assets', { text: 'no matching record' }))
    expect(within(legend()).getByText('Power assets', { exact: true }).parentElement).toHaveTextContent('0')
    expect(within(legend()).queryByText('Other power assets')).not.toBeInTheDocument()
  })

  it('shows a distinct count for approximate records rather than counting a second source', async () => {
    show()
    await screen.findByText('4/4')
    const ring = within(legend()).getByText('Ring: approximate place').parentElement.parentElement
    expect(within(ring).getByText('Service events').parentElement).toHaveTextContent('1')
  })

  it('explains alerts and gauges only while they are shown', async () => {
    show()
    await screen.findByRole('button', { name: 'River gauges 1' })
    expect(within(legend()).queryByText('Alert severity')).not.toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: 'Alerts 4' }))
    fireEvent.click(button('River gauges 1'))
    for (const text of ['Alert severity', 'River gauges (NWS NWPS)', 'Minor flood', 'Number: alerts that share one point']) {
      expect(within(legend()).getByText(text)).toBeInTheDocument()
    }
  })

  it('names under each layer only the kinds that are on the map now', async () => {
    show()
    await screen.findByText('4/4')
    // A row is the mark, the name and how many of that kind are drawn. A layer of the overview has its title marked.
    const layers = [...legend().querySelectorAll('[data-legend-title]')].map((title) => title.closest('details'))
    const kinds = layers.map((layer) => [...layer.querySelectorAll('summary + div > div')].map((row) => row.children[1].textContent.trim()))
    expect(kinds).toEqual([['power.other'], ['water.reservoir'], ['monitoring.lake', 'monitoring.other'], ['event.other']]
      .map((names) => names.map((name) => t(`class.${name}`))))
    const counts = layers.flatMap((layer) => [...layer.querySelectorAll('summary + div > div')].map((row) => row.children[2].textContent))
    expect(counts).toEqual(['1', '1', '1', '1', '1'])
  })
})

describe('pictures from the network', () => {
  it('say what the map says about them', async () => {
    show()
    expect(button('NWS radar')).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(button('NWS radar'))
    expect(settings('nws_radar').visible).toBe(true)
    expect(screen.getByText('NWS radar: loading from NWS…')).toBeInTheDocument()

    setStatus('nws_radar', { state: 'ready', at: '2026-12-24T10:00:00Z' })
    expect(screen.getByText(/^NWS radar: live · tiles loaded \d/)).toBeInTheDocument()
    setStatus('nws_radar', { state: 'error', reason: 'network' })
    // It is said there, and not once more in the list of layers.
    expect(screen.queryByText(t(REGISTRY.layerById.nws_radar.titleKey), { selector: PROBLEM })).not.toBeInTheDocument()
    expect(screen.getByText('NWS radar: unavailable from NWS (The source did not answer.)')).toBeInTheDocument()
  })

  it('are one of two basemaps, and a failed one is no secret', () => {
    show()
    expect(button('Map')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(button('Satellite'))
    expect(store.select.basemap(store.getState())).toBe('satellite')
    setStatus('osm', { state: 'error', reason: 'network' })
    expect(screen.queryByText(/Could not load/)).not.toBeInTheDocument()
    setStatus('satellite', { state: 'error', reason: 'network' })
    expect(screen.getByText('Satellite imagery (Esri)').parentElement).toHaveTextContent('Could not load. The source did not answer.')
  })

  it('are switched one by one', () => {
    show()
    const both = () => ['nws_radar', 'nws_warnings'].map((id) => settings(id).visible)
    fireEvent.click(button('NWS warnings'))
    expect(both()).toEqual([false, true])
    fireEvent.click(button('NWS radar'))
    fireEvent.click(button('NWS warnings'))
    expect(both()).toEqual([true, false])
  })
})

describe('the note', () => {
  it('names the municipio that is selected', async () => {
    show()
    expect(screen.getByText(/Click a municipio for its page/)).toBeInTheDocument()
    expect(await screen.findByText(/Event dots are a recent\/approximate sample/)).toBeInTheDocument()
    act(() => store.actions.select({ layerId: 'municipios', recordType: 'municipio', recordId: '72113', featureId: '72113', lngLat: null }))
    expect(screen.getByText('Ponce')).toBeInTheDocument()
    expect(screen.getByText(/selected\. Asset\/event overlays remain source-derived/)).toBeInTheDocument()
  })
})
