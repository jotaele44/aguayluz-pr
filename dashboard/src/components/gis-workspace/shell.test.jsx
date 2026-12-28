import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_INSETS } from './frame/overlayParts'
import {
  getShell, menuIsOpen, NATIVE_CORNER, setHeaderSlot, setShell, subscribeShell, useNativeWindow, useShell,
} from './shell'

const INSETS = { top: 1, right: 2, bottom: 3, left: 4 }

beforeEach(() => setShell({ headerSlot: null, mapOnly: false, insets: NO_INSETS }))
afterEach(() => {
  cleanup()
  delete window.pywebview
  document.body.innerHTML = ''
})

describe('the store', () => {
  it('starts with nothing covered, no header slot and map only off', () => {
    expect(getShell()).toEqual({ headerSlot: null, mapOnly: false, insets: { top: 0, right: 0, bottom: 0, left: 0 } })
  })

  it('tells every listener about a change, until it leaves', () => {
    const [first, second] = [vi.fn(), vi.fn()]
    const leave = subscribeShell(first)
    const stop = subscribeShell(second)
    setShell({ mapOnly: true })
    leave()
    setShell({ mapOnly: false })
    stop()
    setShell({ mapOnly: true })
    expect([first.mock.calls.length, second.mock.calls.length]).toEqual([1, 2])
  })

  it('wakes nobody for the same values, and keeps the identity of equal insets', () => {
    setShell({ insets: INSETS })
    const before = getShell()
    const listener = vi.fn()
    const stop = subscribeShell(listener)
    setShell({ insets: { ...INSETS } })
    setShell({ mapOnly: false })
    expect(getShell()).toBe(before)
    expect(listener).not.toHaveBeenCalled()

    setShell({ insets: { ...INSETS }, mapOnly: true })
    expect(getShell().insets).toBe(before.insets)
    expect(listener).toHaveBeenCalledTimes(1)
    stop()
  })

  it('lets a listener leave while it is being told', () => {
    const later = vi.fn()
    const stopFirst = subscribeShell(() => stopFirst())
    const stopLater = subscribeShell(later)
    setShell({ mapOnly: true })
    expect(later).toHaveBeenCalledTimes(1)
    stopLater()
  })
})

describe('useShell', () => {
  it('draws a component again only when the part it reads changes', () => {
    const drawn = vi.fn()
    function MapOnly() {
      drawn()
      return <output>{String(useShell((shell) => shell.mapOnly))}</output>
    }
    render(<MapOnly />)
    act(() => setShell({ insets: INSETS }))
    expect(drawn).toHaveBeenCalledTimes(1)
    act(() => setShell({ mapOnly: true }))
    expect(screen.getByRole('status')).toHaveTextContent('true')
    expect(drawn).toHaveBeenCalledTimes(2)
  })

  it('holds the header slot only while its element is on the page', () => {
    const { rerender, unmount } = render(<div ref={setHeaderSlot} data-testid="slot" />)
    const slot = screen.getByTestId('slot')
    expect(getShell().headerSlot).toBe(slot)
    rerender(<div ref={setHeaderSlot} data-testid="slot" className="again" />)
    expect(getShell().headerSlot).toBe(slot)
    unmount()
    expect(getShell().headerSlot).toBeNull()
  })
})

it('sees an open menu by its mark', () => {
  expect(menuIsOpen()).toBe(false)
  document.body.innerHTML = '<div data-gw-menu></div>'
  expect(menuIsOpen()).toBe(true)
})

describe('the desktop window', () => {
  function Native() {
    return <output>{String(useNativeWindow())}</output>
  }

  it('is noticed when it announces itself after the page has loaded', () => {
    render(<Native />)
    expect(screen.getByRole('status')).toHaveTextContent('false')
    act(() => {
      window.pywebview = { api: {} }
      window.dispatchEvent(new CustomEvent('pywebviewready'))
    })
    expect(screen.getByRole('status')).toHaveTextContent('true')
  })

  it('keeps a corner as large as its two buttons', () => {
    // Setup: 44 × 44 at right 14, bottom 14. Launch Pad: right 66, about 190 wide (prii-desktop 0.4.0, appserver.py).
    expect(NATIVE_CORNER.width).toBeGreaterThanOrEqual(66 + 190)
    expect(NATIVE_CORNER.height).toBeGreaterThanOrEqual(14 + 44)
  })
})
