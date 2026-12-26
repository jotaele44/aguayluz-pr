// @vitest-environment node
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { REPO, isFolder } from './build.mjs'
import { MEASURES } from './measures.mjs'
import { changedFiles, hashFiles, main, newOrDifferent, orderOf, parseOptions, takeTurn } from './run.mjs'

const RUN = fileURLToPath(new URL('run.mjs', import.meta.url))

// The two drivers are the same as long as both builds have the same controls. Here they
// differ, so that a mix-up of the two would be seen.
vi.mock('./drivers/candidate.mjs', () => ({ default: { name: 'new interface', routes: {}, measures: { time_step: {} } } }))

describe('parseOptions', () => {
  it('compares this checkout with main over ten rounds by default', () => {
    const options = parseOptions([])
    expect(options).toMatchObject({ base: 'origin/main', rounds: 10, measures: MEASURES, data: undefined })
    expect(isFolder(options.candidate) && path.resolve(options.candidate)).toBe(REPO)
  })

  it('takes a group, a single measure, or both', () => {
    const ids = (only) => parseOptions(['--only', only]).measures.map(({ id }) => id)
    expect(ids('pan_zoom')).toEqual(['pan_zoom.median', 'pan_zoom.p95'])
    expect(ids('heap, layer_activation.alerts')).toEqual(['layer_activation.alerts', 'heap'])
  })

  it('keeps the common registry-workspace default and admits explicit candidate-only measures', () => {
    const options = parseOptions(['--profile', 'workspace', '--only', 'cold_start,pan_zoom'])
    expect(options.profile).toBe('workspace')
    expect(options.measures.map(({ id }) => id)).toEqual(['cold_start', 'pan_zoom.median', 'pan_zoom.p95'])
    expect(parseOptions(['--profile', 'workspace', '--only', 'mode_switch,time_step,panel_resize']).measures.map(({ id }) => id)).toEqual(['mode_switch', 'time_step', 'panel_resize'])
    expect(parseOptions(['--profile', 'workspace']).measures.some(({ candidateOnly }) => candidateOnly)).toBe(false)
    expect(() => parseOptions(['--profile', 'workspace', '--only', 'selection'])).toThrow('no driver')
  })

  it('refuses what it does not know', () => {
    expect(() => parseOptions(['--only', 'heap,speed'])).toThrow('unknown measure: speed.')
    expect(() => parseOptions(['--runs', '0'])).toThrow('--runs needs a whole number above 0, not "0"')
    expect(() => parseOptions(['--run', '3'])).toThrow()
  })
})

describe('orderOf', () => {
  it('swaps the order from round to round', () => {
    expect([1, 2, 3].map((round) => orderOf(round).join())).toEqual(['base,candidate', 'candidate,base', 'base,candidate'])
  })
})

describe('hashFiles', () => {
  let folder
  afterEach(() => rm(folder, { recursive: true, force: true }))

  it('covers names and contents of all files, and finds what changed', async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), 'perf-data-'))
    await mkdir(path.join(folder, 'geo'))
    await writeFile(path.join(folder, 'geo/a.json'), '1')
    await writeFile(path.join(folder, 'b.json'), '2')
    const before = await hashFiles(folder)
    expect(before.files.map((file) => file.path)).toEqual(['b.json', 'geo/a.json'])
    expect((await hashFiles(folder)).hash).toBe(before.hash)

    await writeFile(path.join(folder, 'geo/a.json'), '3')
    await writeFile(path.join(folder, 'new.json'), '4')
    const now = await hashFiles(folder)
    expect(now.hash).not.toBe(before.hash)
    expect(changedFiles(before, now)).toEqual(['geo/a.json', 'new.json'])

    await rm(path.join(folder, 'b.json'))
    const less = await hashFiles(folder)
    expect(changedFiles(now, less)).toEqual(['b.json (deleted)'])
    expect(newOrDifferent(now, less)).toEqual([])
  })
})

describe('takeTurn', () => {
  const turn = async (scenarios, { wanted = ['filter', 'time_step'], stop } = {}) => {
    const kept = []
    const stage = { warmUp: vi.fn() }
    await takeTurn({ stage, driver: { measures: {} }, scenarios, wanted: new Set(wanted), keep: (sample) => kept.push(sample), stop })
    return { kept, stage }
  }

  it('keeps the samples taken before an error, records the rest as failed, and goes on', async () => {
    const wanted = ['cpu_idle', 'heap', 'renderer_memory', 'filter']
    const { kept } = await turn([
      {
        ids: ['cpu_idle', 'heap', 'renderer_memory'],
        take: async (_, record) => {
          record('cpu_idle', 12)
          throw new Error('\u001b[2mthe page closed\u001b[22m')
        },
      },
      { ids: ['filter'], take: async (_, record) => record('filter', 5, { tiles: 3 }) },
    ], { wanted })
    expect(kept).toEqual([
      { measure: 'cpu_idle', value: 12 },
      { measure: 'heap', error: 'the page closed' },
      { measure: 'renderer_memory', error: 'not reached, because heap failed: the page closed' },
      { measure: 'filter', value: 5, detail: { tiles: 3 } },
    ])
  })

  it('records a value that is not a number, or that never came, as failed', async () => {
    const taking = async (take) => (await turn([{ ids: ['filter'], take }])).kept
    expect(await taking(async (_, record) => record('filter', undefined))).toEqual([{ measure: 'filter', error: 'filter gave undefined instead of a number' }])
    expect(await taking(async () => {})).toEqual([{ measure: 'filter', error: 'its scenario ended without a value for it' }])
  })

  it('does not let an error disappear that came after the last value', async () => {
    const { kept } = await turn([{
      ids: ['heap', 'renderer_memory'],
      take: async (_, record) => {
        record('heap', 90)
        record('renderer_memory', 300)
        // Not everything that is thrown is an Error.
        throw 'the page crashed'
      },
    }], { wanted: ['heap', 'renderer_memory'] })
    expect(kept).toEqual([
      { measure: 'heap', value: 90 },
      { measure: 'renderer_memory', value: 300 },
      { measure: 'heap', error: 'failed after its value was taken: the page crashed' },
      { measure: 'renderer_memory', error: 'failed after its value was taken: the page crashed' },
    ])
  })

  it('begins nothing new once the run is being stopped', async () => {
    const stopping = new AbortController()
    const { kept } = await turn([
      { ids: ['heap'], take: async (_, record) => { stopping.abort(); record('heap', 90) } },
      { ids: ['filter'], take: async (_, record) => record('filter', 5) },
    ], { wanted: ['heap', 'filter'], stop: stopping.signal })
    expect(kept).toEqual([{ measure: 'heap', value: 90 }])
  })

  it('skips what was not asked for and what no driver can reach', async () => {
    const take = vi.fn()
    const { kept, stage } = await turn([{ ids: ['cold_start'], take }, { ids: ['time_step'], take }])
    expect(take).not.toHaveBeenCalled()
    expect(stage.warmUp).not.toHaveBeenCalled()
    expect(kept).toEqual([])
  })

  it('warms the server up for everything but a cold start', async () => {
    const take = async () => {}
    expect((await turn([{ ids: ['cold_start'], cold: true, take }], { wanted: ['cold_start'] })).stage.warmUp).not.toHaveBeenCalled()
    expect((await turn([{ ids: ['filter'], take }])).stage.warmUp).toHaveBeenCalledOnce()
  })
})

// The loop, the drivers, the files and the report are the real ones. Only what builds,
// starts and opens something is replaced, by functions that note when they were called.
describe('a run', () => {
  let root
  let steps
  let homes
  const results = async () => JSON.parse(await readFile(path.join(root, 'out/results.json'), 'utf8'))
  const sideOf = (dir) => path.basename(dir)
  const world = (changes) => ({
    requireDesktopRuntime: async () => {},
    buildTree: async (spec) => ({ dir: path.join(root, spec), spec, kind: 'commit', commit: spec.padEnd(40, '0'), treeId: spec.padEnd(40, '1') }),
    openBrowser: async () => ({
      describe: async () => ({ version: '1', viewport: { width: 1, height: 1 }, webgl: null }),
      close: async () => steps.push('close browser'),
    }),
    prepareHome: async ({ dir, data, home }) => {
      homes.push({ side: sideOf(dir), data })
      const workspace = path.join(home, 'workspace')
      await cp(data, path.join(workspace, 'data'), { recursive: true })
      return { home, workspace }
    },
    createStage: ({ build, asset }) => ({
      build,
      asset,
      pageErrors: {},
      writtenFiles: {},
      warmUp: async () => steps.push(`warm up ${sideOf(build.dir)}`),
      stopServer: async () => steps.push(`stop ${sideOf(build.dir)}`),
    }),
    stopServers: async () => steps.push('stop all servers'),
    scenarios: [{
      ids: ['filter'],
      take: async ({ build, pageErrors, writtenFiles }, record) => {
        steps.push(`measure ${sideOf(build.dir)} with ${build.driver.name}`)
        record('filter', build.dir.endsWith('old') ? 100 : 300)
        if (build.dir.endsWith('old')) return
        pageErrors['uncaught: x'] = 2
        writtenFiles['workspace/map.json'] = 1
      },
    }],
    ...changes,
  })
  const go = (changes, ...options) => main([
    '--base', 'old', '--candidate', 'new', '--work', path.join(root, 'work'), '--out', path.join(root, 'out'), ...options,
  ], world(changes))

  beforeEach(async () => {
    root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'perf-run-')))
    steps = []
    homes = []
    for (const side of ['old', 'new']) {
      await mkdir(path.join(root, side, 'data/geo'), { recursive: true })
      await writeFile(path.join(root, side, 'data/geo/a.json'), side)
      await writeFile(path.join(root, side, 'data/utility_assets.jsonl'), '{"asset_id":"X"}\n{"asset_id":"PWR00008","lat":18.3,"lon":-66.7}\n')
    }
    for (const stream of ['log', 'error']) vi.spyOn(console, stream).mockImplementation(() => {})
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(root, { recursive: true, force: true })
  })

  it('starts each build once unmeasured, then measures them in swapped order, each with its own server', async () => {
    const listeners = process.listenerCount('SIGTERM')
    expect(await go({}, '--runs', '2', '--only', 'filter')).toBe(0)
    const turn = (side, driver) => [`warm up ${side}`, `measure ${side} with ${driver}`, `stop ${side}`]
    const [base, candidate] = [turn('old', 'base'), turn('new', 'new interface')]
    expect(steps).toEqual([
      'warm up old', 'stop old', 'warm up new', 'stop new',
      ...base, ...candidate, ...candidate, ...base,
      'stop all servers', 'close browser',
    ])
    expect(readdirSync(path.join(root, 'work')).filter((name) => name.startsWith('run-'))).toEqual([])
    expect(process.listenerCount('SIGTERM')).toBe(listeners)
  })

  it('writes down for each build what it is and what it gave', async () => {
    await go({}, '--runs', '1', '--only', 'filter')
    const { samples, rows, builds, ...run } = await results()
    expect(samples).toEqual([
      { build: 'base', round: 1, measure: 'filter', value: 100 },
      { build: 'candidate', round: 1, measure: 'filter', value: 300 },
    ])
    expect(rows).toEqual([expect.objectContaining({ id: 'filter', base: expect.objectContaining({ median: 100 }), candidate: expect.objectContaining({ median: 300 }) })])
    expect(builds.base).toMatchObject({ spec: 'old', tree: 'old'.padEnd(40, '1'), driver: 'base', added_data: [], changed_data: [], written_files: {}, page_errors: {} })
    expect(builds.candidate).toMatchObject({
      spec: 'new', tree: 'new'.padEnd(40, '1'), driver: 'new interface', written_files: { 'workspace/map.json': 1 }, page_errors: { 'uncaught: x': 2 },
    })
    expect(run).toMatchObject({ rounds: 1, rounds_done: 1, interrupted: null, finished_at: expect.any(String) })
    const table = await readFile(path.join(root, 'out/results.md'), 'utf8')
    expect(table).toContain('| filter | ms | 1 / 1 | 100 | 100 to 100 | 300 | 300 to 300 | +200 % | insufficient |')
    expect(table.split('\n').filter((line) => line.startsWith('- Warning'))).toEqual([
      '- Warning: the server of the candidate wrote files that were put back before the next page: workspace/map.json',
      '- Warning: errors on the pages of the candidate: uncaught: x (2)',
    ])
    expect(console.log).toHaveBeenCalledWith(table)
  })

  it("lets both builds read the base's data, and says which that was", async () => {
    const asset = vi.fn()
    await go({ scenarios: [{ ids: ['filter'], take: async (stage, record) => { asset(stage.asset); record('filter', 1) } }] }, '--runs', '1')
    const data = path.join(root, 'old/data')
    expect(homes).toEqual([{ side: 'old', data }, { side: 'new', data }])
    expect((await results()).data).toEqual({ source: "the base's own", ...await hashFiles(data) })
    expect(asset).toHaveBeenCalledWith({ asset_id: 'PWR00008', lat: 18.3, lon: -66.7 })

    await go({}, '--runs', '1', '--data', path.join(root, 'new/data'))
    expect(homes.slice(2).map((home) => home.data)).toEqual(Array(2).fill(path.join(root, 'new/data')))
    expect((await results()).data.source).toBe('given with --data')
  })

  it('names the files that a build added before the run and changed during it', async () => {
    const { prepareHome } = world()
    await go({
      prepareHome: async (options) => {
        const prepared = await prepareHome(options)
        if (options.dir.endsWith('new')) await writeFile(path.join(prepared.workspace, 'data/geo/new.json'), '1')
        return prepared
      },
      scenarios: [{
        ids: ['filter'],
        take: async ({ build }, record) => {
          record('filter', 1)
          if (build.dir.endsWith('old')) return
          await writeFile(path.join(build.home, 'workspace/data/geo/a.json'), 'other')
          await rm(path.join(build.home, 'workspace/data/utility_assets.jsonl'), { force: true })
        },
      }],
    }, '--runs', '2')
    const { base, candidate } = (await results()).builds
    expect(base).toMatchObject({ added_data: [], changed_data: [] })
    expect(candidate).toMatchObject({ added_data: ['geo/new.json'], changed_data: ['geo/a.json', 'utility_assets.jsonl (deleted)'] })
  })

  it('keeps a failed run in the results and in the exit status', async () => {
    const status = await go({
      scenarios: [{ ids: ['filter'], take: async ({ build }, record) => { record('filter', build.dir.endsWith('old') ? 1 : NaN) } }],
    }, '--runs', '1', '--only', 'filter')
    expect(status).toBe(1)
    const { samples, rows } = await results()
    expect(samples[1]).toEqual({ build: 'candidate', round: 1, measure: 'filter', error: 'filter gave NaN instead of a number' })
    expect(rows[0].verdict).toBe('error')
  })

  it('shows the first line of what went wrong, and keeps all of it', async () => {
    const message = 'page.goto: no answer\nCall log:\n  - navigating'
    await go({ scenarios: [{ ids: ['filter'], take: async () => { throw new Error(message) } }] }, '--runs', '1', '--only', 'filter')
    const shown = console.error.mock.calls.flat().filter((text) => text.includes('failed'))
    expect(shown).toEqual(Array(2).fill(expect.stringMatching(/^\d\d:\d\d:\d\d {3}filter failed: page\.goto: no answer$/)))
    expect((await results()).samples.map(({ error }) => error)).toEqual([message, message])
  })

  it('measures what only the new interface has, and only there', async () => {
    const take = vi.fn(async (_, record) => record('time_step', 80))
    await go({ scenarios: [{ ids: ['time_step'], take }] }, '--runs', '1', '--only', 'time_step,mode_switch')
    const { samples, rows } = await results()
    expect(samples).toEqual([{ build: 'candidate', round: 1, measure: 'time_step', value: 80 }])
    expect(rows.map(({ id, reason }) => `${id}: ${reason}`)).toEqual(['mode_switch: no driver yet', 'time_step: no limit has been set'])
  })

  it('has every finished round on the disk while the next one runs', async () => {
    const seen = []
    await go({
      scenarios: [{
        ids: ['filter'],
        take: async (_, record) => {
          if (existsSync(path.join(root, 'out/results.json'))) seen.push(await results())
          record('filter', 1)
        },
      }],
    }, '--runs', '2')
    // Both turns of the second round.
    expect(seen.map(({ rounds_done, samples, finished_at }) => [rounds_done, samples.length, finished_at])).toEqual([[1, 2, null], [1, 2, null]])
    expect(seen[0].builds.base.changed_data).toBeNull()
  })

  it('says what went wrong on the page of a build that does not even start', async () => {
    const createStage = (options) => ({
      ...world().createStage(options),
      pageErrors: { 'logged: a': 1, 'uncaught: x is undefined': 2 },
      warmUp: async () => { throw new Error('clusters is not drawn') },
    })
    await expect(go({ createStage }, '--runs', '1')).rejects.toThrow(/^clusters is not drawn\nerrors on its pages: uncaught: x is undefined \(2\); logged: a \(1\)$/)
  })

  it('leaves nothing behind when it cannot go on', async () => {
    const createStage = (options) => ({ ...world().createStage(options), warmUp: async () => { throw new Error('the server ended') } })
    await expect(go({ createStage }, '--runs', '1')).rejects.toThrow(/^the server ended$/)
    expect(steps).toEqual(['stop all servers', 'close browser'])
    expect(readdirSync(path.join(root, 'work')).filter((name) => name.startsWith('run-'))).toEqual([])

    await writeFile(path.join(root, 'old/data/utility_assets.jsonl'), '{"asset_id":"X"}\n')
    await expect(go({}, '--runs', '1')).rejects.toThrow('the data has no position for PWR00008')
  })
})

describe('the command', () => {
  it('ends with 2 and says why when there is nothing to compare', () => {
    const { status, stderr, stdout } = spawnSync(process.execPath, [RUN, '--runs', '0'], { encoding: 'utf8' })
    expect({ status, stderr, stdout }).toEqual({ status: 2, stderr: '--runs needs a whole number above 0, not "0"\n', stdout: '' })
  }, 30_000)
})

// In a process of its own, because it is ended by a real signal. The second round never
// ends by itself: its page waits until the browser is closed, as a real one would.
describe.skipIf(process.platform === 'win32')('a run that is stopped', () => {
  const PROGRAM = `
import { cp } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { main } from ${JSON.stringify(pathToFileURL(RUN).href)}
const [root, clearsUp] = process.argv.slice(2)
const say = (text) => process.stdout.write(text + '\\n')
let turns = 0
let lose
await main(['--runs', '3', '--only', 'filter,heap', '--work', root + '/work', '--out', root + '/out'], {
  requireDesktopRuntime: async () => {},
  buildTree: async (spec) => ({ dir: root, spec, kind: 'commit', commit: 'c'.repeat(40), treeId: 't'.repeat(40) }),
  openBrowser: async () => ({
    describe: async () => ({ version: '1', viewport: { width: 1, height: 1 }, webgl: null }),
    close: async () => { say('close browser'); lose(new Error('the browser was closed')); await sleep(50) },
  }),
  prepareHome: async ({ data, home }) => { await cp(data, home + '/data', { recursive: true }); return { home, workspace: home } },
  createStage: ({ log }) => ({ log, pageErrors: {}, writtenFiles: {}, warmUp: async () => {}, stopServer: async () => {} }),
  stopServers: async () => { say('stop all servers'); if (clearsUp === 'never') await new Promise(() => {}) },
  scenarios: [
    { ids: ['filter'], take: async (_, record) => record('filter', ++turns) },
    { ids: ['heap'], take: async ({ log }, record) => {
      if (turns < 3) return record('heap', turns)
      say('waiting')
      try {
        await new Promise((_, reject) => { lose = reject; setInterval(() => {}, 1000) })
      } finally {
        log('and its page could not be closed')
      }
    } },
  ],
})
say('main returned')
`
  let root
  let child
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'perf-stop-'))
    await mkdir(path.join(root, 'data'))
    await writeFile(path.join(root, 'data/utility_assets.jsonl'), '{"asset_id":"PWR00008","lat":18.3,"lon":-66.7}\n')
    await writeFile(path.join(root, 'program.mjs'), PROGRAM)
  })
  afterEach(async () => {
    // A run that does not stop must not outlive the test that found it out.
    child?.kill('SIGKILL')
    await rm(root, { recursive: true, force: true })
  })

  // Sends each signal as soon as the program has said the line it is listed under.
  const stopped = async (signals, ...args) => {
    child = spawn(process.execPath, [path.join(root, 'program.mjs'), root, ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
    let errors = ''
    child.stderr.on('data', (chunk) => { errors += chunk })
    const said = []
    createInterface({ input: child.stdout }).on('line', (line) => {
      said.push(line)
      if (signals[line]) child.kill(signals[line])
    })
    const [status, signal] = await new Promise((resolve) => { child.once('close', (...end) => resolve(end)) })
    return { status, signal, said, errors }
  }

  it.each([['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]])('by %s keeps what it has, says so, and clears up', async (name, expected) => {
    const { status, said, errors } = await stopped({ waiting: name })
    expect({ status, said }).toEqual({ status: expected, said: ['waiting', 'stop all servers', 'close browser'] })
    // Nothing about what broke because of the stop.
    expect(errors.split('\n').map((line) => line.slice(9))).toEqual([
      'first start of the base, not measured', 'first start of the candidate, not measured',
      'round 1 of 3: base', 'round 1 of 3: candidate', 'round 2 of 3: candidate',
      `stopped by ${name}; what was taken until then is in ${path.join(root, 'out')}`, '',
    ])
    expect(readdirSync(path.join(root, 'work'))).toEqual([])
    expect(await readFile(path.join(root, 'out/results.md'), 'utf8')).toContain(`the run is not complete: 1 of 3 rounds are done, then it was stopped by ${name}`)

    const run = JSON.parse(await readFile(path.join(root, 'out/results.json'), 'utf8'))
    expect(run).toMatchObject({ interrupted: name, finished_at: null, rounds: 3, rounds_done: 1 })
    expect(run.builds.base.changed_data).toBeNull()
    // The measure that was under way did not fail. It was stopped.
    expect(run.samples.map(({ round, build, measure, value, error }) => [round, build, measure, error ?? value])).toEqual([
      [1, 'base', 'filter', 1], [1, 'base', 'heap', 1],
      [1, 'candidate', 'filter', 2], [1, 'candidate', 'heap', 2],
      [2, 'candidate', 'filter', 3],
    ])
  }, 30_000)

  it('ends at once when it is asked again', async () => {
    const { status, said } = await stopped({ waiting: 'SIGTERM', 'stop all servers': 'SIGINT' }, 'never')
    expect(status).toBe(130)
    expect(said).not.toContain('main returned')
  }, 30_000)
})
