import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

// gui-parity.spec.mjs runs at desktop width, where the glass navigation panel is open
// by default. Below 768px the panel is a full-screen overlay that starts closed, so
// this spec walks the phone path (open button -> row or sub-link) and checks the
// overlay closes again. It also checks how the panel moves, what it covers and what
// can take focus, on a phone and from 768px.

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

// The panel's motion comes from one design-system variable that holds a time and
// an easing. Adding a second easing after it voids the whole transition without any
// error, so these tests read what the browser computed instead of the style sheet.
const motion = (page) => page.evaluate(() => {
  const read = (selector) => {
    const style = getComputedStyle(document.querySelector(selector));
    const durations = style.transitionDuration.split(", ");
    const easings = style.transitionTimingFunction.split(/, (?=[a-z])/);
    return Object.fromEntries(style.transitionProperty.split(", ").map((name, i) => [name, `${durations[i % durations.length]} ${easings[i % easings.length]}`]));
  };
  const row = getComputedStyle(document.querySelector(".glass-sidebar .glass-row"));
  return { panel: read(".glass-sidebar"), column: read(".ayl-page"), row: [row.animationName, `${row.animationDuration} ${row.animationTimingFunction}`] };
});
// Opening shows the panel at once, so that its close button can take focus; closing
// keeps it visible until the slide has ended.
const SLIDE = "0.32s cubic-bezier(0.32, 0.72, 0, 1)";
const OPENING = { transform: SLIDE, opacity: SLIDE };
const CLOSING = { ...OPENING, visibility: SLIDE };
const COLUMN = { "padding-left": SLIDE };

test("the navigation overlay slides in and out on a phone", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: "Open navigation" })).toBeVisible();
  expect((await motion(page)).panel).toEqual(CLOSING);
  await openDrawer(page);
  expect(await motion(page)).toEqual({ panel: OPENING, column: COLUMN, row: ["glass-row", SLIDE] });
});

test("nothing outside the open overlay is shown over it or takes focus on a phone", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const assistant = page.getByRole("button", { name: "Ask AI" });
  const closeAssistant = page.getByRole("button", { name: "Close assistant" });
  await assistant.click();
  await expect(closeAssistant).toBeVisible();
  await openDrawer(page);
  await expect(assistant).toHaveCount(0);
  await expect(closeAssistant).toHaveCount(0);
  await expect(drawer(page).getByRole("button", { name: "Close navigation" })).toBeFocused();

  const outside = [];
  for (let i = 0; i < 60; i += 1) {
    await page.keyboard.press("Tab");
    const where = await page.evaluate(() => {
      const active = document.activeElement;
      return active === document.body || active.closest(".glass-sidebar") ? null : active.outerHTML.slice(0, 120);
    });
    if (where) outside.push(where);
  }
  expect(outside).toEqual([]);

  await page.keyboard.press("Escape");
  await expect(assistant).toBeVisible();
});

// Radix draws a sheet and an open list on the document's body, above the page and with
// the focus held inside. A phone keyboard (or a narrow window) can open the navigation
// while one is open, so it has to close first.
for (const [what, role, open] of [
  ["sheet", "dialog", (page) => page.getByRole("row").nth(1).click()],
  ["filter list", "listbox", (page) => page.getByRole("combobox", { name: "Filter by asset type" }).click()],
]) {
  test(`an open ${what} closes when the navigation opens over it on a phone`, async ({ page }) => {
    await page.goto("/assets", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("row").nth(1)).toBeVisible();
    await open(page);
    await expect(page.getByRole(role)).toBeVisible();

    await page.keyboard.press("Control+Backslash");
    await expect(drawer(page)).toBeVisible();
    await expect(page.getByRole(role)).toHaveCount(0);
    await expect(drawer(page).getByRole("button", { name: "Close navigation" })).toBeFocused();
    await drawer(page).getByRole("link", { name: "Overview" }).click();
    await expect(page).toHaveURL(/\/$/);
  });
}

test("the open overlay takes the focus with reduced motion too", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await openDrawer(page);
  await expect(drawer(page).getByRole("button", { name: "Close navigation" })).toBeFocused();
});

test.describe("from 768px", () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test("the panel slides both ways, its rows rise, and its layer comes from the design system", async ({ page }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(drawer(page)).toBeVisible();
    expect(await motion(page)).toEqual({ panel: OPENING, column: COLUMN, row: ["glass-row", SLIDE] });

    await page.getByRole("button", { name: "Close navigation" }).click();
    expect((await motion(page)).panel).toEqual(CLOSING);
    await expect(drawer(page)).toHaveCount(0);

    const layers = () => page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      return {
        panel: getComputedStyle(document.querySelector(".glass-sidebar")).zIndex,
        assistant: [...document.querySelectorAll("button")].filter((b) => /^(Ask AI|Close assistant)$/.test(b.getAttribute("aria-label") ?? b.textContent.trim())).map((b) => getComputedStyle(b.closest(".fixed")).zIndex),
        overlay: root.getPropertyValue("--fd-layer-overlay").trim(),
        drawer: root.getPropertyValue("--fd-layer-drawer").trim(),
      };
    });
    await page.getByRole("button", { name: "Ask AI" }).click();
    const wide = await layers();
    expect(wide.panel).toBe(wide.overlay);
    expect(wide.assistant).toEqual([wide.overlay, wide.overlay]);
    await page.setViewportSize({ width: 600, height: 800 });
    await expect.poll(async () => (await layers()).panel).toBe(wide.drawer);
  });

  test("crossing 768px swaps the layout at once", async ({ page }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(drawer(page)).toBeVisible();
    // The rows have finished rising. (Loading indicators on the page never end.)
    await page.waitForFunction(() => !document.getAnimations().some((a) => a.playState !== "finished" && a.effect?.target?.closest?.(".glass-sidebar")));
    await page.evaluate(() => {
      window.__slides = [];
      document.addEventListener("transitionrun", (event) => {
        if (event.target.matches(".glass-sidebar, .ayl-page")) window.__slides.push(`${event.target.className.split(" ")[0]} ${event.propertyName}`);
      }, true);
      document.addEventListener("animationstart", (event) => {
        if (event.animationName === "glass-row") window.__slides.push("row rises");
      }, true);
    });
    await page.setViewportSize({ width: 600, height: 800 });
    await expect(drawer(page)).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(drawer(page)).toBeVisible();
    expect(await page.evaluate(() => window.__slides)).toEqual([]);

    // Only the crossing is instant: a person's own toggle slides again.
    await page.getByRole("button", { name: "Close navigation" }).click();
    await expect.poll(() => page.evaluate(() => window.__slides.includes("glass-sidebar transform"))).toBe(true);
  });

  test("an overlay left open does not come back after a wide window", async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 800 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await openDrawer(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.locator(".ayl-page")).not.toHaveAttribute("inert");
    await page.setViewportSize({ width: 600, height: 800 });
    await expect(page.getByRole("button", { name: "Open navigation" })).toBeVisible();
    await expect(drawer(page)).toHaveCount(0);
  });

  // 125% zoom gives fractional widths. A 767px query in the code or the style sheet
  // would lay this page out half for a phone and half for a wide window.
  test("a width between 767px and 768px is a phone everywhere", async ({ page, baseURL }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.evaluate((src) => {
      document.body.innerHTML = `<iframe title="app" src="${src}/" style="width:900px;height:600px;zoom:1.25;border:0"></iframe>`;
    }, baseURL);
    const app = page.frameLocator("iframe");
    const panel = app.locator(".glass-sidebar");
    await expect(panel).toHaveAttribute("data-open", "true");
    await page.locator("iframe").evaluate((e) => { e.style.width = "767.2px"; });
    await expect(panel).toHaveAttribute("data-open", "false");
    expect(await panel.evaluate((e) => [window.matchMedia("(min-width: 767.1px) and (max-width: 767.9px)").matches, Math.round(e.getBoundingClientRect().width)])).toEqual([true, 767]);
  });

  test("reduced motion switches every movement of the panel off", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(drawer(page)).toBeVisible();
    const still = () => page.evaluate(() => {
      const [panel, column, row] = [".glass-sidebar", ".ayl-page", ".glass-sidebar .glass-row"].map((s) => getComputedStyle(document.querySelector(s)));
      return [panel.transitionProperty, column.transitionProperty, row.animationName];
    });
    expect(await still()).toEqual(["none", "none", "none"]);
    await page.getByRole("button", { name: "Close navigation" }).click();
    expect(await still()).toEqual(["none", "none", "none"]);
  });

  test("narrowing the window leaves the field a person is typing in alone", async ({ page }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(drawer(page)).toBeVisible();
    await page.getByRole("button", { name: "Ask AI" }).click();
    const field = page.getByPlaceholder(/ask|question/i);
    await field.click();
    await page.keyboard.type("how many");
    await page.setViewportSize({ width: 731, height: 800 });
    await expect(drawer(page)).toHaveCount(0);
    await page.keyboard.type(" pumps");
    await expect(field).toHaveValue("how many pumps");
    await expect(drawer(page)).toHaveCount(0);
  });
});
