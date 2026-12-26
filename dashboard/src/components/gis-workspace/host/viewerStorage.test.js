import { describe, expect, it, vi } from 'vitest'
import { BOOKMARK_STORAGE_KEY, deleteBookmarkResult, saveBookmarkResult } from '../../../lib/gis/mapState.js'
import { changeBookmarkResult, installUnavailableStorageBinding, readBookmarkResult, resolveBookmarkStorage, storageBindingReadable } from './viewerStorage.js'

const view = { center: [-66.6, 18], zoom: 12, bearing: 0, pitch: 0, layers: { power_assets: 1 } }
const existing = JSON.stringify([{ name: 'Known view', savedAt: '2026-01-01T00:00:00Z', state: view }])
function storageWith(initial = null) {
  let raw = initial
  return {
    getItem: vi.fn(() => raw),
    setItem: vi.fn((key, value) => { expect(key).toBe(BOOKMARK_STORAGE_KEY); raw = value }),
  }
}

describe('temporary native host binding (not persistent Storage)', () => {
  it('installs explicit null for a missing native binding and never creates persistence', () => {
    const scope = { __PRII_SESSION__: { mode: 'guest' } }
    expect(storageBindingReadable(scope)).toBe(false)
    expect(installUnavailableStorageBinding(scope)).toBe(true)
    expect(scope.localStorage).toBeNull()
    expect(storageBindingReadable(scope)).toBe(true)
    expect(resolveBookmarkStorage(scope)).toBeNull()
    expect(readBookmarkResult(scope.localStorage)).toEqual({ bookmarks: [], available: false, raw: null })
  })
  it('shadows a configurable denied accessor, but cannot claim an unshadowable one', () => {
    const denied = () => { throw new Error('storage denied') }
    const scope = Object.defineProperty({}, 'localStorage', { configurable: true, get: denied })
    expect(installUnavailableStorageBinding(scope)).toBe(true)
    expect(scope.localStorage).toBeNull()
    const locked = Object.defineProperty({}, 'localStorage', { get: denied })
    expect(installUnavailableStorageBinding(locked)).toBe(false)
    expect(storageBindingReadable(locked)).toBe(false)
    expect(resolveBookmarkStorage(locked)).toBeNull()
  })
  it('does not replace a real Storage and Guest never receives a bookmark capability', () => {
    const storage = storageWith(existing)
    const scope = { localStorage: storage }
    expect(installUnavailableStorageBinding(scope)).toBe(true)
    expect(scope.localStorage).toBe(storage)
    expect(resolveBookmarkStorage(scope)).toBe(storage)
    expect(resolveBookmarkStorage({ ...scope, __PRII_SESSION__: { mode: 'guest' } })).toBeNull()
    expect(storage.getItem).not.toHaveBeenCalled()
    expect(storage.setItem).not.toHaveBeenCalled()
  })
})

describe('local bookmark operations are storage-bound and fail closed', () => {
  it('reads, writes and deletes the same historical key only after exact read-back', () => {
    const storage = storageWith(existing)
    expect(readBookmarkResult(storage).available).toBe(true)
    const added = changeBookmarkResult(storage, (s) => saveBookmarkResult(s, 'Second', view))
    expect(added.available).toBe(true)
    expect(storage.getItem).toHaveBeenCalledTimes(3)
    expect(storage.setItem).toHaveBeenCalledTimes(1)
    expect(added.bookmarks.map((r) => r.name)).toEqual(['Known view', 'Second'])
    const removed = changeBookmarkResult(storage, (s) => deleteBookmarkResult(s, 'Known view'))
    expect(removed.available).toBe(true)
    expect(storage.getItem).toHaveBeenCalledTimes(5)
    expect(storage.setItem).toHaveBeenCalledTimes(2)
    expect(removed.bookmarks.map((r) => r.name)).toEqual(['Second'])
  })
  it.each(['{corrupt', '{}', '[{"name":"broken"}]'])('never replaces malformed or partially unreadable bytes %s', (raw) => {
    const storage = storageWith(raw)
    const result = changeBookmarkResult(storage, (s) => saveBookmarkResult(s, 'Never written', view))
    expect(result.available).toBe(false)
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(storage.getItem(BOOKMARK_STORAGE_KEY)).toBe(raw)
  })
  it('denied read never attempts a write; denied write retains the actually readable list', () => {
    const readDenied = { getItem: vi.fn(() => { throw Error('denied') }), setItem: vi.fn() }
    expect(changeBookmarkResult(readDenied, (s) => saveBookmarkResult(s, 'Never', view)).available).toBe(false)
    expect(readDenied.setItem).not.toHaveBeenCalled()
    const writeDenied = storageWith(existing)
    writeDenied.setItem.mockImplementation(() => { throw Error('denied') })
    const refusal = changeBookmarkResult(writeDenied, (s) => deleteBookmarkResult(s, 'Known view'))
    expect(refusal.available).toBe(false)
    expect(refusal.bookmarks.map((r) => r.name)).toEqual(['Known view'])
    expect(writeDenied.getItem(BOOKMARK_STORAGE_KEY)).toBe(existing)
  })
  it('a no-op Storage shim cannot report a bookmark saved', () => {
    const storage = storageWith(existing)
    storage.setItem.mockImplementation(() => {})
    const result = changeBookmarkResult(storage, (s) => saveBookmarkResult(s, 'Fake success', view))
    expect(result.available).toBe(false)
    expect(result.bookmarks.map((r) => r.name)).toEqual(['Known view'])
  })
})

it('revoked readback never retries, reports refusal and retains the known list', () => {
  const storage = storageWith(existing)
  storage.getItem.mockReturnValueOnce(existing).mockImplementation(() => { throw Error('revoked') })
  const result = changeBookmarkResult(storage, s => saveBookmarkResult(s, 'New', view))
  expect(result.available).toBe(false)
  expect(result.bookmarks.map(b => b.name)).toEqual(['Known view'])
  expect(storage.setItem).toHaveBeenCalledTimes(1)
  expect(storage.getItem).toHaveBeenCalledTimes(2)
})
it('preserves another owner’s replacement without retrying or rolling back', () => {
  const other = JSON.stringify([{ name: 'Other', savedAt: '2026-01-01T00:00:00Z', state: view }])
  const storage = storageWith(existing)
  storage.getItem.mockReturnValueOnce(existing).mockReturnValue(other)
  const result = changeBookmarkResult(storage, s => saveBookmarkResult(s, 'New', view))
  expect(result.available).toBe(false)
  expect(result.raw).toBe(other)
  expect(storage.setItem).toHaveBeenCalledTimes(1)
  expect(storage.getItem).toHaveBeenCalledTimes(2)
})
it('admits the old saved_at alias without modifying persisted bytes on read', () => {
  const legacy = JSON.stringify([{ name: 'Legacy', saved_at: '2026-01-01T00:00:00Z', state: view }])
  const storage = storageWith(legacy)
  const original = readBookmarkResult(storage)
  expect(original.available).toBe(true)
  expect(original.raw).toBe(legacy)
  expect(original.bookmarks[0].savedAt).toBe('2026-01-01T00:00:00Z')
  expect(storage.setItem).not.toHaveBeenCalled()
  const result = changeBookmarkResult(storage, s => saveBookmarkResult(s, 'New', view))
  expect(result.available).toBe(true)
  expect(result.bookmarks[0].saved_at).toBe('2026-01-01T00:00:00Z')
  expect(storage.setItem).toHaveBeenCalledTimes(1)
})
it('does not normalize malformed alias or bypass malformed canonical metadata', () => {
  for (const item of [{ saved_at: 'bad' }, { saved_at: '2026-01-01T00:00:00Z', savedAt: null }]) {
    const raw = JSON.stringify([{ name: 'Legacy', state: view, ...item }])
    const storage = storageWith(raw)
    expect(changeBookmarkResult(storage, s => saveBookmarkResult(s, 'New', view)).available).toBe(false)
    expect(storage.setItem).not.toHaveBeenCalled()
  }
})
