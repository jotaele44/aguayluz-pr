import { describe, expect, it } from 'vitest'
import { readSession } from './session.js'

describe('who is at the screen', () => {
  it('reads what the desktop launcher wrote into the page', () => {
    expect(readSession({ __PRII_SESSION__: { mode: 'guest' } })).toEqual({ mode: 'guest', guest: true })
    expect(readSession({ __PRII_SESSION__: { mode: 'operator' } })).toEqual({ mode: 'operator', guest: false })
  })

  it('knows no mode when none is reported, and leaves the decision to the server', () => {
    for (const scope of [{}, undefined, null, { __PRII_SESSION__: null }, { __PRII_SESSION__: { mode: null } }, { __PRII_SESSION__: { mode: 'admin' } }]) {
      expect(readSession(scope)).toEqual({ mode: null, guest: false })
    }
  })

  it('reads the page it runs in by itself', () => {
    globalThis.__PRII_SESSION__ = { mode: 'guest' }
    try {
      expect(readSession().guest).toBe(true)
    } finally {
      delete globalThis.__PRII_SESSION__
    }
  })
})
