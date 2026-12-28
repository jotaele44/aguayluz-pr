import { MutationObserver, onlineManager, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { queryClientInstance } from './query-client'

afterEach(() => {
  onlineManager.setOnline(true)
  queryClientInstance.clear()
})

// The dashboard's server runs on the same computer. "Offline" is about the internet.
describe('the data client without an internet connection', () => {
  it('still reads', async () => {
    onlineManager.setOnline(false)
    const read = vi.fn(async () => 'from this computer')
    await expect(queryClientInstance.fetchQuery({ queryKey: ['offline'], queryFn: read })).resolves.toBe('from this computer')
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('still repeats a read that failed, instead of waiting for the connection', async () => {
    onlineManager.setOnline(false)
    const read = vi.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValue('second time')
    const observer = new QueryObserver(queryClientInstance, { queryKey: ['offline', 'again'], queryFn: read, retryDelay: 1 })
    const stop = observer.subscribe(() => {})
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toBe('second time'))
    expect(observer.getCurrentResult().fetchStatus).toBe('idle')
    stop()
  })

  it('still saves', async () => {
    onlineManager.setOnline(false)
    const save = vi.fn(async (value) => value)
    const observer = new MutationObserver(queryClientInstance, { mutationFn: save })
    await expect(observer.mutate('a filter')).resolves.toBe('a filter')
    expect(observer.getCurrentResult().isPaused).toBe(false)
  })

  it('reads old data again when the connection comes back, as before', async () => {
    const read = vi.fn(async () => 'x')
    const observer = new QueryObserver(queryClientInstance, { queryKey: ['back'], queryFn: read, staleTime: 0 })
    const stop = observer.subscribe(() => {})
    queryClientInstance.mount()
    await vi.waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true))
    onlineManager.setOnline(false)
    onlineManager.setOnline(true)
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))
    queryClientInstance.unmount()
    stop()
  })
})
