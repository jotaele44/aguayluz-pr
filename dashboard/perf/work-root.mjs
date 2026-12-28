// Builds contain copied data. Do not trust a shared/symlinked cache, or change
// caller-owned permissions to make one trusted.
import { lstat, mkdir } from 'node:fs/promises'
import path from 'node:path'

const uid = typeof process.getuid === 'function' ? process.getuid() : null
const notPrivate = (dir) => new Error('performance work path is not private: ' + dir)

async function checkedDirectory(dir, { privateRoot = false } = {}) {
  const info = await lstat(dir)
  if (!info.isDirectory() || info.isSymbolicLink()) throw notPrivate(dir)
  // Root/current-user ancestors, with sticky protection on a shared ancestor
  // (e.g. /tmp); independently check its child before traversing.
  if (uid !== null) {
    const owner = info.uid === uid || info.uid === 0
    const writable = Boolean(info.mode & 0o022)
    const sticky = Boolean(info.mode & 0o1000)
    if (!owner || (writable && !sticky)) throw notPrivate(dir)
    if (privateRoot && (info.uid !== uid || (info.mode & 0o077))) throw notPrivate(dir)
  }
  // Windows ACLs cannot be proved by POSIX mode bits; symlinks/junctions
  // are still refused. Native ACL qualification remains separate.
}
async function createDirectory(dir) {
  try {
    await mkdir(dir, { mode: 0o700 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
}
export async function privateWorkRoot(work) {
  const absolute = path.resolve(work)
  const root = path.parse(absolute).root
  if (absolute === root) throw notPrivate(absolute)
  await checkedDirectory(root)
  const parts = absolute.slice(root.length).split(path.sep).filter(Boolean)
  let dir = root
  for (let i = 0; i < parts.length; i += 1) {
    dir = path.join(dir, parts[i])
    const options = { privateRoot: i === parts.length - 1 }
    try {
      await checkedDirectory(dir, options)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      await createDirectory(dir)
      await checkedDirectory(dir, options)
    }
  }
  return absolute
}
export async function privateCacheDirectory(dir) {
  try {
    await checkedDirectory(dir, { privateRoot: true })
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    await createDirectory(dir)
    await checkedDirectory(dir, { privateRoot: true })
  }
  return dir
}
