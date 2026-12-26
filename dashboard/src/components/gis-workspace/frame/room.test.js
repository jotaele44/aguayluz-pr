import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { dockLimits, fitRoom, ROOM } from './room'

const SIDEBAR = 300
const HEIGHT = 680
const NAMES = ['left', 'right', 'bottom']

// Docks as the store keeps them: `docks({ left: 320 })` has the left dock open at 320 px.
const docks = (open = {}) => Object.fromEntries(NAMES.map((side) => [
  side, { open: side in open ? `${side}-panel` : null, size: open[side] ?? ROOM[side].start },
]))
const fit = (width, open, rest = {}) => fitRoom({ width, height: HEIGHT, docks: docks(open), ...rest })
const openDocks = (result) => NAMES.filter((side) => result.docks[side].open)
const freeWidth = (width, { insets }) => width - insets.left - insets.right
const freeHeight = (height, { insets }) => height - insets.top - insets.bottom

describe('the numbers', () => {
  it('are the ones of the design system', () => {
    const css = fs.readFileSync('node_modules/@pr-federation/react/dist/federation.css', 'utf8')
    const token = (name) => 16 * Number(css.match(new RegExp(`--fd-layout-${name}:\\s*([\\d.]+)rem`))[1])
    expect(ROOM.gap).toBe(token('overlay-gap'))
    expect(ROOM.rail).toBe(token('overlay-rail'))
    expect([ROOM.left.start, ROOM.right.start]).toEqual([token('overlay-panel'), token('overlay-panel')])
    expect(SIDEBAR).toBe(token('sidebar-panel') + 0.75 * 16)
  })
})

describe('the room rule from 768 px', () => {
  // Every width a person is likely to have, with the panels of the default size.
  it.each([
    ['768: the navigation panel alone', 768, {}, { sidebar: SIDEBAR }, [], 396],
    ['768: opening the left dock closes the navigation panel', 768, { left: 320 }, { sidebar: SIDEBAR, opening: 'left' }, ['sidebar'], 364],
    ['1024: the navigation panel and the left dock fit', 1024, { left: 320 }, { sidebar: SIDEBAR, opening: 'left' }, [], 320],
    ['1024: opening the right dock closes both', 1024, { left: 320, right: 320 }, { sidebar: SIDEBAR, opening: 'right' }, ['sidebar', 'left'], 608],
    ['1024: opening the left dock closes both', 1024, { left: 320, right: 320 }, { sidebar: SIDEBAR, opening: 'left' }, ['sidebar', 'right'], 620],
    ['1280: a second dock closes the navigation panel only', 1280, { left: 320, right: 320 }, { sidebar: SIDEBAR, opening: 'right' }, ['sidebar'], 532],
    ['1440: everything fits', 1440, { left: 320, right: 320 }, { sidebar: SIDEBAR, opening: 'right' }, [], 392],
  ])('%s', (_what, width, open, rest, close, free) => {
    const result = fit(width, open, rest)
    expect(result.close).toEqual(close)
    expect(freeWidth(width, result)).toBe(free)
    expect(result.sheet).toBeNull()
  })

  it('counts a gap around everything it lays out', () => {
    expect(fit(1440, { left: 320, right: 300, bottom: 260 }, { sidebar: SIDEBAR }).insets).toEqual({
      top: 0,
      left: SIDEBAR + 12 + 48 + 12 + 320 + 12,
      right: 12 + 300 + 12,
      bottom: 12 + 260 + 12,
    })
    expect(fit(1440, {}).insets).toEqual({ top: 0, left: 12 + 48 + 12, right: 0, bottom: 0 })
    expect(fit(1440, {}, { rail: 0 }).insets).toEqual({ top: 0, left: 0, right: 0, bottom: 0 })
  })

  it('closes the docks a person opened last when the navigation panel comes back, and no more than needed', () => {
    const open = { left: 320, right: 320, bottom: 260 }
    const back = { sidebar: SIDEBAR, opening: 'sidebar' }
    expect(fit(1280, open, { ...back, recent: ['right', 'left'] })).toMatchObject({ close: ['right'], docks: { left: { open: 'left-panel' }, bottom: { open: 'bottom-panel' } } })
    expect(fit(1280, open, { ...back, recent: ['bottom', 'left', 'right'] }).close).toEqual(['left'])
    expect(fit(768, open, { ...back, recent: ['right', 'left'] }).close).toEqual(['right', 'left'])
    expect(fit(1440, open, back).close).toEqual([])
  })

  it('treats the newest dock as the one being opened when only the window has changed', () => {
    const open = { left: 320, right: 320 }
    expect(fit(1000, open, { sidebar: SIDEBAR, recent: ['right', 'left'] }).close).toEqual(['sidebar', 'left'])
    expect(fit(1000, open, { sidebar: SIDEBAR, recent: ['left', 'right'] }).close).toEqual(['sidebar', 'right'])
    expect(fit(1000, open, { sidebar: SIDEBAR }).close).toEqual(['sidebar', 'right'])
    expect(fit(1000, { ...open, bottom: 200 }, { opening: 'bottom', recent: ['bottom', 'right', 'left'] }).close).toEqual(['left'])
  })

  it('draws a dock smaller when nothing is left to close, and leaves its stored size alone', () => {
    const stored = docks({ left: 560 })
    const result = fitRoom({ width: 800, height: HEIGHT, docks: stored, opening: 'left' })
    expect(result.close).toEqual([])
    expect(result.docks.left.size).toBe(800 - 300 - 12 - 48 - 12 - 12)
    expect(freeWidth(800, result)).toBe(300)
    expect(stored.left.size).toBe(560)
  })

  it.each([
    // height of <main>, stored size, drawn size, uncovered height
    [680, 260, 260, 396],
    [680, 480, 456, 200],
    [480, 260, 256, 200],
    [300, 260, 126, 150],
    [100, 260, 26, 50],
  ])('at a height of %d px draws a bottom dock of %d px at %d px and leaves %d px', (height, size, drawn, free) => {
    const result = fitRoom({ width: 1280, height, docks: docks({ bottom: size }), opening: 'bottom' })
    expect(result.docks.bottom).toEqual({ open: 'bottom-panel', size: drawn })
    expect(freeHeight(height, result)).toBe(free)
  })

  it('never lets the bottom dock close anything', () => {
    expect(fit(1024, { left: 320, bottom: 480 }, { sidebar: SIDEBAR, opening: 'bottom' }).close).toEqual([])
  })
})

describe('how far a dock can be dragged', () => {
  it.each([
    ['left', 1440, { left: 320, right: 320 }, SIDEBAR, { min: 260, max: 412 }],
    ['left', 2560, { left: 320, right: 320 }, SIDEBAR, { min: 260, max: 560 }],
    ['right', 1280, { left: 320, right: 320 }, 0, { min: 260, max: 552 }],
    ['right', 768, { left: 320, right: 320 }, SIDEBAR, { min: 260, max: 260 }],
    ['left', 1024, {}, SIDEBAR, { min: 260, max: 340 }],
  ])('%s at %d px with %o and the navigation panel at %d', (side, width, open, sidebar, limits) => {
    expect(dockLimits(side, { width, height: HEIGHT, sidebar, docks: docks(open) })).toEqual(limits)
  })

  it('stops exactly where the free map would become too small', () => {
    const room = { width: 1280, height: HEIGHT, docks: docks({ left: 320, right: 320 }) }
    const { max } = dockLimits('right', room)
    const at = (size) => fitRoom({ ...room, docks: docks({ left: 320, right: size }), opening: 'right' })
    expect(freeWidth(1280, at(max))).toBe(300)
    expect(at(max).close).toEqual([])
    expect(at(max + 1).close).toEqual(['left'])
  })

  it('lowers both limits of the bottom dock in a low window', () => {
    expect(dockLimits('bottom', { width: 1280, height: 680, docks: docks() })).toEqual({ min: 160, max: 456 })
    expect(dockLimits('bottom', { width: 1280, height: 1200, docks: docks() })).toEqual({ min: 160, max: 480 })
    expect(dockLimits('bottom', { width: 1280, height: 300, docks: docks() })).toEqual({ min: 126, max: 126 })
    expect(dockLimits('bottom', { width: 1280, height: 20, docks: docks() })).toEqual({ min: 0, max: 0 })
  })
})

describe('a phone', () => {
  it('shows one panel at a time as a sheet above the rail', () => {
    const result = fitRoom({ width: 390, height: 724, docks: docks({ left: 320, right: 320 }), opening: 'right' })
    expect(openDocks(result)).toEqual(['right'])
    expect(result.close).toEqual(['left'])
    expect(result.sheet).toEqual({ dock: 'right', height: Math.floor((724 - 48) * 0.55) })
    expect(result.insets).toEqual({ top: 0, right: 0, bottom: 48 + 371, left: 0 })
  })

  it('leaves half of a low screen to the map', () => {
    const result = fitRoom({ width: 667, height: 255, docks: docks({ bottom: 260 }), opening: 'bottom' })
    expect(result.sheet.height).toBe(103)
    expect(freeHeight(255, result)).toBeGreaterThanOrEqual((255 - 48) / 2)
  })

  it('keeps the newest panel when a wide window becomes a phone', () => {
    const open = { left: 320, right: 320, bottom: 260 }
    expect(fit(767, open, { recent: ['bottom', 'right', 'left'] })).toMatchObject({ close: ['right', 'left'], sheet: { dock: 'bottom' } })
    expect(fit(767, open).sheet.dock).toBe('left')
  })

  it('closes the sheet when the navigation opens, because that covers the screen', () => {
    const result = fit(390, { left: 320 }, { opening: 'sidebar' })
    expect(result).toMatchObject({ close: ['left'], sheet: null, insets: { bottom: 48 } })
  })

  it('has nothing to report with no panel and no rail', () => {
    expect(fit(390, {}, { rail: 0 })).toMatchObject({ close: [], sheet: null, insets: { top: 0, right: 0, bottom: 0, left: 0 } })
  })
})

// The rule itself, for layouts nobody thought of. Seeded, so a failure can be repeated.
describe('for any window, any docks and any order', () => {
  const random = (() => {
    let seed = 20261223
    return () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
  })()
  const between = (low, high) => Math.round(low + random() * (high - low))
  const shuffled = (list) => list.map((item) => [random(), item]).sort((a, b) => a[0] - b[0]).map(([, item]) => item)
  const cases = Array.from({ length: 4000 }, () => {
    const open = Object.fromEntries(shuffled(NAMES).slice(0, between(0, 3)).map((side) => [side, between(-50, 900)]))
    const opening = shuffled([null, 'sidebar', ...Object.keys(open)])[0]
    return {
      width: between(200, 2700), height: between(60, 1500), rail: random() < 0.8 ? 48 : 0,
      sidebar: opening === 'sidebar' || random() < 0.5 ? SIDEBAR : 0,
      docks: docks(open), opening, recent: shuffled(NAMES).slice(0, between(0, 3)),
    }
  })
  const check = (test) => {
    for (const room of cases) {
      const result = fitRoom(room)
      expect(test(room, result), JSON.stringify({ room, result })).toBe(true)
    }
  }

  it('keeps the promised part of the map uncovered', () => {
    check((room, result) => {
      const phone = room.width < ROOM.phone
      const height = phone ? Math.max(0, room.height - room.rail) : room.height
      const uncovered = phone ? freeHeight(height, { insets: { top: 0, bottom: result.sheet?.height ?? 0 } }) : freeHeight(height, result)
      return uncovered >= Math.min(200, height / 2) && (phone || freeWidth(room.width, result) >= 300)
    })
  })

  it('never closes what is being opened, nor what was not open', () => {
    check((room, { close }) => !close.includes(room.opening)
      && close.every((what) => (what === 'sidebar' ? room.sidebar > 0 : room.docks[what].open !== null))
      && new Set(close).size === close.length)
  })

  it('closes nothing that would have fitted', () => {
    // Laid out again by hand: every part with the gap before it, and one gap after the last.
    const taken = (parts) => parts.reduce((sum, part) => sum + part, 0) + (parts.length ? 12 : 0)
    const size = (dock) => 12 + Math.min(560, Math.max(260, dock.size))
    check((room, result) => {
      const last = result.close.at(-1)
      if (!last || room.width < ROOM.phone) return true
      const stays = (what) => what === last || (what === 'sidebar' ? room.sidebar > 0 && !result.close.includes(what) : result.docks[what].open !== null)
      const left = taken([stays('sidebar') && SIDEBAR, room.rail && 12 + room.rail, stays('left') && size(room.docks.left)].filter(Boolean))
      const right = taken([stays('right') && size(room.docks.right)].filter(Boolean))
      return room.width - left - right < 300
    })
  })

  it('has nothing more to do the second time', () => {
    check((room, result) => {
      const again = fitRoom({ ...room, sidebar: result.close.includes('sidebar') ? 0 : room.sidebar, docks: result.docks })
      return again.close.length === 0 && JSON.stringify(again.docks) === JSON.stringify(result.docks) && JSON.stringify(again.insets) === JSON.stringify(result.insets)
    })
  })
})
