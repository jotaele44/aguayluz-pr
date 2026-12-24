import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/hydromet-api', () => ({
  getHydrometSources: vi.fn(async () => 'sources'),
  getHydrometSummary: vi.fn(async () => 'summary'),
  getRainfall: vi.fn(async () => 'rainfall'),
  getRiverGauges: vi.fn(async () => 'gauges'),
  getRiverGaugesGeojson: vi.fn(async () => 'gauges on the map'),
  getRiverRise: vi.fn(async () => 'rise'),
  postHydrometRefresh: vi.fn(),
}))
vi.mock('@/lib/drought-api', () => ({
  getDroughtAlertsGeojson: vi.fn(async () => 'alerts'),
  getDroughtFootprint: vi.fn(async () => 'footprint'),
  getDroughtOutageEvents: vi.fn(async () => 'events'),
  getDroughtOutageStatus: vi.fn(async () => 'status'),
  getDroughtReservoirReadings: vi.fn(async () => 'readings'),
  getDroughtSummary: vi.fn(async () => 'summary'),
}))

import * as droughtApi from '@/lib/drought-api'
import * as hydrometApi from '@/lib/hydromet-api'
import * as drought from './drought-hooks'
import * as hydromet from './hydromet-hooks'

// Name, how the map view calls it, how the other pages call it, the read behind it, and the time
// between two reads.
const MINUTE = 60_000
const READS = [
  ['useHydrometSummary', (on) => hydromet.useHydrometSummary(on), () => hydromet.useHydrometSummary(), hydrometApi.getHydrometSummary, 5 * MINUTE],
  ['useHydrometSources', (on) => hydromet.useHydrometSources(on), () => hydromet.useHydrometSources(), hydrometApi.getHydrometSources, 5 * MINUTE],
  ['useRiverGauges', (on) => hydromet.useRiverGauges({ limit: 3 }, on), () => hydromet.useRiverGauges({ limit: 3 }), hydrometApi.getRiverGauges, 5 * MINUTE],
  ['useRiverGaugesGeojson', (on) => hydromet.useRiverGaugesGeojson(on), () => hydromet.useRiverGaugesGeojson(), hydrometApi.getRiverGaugesGeojson, 5 * MINUTE],
  ['useRiverRise', (on) => hydromet.useRiverRise({ limit: 3 }, on), () => hydromet.useRiverRise({ limit: 3 }), hydrometApi.getRiverRise, 5 * MINUTE],
  ['useDroughtSummary', (on) => drought.useDroughtSummary(on), () => drought.useDroughtSummary(), droughtApi.getDroughtSummary, 30 * MINUTE],
  ['useDroughtFootprint', (on) => drought.useDroughtFootprint(on), () => drought.useDroughtFootprint(), droughtApi.getDroughtFootprint, 30 * MINUTE],
  ['useDroughtReservoirReadings', (on) => drought.useDroughtReservoirReadings(on), () => drought.useDroughtReservoirReadings(), droughtApi.getDroughtReservoirReadings, 15 * MINUTE],
  ['useDroughtAlertsGeojson', (on) => drought.useDroughtAlertsGeojson(on), () => drought.useDroughtAlertsGeojson(), droughtApi.getDroughtAlertsGeojson, MINUTE],
  ['useDroughtOutageEvents', (on) => drought.useDroughtOutageEvents(on), () => drought.useDroughtOutageEvents(), droughtApi.getDroughtOutageEvents, MINUTE],
  ['useDroughtOutageStatus', (on) => drought.useDroughtOutageStatus(on), () => drought.useDroughtOutageStatus(), droughtApi.getDroughtOutageStatus, MINUTE],
]

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return function Wrapper({ children }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
  }
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe.each(READS)('%s', (_name, onTheMap, elsewhere, read, every) => {
  it('reads and polls without being told to, as every page expects', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { result } = renderHook(elsewhere, { wrapper: wrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(read).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(every + 1000)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('reads nothing behind another page, and stops polling there with the last answer kept', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { result, rerender } = renderHook(onTheMap, { wrapper: wrapper(), initialProps: { active: false } })
    await vi.advanceTimersByTimeAsync(every + 1000)
    expect(read).not.toHaveBeenCalled()

    rerender({ active: true })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(read).toHaveBeenCalledTimes(1)
    const answer = result.current.data

    rerender({ active: false })
    await vi.advanceTimersByTimeAsync(3 * every)
    expect(read).toHaveBeenCalledTimes(1)
    expect(result.current.data).toBe(answer)
  })
})

describe('useRainfall', () => {
  it('reads only while it is active, and passes on what to read', async () => {
    const { result, rerender } = renderHook((props) => hydromet.useRainfall(props), {
      wrapper: wrapper(), initialProps: { window: '7day', date: '2026-10-14', active: false },
    })
    expect(result.current.fetchStatus).toBe('idle')
    expect(hydrometApi.getRainfall).not.toHaveBeenCalled()
    rerender({ window: '7day', date: '2026-10-14', active: true })
    await waitFor(() => expect(result.current.data).toBe('rainfall'))
    expect(hydrometApi.getRainfall).toHaveBeenCalledWith({ window: '7day', date: '2026-10-14' })
  })
})
