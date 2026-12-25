# Performance harness

Compares two versions of the app on one machine: a base, normally `origin/main`, and a
candidate. Both are built, served the way the packaged app serves them, and taken
through the same actions in the same browser. The result is a verdict for each measure.

## Run it

You need the Chromium of the project's Playwright (`npx playwright install chromium`), and
a Python interpreter with `server/backend/requirements.txt` and `requirements-desktop.txt`
installed. Close other programs first: the load average is recorded, but nothing can
correct for it.

```bash
cd dashboard
node perf/run.mjs --python /path/to/venv/bin/python
```

This compares `origin/main` with this checkout as it is on disk, in ten rounds. A round
takes about six minutes on a machine with four cores, so ten take an hour.

| Option | Meaning |
| --- | --- |
| `--base`, `--candidate` | A git ref, or a folder (it starts with `/` or `.`). To repeat a comparison, name the commit: `main` gets new data several times an hour |
| `--data` | The frozen data folder that both builds read. Default: the `data` folder of the base |
| `--runs` | Rounds, with one run of each build in every round. Default: 10 |
| `--only` | Some measures, for example `--only selection,pan_zoom` |
| `--out` | Where the results go. Default: a new folder in `perf-results` |
| `--work` | Where builds and temporary files go. Default: `aguayluz-perf` in your account's cache folder. Use a canonical private path owned by this POSIX account, not a symlink/shared folder. A missing cache is created privately; an existing unsafe path is refused, never chmodded. Windows symlinks/junctions are refused but native ACL qualification remains separate. Do not remove the cache during another run. |
| `--profile` | Default `legacy`; `workspace` explicitly compares two registry-based map trees using common readiness, initial map and camera-clock measures by default. Explicit candidate-only workspace measures are supported too; unsupported controls/measures are refused. |

For the unfinished registry-based Claude pilot versus its continuation, use
`--profile workspace --base <exact-claude-sha> --candidate <exact-candidate-sha>`.
Choose `--only cold_start,offline_cold_start,map_init,sources_at_start,layers_at_start`
for a bounded comparison; the unused minute-long idle window is skipped without
changing initial measurement events. Do not substitute a legacy driver. Use `--profile workspace --only mode_switch,time_step,panel_resize` for continuation-only measures; the base does not execute them and the owner has not set a limit. The locked Chromium is the default;
if the qualification environment requires explicit
`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`, the observed browser version and override
are in the receipt and native equivalence must not be inferred.

It writes `results.json`, with every raw sample and everything about the machine, the
browser, the builds and the data, and `results.md`, with one table. Both are written again
after every round. The exit status is 0 when every measure was taken, 1 when a run of a
measure failed and 2 when the comparison could not be made. It does not depend on the
verdicts.

Ctrl-C ends a run early. The harness then stops its servers and its browser, deletes its
temporary files and keeps what was taken so far. `results.md` says that the run is not
complete, and the exit status is 130.

`npx vitest run perf` runs the harness's own tests. Those of `browser.mjs` need the same
Chromium. Where there is none they are skipped, with a message.

## What happens in a run

1. Both versions are unpacked and built in the work folder. A build uses the installed
   packages of this checkout if the two lock files are the same, and `npm ci` if not.
   Builds are kept and used again. The checkout and its own build are not touched.
2. Each build gets the same measurement patch, `probe-plugin.mjs`, and no other change.
   The patch marks when a map is constructed and lets the harness listen to the map.
3. Each build runs through its own `desktop/launch.py --no-window --operator`, with a
   state folder of its own and a copy of the frozen data. The installed app's state
   folder is never used.
4. The browser is headless, 1280 × 800, and every page gets a new context. Map tiles
   from OpenStreetMap and Esri are answered with one small picture. All other outside
   hosts are refused, and the results name them.
5. Every page starts as on a first visit. Before it opens, files that the server wrote
   outside the data folder, such as a saved arrangement of the map, are put back to how
   the app's setup left them.
6. Each build is started once without measuring. If its pages do not open, the run ends
   here with the reason and the errors on the page. Then every round measures both, and
   the order of the two swaps from round to round.
7. After the last round the data of both builds is compared with what it was at the start.

## Measures

Lower is better for all of them. A layer is *drawn* at the first `idle` event of the map
at which `queryRenderedFeatures` returns a feature of that layer. A *frame* is one picture
that the map has drawn, seen by its `render` event.

| Measure | Unit | Starts | Stops |
| --- | --- | --- | --- |
| `cold_start` | ms | The server's process is created | The default layers of the map page are drawn |
| `offline_cold_start` | ms | The same, with every outside host refused, tiles included | The same |
| `map_init` | ms | The map's constructor is called | The map's `load` event |
| `layer_activation.barrios` | ms | Click on Barrios | The barrio boundaries are drawn |
| `layer_activation.gauges` | ms | Click on River gauges | The river gauges are drawn |
| `layer_activation.alerts` | ms | Click on Alerts | The alerts are drawn |
| `raster_tiles` | ms | The map jumps to Vieques, which it has not loaded yet | The first `idle` with every tile in view loaded |
| `pan_zoom.median` | ms/frame | A camera path begins: four legs of 1.5 s, three times | The path ends. The value is the median time from one frame to the next |
| `pan_zoom.p95` | ms/frame | The same path | The same, for the 95th percentile |
| `selection.record` | ms | Click on asset PWR00008, with the mouse already over it | Its name and ID can be read in its record |
| `selection.highlight` | ms | The same click | Its highlight is drawn. Today the map first flies to the asset for 0.45 s |
| `filter` | ms | Click on Water, which hides that asset type | Other assets are drawn and no water asset is. The value is the median of five clicks on one page |
| `heap` | MB | The three layers above are switched on and the four legs are run once | The JavaScript heap of the page after a forced collection |
| `renderer_memory` | MB | The same | The private memory of the page's process, right after `heap` |
| `cpu_idle` | CPU s | The map page is at rest and was opened 20 seconds ago | Sixty seconds later. The value is the CPU time of the page's process and the drawing process |
| `cpu_pan` | CPU ms/frame | The camera path begins | The path ends. The value is the CPU time of the same two processes for each frame |
| `sources_at_start` | count | The map page is opened | The default layers are drawn. The value is the number of sources in the map's style |
| `layers_at_start` | count | The same | The same, for the layers in the style |
| `large_vector_layer` | ms | Click on Stream reaches and canals, with the default water layers on and the whole island in view | Every part of the layer is drawn |
| `mode_switch` | ms | Select Hydrology from the unmodified overview | First idle with watershed/stream lines, canonical watershed census and power clusters gone, same map/camera |
| `time_step` | ms | Apply Dec 1–7, 2026 from all-dates hazard view | First idle with calibrated nonempty reduced alert source and actual alert pins drawn, same map/camera |
| `panel_resize` | ms | ArrowRight on the left dock separator | Two consecutive frames with 16px larger dock and correspondingly reduced uncovered frame, same map/camera |

The last three belong to the new interface only. The samples are descriptive and only on the candidate; no owner limit has been set, so the verdict cannot be PASS. Mode/time stop at MapLibre idle; dock resizing measures the layout, not an artificial GPU redraw. Preparation and date-window source-count calibration are excluded. The dated example must reduce a nonempty rendered source; stale, missing or empty data fails closed.

The three layers are switched on one after the other on one page, and each one stays on.
So the gauges are timed with the barrios on the map, and the alerts with both.

`cpu_idle` covers what a page repeats while nobody touches it. The page asks for the
server's health every 15 s. Sixty seconds hold a whole number of these requests, and of
everything else that comes every 60 s or a whole fraction of it, so every run has the same
work in it. What comes every five minutes, such as new gauge readings, is not covered.
`results.json` has the number of requests in the window and when it began. That is later
than 20 seconds if the page needed longer to open.

The camera path is refused as a measure when the map draws fewer than 20 frames, or shows
nothing while it moves. `results.json` has the number of frames, and of the animation
frames in which the map could have drawn one.

## Verdicts

- `pass`: the candidate's median is at most 20 % above the base's median, or at most one
  display frame (17 ms) above it. The frame is only allowed for times. Values per frame,
  memory and counts have the 20 % alone.
- `fail`: the candidate's median is above that limit.
- `inconclusive`: the base's own runs are spread further than the limit allows, measured
  from the first to the third quartile. The difference between the builds says nothing.
- `insufficient`: fewer than ten samples of either build.
- `error`: at least one run of the measure failed. The table gives the message.
- `not measured`: no driver yet.

Only `pass` counts as passed.

Above its table `results.md` warns of what makes the numbers hard to compare:

- The two builds did not draw the same number of features or tiles in a measure. Less is
  drawn sooner, so the faster build may only be the emptier one.
- There were errors on the pages: errors nobody caught, errors that the page or its map
  logged, and requests to the app's own server that failed, were answered with 400 or
  more, or were given up by the page because the answer took too long. A page without its
  data is also faster.
- A server wrote files that had to be put back, changed its data, or took files from its
  own tree because the frozen data lacks them.
- The run is not complete.

## Drivers

`drivers/base.mjs` knows the controls and layers of today's interface.
`drivers/candidate.mjs` is still the same one: a candidate with other controls or layers
needs a driver of its own before it can be measured. A driver gives each action a `start`
that performs it, a `stop` that describes what must then be on the page, and, if needed, a
`prepare` that is not timed. An action that is repeated on one page also has an `undo`.
`page-clock.mjs` lists the stop conditions; one of them asks for a least number of
features where a single one would say too little. The clock is the same for both builds: it
starts at the click itself or, for the jump to Vieques, just before the map moves.

## What is not measured

- The graphics card. Without one, Chromium draws with the processor; `results.md` names
  the renderer that was used.
- The app's own window. Only the server and the pages behind it are.
- A start with an arrangement that the user saved earlier.
- Real tile servers and the internet.
- The memory of map workers and of map geometry in `heap`. Both are in `renderer_memory`,
  which is only read on Linux.

Three things to know when reading the numbers:

- The launcher looks for its server every 0.2 s, so a cold start can vary by that much.
- Every request of a page passes through the harness, and the browser keeps no cache. A
  page that asks for many files pays more for that here than in the app.
- `large_vector_layer` is taken on the monitoring page in the base. The size of the map it
  was drawn on is in `results.json`: a larger map takes longer to draw.
