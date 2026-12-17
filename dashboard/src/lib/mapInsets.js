// How much of each edge of the /map backdrop the floating chrome covers, in CSS
// pixels. The map is never resized when chrome opens or closes; it is told what
// is covered, and its controls, panels and camera moves use the part a person
// can see.
//
// App-local on purpose: @pr-federation/react ships the same helpers
// (FEDERATION_NO_INSETS, federationInsetOffset) in releases newer than the 0.4.0
// this dashboard pins. Replace these with the package's when the pin moves.

export const NO_INSETS = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 })

const px = (value) => {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : 0
}

/** Insets with every edge present and non-negative. */
export function insetPadding(insets) {
  return { top: px(insets?.top), right: px(insets?.right), bottom: px(insets?.bottom), left: px(insets?.left) }
}

/** The `[x, y]` offset that centres a camera target in the uncovered area. */
export function insetOffset(insets) {
  const { top, right, bottom, left } = insetPadding(insets)
  return [(left - right) / 2, (top - bottom) / 2]
}

export function sameInsets(a, b) {
  return a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left
}
