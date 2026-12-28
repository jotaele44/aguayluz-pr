import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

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

const here = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = findRepositoryRoot(here);
const backendUrl = "http://127.0.0.1:8000";
const manifest = JSON.parse(
  fs.readFileSync(
    path.join(repositoryRoot, ".federation", "gui-capabilities.json"),
    "utf8",
  ),
);

const routes = [
  ...new Set(
    manifest.capabilities
      .filter(
        (capability) =>
          capability.status === "active" && capability.classification !== "internal",
      )
      .flatMap((capability) => capability.frontend?.e2e_routes ?? []),
  ),
].sort();

test("manifest exposes at least one active GUI route", () => {
  expect(routes.length).toBeGreaterThan(0);
});

test("expired weather evidence is inspectable without a critical badge", async ({ page }) => {
  await page.route("**/alerts?*", async (route) => {
    await route.fulfill({ json: { total: 1, offset: 0, items: [{
      alert_id: "AYL_ALR_expiry_regression", module_id: "WEATHER_HAZARD",
      source_title: "Expired weather lifecycle regression", severity: 5,
      status: "closed", source_status: "active", is_critical: false,
      start_at: "2020-01-01T00:00:00Z", end_at: "2020-01-02T00:00:00Z",
      municipalities: ["Ponce"], evidence_tier: "T1",
    }] } });
  });
  await page.goto("/");
  await page.locator('a[href="/alerts"]').first().click();
  const row = page.getByRole("link").filter({ hasText: "Expired weather lifecycle regression" });
  await expect(row).toBeVisible();
  await expect(row).toContainText("closed");
  await expect(row.getByText("critical", { exact: true })).toHaveCount(0);
});

for (const route of routes) {
  test(`GUI route ${route} is rendered and discoverable`, async ({ page, request }) => {
    const runtimeFailures = [];
    page.on("pageerror", (error) => {
      runtimeFailures.push(`page error: ${error.message}`);
    });
    page.on("response", (response) => {
      if (response.status() >= 500) {
        runtimeFailures.push(`${response.status()} ${response.url()}`);
      }
    });

    if (route !== "/") {
      await page.goto("/", { waitUntil: "domcontentloaded" });
      const link = page.locator(`a[href="${route}"]`).first();
      await expect(
        link,
        `No clickable GUI navigation reaches ${route}`,
      ).toBeVisible();
      await link.click();
      await expect(page).toHaveURL(new RegExp(`${route.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/?$`));
    } else {
      await page.goto(route, { waitUntil: "domcontentloaded" });
    }

    await expect(page.locator("#root")).toBeVisible();
    await page.waitForTimeout(750);
    await expect(page.locator("body")).not.toContainText(
      /(?:something broke while rendering|page\s+not\s+found|route\s+not\s+found|404\s*—?\s*not\s+found)/i,
    );

    if (route === "/grid-status") {
      await expect(page.getByRole("heading", { name: "Electric Grid Monitor" })).toBeVisible();
      await expect(page.locator('[data-testid^="grid-metric-"]')).toHaveCount(5);
      await expect(page.locator("body")).toContainText(/Production certification: WITHHELD/);
      const gridResponse = await request.get(`${backendUrl}/grid/status`);
      expect(gridResponse.status()).toBe(200);
      const grid = await gridResponse.json();
      expect(grid.release_certified).toBe(false);
      expect(grid.source.verified_current).toBe(false);
      expect(Object.values(grid.measurements).every((value) => value === null)).toBe(true);
    }

    if (route === "/cave-karst") {
      await expect(page.getByRole("heading", { name: "Cave & Karst Monitor" })).toBeVisible();
      await expect(page.getByRole("note", { name: "Registry scope limitation" })).toContainText(/pilot/i);
      await expect(page.locator("body")).toContainText(/not a statewide cave census/i);
      await expect(page.locator("body")).toContainText(/precise coordinates are withheld/i);

      const summaryResponse = await request.get(`${backendUrl}/cave-karst/summary`);
      expect(summaryResponse.status()).toBe(200);
      const summary = await summaryResponse.json();
      expect(summary.scope.statewide_complete).toBe(false);
      expect(summary.scope.registry_scope).toEqual({ pilot: 4 });
      expect(summary.validation.ok).toBe(true);

      const assetsResponse = await request.get(`${backendUrl}/cave-karst/assets`);
      expect(assetsResponse.status()).toBe(200);
      const assets = await assetsResponse.json();
      expect(assets.total).toBe(4);
      expect(
        assets.items.every(
          (asset) => asset.coordinates_redacted && asset.lat === null && asset.lon === null,
        ),
      ).toBe(true);

      expect((await request.post(`${backendUrl}/cave-karst/summary`)).status()).toBe(405);
      expect(
        (
          await request.patch(
            `${backendUrl}/cave-karst/assets/AYL_KARST_CAMUY_PARK`,
            { data: { status: "open" } },
          )
        ).status(),
      ).toBe(405);
    }

    expect(runtimeFailures, runtimeFailures.join("\n")).toEqual([]);
  });
}

// ── monitoring vectors ────────────────────────────────────────────────────────
//
// The manifest-driven tests above only prove a route loads. They cannot notice that a
// newly registered reading vector is unselectable, or that selecting it throws — the
// dropdown defaults to `reservoir_elevation` and never touches the rest.
//
// Known limit, stated rather than papered over: the webServer above boots
// `server.backend.main:app` (the legacy app, whose /readings returns a bare array), and
// every data/*_readings.jsonl file is gitignored, so CI serves empty series. These tests
// therefore prove reachability, selectability and no-crash — not that data renders.
// Data correctness lives in tests/test_backend_readings_api.py against the canonical app.
const MONITORING_SERIES_LABELS = [
  ["groundwater", "Groundwater depth (discrete)"],
  ["rivers", "Annual peak streamflow"],
  ["rivers", "Annual peak stage"],
];

for (const [tab, label] of MONITORING_SERIES_LABELS) {
  test(`monitoring series "${label}" is selectable and renders`, async ({ page }) => {
    const runtimeFailures = [];
    page.on("pageerror", (error) => { runtimeFailures.push(`page error: ${error.message}`); });
    page.on("response", (response) => {
      if (response.status() >= 500) { runtimeFailures.push(`${response.status()} ${response.url()}`); }
    });

    await page.goto(`/monitoring?tab=${tab}`, { waitUntil: "domcontentloaded" });
    const picker = page.getByLabel("Monitoring series");
    await expect(picker).toBeVisible();
    await picker.click();

    const option = page.getByRole("option", { name: label });
    await expect(option, `"${label}" is not offered in the monitoring series picker`).toBeVisible();
    await option.click();

    // The series header echoes the label once the selection has taken effect.
    await expect(page.locator("#root")).toContainText(label);
    await page.waitForTimeout(500);
    expect(runtimeFailures, runtimeFailures.join("\n")).toEqual([]);
  });
}

test("water monitoring layer controls expose their fail-closed state", async ({ page }) => {
  await page.goto("/monitoring?tab=map", { waitUntil: "domcontentloaded" });

  const watersheds = page.getByRole("button", { name: /Watersheds & catchments/i });
  await expect(watersheds).toBeVisible();
  await watersheds.click();

  await expect(page.locator("#root")).toContainText("Watersheds & catchments");
  await expect(page.locator("#root")).toContainText("NOT CERTIFIABLE YET");
});

test("monitoring time range is a named radio group operable from the keyboard", async ({ page }) => {
  const runtimeFailures = [];
  page.on("pageerror", (error) => { runtimeFailures.push(`page error: ${error.message}`); });

  await page.goto("/monitoring", { waitUntil: "domcontentloaded" });
  const group = page.getByRole("radiogroup", { name: "Time range" });
  await expect(group).toBeVisible();
  await expect(group.getByRole("radio")).toHaveCount(4);

  const radio = (name) => group.getByRole("radio", { name, exact: true });
  const expectChosen = async (name) => {
    await expect(radio(name)).toHaveAttribute("aria-checked", "true");
    await expect(radio(name)).toBeFocused();
    // One Tab stop for the whole group: only the chosen radio is tabbable.
    await expect(group.locator('[tabindex="0"]')).toHaveCount(1);
    await expect(radio(name)).toHaveAttribute("tabindex", "0");
  };

  await expect(radio("all")).toHaveAttribute("aria-checked", "true");
  await radio("all").focus();
  await page.keyboard.press("Home");
  await expectChosen("7d");
  await page.keyboard.press("ArrowRight");
  await expectChosen("30d");
  await page.keyboard.press("ArrowLeft");
  await expectChosen("7d");
  await page.keyboard.press("ArrowLeft"); // wraps to the end
  await expectChosen("all");
  await page.keyboard.press("Home");
  await page.keyboard.press("End");
  await expectChosen("all");

  expect(runtimeFailures, runtimeFailures.join("\n")).toEqual([]);
});

// Rendered contrast, measured in the browser: the text colour (CSS `color`, or
// SVG `fill` for chart ticks) composited over every opaque-or-translucent
// background behind it, with each ancestor's opacity applied. Colours are read
// back through a canvas so oklch() and other CSS colour forms are measured too.
// Limits: the measured node's own background and any background-image are not
// composited, and an ancestor's opacity fades the text but not that ancestor's
// own background. None of the elements measured here has either.
async function renderedContrast(locator) {
  return locator.evaluateAll((nodes) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const rgba = (css) => {
      ctx.clearRect(0, 0, 1, 1);
      // A colour the browser cannot parse reads as black, not as the last one.
      ctx.fillStyle = CSS.supports("color", css) ? css : "#000";
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      // getImageData returns unpremultiplied channels; alpha is applied once, in over().
      return [r, g, b, a / 255];
    };
    const over = (top, under) => top.slice(0, 3).map((c, i) => c * top[3] + under[i] * (1 - top[3]));
    const lum = ([r, g, b]) => {
      const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    return nodes.map((node) => {
      const chain = [];
      for (let el = node; el; el = el.parentElement) chain.push(el);
      let bg = [255, 255, 255];
      let opacity = 1;
      for (const el of chain.reverse()) {
        const style = getComputedStyle(el);
        opacity *= Number(style.opacity);
        if (el === node) break;
        const layer = rgba(style.backgroundColor);
        if (layer[3] > 0) bg = over(layer, bg);
      }
      const style = getComputedStyle(node);
      const ink = rgba(node instanceof SVGElement ? style.fill : style.color);
      // Fading an element fades its text into whatever lies behind it.
      const text = over([...ink.slice(0, 3), ink[3] * opacity], bg);
      const [hi, lo] = [lum(text), lum(bg)].sort((a, b) => b - a);
      return { text: node.textContent.trim(), opacity, ratio: (hi + 0.05) / (lo + 0.05) };
    });
  });
}

test("the contrast reader measures translucent text and backgrounds as rendered", async ({ page }) => {
  // Known values on the dark chart card (#0f172a): slate-400 text is 6.96:1 when
  // opaque and 2.16:1 at 40% alpha or under a 40%-opacity ancestor; a 40% slate-900
  // layer over slate-950 composites to about rgb(7, 12, 31), where the same text is
  // 7.56:1. Each value is asserted exactly, so a reader that applies alpha twice,
  // skips or flattens a translucent background, or drops ancestor opacity fails here.
  await page.setContent(`
    <div id="card" style="background:#0f172a">
      <span id="solid" style="color:#94a3b8">solid</span>
      <span id="faint" style="color:rgb(148 163 184 / 0.4)">faint</span>
      <div style="opacity:0.4"><span id="faded" style="color:#94a3b8">faded</span></div>
    </div>
    <div style="background:#020618"><div style="background:rgb(15 23 42 / 0.4)">
      <span id="layered" style="color:#94a3b8">layered</span>
    </div></div>`);
  const [solid] = await renderedContrast(page.locator("#solid"));
  const [faint] = await renderedContrast(page.locator("#faint"));
  const [faded] = await renderedContrast(page.locator("#faded"));
  const [layered] = await renderedContrast(page.locator("#layered"));
  expect(solid.ratio).toBeCloseTo(6.96, 1);
  expect(faint.ratio).toBeLessThan(4.5);
  expect(faint.ratio).toBeCloseTo(2.16, 1);
  expect(faded.opacity).toBeCloseTo(0.4, 2);
  expect(faded.ratio).toBeCloseTo(2.16, 1);
  expect(layered.ratio).toBeCloseTo(7.56, 1);
});

test("chart axis text on /analytics meets 4.5:1 against the chart card", async ({ page }) => {
  const runtimeFailures = [];
  page.on("pageerror", (error) => { runtimeFailures.push(`page error: ${error.message}`); });

  // Fixed rows so every chart draws its axes whatever the seeded store holds.
  const json = (body) => ({ json: body, headers: { "access-control-allow-origin": "*" } });
  await page.route(/\/assets(\?|$)/, (route) => route.fulfill(json([
    { asset_id: "A1", asset_type: "water_treatment", status: "active" },
    { asset_id: "A2", asset_type: "substation", status: "inactive" },
  ])));
  await page.route(/\/events(\?|$)/, (route) => route.fulfill(json({ total: 2, offset: 0, items: [
    { event_id: "E1", event_type: "water_outage", municipality: "Ponce" },
    { event_id: "E2", event_type: "power_outage", municipality: "Caguas" },
  ] })));

  await page.goto("/analytics", { waitUntil: "domcontentloaded" });
  const ticks = page.locator("text.recharts-cartesian-axis-tick-value");
  await expect(ticks.first()).toBeVisible();
  const measured = await renderedContrast(ticks);
  expect(measured.length).toBeGreaterThan(0);
  const failing = measured.filter((tick) => tick.ratio < 4.5);
  expect(failing, JSON.stringify(failing.slice(0, 5))).toEqual([]);

  expect(runtimeFailures, runtimeFailures.join("\n")).toEqual([]);
});

test("an untracked sector card on / is framed, not faded, and its text meets 4.5:1", async ({ page }) => {
  const runtimeFailures = [];
  page.on("pageerror", (error) => { runtimeFailures.push(`page error: ${error.message}`); });
  // Pin one sector to zero assets so the untracked state is always on screen.
  await page.route("**/summary/sectors*", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, water: { total: 0, active: 0, pct_active: 0 } } });
  });

  await page.goto("/", { waitUntil: "domcontentloaded" });
  const card = page.locator('a[href="/sector/water"]');
  await expect(card).toContainText("No assets tracked in this sector");

  const measured = await renderedContrast(card.locator("span, p"));
  expect(measured.length).toBeGreaterThan(0);
  for (const item of measured) {
    expect(item.opacity, item.text).toBe(1);
    expect(item.ratio, item.text).toBeGreaterThanOrEqual(4.5);
  }
  await expect(card).toHaveAttribute("data-untracked", "true");
  await expect(card).toHaveClass(/border-dashed/);

  expect(runtimeFailures, runtimeFailures.join("\n")).toEqual([]);
});

test("map spatial controls expose density failure, retry, and evidence state", async ({ page }) => {
  // This gate tests density lifecycle and controls, not external basemap access.
  // Keep network tile failures separate from the deliberately injected API 503.
  await page.route("https://*.tile.openstreetmap.org/**", route => route.fulfill({
    contentType: "image/png",
    headers: { "access-control-allow-origin": "*" },
    body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAQAAAAEACAYAAABccqhmAAABFUlEQVR4nO3BMQEAAADCoPVP7WsIoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAeAMBPAABPO1TCQAAAABJRU5ErkJggg==", "base64"),
  }));
  await page.route("https://demotiles.maplibre.org/font/**", route => route.fulfill({
    contentType: "application/x-protobuf",
    headers: { "access-control-allow-origin": "*" },
    body: Buffer.alloc(0),
  }));
  const consoleErrors = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  let densityAttempts = 0;
  await page.route("**/municipios/event_density**", async (route) => {
    densityAttempts += 1;
    if (densityAttempts === 1) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ detail: "test outage" }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        by_geoid: { "72127": 1 },
        matched_count: 1,
        unresolved_count: 1,
        unresolved_by_name: { "Unknown Place": 1 },
        total_events: 2,
        scope: { identity_effect: "NONE", state: "CANDIDATE_NOT_IDENTITY" },
      }),
    });
  });

  await page.goto("/map", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Density" }).click();
  await expect(page.getByText("Density unavailable; no zero-event inference was made.")).toBeVisible();
  expect(consoleErrors).toEqual([
    "Failed to load resource: the server responded with a status of 503 (Service Unavailable)",
  ]);
  consoleErrors.length = 0;

  await page.getByRole("button", { name: "Retry density" }).click();
  await expect(page.getByText("1 matched · 1 unresolved · 2 total")).toBeVisible();
  await expect(page.getByText(/identity effect NONE/i)).toBeVisible();

  await page.getByRole("button", { name: "Spatial tools" }).click();
  await page.getByRole("button", { name: "Buffer" }).click();
  const target = page.getByLabel("Spatial target layer");
  await expect(target).toBeVisible();
  await target.selectOption("Events");
  await page.getByRole("button", { name: "10 km" }).click();
  await expect(page.getByRole("button", { name: "10 km" })).toHaveAttribute("aria-pressed", "true");
  expect(consoleErrors).toEqual([]);
});

// ── Severity rendering on /review ────────────────────────────────────────────
//
// Everything above is generated from the manifest and asserts reachability: the
// route resolves, #root renders, nothing threw. It never looks at what the page
// says. That gap is why the review-queue severity indicator could be dead for
// every record in the dataset while this suite stayed green — block and warn
// both fell through to the same slate class, and no gate anywhere noticed.
//
// This block is the first per-capability assertion in the file. It is stubbed
// rather than seeded on purpose: a working checkout's export is thousands of
// records that are all `warn`, so a data-dependent assertion would pass in CI
// and fail on a developer's machine. Stubbing makes it identical in both.
//
// The complementary half is server/ingestion/seed_demo.py, which gives the real
// backend records to serve so the reachability tests above stop passing over an
// empty page. Between them: the seed proves the stack, this proves the rendering.
//
// Note this exercises ReviewPage's own inline markup — /review does not mount
// ReviewRecordCard, which has its own component test. They are two independent
// call sites of severityTone().

const REVIEW_STUB = {
  total: 2,
  offset: 0,
  items: [
    {
      record_ref: "STUB-BLOCK-0001",
      reason: "stubbed blocking record",
      severity: "block",
      evidence_tier: "T1",
    },
    {
      record_ref: "STUB-WARN-0001",
      reason: "stubbed warning record",
      severity: "warn",
      evidence_tier: "T2",
    },
  ],
};

test("review queue serves real records to the page, unstubbed", async ({ page }) => {
  // Codex was right that the stubbed test below cannot prove the backend reaches
  // the GUI — page.route replaces the response, and the generated reachability
  // test only checks that #root rendered and nothing threw. So an empty 200 from
  // /review-queue would leave both green while /review showed nothing.
  //
  // This one deliberately does NOT intercept. It asserts the page displays at
  // least one record that came off the wire, which is what the seed exists to
  // guarantee in CI. It is written against record *count*, not against SEED-*
  // ids, because a developer's checkout has a real export and the seed no-ops
  // there — asserting on fixture ids would pass in CI and fail locally.
  //
  // Waits on the response itself rather than a fixed delay: a hard-coded pause
  // is simultaneously too long on a fast machine and too short on a loaded CI
  // runner, which is how a real regression turns into an intermittent one.
  const responsePromise = page.waitForResponse(
    (response) => response.url().includes("/review-queue") && response.status() === 200,
  );

  await page.goto("/review", { waitUntil: "domcontentloaded" });

  const served = await (await responsePromise).json();
  expect(Array.isArray(served?.items), "GET /review-queue returned nothing usable").toBe(true);
  expect(
    served.items.length,
    "the backend served an empty review queue — the seed did not run, or it wrote nothing",
  ).toBeGreaterThan(0);

  // And the records reached the DOM, not just the network tab. expect() retries
  // until the render lands, so this needs no timeout of its own. The first
  // record is on page one, since ReviewPage renders backend order sliced to
  // PAGE_SIZE.
  await expect(page.getByText(served.items[0].record_ref)).toBeVisible();
});

test("review queue renders block and warn with different severity tones", async ({ page }) => {
  // The page is served from :5173 and the API from :8000, so a fulfilled
  // response without CORS headers is blocked by the browser — and getJSON's bare
  // `catch` swallows that into an empty list, which would surface as a
  // confusing "no records" failure rather than a network one.
  await page.route("**/review-queue**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(REVIEW_STUB),
    });
  });

  await page.goto("/review", { waitUntil: "domcontentloaded" });

  const blockRow = page.getByText("STUB-BLOCK-0001");
  await expect(blockRow, "stubbed records did not reach the page").toBeVisible();

  // The severity label carries the tone class; read it rather than asserting a
  // class is merely present, since the element always has one.
  const toneOf = async (severity) =>
    page.locator(`span.uppercase`, { hasText: new RegExp(`^${severity}$`) }).first().getAttribute("class");

  const blockTone = await toneOf("block");
  const warnTone = await toneOf("warn");

  expect(blockTone, "no severity label rendered for block").toBeTruthy();
  expect(warnTone, "no severity label rendered for warn").toBeTruthy();

  // The assertion that matters: these must not be the same class string. When
  // SEVERITY lacked block/warn/info both were `text-slate-400`.
  expect(blockTone).not.toBe(warnTone);

  // And neither may be the fallback — equal-but-both-wrong would pass the check
  // above only if the two happened to differ, so pin the fallback out explicitly.
  expect(blockTone).not.toContain("text-slate-400");
});
