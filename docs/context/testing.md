# Testing without the real app: the local runner, the test cities, test hooks

## Testing without the real app

**Preferred (since 25 Nov 2026): the local app.** `node local/server.js --port 8123 &` serves the
saved copy in `app/` with `/api/*` answered from `local/city.json` (an anonymised `/api/city` dump, 93
projects; an optional `water` list in the city file; write calls kept in memory; `/api/city/changes` always
204) and injects the chosen scripts as classic `<script>` tags in
`<head>` before the app's module (= document-start). `node local/shot.js 'http://localhost:8123/?plugins=nuke' out.png [--eval js] [--wait ms]`
renders it in headless Chromium (SwiftShader; `NODE_PATH=$(npm root -g)` for Playwright) with the
welcome dialog suppressed – look at the PNG. For walk mode: click `#sc-walk-toggle`, one
`mouse.down/up` takes the pointer lock (works headless), the next ones shoot; aim with
`scWalk.moveTo` / `lookAt` (don't `mouse.click(x, y)`: moving the mouse turns the view). Cars drive
on – hold one with `car.parked = Infinity; car.speed = 0` before each shot. A tall building cut
into chunks is slow in SwiftShader (minutes). Missing from the copy: loading-screen PNGs (served as
blank) and the Baloo font (fetched from Google if the network allows).

**The test city (`/test`, since 27 Nov 2026)** – small and the same on every run. `local/server.js`
serves `/test` with `local/test-scene.js` injected before the plugins and a second in-memory city
from `local/test-city.json`, reset on every load of `/test`; `/api/*` calls go to it when their
`Referer` is a `/test…` page. The city: a ring road (x 0…16, y 0…8; north road y = 0) with 3
finished buildings facing north (gx 1, 5, 10; hours saved 12 / 40 / 130 → about 8, 12 and 20 floors).
`test-scene.js` (plain script, no `@version`, not in the loader):

- **Seeded `Math.random`** (mulberry32, `?seed=`, default 1) from document-start, so the app's
  crowd and traffic (they take `Math.random` when constructed) and the scripts use it. Workers made
  from a script `Blob` (the buildings' cutter) get their own seeded generator (`Blob`,
  `URL.createObjectURL` and `Worker` are wrapped for that).
- **Fixed frame step** (`?fps=60`; `0` = real time; default 60 when `navigator.webdriver` (Playwright),
  else 0 – in a real browser a fixed 1/60 per frame would run double speed on a 120 Hz screen):
  `requestAnimationFrame` callbacks all get the
  same timestamp per browser frame, advanced by exactly 1/fps; `performance.now()` returns that
  time plus 0.01 ms per call in this frame (a counter, not real time: with real time, checks like
  "more than 500 ms since …" flipped between runs and changed the outcome), capped at 95 % of a
  step; a frame that really takes over 250 ms gets the 95 % at once, so a busy-wait always ends
  (the nuke's 10 ms slice: ~1000 calls). Headless, the game then runs in slow
  motion (~5 frames per wall second in SwiftShader) – wait with `scTest.wait(seconds)` /
  `scTest.frames(n)`. `Date.now`, `setTimeout` and `setInterval` stay real time.
- **Fixed clock:** `?date=2026-06-22&time=14:00&timelapse=0.000001` added when missing (summer, no
  snow or Christmas, daylight). Welcome dialog marked as seen.
- **People:** once the app's crowd exists (`view.pedestrians` with a `net`), its `share` is raised
  until it has `?people=` (100) adults, those are kept (no children), placed in rows of 50 on the
  sidewalk lines (± 0.205) of the north road (city side, then outside), then the south road, facing
  the road, and held: `populate` becomes a no-op and `scNoTopUp` is set (no top-ups, so the dead
  stay dead; with `?hold=0` residents' own top-up runs), `share` is
  pinned (the residents' density setting does nothing here), `move` / `steer` skip people with
  `scHold`. Whoever the residents take over (`ownOf`) is theirs as usual.
- **Cars:** the app's 6 traffic cars (2 per building, no police under 4 buildings) on the south road's
  eastbound lane from x 4.25, 0.5 apart, `parked = Infinity`, `speed = 0` (`?hold=0`: they drive).
- **Officers:** `?cops=` (8) still officers (`scCops.placeAt`) at x 15.795, z 1…6.6, facing west.
  `placeAt` needs walk mode's `classes()`, which needs its camera, so they are placed the first time
  walk mode starts (`sc:walk`), or at once if that already works.
- **Reseeding:** how many numbers are drawn while the page loads depends on timing (three.js
  draws 4 per object uuid; the crowd and traffic draw when the data arrives), and things draw every
  frame, so the generator is reset in place (`random.reseed`; the app holds a reference to
  `Math.random`) before the crowd is made, at 'ready', and by `scTest.reseed()` – call it right
  before the action a test checks (`local/test-run.js --do` does).
- `window.scTest` = `{ seed, options, ready, whenReady, whenCops, people, cops, cars, buildings, view,
  time(), frame(), frames(n), wait(s), reseed(n) }`; events `sc:test-ready`, `sc:test-cops`; a red
  badge (`#sc-test-badge`). `local/shot.js` waits for `scTest.ready` on `/test`.
- `local/test-run.js`: open `/test` with `--plugins`, optionally `--walk x,z --look x,y,z`, `--before`
  js, then `--do` js right after `reseed()`, screenshots at `--at` game seconds, `report.json`
  (events `sc:shot`, `sc:kill`, `sc:blast`, `sc:car-exploded`, deaths, the action's result).
- Measured (core, walk mode, residents, cops; headless): ready at frame ~25 (a few seconds). A
  `scResidents.blast(5, 0.2, 0.6, 2.5, 8, 0.3)` at the north row after `reseed()`: 5 deaths on every
  run with seed 1 (4 before core 1.16: cached sound noise draws no `Math.random` now), the same positions 1 s later in about two runs out of three – some
  per-frame randomness still depends on timing (not found yet: no `Math.random` calls outside
  frames are left, and `performance.now` is a counter). Compare counts and events, not pixels.
  Core's shader warm-up runs ~3 s after ready (≈15–25 s in SwiftShader): an action before it may
  still compile mid-run; `scCore.warmStats()` shows whether it ran.

**The big test city (`/big-test-city`, since 9 Dec 2026)** – `local/big-city.js` builds, once at
server start, four copies of the main city (`--city`) in a 2 × 2 grid: each copy shifted by the
city's bounds (roads, water, buildings ± 3) plus 6 free tiles; copies 2–4 get seeded fresh UUIDs, a
name suffix (` II`, ` III`, ` IV`) and figures × 0.7…1.3. One straight connector road joins the
left and right copies (on the row where it's shortest and no building is within 2 tiles), one the
top and bottom copies (same, per column). A third in-memory city in `local/server.js`; `/api/*`
calls go to it when their `Referer` is a `/big-test-city…` page. No test scene is injected.

Older approach, still useful for unit-level checks:

- Node + the `three` npm package (r170 is close enough) to run script parts with a fake scene
  (extract functions from the script text with `new Function`).
- Headless Chromium (Playwright, SwiftShader) for renders: a test page with an import map to
  `node_modules/three`, a fake city built like the app (facade boxes with window texture, merged
  block mesh, hidden project groups, app-like car model), the script loaded as a classic script
  before three.js creates the renderer, and a fake clock (`performance.now` / `requestAnimationFrame`
  stubbed) to step frames.
- The user tests in the real browser and reports with screenshots.

### Repeatability and the older full-city tools

With the same seed and the same steps, the outcome of an action (who dies, who's hit) has been the
same on every run measured; exact positions afterwards matched in most runs but not all (some
per-frame randomness still depends on timing). Compare counts and events, not pixels. Act right
after `scTest.reseed()` (`test-run.js --do` does this). The older full-city tools are still there:
`local/harness.js` (fixed shots; `HARNESS_URL` can point at `http://localhost:8123/test`).
