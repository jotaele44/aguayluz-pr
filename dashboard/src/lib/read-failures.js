// Why the last read of an address failed. Many readers of the API answer a failed read with an empty list, which lets
// a page go on, but an empty list says "there is nothing". Whoever has to tell the two apart, such as the map, asks
// here.
//
// A reason is a code: `network` (no answer), `http_<status>`, or `offline` (the saved copy of the app was made without
// this data). It has a module of its own, because tests replace parts of the API modules.

const failures = new Map()

/** The outcome of a read; without a reason it went well. */
export function noteRead(path, reason = null) {
  if (reason) failures.set(path, { reason, at: Date.now() })
  else failures.delete(path)
}

/**
 * The code of the failure, or null when the last read of this address went well or there was none. `until`, a time in
 * ms, leaves out a later failure: that one says nothing about an answer somebody has had since then.
 */
export function readFailure(path, until = Infinity) {
  const failure = failures.get(path)
  return failure && failure.at <= until ? failure.reason : null
}

/** The code for an error thrown by one of the readers. */
export function reasonOf(error) {
  if (error?.reason) return error.reason
  const message = String(error?.message ?? error ?? '')
  const [, status] = /\bHTTP (\d{3})\b/.exec(message) ?? []
  if (status) return `http_${status}`
  return message.startsWith('Offline snapshot') ? 'offline' : 'network'
}
