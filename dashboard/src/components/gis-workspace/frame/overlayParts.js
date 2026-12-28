// The only module of the workspace that imports from the shared design system. The
// pinned release is a release candidate: a renamed part or a changed default is
// adjusted here and nowhere else. Using these parts does not adopt the shared shell.
export {
  FederationOverlayPanel as OverlayPanel,
  FederationOverlayToggle as OverlayToggle,
  federationOverlayPanelId as overlayPanelId,
  federationOverlayToggleId as overlayToggleId,
  FEDERATION_NO_INSETS as NO_INSETS,
  federationInsetPadding as insetPadding,
  federationInsetOffset as insetOffset,
} from '@pr-federation/react'

// Insets say how much of each edge of the map is covered, in CSS pixels. The map is
// never resized when something opens over it; it is told what is covered.
export function sameInsets(a, b) {
  return a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left
}
