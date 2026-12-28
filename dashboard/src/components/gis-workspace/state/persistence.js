// Keeps the arrangement between visits: in the user workspace when the server has one, otherwise in this browser
// (build contract, section 4). It never throws and never stops the page. When something cannot be kept, `reason` says
// why with one of the codes below, and the arrangement lives on until the page is closed.
import { API_BASE, getApiKey } from '../../../lib/api.js'
import { isThisVersion, persistedState } from './sanitize.js'
import { readSession } from './session.js'

export const STORAGE_KEY = 'aguayluz.gis-workspace.v1'
const UNUSABLE_KEY = `${STORAGE_KEY}.unusable`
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
  'no_user_workspace', // it has no place for a person's files, so this browser keeps the arrangement; nothing is lost
  'stored_file_unusable', // what it holds cannot be read; the next change replaces it
  'storage_unavailable', // this browser keeps nothing for the page, or has no room left
]

const DELAY_MS = 600
/** How long the server gets for one answer, in ms. */
export const TIMEOUT_MS = 8000
// Another window can save between this window's look at the file and its own save. Then it looks and saves again, this
// often at most: one that loses every time has something else wrong, and the next change tries anew.
const ATTEMPTS = 3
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

// What to write, now that `stored` is stored. See `save` for `next`.
function documentFor(next, stored) {
  const { preferences, settle } = typeof next === 'function' ? next(stored) : { preferences: next, settle: () => {} }
  return { preferences, settle, text: documentOf(preferences) }
}

/**
 * `{ kind, canWrite, reason, load(), save(next) }`, and `getStatus()`, `subscribe(listener)`, `flush()`, `destroy()`.
 *
 * `kind`: 'file' or 'browser'. `canWrite`: whether the next change will be written. `reason`: null, or why the last
 * change was not kept. `load()` gives what was stored, unchecked, or null; it asks once and never rejects.
 *
 * `save(next)` writes 600 ms after its last call, and when the page is left. `next` is a snapshot, which replaces all
 * that is stored, or a function that gets what is stored at that moment, or null, and gives `{ preferences, settle }`:
 * what to write instead, and what to call once it is written (`draft` in workspaceStore.js). The page uses the
 * function, because another window may have written since this one looked.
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
  let waiting = null // what `save` got last, until a write takes it
  let timer = null
  let sending = null // the controller of the request that is on its way
  let known = null // what was stored when this window looked last
  let seenAt // the `saved_at` of the file then: null for none, undefined when the server did not say
  let kept = null // the text that is stored for certain

  function setStatus(change) {
    const next = { ...status, ...change }
    if (Object.keys(next).every((key) => next[key] === status[key])) return
    status = Object.freeze(next)
    for (const listener of [...listeners]) listener()
  }

  // `read` gets the answer and may wait for its body, which can stall as well: the time limit is for all of it.
  async function ask(init, read, controller = new AbortController()) {
    const late = setTimeout(() => controller.abort(), TIMEOUT_MS)
    try {
      return await read(await fetchImpl(address, { ...init, signal: controller.signal }))
    } finally {
      clearTimeout(late)
    }
  }

  // ── Reading ──

  // `{ isThere, preferences, reason, savedAt }`, or `{ failure }` when the server does not say what it has: then there
  // may be a file. Without a file, `reason` is why the server has none, if it says so.
  const askFile = (controller) => ask({ headers: { Accept: 'application/json' } }, async (response) => {
    // A server without this route has no file either.
    if (response.status === 404) return { isThere: false, reason: null }
    const answer = response.ok ? await response.json().catch(() => null) : null
    if (answer === null) return { failure: 'server_error' }
    const { enabled, preferences = null, reason = null, saved_at: savedAt = null } = answer
    if (enabled !== true) return { isThere: false, reason: reason === 'no_user_workspace' ? reason : null }
    return isThisVersion(preferences)
      ? { isThere: true, preferences, reason, savedAt }
      : { isThere: true, preferences: null, reason: 'stored_file_unusable', savedAt }
  }, controller).catch(() => ({ failure: 'network' }))

  // `{ preferences, text }`: a text without preferences is one that cannot be used.
  function readBrowser() {
    let text = null
    try {
      text = storage.getItem(STORAGE_KEY)
      const { contract_version: version, preferences } = JSON.parse(text)
      if (version === CONTRACT_VERSION && isThisVersion(preferences)) return { preferences, text }
    } catch { /* nothing is stored, or it is damaged */ }
    return { preferences: null, text }
  }

  function turnToBrowser(reason) {
    standing = reason
    if (session.guest) setStatus({ kind: 'browser' })
    else if (storage) setStatus({ kind: 'browser', reason })
    else setStatus({ kind: 'browser', canWrite: false, reason: 'storage_unavailable' })
  }

  async function read() {
    const file = offline ? { isThere: false, reason: null } : await askFile()
    if (file.isThere) {
      seenAt = file.savedAt
      setStatus({ kind: 'file', reason: session.guest ? 'guest' : file.reason })
      return file.preferences
    }
    turnToBrowser(file.failure ? 'load_failed' : file.reason)
    const { preferences, text } = readBrowser()
    // Why this browser is the place can wait: that the next change replaces what is stored here is said first.
    const isQuiet = status.reason === null || status.reason === 'no_user_workspace'
    if (!preferences && text !== null && isQuiet) setStatus({ reason: 'stored_file_unusable' })
    return preferences
  }

  // ── Writing ──

  function writeBrowser(next, stored) {
    const { preferences, text } = readBrowser()
    const document = documentFor(next, stored ?? preferences ?? known)
    try {
      if (!preferences && text !== null) putAside(text)
      if (document.text !== text) storage.setItem(STORAGE_KEY, document.text)
      nowStored(document)
      setStatus({ reason: standing })
    } catch {
      setStatus({ reason: 'storage_unavailable' })
    }
  }

  // Another version of this page may still use what this one cannot.
  function putAside(text) {
    try {
      storage.setItem(UNUSABLE_KEY, text)
    } catch { /* there is no room for both */ }
  }

  function nowStored({ preferences, text, settle }) {
    known = preferences
    kept = text
    settle()
  }

  function takeAnswer({ code, savedAt }, next, document, key) {
    if (code >= 200 && code < 300) {
      seenAt = typeof savedAt === 'string' ? savedAt : undefined
      nowStored(document)
      setStatus({ reason: null })
    } else if (code === 401) {
      refusedKey = key
      setStatus({ canWrite: false, reason: 'key_required' })
    } else if (code === 403) {
      setStatus({ canWrite: false, reason: 'refused' })
    } else if (code === 409) moveToBrowser(next, 'no_user_workspace')
    else setStatus({ reason: { 413: 'too_large', 422: 'rejected' }[code] ?? 'server_error' })
  }

  // The server has no user workspace after all. `reason`: why, as far as it said.
  function moveToBrowser(next, reason) {
    turnToBrowser(reason)
    writeBrowser(next, known)
  }

  // A page that is left before the time is up cannot look at the file any more. So it looks when a change begins, too.
  async function lookAhead() {
    if (typeof waiting !== 'function' || !status.canWrite || status.kind !== 'file' || sending) return
    const before = known
    const { preferences, savedAt } = await askFile()
    if (preferences && known === before) [known, seenAt] = [preferences, savedAt]
  }

  // Looks at the file again before a change goes into it. False when the write ends here.
  async function readAgain(controller) {
    const file = await askFile(controller)
    if (sending !== controller) return false // the page is being left, and `flush` has seen to the change
    if (file.isThere) {
      known = file.preferences ?? known
      seenAt = file.savedAt
      kept = file.preferences && documentOf(file.preferences)
      return true
    }
    sending = null
    const next = waiting
    if (timer === null || !file.failure) waiting = null // otherwise a later change tries again when its time is up
    if (file.failure) setStatus({ reason: file.failure })
    else moveToBrowser(next, file.reason)
    return false
  }

  // What the server says to a write: its status, and when it saved. A status without a readable body is an answer too.
  async function readAnswer(response) {
    let savedAt
    try {
      if (response.ok) savedAt = (await response.json())?.saved_at
    } catch { /* it saved, and did not say when */ }
    return { code: response.status, savedAt }
  }

  // `isLast`: the page is being left, so nothing can wait for an answer.
  async function writeFile(isLast) {
    const controller = new AbortController()
    sending = controller
    for (let attempt = 1; ; attempt += 1) {
      // A change is laid over the file as it is now. The write names the file it saw, so that the server refuses it
      // (412) when another window has saved in between; then this window looks and lays its change over that.
      const isMerged = typeof waiting === 'function' && !isLast
      if (isMerged && !await readAgain(controller)) return
      const next = waiting
      waiting = null
      const document = documentFor(next, known)
      if (document.text === kept) {
        sending = null
        nowStored(document)
        setStatus({ reason: null })
        return
      }
      const body = isMerged && seenAt !== undefined ? `{"based_on":${JSON.stringify(seenAt)},${document.text.slice(1)}` : document.text
      const bytes = new TextEncoder().encode(body).length
      if (bytes > MAX_BYTES) {
        sending = null
        setStatus({ reason: 'too_large' })
        return
      }
      const key = apiKey()
      let answer = null
      try {
        answer = await ask({
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(key && { Authorization: `Bearer ${key}` }) },
          body,
          // Lets the request outlive the page.
          keepalive: bytes <= KEEPALIVE_BYTES,
        }, readAnswer, controller)
      } catch { /* no answer: it stays null */ }
      if (sending !== controller) return // a newer one took its place
      if (answer?.code === 412 && attempt < ATTEMPTS) {
        waiting ??= next // unless a newer change came meanwhile, which holds this one too
        continue
      }
      sending = null
      if (answer !== null) takeAnswer(answer, next, document, key)
      else {
        kept = null // the server may have written it before the line went dead
        setStatus({ reason: 'network' })
      }
      break
    }
    // The time of a later change ran out in the meantime.
    if (timer === null) write()
  }

  function write(isLast = false) {
    clearTimeout(timer)
    timer = null
    if (waiting === null || sending || !loaded) return
    if (status.canWrite && status.kind === 'file') {
      writeFile(isLast)
      return
    }
    const next = waiting
    waiting = null
    if (status.canWrite) writeBrowser(next)
  }

  function start() {
    clearTimeout(timer)
    timer = setTimeout(() => write(), delay)
  }

  /** Writes what is waiting now. The page may be closing, so nothing waits for an answer. */
  function flush() {
    if (waiting === null || !loaded) return
    if (sending) {
      // Two requests of a closing page share one limit, and the older one says nothing the newer does not.
      const older = sending
      sending = null
      kept = null
      older.abort()
    }
    write(true)
  }

  function load() {
    loading ??= read().then((stored) => {
      known = stored
      loaded = true
      if (waiting !== null) start()
      return stored
    })
    return loading
  }

  function save(next) {
    if (status.reason === 'key_required' && apiKey() !== refusedKey) setStatus({ canWrite: true, reason: null })
    waiting = next
    // Never write before the stored state was read: the first change would replace all of it.
    if (!loaded) load()
    else {
      if (timer === null) lookAhead()
      start()
    }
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
 * from then on saves each change that a person makes, and nothing else: opening saves nothing, and of a link only what
 * the person did in its view.
 *
 * `ready` resolves when the store holds what the page should show, at the latest after `patience` ms. `loaded` resolves
 * when the stored state has arrived, with the paths of what could not be used. If it arrives after `ready` it still
 * replaces what the page shows, under the link, as long as nobody has changed anything. Otherwise the screen stays as
 * it is, and what was stored stays stored.
 */
export function connectPersistence(store, persistence, { view = null, patience = 1500 } = {}) {
  let revision = store.getRevision()
  const untouched = revision
  const disconnect = store.subscribe(() => {
    if (store.getRevision() === revision) return
    revision = store.getRevision()
    persistence.save(store.draft)
  })

  let open = false
  const show = () => {
    if (open) return
    open = true
    if (view) store.quietly(() => store.actions.applyView(view))
  }

  const loaded = persistence.load().then((stored) => {
    const take = revision === untouched ? store.load : store.complete
    const dropped = stored === null ? [] : take(stored)
    show()
    return dropped
  })
  return { ready: Promise.race([loaded, wait(patience)]).then(show), loaded, disconnect }
}
