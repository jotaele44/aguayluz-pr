// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prepareHome, resetHome, serverEnvironment, startServer, stopServers, waitForData } from './serve.mjs'

describe('serverEnvironment', () => {
  const env = serverEnvironment({ dir: '/work/tree', home: '/work/home' }, {
    PATH: '/bin',
    HOME: '/root',
    XDG_CONFIG_HOME: '/root/.config',
    PYTHONPATH: '/elsewhere',
    AGUAYLUZ_DATA_HOME: '/root/data',
    SOME_API_KEY: 'secret',
  })

  it("keeps the app's per-user state inside the harness's own folder", () => {
    expect(env).toMatchObject({ HOME: '/work/home', USERPROFILE: '/work/home', XDG_CONFIG_HOME: '/work/home/config', LOCALAPPDATA: '/work/home/config' })
  })

  it("passes on nothing else of the caller's that could change the server", () => {
    expect(Object.keys(env).sort()).toEqual(['HOME', 'LOCALAPPDATA', 'PATH', 'PYTHONPATH', 'USERPROFILE', 'XDG_CONFIG_HOME'])
    expect(env.PYTHONPATH).toBe('/work/tree/src')
  })
})

// A shell script in place of Python, because the real server needs the whole app.
describe.skipIf(process.platform === 'win32')('with a stand-in for the app', { timeout: 30_000 }, () => {
  let dir
  beforeEach(async () => { dir = realpathSync(await mkdtemp(path.join(os.tmpdir(), 'perf-serve-'))) })
  afterEach(async () => {
    vi.useRealTimers()
    await stopServers()
    await rm(dir, { recursive: true, force: true })
  })
  const python = async (script) => {
    const file = path.join(dir, 'python')
    await writeFile(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 })
    return file
  }
  const start = async (script) => startServer({ dir, python: await python(script), home: dir })
  const said = (name) => readFileSync(path.join(dir, name), 'utf8')
  const READY = 'echo "The app is running at http://127.0.0.1:4321 now"; exec sleep 60'
  // A process that has ended but was not collected yet still has its number.
  const isRunning = (pid) => /^[^Z]/.test(spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim())

  describe('startServer', () => {
    it('waits for the address the app prints, and ends the process when it is stopped', async () => {
      const before = performance.now()
      const server = await start('echo "Starting"; echo "$$" > pid; echo "The app is running at http://127.0.0.1:4321 now"; exec sleep 60')
      expect(server.base).toBe('http://127.0.0.1:4321')
      expect(server.spawnedAt).toBeGreaterThanOrEqual(before)
      const pid = Number(readFileSync(path.join(dir, 'pid'), 'utf8'))
      expect(() => process.kill(pid, 0)).not.toThrow()
      await server.stop()
      expect(() => process.kill(pid, 0)).toThrow('ESRCH')
    })

    it('passes on what a server said that ended before it was ready', async () => {
      await expect(start('echo "no module named x" >&2; exit 3')).rejects.toThrow('the server ended (3) before it was ready\nno module named x')
    })

    it('starts the app without a window and with write access, in its own folder and surroundings', async () => {
      vi.stubEnv('AGUAYLUZ_DATA_HOME', '/elsewhere')
      await start(`printf '%s\\n' "$@" > arguments; pwd > folder; env > environment; ${READY}`)
      vi.unstubAllEnvs()
      expect(said('arguments').trim().split('\n')).toEqual(['-u', path.join(dir, 'desktop/launch.py'), '--no-window', '--operator'])
      expect(said('folder').trim()).toBe(dir)
      expect(said('environment').split('\n')).toContain(`HOME=${dir}`)
      expect(said('environment')).not.toContain('AGUAYLUZ_DATA_HOME')
    })

    it('counts the time the app needs before it says anything', async () => {
      const server = await start(`sleep 0.3; ${READY}`)
      expect(performance.now() - server.spawnedAt).toBeGreaterThanOrEqual(300)
    })

    it('kills a server that does not listen, but gives it some seconds first', async () => {
      const server = await start(`trap '' TERM; echo "$$" > pid; ${READY}`)
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const stopped = server.stop()
      vi.advanceTimersByTime(4999)
      expect(isRunning(said('pid').trim())).toBe(true)
      vi.advanceTimersByTime(1)
      await stopped
      expect(isRunning(said('pid').trim())).toBe(false)
    })
  })

  it('stopServers ends every server, also one that is not ready yet', async () => {
    const ready = await start(`echo "$$" > first; ${READY}`)
    const starting = start('echo "$$" > second; exec sleep 60')
    // Before the wait, or its end would count as an error nobody handles.
    const ended = expect(starting).rejects.toThrow('the server ended (SIGTERM) before it was ready')
    await vi.waitFor(() => expect(said('second')).toMatch(/\d+\n/), 10_000)
    await stopServers()
    await ended
    expect([said('first'), said('second')].map((pid) => isRunning(pid.trim()))).toEqual([false, false])
    // There is nothing left to do for either of them.
    await ready.stop()
  })

  it('leaves no server behind when the harness ends without stopping it', async () => {
    const program = path.join(dir, 'program.mjs')
    await writeFile(program, `
import { startServer } from ${JSON.stringify(new URL('serve.mjs', import.meta.url).href)}
const [dir, python] = process.argv.slice(2)
await startServer({ dir, python, home: dir })
process.exit(7)
`)
    // Ignores the gentle signal, so that only a kill can have ended it.
    const { status } = spawnSync(process.execPath, [program, dir, await python(`trap '' TERM; echo "$$" > pid; ${READY}`)])
    expect(status).toBe(7)
    await vi.waitFor(() => expect(isRunning(said('pid').trim())).toBe(false), 10_000)
  })

  describe("the app's own state", () => {
    let home
    const write = async (name, contents) => {
      const file = path.join(home, name)
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(file, contents)
    }
    beforeEach(async () => {
      home = path.join(dir, 'home')
      const data = path.join(dir, 'frozen')
      await mkdir(path.join(data, 'geo'), { recursive: true })
      await writeFile(path.join(data, 'geo/a.json'), 'frozen')
      await write('workspace/left-over.json', 'of an earlier run')
      const setup = `printf '%s\\n' "$1" "$3" "$4" "$HOME" "$(pwd)" > called-with; printf '%s' "$2" > code
        mkdir -p "$XDG_CONFIG_HOME"; echo chosen > "$XDG_CONFIG_HOME/setup.json"; echo added > "$4/data/added.json"`
      await prepareHome({ dir, python: await python(setup), data, home })
    })

    it('begins with a copy of the frozen data and the setup a user would go through', () => {
      const workspace = path.join(home, 'workspace')
      expect(said('called-with').trim().split('\n')).toEqual(['-c', dir, workspace, home, dir])
      expect(said('code')).toContain('configure(DesktopConfig.from_module(config), sys.argv[2])')
      expect(said('home/workspace/data/geo/a.json')).toBe('frozen')
      expect(said('home/config/setup.json')).toBe('chosen\n')
      expect(existsSync(path.join(workspace, 'left-over.json'))).toBe(false)
    })

    it('is put back to that, whatever a server did to it', async () => {
      expect(await resetHome(home)).toEqual([])
      await write('workspace/preferences/map.json', '{"zoom":12}')
      await write('config/setup.json', 'changed')
      expect(await resetHome(home)).toEqual(['config/setup.json', 'workspace/preferences/map.json'])
      expect(said('home/config/setup.json')).toBe('chosen\n')
      expect(existsSync(path.join(home, 'workspace/preferences/map.json'))).toBe(false)
      expect(await resetHome(home)).toEqual([])

      await rm(path.join(home, 'config/setup.json'))
      expect(await resetHome(home)).toEqual(['config/setup.json'])
      expect(said('home/config/setup.json')).toBe('chosen\n')
    })

    it('does not include the data, which is compared at the end of the run', async () => {
      await write('workspace/data/geo/a.json', 'changed')
      await write('workspace/data/log.jsonl', 'new')
      await rm(path.join(home, 'workspace/data/added.json'))
      expect(await resetHome(home)).toEqual([])
      expect(said('home/workspace/data/geo/a.json')).toBe('changed')
    })
  })
})

describe('waitForData', () => {
  let server
  const answering = async (answer) => {
    server = createServer(answer)
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    return `http://127.0.0.1:${server.address().port}`
  }
  afterEach(() => new Promise((resolve) => { server.close(resolve) }))

  it('waits until the server has read its data', async () => {
    let ready = false
    const base = await answering((request, response) => {
      if (request.url !== '/health') return response.end()
      setTimeout(() => { ready = true; response.end('{}') }, 200)
    })
    await waitForData(base)
    expect(ready).toBe(true)
  })

  it('does not take an error for an answer', async () => {
    const base = await answering((_, response) => { response.writeHead(503).end() })
    await expect(waitForData(base)).rejects.toThrow('GET /health answered 503')
  })
})
