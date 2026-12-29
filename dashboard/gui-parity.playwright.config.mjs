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
// Playwright evaluates this config in the runner and again in each worker; the
// runner exports the workspace before it spawns them, so workers reuse it.
let parityWorkspace = process.env.AGUAYLUZ_GUI_PARITY_WORKSPACE;
if (!parityWorkspace) {
  parityWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), "aguayluz-gui-parity-"));
  // AGUAYLUZ_DATA_HOME repoints DATA as well as OUTPUTS (server/backend/main.py,
  // src/aguayluz/__init__.py), so an empty workspace leaves every page without
  // its committed datasets. Seed them the way desktop/setup_actions.py's
  // prepare_workspace() does; exports/ stays empty for seed_demo.py's fixture.
  fs.cpSync(path.join(repositoryRoot, "data"), path.join(parityWorkspace, "data"), { recursive: true });
  process.env.AGUAYLUZ_GUI_PARITY_WORKSPACE = parityWorkspace;
  // The copy is about 90 MB. Only the process that created this mkdtemp workspace
  // removes it, on exit, after globalTeardown has dealt with the seeded fixture.
  // It removes the data/ copy and what the map saved (preferences/), then exports/
  // and the workspace only if they are empty: when gui_parity_teardown.py refuses
  // cleanup it leaves the fixture and its ownership marker in exports/ as evidence,
  // and those must survive.
  const createdWorkspace = parityWorkspace;
  process.on("exit", () => {
    for (const directory of ["data", "preferences"]) {
      fs.rmSync(path.join(createdWorkspace, directory), { recursive: true, force: true });
    }
    for (const directory of [path.join(createdWorkspace, "exports"), createdWorkspace]) {
      try {
        fs.rmdirSync(directory);
      } catch (error) {
        if (error.code === "ENOENT") continue;
        console.error(`gui-parity: kept ${createdWorkspace} (${error.code}): inspect exports/`);
        return;
      }
    }
  });
}
process.env.AGUAYLUZ_DATA_HOME = parityWorkspace;
process.env.AGUAYLUZ_GUI_PARITY_RUN_ID = randomUUID();
const backendCommand = fs.existsSync(seedScript)
  ? "python server/ingestion/seed_demo.py && python -m uvicorn server.backend.app:app --host 127.0.0.1 --port 8000"
  : "python -m uvicorn server.backend.app:app --host 127.0.0.1 --port 8000";

export default defineConfig({
  testDir: "./tests",
  // Removes the seeded review-queue fixture, and only ever a fixture — the
  // teardown refuses to delete anything that seed_demo.py did not create.
  globalTeardown: path.join(repositoryRoot, "server", "ingestion", "playwright.teardown.mjs"),
  testMatch: ["gui-parity.spec.mjs", "mobile-navigation.spec.mjs", "hazard-advisory.spec.mjs", "solid-waste-registry.spec.mjs", "solid-waste-closure.spec.mjs", "nws-hydromet.spec.mjs", "electricity.spec.mjs", "drought-operations.spec.mjs", "aquifer-bands.spec.mjs", "water-use.spec.mjs", "hydro-inventory.spec.mjs", "pr-iom.spec.mjs", "hydro-intelligence.spec.mjs", "ionosphere.spec.mjs", "map-webgl-fallback.spec.mjs", "map-pin-panel.spec.mjs", "gis-workspace.spec.mjs", "monitoring-board.spec.mjs", "page-fonts.spec.mjs"],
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
