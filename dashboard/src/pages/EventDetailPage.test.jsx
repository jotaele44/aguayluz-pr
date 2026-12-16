import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'

import EventDetailPage from '@/pages/EventDetailPage'

const EVENT = {
  event_id: 'EVT_outage_20261201',
  event_type: 'water_outage',
  start_time: '2026-12-01T06:00:00Z',
  end_time: null,
  resolution_status: 'open',
  linked_asset_ids: [],
}

vi.mock('@/lib/hooks', () => ({
  useEvent: () => ({ data: EVENT, isLoading: false, isError: false }),
  useAssets: () => ({ data: [] }),
  useAckEvent: () => ({ mutate: () => {}, isPending: false }),
}))

function renderPage() {
  return render(
    <MemoryRouter initialEntries={[`/events/${EVENT.event_id}`]}>
      <Routes>
        <Route path="/events/:id" element={<EventDetailPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('EventDetailPage breadcrumb', () => {
  it('shows the link, the separator and the current page in three different shades', () => {
    renderPage()
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' })
    const back = screen.getByRole('link', { name: 'Outages' })
    const current = crumbs.querySelector('[aria-current="page"]')
    const separator = crumbs.querySelector('[aria-hidden="true"]:not(svg)')
    expect(crumbs).toContainElement(back)
    expect(back).toHaveAttribute('href', '/outages')
    expect(current).toHaveTextContent(EVENT.event_id)
    const shade = (node) => node.className.match(/(?:^|\s)text-(?:sky|slate)-\d+/)[0].trim()
    expect(new Set([shade(back), shade(current), shade(separator)]).size).toBe(3)
    // The link is also marked on hover and keyboard focus, not by colour alone.
    expect(back.className).toMatch(/hover:underline/)
    expect(back.className).toMatch(/focus-visible:underline/)
  })
})
