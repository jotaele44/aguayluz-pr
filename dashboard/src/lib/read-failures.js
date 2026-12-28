// What a failed read of the API means for whoever asked. It has a module of its own, because tests replace parts of the
// API modules.

/**
 * The last argument of a reader that answers a failed read with an empty list, which lets a page go on: with it the
 * reader throws. A read whose answer is kept under a query key that several pages share needs it: an empty list in that
 * place would tell each of them, the map included, that there is nothing.
 */
export const REQUIRED = Object.freeze({ required: true })

/** An answer that came and is not what was asked for: a failed read like any other. */
export const unreadable = (what) => Object.assign(new Error(`The answer to ${what} is not readable`), { reason: 'unreadable' })

/**
 * The code for an error thrown by one of the readers: `network` (no answer), `http_<status>`, `unreadable` (an answer
 * that is not what it should be), `offline` (the saved copy of the app was made without this data), or the `reason`
 * that the error brings along.
 */
export function reasonOf(error) {
  if (error?.reason) return error.reason
  const message = String(error?.message ?? error ?? '')
  const [, status] = /\bHTTP (\d{3})\b/.exec(message) ?? []
  if (status) return `http_${status}`
  if (error instanceof SyntaxError || message.includes('returned invalid JSON')) return 'unreadable'
  return message.startsWith('Offline snapshot') ? 'offline' : 'network'
}
