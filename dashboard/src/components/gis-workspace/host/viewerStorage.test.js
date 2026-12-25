import { describe, expect, it, vi } from 'vitest'
import { BOOKMARK_STORAGE_KEY, deleteBookmark, saveBookmark } from '../../../lib/gis/mapState.js'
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
    const added = changeBookmarkResult(storage, (s) => saveBookmark(s, 'Second', view))
    expect(added.available).toBe(true)
    expect(added.bookmarks.map((r) => r.name)).toEqual(['Known view', 'Second'])
    const removed = changeBookmarkResult(storage, (s) => deleteBookmark(s, 'Known view'))
    expect(removed.available).toBe(true)
    expect(removed.bookmarks.map((r) => r.name)).toEqual(['Second'])
  })
  it.each(['{corrupt', '{}', '[{"name":"broken"}]'])('never replaces malformed or partially unreadable bytes %s', (raw) => {
    const storage = storageWith(raw)
    const result = changeBookmarkResult(storage, (s) => saveBookmark(s, 'Never written', view))
    expect(result.available).toBe(false)
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(storage.getItem(BOOKMARK_STORAGE_KEY)).toBe(raw)
  })
  it('denied read never attempts a write; denied write retains the actually readable list', () => {
    const readDenied = { getItem: vi.fn(() => { throw Error('denied') }), setItem: vi.fn() }
    expect(changeBookmarkResult(readDenied, (s) => saveBookmark(s, 'Never', view)).available).toBe(false)
    expect(readDenied.setItem).not.toHaveBeenCalled()
    const writeDenied = storageWith(existing)
    writeDenied.setItem.mockImplementation(() => { throw Error('denied') })
    const refusal = changeBookmarkResult(writeDenied, (s) => deleteBookmark(s, 'Known view'))
    expect(refusal.available).toBe(false)
    expect(refusal.bookmarks.map((r) => r.name)).toEqual(['Known view'])
    expect(writeDenied.getItem(BOOKMARK_STORAGE_KEY)).toBe(existing)
  })
  it('a no-op Storage shim cannot report a bookmark saved', () => {
    const storage = storageWith(existing)
    storage.setItem.mockImplementation(() => {})
    const result = changeBookmarkResult(storage, (s) => saveBookmark(s, 'Fake success', view))
    expect(result.available).toBe(false)
    expect(result.bookmarks.map((r) => r.name)).toEqual(['Known view'])
  })
})
