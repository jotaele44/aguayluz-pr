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

/** A server that answers with a script. A step is a status, `[status, body]`, 'dead', or 'silent' until `answer()`. */
function server(...script) {
  const requests = []
  const steps = [...script]
  const fetchImpl = (url, init = {}) => new Promise((resolve, reject) => {
    const answer = (step) => {
      if (step === 'dead') reject(new TypeError('Failed to fetch'))
      else {
        const [status, body] = Array.isArray(step) ? step : [step, {}]
        const json = async () => {
          if (body === NOT_JSON) throw new SyntaxError('Unexpected token <')
          return body
        }
        resolve({ ok: status >= 200 && status < 300, status, json })
      }
    }
    const request = { url, method: init.method ?? 'GET', init, body: init.body && JSON.parse(init.body), answer, aborted: false }
    init.signal.addEventListener('abort', () => {
      request.aborted = true
      reject(new Error('aborted'))
    })
    requests.push(request)
    const step = steps.length ? steps.shift() : 200
    if (step !== 'silent') answer(step)
  })
  return {
    fetchImpl,
    requests,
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
    for (const answer of [[200, DISABLED], 404, [404, NOT_JSON]]) {
      const storage = memory(kept({ mode: 'hydrology' }))
      const { persistence, requests } = setUp([answer], { storage })
      expect(await persistence.load()).toEqual({ mode: 'hydrology' })
      expect(statusOf(persistence)).toEqual({ kind: 'browser', canWrite: true, reason: null })
      persistence.save(snapshot('hazards'))
      await settle(DELAY)
      expect(storedMode(storage)).toBe('hazards')
      expect(requests).toHaveLength(1)
    }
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
      expect([storedMode(storage), persistence.reason], text).toEqual(['hazards', null])
    }
  })

  it('is not the same as nothing', async () => {
    const { persistence } = setUp([[200, DISABLED]])
    expect(await persistence.load()).toBeNull()
    expect(persistence.reason).toBeNull()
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
    expect(statusOf(persistence)).toEqual({ kind: 'browser', canWrite: true, reason: null })
    expect(storedMode(storage)).toBe('hazards')
    persistence.save(snapshot('hydrology'))
    await settle(DELAY)
    expect(storedMode(storage)).toBe('hydrology')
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
      'guest', 'key_required', 'refused', 'network', 'server_error', 'too_large', 'rejected', 'load_failed', 'stored_file_unusable', 'storage_unavailable',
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
    expect(writes()[0].body.preferences).toMatchObject({ mode: 'overview', favourites: ['wells', 'municipios'], overrides: state().overrides })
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
