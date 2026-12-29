import { expect, test } from "@playwright/test";

// Headings and big numbers take the font of the page's domain (src/lib/page-font.js).
// Body text stays in Inter everywhere.
const pages = [
  ["/hydromet", "h1", /^"?Instrument Serif/],
  ["/hydromet", "h2", /^"?Instrument Serif/],
  ["/electricity", "h1", /^"?JetBrains Mono/],
  ["/monitoring", ".ayl-domain-head h2", /^"?Instrument Serif/],
];

for (const [path, selector, font] of pages) {
  test(`${path} sets its ${selector} in the font of its domain`, async ({ page }) => {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    const heading = page.locator(`main ${selector}`).first();
    await expect(heading).toBeVisible();
    await expect(heading).toHaveCSS("font-family", font);
    await expect(heading).toHaveCSS("font-weight", "400");
    await expect(page.locator("body")).toHaveCSS("font-family", /^"?Inter/);
  });
}

test("the stat cards on the overview use the heading font", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator("main .fd-stat-card__value").first()).toHaveCSS("font-family", /^"?Instrument Serif/);
});
