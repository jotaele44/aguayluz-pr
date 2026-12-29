// The map keeps the layers and the view a person chose, and these suites share one server: what one test switches on,
// the next would find switched on, and so would the second try of a failed test. With this, the server says that it has
// no place to keep them. The page then uses its own browser's storage, which is empty for each test.
// `gis-workspace.spec.mjs` tests the keeping itself.
export const freshMap = ({ page }) => page.route((url) => url.pathname === "/gis-workspace/preferences", (route) => route.fulfill({
  headers: { "access-control-allow-origin": "*" },
  json: { enabled: false, reason: "no_user_workspace", preferences: null, saved_at: null },
}));
