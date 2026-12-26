// @vitest-environment node
import { chmod, lstat, mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { privateCacheDirectory, privateWorkRoot } from './work-root.mjs'
const posix = typeof process.getuid === 'function'

describe('the performance cache work root', () => {
  let root
  beforeEach(async () => { root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'perf-root-'))) })
  afterEach(() => rm(root, { recursive: true, force: true }))

  it('creates a cache in a canonical private path without altering its parent', async () => {
    const before = (await lstat(root)).mode
    const work = path.join(root, 'new-parent', 'work')
    expect(await privateWorkRoot(work)).toBe(work)
    expect((await lstat(root)).mode).toBe(before)
    if (posix) expect((await lstat(work)).mode & 0o077).toBe(0)
    expect(await privateWorkRoot(work)).toBe(work)
  })

  it.skipIf(!posix)('rejects a group/world-writable root and never chmods it', async () => {
    const work = path.join(root, 'shared')
    await mkdir(work, { mode: 0o777 })
    await chmod(work, 0o777)
    const before = (await lstat(work)).mode
    await expect(privateWorkRoot(work)).rejects.toThrow('is not private')
    expect((await lstat(work)).mode).toBe(before)
  })

  it.skipIf(!posix)('rejects a writable nonsticky ancestor even if the leaf is private', async () => {
    const shared = path.join(root, 'shared')
    await mkdir(shared)
    await chmod(shared, 0o777)
    const work = path.join(shared, 'work')
    await mkdir(work, { mode: 0o700 })
    await expect(privateWorkRoot(work)).rejects.toThrow('is not private')
  })

  it('rejects symlinked roots, ancestors and cache children', async () => {
    const target = path.join(root, 'target')
    await mkdir(target, { mode: 0o700 })
    const alias = path.join(root, 'alias')
    await symlink(target, alias, 'junction')
    await expect(privateWorkRoot(alias)).rejects.toThrow('is not private')
    await expect(privateWorkRoot(path.join(alias, 'work'))).rejects.toThrow('is not private')
    const work = await privateWorkRoot(path.join(root, 'work'))
    const child = path.join(work, 'trees')
    await symlink(target, child, 'junction')
    await expect(privateCacheDirectory(child)).rejects.toThrow('is not private')
  })
})
