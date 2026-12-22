import { expect, test } from "@playwright/test";

// Pins that share a point stay separate in the map's pin panel.
//
// Service events without their own coordinates are drawn at the average point of
// their municipality's assets, and MapLibre gives these GeoJSON features no id.
// The panel once keyed features by layer, id and point, so every such event in a
// municipality collapsed into the first one: hovering the spot showed one event
// and the overlapping-pin arrows and picker could not reach the rest.
//
// The data is stubbed so the scene is the same everywhere: one asset at the map's
// opening centre, and two events in its municipality with no coordinates of their
// own, so both are drawn on the asset. Hovering that point must list three pins,
// and stepping through them must reach both events.

const CENTER = [-66.4, 18.22]; // AssetMap's PR_CENTER, the map's opening centre
const MUNICIPALITY = "Stubville";
const EVENTS = [
  { event_id: "STUB-EVT-A", event_type: "outage", municipality: MUNICIPALITY, evidence_tier: "T2" },
  { event_id: "STUB-EVT-B", event_type: "boil_water_notice", municipality: MUNICIPALITY, evidence_tier: "T3" },
];
const ASSETS_GEOJSON = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: CENTER },
      properties: { asset_id: "STUB-ASSET-1", name: "Stub plant", asset_type: "water", municipality: MUNICIPALITY },
    },
  ],
};
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

function json(route, body) {
  return route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  });
}

test("events that share a point are each listed in the pin panel", async ({ page }) => {
  // Base map and glyphs are not under test; keep them off the network.
  await page.route("https://*.tile.openstreetmap.org/**", (route) =>
    route.fulfill({ contentType: "image/png", headers: { "access-control-allow-origin": "*" }, body: PNG_1X1 }),
  );
  await page.route("https://demotiles.maplibre.org/font/**", (route) =>
    route.fulfill({ contentType: "application/x-protobuf", headers: { "access-control-allow-origin": "*" }, body: Buffer.alloc(0) }),
  );
  await page.route((url) => url.pathname === "/assets.geojson", (route) => json(route, ASSETS_GEOJSON));
  await page.route((url) => url.pathname === "/assets", (route) => json(route, []));
  await page.route((url) => url.pathname === "/events", (route) =>
    json(route, { total: EVENTS.length, offset: 0, items: EVENTS }),
  );

  await page.goto("/map", { waitUntil: "domcontentloaded" });
  const canvas = page.locator(".maplibregl-canvas").first();
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  // The map is the backdrop; the opening centre must not sit under a panel.
  expect(await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.classList.contains("maplibregl-canvas"), [x, y])).toBe(true);

  // The layers draw once the style and the stubbed data have loaded; hover until they have.
  const panel = page.locator(".pin-info").first();
  await expect(async () => {
    await page.mouse.move(x - 40, y - 40);
    await page.mouse.move(x, y, { steps: 4 });
    await expect(panel).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30000 });

  // The asset and both events sit on one point: three pins, not two.
  const picker = panel.locator(".pin-info__nav select");
  await expect(picker.locator("option")).toHaveCount(3);

  // Stepping through them reaches each event's own record, then wraps.
  const seen = new Set();
  for (let step = 0; step < 3; step += 1) {
    const text = await panel.innerText();
    for (const { event_id } of EVENTS) if (text.includes(event_id)) seen.add(event_id);
    await panel.locator(".pin-info__nav .pin-info__arrow").last().click();
  }
  expect([...seen].sort()).toEqual(EVENTS.map((e) => e.event_id).sort());
});
