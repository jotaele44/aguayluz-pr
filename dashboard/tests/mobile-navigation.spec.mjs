import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

// gui-parity.spec.mjs runs at desktop width, where the glass navigation panel is open
// by default. Below 768px the panel is a full-screen overlay that starts closed, so
// this spec walks the phone path (open button -> row or sub-link) and checks the
// overlay closes again.

function findRepositoryRoot(start) {
  let current = start;
  while (current !== path.dirname(current)) {
    if (fs.existsSync(path.join(current, ".federation", "gui-capabilities.json"))) {
      return current;
    }
    current = path.dirname(current);
  }
  throw new Error("Could not locate .federation/gui-capabilities.json");
}

const repositoryRoot = findRepositoryRoot(path.dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(
  fs.readFileSync(path.join(repositoryRoot, ".federation", "gui-capabilities.json"), "utf8"),
);
const manifestRoutes = [
  ...new Set(
    manifest.capabilities
      .filter((c) => c.status === "active" && c.classification !== "internal")
      .flatMap((c) => c.frontend?.e2e_routes ?? []),
  ),
].sort();

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const drawer = (page) => page.getByRole("complementary", { name: "Navigation" });
const openDrawer = async (page) => {
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(drawer(page)).toBeVisible();
};

test("every manifest route is reachable from the mobile overlay", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(drawer(page)).toHaveCount(0);
  await openDrawer(page);

  const reachable = new Set(
    await drawer(page).locator("nav a[href]").evaluateAll((links) => links.map((a) => a.getAttribute("href"))),
  );

  expect(manifestRoutes.length).toBeGreaterThan(0);
  expect(manifestRoutes.filter((route) => !reachable.has(route))).toEqual([]);
});

test("overlay link, close, escape and swipe-free reopen behave on a phone", async ({ page }) => {
  const runtimeFailures = [];
  page.on("pageerror", (error) => runtimeFailures.push(`page error: ${error.message}`));

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await openDrawer(page);
  await expect(drawer(page).getByRole("heading", { name: "Monitor" })).toBeVisible();
  await expect(drawer(page).getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");

  // Following a sub-link closes the overlay.
  await drawer(page).getByRole("link", { name: /NWS Hydromet/ }).click();
  await expect(page).toHaveURL(/\/hydromet\/?$/);
  await expect(drawer(page)).toHaveCount(0);

  // Reopening shows the current page marked.
  await openDrawer(page);
  await expect(drawer(page).getByRole("link", { name: "NWS Hydromet" })).toHaveAttribute("aria-current", "page");

  await drawer(page).getByRole("button", { name: "Close navigation" }).click();
  await expect(drawer(page)).toHaveCount(0);

  await openDrawer(page);
  await page.keyboard.press("Escape");
  await expect(drawer(page)).toHaveCount(0);

  expect(runtimeFailures, runtimeFailures.join("\n")).toEqual([]);
});

for (const width of [430, 393, 390, 375]) {
  test(`grid monitor remains usable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/grid-status', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Electric Grid Monitor' })).toBeVisible();
    await expect(page.locator('[data-testid^="grid-metric-"]')).toHaveCount(5);
    await expect(page.locator('body')).toContainText(/Production certification: WITHHELD/);
    const layout = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth,
    }));
    expect(layout.content, `horizontal page overflow at ${width}px`).toBeLessThanOrEqual(layout.viewport + 2);
    await openDrawer(page);
    await expect(drawer(page).getByRole('link', { name: 'Electric Grid' })).toBeVisible();
  });
}
