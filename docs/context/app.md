# The app: how the city is built and how the scripts get into it

Worked out by reading the app's minified bundles (no source code was available). True for the
bundles `index-CfpD9v2e.js` + lazy-loaded `CityCanvas-Cbw4TX6E.js` + `index-CfR_kx9B.css` (brought in
on 8 Dec 2026; the scripts kept working without changes). Earlier builds: `index-BErtZ7Ms.js` +
`CityCanvas-HITv6BJv.js` (27 Nov), `index-CF0NHCg9.js` + `CityCanvas-kvJpXrfx.js` (26 Nov),
`index-Cj0dj4Sy.js` + `CityCanvas-CcnEJIm2.js` (25 Nov), `index-CuJOOrbL.js` + `CityCanvas-D7u1hgTg.js`,
`CityCanvas-D-BN8eQV.js`. Minified names (`Jf`, `Q`, `qp` …) change with every app build – find
things by their shape/strings.

## The app

- URL: private – not in this repository. The scripts `@match` the placeholder
  `https://your-savings-city-host.example/*`; users put the real address in Tampermonkey (see `README.md`).
- A Dutch "savings city": projects (buildings) are placed on a tile grid, connected by roads, cars
  drive around, winter/Christmas season and day/night from a clock (see "Clock, season, daylight").
- React + **three.js r186** (`WebGLRenderer`, one `Scene`, an **orthographic** camera seen from above).
- City data: `GET /api/city` → `{ projects: [{ id, gx, gy, facing, … }], roads: ["x,y,h|v", …], water: ["x,y", …], revision }`
  (`water`, since the 27 Nov build: tiles of lakes/canals, edited with `POST`/`DELETE /api/water {keys}`).
  While the page is open the app polls `GET /api/city/changes?since=<revision>` → 204 (nothing new),
  `{ reset: true }` (reload `/api/city`) or `{ revision, projects, deleted_projects, roads: {add, remove}, water: {add, remove} }`.
  Auto layout (3.0) empties `water` in both, places the city next to the welcome sign and blocks `/api/water` edits.
  Its layout is a street plan first (a boulevard of two roads one tile apart – the app drives that as a pair
  of one-way roads, see `a_()`-shaped one-way detection; runs of such a pair longer than 12 tiles without a
  crossing would become a highway – plus blocks), then lots flush against block sides; roads are the sides of
  the used blocks only. `scAutoLayout.preview({ …settings })` returns a layout for the server city without
  reloading (for tuning). Auto layout 3.1: a city of `PARK_FROM` (20) buildings or more gets a park lot
  (an item with no door and no cells of a building, placed first, so it takes the middle of the boulevard;
  never consolidated), as big as `PARK_SCALE` (2) × the biggest footprint, at least 5 × 4, at most a block;
  `scAutoLayout.park` = `{ x0, y0, x1, y1, facing }` (world tiles; null with the layout off). It also keeps
  the nearest empty block that shares a side with the city as a "spare" block with its roads: without it
  the park took the free tiles the public buildings had used (local city: library, cinema, fire station
  and police station lost their spot).
  `facing` 0 = N, 1 = E, 2 = S, 3 = W (front door side).
- The 3D code is in a lazily loaded chunk (`assets/CityCanvas-*.js`); it is not in a "Save page as"
  download – fetch it separately (DevTools → Network) when you need to read it.
- A copy of the app is in `app/`: `Savings City.html` + `Savings City_files/`
  (`index-CfpD9v2e.js` = React app + shared code, `CityCanvas-Cbw4TX6E.js` = three.js r186 and the
  whole city/traffic/rendering code, `index-CfR_kx9B.css` – 8 Dec 2026; logo and the HTML's
  references were updated to them). The copy is anonymised: the real host is replaced by the placeholder, the
  project names in the saved page are made up and the totals are those of the test city. The local
  runner picks up whatever `index-*.js` / `index-*.css` is there. Search it rather than reading it:
  it's minified, one line per file (e.g. `grep -o '.{300}isMeshBasicMaterial.{300}'`). When a
  developer brings in a newer copy, follow `docs/updating-app.md`.
- Menu buttons live in `.hz-tr .menu-mini` (scripts add `button.icon-btn.small` there). The
  disasters (monster, meteors, alien invasion, nuke) don't add their own: they're entries in the core's **Rampen**
  dropdown (`#sc-disasters`: `scCore.menu.add({ id, label, icon, active, order, onClick })`,
  `menu.update()` after a state change, `menu.items()`, `menu.open()`).
- The HUD (`.hud`): `.hz-tl` left (logo `h1.brand`, `section.totals`, `nav#project-list`), `.hz-tr`
  top right (menu row; the building's details card `.info-card` opens below it), `.hz-bc` bottom
  centre (Nieuw project / Wegen / Water), `.hz-br` zoom and rotate. The keys 1–9 open the bottom
  bar's tools (the app's `keydown` on window, bubbling; not in inputs, not with Ctrl/Alt/Meta).
- The Stadstour (the tour, core setting 'stadstour'): its button is `.tour-control` with a `#tour-panel`
  (the `.tour-control` of the Instellingen button has `#graphics-panel` – don't hide that one). The tour is
  the route `<city>/stadstour` (`go('tour')` = replaceState; the app's `co` table maps `city`/`overview`/
  `tour` to path segments, and `#/stadstour` is read at start). It starts from the T key (window keydown,
  bubbling) and from "Vanzelf starten" after idle minutes, stored as `localStorage['citysaver:tour']`
  = `{ auto, minutes }` (default auto on, 5 minutes). The core hides the button, stops T, reads that key
  back with `auto: false` and rewrites `/stadstour` addresses while the setting is off.
- Selecting: the view (`scCore.view()`) listens to `pointerdown/move/up` on its canvas. pointerdown
  keeps `view.down = { x, y, button, ground, dragging }` (and captures the pointer), a move of more
  than 5 px sets `dragging` (the map pans), pointerup clears `down` and – if it wasn't a drag, in
  view mode – picks: a car (`selectCar`), the helicopter, the billboard (`callbacks.onBillboard`)
  or a building (`callbacks.onSelect(projectId)`; `onSelect(null)` deselects). React sets
  `view.callbacks` again on every render. **Don't swallow only the pointerup** (the nuke did before
  4.0): `view.down` stays, the map then follows the mouse with no button held. To stop a click from
  selecting, set `view.down.dragging = true` and let the pointerup through.
- **The view's camera:** `updateCamera()` puts `view.camera` 150 from `view.target` along `az` and
  `elevation` (far 400), height of view `16 / zoom`, and sets the fog for that distance (`placeHaze`,
  also called from `updateDaylight`). Its frame step springs `az` to `π/4 + azIndex·π/2` and
  `elevation` to its default unless `view.down.orbit` (Ctrl + left drag); zoom limits are module
  constants (0.2 … 4, 18 driving), clamped in `zoomBy`, `zoomLimit()`, the zoom keys (`zoomKeys`), the
  tour and `focusProject`. Every picking and screen position goes through `view.camera` (any type).
- **Hiding the app's menus** (setting `hideAppUi`): CSS hides `.hz-tl`, `.hz-bc` and
  `.info-card`; `view.callbacks` is made a getter/setter that wraps every new object so
  `onSelect(id)` with an id is dropped; the hover label (`view.tooltip`, a `.city-tooltip` in
  `.city-overlay`) loses its "Klik voor details" line; a capture `keydown` on window stops 1–9
  (not while walking: walk mode's weapon keys).

## Scale

- 1 tile = 1 unit ≈ 20 m. Floor height `hf = 0.22`. Building base at y = 0.03.
- Car: 0.22 long, 0.105 wide (≈ 4.5 m). Roads: sidewalk top y = 0.036 (half-width 0.25),
  asphalt top y = 0.04 (half-width 0.16). Residents (our script) ≈ 0.135 tall.

## Getting into three.js (no app code is changed)

- **Renderer/scene** (in the core): three.js dispatches `observe` events on `window.__THREE_DEVTOOLS__` (an
  `EventTarget`) for every new renderer/scene if that object exists → scripts create it at
  `document-start` and catch the `WebGLRenderer`; wrapping `renderer.render` reveals the scene (first
  render with an `OrthographicCamera`). Walk mode swaps in its own `PerspectiveCamera` there.
- **Classes:** there is no global `THREE`. Borrow constructors from objects in the scene: Mesh,
  InstancedMesh, materials, `Color`, `Matrix4`, `Vector3`, `Quaternion` from instances;
  `BufferGeometry` = the prototype that owns `translate`; `Object3D` = prototype of the scene that
  owns `add`; `PerspectiveCamera` = parent class of `renderer.xr.getCamera()`; `BufferAttribute` =
  `geometry.attributes.position.constructor`.
- **BufferGeometry prototype trap** (in the core, `onGeometryProto`): a one-time setter for `isBufferGeometry` on `Object.prototype`
  reveals `BufferGeometry.prototype` the first time three.js constructs one (to patch
  `translate`/`rotateY`). Car tyres and walk mode both use it and **chain** an existing trap.
- **Traffic cars** (in the core, `traffic()`): the app moves cars with `traffic.cars.forEach(...)` every frame; hooking
  `Array.prototype.forEach` reveals the array (objects with `base`, `heading`, `from`, `to`, `speed`,
  `boost`, `parked`, `x`, `z`, `s`). Setting `car.parked = Infinity; car.speed = 0` stops one.
  Its cruise speed is `1.29 × boost` (or `base`), up to 2× on highways; the core (1.15) caps every car at
  80 km/h (`MAX_KMH`; 1 tile ≈ 20 m, 1 tile/s ≈ 72 km/h) with a clamping setter on `car.speed` (`capSpeed`,
  `car.scCapped`); `scCore.maxSpeed()` is the limit in tiles/s (services, drive use it too).
  Car i's 3D proxy is the object with `userData.car.index === i` (its `matrixWorld` is copied into
  the car batch every frame; scaling the proxy hides/squashes the car). Batches: `InstancedMesh`
  with `userData.cars` (array of car indices).
- **Helicopter**: one object with `userData.kind === 'helicopter'`, moved by the app every
  frame (lands on parking lots / roofs). **Cranes:** a group per building under construction: a mast
  mesh plus a head group (rotated by the app) with a hook (`BoxGeometry(0.22, 0.06, 0.1)`) and cable.
  To hide one of these for good, pin its `visible` to false with `Object.defineProperty` (the app
  sets `visible` itself).
- **Billboard:** one group (`userData.kind === 'billboard'`) at the first welcome-sign tile: panel
  `BoxGeometry(3.4, 1.7, 0.1)` at (2, 2.1, 1) with materials `[side×4, logo, logo]` (logo = canvas
  texture) and two posts `BoxGeometry(0.12, 1.3, 0.12)` at x 0.8 / 3.2. Built once, never rebuilt.
- **Squares** (merged, vertex colours): street lamps (post `#4b5058`, head `#f3e3a6`), benches (seat
  and back `#a0703c` on legs `#4b5058`), fountains (stone `#cfc6b6`, water `#69c3e6`; round with
  cylinders or square with boxes, up to 0.84 across).
- **Sound setting:** the app's sound button stores `citysaver:muted` ('1' = muted) and
  `citysaver:volume` (0…1, default 0.6; its level is volume²) in localStorage. Every script that
  plays sound sends it through one gain node (`out(ctx)`) that copies this setting twice a second,
  so muting also silences sounds already playing (sirens).
- **Overlay layer:** the app adds its layers in one call `scene.add(greenery, between, billboard,
  roads, buildings, chunks, cars, carBatches, exhaust, overlay)`; the last one holds selection/hover.
- **The app's own helpers** (in the core, `app()`; used by auto layout, residents, walk mode): the main module is imported again
  (`import(script.src)` → the same, already loaded instance) for exact footprints and front doors.
  Its export names are minified and **change with every build** (25 Nov: rotate moved from `A` to
  `j`, floors `w` → `T`, footprint cells `S` → `C`, which broke auto layout). So the scripts find
  them by the shape of their code (`findHelpers(m)`: regexes on `Function.prototype.toString`) and
  expose them under the old letters: `v` placed projects, `A` rotate, `a` door road keys, `w` floors,
  `S` cells, `n` welcome-sign tiles (an exported array of integer pairs; the 4-direction table
  `[[0,-1],[1,0],[0,1],[-1,0]]` is exported too and must be skipped; sign tiles x −6…−3, y −5…−4).
  Each pattern matches exactly one function; if a
  build changes a helper's code, update the regex (grep the new bundle for the old code's shape).
- **Response hooks:** `/api/city` can be read/changed by wrapping `fetch` / `Response.prototype.json`
  (auto layout does this).

## How the city is built

- **Per project:** a `Group` at `(gx, 0, gy)` with `userData.projectId` (also set on all children),
  normally `visible = false`. It contains:
  - the **facade mesh**: indexed geometry made of quads (4 vertices each) – per box ("mass", one per
    floor tier): 4 walls + 1 top. Material = facade material (`Lambert` with `map`, `vertexColors`,
    `customProgramCacheKey() === 'facade'`; shader: `diffuse *= texel.rgb; diffuse *= mix(vColor, 1, texel.a)`).
    Wall UVs: `u` = distance along the wall / (wall length / round(length / 0.5)), `v = y / 0.22`
    (windows). Tops use the plain spot `uv = (0.04, 0.96)` (texel alpha 0 → vertex colour shows).
  - a base slab (`#9a9894`, y 0–0.03), roof details (gable roofs, rooftop boxes, spires, cones),
    the lot (paving, trees, bushes) – merged vertex-coloured meshes.
- **City blocks ("chunks"):** what you actually see. For every 16×16-tile block the app merges all
  projects' meshes (world coordinates, non-indexed, uv added) into one mesh with material `[facade]`.
  Rebuilt when data changes → scripts that remove triangles must re-apply after a rebuild.
- **Houses** use the same facade boxes (`If(rects, height, 0.03, colour, roofColour)`) plus gable roofs.
- **Cars:** model = merged boxes (body `0.22×0.045×0.105` at y 0.022, glass cabin `#5fe0d8`, roof,
  lights `#fff6c2`, 4 tyres `0.044×0.04×0.016` colour `#2a2a2e` at z = ±0.0445, taxi/police extras),
  cached per variant (`sedan:0..5`, `taxi`, `police`, `sport`). Parked cars on parking lots are clones
  of it baked into the lot ground mesh (`clone → rotateY → translate(x, 0.03, z)`).
  New in Nov 2026: barrel roll, exhaust particles, speeding tickets.
- **Ground:** a `PlaneGeometry(4000, 4000)` at y 0, Lambert `#c4e2a6` (winter snow comes from the
  app's shader patch, not this colour), and a blue one (`#23557e`) at y −0.3 under it (water shows
  through where the ground's shader cuts it out). Scene fog (app view: near ≈ 139, far ≈ 492).
- **Trees:** on open land = 3 `InstancedMesh`es side by side (trunk Box `0.045×0.12×0.045`, crown
  Icosahedron r 0.11, top Icosahedron r 0.075), one instance per tree. On lots/squares = merged:
  brown trunk box `#8a5a3b` + two green icosahedron balls. Christmas trees (winter) are cones.
- **Street lamps:** merged into the squares/junctions mesh: post `#4b5058` (0.024 × 0.32 from
  y 0.03) + head `#f3e3a6` (0.06 × 0.03 × 0.06).
- **Road boxes:** asphalt is one instanced box per segment (normal roads 1 × 0.04 × 0.32 with
  sidewalk blocks 0.5 wide beside them; **highway** segments 1 × 0.04 × 0.48 and no sidewalks;
  junction squares 0.48 × 0.48). Highway segments are merged with their **highway lamps** (post 0.024 ×
  0.42 from y 0, head 0.08 × 0.06 × 0.08 at y 0.42) into one **indexed** mesh (`Yp` keeps the index of
  box geometry), unlike the other merged meshes. Walk mode flattens such a mesh (only if it holds a
  prop colour) before it cuts props out of it; residents find highways by the 0.48 boxes.
- Colours in vertex attributes are **linear** (three.js colour management converts hex sRGB).

## Gotchas found along the way

- The app draws its scene with more than one orthographic camera: the night map draws the city
  top-down (layer 3, an override material) to find what blocks the lamps' light, but only when its
  light list changes (a lamp goes out, a building goes dark). Only the view's own camera
  (`view.camera`, also what `scCore.camera` returns) may be swapped for the first-person one: swapped
  for that pass too, it sees the first-person view and every lamp's light goes out.
- The app's CSS has short global class names (`.flash` is a full-screen red vignette, `.hearts`):
  our own UI classes can pick up its styles – prefix them (`sc-…`) or scope them under an id.
- Residents' sidewalk paths: the road graph shifted 0.205 to one side; at a corner the two lines
  meet at the sidewalk corner (edge ends at `s1 = 1 + 0.205·(oNext·dir)`, next starts at
  `s0 = 0.205·(o·dirNext)`), so they only touch asphalt on a real, complete crossing.

- Transparent canvas: additive effects turn black against the sky in walk mode → walk mode sets an
  opaque `scene.background`.
- Things placed on the sidewalk must sit at y = 0.036 (asphalt 0.04), not 0.
- Triangle counts that aren't a multiple of 3 broke typed-array lengths – always `Math.floor`.
- Several scripts hooking the same thing (prototype trap, `forEach`) must chain, not replace.
- Don't search all city triangles per hit/frame – use bounding boxes and caches.
