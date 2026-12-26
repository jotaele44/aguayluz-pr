// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { DEFAULT_WORK, REPO, buildEnvironment, buildTree, cacheFolder, describeTree, isFolder } from './build.mjs'

describe('isFolder', () => {
  it('tells a path from a git ref by its first characters', () => {
    expect(['/a/b', './main', '../x', '.', '..', 'C:\\repo'].every(isFolder)).toBe(true)
    expect(['main', 'origin/main', 'v1.2', 'HEAD~2', 'feature/.x'].some(isFolder)).toBe(false)
  })
})

describe('the default work folder', () => {
  it('belongs to one account on every system, and never to all of them', () => {
    expect(cacheFolder('linux', {}, '/home/ana')).toBe('/home/ana/.cache')
    expect(cacheFolder('linux', { XDG_CACHE_HOME: '/data/ana' }, '/home/ana')).toBe('/data/ana')
    // A relative path is not valid there, and would follow the folder the harness is started from.
    expect(cacheFolder('linux', { XDG_CACHE_HOME: 'cache' }, '/home/ana')).toBe('/home/ana/.cache')
    expect(cacheFolder('darwin', { XDG_CACHE_HOME: '/data/ana' }, '/Users/ana')).toBe('/Users/ana/Library/Caches')
    expect(cacheFolder('win32', {}, '/Users/ana')).toBe('/Users/ana/AppData/Local')
    expect(cacheFolder('win32', { LOCALAPPDATA: '/Local' }, '/Users/ana')).toBe('/Local')
    expect(DEFAULT_WORK).toBe(path.join(cacheFolder(), 'aguayluz-perf'))
  })
})

describe('buildEnvironment', () => {
  it('builds for the origin the app is served from, whatever the shell has set', () => {
    expect(buildEnvironment({ PATH: '/bin', VITE_API_BASE: 'https://x', VITE_OFFLINE: '1', NODE_ENV: 'test' }))
      .toEqual({ PATH: '/bin', VITE_API_BASE: '' })
  })
})

// A repository with just enough in it to be built: the app's own Vite and map
// library, and a page that imports the library.
// A name that git would read as an instruction where it expects a pattern.
const ODD = ':odd [name] *.log'

describe('a tree', () => {
  let root
  let repo
  let work
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { encoding: 'utf8' }).trim()
  // Everything git keeps for the repository, with the time of its last change.
  const gitState = () => readdirSync(path.join(repo, '.git'), { recursive: true })
    .map((name) => `${name} ${statSync(path.join(repo, '.git', name)).mtimeMs}`).sort()

  beforeAll(async () => {
    root = realpathSync(await mkdtemp(path.join(os.tmpdir(), 'perf-build-')))
    repo = path.join(root, 'repo')
    work = path.join(root, 'work')
    const dashboard = path.join(repo, 'dashboard')
    await mkdir(dashboard, { recursive: true })
    for (const name of ['package.json', 'package-lock.json']) await cp(path.join(REPO, 'dashboard', name), path.join(dashboard, name))
    // Like the app's own, it reads the environment while it builds.
    await writeFile(path.join(dashboard, 'vite.config.js'), `
if (process.env.STOP_THE_BUILD) throw new Error('stopped on purpose')
export default { logLevel: 'silent', define: { FROM_CONFIG: JSON.stringify('config ' + (process.env.VITE_OFFLINE ?? 'as usual')) } }
`)
    await writeFile(path.join(dashboard, 'index.html'), '<script type="module" src="/main.js"></script>\n')
    await writeFile(path.join(dashboard, 'main.js'), `
import { Map } from 'maplibre-gl'
window.start = () => new Map({ api: 'api ' + import.meta.env.VITE_API_BASE, config: FROM_CONFIG })
`)
    // A tracked file that a rule ignores all the same. The app's repository has forty.
    await writeFile(path.join(repo, '.gitignore'), 'node_modules\ndist\n*.log\n')
    await writeFile(path.join(repo, ODD), 'tracked\n')
    await symlink(path.join(REPO, 'dashboard/node_modules'), path.join(dashboard, 'node_modules'))
    execFileSync('git', ['init', '--quiet', '-b', 'main', repo])
    git('add', '.')
    git('add', '--force', `./${ODD}`)
    git('commit', '--quiet', '-m', 'one')
  })
  afterEach(() => vi.unstubAllEnvs())
  afterAll(() => rm(root, { recursive: true, force: true }))

  it('has the same id as a commit and as the clean folder that holds it', async () => {
    const commit = await describeTree('main', { repo, work })
    expect(commit).toMatchObject({ kind: 'commit', commit: git('rev-parse', 'HEAD') })
    expect(await describeTree(repo, { repo, work })).toMatchObject({
      kind: 'folder', commit: commit.commit, treeId: commit.treeId, uncommitted: false,
    })
  })

  it('counts uncommitted and new files of a folder, and writes nothing into its repository', async () => {
    const before = gitState()
    const { treeId } = await describeTree('main', { repo, work })
    const added = path.join(repo, 'dashboard/new.js')
    await writeFile(added, 'export {}\n')
    const changed = await describeTree(repo, { repo, work })
    await rm(added)
    expect(changed).toMatchObject({ kind: 'folder', uncommitted: true })
    expect(changed.treeId).not.toBe(treeId)
    expect(gitState()).toEqual(before)
  })

  it('has the files its repository would commit, no more and no fewer', async () => {
    const files = async () => {
      const { store, treeId, uncommitted } = await describeTree(repo, { repo, work })
      return { uncommitted, names: execFileSync('git', [`--git-dir=${store}`, 'ls-tree', '-r', '--name-only', treeId], { encoding: 'utf8' }) }
    }
    const tracked = path.join(repo, ODD)
    await writeFile(path.join(repo, 'new.log'), 'ignored')
    const before = await files()
    expect(before).toMatchObject({ uncommitted: false, names: expect.stringContaining(ODD) })
    expect(before.names).not.toContain('new.log')

    await rm(tracked)
    const after = await files()
    await writeFile(tracked, 'tracked\n')
    expect(after).toMatchObject({ uncommitted: true, names: expect.not.stringContaining('.log') })
  })

  it('is of no known commit when the folder only lies inside a repository', async () => {
    const copy = path.join(repo, 'dist/copy')
    await mkdir(path.join(copy, 'dashboard'), { recursive: true })
    await writeFile(path.join(copy, 'dashboard/vite.config.js'), 'export default {}\n')
    const { treeId } = await describeTree('main', { repo, work })
    const tree = await describeTree(copy, { repo, work })
    await rm(path.join(repo, 'dist'), { recursive: true })
    expect(tree).toMatchObject({ kind: 'folder', commit: null })
    expect(tree.treeId).not.toBe(treeId)
  })

  it('refuses a folder that is something else, and a ref that does not exist', async () => {
    await expect(describeTree(root, { repo, work })).rejects.toThrow('is not a checkout of this repository')
    await expect(describeTree('no-such-ref', { repo, work })).rejects.toThrow()
  })

  it('is built once, outside the repository, with the measurement patch in it', async () => {
    // Neither may end up in what is measured.
    vi.stubEnv('VITE_API_BASE', 'https://elsewhere.invalid')
    vi.stubEnv('VITE_OFFLINE', '1')
    const first = await buildTree('main', { repo, work })
    const dist = path.join(first.dir, 'dashboard/dist')
    expect(first.reused).toBe(false)
    expect(path.relative(work, first.dir)).toBe(path.join('trees', first.treeId))
    expect(lstatSync(path.join(first.dir, 'dashboard/node_modules')).isSymbolicLink()).toBe(true)
    const code = readdirSync(path.join(dist, 'assets')).filter((name) => name.endsWith('.js'))
      .map((name) => readFileSync(path.join(dist, 'assets', name), 'utf8')).join('\n')
    expect(code).toContain('perf:map-construct')
    expect(code).toMatch(/api ["'`]/)
    expect(code).not.toContain('elsewhere')
    expect(code).toContain('config as usual')
    expect(existsSync(path.join(repo, 'dashboard/dist'))).toBe(false)

    expect(await buildTree(repo, { repo, work })).toMatchObject({ dir: first.dir, reused: true })

    // What an interrupted build leaves behind: a folder without its last file.
    const marker = path.join(first.dir, '.perf-build.json')
    await rm(marker)
    expect((await buildTree('main', { repo, work })).reused).toBe(false)

    // A build with an earlier version of the patch is not the same build.
    await writeFile(marker, JSON.stringify({ ...JSON.parse(readFileSync(marker, 'utf8')), probe: 'an earlier one' }))
    expect((await buildTree('main', { repo, work })).reused).toBe(false)
  }, 120_000)

  it.skipIf(process.platform === 'win32')('refuses a symlink marker without modifying its target', async () => {
    const { dir } = await buildTree('main', { repo, work })
    const marker = path.join(dir, '.perf-build.json')
    const outside = path.join(root, 'outside-marker')
    await writeFile(outside, 'keep me')
    await rm(marker)
    await symlink(outside, marker, 'file')
    await expect(buildTree('main', { repo, work })).rejects.toThrow('marker is not a regular file')
    expect(readFileSync(outside, 'utf8')).toBe('keep me')
    await rm(marker)
  }, 120_000)

  it.skipIf(process.platform === 'win32')('rejects a regular marker replaced by a symlink between inspection and open', async () => {
    const { dir } = await buildTree('main', { repo, work })
    const marker = path.join(dir, '.perf-build.json')
    const outside = path.join(root, 'substituted-marker')
    const old = readFileSync(marker, 'utf8')
    await writeFile(outside, old)
    // A separate process intercepts only this lstat call so the interleaving
    // is deterministic, and its native module binding cannot affect other tests.
    const probe = `
      import fs from 'node:fs'
      import { syncBuiltinESMExports } from 'node:module'
      import { unlink, symlink } from 'node:fs/promises'
      import { buildTree } from ${JSON.stringify(new URL('./build.mjs', import.meta.url).href)}
      const [marker, outside, repo, work] = process.argv.slice(1)
      const original = fs.promises.lstat
      let swapped = false
      fs.promises.lstat = async (...args) => {
        const info = await original(...args)
        if (args[0] === marker && !swapped) {
          swapped = true
          await unlink(marker)
          await symlink(outside, marker)
        }
        return info
      }
      syncBuiltinESMExports()
      try {
        await buildTree('main', { repo, work })
        console.log(JSON.stringify({ swapped, refused: false }))
      } catch (error) {
        console.log(JSON.stringify({ swapped, refused: error.message.includes('marker is not a regular file') }))
      }
    `
    try {
      const result = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', probe, marker, outside, repo, work], { encoding: 'utf8' }))
      expect(result).toEqual({ swapped: true, refused: true })
      expect(readFileSync(outside, 'utf8')).toBe(old)
    } finally {
      await rm(marker)
    }
  }, 120_000)

  it('does not remove a competing build lock or another build tree', async () => {
    const options = { repo, work: path.join(root, 'locked-work') }
    const first = await buildTree('main', options)
    const lock = path.join(options.work, 'trees', first.treeId + '.build-lock')
    await mkdir(lock, { mode: 0o700 })
    await expect(buildTree('main', options)).rejects.toThrow('another build holds')
    expect(existsSync(lock)).toBe(true)
    expect(existsSync(path.join(first.dir, '.perf-build.json'))).toBe(true)
    await rm(lock, { recursive: true })
    expect((await buildTree('main', options)).reused).toBe(true)
  }, 120_000)

  it('is built again after a build that failed', async () => {
    const options = { repo, work: path.join(root, 'failing-work') }
    vi.stubEnv('STOP_THE_BUILD', '1')
    await expect(buildTree('main', options)).rejects.toThrow('stopped on purpose')
    vi.unstubAllEnvs()
    expect((await buildTree('main', options)).reused).toBe(false)
  }, 120_000)

  it('is refused when the measurement patch did not get into it', async () => {
    const main = path.join(repo, 'dashboard/main.js')
    const source = readFileSync(main)
    await writeFile(main, 'window.start = () => {}\n')
    const built = buildTree(repo, { repo, work })
    await expect(built).rejects.toThrow('nothing there imports maplibre-gl by its package name')
    // The next one must not take the refused build for a good one.
    await expect(buildTree(repo, { repo, work })).rejects.toThrow('the measurement patch is not in')
    await writeFile(main, source)
  }, 120_000)

  it.skipIf(process.platform === 'win32')('gets its own packages if its lock file is not the installed one', async () => {
    // A script in place of npm, which would download every package again.
    const bin = path.join(root, 'bin')
    await mkdir(bin)
    const packages = path.join(REPO, 'dashboard/node_modules')
    await writeFile(path.join(bin, 'npm'), `#!/bin/sh\necho "$*" > npm-was-called-with\nln -s "${packages}" node_modules\n`, { mode: 0o755 })
    vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`)
    const lock = path.join(repo, 'dashboard/package-lock.json')
    const installed = readFileSync(lock)
    await writeFile(lock, '{}\n')
    const { dir } = await buildTree('main', { repo, work: path.join(root, 'other-work') })
    await writeFile(lock, installed)
    expect(readFileSync(path.join(dir, 'dashboard/npm-was-called-with'), 'utf8')).toMatch(/^ci /)
  }, 120_000)
})
