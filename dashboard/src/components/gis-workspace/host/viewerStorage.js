// Qualification-only host compatibility seam for the canonical mirrored viewer.
// Some native WebKit contexts do not expose the Storage binding at all. Give the
// shared hook an explicit null capability, never a fake or in-memory Storage.
// Leave a working browser Storage untouched. Remove this bridge after the
// canonical upstream viewer accepts an explicit optional storage capability.
import { BOOKMARK_STORAGE_KEY, readBookmarks } from '../../../lib/gis/mapState.js'
import { readSession } from '../state/session.js'

export function storageBindingReadable(scope = globalThis) {
  try {
    if (!('localStorage' in scope)) return false
    // The property itself can throw even before getItem is attempted.
    void scope.localStorage
    return true
  } catch {
    return false
  }
}

export function installUnavailableStorageBinding(scope = globalThis) {
  try {
    if (scope.localStorage != null || ('localStorage' in scope && scope.localStorage === null)) return true
  } catch { /* unavailable host accessor */ }
  try {
    Object.defineProperty(scope, 'localStorage', { value: null, configurable: true, writable: false })
  } catch { /* an unshadowable accessor must remain unavailable */ }
  return storageBindingReadable(scope)
}

export function resolveBookmarkStorage(scope = globalThis) {
  if (readSession(scope).guest) return null
  try {
    const storage = scope.localStorage
    return storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function' ? storage : null
  } catch {
    return null
  }
}

// Read and validate one frozen value using the existing shared parser. Never
// overwrite malformed input or a storage that cannot be read.
export function readBookmarkResult(storage) {
  if (!storage) return { bookmarks: [], available: false, raw: null }
  try {
    const raw = storage.getItem(BOOKMARK_STORAGE_KEY)
    const parsed = JSON.parse(raw ?? '[]')
    if (!Array.isArray(parsed)) return { bookmarks: [], available: false, raw }
    const bookmarks = readBookmarks({ getItem: () => raw })
    return { bookmarks, available: bookmarks.length === parsed.length, raw }
  } catch {
    return { bookmarks: [], available: false, raw: null }
  }
}

// The shared save/delete functions only see the verified preimage. Confirm the
// actual written bytes; an exception, refusal or no-op must not look like a save.
export function changeBookmarkResult(storage, operation) {
  const before = readBookmarkResult(storage)
  if (!before.available) return before
  let written
  try {
    operation({
      getItem: () => before.raw,
      setItem: (key, value) => {
        storage.setItem(key, value)
        written = value
      },
    })
    if (written === undefined) return before
    const after = readBookmarkResult(storage)
    if (after.available && after.raw === written) return after
    return { ...after, available: false }
  } catch {
    const after = readBookmarkResult(storage)
    return { ...(after.available ? after : before), available: false }
  }
}
