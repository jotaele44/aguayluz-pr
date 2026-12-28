// Lays what a person changed in one window over what is stored. The two are often apart: the window shows the view of a
// link, another window has saved in the meantime, or the stored state arrived after the first click. So the state on
// the screen is never written as a whole, only what the person changed in it.
import { sameValue } from './immutable.js'
import { LIMITS, PERSISTED_KEYS } from './sanitize.js'

// Parts in which a person changes one thing and leaves the others, with the parts inside them by name, '*' for any
// name. What is not listed is one thing. So is a filter: one put together from two is one that nobody chose.
const PARTS = {
  overrides: { '*': { layers: { '*': { style: {} } }, order: {} } },
  filters: {},
  time: {},
  panels: {},
  docks: { '*': {} },
  rail: {},
}

// Lists of things a person saved, and how the ids in them begin.
export const SAVED = { customGroups: 'group', presets: 'preset', views: 'view' }

/** What belongs to a person in every window, wherever it was saved. The other parts are how one window is arranged. */
export const SHARED_KEYS = ['favourites', ...Object.keys(SAVED)]

export function freeId(list, prefix) {
  let number = list.length + 1
  while (list.some(({ id }) => id === `${prefix}-${number}`)) number += 1
  return `${prefix}-${number}`
}

function carryParts(target, before, after, parts) {
  if (sameValue(target, before)) return after
  const next = { ...target }
  for (const key of Object.keys({ ...before, ...after })) {
    const [old, wanted] = [before?.[key], after?.[key]]
    if (sameValue(old, wanted)) continue
    const inner = parts[key] ?? parts['*']
    const value = inner ? carryParts(next[key], old, wanted, inner) : wanted
    if (value === undefined || (inner && !Object.keys(value).length)) delete next[key]
    else next[key] = value
  }
  return next
}

function carryIds(target, before, after) {
  if (sameValue(target, before)) return after
  const added = after.filter((id) => !before.includes(id))
  return [...new Set([...target.filter((id) => after.includes(id) || !before.includes(id)), ...added])]
}

function carrySaved(target, before, after, prefix) {
  if (sameValue(target, before)) return after
  const [old, wanted] = [before, after].map((list) => new Map(list.map((entry) => [entry.id, entry])))
  const isChanged = ({ id }) => !sameValue(old.get(id), wanted.get(id))
  const next = target.flatMap((entry) => {
    if (!old.has(entry.id) || !isChanged(entry)) return [entry]
    return wanted.has(entry.id) ? [wanted.get(entry.id)] : []
  })
  for (const entry of after.filter(isChanged)) {
    const there = next.find(({ id }) => id === entry.id)
    // Two windows can give the same id to different things. The one that is stored keeps it.
    if (!there) next.push(entry)
    else if (!sameValue(there, entry)) next.push({ ...entry, id: freeId(next, prefix) })
  }
  return next.slice(0, LIMITS.saved)
}

/**
 * The saved parts of `target`, with the change from `before` to `after` made in them. All three are valid states or
 * their saved parts. What comes out goes through `sanitize`: two changes can fit badly together.
 */
export function carry(target, before, after) {
  const arrangement = (state) => Object.fromEntries(PERSISTED_KEYS.filter((key) => !SHARED_KEYS.includes(key)).map((key) => [key, state[key]]))
  return {
    overrides: {}, // the one part that can end up empty
    ...carryParts(arrangement(target), arrangement(before), arrangement(after), PARTS),
    favourites: carryIds(target.favourites, before.favourites, after.favourites),
    ...Object.fromEntries(Object.entries(SAVED).map(([key, prefix]) => [key, carrySaved(target[key], before[key], after[key], prefix)])),
  }
}
