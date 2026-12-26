// Keeps the arrangement between visits: in the user workspace when the server has one, otherwise in this browser
// (build contract, section 4). It never throws and never stops the page. When something cannot be kept, `reason` says
// why with one of the codes below, and the arrangement lives on until the page is closed.
import { API_BASE, getApiKey } from '../../../lib/api.js'
import { persistedState } from './sanitize.js'
import { readSession } from './session.js'

export const STORAGE_KEY = 'aguayluz.gis-workspace.v1'
export const CONTRACT_VERSION = 'aguayluz.gis-workspace-preferences/1.0'

/** Each code needs a text of its own in the interface. */
export const REASONS = [
  'guest', // a Guest may look, not write
  'key_required', // the server wants an API key, or another one
  'refused', // the server does not let this session write
  'network', // the server did not answer; the next change tries again
  'server_error', // it could not write; the next change tries again
  'too_large', // the next change tries again
  'rejected', // it found the content invalid; the next change tries again
  'load_failed', // it did not answer at the start, so what it holds is not shown, and changes stay in this browser
  'stored_file_unusable', // what it holds cannot be read; the next change replaces it
  'storage_unavailable', // this browser keeps nothing for the page, or has no room left
]

const DELAY_MS = 600
const TIMEOUT_MS = 8000
const MAX_BYTES = 256 * 1024 // the server's limit
const KEEPALIVE_BYTES = 60 * 1024 // a browser lets a closing page send 64 KiB at most

// Even asking for the storage throws where a person has switched it off.
function browserStorage() {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

const documentOf = (snapshot) => (
  JSON.stringify({ contract_version: CONTRACT_VERSION, preferences: persistedState(snapshot) })
)

/**
 * `{ kind, canWrite, reason, load(), save(snapshot) }`, and `getStatus()`, `subscribe(listener)`, `flush()`, `destroy()`.
 *
 * `kind`: 'file' or 'browser'. `canWrite`: whether the next change will be written. `reason`: null, or why the last
 * change was not kept. `load()` gives what was stored, unchecked, or null; it asks once and never rejects.
 * `save(snapshot)` writes 600 ms after its last call, and when the page is left.
 */
export function createPersistence({
  session = readSession(), fetchImpl = (...args) => fetch(...args), storage = browserStorage(), target = globalThis,
  apiKey = getApiKey, apiBase = API_BASE, offline = import.meta.env.VITE_OFFLINE === '1', delay = DELAY_MS,
} = {}) {
  const address = `${apiBase}/gis-workspace/preferences`
  const listeners = new Set()
  let status = Object.freeze({ kind: 'browser', canWrite: !session.guest, reason: session.guest ? 'guest' : null })
  let standing = null // a reason that a successful write does not end
  let refusedKey = null // the key the server did not take
  let loading = null // the promise of `load`
  let loaded = false
  let waiting = null // the newest snapshot, until a write takes it
  let timer = null
  let sending = null // the controller of the request that is on its way
  let kept = null // the text that is stored for certain

  function setStatus(change) {
    const next = { ...status, ...change }
    if (Object.keys(next).every((key) => next[key] === status[key])) return
    status = Object.freeze(next)
    for (const listener of [...listeners]) listener()
  }

  async function ask(init, controller = new AbortController()) {
    const late = setTimeout(() => controller.abort(), TIMEOUT_MS)
    try {
      return await fetchImpl(address, { ...init, signal: controller.signal })
    } finally {
      clearTimeout(late)
    }
  }

  // ── Reading ──

  function readBrowser() {
    let text = null
    try {
      text = storage.getItem(STORAGE_KEY)
      const { contract_version: version, preferences } = JSON.parse(text)
      if (version === CONTRACT_VERSION) return preferences ?? null
    } catch { /* nothing is stored, or it is damaged */ }
    if (text !== null && status.reason === null) setStatus({ reason: 'stored_file_unusable' })
    return null
  }

  function turnToBrowser(reason) {
    standing = reason
    if (session.guest) setStatus({ kind: 'browser' })
    else if (storage) setStatus({ kind: 'browser', reason })
    else setStatus({ kind: 'browser', canWrite: false, reason: 'storage_unavailable' })
  }

  async function read() {
    if (offline) {
      turnToBrowser(null)
      return readBrowser()
    }
    try {
      const response = await ask({ headers: { Accept: 'application/json' } })
      // A server without this route has no file either.
      if (!response.ok && response.status !== 404) throw new Error(`HTTP ${response.status}`)
      const answer = response.ok ? await response.json() : { enabled: false }
      if (answer.enabled === true) {
        setStatus({ kind: 'file', reason: session.guest ? 'guest' : answer.reason ?? null })
        return answer.preferences ?? null
      }
      turnToBrowser(null)
    } catch {
      // There may be a file that was not read. Writing now would replace all of it.
      turnToBrowser('load_failed')
    }
    return readBrowser()
  }

  // ── Writing ──

  function writeBrowser(text) {
    try {
      storage.setItem(STORAGE_KEY, text)
      kept = text
      setStatus({ reason: standing })
    } catch {
      setStatus({ reason: 'storage_unavailable' })
    }
  }

  function takeAnswer(code, text, key) {
    if (code >= 200 && code < 300) {
      kept = text
      setStatus({ reason: null })
    } else if (code === 401) {
      refusedKey = key
      setStatus({ canWrite: false, reason: 'key_required' })
    } else if (code === 403) {
      setStatus({ canWrite: false, reason: 'refused' })
    } else if (code === 409) {
      // The server has no user workspace after all.
      turnToBrowser(null)
      writeBrowser(text)
    } else {
      setStatus({ reason: { 413: 'too_large', 422: 'rejected' }[code] ?? 'server_error' })
    }
  }

  async function writeFile(text) {
    const bytes = new TextEncoder().encode(text).length
    if (bytes > MAX_BYTES) {
      setStatus({ reason: 'too_large' })
      return
    }
    const controller = new AbortController()
    sending = controller
    const key = apiKey()
    let code = null
    try {
      const response = await ask({
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(key && { Authorization: `Bearer ${key}` }) },
        body: text,
        // Lets the request outlive the page.
        keepalive: bytes <= KEEPALIVE_BYTES,
      }, controller)
      code = response.status
    } catch { /* no answer: `code` stays null */ }
    if (sending !== controller) return // a newer one took its place
    sending = null
    if (code !== null) takeAnswer(code, text, key)
    else {
      kept = null // the server may have written it before the line went dead
      setStatus({ reason: 'network' })
    }
    // The time of a later change ran out in the meantime.
    if (timer === null) write()
  }

  function write() {
    clearTimeout(timer)
    timer = null
    if (waiting === null || sending || !loaded) return
    const snapshot = waiting
    waiting = null
    if (!status.canWrite) return
    const text = documentOf(snapshot)
    if (text === kept) setStatus({ reason: standing })
    else if (status.kind === 'browser') writeBrowser(text)
    else writeFile(text)
  }

  function start() {
    clearTimeout(timer)
    timer = setTimeout(write, delay)
  }

  /** Writes what is waiting now. The page may be closing, so nothing waits for an answer. */
  function flush() {
    if (waiting === null || !loaded) return
    if (sending) {
      // Two requests of a closing page share one limit, and the older one says nothing the newer does not.
      sending.abort()
      sending = null
      kept = null
    }
    write()
  }

  function load() {
    loading ??= read().then((stored) => {
      loaded = true
      if (waiting !== null) start()
      return stored
    })
    return loading
  }

  function save(snapshot) {
    if (status.reason === 'key_required' && apiKey() !== refusedKey) setStatus({ canWrite: true, reason: null })
    waiting = snapshot
    // Never write before the stored state was read: the first change would replace all of it.
    if (loaded) start()
    else load()
  }

  target.addEventListener('pagehide', flush)

  return {
    get kind() { return status.kind },
    get canWrite() { return status.canWrite },
    get reason() { return status.reason },
    /** `{ kind, canWrite, reason }`, the same object until one of them changes. */
    getStatus: () => status,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    load,
    save,
    flush,
    destroy() {
      flush()
      target.removeEventListener('pagehide', flush)
      listeners.clear()
    },
  }
}

const wait = (ms) => new Promise((resolve) => {
  setTimeout(resolve, ms)
})

/**
 * Opens a store with what was stored and with the view of a link, if one opened the page (`readLink(…).view`), and
 * from then on saves each change that a person makes. Opening saves nothing.
 *
 * `ready` resolves when the store holds what the page should show, at the latest after `patience` ms. `loaded` resolves
 * when the stored state has arrived, with the paths of what could not be used. If it arrives after `ready` it still
 * replaces what the page shows, under the link, as long as nobody has changed anything. Otherwise it only adds what is
 * not on the screen, so that the next save does not wipe it out.
 */
export function connectPersistence(store, persistence, { view = null, patience = 1500 } = {}) {
  let revision = store.getRevision()
  const untouched = revision
  const disconnect = store.subscribe(() => {
    if (store.getRevision() === revision) return
    revision = store.getRevision()
    persistence.save(store.getState())
  })

  let open = false
  const show = () => {
    if (open) return
    open = true
    if (view) store.quietly(() => store.actions.applyView(view))
  }

  const loaded = persistence.load().then((stored) => {
    let dropped = []
    if (stored !== null && revision !== untouched) {
      dropped = store.complete(stored)
      // What is waiting to be saved was put together without the stored part.
      persistence.save(store.getState())
    } else if (stored !== null) {
      dropped = store.actions.replace(stored)
      open = false
    }
    show()
    return dropped
  })
  return { ready: Promise.race([loaded, wait(patience)]).then(show), loaded, disconnect }
}
