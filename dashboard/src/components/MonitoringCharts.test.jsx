import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { axe } from 'vitest-axe'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import MonitoringCharts from '@/components/MonitoringCharts'

// The readings hook is what the range drives: each call records the `since`
// it was asked for.
const calls = []
vi.mock('@/lib/hooks', () => ({
  useReadingsEnvelope: (params) => { calls.push(params); return { data: { items: [] }, isLoading: false } },
}))
vi.mock('@/lib/hydro-inventory-hooks', () => ({
  useHydroFeatures: () => ({ data: { items: [] } }),
  useAquiferWells: () => ({ data: null }),
}))

function renderCharts() {
  return render(<MemoryRouter><MonitoringCharts /></MemoryRouter>)
}

describe('MonitoringCharts time range', () => {
  beforeEach(() => { calls.length = 0 })

  it('is a named radio group with exactly one choice checked', () => {
    renderCharts()
    const group = screen.getByRole('radiogroup', { name: 'Time range' })
    const radios = [...group.querySelectorAll('[role="radio"]')]
    expect(radios.map((radio) => radio.textContent)).toEqual(['7d', '30d', '90d', 'all'])
    expect(radios.filter((radio) => radio.getAttribute('aria-checked') === 'true').map((radio) => radio.textContent)).toEqual(['all'])
    expect(group.querySelector('[aria-pressed]')).toBeNull()
    // One tab stop for the group: the checked choice.
    expect(radios.map((radio) => radio.tabIndex)).toEqual([-1, -1, -1, 0])
  })

  it('moves the choice with the arrow keys, Home and End, and wraps', () => {
    renderCharts()
    const group = screen.getByRole('radiogroup', { name: 'Time range' })
    const checked = () => screen.getByRole('radio', { checked: true }).textContent
    screen.getByRole('radio', { name: 'all' }).focus()
    fireEvent.keyDown(group, { key: 'ArrowRight' })
    expect(checked()).toBe('7d')
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: '7d' }))
    fireEvent.keyDown(group, { key: 'ArrowLeft' })
    expect(checked()).toBe('all')
    fireEvent.keyDown(group, { key: 'Home' })
    expect(checked()).toBe('7d')
    fireEvent.keyDown(group, { key: 'ArrowDown' })
    expect(checked()).toBe('30d')
    fireEvent.keyDown(group, { key: 'End' })
    expect(checked()).toBe('all')
    expect(calls.at(-1).since).toBeUndefined()
  })

  it('asks for readings since the chosen range when one is clicked', () => {
    renderCharts()
    fireEvent.click(screen.getByRole('radio', { name: '30d' }))
    expect(screen.getByRole('radio', { name: '30d' })).toHaveAttribute('aria-checked', 'true')
    const days = (Date.now() - Date.parse(calls.at(-1).since)) / 86400000
    expect(Math.round(days)).toBe(30)
  })

  it('has no detectable accessibility violations', async () => {
    const { container } = renderCharts()
    expect(await axe(container)).toHaveNoViolations()
  })
})

describe('MonitoringCharts limited to a domain', () => {
  it('starts on the asked series and asks only for it', () => {
    calls.length = 0
    render(<MemoryRouter><MonitoringCharts seriesKeys={['streamflow', 'gage_height']} initialSeries="gage_height" /></MemoryRouter>)
    expect(screen.getByRole('combobox', { name: 'Monitoring series' })).toHaveTextContent(/gage height/i)
    expect(new Set(calls.map((c) => c?.metric).filter(Boolean))).toEqual(new Set(['gage_height']))
  })
})
