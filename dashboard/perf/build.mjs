#!/usr/bin/env node
// Turns a git ref or a folder into a built copy of the app, outside the checkout.
//
// Both kinds of input end as a git tree id. The id names the copy's folder, so a
// clean folder and the commit it holds share one build, and a build is reused
// until the measured files or the measurement patch change.
//
//   node perf/build.mjs <ref or folder> [work folder]

import { execFile } from 'node:child_process'
import { constants, existsSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { CONSTRUCT_MARK, probeHash, probePlugin } from './probe-plugin.mjs'
import { privateCacheDirectory, privateWorkRoot } from './work-root.mjs'

const run = promisify(execFile)
const SELF = fileURLToPath(import.meta.url)

export const REPO = path.resolve(path.dirname(SELF), '../..')

// Where the system keeps what a program can make again, for this account only. The shared folder for
// temporary files will not do: finished builds are used again, and another account could put one there.
export function cacheFolder(platform = process.platform, env = process.env, home = os.homedir()) {
  if (platform === 'darwin') return path.join(home, 'Library/Caches')
  const named = platform === 'win32' ? env.LOCALAPPDATA : env.XDG_CACHE_HOME
  if (named && path.isAbsolute(named)) return named
  return path.join(home, platform === 'win32' ? 'AppData/Local' : '.cache')
}
export const DEFAULT_WORK = path.join(cacheFolder(), 'aguayluz-perf')

// `main` is always the branch and `./main` always the folder: guessing from what
// happens to exist would let a stray folder change what is measured.
export const isFolder = (spec) => /^\.{0,2}[\\/]|^\.{1,2}$|^[A-Za-z]:[\\/]/.test(spec)

const git = async (cwd, args, env = {}) => (
  await run('git', ['-C', cwd, ...args], { env: { ...process.env, ...env }, maxBuffer: 1 << 26 })
).stdout.trim()

// What the folder's own repository would commit: its tracked files, some of which match an
// ignore rule all the same, and the new ones that no rule excludes.
async function filesOf(folder) {
  const { stdout } = await run('git', ['-C', folder, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { maxBuffer: 1 << 26 })
  const names = [...new Set(stdout.split('\0').filter(Boolean))]
  // The index still names a file that was deleted.
  const present = await Promise.all(names.map((name) => lstat(path.join(folder, name)).then((found) => !found.isDirectory(), () => false)))
  return names.filter((_, i) => present[i])
}

// The folder is hashed with an index and an object store of our own: `git add`
// and `git write-tree` in its own repository would write there.
async function hashFolder(folder, work, isRepository) {
  work = await privateWorkRoot(work)
  const store = await privateCacheDirectory(path.join(work, 'folders.git'))
  if (!existsSync(path.join(store, 'HEAD'))) await run('git', ['init', '--quiet', '--bare', store])
  const scratch = await mkdtemp(path.join(work, 'folder-'))
  const own = (name) => path.join(scratch, name)
  const env = { GIT_DIR: store, GIT_WORK_TREE: folder, GIT_INDEX_FILE: own('index') }
  try {
    if (isRepository) {
      await writeFile(own('files'), (await filesOf(folder)).join('\0'), { flag: 'wx', mode: 0o600 })
      await git(folder, ['--literal-pathspecs', 'add', '--force', `--pathspec-from-file=${own('files')}`, '--pathspec-file-nul'], env)
    } else await git(folder, ['add', '--all', '.'], env)
    return { treeId: await git(folder, ['write-tree'], env), store }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

export async function describeTree(spec, { repo = REPO, work = DEFAULT_WORK } = {}) {
  if (!isFolder(spec)) {
    const commit = await git(repo, ['rev-parse', '--verify', '--end-of-options', `${spec}^{commit}`])
    const treeId = await git(repo, ['rev-parse', '--verify', `${commit}^{tree}`])
    return { spec, kind: 'commit', commit, treeId, store: await git(repo, ['rev-parse', '--absolute-git-dir']) }
  }
  const folder = path.resolve(spec)
  if (!existsSync(path.join(folder, 'dashboard/vite.config.js'))) {
    throw new Error(`${folder} is not a checkout of this repository: it has no dashboard/vite.config.js`)
  }
  // An unpacked copy can lie inside some repository without belonging to it.
  const isRepository = await git(folder, ['rev-parse', '--show-cdup']).then((up) => up === '', () => false)
  const { treeId, store } = await hashFolder(folder, work, isRepository)
  const [commit, committedTree] = isRepository ? await Promise.all([
    git(folder, ['rev-parse', '--verify', 'HEAD']),
    git(folder, ['rev-parse', '--verify', 'HEAD^{tree}']),
  ]).catch(() => [null, null]) : [null, null]
  return { spec, kind: 'folder', folder, commit, treeId, store, uncommitted: committedTree !== treeId }
}

async function unpack({ treeId, store }, dir) {
  await rm(dir, { recursive: true, force: true })
  await privateCacheDirectory(dir)
  const scratch = await mkdtemp(path.join(path.dirname(dir), 'archive-'))
  const archive = path.join(scratch, 'tree.tar')
  try {
    await run('git', [`--git-dir=${store}`, 'archive', '--format=tar', `--output=${archive}`, treeId])
    await run('tar', ['-xf', archive, '-C', dir])
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

async function linkOrInstallPackages(dashboard, repo) {
  const installed = path.join(repo, 'dashboard')
  const [wanted, present] = await Promise.all([dashboard, installed].map((d) => readFile(path.join(d, 'package-lock.json'))))
  if (wanted.equals(present) && existsSync(path.join(installed, 'node_modules'))) {
    await symlink(path.join(installed, 'node_modules'), path.join(dashboard, 'node_modules'), 'junction')
    return 'linked'
  }
  await run('npm', ['ci', '--no-audit', '--no-fund'], { cwd: dashboard, maxBuffer: 1 << 26, shell: process.platform === 'win32' })
  return 'installed'
}

// The packaged app is built with VITE_API_BASE="" (.github/workflows/desktop-build.yml).
// Any other VITE_ setting of the caller's shell would make the build a different one.
export function buildEnvironment(env = process.env) {
  const kept = Object.entries(env).filter(([name]) => !name.startsWith('VITE_') && name !== 'NODE_ENV')
  return { ...Object.fromEntries(kept), VITE_API_BASE: '' }
}

// Runs in a process of its own, because a Vite config reads the environment and
// the measured tree may bring another Vite than the one installed here.
async function buildHere(dashboard) {
  const require = createRequire(path.join(dashboard, 'package.json'))
  const vite = await import(pathToFileURL(require.resolve('vite')).href)
  await vite.build({
    root: dashboard,
    configFile: path.join(dashboard, 'vite.config.js'),
    logLevel: 'warn',
    plugins: [probePlugin()],
  })
}

async function assertProbed(dist) {
  const assets = path.join(dist, 'assets')
  for (const name of await readdir(assets)) {
    if (name.endsWith('.js') && (await readFile(path.join(assets, name), 'utf8')).includes(CONSTRUCT_MARK)) return
  }
  throw new Error(`the measurement patch is not in ${dist}: nothing there imports maplibre-gl by its package name`)
}

// Open once, reject substituted or non-regular files before reading, then
// read the admitted descriptor rather than resolving the pathname a second time.
// Windows may not expose O_NOFOLLOW/O_NONBLOCK; the descriptor identity check
// still detects replacement, but native ACL qualification remains separate.
async function readBuildMarker(marker) {
  const before = await lstat(marker).catch((error) => { if (error.code !== 'ENOENT') throw error })
  if (!before) return null
  const refuse = () => new Error('performance cache marker is not a regular file or was replaced: ' + marker)
  if (!before.isFile() || before.isSymbolicLink()) throw refuse()
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
  const handle = await open(marker, flags).catch((error) => {
    if (error.code === 'ELOOP' || error.code === 'ENOENT') throw refuse()
    throw error
  })
  try {
    const admitted = await handle.stat()
    if (!admitted.isFile() || before.dev !== admitted.dev || before.ino !== admitted.ino) throw refuse()
    const raw = await handle.readFile('utf8')
    try { return JSON.parse(raw) } catch { return null }
  } finally {
    await handle.close()
  }
}

// Returns the tree with `dir` (the copy) and `reused`.
export async function buildTree(spec, { repo = REPO, work = DEFAULT_WORK, log = () => {} } = {}) {
  work = await privateWorkRoot(work)
  const tree = await describeTree(spec, { repo, work })
  const trees = await privateCacheDirectory(path.join(work, 'trees'))
  // Never remove a competing build's tree. A crashed lock must be cleared
  // only when no other run is active, not by guessing another PID's age.
  const lock = path.join(trees, `${tree.treeId}.build-lock`)
  try {
    await mkdir(lock, { mode: 0o700 })
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('another build holds the performance cache lock: ' + tree.treeId)
    throw error
  }
  try {
    const dir = await privateCacheDirectory(path.join(trees, tree.treeId))
    const marker = path.join(dir, '.perf-build.json')
    const probe = probeHash()
    const previous = await readBuildMarker(marker)
    if (previous?.probe === probe) return { ...tree, dir, reused: true }

    log(`building ${spec} (tree ${tree.treeId.slice(0, 12)})`)
    await unpack(tree, dir)
    const dashboard = path.join(dir, 'dashboard')
    const packages = await linkOrInstallPackages(dashboard, repo)
    await run(process.execPath, [SELF, '--here', dashboard], { cwd: dashboard, env: buildEnvironment(), maxBuffer: 1 << 26 })
    await assertProbed(path.join(dashboard, 'dist'))
    // Written last and exclusively. Malformed JSON is not reusable.
    await writeFile(marker, `${JSON.stringify({ probe, packages, node: process.version }, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
    return { ...tree, dir, reused: false }
  } finally {
    await rm(lock, { recursive: true, force: true })
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  const [first, second] = process.argv.slice(2)
  if (first === '--here') await buildHere(second)
  else if (!first) {
    console.error('usage: node perf/build.mjs <ref or folder> [work folder]')
    process.exitCode = 2
  } else {
    const tree = await buildTree(first, { work: second && path.resolve(second), log: console.error })
    console.log(path.join(tree.dir, 'dashboard/dist'))
  }
}
