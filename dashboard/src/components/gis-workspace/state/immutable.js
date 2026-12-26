// Plain values that are never changed in place, so that a reader can compare two snapshots with ===.

const isTree = (value) => typeof value === 'object' && value !== null

/**
 * `after`, with every part that says the same as in `before` replaced by the old object. When nothing differs the
 * result is `before` itself.
 */
export function share(before, after) {
  if (Object.is(before, after)) return before
  if (!isTree(before) || !isTree(after) || Array.isArray(before) !== Array.isArray(after)) return after
  const keys = Object.keys(after)
  const merged = Array.isArray(after) ? [] : {}
  let same = keys.length === Object.keys(before).length
  for (const key of keys) {
    const known = Object.hasOwn(before, key)
    merged[key] = known ? share(before[key], after[key]) : after[key]
    if (!known || !Object.is(merged[key], before[key])) same = false
  }
  return same ? before : merged
}

export const sameValue = (a, b) => Object.is(share(a, b), a)

/** Freezes a value and all it holds. What is frozen already is not walked again. */
export function freeze(value) {
  if (!isTree(value) || Object.isFrozen(value)) return value
  Object.values(value).forEach(freeze)
  return Object.freeze(value)
}
