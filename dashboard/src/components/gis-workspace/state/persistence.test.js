import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { API_BASE } from '../../../lib/api.js'
import { CONTRACT_VERSION, REASONS, STORAGE_KEY, connectPersistence, createPersistence } from './persistence.js'
import { FIXTURE } from './registry.fixture.js'
import { readLink } from './urlState.js'
import { createWorkspaceStore, persistedState } from './workspaceStore.js'

const ENABLED = { enabled: true, reason: null, preferences: null, saved_at: null }
const DISABLED = { enabled: false, reason: 'no_user_workspace', preferences: null, saved_at: null }
const DELAY = 600
const LONG = 10 * 60 * 1000

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms)

/** The body of a page where data was expected. */
const NOT_JSON = Symbol('not JSON')

/** The start of a page whose rest never comes. */
const STALLED = Symbol('stalled')

/**
 * A server that answers with a script. A step is a status, `[status, body]`, 'dead', or 'silent' until `answer()`. The
 * steps are for the first request and for every write. A later read gives what is in the file by then, or a step of
 * `laterReads`; `file.preferences` is also where another window can write.
 *
 * As the real one, it refuses a write (412) that names another file than the one that is there (`based_on`), and it
 * says when it saved.
 */
function server(...script) {
  const requests = []
  const steps = [...script]
  const laterReads = []
  const file = { preferences: null, savedAt: null }
  let saves = 0
  const fetchImpl = (url, init = {}) => new Promise((resolve, reject) => {
    const answer = (step) => {
      if (step === 'dead') reject(new TypeError('Failed to fetch'))
      else {
        const isWrite = request.method === 'POST'
        let [status, body] = Array.isArray(step) ? step : [step, {}]
        if (isWrite && status === 200 && 'based_on' in request.body && request.body.based_on !== file.savedAt) status = 412
        const ok = status >= 200 && status < 300
        if (ok && isWrite) {
          saves += 1
          Object.assign(file, { preferences: request.body.preferences, savedAt: `save ${saves}` })
          if (!Array.isArray(step)) body = { enabled: true, saved_at: file.savedAt }
        } else if (ok && body?.preferences) Object.assign(file, { preferences: body.preferences, savedAt: body.saved_at ?? null })
        const json = () => new Promise((give, fail) => {
          if (body === NOT_JSON) fail(new SyntaxError('Unexpected token <'))
          else if (body === STALLED) init.signal.addEventListener('abort', () => fail(new Error('aborted')))
          else give(body)
        })
        resolve({ ok, status, json })
      }
    }
    const request = { url, method: init.method ?? 'GET', init, body: init.body && JSON.parse(init.body), answer, aborted: false }
    init.signal.addEventListener('abort', () => {
      request.aborted = true
      reject(new Error('aborted'))
    })
    const isLaterRead = request.method === 'GET' && requests.length > 0
    requests.push(request)
    const step = isLaterRead ? laterReads.shift() ?? [200, { ...ENABLED, preferences: file.preferences, saved_at: file.savedAt }] : steps.shift() ?? 200
    if (step !== 'silent') answer(step)
  })
  return {
    fetchImpl,
    requests,
    laterReads,
    file,
    writes: () => requests.filter(({ method }) => method === 'POST'),
    /** The modes that were sent, to tell the writes apart. */
    sent: () => requests.filter(({ method }) => method === 'POST').map(({ body }) => body.preferences.mode),
  }
}

/** A storage that a test can look into, and that can refuse. */
function memory(entries = {}, { full = false } = {}) {
  const values = new Map(Object.entries(entries))
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem(key, value) {
      if (full) throw new DOMException('full', 'QuotaExceededError')
      values.set(key, String(value))
    },
  }
}

const GUEST = { mode: 'guest', guest: true }
const PERSON = { mode: null, guest: false }
const snapshot = (mode, extra) => ({ ...createWorkspaceStore({ registry: FIXTURE }).getState(), mode, ...extra })
const kept = (preferences) => ({ [STORAGE_KEY]: JSON.stringify({ contract_version: CONTRACT_VERSION, preferences }) })
const storedMode = (storage) => JSON.parse(storage.values.get(STORAGE_KEY) ?? 'null')?.preferences.mode ?? null

function setUp(answers, { session = PERSON, storage = memory(), ...options } = {}) {
  const page = new EventTarget()
  const remote = server(...answers)
  const persistence = createPersistence({ session, fetchImpl: remote.fetchImpl, storage, target: page, apiKey: () => '', offline: false, ...options })
  return { persistence, storage, page, leave: () => page.dispatchEvent(new Event('pagehide')), ...remote }
}

const statusOf = ({ kind, canWrite, reason }) => ({ kind, canWrite, reason })

describe('which place is used', () => {
  it('is the file when the server says it has one', async () => {
    const { persistence, requests, writes, storage } = setUp([[200, { ...ENABLED, preferences: { mode: 'hydrology' } }]])
    expect(await persistence.load()).toEqual({ mode: 'hydrology' })
    expect(statusOf(persistence)).toEqual({ kind: 'file', canWrite: true, reason: null })
    expect(requests[0]).toMatchObject({ url: `${API_BASE}/gis-workspace/preferences`, method: 'GET' })
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    expect(writes()).toHaveLength(1)
    expect(storage.values.size).toBe(0)
  })

  it('is this browser when the server has none, and a server without the route has none', async () => {
    // The server says why it has none. A server that does not know the question says nothing.
    for (const [answer, reason] of [[[200, DISABLED], 'no_user_workspace'], [[200, { enabled: false }], null], [404, null], [[404, NOT_JSON], null]]) {
      const storage = memory(kept({ mode: 'hydrology' }))
      const { persistence, requests } = setUp([answer], { storage })
      expect(await persistence.load()).toEqual({ mode: 'hydrology' })
      expect(statusOf(persistence)).toEqual({ kind: 'browser', canWrite: true, reason })
      persistence.save(snapshot('hazards'))
      await settle(DELAY)
      expect(storedMode(storage)).toBe('hazards')
      // Nothing went wrong with the write, and the reason is as true as before.
      expect(statusOf(persistence)).toEqual({ kind: 'browser', canWrite: true, reason })
      expect(requests).toHaveLength(1)
    }
  })

  it('passes on no reason of the server that it has no words for', async () => {
    const { persistence } = setUp([[200, { ...DISABLED, reason: 'Quebrada-Honda-4711' }]])
    await persistence.load()
    expect(statusOf(persistence)).toEqual({ kind: 'browser', canWrite: true, reason: null })
  })

  it('is this browser when the server does not answer, and the file is not touched', async () => {
    // A good answer without `enabled: true` says that there is no file. Anything else leaves that open.
    for (const [answer, reason] of [['dead', 'load_failed'], [500, 'load_failed'], [401, 'load_failed'], [[200, null], 'load_failed'], [[200, NOT_JSON], 'load_failed'], [[200, {}], null]]) {
      const storage = memory(kept({ mode: 'hydrology' }))
      const { persistence, writes } = setUp([answer], { storage })
      const name = JSON.stringify(answer)
      expect(await persistence.load(), name).toEqual({ mode: 'hydrology' })
      expect(statusOf(persistence), name).toEqual({ kind: 'browser', canWrite: true, reason })
      persistence.save(snapshot('hazards'))
      await settle(DELAY)
      expect(storedMode(storage), name).toBe('hazards')
      // The reason stays: these changes are not in the file.
      expect(persistence.reason, name).toBe(reason)
      expect(writes(), name).toHaveLength(0)
    }
  })

  it('is this browser when the server takes too long', async () => {
    const { persistence, requests } = setUp(['silent'])
    const loaded = vi.fn()
    persistence.load().then(loaded)
    await settle(7999)
    expect(loaded).not.toHaveBeenCalled()
    await settle(1)
    expect(loaded).toHaveBeenCalledWith(null)
    expect(requests[0].aborted).toBe(true)
    expect(persistence.reason).toBe('load_failed')
  })

  it('is this browser when the answer begins and never ends', async () => {
    const { persistence, requests, storage } = setUp([[200, STALLED]], { storage: memory(kept({ mode: 'hydrology' })) })
    persistence.save(snapshot('hazards'))
    const loaded = persistence.load()
    await settle(8000)
    expect(requests[0].aborted).toBe(true)
    expect(await loaded).toEqual({ mode: 'hydrology' })
    expect(persistence.reason).toBe('load_failed')
    await settle(DELAY)
    expect(storedMode(storage)).toBe('hazards')
  })

  it('is this browser in an exported page, which asks no server', async () => {
    const { persistence, requests } = setUp([], { offline: true, storage: memory(kept({ mode: 'hazards' })) })
    expect(await persistence.load()).toEqual({ mode: 'hazards' })
    persistence.save(snapshot('hydrology'))
    await settle(DELAY)
    expect(requests).toHaveLength(0)
    expect(persistence.reason).toBeNull()
    const closed = setUp([], { offline: true, storage: null }).persistence
    expect(await closed.load()).toBeNull()
    expect(statusOf(closed)).toEqual({ kind: 'browser', canWrite: false, reason: 'storage_unavailable' })
  })

  it('is asked for once', async () => {
    const { persistence, requests } = setUp([[200, ENABLED]])
    expect(persistence.load()).toBe(persistence.load())
    await persistence.load()
    expect(requests).toHaveLength(1)
  })
})

describe('what was stored and cannot be read', () => {
  it('is reported, and the next change replaces it', async () => {
    const file = setUp([[200, { ...ENABLED, reason: 'stored_file_unusable' }]])
    expect(await file.persistence.load()).toBeNull()
    expect(statusOf(file.persistence)).toEqual({ kind: 'file', canWrite: true, reason: 'stored_file_unusable' })
    file.persistence.save(snapshot('hazards'))
    await settle(DELAY)
    expect(file.persistence.reason).toBeNull()

    for (const text of ['{', '[]', '"x"', '5', JSON.stringify({ contract_version: 'other/9.0', preferences: { mode: 'hazards' } })]) {
      const storage = memory({ [STORAGE_KEY]: text })
      const { persistence } = setUp([[200, DISABLED]], { storage })
      expect(await persistence.load(), text).toBeNull()
      expect(persistence.reason, text).toBe('stored_file_unusable')
      persistence.save(snapshot('hazards'))
      await settle(DELAY)
      // Replaced. Why this browser is the place is what is left to say.
      expect([storedMode(storage), persistence.reason], text).toEqual(['hazards', 'no_user_workspace'])
    }
  })

  it('is also what another version of this page stored, which keeps it for that version', async () => {
    const other = JSON.stringify({ contract_version: CONTRACT_VERSION, preferences: { version: 2, mode: 'hazards' } })
    const storage = memory({ [STORAGE_KEY]: other })
    const { persistence } = setUp([[200, DISABLED]], { storage })
    expect(await persistence.load()).toBeNull()
    expect(persistence.reason).toBe('stored_file_unusable')
    expect([...storage.values.keys()]).toEqual([STORAGE_KEY]) // reading writes nothing
    for (const mode of ['hydrology', 'overview']) {
      persistence.save(snapshot(mode))
      await settle(DELAY)
    }
    expect([storedMode(storage), persistence.reason]).toEqual(['overview', 'no_user_workspace'])
    expect(storage.values.get(`${STORAGE_KEY}.unusable`)).toBe(other)

    const file = setUp([[200, { ...ENABLED, preferences: { version: 2, mode: 'hazards' } }]])
    expect(await file.persistence.load()).toBeNull()
    expect(statusOf(file.persistence)).toEqual({ kind: 'file', canWrite: true, reason: 'stored_file_unusable' })
  })

  it('is replaced when there is no room to keep it', async () => {
    const storage = memory({ [STORAGE_KEY]: '{' })
    const { setItem } = storage
    storage.setItem = (key, value) => {
      if (key !== STORAGE_KEY) throw new DOMException('full', 'QuotaExceededError')
      setItem(key, value)
    }
    const { persistence } = setUp([[200, DISABLED]], { storage })
    await persistence.load()
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    expect([storedMode(storage), persistence.reason]).toEqual(['hazards', 'no_user_workspace'])
  })

  it('is not the same as nothing', async () => {
    for (const [answer, reason] of [[[200, DISABLED], 'no_user_workspace'], [404, null]]) {
      const { persistence } = setUp([answer])
      expect(await persistence.load()).toBeNull()
      expect(persistence.reason).toBe(reason)
    }
  })
})

describe('writing', () => {
  it('sends what is saved, in the format of its own version', async () => {
    const { persistence, writes } = setUp([[200, ENABLED]])
    await persistence.load()
    const state = snapshot('hazards', { selection: { layerId: 'wells' }, mapOnly: true, statuses: { wells: { state: 'ready' } } })
    persistence.save(state)
    await settle(DELAY)
    const [{ url, init, body }] = writes()
    expect(url).toBe(`${API_BASE}/gis-workspace/preferences`)
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(body).toEqual({ contract_version: CONTRACT_VERSION, preferences: persistedState(state) })
    for (const key of ['selection', 'group', 'mapOnly', 'statuses']) expect(body.preferences).not.toHaveProperty(key)
  })

  it('waits 600 ms after the last change', async () => {
    const { persistence, sent } = setUp([[200, ENABLED]])
    await persistence.load()
    for (const mode of ['hazards', 'overview', 'hydrology']) {
      persistence.save(snapshot(mode))
      await settle(DELAY - 1)
    }
    expect(sent()).toEqual([])
    await settle(1)
    expect(sent()).toEqual(['hydrology'])
    await settle(LONG)
    expect(sent()).toEqual(['hydrology'])
  })

  it('does not send again what is stored already', async () => {
    const { persistence, sent } = setUp([[200, ENABLED]])
    await persistence.load()
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    persistence.save(snapshot('hydrology'))
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    expect(sent()).toEqual(['hazards'])

    const { persistence: local, storage } = setUp([[200, DISABLED]])
    const write = vi.spyOn(storage, 'setItem')
    await local.load()
    for (const mode of ['hazards', 'hazards', 'hydrology']) {
      local.save(snapshot(mode))
      await settle(DELAY)
    }
    expect(write).toHaveBeenCalledTimes(2)
  })

  it('leaves no clock running', async () => {
    const { persistence, leave } = setUp([[200, ENABLED]])
    await persistence.load()
    expect(vi.getTimerCount()).toBe(0)
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    expect(vi.getTimerCount()).toBe(0)
    persistence.save(snapshot('hydrology'))
    leave()
    await settle()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('makes one request at a time, and then one with the newest state', async () => {
    const { persistence, writes, sent } = setUp([[200, ENABLED], 'silent'])
    await persistence.load()
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    persistence.save(snapshot('overview'))
    await settle(DELAY)
    persistence.save(snapshot('hydrology'))
    await settle(DELAY)
    expect(sent()).toEqual(['hazards'])
    writes()[0].answer(200)
    await settle()
    expect(sent()).toEqual(['hazards', 'hydrology'])
    await settle(LONG)
    expect(writes()).toHaveLength(2)
  })

  it('still waits for a person who is changing things while a request ends', async () => {
    const { persistence, writes, sent } = setUp([[200, ENABLED], 'silent'])
    await persistence.load()
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    persistence.save(snapshot('overview'))
    writes()[0].answer(200)
    await settle(DELAY - 1)
    expect(sent()).toEqual(['hazards'])
    await settle(1)
    expect(sent()).toEqual(['hazards', 'overview'])
  })

  it('shows the API key when there is one', async () => {
    const { persistence, writes, requests } = setUp([[200, ENABLED]], { apiKey: () => 'k-1' })
    await persistence.load()
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    expect(writes()[0].init.headers.Authorization).toBe('Bearer k-1')
    expect(requests[0].init.headers).not.toHaveProperty('Authorization')
  })

  it('reads before it writes, so that the first change cannot wipe out what is stored', async () => {
    const { persistence, requests, sent } = setUp(['silent'])
    persistence.save(snapshot('hazards'))
    await settle(3000)
    expect(requests.map(({ method }) => method)).toEqual(['GET'])
    requests[0].answer([200, ENABLED])
    await settle(DELAY)
    expect(sent()).toEqual(['hazards'])
  })
})

describe('a Guest', () => {
  it('sees what is stored, and no change is ever written, not even when the page is left', async () => {
    for (const answer of [[200, { ...ENABLED, preferences: { mode: 'hydrology' } }], [200, DISABLED], 'dead']) {
      const storage = memory(kept({ mode: 'hydrology' }))
      const { persistence, writes, leave } = setUp([answer], { session: GUEST, storage })
      expect(statusOf(persistence)).toMatchObject({ canWrite: false, reason: 'guest' })
      expect(await persistence.load()).toEqual({ mode: 'hydrology' })
      expect(statusOf(persistence)).toMatchObject({ canWrite: false, reason: 'guest' })
      persistence.save(snapshot('hazards'))
      await settle(LONG)
      persistence.save(snapshot('overview'))
      leave()
      persistence.flush()
      persistence.destroy()
      await settle(LONG)
      expect(writes()).toHaveLength(0)
      expect(storedMode(storage)).toBe('hydrology')
    }
  })

  it('is told even when there is no storage at all', async () => {
    const { persistence } = setUp([[200, DISABLED]], { session: GUEST, storage: null })
    await persistence.load()
    expect(statusOf(persistence)).toEqual({ kind: 'browser', canWrite: false, reason: 'guest' })
  })
})

describe('a refused write', () => {
  it('403: the state lives on, the reason is given and nothing is sent again', async () => {
    const { persistence, writes, storage } = setUp([[200, ENABLED], 403])
    await persistence.load()
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    expect(statusOf(persistence)).toEqual({ kind: 'file', canWrite: false, reason: 'refused' })
    persistence.save(snapshot('overview'))
    await settle(LONG)
    expect(writes()).toHaveLength(1)
    expect(storage.values.size).toBe(0)
  })

  it('401: the same, until another key is there', async () => {
    let key = ''
    const { persistence, writes, sent } = setUp([[200, ENABLED], 401, 401, 200], { apiKey: () => key })
    await persistence.load()
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    expect(statusOf(persistence)).toEqual({ kind: 'file', canWrite: false, reason: 'key_required' })
    persistence.save(snapshot('overview'))
    await settle(LONG)
    expect(writes()).toHaveLength(1)
    key = 'wrong'
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    expect(statusOf(persistence)).toMatchObject({ canWrite: false, reason: 'key_required' })
    key = 'right'
    persistence.save(snapshot('hydrology'))
    await settle(DELAY)
    expect(sent()).toEqual(['hazards', 'hazards', 'hydrology'])
    expect(statusOf(persistence)).toEqual({ kind: 'file', canWrite: true, reason: null })
  })

  it('401: a key that somebody entered while the request was on its way is tried', async () => {
    let key = 'old'
    const { persistence, requests, writes } = setUp([[200, ENABLED], 'silent', 200], { apiKey: () => key })
    await persistence.load()
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    key = 'new'
    requests[1].answer(401)
    await settle()
    expect(statusOf(persistence)).toEqual({ kind: 'file', canWrite: false, reason: 'key_required' })
    persistence.save(snapshot('hydrology'))
    await settle(DELAY)
    expect(writes().map(({ init }) => init.headers.Authorization)).toEqual(['Bearer old', 'Bearer new'])
    expect(statusOf(persistence)).toEqual({ kind: 'file', canWrite: true, reason: null })
  })

  it('409: the server has no workspace after all, so this browser keeps the state', async () => {
    const { persistence, writes, storage } = setUp([[200, ENABLED], 409])
    await persistence.load()
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    expect(statusOf(persistence)).toEqual({ kind: 'browser', canWrite: true, reason: 'no_user_workspace' })
    expect(storedMode(storage)).toBe('hazards')
    persistence.save(snapshot('hydrology'))
    await settle(DELAY)
    expect(storedMode(storage)).toBe('hydrology')
    expect(persistence.reason).toBe('no_user_workspace')
    expect(writes()).toHaveLength(1)
  })

  it('any other answer gives a reason, and the next change tries again', async () => {
    for (const [answer, reason] of [[413, 'too_large'], [422, 'rejected'], [500, 'server_error'], [418, 'server_error'], ['dead', 'network']]) {
      const { persistence, writes } = setUp([[200, ENABLED], answer, 200])
      await persistence.load()
      persistence.save(snapshot('hazards'))
      await settle(DELAY)
      expect(statusOf(persistence), String(answer)).toEqual({ kind: 'file', canWrite: true, reason })
      // Time alone brings no second try.
      await settle(LONG)
      expect(writes(), String(answer)).toHaveLength(1)
      persistence.save(snapshot('hydrology'))
      await settle(DELAY)
      expect(writes(), String(answer)).toHaveLength(2)
      expect(persistence.reason, String(answer)).toBeNull()
    }
  })
})

describe('a network that fails', () => {
  it('is tried again with the next change only, not when the page is left', async () => {
    const { persistence, sent, leave } = setUp([[200, ENABLED], 'dead', 'dead', 200])
    await persistence.load()
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    expect(persistence.reason).toBe('network')
    await settle(LONG)
    leave()
    await settle(LONG)
    expect(sent()).toEqual(['hazards'])
    persistence.save(snapshot('hydrology'))
    await settle(DELAY)
    expect(sent()).toEqual(['hazards', 'hydrology'])
    // The first request may have arrived although its answer did not. So the old state is not taken for stored.
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    expect(sent()).toEqual(['hazards', 'hydrology', 'hazards'])
    expect(persistence.reason).toBeNull()
  })

  it('does not know any more what is stored, so it sends a state again that was stored before', async () => {
    const { persistence, sent } = setUp([[200, ENABLED], 200, 'dead', 200])
    await persistence.load()
    for (const mode of ['hazards', 'hydrology', 'hazards']) {
      persistence.save(snapshot(mode))
      await settle(DELAY)
    }
    expect(sent()).toEqual(['hazards', 'hydrology', 'hazards'])
  })

  it('counts an answer that never comes as none', async () => {
    const { persistence, writes } = setUp([[200, ENABLED], 'silent'])
    await persistence.load()
    persistence.save(snapshot('hazards'))
    await settle(DELAY + 8000)
    expect(writes()[0].aborted).toBe(true)
    expect(persistence.reason).toBe('network')
  })
})

// What the page saves with: a function that gets what is stored at that moment (see `draft` in workspaceStore.js).
describe('writing a change into what is stored', () => {
  /** Someone who turns modes into favourites, so that each write shows what it was given. */
  function person() {
    let added = []
    const settled = []
    const draft = vi.fn((stored) => {
      const news = added.filter((name) => !stored?.favourites?.includes(name))
      const preferences = news.length || !stored ? { ...stored, favourites: [...stored?.favourites ?? [], ...news] } : stored
      const taken = [...added]
      return { preferences, settle: () => { settled.push(taken); added = added.filter((name) => !taken.includes(name)) } }
    })
    return { draft, settled, add: (name) => { added.push(name) } }
  }
  const favourites = (writes) => writes.map(({ body }) => body.preferences.favourites)
  const START = { version: 1, mode: 'hydrology', favourites: ['a'] }
  const FILE = [200, { ...ENABLED, preferences: START }]

  it('reads the file first, so that nothing of another window is lost', async () => {
    const { persistence, requests, writes, file } = setUp([FILE])
    const { draft, add, settled } = person()
    await persistence.load()
    file.preferences = { ...START, mode: 'hazards', favourites: ['a', 'there'] }
    add('here')
    persistence.save(draft)
    await settle(DELAY)
    // Once when the page opened, once when the change was made, and once right before the write.
    expect(requests.map(({ method }) => method)).toEqual(['GET', 'GET', 'GET', 'POST'])
    expect(writes()[0].body.preferences).toMatchObject({ mode: 'hazards', favourites: ['a', 'there', 'here'] })
    expect(settled).toEqual([['here']])
  })

  // Looking first is not enough: two windows can both look before either writes. Then each would put back what it
  // saw, and the later one would take away what the earlier one added.
  it('keeps what two windows save at the same moment', async () => {
    const one = setUp([FILE])
    const windows = [one, setUp([], { fetchImpl: one.fetchImpl })].map((parts) => ({ ...parts, ...person() }))
    for (const { persistence } of windows) await persistence.load()
    // Each window looks when its change is made. The look right before the write stays open for both.
    one.laterReads.push(null, null, 'silent', 'silent')
    for (const [index, { persistence, draft, add }] of windows.entries()) {
      add(`window ${index}`)
      persistence.save(draft)
    }
    await settle(DELAY)
    expect(one.writes()).toHaveLength(0)
    for (const look of one.requests.slice(-2)) look.answer(FILE)
    await settle()

    // The first write is taken. The second names a file that is no longer the one there, so it is refused; that
    // window looks again and lays its change over what it finds.
    expect(one.writes().map(({ body }) => body.based_on)).toEqual([null, null, 'save 1'])
    expect([...one.file.preferences.favourites].sort()).toEqual(['a', 'window 0', 'window 1'])
    expect(windows.map(({ settled }) => settled)).toEqual([[['window 0']], [['window 1']]])
    expect(windows.map(({ persistence }) => statusOf(persistence))).toEqual(Array(2).fill({ kind: 'file', canWrite: true, reason: null }))
    await settle(LONG)
    expect(one.writes()).toHaveLength(3)
  })

  it('goes on from the file that its own write left', async () => {
    const { persistence, writes } = setUp([FILE])
    const { draft, add } = person()
    await persistence.load()
    for (const name of ['one', 'two']) {
      add(name)
      persistence.save(draft)
      await settle(DELAY)
    }
    expect(writes().map(({ body }) => body.based_on)).toEqual([null, 'save 1'])
    expect(favourites(writes())).toEqual([['a', 'one'], ['a', 'one', 'two']])
  })

  it('gives up when it is refused three times, says so, and brings the change with the next one', async () => {
    const { persistence, requests, writes } = setUp([FILE, 412, 412, 412])
    const { draft, add, settled } = person()
    await persistence.load()
    add('one')
    persistence.save(draft)
    await settle(DELAY)
    // A look when the change was made, and one before each write.
    expect(requests.slice(1).map(({ method }) => method)).toEqual(['GET', 'GET', 'POST', 'GET', 'POST', 'GET', 'POST'])
    expect(statusOf(persistence)).toEqual({ kind: 'file', canWrite: true, reason: 'server_error' })
    expect(settled).toEqual([])
    await settle(LONG)
    expect(writes()).toHaveLength(3)
    add('two')
    persistence.save(draft)
    await settle(DELAY)
    expect(favourites(writes()).at(-1)).toEqual(['a', 'one', 'two'])
    expect(persistence.reason).toBeNull()
  })

  it('takes a write for written when the server says so and nothing more', async () => {
    for (const body of [NOT_JSON, STALLED, null]) {
      const { persistence, writes } = setUp([FILE, [200, body]])
      const { draft, add, settled } = person()
      await persistence.load()
      add('one')
      persistence.save(draft)
      await settle(DELAY + 8000)
      expect([writes().length, settled, persistence.reason]).toEqual([1, [['one']], null])
    }
  })

  it('names no file where nobody could look again: for a whole state, and when the page is left', async () => {
    const { persistence, writes, leave } = setUp([FILE])
    const { draft, add } = person()
    await persistence.load()
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    add('one')
    persistence.save(draft)
    leave()
    await settle()
    expect(writes()).toHaveLength(2)
    expect(writes().map(({ body }) => 'based_on' in body)).toEqual([false, false])
  })

  it('counts the name of the file when it asks whether the server takes that much', async () => {
    const room = 256 * 1024 - JSON.stringify({ based_on: null, contract_version: CONTRACT_VERSION, preferences: { version: 1, mode: '' } }).length
    for (const [length, sent, reason] of [[room, 1, null], [room + 1, 0, 'too_large']]) {
      const { persistence, writes } = setUp([[200, ENABLED]])
      await persistence.load()
      persistence.save(() => ({ preferences: { version: 1, mode: 'x'.repeat(length) }, settle() {} }))
      await settle(DELAY)
      expect([writes().length, persistence.reason], length).toEqual([sent, reason])
      if (sent) expect(writes()[0].init.body).toHaveLength(256 * 1024)
    }
  })

  it('reads this browser first when that is the place', async () => {
    const storage = memory(kept(START))
    const windows = [0, 1].map(() => ({ ...setUp([[200, DISABLED]], { storage }), ...person() }))
    for (const { persistence } of windows) await persistence.load()
    for (const [index, { persistence, draft, add, leave }] of windows.entries()) {
      add(`window ${index}`)
      persistence.save(draft)
      if (index) leave()
      else await settle(DELAY)
    }
    expect(JSON.parse(storage.values.get(STORAGE_KEY)).preferences.favourites).toEqual(['a', 'window 0', 'window 1'])
  })

  it('writes nothing when what is stored needs no change', async () => {
    const { persistence, writes, file } = setUp([FILE])
    const { draft, add, settled } = person()
    await persistence.load()
    file.preferences = { ...START, favourites: ['a', 'here'] }
    add('here')
    persistence.save(draft)
    await settle(DELAY)
    expect(writes()).toHaveLength(0)
    expect(settled).toHaveLength(1)
    expect(persistence.reason).toBeNull()
  })

  it('writes nothing when the file cannot be read, says so, and brings the change with the next one', async () => {
    for (const [name, read, reason] of [
      ['dead', 'dead', 'network'], ['silent', 'silent', 'network'], ['500', 500, 'server_error'],
      ['not JSON', [200, NOT_JSON], 'server_error'], ['stalled', [200, STALLED], 'server_error'],
    ]) {
      const { persistence, writes, laterReads } = setUp([FILE])
      const { draft, add, settled } = person()
      await persistence.load()
      laterReads.push(read, read)
      add('first')
      persistence.save(draft)
      await settle(DELAY + 8000)
      expect(statusOf(persistence), name).toEqual({ kind: 'file', canWrite: true, reason })
      expect(writes(), name).toHaveLength(0)
      expect(settled, name).toHaveLength(0)
      add('second')
      persistence.save(draft)
      await settle(DELAY)
      expect(favourites(writes()), name).toEqual([['a', 'first', 'second']])
      expect(persistence.reason, name).toBeNull()
    }
  })

  it('takes the newest change when one comes while the file is read, and settles only what was written', async () => {
    const { persistence, requests, writes, laterReads } = setUp([FILE, 'silent'])
    const { draft, add, settled } = person()
    await persistence.load()
    laterReads.push(FILE, 'silent')
    add('one')
    persistence.save(draft)
    await settle(DELAY)
    add('two')
    persistence.save(draft)
    requests.at(-1).answer(FILE)
    await settle()
    expect(favourites(writes())).toEqual([['a', 'one', 'two']])
    add('three')
    persistence.save(draft)
    await settle(DELAY)
    writes()[0].answer(200)
    await settle()
    expect(settled[0]).toEqual(['one', 'two'])
    expect(favourites(writes())).toEqual([['a', 'one', 'two'], ['a', 'one', 'two', 'three']])
    await settle(LONG)
    expect(writes()).toHaveLength(2)
  })

  it('has nothing twice when an answer got lost', async () => {
    const { persistence, writes, file } = setUp([FILE, 'dead'])
    const { draft, add, settled } = person()
    await persistence.load()
    add('one')
    persistence.save(draft)
    await settle(DELAY)
    expect([persistence.reason, settled]).toEqual(['network', []])
    file.preferences = writes()[0].body.preferences // it had arrived
    add('two')
    persistence.save(draft)
    await settle(DELAY)
    expect(favourites(writes()).at(-1)).toEqual(['a', 'one', 'two'])
  })

  it('does not wait for the file when the page is left, and uses what it saw when the change was made', async () => {
    const { persistence, requests, writes, laterReads, file, leave } = setUp([FILE])
    const { draft, add } = person()
    await persistence.load()
    file.preferences = { ...START, favourites: ['a', 'there'] }
    add('one')
    persistence.save(draft)
    await settle(20)
    leave()
    expect(favourites(writes())).toEqual([['a', 'there', 'one']])
    expect(writes()[0].init.keepalive).toBe(true)
    await settle()

    // Before the file could be seen, there is only what this window wrote itself.
    laterReads.push('silent')
    add('two')
    persistence.save(draft)
    leave()
    expect(favourites(writes()).at(-1)).toEqual(['a', 'there', 'one', 'two'])
    await settle()

    // The same while the file is being read for the write.
    laterReads.push(null, 'silent')
    add('three')
    persistence.save(draft)
    await settle(DELAY)
    expect(writes()).toHaveLength(2)
    leave()
    expect(requests.at(-2).aborted).toBe(true)
    expect(favourites(writes()).at(-1)).toEqual(['a', 'there', 'one', 'two', 'three'])
    await settle(LONG)
    expect(persistence.reason).toBeNull()
    expect(writes()).toHaveLength(3)
  })

  it('does not take an old look for the newest', async () => {
    const { persistence, requests, writes, laterReads, leave } = setUp([FILE])
    const { draft, add } = person()
    await persistence.load()
    laterReads.push('silent')
    add('one')
    persistence.save(draft)
    await settle(DELAY)
    expect(favourites(writes())).toEqual([['a', 'one']])
    requests[1].answer(FILE) // seen before the write, told after it
    await settle()
    laterReads.push('silent')
    add('two')
    persistence.save(draft)
    leave()
    expect(favourites(writes()).at(-1)).toEqual(['a', 'one', 'two'])
  })

  it('goes on from what this window knows when the file is gone or damaged', async () => {
    for (const read of [[200, ENABLED], [200, { ...ENABLED, reason: 'stored_file_unusable' }]]) {
      const { persistence, writes, laterReads } = setUp([FILE])
      const { draft, add } = person()
      await persistence.load()
      laterReads.push(read, read)
      add('one')
      persistence.save(draft)
      await settle(DELAY)
      expect(writes()[0].body.preferences).toMatchObject({ mode: 'hydrology', favourites: ['a', 'one'] })
      expect(persistence.reason).toBeNull()
    }
  })

  it('takes everything to this browser when the workspace is gone', async () => {
    for (const [write, read, reason] of [[409, null, 'no_user_workspace'], [200, [200, DISABLED], 'no_user_workspace'], [200, 404, null]]) {
      const { persistence, writes, laterReads, storage } = setUp([FILE, write], { storage: memory(kept({ mode: 'overview', favourites: ['old'] })) })
      const { draft, add } = person()
      await persistence.load()
      if (read) laterReads.push(read, read)
      add('one')
      persistence.save(draft)
      await settle(DELAY)
      expect(statusOf(persistence)).toEqual({ kind: 'browser', canWrite: true, reason })
      expect(JSON.parse(storage.values.get(STORAGE_KEY)).preferences).toMatchObject({ mode: 'hydrology', favourites: ['a', 'one'] })
      expect(writes()).toHaveLength(read ? 0 : 1)
      add('two')
      persistence.save(draft)
      await settle(DELAY)
      expect(JSON.parse(storage.values.get(STORAGE_KEY)).preferences.favourites).toEqual(['a', 'one', 'two'])
    }
  })

  it('asks nothing for a Guest', async () => {
    const { persistence, requests, leave } = setUp([FILE], { session: GUEST })
    const { draft, add } = person()
    await persistence.load()
    add('one')
    persistence.save(draft)
    await settle(LONG)
    persistence.save(draft)
    leave()
    expect(requests).toHaveLength(1)
    expect(draft).not.toHaveBeenCalled()
  })
})

describe('leaving the page', () => {
  it('sends at once what still waits, in a request that outlives the page', async () => {
    const { persistence, writes, sent, leave } = setUp([[200, ENABLED]])
    await persistence.load()
    persistence.save(snapshot('hazards'))
    leave()
    expect(sent()).toEqual(['hazards'])
    expect(writes()[0].init.keepalive).toBe(true)
    await settle(LONG)
    expect(sent()).toEqual(['hazards'])
  })

  it('writes to this browser before it is gone', async () => {
    const { persistence, storage, leave } = setUp([[200, DISABLED]])
    await persistence.load()
    persistence.save(snapshot('hazards'))
    leave()
    expect(storedMode(storage)).toBe('hazards')
  })

  it('sends nothing when nothing changed', async () => {
    const { persistence, writes, leave } = setUp([[200, ENABLED]])
    await persistence.load()
    leave()
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    leave()
    expect(writes()).toHaveLength(1)
  })

  it('does not touch a request that carries the newest state', async () => {
    const { persistence, writes, leave } = setUp([[200, ENABLED], 'silent'])
    await persistence.load()
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    leave()
    expect(writes()).toHaveLength(1)
    expect(writes()[0].aborted).toBe(false)
    writes()[0].answer(200)
    await settle(LONG)
    expect(persistence.reason).toBeNull()
  })

  it('sends a state again that was stored before a request was given up', async () => {
    const { persistence, sent, leave } = setUp([[200, ENABLED], 200, 'silent', 200])
    await persistence.load()
    for (const mode of ['hazards', 'hydrology']) {
      persistence.save(snapshot(mode))
      await settle(DELAY)
    }
    persistence.save(snapshot('hazards'))
    leave()
    // The server may have written the one that was given up.
    expect(sent()).toEqual(['hazards', 'hydrology', 'hazards'])
  })

  it('gives up an older request for the newest state', async () => {
    const { persistence, writes, sent, leave } = setUp([[200, ENABLED], 'silent', 'silent'])
    await persistence.load()
    const told = vi.fn()
    persistence.subscribe(told)
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    persistence.save(snapshot('hydrology'))
    leave()
    expect(sent()).toEqual(['hazards', 'hydrology'])
    expect(writes()[0].aborted).toBe(true)
    expect(writes()[1].aborted).toBe(false)
    writes()[1].answer(200)
    await settle(LONG)
    expect(persistence.reason).toBeNull()
    expect(told).not.toHaveBeenCalled() // what is given up is no failure
    expect(writes()).toHaveLength(2)
  })

  it('leaves what is stored alone when it was never read', async () => {
    const { persistence, requests, storage, leave } = setUp(['silent'], { storage: memory(kept({ mode: 'hydrology' })) })
    persistence.load()
    persistence.save(snapshot('hazards'))
    leave()
    await settle()
    expect(requests.map(({ method }) => method)).toEqual(['GET'])
    expect(storedMode(storage)).toBe('hydrology')
  })

  it('does not ask a browser to keep more alive than it allows', async () => {
    const { persistence, writes } = setUp([[200, ENABLED]])
    await persistence.load()
    // The limit counts bytes; this letter has two.
    persistence.save(snapshot('hazards', { views: ['ñ'.repeat(31 * 1024)] }))
    await settle(DELAY)
    expect(writes()[0].init.keepalive).toBe(false)
  })
})

describe('no room', () => {
  it('does not send more than the server takes', async () => {
    const { persistence, writes } = setUp([[200, ENABLED]])
    await persistence.load()
    persistence.save(snapshot('hazards', { views: ['ñ'.repeat(128 * 1024)] }))
    await settle(DELAY)
    expect(writes()).toHaveLength(0)
    expect(statusOf(persistence)).toEqual({ kind: 'file', canWrite: true, reason: 'too_large' })
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    expect(writes()).toHaveLength(1)
    expect(persistence.reason).toBeNull()
  })

  it('sends as much as the server takes, to the last byte', async () => {
    const written = JSON.stringify({ contract_version: CONTRACT_VERSION, preferences: persistedState(snapshot('')) })
    const room = 256 * 1024 - new TextEncoder().encode(written).length
    for (const [letters, reason, count] of [[room, null, 1], [room + 1, 'too_large', 0]]) {
      const { persistence, writes } = setUp([[200, ENABLED]])
      await persistence.load()
      persistence.save(snapshot('x'.repeat(letters)))
      await settle(DELAY)
      expect(persistence.reason).toBe(reason)
      expect(writes()).toHaveLength(count)
    }
  })

  it('says that this browser keeps nothing', async () => {
    const full = setUp([[200, DISABLED]], { storage: memory({}, { full: true }) })
    await full.persistence.load()
    full.persistence.save(snapshot('hazards'))
    await settle(DELAY)
    expect(statusOf(full.persistence)).toEqual({ kind: 'browser', canWrite: true, reason: 'storage_unavailable' })

    const none = setUp([[200, DISABLED]], { storage: null })
    expect(await none.persistence.load()).toBeNull()
    expect(statusOf(none.persistence)).toEqual({ kind: 'browser', canWrite: false, reason: 'storage_unavailable' })

    const refuses = () => { throw new DOMException('no', 'SecurityError') }
    const closed = setUp([[200, DISABLED]], { storage: { getItem: refuses, setItem: refuses } })
    expect(await closed.persistence.load()).toBeNull()
    closed.persistence.save(snapshot('hazards'))
    await settle(DELAY)
    expect(closed.persistence.reason).toBe('storage_unavailable')
  })
})

describe('the status', () => {
  it('names a Guest at once, and nothing else before the server has answered', () => {
    expect(statusOf(setUp([]).persistence)).toEqual({ kind: 'browser', canWrite: true, reason: null })
    expect(statusOf(setUp([], { session: GUEST }).persistence)).toEqual({ kind: 'browser', canWrite: false, reason: 'guest' })
  })

  it('stays the same object, and nobody is told, while everything is saved', async () => {
    const { persistence, writes } = setUp([[200, ENABLED]])
    await persistence.load()
    const told = vi.fn()
    persistence.subscribe(told)
    const before = persistence.getStatus()
    for (const mode of ['hazards', 'hydrology']) {
      persistence.save(snapshot(mode))
      await settle(DELAY)
    }
    expect(writes()).toHaveLength(2)
    expect(persistence.getStatus()).toBe(before)
    expect(told).not.toHaveBeenCalled()
  })

  it('is one object until it changes, and every change is told', async () => {
    const { persistence } = setUp([[200, ENABLED], 'dead'])
    const heard = []
    const stop = persistence.subscribe(() => heard.push(persistence.getStatus().reason ?? persistence.kind))
    const before = persistence.getStatus()
    expect(persistence.getStatus()).toBe(before)
    await persistence.load()
    expect(persistence.getStatus()).not.toBe(before)
    persistence.save(snapshot('hazards'))
    await settle(DELAY)
    expect(heard).toEqual(['file', 'network'])
    stop()
    persistence.save(snapshot('hydrology'))
    await settle(DELAY)
    expect(heard).toHaveLength(2)
    expect(() => { persistence.getStatus().reason = 'x' }).toThrow(TypeError)
  })

  it('knows its reasons', () => {
    expect(REASONS).toEqual([
      'guest', 'key_required', 'refused', 'network', 'server_error', 'too_large', 'rejected', 'load_failed', 'no_user_workspace',
      'stored_file_unusable', 'storage_unavailable',
    ])
  })

  it('ends with a last write', async () => {
    const { persistence, sent, leave } = setUp([[200, ENABLED]])
    await persistence.load()
    persistence.save(snapshot('hazards'))
    persistence.destroy()
    expect(sent()).toEqual(['hazards'])
    persistence.save(snapshot('hydrology'))
    leave()
    expect(sent()).toEqual(['hazards'])
  })

  it('tells nobody after the end', async () => {
    const { persistence } = setUp([[200, ENABLED], 500])
    await persistence.load()
    const told = vi.fn()
    persistence.subscribe(told)
    persistence.save(snapshot('hazards'))
    persistence.destroy()
    await settle()
    expect(persistence.reason).toBe('server_error')
    expect(told).not.toHaveBeenCalled()
  })
})

describe('without options', () => {
  it('uses the page it runs in', async () => {
    const fetchSpy = vi.fn(async () => ({ ok: true, status: 200, json: async () => DISABLED }))
    vi.stubGlobal('fetch', fetchSpy)
    vi.stubGlobal('__PRII_SESSION__', { mode: 'operator' })
    window.localStorage.clear()
    const persistence = createPersistence()
    try {
      expect(await persistence.load()).toBeNull()
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      persistence.save(snapshot('hazards'))
      window.dispatchEvent(new Event('pagehide'))
      expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)).preferences.mode).toBe('hazards')
    } finally {
      persistence.destroy()
      window.localStorage.clear()
      vi.unstubAllGlobals()
    }
  })

  it('sees the Guest that the launcher wrote into the page', () => {
    vi.stubGlobal('__PRII_SESSION__', { mode: 'guest' })
    const persistence = createPersistence()
    expect(persistence.reason).toBe('guest')
    persistence.destroy()
    vi.unstubAllGlobals()
  })
})

// ── Opening the page ──

const CAMERA = { center: [-66.4, 18.2], zoom: 9, bearing: 0, pitch: 0 }

function open(answers, { search, hash, ...options } = {}) {
  const parts = setUp(answers, options)
  const store = createWorkspaceStore({ registry: FIXTURE })
  const { view } = readLink({ search, hash }, FIXTURE)
  const connection = connectPersistence(store, parts.persistence, { view })
  let ready = false
  connection.ready.then(() => { ready = true })
  return { ...parts, store, state: store.getState, ...connection, isReady: () => ready }
}

const SAVED = { mode: 'hydrology', favourites: ['wells', 'gone'], overrides: { hydrology: { layers: { wells: { opacity: 0.9 } } }, overview: { layers: { barrios: { visible: true } } } } }

describe('opening the page', () => {
  it('shows what was stored and saves nothing', async () => {
    const { state, loaded, isReady, writes, store, leave } = open([[200, { ...ENABLED, preferences: SAVED }]])
    expect(await loaded).toEqual(['favourites.gone'])
    await settle()
    expect(isReady()).toBe(true)
    expect(state()).toMatchObject({ mode: 'hydrology', favourites: ['wells'] })
    // The map mounts and reports where it looks.
    store.quietly(() => store.actions.setCamera(CAMERA))
    store.actions.setStatus('wells', 'ready')
    store.actions.select({ layerId: 'wells', featureId: 'W-1' })
    await settle(LONG)
    leave()
    expect(writes()).toHaveLength(0)
  })

  it('saves nothing for a link either, and shows it on top of what was stored', async () => {
    const { state, store, loaded, writes, leave } = open([[200, { ...ENABLED, preferences: SAVED }]], {
      search: `?view=v1.${encodeURIComponent('map=12/18.1/-66.1/0/0&layers=municipios:0.5&mode=overview')}`,
    })
    await loaded
    expect(state()).toMatchObject({ mode: 'overview', favourites: ['wells'], camera: { zoom: 12 } })
    expect(store.select.layers(state()).filter(({ visible }) => visible).map(({ id }) => id)).toEqual(['municipios'])
    expect(state().overrides.hydrology.layers.wells.opacity).toBe(0.9)
    await settle(LONG)
    leave()
    expect(writes()).toHaveLength(0)
  })

  it('saves the first change of a person, with everything that was stored', async () => {
    const { store, loaded, writes } = open([[200, { ...ENABLED, preferences: SAVED }]])
    await loaded
    store.actions.toggleFavourite('barrios')
    store.actions.setStatus('wells', 'ready')
    await settle(DELAY)
    expect(writes()).toHaveLength(1)
    expect(writes()[0].body.preferences).toMatchObject({ mode: 'hydrology', favourites: ['wells', 'barrios'] })
  })

  it('waits 1.5 s at most, and takes a later answer as long as nobody has changed anything', async () => {
    const { state, isReady, requests, writes } = open(['silent'])
    await settle(1499)
    expect(isReady()).toBe(false)
    await settle(1)
    expect(isReady()).toBe(true)
    expect(state().mode).toBe('overview')
    requests[0].answer([200, { ...ENABLED, preferences: SAVED }])
    await settle()
    expect(state()).toMatchObject({ mode: 'hydrology', favourites: ['wells'] })
    await settle(LONG)
    expect(writes()).toHaveLength(0)
  })

  it('keeps the screen of a person who was faster, and what was stored as well', async () => {
    const { store, state, requests, writes, loaded } = open(['silent'])
    await settle(2000)
    store.actions.setLayerVisible('barrios', true)
    store.actions.setLayerVisible('wells', true)
    store.actions.toggleFavourite('municipios')
    const { overview } = state().overrides
    await settle(2000)
    expect(writes()).toHaveLength(0) // not before what is stored has been read
    requests[0].answer([200, { ...ENABLED, preferences: SAVED }])
    expect(await loaded).toEqual(['favourites.gone'])
    await settle(DELAY)
    expect(state().mode).toBe('overview')
    expect(state().overrides).toEqual({ overview, hydrology: SAVED.overrides.hydrology })
    expect(writes()).toHaveLength(1)
    // The mode was never theirs to choose, so the one they had stays stored. Of the mode on the screen both are.
    expect(writes()[0].body.preferences).toMatchObject({
      mode: 'hydrology', favourites: ['wells', 'municipios'], overrides: { hydrology: SAVED.overrides.hydrology, overview },
    })
  })

  it('keeps the picture of a link when the answer comes late', async () => {
    const { store, state, requests, writes } = open(['silent'], { hash: '#map=12/18.1/-66.1/0/0&layers=barrios:0.5' })
    await settle(1500)
    expect(state().camera.zoom).toBe(12)
    const { overview } = state().overrides
    requests[0].answer([200, { ...ENABLED, preferences: SAVED }])
    await settle()
    expect(state()).toMatchObject({ mode: 'overview', camera: { zoom: 12 }, favourites: ['wells'] })
    expect(state().overrides.overview).toEqual(overview)
    expect(store.getRevision()).toBe(0)
    await settle(LONG)
    expect(writes()).toHaveLength(0)
  })

  it('puts a link on top of a late answer too, so that the page ends as if it had come in time', async () => {
    const stored = { ...SAVED, camera: CAMERA, docks: { left: { open: 'layers', size: 400 } } }
    const address = { search: '?mode=hazards' }
    const late = open(['silent'], address)
    await settle(1500)
    expect(late.state()).toMatchObject({ mode: 'hazards', camera: null })
    late.requests[0].answer([200, { ...ENABLED, preferences: stored }])
    const inTime = open([[200, { ...ENABLED, preferences: stored }]], address)
    await settle()
    expect(late.state()).toMatchObject({ mode: 'hazards', camera: CAMERA, docks: { left: { open: 'layers', size: 400 } } })
    expect(late.state()).toEqual(inTime.state())
    await settle(LONG)
    expect(late.writes()).toHaveLength(0)
  })

  it('shows a link once, so that a late answer does not undo what a person did since', async () => {
    const { store, state, requests } = open(['silent'], { hash: '#map=12/18.1/-66.1/0/0&layers=barrios:0.5' })
    await settle(1500)
    store.actions.setLayerVisible('barrios', false)
    store.actions.setLayerVisible('wells', true)
    store.actions.setCamera(CAMERA)
    const picture = store.select.layers(state())
    requests[0].answer([200, { ...ENABLED, preferences: SAVED }])
    await settle()
    expect(state().favourites).toEqual(['wells']) // the answer has arrived
    expect(store.select.layers(state())).toEqual(picture)
    expect(state().camera).toEqual(CAMERA)
  })

  describe('and going on in it', () => {
    const OWN = {
      version: 1,
      mode: 'hydrology',
      overrides: {
        overview: { layers: { barrios: { visible: true, opacity: 0.4 }, municipios: { visible: false } }, basemap: 'satellite' },
        hydrology: { layers: { wells: { opacity: 0.9 } } },
      },
      filters: { area: { type: 'municipio', id: 'Ponce', name: 'Ponce' } },
      time: { hazard: { from: '2026-01-01', to: null }, density: { from: '2024-01-01', to: '2024-12-31' }, rainfall: null },
      camera: { center: [-67, 18.1], zoom: 11, bearing: 0, pitch: 0 },
      favourites: ['wells'],
      views: [{ id: 'view-1', name: 'Mine', savedAt: '2026-12-01T00:00:00.000Z', mode: 'overview', layers: { wells: { visible: true } } }],
    }
    const LINK = { search: `?view=v1.${encodeURIComponent('map=12/18.4/-66.1/0/0&layers=municipios:0.5&mode=overview')}` }
    /** What a person finds when they open the page the next time. */
    async function openedAgain({ file, fetchImpl }) {
      const next = open([], { fetchImpl })
      await next.loaded
      expect(persistedState(next.state())).toMatchObject(file.preferences)
      return next.state()
    }

    it('keeps the arrangement of a person who follows a link and moves the map there', async () => {
      const page = open([[200, { ...ENABLED, preferences: OWN }]], LINK)
      await page.loaded
      page.store.actions.setCamera({ ...page.state().camera, zoom: 13 })
      await settle(DELAY)
      expect(page.writes()).toHaveLength(1)
      const again = await openedAgain(page)
      expect(again).toMatchObject({ ...OWN, camera: { center: [-66.1, 18.4], zoom: 13 } })
      expect(again.overrides).toEqual(OWN.overrides)
    })

    it('keeps all of it when the answer came after the first click', async () => {
      const page = open(['silent'])
      await settle(2000)
      page.store.actions.setLayerVisible('wells', true)
      page.requests[0].answer([200, { ...ENABLED, preferences: OWN }])
      await settle(DELAY)
      expect(page.state()).toMatchObject({ mode: 'overview', filters: { area: null } }) // nothing jumps under the pointer
      const again = await openedAgain(page)
      const { overview } = OWN.overrides
      expect(again).toMatchObject({ ...OWN, overrides: { ...OWN.overrides, overview: { ...overview, layers: { ...overview.layers, wells: { visible: true } } } } })
    })

    it('keeps what was done in every window', async () => {
      const one = open([[200, { ...ENABLED, preferences: OWN }]])
      const other = open([], { fetchImpl: one.fetchImpl })
      await settle()
      one.store.actions.setMode('hazards')
      one.store.actions.saveView('From one')
      await settle(DELAY)
      other.store.actions.toggleFavourite('barrios')
      other.store.actions.saveView('From the other')
      await settle(DELAY)
      one.store.actions.setAreaFilter(null)
      await settle(20)
      one.leave()
      await settle()
      const again = await openedAgain(one)
      expect(again).toMatchObject({ mode: 'hazards', filters: { area: null }, favourites: ['wells', 'barrios'], overrides: OWN.overrides })
      expect(again.views.map(({ name }) => name)).toEqual(['Mine', 'From one', 'From the other'])
      expect(other.state()).toMatchObject({ mode: 'hydrology' }) // the other window goes on as it was
    })
  })

  it('keeps the views that two windows save at the same moment, and shows them in the window that had to look twice', async () => {
    const OWN = { version: 1, mode: 'hydrology', views: [{ id: 'view-1', name: 'Mine', savedAt: '2026-12-01T00:00:00.000Z', mode: 'overview', layers: {} }] }
    const START = [200, { ...ENABLED, preferences: OWN }]
    const one = open([START])
    const other = open([], { fetchImpl: one.fetchImpl })
    await settle()
    one.laterReads.push(null, null, 'silent', 'silent')
    one.store.actions.saveView('From one')
    other.store.actions.saveView('From the other')
    await settle(DELAY)
    for (const look of one.requests.slice(-2)) look.answer(START)
    await settle()

    const names = (state) => state.views.map(({ name }) => name).sort()
    expect(one.writes().map(({ body }) => body.based_on)).toEqual([null, null, 'save 1'])
    expect(names(one.file.preferences)).toEqual(['From one', 'From the other', 'Mine'])
    expect(names(other.state())).toEqual(['From one', 'From the other', 'Mine'])
    // The other window learns of it with its next change.
    one.store.actions.setMode('hazards')
    await settle(DELAY)
    expect(names(one.state())).toEqual(['From one', 'From the other', 'Mine'])
    expect(names(one.file.preferences)).toEqual(['From one', 'From the other', 'Mine'])
    expect(one.file.preferences.mode).toBe('hazards')
  })

  it('leaves the start as it is when nothing is stored', async () => {
    const store = createWorkspaceStore({ registry: FIXTURE, initial: { mode: 'hydrology' } })
    const before = store.getState()
    expect(await connectPersistence(store, setUp([[200, ENABLED]]).persistence).loaded).toEqual([])
    expect(store.getState()).toBe(before)
  })

  it('goes on when nothing can be loaded', async () => {
    const { store, state, storage, isReady, persistence } = open(['dead'])
    await settle()
    expect(isReady()).toBe(true)
    expect(state().mode).toBe('overview')
    store.actions.setMode('hazards')
    await settle(DELAY)
    expect(storedMode(storage)).toBe('hazards')
    expect(persistence.reason).toBe('load_failed')
  })

  it('keeps the changes of a Guest until the page is closed', async () => {
    const { store, state, writes, storage } = open([[200, { ...ENABLED, preferences: SAVED }]], { session: GUEST })
    await settle()
    store.actions.setMode('hazards')
    await settle(LONG)
    expect(state()).toMatchObject({ mode: 'hazards', favourites: ['wells'] })
    expect(writes()).toHaveLength(0)
    expect(storage.values.size).toBe(0)
  })

  it('stops following the store when it is told to', async () => {
    const { store, loaded, writes, disconnect } = open([[200, ENABLED]])
    await loaded
    disconnect()
    store.actions.setMode('hazards')
    await settle(LONG)
    expect(writes()).toHaveLength(0)
  })
})
