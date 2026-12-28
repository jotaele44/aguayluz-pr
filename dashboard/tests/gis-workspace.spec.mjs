import { expect, test } from "@playwright/test";

// The map keeps what a person has chosen: the layers, what the municipios are coloured by, and the view. It is kept
// through a reload, through a visit to another page and in a link. These tests use the real server, which stores the
// choices in the user workspace of this run; what one test stores is taken back before the next.

test.describe.configure({ timeout: 120_000 });

const PREFERENCES = "/gis-workspace/preferences";
const SERVER = "http://127.0.0.1:8000";
const answer = (preferences) => ({ enabled: true, reason: null, preferences, saved_at: "2026-12-24T12:00:00.000Z" });

const forget = (request) => request.post(`${SERVER}${PREFERENCES}`, {
  data: { contract_version: "aguayluz.gis-workspace-preferences/1.0", preferences: { version: 1 } },
});
const stored = async (request) => (await (await request.get(`${SERVER}${PREFERENCES}`)).json()).preferences;

test.beforeEach(async ({ request }) => { await expect(await forget(request)).toBeOK(); });
test.afterEach(async ({ request }) => { await expect(await forget(request)).toBeOK(); });

const isReady = (page) => expect(page.locator('[data-map-ready="true"]')).toBeVisible({ timeout: 90_000 });
const openMap = async (page, address = "/map") => {
  await page.goto(address, { waitUntil: "domcontentloaded" });
  await isReady(page);
};
const button = (page, name) => page.getByRole("button", { name, exact: typeof name === "string" });
const isOn = (page, name, on = true) => expect(button(page, name)).toHaveAttribute("aria-pressed", String(on));
const GAUGES = /^River gauges /;
const go = async (page, name, path) => {
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await expect(page.getByRole("link", { name, exact: true })).toHaveAttribute("aria-current", "page", { timeout: 30_000 });
};

// Where the map looks, rounded to what a person could see.
const view = (page) => page.evaluate(() => {
  const { map } = window.__gisWorkspace;
  const { lng, lat } = map.getCenter();
  return {
    lng: Number(lng.toFixed(3)), lat: Number(lat.toFixed(3)), zoom: Number(map.getZoom().toFixed(2)), pitch: Math.round(map.getPitch()),
  };
});
const atRest = (page) => expect.poll(() => page.evaluate(() => window.__gisWorkspace.map.isMoving())).toBe(false);
const zoomIn = async (page) => {
  const before = (await view(page)).zoom;
  await button(page, "Zoom in").click();
  await expect.poll(async () => (await view(page)).zoom).toBeGreaterThan(before + 0.9);
  await atRest(page);
  return view(page);
};

test("the layers and the view are the same after a reload", async ({ page, request }) => {
  await openMap(page);
  await isOn(page, GAUGES, false);
  await isOn(page, "Drought");

  await button(page, GAUGES).click();
  await button(page, "Rainfall").click();
  await zoomIn(page);
  await button(page, "Terrain").click();
  await expect.poll(async () => (await view(page)).pitch).toBe(55);
  await atRest(page);
  const left = await view(page);
  await expect.poll(async () => {
    const { overrides, camera } = await stored(request);
    return [JSON.stringify(overrides ?? {}).includes("river_gauges"), camera && [Number(camera.zoom.toFixed(2)), Math.round(camera.pitch)]];
  }).toEqual([true, [left.zoom, left.pitch]]);

  await page.reload({ waitUntil: "domcontentloaded" });
  await isReady(page);
  await isOn(page, GAUGES);
  await isOn(page, "Rainfall");
  await isOn(page, "Drought", false);
  await isOn(page, "Terrain");
  expect(await view(page)).toEqual(left);
});

// Rule 3 of the GUI standard: what opens or closes over the map changes neither its box nor its view.
test("the map opens on the whole of Puerto Rico in the free part, and no panel moves it", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await openMap(page);
  const free = () => page.locator(".ayl-map-frame").evaluate((frame) => {
    const { left, right, top, bottom } = frame.getBoundingClientRect();
    return { left, right, top, bottom };
  });
  const opening = await free();
  expect(opening.right - opening.left).toBeGreaterThanOrEqual(300);
  const [southWest, northEast] = await page.evaluate((corners) => corners.map((corner) => {
    const { x, y } = window.__gisWorkspace.map.project(corner);
    return { x, y };
  }), [[-68.004, 17.831], [-65.168, 18.567]]);
  expect(southWest.x).toBeGreaterThanOrEqual(opening.left);
  expect(northEast.x).toBeLessThanOrEqual(opening.right);
  expect(northEast.y).toBeGreaterThanOrEqual(opening.top);
  expect(southWest.y).toBeLessThanOrEqual(opening.bottom);
  expect(northEast.x - southWest.x).toBeGreaterThan((opening.right - opening.left) * 0.6);

  const seen = await view(page);
  await page.evaluate(() => {
    window.changesOfMap = [];
    for (const type of ["movestart", "resize"]) window.__gisWorkspace.map.on(type, () => window.changesOfMap.push(type));
  });
  await button(page, "Layers").click();
  await button(page, "Hide assets list").click();
  await expect.poll(async () => (await free()).right).toBeGreaterThan(opening.right + 400);
  await button(page, "Close navigation").click();
  await expect.poll(async () => (await free()).left).toBeLessThan(opening.left - 200);
  await button(page, "Show assets list").click();
  // A responsive list is wider when navigation is closed. Its real measured
  // edge, the 300px room floor, and unchanged camera/canvas are the invariants.
  await expect.poll(async () => {
    const f = await free();
    const list = await page.getByRole("complementary", { name: "Assets", exact: true }).boundingBox();
    return list !== null && Math.abs(f.right - (list.x - 12)) < 1 && f.right - f.left >= 300;
  }).toBe(true);
  // With navigation open again the list is as wide as at the opening, and the free part is back at its opening edges.
  await button(page, "Open navigation").click();
  await expect.poll(async () => {
    const f = await free();
    return [f.left, f.right];
  }).toEqual([opening.left, opening.right]);
  await atRest(page);
  expect(await page.evaluate(() => window.changesOfMap)).toEqual([]);
  expect(await view(page)).toEqual(seen);
});

test("the button of the assistant covers neither the note about the map nor its credits", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openMap(page);
  const covered = () => page.evaluate(() => {
    const box = (e) => e.getBoundingClientRect();
    const assistant = box([...document.querySelectorAll("button")].find((e) => e.textContent.trim() === "Ask AI"));
    return [".ayl-map-intel", ".maplibregl-ctrl-attrib"].map((part) => {
      const { left, right, top, bottom, width } = box(document.querySelector(part));
      return [part, width > 0, Math.min(right, assistant.right) > Math.max(left, assistant.left) && Math.min(bottom, assistant.bottom) > Math.max(top, assistant.top)];
    });
  });
  const clear = [[".ayl-map-intel", true, false], [".maplibregl-ctrl-attrib", true, false]];
  expect(await covered()).toEqual(clear);
  await button(page, "Hide assets list").click();
  await expect.poll(covered).toEqual(clear);
});

test("opening the map and leaving it stores nothing", async ({ page, request }) => {
  const written = [];
  page.on("request", (sent) => { if (sent.method() === "POST" && sent.url().endsWith(PREFERENCES)) written.push(sent.postData()); });
  await openMap(page);
  await expect(button(page, /^Power \d+$/)).toBeVisible({ timeout: 30_000 });
  await go(page, "Assets", "/assets");
  // Longer than the page waits before it stores a change.
  await page.waitForTimeout(1500);
  expect(written).toEqual([]);
  expect(await stored(request)).toEqual({ version: 1 });
});

test("a visit to another page changes nothing on the map, and its keys do nothing there", async ({ page }) => {
  const asked = [];
  page.on("request", (sent) => { if (sent.url().endsWith("/assets.geojson")) asked.push(sent.url()); });
  await openMap(page);
  await button(page, "Barrios").click();
  const left = await zoomIn(page);
  await expect(button(page, /^Power \d+$/)).toBeVisible({ timeout: 30_000 });

  await go(page, "Alerts", "/alerts");
  // On the map page `j` opens the next asset of the list. The list is still mounted behind this page.
  await page.keyboard.press("j");
  await page.keyboard.press("/");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("gw-host")).toHaveAttribute("inert", "");

  await go(page, "Map", "/map");
  await expect(page.getByTestId("gw-host")).not.toHaveAttribute("inert");
  await isOn(page, "Barrios");
  expect(await view(page)).toEqual(left);
  await page.keyboard.press("j");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  expect(asked).toHaveLength(1);
});

test("a shared link shows somebody else the same map, and stores nothing for them", async ({ page, browser, request }) => {
  await openMap(page);
  await button(page, GAUGES).click();
  await button(page, "Rainfall").click();
  const shared = await zoomIn(page);
  const link = await page.evaluate(async () => {
    const { shareLink } = await import("/src/components/gis-workspace/state/urlState.js");
    const { REGISTRY } = await import("/src/components/gis-workspace/registry/index.js");
    return shareLink(window.__gisWorkspace.store.getState(), REGISTRY);
  });
  // The first person's own arrangement is saved 600 ms after their last change, and a save reads the file first.
  // Wait until it is stored: a page that is closed earlier still sends it, and it would then arrive after the
  // file is emptied below and be taken for something that the link stored.
  await expect.poll(async () => Number((await stored(request)).camera?.zoom?.toFixed(2)), { timeout: 15_000 }).toBe(shared.zoom);
  await page.close();
  await expect(await forget(request)).toBeOK();

  const other = await browser.newPage();
  await openMap(other, link);
  await isOn(other, GAUGES);
  await isOn(other, "Rainfall");
  expect(await view(other)).toEqual(shared);
  await other.waitForTimeout(1500);
  expect(await stored(request)).toEqual({ version: 1 });
  await other.close();
});

test("a link to one place is followed once, also while the map is already open", async ({ page }) => {
  await openMap(page);
  await go(page, "Assets", "/assets");
  await page.getByRole("textbox", { name: /Search asset/ }).fill("palo seco");
  await page.getByRole("row").nth(1).click();
  await page.getByRole("button", { name: /Show on map/ }).click();
  await expect(page).toHaveURL(/\/map\?.*flyTo=/);
  await expect.poll(async () => (await view(page)).zoom, { timeout: 30_000 }).toBe(14);
  await atRest(page);
  const address = new URL(page.url()).searchParams;
  const place = await view(page);
  expect(place.lng).toBeCloseTo(Number(address.get("lon")), 1);
  expect(place.lat).toBeCloseTo(Number(address.get("lat")), 1);

  // From here on the person looks around, and the address no longer asks for that place. Neither the way back nor the
  // menu pulls the map to it again.
  const left = await zoomIn(page);
  await expect(page).toHaveURL(/\/map$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/assets/);
  await page.goForward();
  await expect(page).toHaveURL(/\/map$/);
  await atRest(page);
  expect(await view(page)).toEqual(left);
  await go(page, "Assets", "/assets");
  await go(page, "Map", "/map");
  await atRest(page);
  expect(await view(page)).toEqual(left);
});

test("a link holds until the first change, and never comes back over it", async ({ page, request }) => {
  await openMap(page, "/map#map=11/18.2/-66.5/0/0&layers=river_gauges");
  await isOn(page, GAUGES);
  const shared = await view(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  await isReady(page);
  await isOn(page, GAUGES);
  expect(await view(page)).toEqual(shared);
  await expect(page).toHaveURL(/#map=/);

  await button(page, GAUGES).click();
  await expect(page).toHaveURL(/\/map$/);
  await button(page, "Barrios").click();
  await expect.poll(async () => JSON.stringify((await stored(request)).overrides ?? {})).toContain("barrios");
  await page.reload({ waitUntil: "domcontentloaded" });
  await isReady(page);
  await isOn(page, "Barrios");
  await isOn(page, GAUGES, false);

  // The view of the link was not saved. It is one step back, for whoever wants it again.
  await page.goBack();
  await expect(page).toHaveURL(/#map=/);
  await isOn(page, GAUGES);
  await atRest(page);
  expect(await view(page)).toEqual(shared);
});

test("the map does not wait long for a slow server; a late answer counts only while nothing was changed", async ({ page }) => {
  // The page gives up its question after a time of its own, and a slow machine needs longer than that to draw the map.
  // So that time is stretched here. It is asked of the page's own code: a copy of the number would stretch nothing
  // once the number changes, and nobody would notice.
  const MODULE = "/src/components/gis-workspace/state/persistence.js";
  await page.goto(MODULE);
  const limit = await page.evaluate(async (path) => (await import(path)).TIMEOUT_MS, MODULE);
  expect(limit).toBeGreaterThan(1500);
  await page.addInitScript((ms) => {
    const { setTimeout } = window;
    window.__stretched = 0;
    window.setTimeout = (run, wait, ...rest) => {
      if (wait === ms) window.__stretched += 1;
      return setTimeout(run, wait === ms ? 100_000 : wait, ...rest);
    };
  }, limit);
  let letGo;
  const late = answer({ version: 1, overrides: { overview: { layers: { river_gauges: { visible: true } } } } });
  await page.route((url) => url.pathname === PREFERENCES, async (route) => {
    if (route.request().method() !== "GET") return route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: answer(null) });
    await new Promise((resolve) => { letGo = resolve; });
    return route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: late });
  });

  await openMap(page);
  expect(await page.evaluate(() => window.__stretched)).toBeGreaterThan(0);
  await isOn(page, GAUGES, false);
  letGo();
  // The same as `isOn`, with the patience a slow machine needs to draw the answer.
  await expect(button(page, GAUGES)).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });

  await page.reload({ waitUntil: "domcontentloaded" });
  await isReady(page);
  await button(page, "Barrios").click();
  const answered = page.waitForResponse((response) => response.url().endsWith(PREFERENCES) && response.request().method() === "GET");
  letGo();
  await answered;
  await isOn(page, "Barrios");
  await isOn(page, GAUGES, false);
});

test("a file that cannot be read is not an empty one", async ({ page }) => {
  const isAssets = (url) => url.pathname === "/assets.geojson";
  await page.route(isAssets, (route) => route.fulfill({ status: 503, headers: { "access-control-allow-origin": "*" }, body: "{}" }));
  await openMap(page);
  await expect(button(page, "Power unavailable")).toBeVisible({ timeout: 30_000 });
  await expect(button(page, "Water unavailable")).toBeVisible();
  const problem = page.getByText(/^Power assets: Could not load\. The source answered with error 503\./);
  await expect(problem).toBeVisible();

  await page.unroute(isAssets);
  await problem.getByRole("button", { name: "Try again" }).click();
  await expect(button(page, /^Power [1-9]\d*$/)).toBeVisible({ timeout: 30_000 });
  await expect(problem).toHaveCount(0);
});

test("the outlines of the municipios show until the street map is there, and again when it breaks", async ({ page }) => {
  const WHITE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC", "base64");
  let isBroken = false;
  let letGo;
  const arrived = new Promise((resolve) => { letGo = resolve; });
  await page.route("https://*.tile.openstreetmap.org/**", async (route) => {
    await arrived;
    return isBroken ? route.abort() : route.fulfill({ contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: WHITE });
  });
  await openMap(page);
  // The colours of the municipios would lie over the ground and over the tiles.
  await button(page, "Off").click();
  await page.evaluate(() => window.__gisWorkspace.map.jumpTo({ center: [-66.4, 18.22], zoom: 11 }));

  // A spot of land in the free part of the map with nothing on it.
  const findSpot = () => page.evaluate(() => {
    const { map } = window.__gisWorkspace;
    const { left, right, top, bottom } = document.querySelector(".ayl-map-frame").getBoundingClientRect();
    const ground = new Set(["local-land", "municipios-hit"]);
    for (let y = top + 20; y < bottom - 20; y += 6) {
      for (let x = left + 20; x < right - 20; x += 6) {
        const ids = map.queryRenderedFeatures([[x - 4, y - 4], [x + 4, y + 4]]).map(({ layer }) => layer.id);
        if (ids.includes("local-land") && ids.every((id) => ground.has(id)) && document.elementFromPoint(x, y)?.classList.contains("maplibregl-canvas")) return { x, y };
      }
    }
    return null;
  });
  // The assets have to be there, or one of them could still come to lie on the spot.
  await expect(button(page, /^Water \d+$/)).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => window.__gisWorkspace.map.queryRenderedFeatures({ layers: ["water_monitoring_sites-dot"] }).length), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect.poll(findSpot, { timeout: 30_000 }).not.toBeNull();
  const spot = await findSpot();
  // The colour that a person sees there.
  const colour = async () => {
    const picture = await page.screenshot({ clip: { ...spot, width: 1, height: 1 } });
    return page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const context = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
      context.drawImage(image, 0, 0);
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    }, picture.toString("base64"));
  };
  const isDrawn = () => page.evaluate(() => window.__gisWorkspace.map.getLayoutProperty("local-land", "visibility") !== "none");

  expect(await colour()).toEqual([23, 35, 58]);
  letGo();
  // The map shows its tiles darker than they are: a white one is a clear grey, without the blue of the land.
  await expect.poll(async () => {
    const [red, green, blue] = await colour();
    return red > 100 && red === green && green === blue;
  }, { timeout: 30_000 }).toBe(true);
  // Nobody can see the ground now, so the map does not spend time on it.
  await expect.poll(isDrawn, { timeout: 30_000 }).toBe(false);
  isBroken = true;
  await button(page, "Zoom in").click();
  await expect.poll(isDrawn, { timeout: 30_000 }).toBe(true);
});

test("the outlines and names of the municipios are there without the network", async ({ page }) => {
  const outside = new Set();
  await page.route((url) => url.hostname !== "127.0.0.1", (route) => {
    outside.add(new URL(route.request().url()).hostname);
    return route.abort();
  });
  await openMap(page);
  await expect.poll(() => page.evaluate(() => {
    const { map } = window.__gisWorkspace;
    const local = map.getStyle().layers.filter(({ id }) => id.startsWith("local-")).map(({ id }) => id);
    return new Set(map.queryRenderedFeatures({ layers: local }).map(({ layer }) => layer.type)).size;
  }), { timeout: 30_000 }).toBeGreaterThan(1);
  // The one address outside is the street map that is switched on.
  expect([...outside].filter((host) => !host.endsWith("tile.openstreetmap.org"))).toEqual([]);
});

test("workspace header selects a registered mode without moving the map and restores saved arrangements", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openMap(page);
  await atRest(page);
  const camera = await view(page);
  await page.evaluate(() => { window.originalCanvas = window.__gisWorkspace.map.getCanvas(); });

  const trigger = button(page, "Workspace modes and views");
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Workspace modes and views" });
  await expect(dialog).toBeVisible();
  const mode = dialog.getByLabel("Map mode");
  await expect(mode).toHaveValue("overview");
  await expect(mode.locator('option[value="land_use"]')).toBeDisabled();
  await expect(dialog.getByText("Land use: This repository has no land-use data.")).toBeVisible();

  await mode.selectOption("hydrology");
  await expect(mode).toHaveValue("hydrology");
  await expect.poll(() => page.evaluate(() => window.__gisWorkspace.store.getState().mode)).toBe("hydrology");
  await atRest(page);
  expect(await view(page)).toEqual(camera);
  expect(await page.evaluate(() => window.__gisWorkspace.map.getCanvas() === window.originalCanvas)).toBe(true);
  await dialog.getByRole("button", { name: "Surface water", exact: true }).click();
  await expect.poll(() => page.evaluate(() => {
    const { store } = window.__gisWorkspace;
    return store.select.layers(store.getState()).filter((layer) => layer.visible).map((layer) => layer.id).sort();
  })).toEqual(["ponds_lakes", "river_gauges", "streams_canals", "waterbodies", "watersheds"].sort());

  await dialog.getByLabel("Arrangement name").fill("Hydrology review");
  await dialog.getByRole("button", { name: "Save current view" }).click();
  await expect(dialog.getByRole("button", { name: "Hydrology review", exact: true })).toBeVisible();
  await expect.poll(async () => (await stored(request)).views?.find(({ name }) => name === "Hydrology review")?.mode).toBe("hydrology");
  await mode.selectOption("overview");
  await dialog.getByRole("button", { name: "Hydrology review", exact: true }).click();
  await expect(mode).toHaveValue("hydrology");
  await dialog.getByRole("button", { name: "Remove Hydrology review" }).click();
  await expect(dialog.getByRole("button", { name: "Hydrology review", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await go(page, "Assets", "/assets");
  await expect(trigger).toHaveCount(0);
});

test("registered layer manager changes only the selected layer and keeps filtered data, groups and legend synchronized", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openMap(page);
  const visibility = () => page.evaluate(() => {
    const { store } = window.__gisWorkspace;
    return Object.fromEntries(store.select.layers(store.getState()).map(({ id, visible }) => [id, visible]));
  });
  const original = await visibility();
  await button(page, "Workspace modes and views").click();
  const dialog = page.getByRole("dialog", { name: "Workspace modes and views" });
  await dialog.getByRole("button", { name: "Layer manager" }).click();
  const search = dialog.getByLabel("Search layer names");
  await search.fill("River gauges");
  const layer = dialog.getByRole("button", { name: /^[○●] River gauges$/ });
  await expect(layer).toHaveAttribute("aria-pressed", "false");
  await layer.click();
  await expect(layer).toHaveAttribute("aria-pressed", "true");
  expect(await visibility()).toEqual({ ...original, river_gauges: true });

  await dialog.getByRole("button", { name: "Favourite River gauges" }).click();
  await expect.poll(() => page.evaluate(() => window.__gisWorkspace.store.getState().favourites)).toContain("river_gauges");
  await dialog.getByLabel("Favourite layers only").check();
  await expect(dialog.getByText("Layers listed: 1")).toBeVisible();
  await dialog.getByLabel("Group name").fill("Gauge review");
  await dialog.getByRole("button", { name: "Save listed layers as group" }).click();
  await expect.poll(() => page.evaluate(() => window.__gisWorkspace.store.getState().customGroups[0]?.layers)).toEqual(["river_gauges"]);

  await dialog.getByRole("button", { name: "Settings: River gauges" }).click();
  const opacity = dialog.getByRole("slider", { name: /Opacity/ });
  await opacity.focus();
  await opacity.press("Home");
  await expect.poll(() => page.evaluate(() => {
    const { store } = window.__gisWorkspace;
    return store.select.layer(store.getState(), "river_gauges").opacity;
  })).toBe(0);
  await opacity.press("End");
  await dialog.getByLabel("Filter record text").fill("Río");
  await expect.poll(() => page.evaluate(() => {
    const { store } = window.__gisWorkspace;
    return store.select.layer(store.getState(), "river_gauges").filter?.text;
  })).toBe("Río");

  await dialog.getByRole("button", { name: "Modes & views" }).click();
  await dialog.getByLabel("Map mode").selectOption("hydrology");
  await page.keyboard.press("Escape");
  const legend = page.getByRole("group", { name: "Visible layers and mapped features" });
  await expect(legend).toBeVisible();
  await expect(legend.locator("summary").filter({ hasText: "Watersheds (HUC10)" })).toBeVisible();
  await expect(legend.locator("summary").filter({ hasText: "Streams and canals" })).toBeVisible();
});

test("workspace timeline writes dated windows and the analytical table selects the same canonical map record", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openMap(page);
  await page.evaluate(() => { window.originalCanvas = window.__gisWorkspace.map.getCanvas(); });
  await button(page, "Workspace modes and views").click();
  const dialog = page.getByRole("dialog", { name: "Workspace modes and views" });
  await dialog.getByRole("button", { name: "Timeline", exact: true }).click();
  const hazard = dialog.getByRole("heading", { name: "Hazard alerts" }).locator("..");
  await hazard.getByLabel("From (inclusive)").fill("2026-11-01");
  await hazard.getByLabel("Through (inclusive)").fill("2026-11-02");
  await hazard.getByRole("button", { name: "Apply dates" }).click();
  await expect.poll(() => page.evaluate(() => window.__gisWorkspace.store.getState().time.hazard)).toEqual({ from: "2026-11-01", to: "2026-11-02" });
  await expect.poll(async () => (await stored(request)).time?.hazard).toEqual({ from: "2026-11-01", to: "2026-11-02" });
  await hazard.getByRole("button", { name: "Reset dates" }).click();
  await expect.poll(() => page.evaluate(() => window.__gisWorkspace.store.getState().time.hazard)).toBeNull();

  await dialog.getByRole("button", { name: "Analytics", exact: true }).click();
  await dialog.getByLabel("Analytical layer").selectOption("power_assets");
  const list = dialog.getByRole("list", { name: "Filtered records" });
  await expect(list.getByRole("button").first()).toBeVisible({ timeout: 30_000 });
  await list.getByRole("button").first().click();
  const selection = await page.evaluate(() => window.__gisWorkspace.store.getState().selection);
  expect(selection).toMatchObject({ layerId: "power_assets", recordType: "asset" });
  expect(selection.recordId).toBeTruthy();
  await expect(dialog.getByText(`Record identity: ${selection.recordId}`, { exact: true })).toBeVisible();
  const chart = dialog.getByRole("button", { name: /^Substation\s+\d+$/ });
  await chart.click();
  await expect.poll(() => page.evaluate(() => window.__gisWorkspace.store.getState().group)).toEqual({ layerId: "power_assets", field: "class", value: "substation" });
  await dialog.getByRole("button", { name: "Clear highlighted class" }).click();
  await expect.poll(() => page.evaluate(() => window.__gisWorkspace.store.getState().group)).toBeNull();
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => window.__gisWorkspace.map.getCanvas() === window.originalCanvas)).toBe(true);
});

test("real workspace docks reserve map room, resize by keyboard, switch to one mobile sheet, and restore header focus", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openMap(page);
  await atRest(page);
  const camera = await view(page);
  await page.evaluate(() => { window.originalCanvas = window.__gisWorkspace.map.getCanvas(); });
  const frameSize = () => page.locator(".ayl-map-frame").evaluate((frame) => {
    const { width, height } = frame.getBoundingClientRect();
    return { width, height };
  });

  await button(page, "Workspace modes and views").click();
  const dialog = page.getByRole("dialog", { name: "Workspace modes and views" });
  await dialog.getByRole("button", { name: "Layer manager" }).click();
  await dialog.getByRole("button", { name: "Dock this panel" }).click();
  const rail = page.getByRole("navigation", { name: "Workspace panel rail" });
  await expect(rail).toBeVisible();
  const layers = page.getByRole("region", { name: "Layers", exact: true });
  await expect(layers).toBeVisible();
  await expect(dialog).toHaveCount(0);
  const separator = page.getByRole("separator", { name: "Resize left dock" });
  await expect(separator).toBeVisible();
  const original = Number(await separator.getAttribute("aria-valuenow"));
  await separator.focus();
  await separator.press("ArrowRight");
  await expect(separator).toHaveAttribute("aria-valuenow", String(original + 16));
  await expect.poll(async () => (await stored(request)).docks?.left?.size).toBe(original + 16);
  const handle = await separator.boundingBox();
  expect(handle.width).toBeGreaterThanOrEqual(44);
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + 32, handle.y + handle.height / 2);
  await page.mouse.up();
  await expect(separator).toHaveAttribute("aria-valuenow", String(original + 48));
  await expect.poll(async () => (await stored(request)).docks?.left?.size).toBe(original + 48);
  await expect.poll(async () => (await frameSize()).width).toBeGreaterThanOrEqual(300);
  expect(await view(page)).toEqual(camera);

  await rail.getByRole("button", { name: "Analytics", exact: true }).click();
  const analysis = page.getByRole("region", { name: "Analytics", exact: true });
  await expect(analysis).toBeVisible();
  await expect(layers).toBeVisible();
  await expect.poll(async () => (await frameSize()).width).toBeGreaterThanOrEqual(300);
  await analysis.getByLabel("Dock position").selectOption("bottom");
  const bottom = page.getByRole("separator", { name: "Resize bottom dock" });
  await expect(bottom).toBeVisible();
  await expect.poll(async () => (await frameSize()).height).toBeGreaterThanOrEqual(200);
  expect(await view(page)).toEqual(camera);
  expect(await page.evaluate(() => window.__gisWorkspace.map.getCanvas() === window.originalCanvas)).toBe(true);
  await rail.getByRole("button", { name: "Fit archipelago" }).click();
  await atRest(page);
  const fit = await page.evaluate(() => {
    const frame = document.querySelector(".ayl-map-frame").getBoundingClientRect();
    const map = window.__gisWorkspace.map;
    const points = [[-68.004,17.831],[-65.168,18.567]].map((point) => map.project(point));
    return points.every(({ x, y }) => x >= frame.left && x <= frame.right && y >= frame.top && y <= frame.bottom);
  });
  expect(fit).toBe(true);
  const back = rail.getByRole("button", { name: "Previous map view" });
  await expect(back).toBeEnabled();
  await back.click();
  await atRest(page);
  expect(await view(page)).toEqual(camera);

  await page.setViewportSize({ width: 900, height: 800 });
  await expect(button(page, "Open navigation")).toBeVisible();
  await expect.poll(async () => (await frameSize()).width).toBeGreaterThanOrEqual(300);
  await button(page, "Open navigation").click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expect(layers).not.toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("fd-sidebar:aguayluz-pr")).desktopOpen)).toBe(true);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(rail).toBeVisible();
  await expect.poll(() => page.locator(".fd-overlay-panel:visible").count()).toBe(1);
  await expect(page.getByRole("separator")).toHaveCount(0);
  const mobilePanel = page.locator(".fd-overlay-panel:visible");
  const height = (await mobilePanel.boundingBox()).height;
  const available = await page.locator(".ayl-map-overlay").evaluate((node) => node.getBoundingClientRect().height);
  expect(height).toBeLessThanOrEqual(available * 0.55);
  await mobilePanel.getByRole("button", { name: /^Close .* panel$/ }).click();
  await expect(rail).toHaveCount(0);
  await expect(button(page, "Workspace modes and views")).toBeFocused();
});

test("source dock exposes the real manifest and names unresolved sensitive-source release review", async ({ page }) => {
  await openMap(page);
  await button(page, "Workspace modes and views").click();
  const dialog = page.getByRole("dialog", { name: "Workspace modes and views" });
  await dialog.getByRole("button", { name: "Data sources", exact: true }).click();
  await dialog.getByRole("button", { name: "Dock this panel" }).click();
  const sources = page.getByRole("region", { name: "Data sources", exact: true });
  await expect(sources).toBeVisible();
  await expect(sources.getByText("Repository-local source manifest, not federation certification. Missing values and contract gaps remain unresolved.")).toBeVisible();
  const summary = sources.locator("summary").filter({ hasText: /^Water tanks$/ });
  await summary.click({ timeout: 10_000 });
  const tanks = summary.locator("..");
  await expect(tanks.getByText("SENSITIVE", { exact: true })).toBeVisible();
  await expect(tanks.getByText("Source sensitivity review remains open; not cleared for release.")).toBeVisible();
  await expect(tanks.getByText("source_authority", { exact: true })).toBeVisible();
});

test("map context menu uses real hits, named-municipio filter, scoped keyboard shortcuts and one map-only view", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openMap(page);
  await atRest(page);
  const camera = await view(page);
  await page.evaluate(() => { window.originalCanvas = window.__gisWorkspace.map.getCanvas(); });
  // Readiness of the WebGL canvas does not imply the municipality tiles have rendered.
  // Wait for an actual rendered municipality hit, not a timer or injected record.
  await expect.poll(() => page.evaluate(() => {
    const { map } = window.__gisWorkspace;
    if (!map.getLayer("municipios-hit")) return false;
    const result = map.project([-66.5, 18.25]);
    return map.queryRenderedFeatures(result, { layers: ["municipios-hit"] }).length > 0;
  }), { timeout: 30_000 }).toBe(true);
  const point = await page.evaluate(() => {
    const result = window.__gisWorkspace.map.project([-66.5, 18.25]);
    return { x: result.x, y: result.y };
  });
  await page.mouse.click(point.x, point.y, { button: "right" });
  const menu = page.getByRole("menu", { name: "Map context actions" });
  await expect(menu).toBeVisible();
  const municipioAction = menu.getByRole("menuitem", { name: /^Filter named records to / });
  await expect(municipioAction).toBeVisible();
  const municipio = (await municipioAction.innerText()).replace(/^Filter named records to /, "");
  await municipioAction.click();
  await expect.poll(() => page.evaluate(() => window.__gisWorkspace.store.getState().filters.area?.name)).toBe(municipio);
  await expect(menu).toHaveCount(0);

  const canvas = page.locator("canvas.maplibregl-canvas");
  await canvas.focus();
  await page.keyboard.press("Shift+F10");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(canvas).toBeFocused();
  await page.keyboard.press("Alt+m");
  await expect(page.getByRole("button", { name: "Exit map only (Esc)" })).toBeVisible();
  await expect(button(page, "Workspace modes and views")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__gisWorkspace.store.getState().mapOnly)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Exit map only (Esc)" })).toHaveCount(0);
  expect(await view(page)).toEqual(camera);
  expect(await page.evaluate(() => window.__gisWorkspace.map.getCanvas() === window.originalCanvas)).toBe(true);

  await button(page, "Workspace modes and views").click();
  const dialog = page.getByRole("dialog", { name: "Workspace modes and views" });
  await expect(dialog.getByText(`Area filter: ${municipio}`, { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Clear area filter" }).click();
  await expect.poll(() => page.evaluate(() => window.__gisWorkspace.store.getState().filters.area)).toBeNull();
  await page.keyboard.press("Escape");
  await go(page, "Assets", "/assets");
  await page.keyboard.press("Alt+m");
  await expect(page.getByRole("button", { name: "Exit map only (Esc)" })).toHaveCount(0);
});

test("real touch long-press opens map context actions, while ordinary tap does not", async ({ browser }) => {
  const context = await browser.newContext({ baseURL: "http://127.0.0.1:5173", hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  try {
    await openMap(page);
    const point = await page.evaluate(() => {
      const r = document.querySelector(".ayl-map-frame").getBoundingClientRect();
      return { x: Math.round((r.left + r.right) / 2), y: Math.round((r.top + r.bottom) / 2) - 70 };
    });
    const cdp = await context.newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    const menu = page.getByRole("menu", { name: "Map context actions" });
    await expect(menu).toBeVisible({ timeout: 3000 });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await page.waitForTimeout(850);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await page.waitForTimeout(100);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(700);
    await expect(menu).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("watershed answer uses the real 29 HUC10 list and scoped source ledgers, never sensitive locations", async ({ page }) => {
  // Both explicit source queries use committed corpora and the full boundary check.
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openMap(page);
  await button(page, "Workspace modes and views").click();
  const dialog = page.getByRole("dialog", { name: "Workspace modes and views" });
  const listed = page.waitForResponse(response => response.url().endsWith("/gis-workspace/watersheds"));
  await dialog.getByRole("button", { name: "Watershed answer", exact: true }).click();
  expect((await listed).ok()).toBe(true);
  const choose = dialog.getByLabel("Choose HUC10 watershed");
  await expect(choose.locator("option")).toHaveCount(29);
  await choose.selectOption("HUC10:2101000701");
  const requested = page.waitForResponse(response => decodeURIComponent(response.url()).endsWith("/gis-workspace/watersheds/HUC10:2101000701"), { timeout: 60_000 });
  await dialog.getByRole("button", { name: "Analyze watershed" }).click();
  const response = await requested;
  expect(response.ok()).toBe(true);
  const answer = await response.json();
  expect(answer.source_denominator).toBe(22);
  expect(answer.boundary_check.current).toBe(true);
  const source = dialog.getByLabel("Watershed source ledger");
  await expect(source.locator("option")).toHaveCount(answer.source_count);
  await source.selectOption("alerts_without_seed");
  const alerts = answer.sources.find(s => s.source === "alerts_without_seed");
  await expect(dialog.getByText(new RegExp(`${alerts.mona_monito_approximate_alerts_excluded} approximate Mayagüez alert stand-ins`))).toBeVisible();
  await source.selectOption("inventory_tank");
  expect(answer.sources.find(s => s.source === "inventory_tank").inside).toBeNull();
  await expect(dialog.getByRole("status").filter({ hasText: "Withheld · GIS-16" })).toBeVisible();
  await expect(dialog.getByText("Not reported", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("list", { name: "Permitted record identities" })).toHaveCount(0);

  await source.selectOption("utility_assets");
  const assetRecords = dialog.getByRole("list", { name: "Permitted record identities" });
  await expect(assetRecords).toBeVisible();
  const locate = assetRecords.getByRole("button", { name: "Select and locate record", exact: true }).first();
  await expect(locate).toBeEnabled({ timeout: 15_000 });
  const rid = await locate.locator("..").locator("div").first().innerText();
  await locate.click();
  await expect.poll(() => page.evaluate(() => window.__gisWorkspace.store.getState().selection?.recordId)).toBe(rid);
  const fit = dialog.getByRole("button", { name: "Show watershed on map" });
  await expect(fit).toBeEnabled({ timeout: 15_000 });
  await fit.click();
  await atRest(page);
  await dialog.getByRole("button", { name: "Dock this panel" }).click();
  const dock = page.getByRole("region", { name: "Spatial tools", exact: true });
  await expect(dock).toBeVisible();
  const pick = dock.locator("button[data-gw-watershed-pick]");
  const pickIdle = dock.getByRole("button", { name: "Pick watershed on map", exact: true });
  const pickActive = dock.getByRole("button", { name: "Cancel map pick", exact: true });
  await expect(pickIdle).toBeEnabled({ timeout: 30_000 });
  await expect(pick).toHaveAttribute("aria-pressed", "false");
  await pickIdle.click();
  await expect(pickActive).toBeVisible();
  await expect(pick).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".maplibregl-canvas")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(pickIdle).toBeVisible();
  await expect(pick).toHaveAttribute("aria-pressed", "false");
  await expect(pick).toBeFocused();
  await pickIdle.click();
  await expect(pickActive).toBeVisible();
  await expect(pick).toHaveAttribute("aria-pressed", "true");
  const target = async () => page.evaluate(() => {
    const map = window.__gisWorkspace.map;
    const rect = map.getCanvas().getBoundingClientRect();
    const panel = document.querySelector('[role="region"][aria-label="Spatial tools"]');
    const bounds = panel?.getBoundingClientRect();
    for (let y = 100; y < rect.height - 100; y += 20) for (let x = 300; x < rect.width - 100; x += 20) {
      if (bounds && x + rect.left >= bounds.left && x + rect.left <= bounds.right && y + rect.top >= bounds.top && y + rect.top <= bounds.bottom) continue;
      if (document.elementFromPoint(x + rect.left, y + rect.top) !== map.getCanvas()) continue;
      const ids = [...new Set(map.queryRenderedFeatures([x, y], { layers: ["watersheds-hit"] })
        .filter(f => f.properties.level === "huc10").map(f => f.properties.id))];
      if (ids.length === 1) return { x: x + rect.left, y: y + rect.top, id: ids[0] };
    }
    return null;
  });
  await expect.poll(target, { timeout: 30_000 }).not.toBeNull();
  const point = await target();
  const picked = page.waitForResponse(response => decodeURIComponent(response.url()).endsWith("/gis-workspace/watersheds/" + point.id), { timeout: 60_000 });
  await page.mouse.click(point.x, point.y);
  expect((await picked).ok()).toBe(true);
  await expect(dock.getByLabel("Choose HUC10 watershed")).toHaveValue(point.id);
  await expect(dock.getByRole("button", { name: "Pick watershed on map" })).toHaveAttribute("aria-pressed", "false");
  await expect(dock.getByLabel("Watershed source ledger")).toBeVisible();
});

test("overview legend counts actual filtered classes and reflects supported registry styles without changing map tools", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openMap(page);
  const powerButton = button(page, /^Power \d+$/);
  await expect(powerButton).toBeVisible({ timeout: 30_000 });
  const total = Number((await powerButton.innerText()).match(/\d+/)[0]);
  const legend = page.getByRole("group", { name: "Map legend" });
  const power = legend.locator("details").filter({ has: page.locator("[data-legend-title]").filter({ hasText: "Power assets" }) });
  await expect(power.locator("summary")).toContainText(String(total));
  await power.locator("summary").click();
  const classCounts = await power.locator("div.ml-4 span.tabular-nums").allTextContents();
  expect(classCounts.map(Number).reduce((a, b) => a + b, 0)).toBe(total);
  await expect(button(page, "Spatial tools")).toBeVisible();

  await button(page, "Workspace modes and views").click();
  let dialog = page.getByRole("dialog", { name: "Workspace modes and views" });
  await dialog.getByRole("button", { name: "Layer manager" }).click();
  await dialog.getByLabel("Search layer names").fill("Municipios");
  await dialog.getByRole("button", { name: "Settings: Municipios", exact: true }).click();
  await dialog.getByLabel("Colour").fill("#ff00ff");
  const size = dialog.getByRole("slider", { name: /Size factor/ });
  await size.focus();
  await size.press("End");
  await page.keyboard.press("Escape");
  const municipios = legend.locator("details").filter({ has: page.locator("summary").filter({ hasText: /^Municipios\s*\d/ }) });
  await expect(municipios.locator("summary")).toBeVisible();
  await municipios.locator("summary").click();
  const mark = municipios.getByRole("button", { name: /Municipios/ }).locator("span[aria-hidden=true]");
  await expect(mark).toHaveCSS("background-color", "rgb(255, 0, 255)");
  await expect(mark).toHaveCSS("width", "20px");
  await expect.poll(() => page.evaluate(() => window.__gisWorkspace.map.getPaintProperty("municipios-line", "line-color"))).toBe("#ff00ff");

  await button(page, "Workspace modes and views").click();
  dialog = page.getByRole("dialog", { name: "Workspace modes and views" });
  await dialog.getByRole("button", { name: "Layer manager" }).click();
  await dialog.getByLabel("Search layer names").fill("Power assets");
  await dialog.getByRole("button", { name: "Settings: Power assets", exact: true }).click();
  await dialog.getByLabel("Filter record text").fill("no canonical record matches this test phrase");
  await page.keyboard.press("Escape");
  await expect(legend.getByText("Power assets", { exact: true }).locator("..")).toHaveText(/Power assets\s*0/);
  await expect.poll(() => page.evaluate(() => {
    const map = window.__gisWorkspace.map;
    const layers = ["power_assets-dot", "power_assets-cluster"].filter(id => map.getLayer(id));
    return layers.length ? map.queryRenderedFeatures({ layers }).length : 0;
  })).toBe(0);
  await expect(button(page, "Spatial tools")).toBeVisible();
});

test("overview legend phone stays folded for map room and keyboard opens a bounded scroll region", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openMap(page);
  const legend = page.getByRole("group", { name: "Map legend" });
  const toggle = legend.getByRole("button", { name: "Map legend", exact: true });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  const closed = await legend.boundingBox();
  expect(closed.height).toBeLessThan(60);
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const open = await legend.boundingBox();
  expect(open.height).toBeLessThanOrEqual(844 * 0.38 + 2);
  expect((await toggle.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await expect(toggle).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("tablet legacy assets list preserves 300px room, yields navigation temporarily, and restores stored sidebar", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await openMap(page);
  const frame = page.locator(".ayl-map-frame");
  const width = () => frame.evaluate(el => el.getBoundingClientRect().width);
  await expect.poll(width).toBeGreaterThanOrEqual(300);
  const fits = () => page.evaluate(() => {
    const f = document.querySelector(".ayl-map-frame").getBoundingClientRect();
    return [[-68.004, 17.831], [-65.168, 18.567]].map(p => window.__gisWorkspace.map.project(p))
      .every(({ x, y }) => x >= f.left && x <= f.right && y >= f.top && y <= f.bottom);
  });
  await expect.poll(fits).toBe(true);
  const show = button(page, "Show assets list");
  await expect(show).toBeVisible();
  await show.click();
  const hide = button(page, "Hide assets list");
  await expect(hide).toBeVisible();
  await expect(hide).toBeFocused();
  await expect(button(page, "Open navigation")).toBeVisible();
  await expect.poll(width).toBeGreaterThanOrEqual(300);
  await button(page, "Open navigation").click();
  await expect(button(page, "Close navigation")).toBeVisible();
  await expect(show).toBeVisible();
  await expect.poll(width).toBeGreaterThanOrEqual(300);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("fd-sidebar:aguayluz-pr")).desktopOpen)).toBe(true);
  await go(page, "Assets", "/assets");
  await expect(button(page, "Close navigation")).toBeVisible();
});

test("1024px desktop legacy assets table is capped by the shared map room floor", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await openMap(page);
  await expect(button(page, "Hide assets list")).toBeVisible();
  await expect.poll(() => page.locator(".ayl-map-frame").evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThanOrEqual(300);
  await expect(button(page, "Close navigation")).toBeVisible();
});

test("watershed area filters only verified public point identities and fails closed on missing scope", async ({ page, request }) => {
  test.setTimeout(240_000);
  await page.route(/^https?:\/\/(?!127\.0\.0\.1[:/]|localhost[:/])/, route=>route.abort());
  await page.setViewportSize({ width: 1280, height: 800 });
  await openMap(page);
  const pointIds = () => page.evaluate(() => {
    const source = window.__gisWorkspace.map.getStyle()?.sources?.["src-power_assets"];
    return Array.isArray(source?.data?.features) ? source.data.features.map(f => f.properties.asset_id) : null;
  });
  await expect.poll(async () => (await pointIds())?.length ?? 0).toBeGreaterThan(0);
  const before = await pointIds();
  const camera = await view(page);
  await button(page, "Workspace modes and views").click();
  const dialog = page.getByRole("dialog", { name: "Workspace modes and views" });
  await dialog.getByRole("button", { name: "Watershed answer", exact: true }).click();
  const choose = dialog.getByLabel("Choose HUC10 watershed");
  await expect(choose.locator("option")).toHaveCount(29);
  const id = "HUC10:2101000504";
  await choose.selectOption(id);
  const got = page.waitForResponse(r => decodeURIComponent(r.url()).endsWith("/gis-workspace/watersheds/"+id), { timeout: 60_000 });
  await dialog.getByRole("button", { name: "Analyze watershed" }).click();
  const res = await got;
  expect(res.ok()).toBe(true);
  const doc = await res.json();
  const admitted = doc.sources.find(s => s.source === "utility_assets").inside.records
    .filter(r => r.layer_id === "power_assets").map(r => r.record_id);
  expect(admitted.length).toBeGreaterThan(0);
  expect(admitted.length).toBeLessThan(before.length);
  const apply = dialog.getByRole("button", { name: "Filter verified public points" });
  await apply.click();
  const notice = dialog.locator("[data-gw-watershed-scope]");
  await expect(notice).toContainText("Verified public point layers following this area:", { timeout: 60_000 });
  const equal = async () => {
    const actual = await pointIds();
    return actual !== null && actual.length === admitted.length && new Set(actual).size === actual.length &&
      actual.every(x => admitted.includes(x));
  };
  await expect.poll(equal, { timeout: 60_000 }).toBe(true);
  await expect(notice).toContainText("Other layers, including unresolved facility and shape layers, are unchanged.");
  await expect(page.getByText(/Inventory-wide · .*assets mapped/)).toBeVisible();
  const otherPublic = [
    ["water_monitoring_sites", "Water monitoring sites", "utility_assets", "asset_id"],
    ["hazard_alerts", "Hazard alerts", "alerts_without_seed", "alert_id"],
    ["other_alerts", "Other alerts", "alerts_without_seed", "alert_id"],
    ["springs", "Springs", "inventory_spring", "id"],
    ["dams", "Dams", "inventory_dam", "id"],
    ["inventory_gauges", "Gauges in the hydrologic inventory", "inventory_gauge", "id"],
  ];
  await dialog.getByRole("button", { name: "Layer manager", exact: true }).click();
  const search = dialog.getByLabel("Search layer names");
  for (const [,label] of otherPublic) {
    await search.fill(label);
    const toggle = dialog.getByRole("button", { name: new RegExp("^[○●] "+label+"$") });
    if (await toggle.getAttribute("aria-pressed")==="false") await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed","true");
  }
  await dialog.getByRole("button", { name: "Modes & views", exact: true }).click();
  for (const [layer,label,source,field] of otherPublic) {
    const result=doc.sources.find(row=>row.source===source);
    // On the frozen current corpus each supported source has an admitted answer.
    expect(result.inside).not.toBeNull();
    const ids=result.inside.records.filter(row=>row.layer_id===layer).map(row=>row.record_id);
    await expect(notice).toContainText(label,{timeout:60_000});
    await expect.poll(()=>page.evaluate(({layer,field,ids})=>{
      const actual=window.__gisWorkspace.map.getStyle()?.sources?.["src-"+layer]?.data?.features?.map(f=>String(f.properties[field])) ?? [];
      return actual.length===ids.length && new Set(actual).size===actual.length && actual.every(x=>ids.includes(x));
    },{layer,field,ids}),{timeout:60_000}).toBe(true);
  }
  await expect.poll(async () => (await stored(request)).filters?.area?.id).toBe(id);
  expect(await view(page)).toEqual(camera);
  await page.keyboard.press("Escape");
  // A persisted area is revalidated, not an identity list stored in preferences.
  await page.reload({ waitUntil: "domcontentloaded" });
  await isReady(page);
  await expect.poll(equal, { timeout: 60_000 }).toBe(true);

  // Missing answer: not inferred, not shown as zero, no stale identity list.
  await page.route("**/gis-workspace/watersheds/*", r => r.fulfill({ status: 503, body: "{}" }));
  await page.reload({ waitUntil: "domcontentloaded" });
  await isReady(page);
  await expect.poll(async () => (await pointIds())?.length, { timeout: 30_000 }).toBe(before.length);
  await button(page, "Workspace modes and views").click();
  await expect(dialog.locator("[data-gw-watershed-scope]")).toContainText("No point layer has verified scope");
  await dialog.getByRole("button", { name: "Clear area filter", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__gisWorkspace.store.getState().filters.area)).toBeNull();
});
