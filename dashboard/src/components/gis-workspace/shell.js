// What the page around the map (header, navigation panel, assistant) and the map workspace
// tell each other. It is a small store outside React, so that the page shell, which every page
// downloads, does not have to import the map.
//
// headerSlot  the element in the header that takes the workspace's controls; null off the map
// mapOnly     the person has hidden everything but the map
// insets      how much of each edge of the window the workspace covers, in CSS pixels
import { useSyncExternalStore } from 'react'
import { NO_INSETS, sameInsets } from './frame/overlayParts'

const START = Object.freeze({ headerSlot: null, mapOnly: false, insets: NO_INSETS })
const listeners = new Set()
let state = START

export const getShell = () => state

export function subscribeShell(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// Insets are measured again and again while something slides: the same numbers wake nobody.
export function setShell(patch) {
  const next = { ...state, ...patch }
  if (sameInsets(next.insets, state.insets)) next.insets = state.insets
  if (Object.keys(START).every((key) => next[key] === state[key])) return
  state = next
  for (const listener of [...listeners]) listener()
}

// A ref callback. It is always the same function, so React calls it only when the element
// comes or goes, and it returns nothing, because React takes a returned function for a cleanup.
export function setHeaderSlot(node) {
  setShell({ headerSlot: node })
}

// The selector returns a part of the state, never a new object: React compares by identity.
export function useShell(selector) {
  return useSyncExternalStore(subscribeShell, () => selector(state))
}

// Escape closes an open menu before anything else. Whoever draws a menu marks it with
// `data-gw-menu`, so that the workspace's key handler can leave the key to that menu.
export const menuIsOpen = () => document.querySelector('[data-gw-menu]') !== null

// The desktop window draws two buttons of its own over the page, in the bottom right corner.
// Nothing of ours may sit in that corner there. The window announces itself after the page has loaded.
export const NATIVE_CORNER = Object.freeze({ width: 260, height: 72 })

function subscribeNative(listener) {
  window.addEventListener('pywebviewready', listener)
  return () => window.removeEventListener('pywebviewready', listener)
}

export function useNativeWindow() {
  return useSyncExternalStore(subscribeNative, () => Boolean(window.pywebview))
}
