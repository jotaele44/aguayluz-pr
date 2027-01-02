import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { axe } from 'vitest-axe'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import MonitoringBoard from './MonitoringBoard'
import { MONITORING_DOMAINS } from '@/lib/monitoring-domains'

vi.mock('@/components/HydroMapWorkspace', () => ({ default: () => <div>map workspace</div> }))
vi.mock('@/components/MonitoringCharts', () => ({ default: ({ seriesKeys }) => <div data-testid="charts">{seriesKeys.join()}</div> }))

const hour = 3_600_000
const iso = (ago) => new Date(Date.now() - ago).toISOString()
const ROUTES = {
  '/hydromet/river-rise': () => ({
    items: ['Rio Uno', 'Rio Dos'].map((name, i) => ({ site_no: String(i), name, municipio: 'Utuado', rise_class: 'NONE', series: { end: iso(hour), step_minutes: 15, stage_ft: [1, 2, 3, 4 + i] } })),
    episodes: [],
  }),
  '/alerts': () => ({ total: 1, items: [{ alert_id: 'AL', status: 'active', severity: 3, source_title: 'High surf', start_at: iso(5 * hour), end_at: null, municipalities: [] }] }),
  '/events': () => ({ total: 1, items: [{ event_id: 'E1', affected_area: 'Cupey', start_time: iso(50 * hour), end_time: null }] }),
}

function Where() {
  return <output data-testid="url">{useLocation().search}</output>
}
const open = (search = '') => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[`/monitoring${search}`]}><MonitoringBoard /><Where /></MemoryRouter>
  </QueryClientProvider>,
)

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const body = ROUTES[new URL(url).pathname]
    return body ? new Response(JSON.stringify(body())) : new Response('', { status: 503 })
  }))
})
afterEach(() => vi.unstubAllGlobals())

describe('MonitoringBoard', () => {
  it('opens on Rivers, one tab per domain, and shows only that domain', async () => {
    open()
    expect(screen.getAllByRole('tab')).toHaveLength(MONITORING_DOMAINS.length)
    expect(await screen.findByRole('button', { name: /Rio Uno/ })).toBeInTheDocument()
    expect(screen.queryByText('High surf')).toBeNull()
    expect(screen.getByTestId('charts')).toHaveTextContent('streamflow')
    expect(screen.getByTestId('charts')).not.toHaveTextContent('groundwater')
  })

  it('moves along the tabs with the keyboard and opens one with Enter', async () => {
    open()
    const [rivers, reservoirs] = screen.getAllByRole('tab')
    rivers.focus()
    fireEvent.keyDown(rivers, { key: 'ArrowRight' })
    await waitFor(() => expect(reservoirs).toHaveFocus())
    expect(rivers).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(reservoirs, { key: 'Enter' })
    expect(reservoirs).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('url')).toHaveTextContent('tab=reservoirs')
  })

  it('says a failed stream is unreachable, not empty', async () => {
    open('?tab=reservoirs')
    expect(await screen.findByText(/could not be reached/)).toBeInTheDocument()
  })

  it('reads every row at the time line, moved with the keyboard', async () => {
    open()
    await screen.findByRole('button', { name: /Rio Uno/ })
    const line = screen.getByRole('slider', { name: 'Time line' })
    expect(line).toHaveAttribute('aria-valuetext', 'Now')
    fireEvent.keyDown(line, { key: 'Home' })
    expect(line).not.toHaveAttribute('aria-valuetext', 'Now')
    expect(screen.getAllByText('nothing yet').length).toBeGreaterThanOrEqual(2)
    fireEvent.click(screen.getByRole('button', { name: 'Back to now' }))
    expect(line).toHaveAttribute('aria-valuetext', 'Now')
  })

  it('makes, keeps and deletes a custom tab, each stream in its own panel', async () => {
    const first = open()
    fireEvent.click(screen.getByRole('button', { name: 'New tab' }))
    fireEvent.click(screen.getByRole('button', { name: 'Create tab' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Give the tab a name.')
    fireEvent.change(screen.getByLabelText('Tab name'), { target: { value: 'Storm watch' } })
    fireEvent.click(screen.getByRole('checkbox', { name: 'River rise' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Outage reports' }))
    fireEvent.click(screen.getByRole('button', { name: 'Create tab' }))
    expect(await screen.findByRole('region', { name: 'River rise' })).toBeInTheDocument()
    expect(await screen.findByRole('region', { name: 'Outage reports' })).toBeInTheDocument()

    first.unmount()
    open()
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Storm watch/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Edit tab' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete tab' }))
    await waitFor(() => expect(screen.queryByRole('tab', { name: /Storm watch/ })).toBeNull())
    expect(screen.getByRole('tab', { name: /Rivers/ })).toHaveAttribute('aria-selected', 'true')
  })

  it('opens a second tab beside the first from the link', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }))
    open('?tab=rivers&split=incidents')
    expect(await screen.findByRole('region', { name: 'Second pane: Incidents' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /High surf/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close second pane' }))
    expect(screen.queryByRole('region', { name: /Second pane/ })).toBeNull()
  })

  it('says so when a linked time is before the other pane\'s range', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }))
    open('?tab=rivers&split=incidents')
    await screen.findByRole('button', { name: /Rio Uno/ })
    await screen.findByRole('button', { name: /High surf/ })
    const [short, long] = screen.getAllByRole('slider', { name: 'Time line' })
    fireEvent.keyDown(long, { key: 'Home' })
    expect(screen.queryByText(/before this 6h range/)).toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Link times' }))
    fireEvent.keyDown(short, { key: 'Home' })
    expect(screen.queryByText(/before this \w+ range/)).toBeNull()
    fireEvent.keyDown(long, { key: 'Home' })
    expect(screen.getByText(/before this 6h range/)).toHaveTextContent(short.getAttribute('aria-valuetext'))
    expect(screen.getAllByText(/before this \w+ range/)).toHaveLength(1)
  })

  it.each(MONITORING_DOMAINS.map((d) => d.key))('has no accessibility violations on %s', async (key) => {
    const { container } = open(`?tab=${key}`)
    await screen.findByRole('heading', { level: 2 })
    await waitFor(() => expect(container.querySelector('.ayl-board')).not.toHaveTextContent(/Loading|Checking/))
    expect(await axe(container)).toHaveNoViolations()
  })
})
