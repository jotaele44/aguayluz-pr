import { describe, expect, it } from 'vitest'
import { freeze, sameValue, share } from './immutable.js'

describe('share', () => {
  const before = freeze({ a: { list: [1, { x: 1 }] }, b: { y: 2 }, c: null })

  it('returns the old object when nothing differs', () => {
    expect(share(before, structuredClone(before))).toBe(before)
  })

  it('keeps every part that says the same and replaces the others', () => {
    const after = share(before, { a: { list: [1, { x: 1 }] }, b: { y: 3 }, c: null })
    expect(after).toEqual({ a: before.a, b: { y: 3 }, c: null })
    expect(after.a).toBe(before.a)
    expect(after.b).not.toBe(before.b)
  })

  it('sees an added, a removed and a moved entry', () => {
    expect(share({ a: 1 }, { a: 1, b: undefined })).toEqual({ a: 1, b: undefined })
    expect(share({ a: 1, b: 2 }, { a: 1 })).toEqual({ a: 1 })
    expect(share([1, 2], [2, 1])).toEqual([2, 1])
    expect(share([1, 2], [1])).toEqual([1])
  })

  it('does not take a list for a record or nothing for something', () => {
    expect(share([], {})).toEqual({})
    expect(Array.isArray(share({}, []))).toBe(true)
    expect(share(null, {})).toEqual({})
    expect(share({}, null)).toBeNull()
  })

  it('compares by content', () => {
    expect(sameValue({ a: [1] }, { a: [1] })).toBe(true)
    expect(sameValue({ a: [1] }, { a: [2] })).toBe(false)
    expect(sameValue(NaN, NaN)).toBe(true)
  })
})

describe('freeze', () => {
  it('reaches every level', () => {
    const value = freeze({ a: [{ b: 1 }] })
    expect(() => { value.a[0].b = 2 }).toThrow(TypeError)
    expect(() => { value.a.push(1) }).toThrow(TypeError)
  })
})
