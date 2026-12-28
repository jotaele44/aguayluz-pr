import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useIsMobile } from './use-mobile'

// Stands in for the browser: it answers the query for a width instead of giving a fixed answer.
function stubWindow(width) {
  const lists = []
  const matches = (query) => width <= Number(/max-width: ([\d.]+)px/.exec(query)[1])
  const setWidth = (next) => {
    width = next
    vi.stubGlobal('innerWidth', Math.floor(next))
    for (const mq of lists) {
      if (mq.matches === matches(mq.query)) continue
      mq.matches = matches(mq.query)
      mq.listeners.forEach((listener) => listener({ matches: mq.matches }))
    }
  }
  setWidth(width)
  vi.stubGlobal('matchMedia', (query) => {
    const listeners = new Set()
    const mq = {
      query, listeners, matches: matches(query),
      addEventListener: (_, listener) => listeners.add(listener),
      removeEventListener: (_, listener) => listeners.delete(listener),
    }
    lists.push(mq)
    return mq
  })
  return setWidth
}

describe('useIsMobile', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([[767, true], [767.5, true], [768, false]])('at %spx says %s', (width, mobile) => {
    stubWindow(width)
    expect(renderHook(() => useIsMobile()).result.current).toBe(mobile)
  })

  it('follows the window down to a fractional width and back', () => {
    const setWidth = stubWindow(900)
    const { result } = renderHook(() => useIsMobile())
    act(() => setWidth(767.5))
    expect(result.current).toBe(true)
    act(() => setWidth(768))
    expect(result.current).toBe(false)
  })

  it('notices a change made between the first render and the listener', () => {
    const answers = [false, true]
    vi.stubGlobal('innerWidth', 900)
    vi.stubGlobal('matchMedia', () => ({ matches: answers.shift(), addEventListener() {}, removeEventListener() {} }))
    expect(renderHook(() => useIsMobile()).result.current).toBe(true)
  })
})
