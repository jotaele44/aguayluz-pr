import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useFlagAsset } from './hooks'

afterEach(() => vi.unstubAllGlobals())

it('reads the list and the map file of the assets again after a review, for both show its state', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})))
  const queries = new QueryClient()
  const keys = [['assets', {}], ['assets.geojson']]
  for (const key of keys) queries.setQueryData(key, {})
  const wrapper = ({ children }) => <QueryClientProvider client={queries}>{children}</QueryClientProvider>
  const { result } = renderHook(() => useFlagAsset(), { wrapper })
  await act(() => result.current.mutateAsync({ id: 'ASSET_1', reviewStatus: 'validated' }))
  for (const key of keys) expect(queries.getQueryState(key).isInvalidated, key[0]).toBe(true)
})
