// The pass rule, and the few statistics it needs. Lower is better everywhere.

export const MIN_SAMPLES = 10
const MAX_RATIO = 1.2

// Linear interpolation between the two nearest ranks, as NumPy does by default.
export function quantile(samples, q) {
  const sorted = [...samples].sort((a, b) => a - b)
  const rank = (sorted.length - 1) * q
  const below = Math.floor(rank)
  const above = Math.min(below + 1, sorted.length - 1)
  return sorted[below] + (sorted[above] - sorted[below]) * (rank - below)
}

export const median = (samples) => quantile(samples, 0.5)

export function summarize(samples) {
  if (samples.length === 0) return { n: 0 }
  const [q1, q3] = [quantile(samples, 0.25), quantile(samples, 0.75)]
  return { n: samples.length, median: median(samples), q1, q3, iqr: q3 - q1, min: Math.min(...samples), max: Math.max(...samples) }
}

// The last bit of a product must not decide: 20 % above 0.35 is a little less than 0.42
// to the computer.
const tie = (a, b) => Math.abs(a - b) <= Math.abs(b) * 1e-9
const within = (value, limit) => value < limit || tie(value, limit)

// Three digits are enough to read, unless two different numbers then look the same.
function short(a, b) {
  let digits = 3
  const texts = () => [a, b].map((value) => String(Number(value.toPrecision(digits))))
  while (texts()[0] === texts()[1] && !tie(a, b) && digits < 17) digits += 1
  return texts()
}
const position = (value, limit) => {
  const [is, most] = short(value, limit)
  return `the median ${is} is ${within(value, limit) ? 'within' : 'over'} the limit ${most}`
}
const tooFew = (counts) => `a verdict needs ${MIN_SAMPLES} samples per build, there are ${counts}`

// pass | fail | inconclusive | insufficient. Only `pass` counts as passed.
export function compare(base, candidate, { allowance = 17 } = {}) {
  if (base.length < MIN_SAMPLES || candidate.length < MIN_SAMPLES) {
    return { verdict: 'insufficient', reason: tooFew(`${base.length} and ${candidate.length}`) }
  }
  const before = summarize(base)
  const after = median(candidate)
  const margin = Math.max(before.median * (MAX_RATIO - 1), allowance)
  // The base differs from itself by more than the rule would allow the candidate, so
  // a difference between the two would say nothing about the code.
  if (!within(before.iqr, margin)) {
    const [spread, allowed] = short(before.iqr, margin)
    return { verdict: 'inconclusive', reason: `the base's own runs spread over ${spread}, more than the allowed ${allowed}` }
  }
  const limit = before.median + margin
  return { verdict: within(after, limit) ? 'pass' : 'fail', reason: position(after, limit) }
}

// For measures that have no base to compare with.
export function budget(samples, limit) {
  if (limit === null || limit === undefined) return { verdict: 'insufficient', reason: 'no limit has been set' }
  if (samples.length < MIN_SAMPLES) return { verdict: 'insufficient', reason: tooFew(samples.length) }
  const value = median(samples)
  return { verdict: within(value, limit) ? 'pass' : 'fail', reason: position(value, limit) }
}
