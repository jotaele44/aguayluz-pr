import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

// gui-parity.spec.mjs runs at desktop width, where the glass navigation panel is open
// by default. Below 768px the panel is a full-screen overlay that starts closed, so
// this spec walks the phone path (open button -> row or sub-link) and checks the
// overlay closes again. It also checks how the panel moves, what it covers and what
// can take focus, on a phone and from 768px, and what the map view, which stays mounted
// behind the other pages, may do to them and to the panel.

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

// The map view stays mounted while other pages are shown (WorkspaceHost.jsx). The dev server
// serves every module under its own path, so a test about the frame around the map can put this
// small page in the place of MapPage, which takes long to start and needs all the data.
const MAP_PAGE = /\/src\/pages\/MapPage\.jsx(\?|$)/;
const STAND_IN = `
  import { useSidebar } from "/src/contexts/SidebarContext.jsx";
  import { setShell } from "/src/components/gis-workspace/shell.js";
  export default function MapPage({ active }) {
    window.map = { active, sidebar: useSidebar(), setShell };
    if (window.breakTheMap) throw new Error("no such layer");
    return "map stand-in";
  }`;
// A page of text without a single control, so that <main> itself has to scroll and be a tab stop.
const TEXT_PAGE = `export default function AnalyticsPage() { return "words ".repeat(20000); }`;
const serve = (page, path, body) => page.route(path, (route) => route.fulfill({ contentType: "text/javascript", body }));

const host = (page) => page.getByTestId("gw-host");
// The address changes first; the old page stays in view until the new one is ready to be shown.
const shown = async (page, name, path) => {
  await expect(page).toHaveURL(new RegExp(`${path}/?$`));
  await expect(page.getByRole("link", { name, exact: true })).toHaveAttribute("aria-current", "page", { timeout: 30_000 });
};
const go = async (page, name, path) => {
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: true }).click();
  await shown(page, name, path);
};
const openMap = async (page) => {
  await expect(page.locator('[data-map-ready="true"]')).toBeVisible({ timeout: 90_000 });
};
const choice = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("fd-sidebar:aguayluz-pr"))?.desktopOpen);
const rect = (locator) => locator.evaluate((e) => {
  const { left, top, right, bottom } = e.getBoundingClientRect();
  return [left, top, right, bottom].map(Math.round);
});
// Tries to focus every control below an element, and names those that took the focus.
const takesFocus = (locator) => locator.evaluate((e) => {
  const before = document.activeElement;
  const taken = [...e.querySelectorAll("a[href], button, input, select, [tabindex], canvas")]
    .filter((control) => { control.focus(); return document.activeElement === control; })
    .map((control) => control.outerHTML.slice(0, 80));
  before.focus?.();
  return taken;
});
// What lies in an element and is in Chromium's own accessibility tree. Playwright's roles do not
// know about `inert`.
const announced = async (page, selector) => {
  const client = await page.context().newCDPSession(page);
  const { root } = await client.send("DOM.getDocument", { depth: 0 });
  const { nodeId } = await client.send("DOM.querySelector", { nodeId: root.nodeId, selector });
  const { node } = await client.send("DOM.describeNode", { nodeId, depth: -1 });
  const inside = new Set();
  (function collect(n) { inside.add(n.backendNodeId); n.children?.forEach(collect); })(node);
  const { nodes } = await client.send("Accessibility.getFullAXTree");
  await client.detach();
  return nodes.filter((n) => !n.ignored && inside.has(n.backendDOMNodeId)).map((n) => `${n.role?.value} ${n.name?.value}`);
};

test.describe("the map view behind the other pages, from 768px", () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test("one map lives on through a visit to another page, where nothing of it is seen, focused or announced", async ({ page }) => {
    test.setTimeout(240_000);
    const failures = [];
    page.on("pageerror", (error) => failures.push(error.message));
    await page.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      window.webglCanvases = new Set();
      HTMLCanvasElement.prototype.getContext = function count(kind, ...rest) {
        const context = getContext.call(this, kind, ...rest);
        // The map library asks small canvases outside the page what the graphics card can do.
        if (context && /webgl/.test(kind) && this.classList.contains("maplibregl-canvas")) window.webglCanvases.add(this);
        return context;
      };
    });
    await page.goto("/map", { waitUntil: "domcontentloaded" });
    await openMap(page);
    const canvas = page.locator(".maplibregl-canvas");
    await canvas.evaluate((e) => { window.firstCanvas = e; });
    const size = await rect(canvas);
    expect(await takesFocus(host(page))).not.toEqual([]);
    expect((await announced(page, ".gw-host")).length).toBeGreaterThan(20);

    await go(page, "Assets", "/assets");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Assets");
    await expect(page.getByRole("row").nth(1)).toBeVisible({ timeout: 30_000 });

    // Seen: neither the map nor its attribution, which the library makes visible by itself.
    await expect(host(page)).toHaveCount(1);
    expect(await host(page).evaluate((e) => [e.hasAttribute("inert"), getComputedStyle(e).visibility, getComputedStyle(e).opacity, getComputedStyle(e).display]))
      .toEqual([true, "hidden", "0", "block"]);
    await expect(page.locator(".maplibregl-ctrl-attrib")).toHaveCount(1);
    const hits = await page.evaluate(() => {
      const found = new Set();
      for (let x = 5; x < innerWidth; x += 25) for (let y = 5; y < innerHeight; y += 25) for (const e of document.elementsFromPoint(x, y)) if (e.closest(".gw-host")) found.add(e.className);
      return [...found];
    });
    expect(hits).toEqual([]);
    const painted = () => page.locator("main").screenshot({ animations: "disabled", caret: "hide" });
    const withMap = await painted();
    await host(page).evaluate((e) => { e.style.clipPath = "inset(50%)"; });
    expect(withMap.equals(await painted()), "the hidden map changes the picture of the page").toBe(true);
    await host(page).evaluate((e) => { e.style.clipPath = ""; });

    // Focused.
    expect(await takesFocus(host(page))).toEqual([]);

    // Announced.
    expect(await announced(page, ".gw-host")).toEqual([]);
    expect((await announced(page, "main")).length).toBeGreaterThan(20);

    await go(page, "Map", "/map");
    await expect(page.locator('[data-map-ready="true"]')).toBeVisible();
    expect(await page.evaluate(() => [window.webglCanvases.size, document.querySelector(".maplibregl-canvas") === window.firstCanvas, window.firstCanvas.isConnected])).toEqual([1, true, true]);
    expect(await rect(canvas)).toEqual(size);
    expect(await host(page).evaluate((e) => [e.hasAttribute("inert"), getComputedStyle(e).visibility, getComputedStyle(e).opacity])).toEqual([false, "visible", "1"]);
    expect(failures).toEqual([]);
  });

  test("the other pages scroll by wheel and by keyboard as if the map had never been opened", async ({ page }) => {
    test.setTimeout(240_000);
    await serve(page, /\/src\/pages\/AnalyticsPage\.jsx(\?|$)/, TEXT_PAGE);
    // What scrolled, and how far, when it has come to rest.
    const scrolled = async () => {
      const read = () => page.evaluate(() => [...document.querySelectorAll("main, main *")]
        .filter((e) => !e.closest(".gw-host") && (e.scrollTop || e.scrollLeft))
        .map((e) => `${e.getAttribute("aria-label") ?? e.tagName} ${Math.round(e.scrollLeft)},${Math.round(e.scrollTop)}`).join(" | "));
      let last;
      await expect.poll(async () => {
        const now = await read();
        const rested = now !== "" && now === last;
        last = now;
        return rested;
      }, { intervals: [150] }).toBe(true);
      return last;
    };
    const measure = async (name, path, focus) => {
      await go(page, name, path);
      const target = focus(page);
      await expect(target).toBeVisible({ timeout: 30_000 });
      const main = page.getByRole("main");
      const box = await main.evaluate((e) => [e.scrollWidth, e.scrollHeight, e.clientWidth, e.clientHeight, getComputedStyle(e).overflowY]);
      const tabStop = await main.getAttribute("tabindex");
      await target.focus();
      await expect(target).toBeFocused();
      await page.keyboard.press("PageDown");
      const byKey = await scrolled();
      const { x, y, width, height } = await main.boundingBox();
      await page.mouse.move(x + width / 2, y + height / 2);
      await page.mouse.wheel(0, 240);
      await expect.poll(scrolled).not.toBe(byKey);
      return { box, tabStop, byKey, byWheel: await scrolled() };
    };
    const assets = () => measure("Assets", "/assets", (p) => p.getByRole("row").nth(1));
    const text = () => measure("Analytics", "/analytics", (p) => p.getByRole("main"));

    await page.goto("/", { waitUntil: "domcontentloaded" });
    const [assetsBefore, textBefore] = [await assets(), await text()];
    expect(assetsBefore.tabStop).toBeNull();
    expect(textBefore.tabStop).toBe("0");
    expect(textBefore.byKey).toMatch(/^MAIN 0,\d+$/);
    await expect(host(page)).toHaveCount(0);

    await go(page, "Map", "/map");
    await openMap(page);
    expect(await assets()).toEqual(assetsBefore);
    expect(await text()).toEqual(textBefore);
    await expect(host(page)).toHaveCount(1);
  });

  test("a map view that breaks behind another page leaves that page usable, and can be started again", async ({ page }) => {
    await serve(page, MAP_PAGE, STAND_IN);
    await page.goto("/map", { waitUntil: "domcontentloaded" });
    await expect(host(page)).toContainText("map stand-in");
    await page.evaluate(() => { window.breakTheMap = true; });
    await go(page, "Assets", "/assets");
    await expect(host(page)).toContainText("Map unavailable: no such layer");
    await expect(page.getByRole("alert")).toHaveCount(0);

    const search = page.getByPlaceholder(/Search asset/);
    await search.fill("ponce");
    await expect(search).toHaveValue("ponce");
    await go(page, "Alerts", "/alerts");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    await go(page, "Map", "/map");
    await expect(page.getByRole("alert")).toContainText("Map unavailable: no such layer");
    await page.evaluate(() => { window.breakTheMap = false; });
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(host(page)).toContainText("map stand-in");
    expect(await page.evaluate(() => window.breakTheMap), "the page was not loaded again for that").toBe(false);
  });

  test("a map view whose code did not arrive says so, and trying again gets it", async ({ page }) => {
    await page.route(MAP_PAGE, (route) => route.abort());
    await page.goto("/map", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("alert")).toContainText("Map unavailable");
    await go(page, "Alerts", "/alerts");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await go(page, "Map", "/map");

    await page.unroute(MAP_PAGE);
    await serve(page, MAP_PAGE, STAND_IN);
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(host(page)).toContainText("map stand-in");
  });

  test("the map view has a heading and a name in both languages", async ({ page }) => {
    await serve(page, MAP_PAGE, STAND_IN);
    await page.goto("/map", { waitUntil: "domcontentloaded" });
    for (const [lang, heading, region] of [["en", "Map workspace", "Map of Puerto Rico"], ["es-PR", "Espacio de trabajo del mapa", "Mapa de Puerto Rico"]]) {
      await page.evaluate((value) => { document.documentElement.lang = value; }, lang);
      await expect(page.getByRole("region", { name: region, exact: true })).toHaveCount(1);
      await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toHaveCount(1);
      const { width, height } = await page.getByRole("heading", { level: 1 }).boundingBox();
      expect([width, height], "the heading is for screen readers only").toEqual([1, 1]);
    }
  });
});

test.describe("the navigation panel over the map, from 768px", () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  const start = async (page) => {
    await serve(page, MAP_PAGE, STAND_IN);
    await page.goto("/map", { waitUntil: "domcontentloaded" });
    await expect(host(page)).toContainText("map stand-in");
    await expect(drawer(page)).toBeVisible();
  };
  const giveRoom = (page) => page.evaluate(() => {
    window.panelsClosed = 0;
    window.map.sidebar.yieldSidebar(() => { window.panelsClosed += 1; });
  });
  const closeButton = (page) => drawer(page).getByRole("button", { name: "Close navigation" });
  const openButton = (page) => page.getByRole("button", { name: "Open navigation" });
  const settled = (page) => expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a instanceof CSSTransition).length)).toBe(0);

  for (const reducedMotion of ["no-preference", "reduce"]) {
    test(`it covers its own toggle, takes the focus and gives it back, and moves neither the map nor the page (motion: ${reducedMotion})`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion });
      await start(page);
      await settled(page);
      const boxes = async () => Object.fromEntries(await Promise.all([".gw-host", "main", ".ayl-page", ".ayl-header", ".ayl-strip"].map(async (s) => [s, await rect(page.locator(s))])));
      const open = await boxes();
      expect(open[".gw-host"]).toEqual([0, 0, 1280, 800]);
      expect(open.main[0]).toBe(0);
      const panelEdge = (await rect(page.locator(".glass-sidebar")))[2];
      // What the panel would cover starts at its edge: the workspace's controls and the figures.
      const starts = () => page.evaluate(() => [".ayl-header-slot", ".ayl-strip > *"].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().left)));
      expect(Math.min(...await starts())).toBeGreaterThanOrEqual(panelEdge);

      // The button under the panel is gone, so there is one to close it, and nothing takes the focus by itself.
      await expect(page.getByRole("button", { name: "Close navigation" })).toHaveCount(1);
      expect(await rect(closeButton(page)).then(([l, t, r, b]) => [r - l, b - t])).toEqual([44, 44]);
      expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);

      await closeButton(page).click();
      await expect(drawer(page)).toHaveCount(0);
      await expect(openButton(page)).toBeFocused();
      await settled(page);
      expect(await boxes()).toEqual(open);
      expect(Math.max(...await starts())).toBeLessThan(panelEdge);

      await openButton(page).press("Enter");
      await expect(closeButton(page)).toBeFocused();
      await page.keyboard.press("Control+Backslash");
      await expect(openButton(page)).toBeFocused();
    });
  }

  test("with reduced motion nothing around the map slides either", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await start(page);
    const still = () => page.evaluate(() => [".ayl-strip", ".gw-host", ".ayl-brand"].map((s) => getComputedStyle(document.querySelector(s)).transitionProperty));
    expect(await still()).toEqual(["none", "none", "none"]);
    await closeButton(page).click();
    expect(await still()).toEqual(["none", "none", "none"]);
  });

  test("a panel of the map closes it for a while, and the remembered choice stays as it was", async ({ page }) => {
    await start(page);
    await expect.poll(() => choice(page)).toBe(true);

    // The focus is somewhere else, so it stays there.
    await giveRoom(page);
    await expect(drawer(page)).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
    expect(await choice(page)).toBe(true);
    await expect(openButton(page)).toHaveAttribute("aria-expanded", "false");

    // The toggle brings it back and closes what needed the room.
    await openButton(page).click();
    await expect(drawer(page)).toBeVisible();
    expect(await page.evaluate(() => window.panelsClosed)).toBe(1);
    expect(await choice(page)).toBe(true);

    await go(page, "Assets", "/assets");
    await expect(drawer(page)).toBeVisible();
    expect(await choice(page)).toBe(true);

    // The focus is in the panel, so it goes to the toggle. Another page has the panel back at once.
    await go(page, "Map", "/map");
    await giveRoom(page);
    await expect(drawer(page)).toHaveCount(0);
    await expect(openButton(page)).toBeFocused();
    expect(await choice(page)).toBe(true);
    await page.goBack();
    await expect(drawer(page)).toBeVisible();
    await shown(page, "Assets", "/assets");
    expect(await choice(page)).toBe(true);
    expect(await page.evaluate(() => window.panelsClosed)).toBe(0);
  });

  test("map only hides the frame and brings it back as it was, on the map alone", async ({ page }) => {
    await start(page);
    await settled(page);
    const main = await rect(page.getByRole("main"));
    const seen = () => page.evaluate(() => [".ayl-header", ".ayl-strip", ".glass-sidebar"].map((s) => getComputedStyle(document.querySelector(s)).visibility));
    await page.evaluate(() => window.map.setShell({ mapOnly: true }));
    await expect(page.getByRole("button", { name: "Ask AI" })).toHaveCount(0);
    await expect.poll(seen).toEqual(["hidden", "hidden", "hidden"]);
    expect(await rect(page.getByRole("main"))).toEqual(main);

    await page.evaluate(() => window.map.setShell({ mapOnly: false }));
    await expect.poll(seen).toEqual(["visible", "visible", "visible"]);
    await expect(page.getByRole("button", { name: "Ask AI" })).toBeVisible();

    await page.evaluate(() => window.map.setShell({ mapOnly: true }));
    await page.goto("/map", { waitUntil: "domcontentloaded" });
    await expect.poll(seen).toEqual(["visible", "visible", "visible"]);
  });

  test("the assistant stands clear of the map's panels and of the buttons of the desktop window", async ({ page }) => {
    await start(page);
    const launcher = page.getByRole("button", { name: "Ask AI" });
    const [, , right, bottom] = await rect(launcher);
    expect([right, bottom]).toEqual([1260, 780]);
    await page.evaluate(() => window.map.setShell({ insets: { top: 0, right: 332, bottom: 272, left: 60 } }));
    await expect.poll(() => rect(launcher).then((r) => r.slice(2))).toEqual([928, 508]);
    await launcher.click();
    const answers = page.getByRole("button", { name: "Close assistant" }).locator("xpath=ancestor::div[contains(@class, 'rounded-xl')][1]");
    const [left, top, , foot] = await rect(answers);
    expect([left >= 0, top >= 0, foot <= (await rect(launcher))[1]]).toEqual([true, true, true]);
    for (const control of [launcher, page.getByRole("button", { name: "Close assistant" }), page.getByRole("button", { name: "Send question" }), page.getByPlaceholder(/Ask about/)]) {
      const [l, t, r, b] = await rect(control);
      expect(Math.min(r - l, b - t)).toBeGreaterThanOrEqual(44);
    }

    await page.evaluate(() => {
      window.map.setShell({ insets: { top: 0, right: 0, bottom: 0, left: 0 } });
      window.pywebview = {};
      window.dispatchEvent(new Event("pywebviewready"));
    });
    // The desktop window draws in the last 72px.
    await expect.poll(() => rect(launcher).then((r) => r[3])).toBeLessThanOrEqual(800 - 72);
    await go(page, "Assets", "/assets");
    expect((await rect(launcher))[3]).toBeLessThanOrEqual(800 - 72);
  });
});

test("the open navigation of a phone makes the map view inert", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto("/map", { waitUntil: "domcontentloaded" });
  await openMap(page);
  expect(await takesFocus(host(page))).not.toEqual([]);
  await openDrawer(page);
  expect(await page.locator(".ayl-page").evaluate((e) => [e.hasAttribute("inert"), e.contains(document.querySelector(".gw-host"))])).toEqual([true, true]);
  expect(await takesFocus(host(page))).toEqual([]);
  expect(await announced(page, ".gw-host")).toEqual([]);
  await expect(drawer(page).getByRole("button", { name: "Close navigation" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Open navigation" })).toBeFocused();
  expect(await takesFocus(host(page))).not.toEqual([]);
});
