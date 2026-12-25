#!/usr/bin/env node
// Measures two builds of the app against each other, in alternating rounds, and
// writes every raw sample and one table of verdicts. See README.md.

import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, promisify, stripVTControlCharacters } from 'node:util'
import { openBrowser } from './browser.mjs'
import { DEFAULT_WORK, REPO, buildTree } from './build.mjs'
import { privateWorkRoot } from './work-root.mjs'
import baseDriver from './drivers/base.mjs'
import candidateDriver from './drivers/candidate.mjs'
import workspaceDriver, { WORKSPACE_MEASURES, WORKSPACE_CANDIDATE_MEASURES, workspaceCandidateDriver } from './drivers/workspace.mjs'
import { MEASURES, selectMeasures } from './measures.mjs'
import { probeHash } from './probe-plugin.mjs'
import { judge, listed, toMarkdown } from './report.mjs'
import { FIXED_ASSET, SCENARIOS, createStage } from './scenarios.mjs'
import { prepareHome, stopServers } from './serve.mjs'

const RESULTS = path.join(REPO, 'dashboard/perf-results')
const SIDES = ['base', 'candidate']
const DRIVERS = { base: baseDriver, candidate: candidateDriver }
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP']

const USAGE = `usage: node perf/run.mjs [options]
  --base <ref or folder>       default origin/main; a folder starts with / or .
  --candidate <ref or folder>  default this checkout
  --data <folder>              the frozen data both builds read; default the base's own data
  --python <file>              an interpreter that has prii-desktop; default python3
  --runs <n>                   rounds, one run of each build in every round; default 10
  --only <id,id>               take only these measures
  --out <folder>               default dashboard/perf-results/<time>
  --work <folder>              builds and temporary files; default ${DEFAULT_WORK}
  --profile <legacy|workspace>  explicit shared registry-workspace driver`

export function parseOptions(argv) {
  const { values } = parseArgs({
    args: argv,
    options: Object.fromEntries(['base', 'candidate', 'data', 'python', 'runs', 'only', 'out', 'work', 'profile'].map((name) => [name, { type: 'string' }])),
  })
  const rounds = Number(values.runs ?? 10)
  if (!Number.isInteger(rounds) || rounds < 1) throw new Error(`--runs needs a whole number above 0, not "${values.runs}"`)
  const profile = values.profile ?? 'legacy'
  if (!['legacy', 'workspace'].includes(profile)) throw new Error('unknown performance profile: ' + profile)
  const measures = selectMeasures(values.only?.split(',').map((id) => id.trim()).filter(Boolean) ??
    (profile === 'workspace' ? WORKSPACE_MEASURES : undefined))
  if (profile === 'workspace') {
    const unsupported = measures.filter(({ id }) => ![...WORKSPACE_MEASURES, ...WORKSPACE_CANDIDATE_MEASURES].includes(id))
    if (unsupported.length) throw new Error('workspace profile has no driver for: ' + unsupported.map(({ id }) => id).join(', '))
  }
  const folder = (value) => value && path.resolve(value)
  return {
    base: values.base ?? 'origin/main',
    // Relative, because the results name it and are meant to be shown to others.
    candidate: values.candidate ?? (path.relative(process.cwd(), REPO) || '.'),
    data: folder(values.data),
    python: values.python ?? 'python3',
    rounds,
    profile,
    measures,
    out: folder(values.out),
    work: folder(values.work) ?? DEFAULT_WORK,
  }
}

// Whatever drifts over a run (heat, caches, other programs) then falls on both alike.
export const orderOf = (round) => (round % 2 === 1 ? SIDES : [...SIDES].reverse())

export async function hashFiles(folder) {
  const names = (await readdir(folder, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .sort()
  const files = []
  for (const name of names) {
    files.push({ path: name, sha256: createHash('sha256').update(await readFile(path.join(folder, name))).digest('hex') })
  }
  const hash = createHash('sha256').update(files.map((file) => `${file.sha256}  ${file.path}\n`).join('')).digest('hex')
  return { hash, files }
}

// Which files of `now` are new or not as they were in `before`, by name.
export function newOrDifferent(before, now) {
  const known = new Map(before.files.map((file) => [file.path, file.sha256]))
  return now.files.filter((file) => known.get(file.path) !== file.sha256).map((file) => file.path)
}

// The same, and which files are gone.
export function changedFiles(before, now) {
  const left = new Set(now.files.map((file) => file.path))
  return [...newOrDifferent(before, now), ...before.files.filter((file) => !left.has(file.path)).map((file) => `${file.path} (deleted)`)]
}

// One turn of one build: every wanted scenario, each on its own page. A scenario that
// throws leaves a failed sample for every measure it still owed. `stop` is an AbortSignal
// after which nothing new is started.
export async function takeTurn({ stage, driver, scenarios, wanted, keep, stop }) {
  for (const scenario of scenarios) {
    if (stop?.aborted) return
    // A measure of the new interface that no driver knows how to reach yet is left out.
    const ids = scenario.ids.filter((id) => wanted.has(id) && (driver.measures[id] || !MEASURES.find((m) => m.id === id).candidateOnly))
    const owed = new Set(ids)
    if (owed.size === 0) continue
    try {
      if (!scenario.cold) await stage.warmUp()
      await scenario.take(stage, (measure, value, detail) => {
        if (!owed.has(measure)) return
        if (!Number.isFinite(value)) throw new Error(`${measure} gave ${value} instead of a number`)
        owed.delete(measure)
        keep({ measure, value, ...(detail && { detail }) })
      }, new Set(ids))
      if (owed.size) throw new Error('its scenario ended without a value for it')
    } catch (error) {
      const message = stripVTControlCharacters(String(error?.message ?? error))
      if (owed.size === 0) {
        // The page was already broken when its last value was taken, or broke as it was left.
        for (const measure of ids) keep({ measure, error: `failed after its value was taken: ${message}` })
        continue
      }
      const [failed, ...after] = owed
      keep({ measure: failed, error: message })
      for (const measure of after) keep({ measure, error: `not reached, because ${failed} failed: ${message}` })
    }
  }
}

const machine = () => ({
  cpu: os.cpus()[0]?.model.trim() ?? 'unknown',
  cores: os.availableParallelism(),
  memory_gb: os.totalmem() / 2 ** 30,
  platform: os.platform(),
  kernel: os.release(),
  node: process.version,
})

async function requireDesktopRuntime(python) {
  await promisify(execFile)(python, ['-c', 'import prii_desktop']).catch(() => {
    throw new Error(`${python} cannot import prii_desktop. Give --python an interpreter with requirements-desktop.txt installed`)
  })
}

// Whoever stops a run gets the results so far and no rest of it left behind. Whoever asks
// twice does not want to wait for that.
function onStop() {
  const controller = new AbortController()
  const { signal } = controller
  const handle = (name) => {
    if (signal.aborted) process.exit(statusOf(name))
    controller.abort(name)
  }
  for (const name of SIGNALS) process.on(name, handle)
  return { stop: signal, forget: () => { for (const name of SIGNALS) process.off(name, handle) } }
}
// What a shell reports for a program that was ended by this signal.
const statusOf = (name) => 128 + os.constants.signals[name]

// What main reaches outside of itself. A test puts stand-ins there.
const WORLD = { requireDesktopRuntime, buildTree, openBrowser, prepareHome, createStage, stopServers, drivers: DRIVERS, scenarios: SCENARIOS }

// Returns the exit status.
export async function main(argv, world = {}) {
  const { drivers: defaults, scenarios, ...outside } = { ...WORLD, ...world }
  const options = parseOptions(argv)
  const drivers = world.drivers ?? (options.profile === 'workspace' ? { base: workspaceDriver, candidate: workspaceCandidateDriver } : defaults)
  // One line is enough to read along. results.json has the whole message of a failed run.
  const log = (text) => console.error(`${new Date().toISOString().slice(11, 19)} ${text.split('\n')[0]}`)
  await outside.requireDesktopRuntime(options.python)

  const trees = {}
  for (const side of SIDES) trees[side] = await outside.buildTree(options[side], { work: options.work, log })

  const source = options.data ?? path.join(trees.base.dir, 'data')
  const data = { source: options.data ? 'given with --data' : "the base's own", ...await hashFiles(source) }
  const assets = (await readFile(path.join(source, 'utility_assets.jsonl'), 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line))
  const asset = assets.find(({ asset_id: id }) => id === FIXED_ASSET)
  if (typeof asset?.lat !== 'number') throw new Error(`the data has no position for ${FIXED_ASSET}, the asset the harness clicks`)

  const started = new Date()
  const out = options.out ?? path.join(RESULTS, started.toISOString().slice(0, 19).replaceAll(':', ''))
  const temporary = await mkdtemp(path.join(await privateWorkRoot(options.work), 'run-'))
  const hosts = { stubbed: {}, refused: {}, offline: {} }
  const samples = []
  const results = {
    started_at: started.toISOString(),
    // Until the run is over these say that it is not.
    finished_at: null,
    interrupted: null,
    rounds: options.rounds,
    profile: options.profile,
    rounds_done: 0,
    machine: machine(),
    load: { before: os.loadavg() },
    browser: null,
    probe: probeHash(),
    data,
    builds: {},
    hosts,
    samples,
  }

  const write = async () => {
    results.load.after = os.loadavg()
    results.rows = options.measures.map((measure) => judge(measure, samples, { hasDriver: Boolean(drivers.candidate.measures[measure.id]) }))
    await mkdir(out, { recursive: true })
    await writeFile(path.join(out, 'results.json'), `${JSON.stringify(results, null, 1)}\n`)
    await writeFile(path.join(out, 'results.md'), toMarkdown(results))
  }
  // One after the other: a stopped run saves once more, perhaps while a round is saved.
  let saved = Promise.resolve()
  const save = () => (saved = saved.then(write))

  const { stop, forget } = onStop()
  // Whatever fails once the servers and the browser are being stopped fails for that.
  const unlessStopped = (tell) => (what) => { if (!stop.aborted) tell(what) }
  let browser = null
  const measure = async () => {
    browser = await outside.openBrowser({ hosts })
    results.browser = await browser.describe()
    const stages = {}
    const copies = {}
    for (const side of SIDES) {
      const { dir, spec, kind, commit, treeId, uncommitted } = trees[side]
      const { home, workspace } = await outside.prepareHome({ dir, python: options.python, data: source, home: path.join(temporary, side) })
      const stage = outside.createStage({ build: { dir, home, python: options.python, driver: drivers[side] }, browser, asset, log: unlessStopped(log) })
      const folder = path.join(workspace, 'data')
      const files = await hashFiles(folder)
      stages[side] = stage
      copies[side] = { folder, files }
      results.builds[side] = {
        spec, kind, commit, tree: treeId, uncommitted: Boolean(uncommitted), driver: drivers[side].name,
        // Files the app's own setup took from the tree because the frozen data lacks them.
        added_data: newOrDifferent(data, files),
        // Not known before the last round is over.
        changed_data: null,
        written_files: stage.writtenFiles,
        page_errors: stage.pageErrors,
      }
      // The first start writes Python's bytecode and fills the file cache. It is not
      // measured, and a build that does not work at all ends the run here.
      log(`first start of the ${side}, not measured`)
      await stage.warmUp().catch((error) => {
        // Then no report will say what else went wrong on the page.
        const errors = listed(stage.pageErrors, Infinity)
        throw errors ? new Error(`${error.message}\nerrors on its pages: ${errors}`) : error
      })
      await stage.stopServer()
    }

    const wanted = new Set(options.measures.map(({ id }) => id))
    for (let round = 1; round <= options.rounds; round += 1) {
      for (const side of orderOf(round)) {
        log(`round ${round} of ${options.rounds}: ${side}`)
        const keep = unlessStopped((sample) => {
          samples.push({ build: side, round, ...sample })
          if (sample.error) log(`  ${sample.measure} failed: ${sample.error}`)
        })
        await takeTurn({ stage: stages[side], driver: drivers[side], scenarios, wanted, keep, stop })
        await stages[side].stopServer()
        if (stop.aborted) return
      }
      results.rounds_done = round
      await save()
    }

    // The copies must still be what was frozen, or the later rounds read other data.
    const changed = {}
    for (const side of SIDES) changed[side] = changedFiles(copies[side].files, await hashFiles(copies[side].folder))
    // A run that is being stopped is deleting them.
    if (stop.aborted) return
    for (const side of SIDES) results.builds[side].changed_data = changed[side]
    results.finished_at = new Date().toISOString()
    await save()
  }

  try {
    const stopped = new Promise((resolve) => { stop.addEventListener('abort', resolve, { once: true }) })
    await Promise.race([measure(), stopped])
  } finally {
    const cleared = await Promise.allSettled([outside.stopServers(), browser?.close()])
    for (const { reason } of cleared) if (reason) log(`while clearing up: ${reason.message}`)
    await rm(temporary, { recursive: true, force: true, maxRetries: 5 })
    forget()
  }

  if (stop.aborted) {
    results.interrupted = stop.reason
    if (samples.length) await save()
    log(`stopped by ${stop.reason}; ${samples.length ? `what was taken until then is in ${out}` : 'nothing had been measured yet'}`)
    // What was under way still waits for a page or a server that is gone.
    process.exit(statusOf(stop.reason))
  }
  console.log(toMarkdown(results))
  console.log(`Written to ${out}`)
  // A verdict is for a person to read; the exit status only says whether all was taken.
  return results.rows.some(({ verdict }) => verdict === 'error') ? 1 : 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--help')) console.log(USAGE)
  else {
    process.exitCode = await main(process.argv.slice(2)).catch((error) => {
      console.error(error.message)
      return 2
    })
  }
}
