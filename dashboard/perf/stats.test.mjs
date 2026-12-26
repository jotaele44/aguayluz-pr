// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { MIN_SAMPLES, budget, compare, quantile, summarize } from './stats.mjs'

const same = (value, n = MIN_SAMPLES) => Array(n).fill(value)

describe('summarize', () => {
  it('interpolates between ranks and does not depend on the order', () => {
    expect(summarize([4, 1, 3, 2])).toEqual({ n: 4, median: 2.5, q1: 1.75, q3: 3.25, iqr: 1.5, min: 1, max: 4 })
    expect(quantile([10, 20, 30, 40, 50], 0.95)).toBe(48)
    expect(quantile([7], 0.95)).toBe(7)
  })

  it('says how many samples there are when there are none', () => {
    expect(summarize([])).toEqual({ n: 0 })
  })
})

describe('compare', () => {
  const verdict = (...args) => compare(...args).verdict

  it('passes up to 20 % above the base and fails beyond it', () => {
    expect(verdict(same(1000), same(1200))).toBe('pass')
    expect(verdict(same(1000), same(1201))).toBe('fail')
    expect(verdict(same(1000), same(400))).toBe('pass')
    // 20 % above 0.35 is 0.42, whatever the last bit of the product says.
    expect(compare(same(0.35), same(0.42), { allowance: 0 })).toEqual({ verdict: 'pass', reason: 'the median 0.42 is within the limit 0.42' })
  })

  it('never writes that a number is over itself', () => {
    expect(compare(same(1000), same(1201)).reason).toBe('the median 1201 is over the limit 1200')
    expect(compare(same(5472), same(6570)).reason).toBe('the median 6570 is over the limit 6566')
    expect(compare(same(1000), same(1200.004)).reason).toBe('the median 1200.004 is over the limit 1200')
    expect(compare([...same(900, 5), ...same(1100.3, 5)], same(1)).reason).toBe("the base's own runs spread over 200.3, more than the allowed 200")
    expect(compare(same(1000), same(1200)).reason).toBe('the median 1200 is within the limit 1200')
    expect(compare(same(1000), same(1050)).reason).toBe('the median 1050 is within the limit 1200')
  })

  it('allows a short time one display frame instead', () => {
    expect(verdict(same(20), same(37))).toBe('pass')
    expect(verdict(same(20), same(38))).toBe('fail')
  })

  it('gives no frame of allowance to a measure that asks for none', () => {
    // A frame rate cut in half.
    expect(verdict(same(16.7), same(33.3), { allowance: 0 })).toBe('fail')
    expect(verdict(same(17), same(20), { allowance: 0 })).toBe('pass')
    expect(verdict(same(17), same(21), { allowance: 0 })).toBe('fail')
  })

  it('is inconclusive when the base alone spreads by more than the rule allows', () => {
    const noisy = [...same(1000, 5), ...same(1300, 5)]
    expect(compare(noisy, same(1000))).toEqual({
      verdict: 'inconclusive',
      reason: "the base's own runs spread over 300, more than the allowed 230",
    })
    // 25 % of the median, but less than a frame.
    expect(verdict([...same(40, 5), ...same(50, 5)], same(45))).toBe('pass')
    // Exactly what the rule allows.
    expect(verdict([...same(90, 5), ...same(110, 5)], same(100), { allowance: 0 })).toBe('pass')
    expect(verdict([...same(90, 5), ...same(110.1, 5)], same(100), { allowance: 0 })).toBe('inconclusive')
  })

  it('gives no verdict on fewer than ten samples of either build', () => {
    expect(verdict(same(1, 9), same(1))).toBe('insufficient')
    expect(compare(same(1), same(1, 9))).toEqual({
      verdict: 'insufficient',
      reason: 'a verdict needs 10 samples per build, there are 10 and 9',
    })
    expect(verdict([], [])).toBe('insufficient')
  })
})

describe('budget', () => {
  it('judges the median against the limit', () => {
    expect(budget(same(300), 300).verdict).toBe('pass')
    expect(budget(same(301), 300).verdict).toBe('fail')
    expect(budget(same(1000.4), 1000).reason).toBe('the median 1000.4 is over the limit 1000')
  })

  it('does not pass without a limit or without enough samples', () => {
    expect(budget(same(1), null)).toEqual({ verdict: 'insufficient', reason: 'no limit has been set' })
    expect(budget(same(1, 9), 300).verdict).toBe('insufficient')
  })
})
