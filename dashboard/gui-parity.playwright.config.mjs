import fs from "node:fs";
import os from "node:os";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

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

const frontendRoot = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = findRepositoryRoot(frontendRoot);
const frontendUrl = "http://127.0.0.1:5173";
const backendUrl = "http://127.0.0.1:8000";
const seedScript = path.join(repositoryRoot, "server", "ingestion", "seed_demo.py");
// Allocate a dedicated per-run workspace; never seed the operator's outputs/.
// The teardown inherits the same environment from the Playwright runner.
// Playwright evaluates this file again in every worker process, and workers
// inherit the runner's environment. The workspace is therefore created once,
// under a variable only this config sets, so specs and the backend agree on it.
// AGUAYLUZ_DATA_HOME itself is never reused: an operator's own data home must
// not be seeded.
if (!process.env.AGUAYLUZ_GUI_PARITY_WORKSPACE) {
  process.env.AGUAYLUZ_GUI_PARITY_WORKSPACE = fs.mkdtempSync(path.join(os.tmpdir(), "aguayluz-gui-parity-"));
  process.env.AGUAYLUZ_GUI_PARITY_RUN_ID = randomUUID();
}
const parityWorkspace = process.env.AGUAYLUZ_GUI_PARITY_WORKSPACE;
process.env.AGUAYLUZ_DATA_HOME = parityWorkspace;
const backendCommand = fs.existsSync(seedScript)
  ? "python server/ingestion/seed_demo.py && python -m uvicorn server.backend.app:app --host 127.0.0.1 --port 8000"
  : "python -m uvicorn server.backend.app:app --host 127.0.0.1 --port 8000";

export default defineConfig({
  testDir: "./tests",
  // Removes the seeded review-queue fixture, and only ever a fixture — the
  // teardown refuses to delete anything that seed_demo.py did not create.
  globalTeardown: path.join(repositoryRoot, "server", "ingestion", "playwright.teardown.mjs"),
  testMatch: ["gui-parity.spec.mjs", "mobile-navigation.spec.mjs", "hazard-advisory.spec.mjs", "solid-waste-registry.spec.mjs", "nws-hydromet.spec.mjs", "electricity.spec.mjs", "drought-operations.spec.mjs", "aquifer-bands.spec.mjs", "water-use.spec.mjs", "hydro-inventory.spec.mjs", "hydro-intelligence.spec.mjs", "ionosphere.spec.mjs", "map-webgl-fallback.spec.mjs"],
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI
    ? [["line"], ["html", { outputFolder: "playwright-report/gui-parity", open: "never" }]]
    : "line",
  use: {
    baseURL: frontendUrl,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium-gui-parity",
      use: {
        ...devices["Desktop Chrome"],
        ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
          ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } }
          : {}),
      },
    },
  ],
  webServer: [
    {
      command: backendCommand,
      cwd: repositoryRoot,
      env: {
        ...process.env,
        PYTHONPATH: [
          path.join(repositoryRoot, "src"),
          repositoryRoot,
          process.env.PYTHONPATH,
        ]
          .filter(Boolean)
          .join(path.delimiter),
      },
      url: `${backendUrl}/health`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: "npm run dev -- --host 127.0.0.1 --port 5173 --strictPort",
      cwd: frontendRoot,
      env: {
        ...process.env,
        VITE_API_BASE: backendUrl,
        VITE_FEDERATION_API_BASE_URL: `${backendUrl}/api`,
        VITE_HUB_API_BASE_URL: `${backendUrl}/api`,
        VITE_SKYWATCHER_API_BASE_URL: `${backendUrl}/api`,
      },
      url: frontendUrl,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
