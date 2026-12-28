import { describe, expect, it } from 'vitest'
import { BANDS, idAbove, movesTo, stackOrder } from './drawOrder.js'

// What the engine does with one call.
function move(order, { id, before }) {
  const rest = order.filter((other) => other !== id)
  const at = before === undefined ? rest.length : rest.indexOf(before)
  if (at < 0) throw new Error(`nothing to put ${id} below: ${before}`)
  return [...rest.slice(0, at), id, ...rest.slice(at)]
}
const apply = (order, moves) => moves.reduce(move, order)

function permutations(items) {
  if (items.length < 2) return [items]
  return items.flatMap((item, index) => (
    permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest])
  ))
}

// Fewest calls found by trying them all, one more call at a time.
function fewest(from, to) {
  let reached = [from]
  const seen = new Set([from.join()])
  for (let calls = 0; ; calls += 1) {
    if (reached.some((order) => order.join() === to.join())) return calls
    reached = reached.flatMap((order) => order.flatMap((id) => (
      [...order.filter((other) => other !== id), undefined].map((before) => move(order, { id, before }))
    ))).filter((order) => !seen.has(order.join()) && seen.add(order.join()))
  }
}

describe('bands', () => {
  it('run from the basemap up to selection and tools', () => {
    expect(BANDS).toEqual(['basemap', 'context', 'areas', 'lines', 'points', 'labels', 'overlay'])
  })
})

describe('stackOrder', () => {
  it('keeps the draw order inside a band and never mixes bands', () => {
    const parts = [
      { id: 'a-label', band: 'labels' }, { id: 'a-dot', band: 'points' },
      { id: 'b-fill', band: 'areas' }, { id: 'b-label', band: 'labels' },
      { id: 'c-dot', band: 'points' },
    ]
    expect(stackOrder(parts)).toEqual(['b-fill', 'a-dot', 'c-dot', 'a-label', 'b-label'])
  })
})

describe('idAbove', () => {
  const order = ['ground', 'a', 'b', 'c']

  it('is the next one of our layers that is on the map', () => {
    expect(idAbove(order, 'a', ['ground', 'b', 'c', 'tool-line'])).toBe('b')
    expect(idAbove(order, 'a', ['ground', 'c', 'tool-line'])).toBe('c')
  })

  it('is what others have put on top when none of ours lies above', () => {
    expect(idAbove(order, 'c', ['ground', 'a', 'b', 'tool-line', 'tool-points'])).toBe('tool-line')
    expect(idAbove(order, 'a', ['ground', 'tool-line', 'tool-points'])).toBe('tool-line')
  })

  it('is nothing on a map with nothing above', () => {
    expect(idAbove(order, 'c', ['ground', 'a'])).toBeUndefined()
    expect(idAbove(order, 'c', [])).toBeUndefined()
  })
})

describe('movesTo', () => {
  it('asks for nothing when the order is right', () => {
    expect(movesTo(['a', 'b', 'c'], ['a', 'b', 'c'])).toEqual([])
    expect(movesTo([], [])).toEqual([])
  })

  it('moves one layer, not all the others', () => {
    expect(movesTo(['a', 'b', 'c', 'd'], ['d', 'a', 'b', 'c'])).toEqual([{ id: 'd', before: 'a' }])
    expect(movesTo(['a', 'b', 'c', 'd'], ['b', 'c', 'd', 'a'])).toEqual([{ id: 'a', before: undefined }])
    expect(movesTo(['a', 'b', 'c', 'd', 'tool-line'], ['b', 'c', 'd', 'a'])).toEqual([{ id: 'a', before: 'tool-line' }])
  })

  it('reaches every order of five layers with the fewest calls', () => {
    const start = ['a', 'b', 'c', 'd', 'e']
    for (const wanted of permutations(start)) {
      const moves = movesTo(start, wanted)
      expect(apply(start, moves)).toEqual(wanted)
      expect(moves).toHaveLength(fewest(start, wanted))
    }
  })

  it('reaches every order between the ground and the layers of others without moving either', () => {
    const inside = ['a', 'b', 'c', 'd']
    const whole = (ids) => ['ground', ...ids, 'tool-line', 'tool-points']
    for (const wanted of permutations(inside)) {
      const moves = movesTo(whole(inside), ['ground', ...wanted])
      expect(moves.filter(({ id }) => !inside.includes(id))).toEqual([])
      expect(apply(whole(inside), moves)).toEqual(whole(wanted))
    }
  })

  it('skips layers that are not on the map yet', () => {
    const current = ['a', 'b', 'tool-line', 'tool-points']
    const moves = movesTo(current, ['b', 'later', 'a'])
    expect(apply(current, moves)).toEqual(['b', 'a', 'tool-line', 'tool-points'])
    expect(moves).toHaveLength(1)
  })
})
