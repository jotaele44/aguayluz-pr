// The room rule: what may be open over the map at the same time. A part of the map always stays
// uncovered, whatever a person opens and however large the panels are. It is pure (sizes in,
// decision out), so every case can be checked without a browser.
//
// All numbers are CSS pixels. `width` and `height` are the box of <main>: the window below the
// header and the summary strip. The rail, panel and gap sizes repeat design-system tokens; the
// test reads both.
export const ROOM = Object.freeze({
  phone: 768,
  gap: 12,
  rail: 48,
  clearWidth: 300,
  clearHeight: 200,
  sheetShare: 0.55,
  step: 16,
  left: Object.freeze({ start: 320, min: 260, max: 560 }),
  right: Object.freeze({ start: 320, min: 260, max: 560 }),
  bottom: Object.freeze({ start: 260, min: 160, max: 480 }),
})

const SIDES = ['left', 'right', 'bottom']
const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const clearHeight = (height) => Math.min(ROOM.clearHeight, height / 2)

// What the store says about the docks, with every size inside its limits.
function readDocks(docks) {
  return Object.fromEntries(SIDES.map((side) => {
    const { start, min, max } = ROOM[side]
    const size = docks?.[side]?.size
    return [side, { open: docks?.[side]?.open ?? null, size: clamp(Number.isFinite(size) ? size : start, min, max) }]
  }))
}

// From the left: navigation panel, rail, left dock, free map, right dock, with a gap between
// each two and around the free map. The bottom dock lies between the two docks.
function coveredEdges({ sidebar, rail, docks }) {
  const { gap } = ROOM
  const dock = ({ open, size }) => (open ? gap + size : 0)
  const edge = (covered) => (covered > 0 ? covered + gap : 0)
  return {
    top: 0,
    right: edge(dock(docks.right)),
    bottom: edge(dock(docks.bottom)),
    left: edge(sidebar + (rail > 0 ? gap + rail : 0) + dock(docks.left)),
  }
}

const missingWidth = (width, now) => {
  const { left, right } = coveredEdges(now)
  return ROOM.clearWidth - (width - left - right)
}

// How far a dock can be dragged now. The free map keeps its size, so a dock stops growing before
// it reaches its own largest size. In a very low window the smallest size gives way as well.
export function dockLimits(side, { width, height, sidebar = 0, rail = ROOM.rail, docks }) {
  const { min, max } = ROOM[side]
  if (side === 'bottom') {
    const room = Math.floor(height - clearHeight(height) - 2 * ROOM.gap)
    const largest = Math.max(0, Math.min(max, room))
    return { min: Math.min(min, largest), max: largest }
  }
  const now = { sidebar, rail, docks: readDocks(docks) }
  now.docks[side] = { open: now.docks[side].open ?? side, size: min }
  return { min, max: clamp(Math.floor(min - missingWidth(width, now)), min, max) }
}

// Decides what has to close and how large the rest is drawn.
//
// sidebar  how far the open navigation panel reaches into the map from the left; 0 when it is closed
// rail     the width of the rail (on a phone the height of its strip); 0 when it is hidden
// docks    { left, right, bottom }, each { open: panel id or null, size }, as the store keeps them
// opening  'left', 'right', 'bottom' or 'sidebar': what a person is opening now; null when only the
//          window changed or a saved state came back
// recent   the docks a person opened, newest first. Without it the left dock counts as the newest.
//
// Returns the docks as they are drawn (their sizes in the store stay as the person set them), the
// names to close in order ('sidebar' or a dock), the sheet of a phone, and the covered edges of <main>.
export function fitRoom({ width, height, sidebar = 0, rail = ROOM.rail, docks, opening = null, recent = [] }) {
  const now = { sidebar, rail, docks: readDocks(docks) }
  const newest = [...recent, ...SIDES].filter((side, i, all) => now.docks[side]?.open && all.indexOf(side) === i)
  if (width < ROOM.phone) return fitPhone({ height, rail, docks: now.docks, opening, newest })

  const close = []
  const shut = (what) => {
    if (what === 'sidebar') now.sidebar = 0
    else now.docks[what].open = null
    close.push(what)
  }
  const sides = newest.filter((side) => side !== 'bottom')
  // What was opened last stays. The navigation panel goes first, because it comes back by itself
  // when the person leaves the map; then the older dock.
  const kept = sides.includes(opening) ? opening : sides[0]
  const order = opening === 'sidebar' ? sides : ['sidebar', ...sides.filter((side) => side !== kept)]
  for (const what of order) {
    if (missingWidth(width, now) <= 0) break
    if (what !== 'sidebar' || now.sidebar > 0) shut(what)
  }
  for (const side of SIDES) {
    if (now.docks[side].open) now.docks[side].size = Math.min(now.docks[side].size, dockLimits(side, { width, height, ...now }).max)
  }
  return { docks: now.docks, close, sheet: null, insets: coveredEdges(now) }
}

// On a phone the rail is a strip along the bottom edge and one panel at a time is a sheet above it.
function fitPhone({ height, rail, docks, opening, newest }) {
  // The navigation covers a phone completely, so opening it closes the sheet.
  const shown = opening === 'sidebar' ? null : newest.includes(opening) ? opening : newest[0] ?? null
  const close = newest.filter((side) => side !== shown)
  for (const side of close) docks[side].open = null
  const free = Math.max(0, height - rail)
  const sheet = shown && { dock: shown, height: Math.floor(Math.min(free * ROOM.sheetShare, free - clearHeight(free))) }
  return { docks, close, sheet, insets: { top: 0, right: 0, bottom: rail + (sheet?.height ?? 0), left: 0 } }
}
