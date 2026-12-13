# Testing: the local app, the test cities, the in-app browser

## The local app

`npm install` once per worktree (Playwright), then `node local/server.js --port 8123 &` (port taken?
another one, and `TEST_URL=http://localhost:<port>/`). It serves `app/` with `/api/*` answered from
`local/city.json` (write calls kept in memory) and injects `?plugins=a,b` as `<script>` tags before
the app (= document-start). `/plugins` lists them. Stop the server you started when you're done.

- **`/test`** – the test city: `local/test-scene.js` is injected first. Its header documents the URL
  options (`seed`, `people`, `cops`, `fps`, `hold`, `date`/`time`) and `window.scTest`. Layout: a
  ring road x 0…16, z 0…8; buildings at x 1.4–2.6, 5.4–7.6, 10.4–12.6, z 0.4 to 1.6 / 2.6 / 3.6,
  front walls at z 0.4 facing north; people in rows on the sidewalks at z ±0.205 and 8 ± 0.205;
  officers at x 15.8; the 6 cars parked on z 8 from x 4.25. Ground (street) at y 0.038.
  Its city (`local/test-city.json`) is reset on every load; `/api/*` calls go to it when their
  `Referer` is a `/test…` page.
- **`/big-test-city`** – four copies of the full city in a 2 × 2 grid (`local/big-city.js`), for
  performance, highways, water, auto layout only. One check.
- Missing from the copy: loading-screen PNGs (served blank) and the Baloo font (from Google if online).
- `local/test-run.js` (flags in its header): headless run with `--plugins`, `--walk`, `--do`, screenshots
  at game seconds and a `report.json` of events. `local/shot.js URL out.png [--eval js] [--wait ms]`:
  one headless PNG (`NODE_PATH=$(npm root -g)` when Playwright is global).
- `local/clip-check.js`: the AK-47's reload pose against the gun's parts, numerically. Run it before
  looking at a pose change in the browser.

## Repeatable results

- `Math.random` is seeded; call `scTest.reseed()` right before the action you check (after
  `scTest.frames(1)`; `test-run.js --do` does this). Same seed → same deaths and hits; positions
  afterwards match only most of the time. Compare counts and events, not pixels.
- `fps=60` (default under Playwright, **not** in a normal browser: on a 120 Hz screen it runs double speed) gives a fixed 1/60 s step. Without
  it a slow page gets real-time frames, and walk mode caps a frame at 0.1 s: rates, reloads and timers
  then look broken when they aren't. Always add `&fps=60` in the in-app browser.
- Baseline: seed 1, `scResidents.blast(5, 0.2, 0.6, 2.5, 8, 0.3)` at the north row right after
  `reseed()` (core, walk mode, residents, cops) → 3 down at once, 6 deaths 20 game seconds later.
- Core compiles shaders ~3 s after ready; an action before that may still compile mid-run
  (`scCore.warmStats()` says whether it ran).

## The in-app browser (when headless Chromium won't start)

Playwright's Chromium can fail to launch here (`spawn UNKNOWN`). Then use the in-app browser:

1. `preview_start` with `http://localhost:<port>/test?plugins=…&fps=60`, then show its pane: a
   hidden page gets no frames and every wait hangs.
2. The JavaScript tool stops after ~45 s, and the pane runs anywhere from ~1 fps to full speed.
   Start the work with `scTest.job(async () => { … return result; })`, then call
   `await scTest.result()` until `done`.
3. To look at a moment of an animation, hold it with a test hook (e.g. `scWalk.reloadAk(0.66)`)
   rather than timing a screenshot.

## Walk mode in tests

- `await scTest.walk(x, z, [lx, ly, lz])` starts walking, stands there, looks there.
- Weapons: `scWalk.selectWeapon(id)`, `pressSlot('Digit2')`, `trigger(true/false)` (left button),
  `alt()` (right click); each weapon script has its own hooks (see `weapons.md`). Select the weapon
  and wait ~0.4 s (the switch animation) before firing.
- Headless walk mode: one `mouse.down/up` takes the pointer lock, the next ones shoot. Aim with
  `scWalk.moveTo` / `lookAt`; `mouse.click(x, y)` moves the mouse and turns the view.
- Traffic: hold a car with `car.parked = Infinity; car.speed = 0` before shooting it.

## Known noise

- `THREE.Object3D.add: object not an instance of THREE.Object3D. undefined` on every load: comes
  with the core alone, harmless.
- A tall building cut into chunks takes minutes in SwiftShader (headless).
