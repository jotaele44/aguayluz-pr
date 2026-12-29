// Who is at the screen. The desktop launcher writes this object into every page it serves; a page served by anything
// else has none, and then the server alone decides what may be written.

/** `{ mode: 'guest' | 'operator' | null, guest }`. An unknown mode counts as none. */
export function readSession(scope = globalThis) {
  const mode = scope?.__PRII_SESSION__?.mode
  return { mode: mode === 'guest' || mode === 'operator' ? mode : null, guest: mode === 'guest' }
}
