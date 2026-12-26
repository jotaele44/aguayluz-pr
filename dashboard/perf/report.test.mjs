// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { MEASURES } from './measures.mjs'
import { judge, toMarkdown } from './report.mjs'

const time = { id: 'filter', unit: 'ms', allowance: 17 }
const runs = (build, values, measure = 'filter', detail) => values.map((value, i) => ({ measure, build, round: i + 1, value, ...(detail && { detail }) }))
const ten = (value) => Array(10).fill(value)
// `count` numbers with a distance of one between them.
const from = (first, count) => Array.from({ length: count }, (_, i) => first + i)

describe('judge', () => {
  it('compares the samples of its own measure', () => {
    const samples = [...runs('base', ten(100)), ...runs('candidate', ten(110)), ...runs('candidate', ten(9999), 'heap')]
    expect(judge(time, samples)).toMatchObject({ id: 'filter', unit: 'ms', base: { n: 10 }, candidate: { n: 10, median: 110 }, verdict: 'pass' })
  })

  it('judges the candidate by the base, by the rule of the measure', () => {
    const verdict = (base, candidate, measure = time) => judge(measure, [...runs('base', ten(base)), ...runs('candidate', ten(candidate))]).verdict
    expect(verdict(100, 130)).toBe('fail')
    expect(verdict(130, 100)).toBe('pass')
    // One display frame is allowed to a time and to nothing else.
    expect(verdict(10, 25)).toBe('pass')
    expect(verdict(10, 25, { id: 'filter', unit: 'MB', allowance: 0 })).toBe('fail')
  })

  it('does not let a build pass on the runs in which it did not break', () => {
    const samples = [...runs('base', ten(100)), ...runs('candidate', ten(100)), { measure: 'filter', build: 'candidate', round: 11, error: 'no map' }]
    expect(judge(time, samples)).toMatchObject({
      verdict: 'error',
      candidate: { n: 10 },
      reason: 'candidate: 1 of 11 runs failed, first with "no map"',
    })
    // A run whose page broke after the value was taken leaves both.
    const broke = { measure: 'filter', build: 'base', round: 3, error: 'the page crashed' }
    expect(judge(time, [...runs('base', ten(100)), broke, ...runs('candidate', ten(100))])).toMatchObject({
      verdict: 'error',
      reason: 'base: 1 of 10 runs failed, first with "the page crashed"',
    })
  })

  it('says that a measure of the new interface has no driver yet', () => {
    const measure = { id: 'time_step', unit: 'ms', candidateOnly: true, limit: null }
    expect(judge(measure, [], { hasDriver: false })).toMatchObject({ verdict: 'not measured', reason: 'no driver yet' })
    expect(judge({ ...measure, limit: 50 }, runs('candidate', ten(40), 'time_step'))).toMatchObject({ verdict: 'pass' })
  })
})

describe('toMarkdown', () => {
  const build = {
    spec: 'main', kind: 'commit', commit: 'a'.repeat(40), tree: 'b'.repeat(40), uncommitted: false,
    added_data: [], changed_data: [], written_files: {}, page_errors: {},
  }
  const results = (rows) => ({
    started_at: '2026-01-01T00:00:00.000Z',
    interrupted: null,
    rounds: 1,
    rounds_done: 1,
    load: { before: [0.5, 0.4, 0.3], after: [1, 1, 1] },
    machine: { cpu: 'CPU', cores: 4, memory_gb: 15.6, platform: 'linux', kernel: '6' },
    browser: { version: '1.2', viewport: { width: 1280, height: 800 }, webgl: { renderer: 'SwiftShader' } },
    data: { source: "the base's own", hash: 'c'.repeat(64), files: [{}] },
    probe: 'd'.repeat(64),
    builds: { base: build, candidate: { ...build, spec: '.', kind: 'folder', uncommitted: true } },
    hosts: { stubbed: { 'tiles.example': 9 }, refused: { 'fonts.example': 2 }, offline: { 'tiles.example': 4 } },
    rows,
  })

  it('has one table row for every measure, also without a single sample', () => {
    const table = toMarkdown(results(MEASURES.map((measure) => judge(measure, [])))).split('\n').filter((line) => line.startsWith('| '))
    expect(table.slice(2).map((line) => line.split(' | ')[0].slice(2))).toEqual(MEASURES.map(({ id }) => id))
  })

  it('puts every number under its own heading', () => {
    const lines = toMarkdown(results([judge(time, [...runs('base', from(96, 10)), ...runs('candidate', from(110, 11))])])).split('\n')
    const [heading, , row] = lines.filter((line) => line.startsWith('| '))
    expect(heading).toBe('| Measure | Unit | n | Base median | Base range | Candidate median | Candidate range | Change | Verdict | Reason |')
    expect(row).toBe('| filter | ms | 10 / 11 | 101 | 98.3 to 103 | 115 | 113 to 118 | +14 % | pass | the median 115 is within the limit 121 |')
  })

  it('keeps a message with pipes and line breaks in its cell', () => {
    const text = toMarkdown(results([judge(time, [{ measure: 'filter', build: 'base', round: 1, error: 'a | b\nc' }])]))
    expect(text).toContain('first with "a \\| b c" |')
  })

  it('names what was measured and what was kept out', () => {
    const text = toMarkdown(results([]))
    expect(text).toContain('Base: `main`, commit aaaaaaaaaaaa, tree bbbbbbbbbbbb\n')
    expect(text).toContain('Candidate: the folder `.`, commit aaaaaaaaaaaa with uncommitted changes, tree bbbbbbbbbbbb\n')
    expect(text).toContain('Outside hosts refused: fonts.example\n')
    const bare = { ...build, spec: '/unpacked', kind: 'folder', commit: null, uncommitted: true }
    expect(toMarkdown({ ...results([]), builds: { base: bare, candidate: build } })).toContain('Base: the folder `/unpacked`, of no known commit, tree bbbbbbbbbbbb\n')
  })

  const warnings = (changes) => toMarkdown({ ...results([]), ...changes }).split('\n').filter((line) => line.startsWith('- Warning'))

  it('warns about what makes the two builds or their data unequal', () => {
    expect(warnings({})).toEqual([])
    const candidate = {
      ...build,
      added_data: ['new.json'],
      changed_data: ['log.jsonl'],
      written_files: { 'workspace/preferences/a.json': 7 },
      page_errors: { 'x is\nundefined': 2, 'GET /summary answered 500': 40, 'logged: a': 1, 'logged: b': 1, 'logged: c': 1 },
    }
    expect(warnings({ builds: { base: build, candidate } })).toEqual([
      '- Warning: the candidate took files the data lacks from its own tree: new.json',
      '- Warning: the server of the candidate changed data files during the run: log.jsonl',
      '- Warning: the server of the candidate wrote files that were put back before the next page: workspace/preferences/a.json',
      '- Warning: errors on the pages of the candidate: GET /summary answered 500 (40); x is undefined (2); logged: a (1); 2 more in results.json',
    ])
  })

  it('warns when the builds did not draw the same, however fast they were', () => {
    const drew = (features, tiles) => [
      judge(time, [...runs('base', ten(50), 'filter', { features: { alerts: 900 } }), ...runs('candidate', ten(50), 'filter', { features })]),
      judge({ ...time, id: 'raster_tiles' }, [...runs('base', ten(50), 'raster_tiles', { tiles: 24 }), ...runs('candidate', ten(50), 'raster_tiles', { tiles })]),
      judge({ ...time, id: 'heap' }, runs('base', ten(50), 'heap')),
    ]
    expect(warnings({ rows: drew({ alerts: 3 }, 12) })).toEqual([
      '- Warning: the two builds did not draw the same number of features or tiles (base / candidate): filter 900 / 3; raster_tiles 24 / 12',
    ])
    // The same features, in layers with other names.
    expect(warnings({ rows: drew({ 'alerts-new': 899, 'alerts-old': 1 }, 24) })).toEqual([])
  })

  it('does not let a run that was cut short look like a finished one', () => {
    const unchecked = { ...build, changed_data: null }
    const cut = { rounds: 10, rounds_done: 3, builds: { base: unchecked, candidate: unchecked } }
    expect(warnings({ ...cut, interrupted: 'SIGINT' })).toEqual([
      '- Warning: the run is not complete: 3 of 10 rounds are done, then it was stopped by SIGINT',
      '- Warning: whether a server changed its data files was not checked, because that comes after the last round',
    ])
    expect(warnings(cut)[0]).toBe('- Warning: the run is not complete: 3 of 10 rounds are done')
    expect(toMarkdown({ ...results([]), ...cut })).toContain('- Rounds: 3 of 10, one run')
  })
})
