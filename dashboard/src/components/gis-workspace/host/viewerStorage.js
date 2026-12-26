// Qualification-only host compatibility seam for the canonical mirrored viewer.
// Some native WebKit contexts do not expose the Storage binding at all. Give the
// shared hook an explicit null capability, never a fake or in-memory Storage.
// Leave a working browser Storage untouched. Remove this bridge after the
// canonical upstream viewer accepts an explicit optional storage capability.
import { BOOKMARK_STORAGE_KEY, readBookmarkResult as canonicalBookmarkResult } from '../../../lib/gis/mapState.js'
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

// Older local AguaYLuz workspaces used saved_at. Admit only that documented
// alias at this adapter boundary; keep original bytes until an explicit action.
// Canonical validation is still strict; do not repair invalid or conflicting fields.
function canonicalRaw(raw) {
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return raw
    let changed = false
    const entries = parsed.map(entry => {
      if (entry && typeof entry === 'object' && !Array.isArray(entry) &&
          !Object.hasOwn(entry, 'savedAt') && typeof entry.saved_at === 'string') {
        changed = true
        return { ...entry, savedAt: entry.saved_at }
      }
      return entry
    })
    return changed ? JSON.stringify(entries) : raw
  } catch {
    return raw
  }
}

// Read and validate one frozen value using the existing shared parser. Never
// overwrite malformed input or a storage that cannot be read.
export function readBookmarkResult(storage) {
  if (!storage) return { bookmarks: [], available: false, raw: null }
  try {
    const raw = storage.getItem(BOOKMARK_STORAGE_KEY)
    // Use the canonical validator over exactly the bytes we actually read.
    return { ...canonicalBookmarkResult({ getItem: () => canonicalRaw(raw) }), raw }
  } catch {
    return { bookmarks: [], available: false, raw: null }
  }
}

// Canonical #568 checks exact bytes after a write. The adapter serves its
// frozen preimage for the initial read, then performs one actual readback and
// retains that verified observation for its own result. No rollback or retry.
export function changeBookmarkResult(storage, operation) {
  const before = readBookmarkResult(storage)
  if (!before.available) return before
  let attempted = false
  let written
  let after
  const readAfter = () => (after ??= readBookmarkResult(storage))
  try {
    const result = operation({
      getItem: () => {
        if (!attempted) return canonicalRaw(before.raw)
        const observed = readAfter()
        if (!observed.available) throw Error('bookmark readback unavailable')
        return observed.raw
      },
      setItem: (key, value) => {
        if (attempted) throw Error('duplicate bookmark mutation')
        attempted = true
        storage.setItem(key, value)
        written = value
      },
    })
    if (!attempted) return result?.available ? before : { ...before, available: false }
    const observed = readAfter()
    if (result?.available && observed.available && observed.raw === written) return observed
    return { ...(observed.available ? observed : before), available: false }
  } catch {
    const observed = attempted ? readAfter() : before
    return { ...(observed.available ? observed : before), available: false }
  }
}
