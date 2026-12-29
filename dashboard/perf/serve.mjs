// Runs a built tree the way the packaged app runs: through its own
// desktop/launch.py and the pinned desktop runtime, one process, no window.
//
// The runtime keeps per-user state. Everything that decides where it looks for
// it points into a folder of ours, so a run never touches the real app's.

import { execFile, spawn } from 'node:child_process'
import { cp, mkdir, readFile, readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'

const run = promisify(execFile)
const START_TIMEOUT_MS = 90_000
const STOP_TIMEOUT_MS = 5_000

// What the first launch's setup page does when the user accepts a workspace. A
// start without a window never does it by itself.
const CONFIGURE = `
import sys
sys.path.insert(0, sys.argv[1])
from desktop import config
from prii_desktop import DesktopConfig
from prii_desktop.setup_center import configure
configure(DesktopConfig.from_module(config), sys.argv[2])
`

// A short list instead of the caller's whole environment: an exported key, data
// folder or feature switch would change the server that is measured.
const PASSED_ON = ['PATH', 'LANG', 'TMPDIR', 'TEMP', 'TMP', 'SYSTEMROOT']

export function serverEnvironment({ dir, home }, env = process.env) {
  const kept = Object.fromEntries(PASSED_ON.filter((name) => env[name] !== undefined).map((name) => [name, env[name]]))
  const config = path.join(home, 'config')
  return {
    ...kept,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: config,
    LOCALAPPDATA: config,
    // The frozen app finds the repository's own package through `pathex` in
    // desktop/pyinstaller.spec; a start from source has to be told.
    PYTHONPATH: path.join(dir, 'src'),
  }
}

const keptCopy = (home) => `${home}.kept`

// `home` ends up holding the state folder and a workspace whose data is a copy
// of the frozen folder. The app's setup then adds whatever its own tree has and
// the copy lacks, exactly as it would for a user.
export async function prepareHome({ dir, python, data, home }) {
  const workspace = path.join(home, 'workspace')
  const frozen = path.join(workspace, 'data')
  for (const folder of [home, keptCopy(home)]) await rm(folder, { recursive: true, force: true })
  await mkdir(workspace, { recursive: true })
  await cp(data, frozen, { recursive: true, preserveTimestamps: true })
  await run(python, ['-c', CONFIGURE, dir, workspace], { cwd: dir, env: serverEnvironment({ dir, home }) })
  await cp(home, keptCopy(home), { recursive: true, filter: (name) => name !== frozen })
  return { home, workspace }
}

// Every file below `folder` except the data, which is far larger and hashed on its own.
async function readState(folder) {
  const files = new Map()
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    const file = path.join(entry.parentPath, entry.name)
    const name = path.relative(folder, file).split(path.sep).join('/')
    if (!entry.isFile() || name.startsWith('workspace/data/')) continue
    // A server can replace one of its files at any moment.
    const contents = await readFile(file).catch((error) => { if (error.code !== 'ENOENT') throw error })
    if (contents) files.set(name, contents)
  }
  return files
}

// Puts `home` back to how prepareHome() left it and returns the names of the files that
// were not like that any more. Folders stay: the server makes some only when it starts.
export async function resetHome(home) {
  const [kept, now] = await Promise.all([keptCopy(home), home].map(readState))
  const written = [...now.keys()].filter((name) => !kept.has(name))
  for (const name of written) await rm(path.join(home, name), { force: true })
  for (const [name, contents] of kept) {
    if (now.get(name)?.equals(contents)) continue
    await cp(path.join(keptCopy(home), name), path.join(home, name))
    written.push(name)
  }
  return written.sort()
}

// A measuring process that is stopped half-way must not leave servers behind.
const running = new Map()
process.once('exit', () => { for (const child of running.keys()) child.kill('SIGKILL') })

// Also those that have not printed their address yet.
export const stopServers = () => Promise.all([...running.values()].map((stop) => stop()))

// Resolves once the app has printed its address. `spawnedAt` is read just before
// the process is created: it is the start event of the cold-start measures.
export async function startServer({ dir, python, home }) {
  const spawnedAt = performance.now()
  const child = spawn(python, ['-u', path.join(dir, 'desktop/launch.py'), '--no-window', '--operator'], {
    cwd: dir,
    env: serverEnvironment({ dir, home }),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const exited = new Promise((resolve) => { child.once('close', (code, signal) => { running.delete(child); resolve(signal ?? code) }) })
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), STOP_TIMEOUT_MS)
    await exited
    clearTimeout(timer)
  }
  running.set(child, stop)

  let errors = ''
  child.stderr.on('data', (chunk) => { errors = (errors + chunk).slice(-4000) })
  const lines = createInterface({ input: child.stdout })
  const address = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the server did not print its address in ${START_TIMEOUT_MS} ms`)), START_TIMEOUT_MS)
    lines.on('line', (line) => {
      const match = / running at (http:\/\/127\.0\.0\.1:\d+)/.exec(line)
      if (match) { clearTimeout(timer); resolve(match[1]) }
    })
    child.once('error', (error) => { clearTimeout(timer); reject(error) })
    exited.then((end) => { clearTimeout(timer); reject(new Error(`the server ended (${end}) before it was ready\n${errors}`)) })
  })

  try {
    return { base: await address, spawnedAt, stop }
  } catch (error) {
    await stop()
    throw error
  }
}

// The server answers its liveness route first and parses its data after that;
// /health waits for the data.
export async function waitForData(base) {
  const response = await fetch(`${base}/health`, { signal: AbortSignal.timeout(START_TIMEOUT_MS) })
  if (!response.ok) throw new Error(`GET /health answered ${response.status}`)
}
