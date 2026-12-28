import { describe, expect, it } from 'vitest'
import { carry } from './carry.js'
import { FIXTURE } from './registry.fixture.js'
import { LIMITS, persistedState, sanitize } from './sanitize.js'

const START = sanitize(undefined, FIXTURE).state
const full = (parts) => sanitize({ ...START, ...parts }, FIXTURE).state
const layers = (settings) => ({ overview: { layers: settings } })
const view = (id, name = id) => full({ views: [{ id, name, mode: 'overview', layers: {} }] }).views[0]

/** The parts of the result that differ from `target`. */
function changed(target, before, after) {
  const next = carry(target, before, after)
  return Object.fromEntries(Object.keys(next).filter((key) => JSON.stringify(next[key]) !== JSON.stringify(target[key])).map((key) => [key, next[key]]))
}

describe('what a person changed', () => {
  const stored = full({
    mode: 'hydrology',
    camera: { center: [-66, 18], zoom: 9 },
    filters: { area: { type: 'municipio', id: 'Ponce', name: 'Ponce' } },
    time: { density: { from: '2024-01-01', to: '2024-12-31' } },
    overrides: {
      overview: { layers: { wells: { visible: true, opacity: 0.5, filter: { text: 'pr' }, style: { color: '#ff0000' } } }, order: { points: ['hazard_alerts', 'wells'] }, basemap: 'satellite' },
      hazards: { layers: { barrios: { visible: true } } },
    },
    docks: { left: { open: 'layers', size: 400 } },
    favourites: ['wells', 'barrios'],
    views: [view('view-1', 'Mine')],
  })

  it('is everything when nothing else happened to what is stored', () => {
    expect(carry(START, START, stored)).toEqual(persistedState(stored))
    expect(carry(stored, stored, START)).toEqual(persistedState(START))
  })

  it('is nothing when the window only shows something else, such as the view of a link', () => {
    expect(carry(stored, START, START)).toEqual(persistedState(stored))
  })

  it.each([
    ['the place', { camera: { center: [-67, 18], zoom: 12 } }, ({ camera }) => camera.zoom, 12],
    ['the mode', { mode: 'hazards' }, ({ mode }) => mode, 'hazards'],
    ['one setting of a layer', { overrides: layers({ wells: { opacity: 0.2 } }) }, ({ overrides }) => overrides.overview.layers.wells,
      { visible: true, opacity: 0.2, filter: { text: 'pr' }, style: { color: '#ff0000' } }],
    ['one thing of a style', { overrides: layers({ wells: { style: { size: 2 } } }) }, ({ overrides }) => overrides.overview.layers.wells.style,
      { color: '#ff0000', size: 2 }],
    ['a filter, which is one thing', { overrides: layers({ wells: { filter: { needsReview: true } } }) }, ({ overrides }) => overrides.overview.layers.wells.filter,
      { needsReview: true }],
    ['another layer', { overrides: layers({ barrios: { visible: true } }) }, ({ overrides }) => Object.keys(overrides.overview.layers), ['wells', 'barrios']],
    ['the basemap', { overrides: { overview: { layers: {}, basemap: 'local' } } }, ({ overrides }) => [overrides.overview.basemap, Object.keys(overrides.overview.order)], ['local', ['points']]],
    ['another time', { time: { hazard: { from: '2026-12-01', to: null } } }, ({ time }) => [time.hazard.from, time.density.from], ['2026-12-01', '2024-01-01']],
    ['the size of a dock', { docks: { left: { size: 300 } } }, ({ docks }) => docks.left, { open: 'layers', size: 300 }],
    ['a favourite', { favourites: ['municipios'] }, ({ favourites }) => favourites, ['wells', 'barrios', 'municipios']],
  ])('%s: is laid over the rest, which stays', (_, change, read, wanted) => {
    const after = full(change)
    const [key] = Object.keys(change)
    const result = changed(stored, START, after)
    expect(Object.keys(result)).toEqual([key])
    expect(read(result)).toEqual(wanted)
  })

  it('takes away only what was there', () => {
    const shown = full({ overrides: layers({ wells: { visible: true } }), favourites: ['wells'] })
    const { overrides, favourites } = carry(stored, shown, START)
    expect(overrides.overview.layers.wells).toEqual({ opacity: 0.5, filter: { text: 'pr' }, style: { color: '#ff0000' } })
    expect(overrides.hazards).toEqual(stored.overrides.hazards)
    expect(favourites).toEqual(['barrios'])
    // No empty shell stays behind.
    const last = full({ overrides: layers({ wells: { visible: true } }) })
    expect(carry(full({ ...last, mode: 'hazards' }), last, START).overrides).toEqual({})
  })
})

describe('the things a person saved', () => {
  const list = (...views) => full({ views })
  const names = ({ views }) => views.map(({ id, name }) => `${id} ${name}`)

  it('of two windows are all kept, each with an id of its own', () => {
    const before = list(view('view-1', 'Old'))
    const [here, there] = ['Here', 'There'].map((name) => list(view('view-1', 'Old'), view('view-2', name)))
    expect(names(carry(there, before, here))).toEqual(['view-1 Old', 'view-2 There', 'view-3 Here'])
  })

  it('are not doubled when they were written already, though the answer got lost', () => {
    const here = list(view('view-1', 'Here'))
    expect(names(carry({ ...here, mode: 'hazards' }, START, here))).toEqual(['view-1 Here'])
  })

  it('are renamed and removed where they are', () => {
    const before = list(view('view-1', 'One'), view('view-2', 'Two'), view('view-3', 'Three'))
    const there = list(view('view-1', 'One'), view('view-2', 'Second'), view('view-3', 'Three'), view('view-4', 'New'))
    const here = list(view('view-1', 'First'), view('view-2', 'Two'))
    expect(names(carry(there, before, here))).toEqual(['view-1 First', 'view-2 Second', 'view-4 New'])
  })

  it('stay removed when another window removed them, unless they were changed here since', () => {
    const before = list(view('view-1', 'One'), view('view-2', 'Two'))
    const here = list(view('view-1', 'One'), view('view-2', 'Better'))
    expect(names(carry(START, before, here))).toEqual(['view-2 Better'])
  })

  it('are kept up to the limit', () => {
    const many = list(...Array.from({ length: LIMITS.saved }, (_, number) => view(`old-${number}`)))
    expect(carry(many, START, list(view('view-1'))).views).toHaveLength(LIMITS.saved)
  })
})
