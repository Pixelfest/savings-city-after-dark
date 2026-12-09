# Savings City – context for working on these scripts

Notes for future sessions: what the Savings City app is, how its 3D city is built internally, and
how these Tampermonkey scripts get into it. Everything here was worked out by reading the app's
minified bundles (no source code was available) and is true for the versions seen in Nov 2026
(bundles `index-CfpD9v2e.js` + lazy-loaded `CityCanvas-Cbw4TX6E.js` + `index-CfR_kx9B.css`, brought in on 8 Dec
2026 – the CSS unchanged, the scripts kept working without changes; before that `index-BErtZ7Ms.js` +
`CityCanvas-HITv6BJv.js` of 27 Nov, `index-CF0NHCg9.js` + `CityCanvas-kvJpXrfx.js` of 26 Nov, `index-Cj0dj4Sy.js` +
`CityCanvas-CcnEJIm2.js` of 25 Nov,
`index-CuJOOrbL.js` + `CityCanvas-D7u1hgTg.js`, and `CityCanvas-D-BN8eQV.js`).
Minified names (`Jf`, `Q`, `qp` …) change with every app build – find things by their shape/strings.

**This repository is public.** Never write the real app's address, its owner, people's names or
real project data here – see "Privacy rules" in `AGENTS.md`. Where an address is needed, use the
placeholder `https://your-savings-city-host.example/`.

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
  reloading (for tuning).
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
  developer brings in a newer copy, follow `AGENTS.md` → "Updating the app files".
- Menu buttons live in `.hz-tr .menu-mini` (scripts add `button.icon-btn.small` there). The
  disasters (monster, meteors, alien invasion, nuke) don't add their own: they're entries in the core's **Rampen**
  dropdown (`#sc-disasters`, core 1.8: `scCore.menu.add({ id, label, icon, active, order, onClick })`,
  `menu.update()` after a state change, `menu.items()`, `menu.open()`).
- The HUD (`.hud`): `.hz-tl` left (logo `h1.brand`, `section.totals`, `nav#project-list`), `.hz-tr`
  top right (menu row; the building's details card `.info-card` opens below it), `.hz-bc` bottom
  centre (Nieuw project / Wegen / Water), `.hz-br` zoom and rotate. The keys 1–9 open the bottom
  bar's tools (the app's `keydown` on window, bubbling; not in inputs, not with Ctrl/Alt/Meta).
- Selecting: the view (`scCore.view()`) listens to `pointerdown/move/up` on its canvas. pointerdown
  keeps `view.down = { x, y, button, ground, dragging }` (and captures the pointer), a move of more
  than 5 px sets `dragging` (the map pans), pointerup clears `down` and – if it wasn't a drag, in
  view mode – picks: a car (`selectCar`), the helicopter, the billboard (`callbacks.onBillboard`)
  or a building (`callbacks.onSelect(projectId)`; `onSelect(null)` deselects). React sets
  `view.callbacks` again on every render. **Don't swallow only the pointerup** (the nuke did before
  4.0): `view.down` stays, the map then follows the mouse with no button held. To stop a click from
  selecting, set `view.down.dragging = true` and let the pointerup through.
- **Hiding the app's menus** (core 1.8, setting `hideAppUi`): CSS hides `.hz-tl`, `.hz-bc` and
  `.info-card`; `view.callbacks` is made a getter/setter that wraps every new object so
  `onSelect(id)` with an id is dropped; the hover label (`view.tooltip`, a `.city-tooltip` in
  `.city-overlay`) loses its "Klik voor details" line; a capture `keydown` on window stops 1–9
  (not while walking: walk mode's weapon keys).

## Clock, season, daylight (26 Nov 2026 build)

- `clock = V_()`: `Date.now`, or with `?date=YYYY-MM-DD` / `?time=HH:MM` (Europe/Amsterdam) a clock
  that starts at that moment, running `?timelapse=N` times as fast (any N > 0; 1e-6 ≈ stopped).
  Read once, when the city view is constructed (class field), only for season and daylight.
- `season = pv(date)`: `{ snow: month 11–2, christmas: Nov – 6 Jan }`. **`?winter=` is gone.** Snow
  patches three.js' shaders (`pf()`) and adds a snowfall layer (camera layer 1); Christmas adds
  lights, wall glows and a Christmas square. Can't be switched off live.
- `updateDaylight` (every 250 ms): the real sun position at a fixed place in the Netherlands (constant in the bundle) for the
  clock → sun direction/colour/intensity, sky, fog, `night` (1 − smoothstep(−5°, 4°, altitude)),
  `sun.shadow.intensity`. At night (`night` ≥ a threshold) the frame is drawn through a bloom
  `EffectComposer` (render targets) instead of a plain `renderer.render(scene, camera)`; lamp posts,
  car lights and a "night map" (light pools) light the city.
- Renderer: `antialias`, `alpha`, `setPixelRatio(min(devicePixelRatio, 2))`, PCF shadows from the
  sun (`DirectionalLight`, 2048² map with a depth texture), AgX tone mapping (7). No ambient
  occlusion of its own (the graphics script adds one).
- The graphics script uses all this: winter / day-night settings write `?date`/`?time`/`?timelapse`
  at document-start (remembering what it wrote in localStorage `sc-graphics:url`, so parameters
  typed by hand win); shadows toggle `sun.castShadow` + `shadowMap.enabled`; pixel size wraps
  `setPixelRatio` (core `onRenderer`); SSAO draws the frame through core `onDraw` (scene into a
  HalfFloat MSAA target with a FloatType depth texture – 24-bit depth was too coarse over the
  camera's 1…400 range – then an AO pass and a blurred composite with tone mapping; classes
  borrowed from the sun's shadow map). `window.scGraphics.ao.U.show.value = 1` shows the AO buffer.
  Graphics 1.2: the AO was there but too faint to see (radius 0.25, intensity 1.4); now radius 0.45,
  intensity 2.0 and an angle bias of 0.3 (was 0.15) so flat ground seen at a grazing angle in walk
  mode doesn't shade itself. `show.value = 2` shows the normals (cyan/pink), not the raw AO.
  **Graphics 1.3 (27 Nov build):** the app draws every frame through its bloom composer
  (`this.bloom.render(scene, camera)`, a render target, not only at night). Graphics 1.2 skipped the
  AO when a target was set, so it silently stopped working. Now the scene goes into the AO's own
  target, and the AO output goes back into the composer's target (`prev`) for the composer to finish
  (tone mapping and colour space come from its last pass). Daylight only: `scCore.view().night > 0.5`
  skips it. Check with `window.scGraphics.ao.state()` (`frames` grows when it runs).
  **Graphics 1.4:** the composer's render pass clears its own target and then renders with
  `renderer.autoClear = false`, so the AO's scene target was never cleared and every frame piled
  onto the last (anything moving – rain, snow, cars – smeared into streaks). The AO now clears its
  scene target (`renderer.clear()`) before drawing into it.
  **Graphics 1.5: one post-processing chain** (`window.scGraphics.post`, also still `.ao`). The
  scene is drawn once into the HalfFloat/FloatDepth target whenever any effect is active; then
  optional passes: AO (full size, daylight) → `aoRT`; light shafts (half size, HalfFloat) →
  `shaftRT`; and one composite into `prev` that does lens (barrel distortion + chromatic
  aberration), AO, outlines, haze and rays, then tone mapping. Nothing active (no AO, outlines,
  sun shafts, burst or lens kick) → the app draws as before, at no cost.
  - Outlines: Laplacian of depth along x and y – view z for the orthographic camera, 1/z for a
    perspective one (both linear on screen on a plane), divided by the world size of a pixel
    (`2 / (proj[1][1] · height)`): zero on flat surfaces, large on creases and silhouettes.
  - Sun shafts: each view ray is clipped to a haze slab `0 ≤ y ≤ top` and marched (24 steps,
    jittered) through `sun.shadow.map.depthTexture` with `sun.shadow.matrix`. The app's shadow map
    is PCF (`shadowMap.type = 1`) so the depth texture has a `compareFunction`: it must be read as a
    `sampler2DShadow` (`texture(tShadow, vec3(uv, z + bias))` = lit 0…1), which three.js binds
    fine in our replaced shaders. Not physical on purpose: haze in shadow darkens (`dim`), sunlit
    haze adds a glow (`glow` × sun colour, or the panel's colour by `tint`), so shafts show without
    fogging the city. Wind: value noise drifting with time modulates the density per step. The
    haze values are core settings since graphics 1.6 (`hazeTop`, `hazeThick`, `hazeDim`, `hazeGlow`,
    `hazeColor` – the core's `type: 'color'` –, `hazeTint`, `hazeWind`), section "Nevel
    (zonnestralen)", shown only while `shafts` is 2 (`when`); 1.5 kept them in localStorage
    `sc-graphics:haze` with a floating panel (`hazePanel`), taken over once and removed.
  - Bursts: `window.scLightBursts` (a Set, created by whoever loads first) of
    `{ x, y, z, radius, strength, color: [r, g, b] }` in world units, updated by the owner every
    frame and deleted when done. The strongest gets a radial blur (48 samples towards its point on
    screen) of what's bright (> 0.6) within ~3 radii of it. Its strength also kicks the lens
    (`BURST_KICK`); every `sc:blast` adds `BLAST_KICK`; the kick decays in `KICK_DECAY` s.
    Nuke 3.6 adds its fireball (spike at the flash, the fireball, then the glowing cap, scaled with
    the yield like its light boost).
  - Debug views: `scGraphics.post.U.show.value` = 1 AO, 2 normals, 3 outlines, 4 shafts.
  - Testing headless: SwiftShader draws about one frame a second, so a nuke's first frame is
    already seconds after the flash. Slow the page's clock (wrap `performance.now` in an init
    script and scale it after the click) to see the flash and fireball.

**Graphics 1.7: reflections, facade relief and the other GPU effects** (`window.scGraphics.reflect`).
  - Both are code injected into the app's facade shader (`MeshLambertMaterial`, `onBeforeCompile`
    = the app's, cache key `'facade'`). Every facade material (the app's, core's `darkFacade`
    clones, buildings' `facade+scPieces`) shares that program and wraps the original's
    `onBeforeCompile`, so ours must be in before the first compile: an `onRender` hook looks for
    the material (`core.isFacade`) every 10th render of the scene until it finds it and wraps it.
    If it was already compiled, `state().late` is true and nothing happens (no error) until a
    reload. The settings only set uniforms afterwards (`scReflOn`, `scDetail`, …).
    Check: `scGraphics.reflect.state()` (`found`, `injected` = programs that got the code,
    `captured` = probe faces drawn), and the facade programs in `renderer.info.programs` have the
    `sc*` uniforms. `scGraphics.reflect.U.scReflShow.value = 1` shows only the reflections.
  - Pane mask: the window texture (128², `ym()` in the bundle) has its glass at
    `fract(uv)` 0.43…0.625 × 0.25…0.805 – the same box the app's lit-windows code uses; frame
    0.352…0.648 × 0.219…0.89, sill 0.328…0.672 × 0.172…0.227. Wall tangent (where `u` grows) is
    `(n.z, 0, −n.x)`, `v` is up; a bay is ≈ 0.5 wide, a storey 0.22.
  - Relief: a height field of those boxes, gradient by central differences, faded out by
    `fwidth(vMapUv)` (windows smaller than ~25 px get none – they'd shimmer), plus a random tilt
    per pane. Sets the view-space `normal` before `lights_lambert_fragment`, so the sun shades it.
  - Reflection probe: a 3×2 atlas render target (`post.RT`, borrowed from the shadow map – no cube
    render target or CubeCamera is reachable), one 90° face per frame with a PerspectiveCamera
    taken from `renderer.xr.getCamera()`'s parent class (as walk mode does), drawn with the raw
    render in a core `onDraw` hook registered before the post chain's (which ends the draw).
    Per face: viewport + scissor (so the clear stays in the tile), clear alpha 0, shadow map not
    updated, the atlas uniform set to null while drawing into it. Probe at the eye (perspective
    camera) or at `REFL_HEIGHT` under the middle of the view (orthographic). The scene has no
    background (the canvas is transparent), so alpha 0 in the atlas = sky: a gradient from the
    fog colour to `SKY_ZENITH`, dark at night (`view.night`). Mixed into `outgoingLight` before
    `opaque_fragment`, with `totalEmissiveRadiance` kept on top (lit windows still glow).
  - Window texture: `WINDOWS` in the script has the app's layout (the fillRects of `ym()`; the
    sill's shadow is `#f3f3f3` – three.js scales the colour in linear space) and a symmetric one;
    setting "Ramen" rewrites the DataTexture's pixels (row 0 = canvas bottom) and sets the relief's
    frame and sill boxes (`scFrame`, `scSill` uniforms). The glass box must stay where it is.
    The render target class is borrowed by the reflections themselves too (every 30th frame while
    missing): before, a late shadow map meant no borrow and silently no reflections.
  - Reflection levels (`REFL_SIZES`, `REFL_FACES`): Laag 96 px faces every other frame, Hoog
    192 px every frame, Ultra 320 px two faces a frame (the whole probe every 3 frames).
  - **The rest of the world** (all other Lambert materials): the app's `lf()` puts one
    `onBeforeCompile` (the night lights, `cf()`) on `MeshLambertMaterial.prototype`. `wrapWorld`
    wraps that prototype function once (marker `__scWorld`; checked every 10th render because the
    app sets it again when the view is rebuilt) and recompiles materials already compiled with it.
    The program cache key is that function's text, the same for every material, so the injected
    code is the same everywhere and differs only by uniforms (shared `U`, plus `scSway` per
    material in `userData.scSwayU`). Materials with an `onBeforeCompile` of their own that still
    call `cf()` (the ground: `waterMask`; the billboard) are found by `scanScene` (a few times at the
    start, then every 120 frames) and wrapped one by one with key `<old key>+scWorld`; keys starting
    `facade` or `sc-` are skipped. `injectWorld` leaves any shader without `vNightPos` alone.
    `state()`: `world`, `worldInjected`, `ownWrapped`, `swayMats`.
    What goes in (chunks `W_PARS`, `W_LIGHT` after `lights_fragment_end`, `W_OUT` before
    `opaque_fragment`, `W_SWAY` after `begin_vertex`):
    cloud shadows (2-layer value noise in world xz, drifting; only `directDiffuse`, i.e. sunlit
    parts), light from the ground (upward-facing irradiance tinted `BOUNCE_GROUND` on walls, fading
    with height), water (the only material with define `NO_SNOW`: rippled normal, Fresnel mix with the
    probe, sun glint), wet streets (`#else`: grey, unsaturated, upward surfaces – asphalt and
    pavements – only in wetter stretches (`DAMP_SCALE` noise), darkened with a dull sheen whose
    normal is tilted by asphalt grain (`GRAIN`, two sizes, faded by `fwidth` so it doesn't shimmer;
    two probe lookups averaged), puddles from noise as smooth mirrors; off when
    `view.season.snow`), swaying
    crowns (instanced polyhedra – the app's trees on open land are `DodecahedronGeometry`
    `InstancedMesh`es; trees on lots are not instanced and don't sway, nor do shadows).
  - Wet streets at night: the app adds its night light (night map: lamp pools, window glow) to
    `reflectedLight.directDiffuse` before `aomap_fragment` (chunk `sf`), so in `W_OUT` the irradiance
    `directDiffuse / diffuse` is lamp light at night; wet patches add it again (`WET_NIGHT`, grainy on
    asphalt), scaled by `uNightStrength`.
  - Glow setting (`bloom`): the app's `view.bloom.bloomPass` (UnrealBloomPass) gets
    `strength = constant × night` every frame; a getter/setter on that pass scales it by `BLOOM`.
  - AO in walk mode: `AO_RADIUS` (6 tiles) is for the top view; in walk mode `AO_RADIUS_WALK`
    (0.12), the screen radius capped at `AO_SCREEN_MAX` and divided by the samples that land on
    screen – the big radius made AO change with whatever was in view.
  - Sun glints: Blinn-style `pow(dot(R, sun), GLINT_POWER)` on panes, water and wet streets,
    masked by how much sun the spot gets (`directDiffuse / (diffuse · sunColour / π)`, so shadowed
    spots don't glint). Night windows (facade): the app's lit-window hash undone and redone per
    pane with on/off over `NIGHT_CYCLE` s, colour temperature, curtains and TV flicker.
  - Tilt-shift: in the post chain's output pass (orthographic camera only), a 16-tap disc blur
    growing outside a sharp band of `TILT_BAND` around the middle, plus `TILT_SATURATE`.
  - Sharp shadows: shadow map 4096 (`SHARP_MAP`), and in walk mode the shadow camera narrowed to
    `SHARP_RADIUS` around the eye; back to the app's 2048 when off.
  - Cost, full city (draw calls / triangles per frame, winter evening, top view): everything off
    172 / 343 k, defaults (reflections Laag, clouds Licht, …) 206 / 468 k, everything on (Ultra,
    puddles, tilt-shift strong, sharp shadows) 354 / 837 k. All the shader effects together are
    negligible; the cost is the probe (and Ultra's extra faces). The browser pane caps at 30 fps,
    so frame time didn't move there.
  - Once, right after switching all these settings back and forth quickly in the full city, the view
    went pale with no buildings until a reload; not reproduced since (a rerun of the same sequence
    was fine). If it comes back: before reloading, read `renderer.getRenderTarget()`,
    `getScissorTest()`, `shadowMap.autoUpdate` and `scGraphics.reflect.state()`.

## Night lights and lights out (core 1.6, buildings 1.5, nuke 3.5)

Most night light is not in the scene graph, so breaking geometry doesn't switch it off (before
these versions a nuke left halos of light where buildings had stood):

- **Night map:** light pools drawn into a texture (`view.nightMap`, its own pass) that the
  materials sample. Static entries (`view.staticLights`) come from `gatherStaticLights()`, which
  runs when `view.staticLightsDirty` is set and reads `view.placed` (per finished building: a
  `Rect` + a `Glow` per footprint rect) and `view.lamps` (per lamp: a `Lamp` pool + a `Glow`).
  Car lights are added every frame.
- **Christmas:** bulbs (`view.lights`, Points) and wall glows (`view.wallGlows`, an additive Mesh)
  from `syncLights()` when `view.lightsDirty` is set, per project from `view.entries` (Map by id).
- **Street lamps:** `view.lamps` = road lamps (also in `view.lampPosts.object`: pole and head
  InstancedMeshes, instance i = lamp i; the heads' emissive follows the night) followed by the
  highway lamps (merged into the road mesh). Glow sprites: `view.lampGlow` (Points, one per lamp
  in the same order, colour in `aColor`, additive). All set again when the roads change.
- **Lit windows:** the facade shader lights random panes when its `uNight` uniform is > 0.

`view` is the app's city class, found through React (`scCore.view()`): the canvas' container div's
`__reactFiber$…` → up the fibers → a hook whose ref holds an object with `staticLights`, `nightMap`
and `gatherStaticLights`. The core wraps `gatherStaticLights` and `syncLights` on that instance and,
while they run, swaps in `placed` / `lamps` / `entries` without the dark buildings and dead lamps;
`lampGlow.set` is wrapped to darken again after the app resets the lamps.

- `scCore.lightsOut(id | ids)` – a building's glow, bulbs and wall glows go out (buildings calls it
  when a building comes down or is claimed by the nuke).
- `scCore.lampsOut(x, z, r, { fell })` – lamps within r: glow sprite black, head swapped into an
  unlit copy of the heads mesh (`userData.scDarkHeads`); `fell` (bool or `fn(d, lamp)`) also
  removes the post. Every `blast` on the damage bus (except `source: 'nuke'`) does this for its radius;
  the nuke does it as its front passes, `fell` where `keepHeight(d)` < 0.47.
- `scCore.darkFacade(mat)` – a cached clone of the facade material whose `uNight` is its own 0
  (same shader program). Chunks of a building that is down, and the nuke's chunk set, use it.

## Ambient occlusion range (graphics 1.10)

The AO samples a disc on screen of `radius` world units, capped at `AO_SCREEN_MAX` of the view. The
distance falloff uses the radius that disc really covers (`rEff = radius × capped / uncapped`): with
`AO_RADIUS` 6 and the falloff on the full radius, walls far behind a patch of ground still counted and
drew dark bands straight down from every building (screen-shaped). `AO_RADIUS` is 1.5 now.

## Explosion lights (graphics 1.8, nuke 4.3)

Explosions are real point lights (setting "Licht van explosies": Uit / Licht / Licht en schaduw).
- Source: every entry of `window.scLightBursts` (rockets' `scRockets.bang` – also aliens and petrol
  pumps – and the nuke's fireball) plus, for blasts without one, a short burst graphics makes itself on
  `sc:blast` (not `source: 'yuletide'`) and `sc:car-exploded` (meteors, exploding cars). It's skipped
  when a strong burst is already within reach.
- The app's three.js build has no `PointLight` (tree-shaken) but the renderer still handles point lights
  and cube shadow maps. Graphics builds the classes: `Light` and `LightShadow` are the parents of the
  sun's `DirectionalLight` / its shadow, `PerspectiveCamera` the parent of `renderer.xr.getCamera()`'s
  class; the light sets `isPointLight`, `distance`, `decay`, the shadow `isPointLightShadow`.
- A pool of `LIGHT_POOL` lights stays in the scene (intensity 0 when idle; `userData.scBurstLight`):
  adding/removing/hiding lights or switching `castShadow` recompiles every shader. Only the first casts
  shadows; its `shadow.autoUpdate` is off and `needsUpdate` is set once per frame while it's busy, so the
  cube (6 renders) is drawn once per frame and not at all when nothing explodes.
  The cube is also drawn once as soon as the light exists: every lit shader samples it, and with no
  texture there WebGL refuses the draw calls (no error in the console) – in 1.8 the whole city was
  gone until the first explosion.
- Something that should not block explosion light (the nuke's mushroom cloud, which the fireball sits in)
  gets a `customDistanceMaterial` that writes nothing: the point-light shadow pass uses that material,
  the sun's pass doesn't.
- Moving lights (graphics 1.11, rocket launcher 1.14, meteors 1.3): a flying rocket and a falling meteor
  each keep a burst in the set with `lightOnly: true` (no rays, no lens kick, not counted when a blast
  checks for an existing burst, sits at the object, no lift) and their own `reach`. The pool takes the
  bursts with the highest strength × reach. The meteor rock has the empty `customDistanceMaterial`.
- The nuke's light boost (`setLightBoost`) skips `userData.scBurstLight` lights.
- `scGraphics.blastLight.state()` / `.pool` for testing.

## Cars burst into parts (rocket launcher 1.13)

`splitCar` (rocket launcher) breaks a traffic car hit by a rocket into its parts. The app builds every
car model from boxes (`$(x, y, z, w, h, d, colour)` = a BoxGeometry with a colour attribute, merged); the
parts are the connected components of the merged geometry: triangles that share an edge (positions
rounded to 1e-4) are one box. Indexed and non-indexed geometry both work. Up to 1.12 parts were
grouped by colour and by triangle centre above/below y 0.1, which cut the van's ("truck", `Vg`) 0.17
high cargo box along its wall diagonals into loose triangles. Part speed falls off with size
(`PART_LIGHT`, `PART_HEAVY`); a part only comes to rest once its x/z rotation has snapped flat.

## Blood: wet, wounds, stains on things (graphics 1.12, residents 2.8–2.10, walk mode 1.47)

- **Wet blood:** the residents' blood material (pools, drops, stains, wounds) has the define
  `SC_BLOOD`. Graphics' world code (`W_OUT`) has a branch for it before the water/wet-street ones: a
  little Fresnel mirror of the probe (`BLOOD_MIRROR`, kept low – the blood is so dark that more turns
  it grey), added on top of the darkened red, a broad sun sheen plus the sharp glint, a slight noise
  tilt (faded by `fwidth`), and the night map gleaming in it. Without graphics it is plain red.
- **Wounds:** `knockDown(id, d, cause, at)` – a shot (cause missing or `'shot'`) on someone still
  standing adds a wound; walk mode passes the bullet's end point as `at` (without it: chest high on
  the side the shot came from). The point goes into the figure's own frame (inverse of rotation
  `h` at its feet, ÷ the child scale), onto the face of the legs or torso box the shot came through,
  size capped to that face. One InstancedMesh (`woundMesh`, the pools' disc) in a ring of
  `MAX_WOUNDS`; every frame a wound is the person's body matrix (`p.bodyM`, copied in `frame()`) ×
  its own, so it falls with the body. Hidden when the person is gone, inside or their slot reused.
  `scResidents.wounds` counts them.
- **Stains on walls, cars, trees:** flying drops are tested against boxes (never triangles):
  buildings' masses from `scBuildings.list()` (skipped once a building is shown as chunks, hit or
  down), tree trunks from walk mode's props (`propsNear`, kinds `tree`/`itree`; a crown takes the drop
  in without a stain, because open-land crowns sway in the shader), and cars in their proxy's own
  frame against the app's car model boxes (body `−0.11…0.11 × 0.022…0.067 × ±0.0525`, cabin + roof
  `−0.055…0.045 × 0.067…0.115 × ±0.0445`; a batch geometry longer than 0.26 – the van – uses its
  bounding box). Buildings and trees sit in a 0.5-tile grid rebuilt once a second while drops fly;
  cars are gridded per frame. The face hit is the one the drop's previous position was outside of.
  Wall stains are written once into the drops' ring; every 0.5 s stains of a building that broke or a
  tree that fell are hidden (`unstickBroken`, only if their slot wasn't reused). Car stains have their
  own InstancedMesh (`MAX_CAR_STAINS`) moved in a core `onRender` hook (the proxy has this frame's
  place then): proxy `matrixWorld` × the stain's local matrix; a hidden proxy (scale 0) hides them.
  `scResidents.stains` = `{ walls, trees, cars, onCars, places }`.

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
  reveals `BufferGeometry.prototype` the first time three.js constructs one (used to patch
  `translate`/`rotateY`). Car tyres and walk mode both use it and **chain** an existing trap.
- **Traffic cars** (in the core, `traffic()`): the app moves cars with `traffic.cars.forEach(...)` every frame; hooking
  `Array.prototype.forEach` reveals the array (objects with `base`, `heading`, `from`, `to`, `speed`,
  `boost`, `parked`, `x`, `z`, `s`). Setting `car.parked = Infinity; car.speed = 0` stops one.
  Car i's 3D proxy is the object with `userData.car.index === i` (its `matrixWorld` is copied into
  the car batch every frame; scaling the proxy hides/squashes the car). Batches: `InstancedMesh`
  with `userData.cars` (array of car indices).
- **Helicopter** (since 25 Nov): one object with `userData.kind === 'helicopter'`, moved by the app every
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
  `S` cells, `n` welcome-sign tiles (an exported array of integer pairs; since the 27 Nov build the
  4-direction table `[[0,-1],[1,0],[0,1],[-1,0]]` is exported too and must be skipped – core 1.7;
  27 Nov: sign tiles x −6…−3, y −5…−4). Each pattern matches exactly one function in both builds; if a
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
- **Trees:** on open land = 3 `InstancedMesh`es side by side (trunk Box `0.045×0.12×0.045`, crown
  Icosahedron r 0.11, top Icosahedron r 0.075), one instance per tree. On lots/squares = merged:
  brown trunk box `#8a5a3b` + two green icosahedron balls. Christmas trees (winter) are cones.
- **Street lamps:** merged into the squares/junctions mesh: post `#4b5058` (0.024 × 0.32 from
  y 0.03) + head `#f3e3a6` (0.06 × 0.03 × 0.06).
- **Road boxes:** asphalt is one instanced box per segment (normal roads 1 × 0.04 × 0.32 with
  sidewalk blocks 0.5 wide beside them; **highway** segments 1 × 0.04 × 0.48 and no sidewalks;
  junction squares 0.48 × 0.48). Highway segments are merged with their **highway lamps** (post 0.024 ×
  0.42 from y 0, head 0.08 × 0.06 × 0.08 at y 0.42) into one **indexed** mesh (`Yp` keeps the index of
  box geometry), unlike the other merged meshes. Walk mode 1.32 flattens such a mesh (only if it holds a
  prop colour) before it cuts props out of it; residents find highways by the 0.48 boxes.
- Colours in vertex attributes are **linear** (three.js colour management converts hex sRGB).

## Scripts and how they talk to each other

| Script | Exposes / uses |
|---|---|
| core | `window.scCore`: `settings` (`define({ id, label, min, max, step, value, format, help })`, or `type: 'toggle'`, or `options: [names]` (value = index), `reload: true` = applies after a reload; `get`, `set`, `onChange`; popup from a menu button with tabs (`SETTINGS_TABS` in core 1.12: Graphics and Overig, each two columns of sections; a setting not listed there goes to the tab named by its `tab` field or the last tab, in section `group` or Overig; last tab in localStorage `sc-settings-tab`), stored in localStorage `sc-settings`), `detail()` → `{ level 1…5, factor 1…16 }` (scripts multiply piece budgets by it), `renderer`, `scene`, `camera` (the app's orthographic one), `classes()`, `city` / `onCity(fn)`, `traffic()`, `out(ctx)` / `audio()` (sound), `onFrame(fn(dt, now))`, `smoke(kind, x, y, z, opts)` / `smokeStats()`, `puff(x, y, z, opts)`, `damage(ev)` / `onDamage(fn)`, `isFacade(m)`, `projectOf(o)` |
| buildings | `window.scBuildings` (see "Solid buildings"); handles `damage` events of kind `blast` / `impact` (crater + hit) and `push` (pushed over) |
| walk mode | `window.scWalk` (hit tests, effects, sounds, props, cars) and `window.scWalkWeapons.push(def)` for plugin weapons; listens to `sc:geometry-changed` (rebuild walls) |
| residents | `window.scResidents` = `{ hit, knockDown, behead, gib, gibAround, alarm, blast, people, ignite, igniteAround, burning, skin, … }`. Since 2.0 `people` = the app's pedestrians + ours (a fresh array), and every call that takes a person accepts the **object or the id** (`hit().index` is the id, stable over time; see "People" below) |
| drive | uses `scWalk.setDriver` / `onKey` / `setHelp` / `note` / `parkedCars`; takes traffic cars (`car.scTaken = true`, held and proxy hidden); `window.scDrive` = `{ driving, car, getIn, getOut, place }` (camera always behind the car; `car.jumping` during the Tesla jump: Space, the app's barrel roll – `startBarrelRoll`, 1.2 s, 0.16 up, one roll around the length – redone on our own car mesh; Shift is the handbrake) |
| billboard | shootable via `scWalk.addTarget`, listens to `sc:blast`; `window.scBillboard` = `{ tilesLeft, postsLeft, center }` |
| cops | `window.scCops` = `{ hearts, dead, officers, cars, spawnCar, hurt, burgers, skin, freeze, placeAt, ignite }` |
| flamethrower | registers weapon `flamethrower` (`auto: true`, fires every 0.05 s while held); its fire blobs are one InstancedMesh (unlit); sets residents in a cone along the stream alight (`scResidents.ignite`) |
| rocket launcher | registers weapon `rocket` with walk mode; every explosion is `scCore.damage({ kind: 'blast', … })`; while it's the selected weapon (`scWalk.weapon`), cuts the building under the crosshair ahead (`scBuildings.prepare` / `expect(p, r, { dir, prio: 'aim' })`), and again when it fires (`prio: 'fire'`) |
| black hole | registers weapon `blackhole` (key 7); takes people via `scResidents.skin(p, 'blackhole')` / `scCops.skin(i, 'blackhole')`, traffic cars (`scBurst`, proxy hidden, moved off the map like drive's `hideGhost`), props via `scWalk.takeProp`; buildings via `scBuildings.well`; `window.scBlackhole` test hooks |
| cryo | registers weapon `cryo` (key 8, `auto`); takes residents via `scResidents.skin(p, 'frozen')` and draws them as statues, freezes officers with `scCops.freeze(i)` (a handle: `x, z, h`, `frost(f)`, `gone`, `shatter()`), ices traffic cars (taken like drive does: `scTaken`, proxy hidden, moved off the map); statues are shootable (`scWalk.addTarget`), listen to `sc:blast` / `sc:crush`; `window.scCryo` test hooks |
| balloon | registers weapon `balloon` (key 9); takes residents via `scResidents.skin(p, 'balloon')`, officers via `scCops.skin(i, 'balloon')`; `scWalk.addTarget` (shooting a balloon pops it), listens to `sc:blast`; `window.scBalloon` test hooks |
| monster | `scBuildings.list()` / `alive()` / `collapse(bd, { at, push, force, spread })`; dust from `scCore.puff` |
| meteors | `scBuildings.list()` / `near()` / `prepare()` / `crater()` / `collapse()`, `scResidents.gibAround` / `blast` / `avoid` / `alarm`, `scWalk.wreck` / `igniteCar` / `propsNear` / `knockProp`, `scCore.lampsOut` / `smoke`; sends `sc:blast` and `damage({ kind: 'meteor' })`; `window.scMeteors` test hooks |
| aliens | `scBuildings.list()` / `prepare()` / `alive()` / `covers()` / `ray()` / `crater()` (never `collapse`), `scResidents.people` / `skin(p, 'ufo')` / `alarm`, `scCops.officers()` / `skin(i, 'ufo')`, `scCore.smoke` / `audio`; Rampen entry `aliens`; `window.scAliens` test hooks |
| landmarks | builds public buildings as fake projects (`userData.projectId` `sc-landmark:<kind>:<x>,<y>,<facing>`) that buildings, walk mode and the nuke handle like the app's; reads `scCore.view()` (`placed`, `roads`, `water`, `context.paving` / `parking`, `greenery`), `scBuildings.covers` / `isSolid` / `state`; `window.scLandmarks` = `{ list, plan, refresh }` |
| snap | `scResidents.people` / `skin(p, 'dust')` / `alarm` / `screamAt`, `scCops.officers()` / `skin(i, 'dust')`, `scCore.onFrame` / `audio` / `out`; Rampen entry `snap`; `window.scSnap` test hooks |
| nuke | plans its own ruins and flight with `scBuildings.geometry` + `chunkSet` + `launch`; claims the buildings it cuts (`claim`) at the flash; `blastWave` for buildings already in chunks |
| car tyres | patches `BufferGeometry.translate` (route 1) and repairs car models in the scene (route 2) |

Events: `window.dispatchEvent(new Event('sc:geometry-changed'))` after changing buildings, so walk
mode rebuilds its collision grid (expensive – do it once per change, not per frame/hit).

More events (CustomEvent on `window`, data in `detail`) – scripts announce, others listen:

| Event | Sent by | detail |
|---|---|---|
| `sc:walk` | walk mode | `{ walking }` on start/stop |
| `sc:shot` | walk mode | `{ x, y, z, weapon }` every shot of yours (cops respond) |
| `sc:blast` | walk mode (car explosion, `blastResidents` for rockets), cops (their own cars), meteors (`source: 'meteor'`) | `{ x, y, z, gib, knock, panic }` radii |
| `sc:crush` | buildings (a building coming down), heli-crane (a crane falling), drive (running officers over) | `{ x0, z0, x1, z1, margin }` something coming down |
| `sc:kill` | residents, cops, walk mode (car occupants), nuke (car occupants), heli-crane (pilot) | `{ x, z, cause, who }` every death (bodycount) |
| `sc:car-exploded` | walk mode (also via `wreck()`), nuke, cops, black hole | `{ x, z }` (cops) |
| `sc:damage` | core (every `scCore.damage(ev)`) | the damage event: `{ kind: 'blast' \| 'impact' \| 'push' \| 'crush' \| 'meteor', x, y, z, radius, power, dir, n, source }` (buildings ignore `meteor`: the meteor script breaks buildings itself) |

Walk mode 1.20 also gives `scWalk.player` (x, y = eye, z, yaw, pitch), `leave()`, `blocked(x, z)`,
`tracer(start, end, cb)`, `addTarget({ hit(o, d, max), onHit(h, d, weapon) })` (things you can
shoot, e.g. officers; rockets check them via `hitTargets`), `blackSmoke(x, y, z, opts)`,
`moveTo(x, z)` and `lookAt(x, y, z)` (handy in tests). `spawn(kind, …, { fade: true, alpha, rise,
drag, flat, grow })` makes smoke puffs; since walk mode 1.28 every smoke/dust spawn (`smoke`,
`blacksmoke`, `dust`, anything with `fade`) goes to the core's solid puffs (see "Smoke and dust"),
other kinds (fire, debris, sparks…) are still small cube meshes. Walk mode 1.28: `scWalk.weapon`. Walk mode 1.29: double-click open ground (no road or building within
`OPEN_GROUND` = 1 tile) in the normal view to start walking there, facing the middle of the city
(the centre of the box around all roads and buildings). Residents 1.10: `crush(x0, z0, x1, z1)`,
`killInside(x, z, r)`, `deaths`; residents remember where they are inside a building (`insideAt`).

Walk mode 1.26: `scWalk.setDriver({ step(dt, keysHeld, mouseMove) → { x, z, eye, yaw, pitch, roll?, cam? } })`
hands moving and the camera to another script (null gives it back; the weapon is put away, eye
height restored), `onKey(fn(code, e) → handled)` sees keys first (not Escape), `setHelp(text|null)`,
`note(text, ms)` (the small notice), `parkedCars()`. Traffic `car.parked` is a countdown in seconds
(Infinity = held for good); a car stands still while it's set.
Traffic avoids a car by its street, not its position: it queues behind cars on the same
`from>to` street (or the next one) with a larger `s`, and overtakes parked ones when it can. `place()`
recomputes `x, z, heading` from `from, to, s, lane` (lane offset `lane × 0.075` to the right). Node
ids are `"x,y"` strings. On a road-network change, cars whose street no longer exists are dropped.
The drive script uses this: a car you parked in a lane is a parked traffic car at that spot.

## Core and the damage bus

`savings-city-core` sets up once what every script used to copy: the devtools hook (renderer,
scene, camera), borrowed three.js classes, the `/api/city` data, the traffic list, the sound output,
one `requestAnimationFrame` loop and dust puffs. Scripts look `window.scCore` up when they need it
(never at load time). Something that has to be registered at page start (a render hook, the
geometry trap) goes through `whenCore(fn)`: `window.scCoreWaiting.push(fn)` when the core isn't
there yet, run as soon as it is – so the order scripts are installed in doesn't matter as long as
all run at document-start. Core 1.5: `onDraw(fn(scene, camera, draw) → handled)` – the last step
of every render call, including the ones onRender hooks make with their `render` (so walk mode's
frames get it too); `onRenderer(fn(renderer))` – right when the renderer is created, before the
app configures it. Core 1.1 also has `onRender(fn(scene, camera, render) → handled)` (walk
mode draws with its own camera there), `overlay` (the app's selection/hover layer),
`onGeometryProto(fn)` (BufferGeometry's prototype; walk mode and car tyres patch it) and `app()`
(the app's helpers, found by code shape). All scripts use the core now, except the bodycount,
season toggle and billboard, which need none of it (the billboard uses walk mode's classes).
No script hooks `__THREE_DEVTOOLS__`, `Response.prototype.json`, `Array.prototype.forEach` or the
`isBufferGeometry` trap itself any more – add new needs to the core instead.

Breaking things goes through `scCore.damage(ev)`: a weapon or disaster says what happens (a blast
at a point, a push in a direction), whatever can break registers `onDamage(fn)` and decides for
itself (so far: buildings). A new way to destroy stuff only needs to send damage events.

## Solid buildings (savings-city-buildings: rocket launcher, monster, nuke)

`window.scBuildings`: `list()` (standing buildings `{ id, grp, mesh, boxes, x0, x1, z0, z1, top, cx, cz }`),
`at(p, slack)`, `near(x, z, r)`, `alive(bd)`, `isSolid(id)`, `isDown(id)`, `state(id)` (hits, chunks,
standing), `prepare(bd)` (cut in the background), `crater(bd, p, n, r)`, `hit(bd, p, n, opts)` (a
crater that counts; down after 7), `collapse(bd, { at, out })` (from an impact) or
`collapse(bd, { at, push, force, spread })` (pushed over), `blastWave(cx, cz, front, fn)`, `claim(id)`;
low level: `geometry` (`readMasses`, `boxPoly`, `shatter`, `pieceTriangles`, `newell`, `bounds`),
`chunkSet(pieces, material, opts)`, `launch(set, chunk, v, delay, spin)`. Chunk meshes carry
`userData.scSolid` (the nuke skips them in its own sweep).
Buildings 1.1: chunk size per building = max(0.2, ∛(7.7 × volume / 800)) – `shatter` makes about
7.7 × volume / size³ pieces (it cuts until every side is short), so ~800 at most. Cutting ran in
8 ms slices (since 1.4: a worker, see below); `hit` / `crater` / `collapse` that arrive before it's done are queued (`st.pending`,
run when the cut is back). `collapse` marks the building down at once and tells residents to avoid the rubble.

Buildings 1.3: `expect(p)` (the rocket launcher, when it fires): the building is cut and the
still chunks within 2.2 crater radii of the aim point are cut again at 0.1 (÷ ∛detail factor)
– each chunk keeps its convex shape (`poly`), box and tint for that. The fine pieces go into an
extra chunk set (`st.sets`; everything loops over all sets), the coarse chunk is collapsed and
marked `gone` in the same frame. Until 1.4 cutting and refining were generators in `st.queue`, run in 8 ms
slices, and hits waited until the queue was empty. A crater with few pieces left around the impact moves
its centre inwards (rockets at the same spot dig deeper).

Buildings 1.4: the cutting (`shatter`/`split`/`pieceTriangles` and packing the chunk arrays) runs
in a **Web Worker** made from a Blob of the script's own `cutterCore` function source (so that
function must stay self-contained); the page only receives transferred typed arrays (`pack()`:
pos, nor, n0, col, uv, orig = positions relative to the pivot, meta = 14 floats per piece) and makes
the mesh (`packedSet`, no per-vertex JS). The worker keeps each building's coarse pieces (polys) for
refining later. If no worker can be made (CSP, error, no answer in 4 s) the same `cutterCore` runs on
the page in 8 ms slices. Jobs have a priority (`aim` < `fire`; a waiting hit/collapse moves its
building's cut up) and a building's cut always runs before its refinements. A hit waits only for
the coarse cut, never for a refinement: a refinement that comes back later drops the pieces of
coarse chunks that already flew. Refining: within 1.4 crater radii, only chunks whose part nearest
the shooter is ≤ 0.9 radii deep along the shot, nearest first, at most 200 × detail factor pieces;
a spot (within 0.6 radii of an earlier one) is refined once. Hidden chunk sets are drawn with draw
range 0 (not `visible = false`), so their buffers are uploaded before the first hit. Walls carry
their texture mapping as numbers (`ua, sa, du, va, ya, dv`; `u()`/`v()` still exist on the page).
Measured in the local runner (3 rockets): fine pieces on the medium building 4652 → ~600, on the
tallest tower 7700–13000 → ~1600–2500; a rocket fired the instant it's aimed made its crater 19
(medium) / 27 (tower) frames after impact before, 1 frame after.

Nuke 3.3: outward blast about twice as hard (`BLAST_SPEED` 22, speed cap 60), scatter ±15° (was
±35°), the force falls off with distance as `(1 − d/edge)^0.4` (was ^0.6) and goes mostly sideways;
its chunks are launched with `launch(…, slide = true)` (buildings 1.4): they keep 70 % of their
speed on landing and slide with less friction, so buildings end up blown away from ground zero.

Nuke 4.0 – more than one bomb. Everything one bomb works out and moves is made by
`makeBlast(target, tons)` (its own `nuke`, `jobs`, `prepared`, `solid`, rubble, cloud, frame loop and
rescan); it returns `{ prepareInBackground, ready, detonate, cancel, sets, summary }`. One countdown
at a time (`pending`); when it ends the bomb goes off and joins `blasts`, and the next one can be
fired straight away. Stopping a countdown calls `cancel()` (the preparation stops, its hidden pieces
are dropped: nothing was changed yet), so the popup always lets you pick a new yield and target.
A later bomb's shockwave also breaks the meshes again (squashed further, scorched darker) and, at the
flash, gathers the earlier bombs' chunks (`still` ruins and `rest` rubble, at `pivot + off`) within
its reach, nearest first; as its front passes, whatever is above `keepHeight(d)` is launched again
(`advanceOld`; a lying piece keeps its `off`/`R`, as in the buildings' `drop`). Buildings the rockets
or the monster broke are still thrown only once (`blastWave` skips pieces with `waved`). Shared:
the light boost (`setLightBoost`: the bombs' boosts add up on the lights' brightness from when the
first one started; let go when all are back to 1) and the shake (`setShake`: the strongest wins).
A car wrecked once is marked `car.scNuked`: no second `sc:car-exploded` / `sc:kill`. The B-2's
frame loop belongs to its own flight (a new countdown may start while the last plane flies on).
`window.scNuke` = `{ blasts() (each bomb's cx, cz, edge, …), counting, picking, fire(x, z, tons) }`
(`fire`, nuke 4.2: for tests – a bomb that goes off as soon as it's worked out, no popup or countdown).

Nuke 4.2 – no floating roof rims. The app's roof details (rims, spires: a separate non-facade mesh
per building, also in the merged city blocks) are broken by `advance()` like everything else, at
`keepHeight(d)` – which far out (up to ~4 tiles at the edge) is higher than the ruin `columnKeep`
leaves of the walls. So a building near the edge lost its walls and kept its rim, floating at roof
height. Now every planned box has `ruinAt(x, z)` (its ruin column's height there; in the shell model
its jagged line) and `ruinUnder(x, z)` caps the keep height of anything over a box (footprint +
0.1 for rims that stick out): the highest tier at that spot decides; a tier left whole caps nothing.

Buildings 1.7 – the shell model (setting `buildingModel`, "Gebouwen bij vernielen": 0 *Massief*,
1 *Vloeren en muren*; read in `prepare`, so a building keeps the model it was cut with, and `state()`
says `model`). The cut message carries `model: { kind: 'shell', storey, wall, slab, core, coreSize }`
and `shell()` in `cutterCore` builds every box as `round(height / 0.22)` storeys (the app's floor
height `Jp` = 0.22, tiers start at 0.03 + floor × 0.22): four outer walls `SHELL_WALL` thick (the ±z
ones over the whole width, the ±x ones between them) from the storey's floor up to a slab
`SHELL_SLAB` thick that spans the whole footprint (its edge is part of the facade; the top storey's
slab is the roof), plus a square concrete core in footprints ≥ `SHELL_CORE` both ways. Every plate
is shattered on its own (plates: `shatter` always cuts the longest side, never the thickness).
Face tags: outside faces `{ side, ext }` as before (facade texture, roof colour); inside faces
`{ inner: 'floor' | 'ceil' | 'wall' }` take `box.inner[…]` in `pieceTriangles` (colours made from
the wall colour in `shell()`), fractures stay concrete. `pack` adds `kind` (Uint8Array: 0 solid,
1 wall, 2 slab, 3 core) → `fr.kind`; refined pieces keep their coarse piece's kind.
Piece count: about 2.2–3 × plate area ÷ size² (measured in Node, `SHELL_PIECES_PER_AREA` 2.8), so
`chunkSizeFor(bd, shell)` = max(`SHELL_CHUNK` ÷ √factor, √(2.8 × area ÷ (800 × factor))) – the same
budget as the solid model; shell pieces are 6-faced (36 vertices). Craters: a hollow building has few
pieces near the impact, so the "dig deeper" step only moves inwards through an empty hole (< 1
standing piece, solid: < 6). A collapse leaves wall and core pieces standing up to a jagged height
(`stumpOf`: sines along x and z, up to `SHELL_STUMP`, the same for pieces above each other); slabs fall.
Rubble piles (only sets with `piles`, i.e. shell buildings): a global grid of `PILE_CELL` cells.
A landed piece that's flat (tilt < 0.35) and slow (< 0.25 tiles/s), or at rest, is stamped: its
thinnest side × `PILE_BULK` (1.2) is added to the cells under the middle 60 % of its footprint
(`fr.bb`, written by `writeChunk`). Landing height = `GROUND` + halfway between the average and
the highest cell under the piece, without its own share. `launch` (and a well's pull) unstamps a piece; pieces stamped in those
cells whose bottom is now above the heap drop (launched with no speed, from where they lie).
A first version stamped each piece's top and landed pieces on the highest top: the heap grew
taller than the building (pieces land on the highest point) – adding thickness keeps it to the
amount of material. Measured in the local runner (a 1.2 × 1.2 × 1.57 tower, 740 pieces, collapse
from an impact): highest piece 1.7 (tops) → 0.95 (thickness × 1.6, highest cell) → 0.67 (× 1.2,
halfway average/highest). The heap is steep-sided: pieces don't slide off it.

Buildings 1.8 / nuke 3.6 – the nuke follows the setting. `shellPlates(b, m, r, ya, yb, k, out, whole)`
moved into the shared geometry (`scBuildings.geometry.shellPlates`; `scBuildings.shellModel()` → the
measures or null): plates of box `b` inside rectangle `r` between heights `ya`–`yb`, `k` storeys to a
plate (fewer, bigger plates), `whole` = walls and core as one plate over `ya`–`yb` with the slabs
between them (for parts that never move). The cutter's `shell()` calls it storey by storey (same
pieces as 1.7). Nuke `planShell`: per box one break height (`shellKeep`: the solid columns' formula
without the randomness, −∞ within the total radius) with a smooth jagged line (`RUIN_JAGGED`): the
storeys below it are the ruin (`whole`, uncut, still: a separate chunk set, so the moving set's
uploads stay small; the ruins don't count against the budget), the storeys the line runs through are
cut and chunks below the line stay, everything above flies. A hollow building can't have fewer pieces
than plates: when the plates are more than `SHELL_PLATE_SHARE` (0.6) of the budget
(`MAX_CHUNK_VERTICES` ÷ 36), `k` goes up to `SHELL_MAX_GROUP` (8); the chunk size is then found by
bisection (pieces ≈ max(1, 2.8 × plate area ÷ size²) per plate). The moving set has `piles`.
First try (ruin columns of 0.3 cut per storey, like the solid ruins): 4850 flying plates even at
k = 8 and 225k ruin triangles for 15 kt over the local city – far over budget. Measured now in the
local runner, detail 1: 1 kt (96 boxes) k = 8, chunk size 1.24, ~1850 pieces / 17k triangles flying,
ruins ~4.6k triangles (solid: size 0.81, 1662 pieces / 21k triangles); 15 kt over the whole city
(180 boxes) k = 8 and the plates uncut (~2700 pieces / 20k triangles: at about 9 pieces a building
the budget can't cut them). Lone facade panels can stay standing on the ruin's walls (a coarse
chunk of the break storeys whose middle is under the line).

Buildings 1.9 / walk mode 1.39 / nuke 3.7 – lower heaps, inside colours, local collapse, shots into holes.
- Heaps: the pile grid still adds thickness × `PILE_BULK`, but the landing height is
  `GROUND + heap(x)` with `heap(h) = PILE_MAX × (1 − e^(−h / PILE_MAX))`, `PILE_MAX` 0.25 (5 m): it
  rises with the amount of rubble and never above 0.25. "Coming up from below": pieces of lower
  storeys fell later than the ones above, so the heap was already there and each frame lifted them
  to its surface. Now (1) a piece whose bottom was already more than 0.02 under the surface on the
  previous step stays where it is (it's in the heap), and (2) shell collapses give way from the top:
  a storey `dy` below the impact starts at 0.12 + √(dy ÷ 3) s, when the rubble from above reaches it.
  Measured (the 1.2 × 1.2 × 1.57 tower, 704 pieces): highest piece top 0.27, 10th 0.22, median 0.10
  (before: 0.67 highest), and no piece rose more than 0.06 in 0.1 s while not thrown up.
- Inside colours: `insides(b)` in the cutter (per building, from a hash of its first box): plaster
  0.78–0.9 (slightly warm), ceiling `[0.88, 0.83, 0.91]` – pink on purpose, because the app's
  HemisphereLight lights faces that point down with its ground colour `#c9d6c0` (grey-green, ×1.7)
  – and a floor of wood (two browns), concrete or tiles. Broken concrete (both models, and the nuke
  through `geometry.concreteOf`) is `wall × 0.1 + [0.5, 0.49, 0.47]`, no longer the facade's colour.
- Local collapse (`settle(st, p)` after every crater, both models): `graphOf(st)` makes a graph
  of all pieces (AABBs that touch within 0.012, through a spatial hash of cell = chunk size; made
  again after a refine), `holdCosts` runs Dijkstra from the pieces on the ground over the still
  ones. A step costs its horizontal distance between the pieces' middles (on top: minus
  `SUPPORT_SLACK` 0.06 – storeys are cut one by one, so stacked pieces don't line up and the noise
  added up; hanging under a piece: dh + 2 × drop). Each piece's cost in the intact building is
  its baseline `c0` (computed when the cut is ready; finer pieces inherit their coarse chunk's +
  half its width). A still piece whose cost is more than `c0 + SUPPORT_SPAN` (0.2 = 4 m) falls.
  The first version let "resting on top" cost nothing whenever the middle was higher than half
  the offset: load walked down a staircase of wall → slab edge → wall at no cost, and a facade
  above a 0.9-wide hole two storeys high stayed up. Measured now (mid-size towers, shell): two
  craters side by side → 0–10 extra pieces fall; the front wall of storeys 1–2 removed over 0.9 of
  1.2 → 17–23 fall (the facade above in a V); solid: 0–3. A falling piece lands on the highest
  still piece under its middle (`landOn`: `fr.floorY`, `fr.holder`; the holder's `carried` list
  drops it again when the holder goes – launched, or swapped out for finer pieces by a refinement,
  `applyRefine`; a falling piece whose holder is no longer still looks for a new one) and isn't stamped into the ground heap.
- `scBuildings.ray(o, d, maxT)` → `{ t, n, id }`: Möller–Trumbore against the still chunks of
  buildings shown as chunks (AABB first). Walk mode's `rayBuildings` skips the groups of buildings
  `scBuildings.covers(id)` and asks `ray` instead, so bullets and rockets (they use
  `rayBuildings`) go through holes; a blast at that point makes the crater inside.

Buildings 1.10 – settled rubble is left alone. Before, `stepSets` looped over every piece of an
active set and uploaded one range from the lowest to the highest moving piece: nearly the whole
buffer every frame as long as one piece moved. Now `launch` puts a piece on `set.awake` (flag
`fr.awake`); `stepSets` only steps that list, drops pieces that came to rest, were swallowed or are
gone (after their last upload), and `upload()` sends only the moved pieces' vertices: sorted by
`start`, runs less than `UPLOAD_GAP` (256) vertices apart merged, the gap doubled until there are
at most `MAX_UPLOAD_RUNS` (48) runs (three.js makes one `bufferSubData` per range and only merges
ranges that touch). Pieces launched during the step (drops) are appended to `set.awake` and kept.
Measured in the local runner (SwiftShader: a frame advances 0.05 s, so the tail has few frames;
in a real browser at 60 fps the tail, pieces sliding and tipping, is most of the frames), upload of
the chunk meshes per frame (counted with a patched `addUpdateRange`), old → new:
shell collapse of the 1.2 × 1.2 × 1.57 tower: 10–50 % of pieces moving 613 → 392 KB, under 10 %
580 → 61 KB, 12.3 → 8.7 MB in all; 1 kt nuke (1470 pieces): all moving 1212 → 1212 KB (nothing to
save), 10–50 % 1160 → 682 KB, under 10 % 351 → 151 KB, 76.6 → 70.5 MB. Uploads per frame: about 2 →
up to 48 calls per set.

Buildings 1.11 – the GPU moves the pieces (`gpuPieces`, `GPU_PIECES`). Positions and normals of a
set never change after it's made (still pieces and `ray()` keep using them). Per piece a 3×4
transform `[L | t]` in a float texture (3 RGBA32F texels, `PIECE_ROW` 256 pieces a row; a vertex
p goes to L·p + t with t = pivot + off − L·pivot, so the identity is "where it was cut"); every
vertex has `aPiece`. L = stretch · R · scale (the black hole's spaghetti: st4·I + (st3 − st4)·d·dᵀ),
normals are L·n (normalised by three). The core lends no DataTexture: it's the facade map's
`Texture` class with `isDataTexture`, `image: {data, width, height}`, RGBA (1023), Float (1015),
Nearest (1003), no mipmaps, no flipY. `pieceMat(m, set)` clones the material, runs its
`onBeforeCompile` (the app's facade and night code read `transformed` / `objectNormal` after
`begin_vertex` / `beginnormal_vertex`, so they follow) and then inserts the transform; cache key
`facade+scPieces`. Lights out: `set.base` → `darkFacade(set.base)` → `pieceMat` again (the clone
isn't `isFacade`). Shadows: the shadow pass would draw the pieces where they were cut, so the
mesh's `onBeforeShadow` takes three's own `MeshDepthMaterial` the first time (the core can't lend
the class), clones it with the same transform (`D` key) and sets `customDepthMaterial` (checked:
the shadow of a collapsed building goes with it). `writePiece` replaces `writeChunk` for such sets:
12 numbers and the bounds from the piece's distinct corners (`fr.hull`, ~8 points, made once)
instead of 36+ vertices; `upload` sets `tex.needsUpdate` (the whole texture: 48 bytes a piece).
Measured (same runs as 1.10): vertex uploads of moving pieces 8.9 MB → 0 for the collapse, 67.7 →
0 for 1 kt; the texture adds 1.1 and 6.6 MB. Page script time in SwiftShader didn't change
measurably (0.5 → 0.5 s, 2.9 → 3.2 s: most of it is elsewhere there).

Nuke 3.8 – mushroom cloud twice as big: `CLOUD_PER_KT` 25 → 50 (1 km for 1 kt), minimum 1.2 → 2.4,
`CLOUD_MAX` 150 → 170. The app's camera is orthographic about 150 units from its target with near 1:
the cloud's top (≈ 1.2 × H, ×√3 nearer along the view) is cut off from about H 210, sooner when
ground zero lies towards the camera. After `CLOUD_LINGER` (20 s) the cloud lifts off out of the
view on purpose (its shadow stays a while).

Buildings 1.12 – progressive collapse (both models). `settle()` (after a crater) starts waves
(`stepCollapses`, every `WAVE_DT` 0.2 s, at most `WAVE_MAX` 60; stops after three quiet waves with
nothing falling; `poke()` starts it again when rubble lands on the building). A wave (`wave()`):
`holdCosts` (as 1.9, now also the order pieces were reached) and `loadsOf`: every still piece's
load = own weight (`weightOf`: its box volume) + pieces resting on it (`carried`) + landing impact
(`fr.impact`, `IMPACT` 1.5 × weight × fall speed ÷ 2, used once); pieces are handled top down (by
height, then furthest from support first) and pass their load to the touching pieces under them
(weight 1 ÷ (1 + 8·dh)) and a little (0.25) sideways to neighbours nearer support; pieces on the
ground pass it on to the ground. Baseline in `graphOf` while the building is undamaged (`st.damaged`
is set by the first `settle`): `c0` and `L0` from the intact building, recomputed after a refine;
after damage refined pieces inherit (L0 × footprint share × 1.5). Fails: `cost > c0 + SUPPORT_SPAN`
(nothing holds it) or the overload ratio load ÷ max(L0, 3 × weight), averaged over the piece and
its still neighbours, above `STRENGTH[setting]` × `capF` (1 ± `STRENGTH_SPREAD` 0.2, per piece).
First tries: routing load by `holdCosts`' order (a DAG) gave ratios of 5× after one crater (a hole
reshuffles the order, whole loads take other routes) – geometry order fixed that (1.75×); judging
each piece alone let one hot piece start a runaway cascade every time – the neighbourhood average
fixed that; reserve 1.3–2.0 with ± 30 % and impact 2.5 still brought down 7 of 8 buildings.
Measured (mid-size towers, shell, Normaal): one crater 0–3 extra pieces; three in a row 91 (7
waves); a corner (both walls) 351, half the building, 18 waves; 3rd floor 6. Zwak (1.8): one crater
0, three in a row 352, a corner the whole building. Sterk (2.8): 0–20. Solid (Normaal): 0–13, wide
building with 5 craters 271. A wave takes 1.4–7 ms for 744 pieces.
`fallBlocks`: the pieces that fail in a wave, in connected groups; groups under 3 drop as before,
bigger ones are a block (`fr.block`: c0, P, R, v, axis, w): if part of it touches still pieces and
its middle is off that contact (> max(0.05, ¼ of its size)), it turns around a horizontal axis
through the contact (`HINGE_ACC` 2.5 rad/s², free after `HINGE_RELEASE` 0.45 rad, then falling and
turning on); otherwise it falls straight with a slow turn. `stepSets` places a block's pieces from
the block (`stepBlock` once per frame, `frameNo`); when one touches its floor the block breaks
(`breakBlock`): every piece goes on alone with its point's speed. `state()` has `collapsing`.

Buildings 1.13 – the support graph runs in the cutter (worker). Measured on the page at detail 5
(~13,000 pieces a building): building the graph took 13–100 ms and the intact baseline 30–90 ms
per building, and every wave 30–60 ms – a stutter five times a second while a building gave way.
Now the cutter keeps `bld.all`: every piece it cut, by gid (the cut's pieces 0…P−1, then each
refinement's, `gid0` in the refine reply; the page's `indexGids` sets `fr.gid` and `st.byGid`).
Messages: `baseline` { b, still, slack, spread } – posted by the first `crater` before anything
flies (`st.damaged`), the intact building; `wave` { b, still: Uint8Array[gid], extra:
Float32Array[gid] (rubble lying on a piece + landing impact, taken from the page and reset),
reserve, span, slack, spread } → { blocks: [{ gids, hinge }] } – computed between cutting slices
(`graphOf` made again when the cutter has new pieces). The page's constants travel with the
messages (cutterCore is rebuilt from its own text and can't see them). `requestWave` waits for the
answer (one at a time per building; `settle` during a pending one makes the next go at once),
`applyWave` maps gids back and `fallGroup` drops or blocks them (hinge from the cutter). Without a
worker the same code answers on the page. Page script time while corner damage spread through a
building at detail 5 (Zwak, 17,300 pieces): 11.7 s → 2.0 s; at detail 1 no measurable change (0.6
→ 0.9 s, collapses of different sizes).

Residents 1.19 – on fire: `ignite(i, fromX, fromZ)` sets `p.burn = { phase: 'run' | 'writhe' |
'up', t, run, from }`. Run (1–5 s, panicking away from `from`, screaming often, never into a
building), writhe (state stays `walk`, `p.lie` 0…1 tips the figure like a fall, shaking; `step()`
returns early so they don't move), up (lie back to 0, run on), the fire goes out 10 s later
(`burnSafe`: 6 s before they can catch fire again). A dead body burns 8 s. Touching someone on fire
(0.035 tiles, via the crowd cells) sets you alight. Flames: one InstancedMesh of unlit blocks (3
per person, along the body when lying), plus the core's grey smoke. `blast(…, fireFrom)`: an
explosion passes the radius where it blows people apart; from there to 0.25 tiles (≈ 5 m) further,
half the people catch fire instead of being knocked down (walk mode's car explosions and
`blastResidents`, the cops' car explosions; not the monster's or nuke's knock-downs). Walk mode
1.30: plugin weapons with `auto: true` fire every `interval` while the button is held.

Residents 2.1 / cops 1.15 – burning is fatal: no `up` phase any more (and no `burnSafe`). After
`BURN_WRITHE` (5 s, the shaking and screaming fade out) the person dies where they lie: state
`down`, `fall` 1, `sc:kill` with cause `fire`. The body burns on for `BURN_CORPSE` (8 s), the
flames shrinking over the last 4 s, and blackens meanwhile: residents lerp the slot's instance
colours (all four parts) to `CHAR_COLOR` (`char()`); a burnt-out body gets `p.charred` (can't catch
fire again), and a charred slot gets fresh colours when `newOwnAt` reuses it (`dress()`; `adopt`
copies the app's colours anyway). Officers get their own clone of the shared vertex-colour
material whose `color` goes from white to `CHAR_COLOR`. Residents' figure material also sets `SNOW_COVER` `-0.50` (no
winter snow on our figures: a body lying on its back looked snowed over, a charred one grey).

Walk mode 1.31: `scWalk.igniteCar(car)` (the car stops, its driver comes out via residents'
`addRunner` and is set alight, flames and black smoke for 4–7 s, then the normal `explode()` and
burning wreck; the car counts as abandoned, so no occupant deaths) and `carBurning(car)`. The
flamethrower heats every car (traffic + parked) in its cone and ignites it after 0.5 s of flame.

Core 1.4: setting `blood` (1…5) → `scCore.blood()` = 1, 2, 4, 8, 16. Residents 1.20 multiply their
drops by it (knock-down, gib, neck squirt) and keep up to 4× as many drops/stains (ring buffer of
`MAX_BLOOD_DROPS × min(4, blood)`, mesh capacity 4×); a stain's matrix is written once when it
lands (the loop used to rewrite every drop every frame). `scResidents.spatter(x, y, z, dx, dz, n,
speed, up)` (n × blood) and `screamAt(x, z, voice, short)` are for the cops: their blood goes into
the residents' instanced drops (walk mode's cube particles only as a fallback).
Cops 1.6: officers burn like residents (`ignite`, `scCops.ignite(i, fx, fz)`, `officers()[i].burning`;
flames are walk mode's fire cubes – at most 4 officers), from the flamethrower, the explosion fire
band (`sc:blast` gib … gib + 0.25) and touching burning residents (checked 5×/s) or officers; a
burning officer sets residents alight (`igniteAround`). Aim: `ACCURACY` 0.32 (was 0.45), min 0.07,
× a per-officer `steady` (0.6–1.15), × 0.6…1 over the first 3 shots; misses 0.05–0.3 tiles wide.

Walk mode 1.32: the scan of trees, lamps, benches and fountains skipped indexed meshes, so the
highways' tall lamps never broke when shot. Indexed meshes that hold a prop colour are now flattened once.

Walk mode 1.33: a sky dome while walking (`SKY_DOME`): one mesh of vertex colours (rings plus
~420 star quads, radius 300, drawn first, centred on the camera every frame) recoloured 20× a
second from the sun's altitude – the app's `DirectionalLight` (position − target). Day: blue to
pale at the horizon; dusk/dawn (sun around −3°): an orange glow at the horizon under violet-blue;
night: near black with twinkling stars. Scene background and the walk fog follow the horizon
colour. Palette hex values are converted to linear (the renderer converts back). Note: the core's
borrowed `Attr` class copies the array you give it – write into `attr.array`. Test hook:
`scWalk.skyAltitude(deg)` forces the sun's altitude (null: the real sun again).

Walk mode 1.34: the app's light doesn't say how low the sun is – `fv()` builds `sunDirection`
from `max(0, altitude)`, so it sits at the horizon all night – and walk mode used to move the light
to a fixed spot above you anyway. Now the sky takes the altitude from the app's clock
(`view.clock()`, the same low-precision solar formula as the app's `L_`, at a generic place in the
middle of the Netherlands), and the light is placed along `view.sunDirection` around you, so
shadows follow the time of day. Road lamps (`view.lampPosts`, instanced pole + head, instance i =
`view.lamps[i]`) are props now too (`prop.inst`, like the instanced trees); before only the
merged lamps (squares, highways) could be shot down. A lamp that lands calls `scCore.lampsOut` for
itself (glow, light pool and lit head go out).

Walk mode 1.40: **the sun disc** (`SUN_DISC`, `SUN_SIZE` 0.53°, `SUN_GLOW`): two meshes next to
the sky dome (`sc-walk-sun`, transparent, `toneMapped: false`, no fog): a disc and an additive glow
(vertex colours fading out), at 0.97 × `SKY_RADIUS` from the camera, facing it, placed every frame
in `followView` (not with the throttled sky, it would lag while flying). `sunDir(forLight)` is the
one direction for both disc and light: the app's azimuth (`view.sunDirection`), its elevation while
the sun is up, the real altitude (`sunAltitude()`) below the horizon (the light stays at ≥ 0°).
Colour = the app's light colour scaled to max 1 (so it reddens with the light), fading out within
the sun's radius of the horizon. **Unlit material fallback:** the core's `classes().Basic` is only
found when the scene already has a `MeshBasicMaterial` (winter / night); on a summer day it hasn't,
and the sky dome silently didn't build. Since core 1.10 `classes().Basic` is never missing: without a
`MeshBasicMaterial` in the scene it is `UnlitMaterial`, a Lambert subclass with the same shader
patch (the black hole and the skinner need `Basic` and did nothing on a summer day). `flatMat(K, params)` falls back to a Lambert material whose
fragment shader sets `outgoingLight = diffuseColor.rgb`. **Height:** R/F up to `MAX_EYE` 25 tiles
(≈ 500 m) at `(0.4 + CLIMB_RATE × eye)` tiles/s; above the tallest box top (`maxTop`) or in top-down
mode there's no collision and speed × eye. `fitDepth()` scales the camera's near plane
(`eye × 0.02`, 0.01…0.5) – with near 0.01 the depth buffer couldn't separate asphalt from the
ground from ~100 m up (roads flickered away) – plus `far`, the walk fog and the shadow area
(`SHADOW_RANGE × max(1, eye/4)`, shadow camera `far` widened, restored on leave). **Top-down (V):**
`pitch` = −90° (so aiming and plugins see it), the mouse only turns yaw, height ≥ `TOP_DOWN_HEIGHT`;
`scWalk.topDown` (get/set) and `scWalk.height` (tiles) for tests.

Residents 1.21: nobody walks on highways (their asphalt covers where the sidewalk line is), on a road
that touches a highway junction, or through a door onto either. `buildNetwork()` builds the walking
network from the roads that are not highway or next to one; the asphalt cells still include highways.
`highwayKeys()` reads the drawn road boxes (0.48 wide = highway); `frame` rebuilds the network when that set changes (checked once a second).

Car tyres 1.5: route 2 (repairing car models built without the fix, a walk through the scene)
stops for good once route 1 has fixed a tyre, and otherwise runs every 10 s instead of 2 s.

Nuke 3.4: the cloud's 'top' puffs (the middle of the cap) used to depend only on the cloud's growth,
so they froze once it stopped growing (~10 s); now each drifts from the centre out to the ring and
starts again, swirls, bobs and swells on its own beat.

## Smoke and dust (core 1.3)

`scCore.smoke(kind, x, y, z, opts)` – kinds `dust`, `blacksmoke`, `smoke` (and `exhaust`, used
internally). One `InstancedMesh` of a flat-shaded icosahedron (radius 0.5, Lambert, white ×
instance colour) per kind, fixed capacity (1600/1600/500/600), a ring buffer: when full, the oldest
puff's slot is reused. Per puff 18 floats in one `Float32Array` (position, velocity, age, life, size,
grow, rise, drag, flat, thin, wind, colour) plus a random rotation (9 floats, made once per slot);
per frame a handful of multiplications per puff (velocity settles with `1 / (1 + drag·dt)` towards
`rise` + wind, size grows `1 − (1 − f)²`, pops in over the first 6 %, shrinks away over the second
half of its life and over the last 0.7 tiles below `SMOKE_TOP` = 1.5 tiles ≈ 30 m, where it is
removed), the matrix and colour (towards the kind's "thin" colour as it ages) written straight into
the instance arrays, uploaded up to the highest live slot. Dead slots get a zero matrix; `count`
is the highest live slot + 1, 0 when none (no draw call). Solid (no transparency): no sorting, no
overdraw; `alpha` makes a puff smaller and lighter instead. Opts as walk mode's fade puffs: `vx, vy,
vz, size, grow, life, delay, rise, drag, flat, alpha, wind, color`. `scCore.puff` is a `dust` puff.
The meshes have `userData.scSmoke` (kind) and `scPuff` (the nuke skips them).
Core 1.11: two more per-puff opts (20 floats per puff now): `top` (tiles: the height it may climb to
before it's gone, default `SMOKE_TOP`) and `hold` (0…1: the part of its life it keeps its size
before shrinking away, default 0.5). The rocket launcher's smoke column uses `top: 6`, `hold: 0.7`.

Rocket launcher 1.9 – the fireball: its own `InstancedMesh` (`sc-rocket-fireball`, cap 400) of an
80-face ball with a baked per-face shade (vertex colours) and an unlit material; per instance a
colour from a temperature ramp (white-yellow → orange → red → soot). Each explosion adds 44 balls
(folded away from the hit surface's normal, braking hard, then climbing), 8 burning embers (fire
cubes + black smoke trails), a dust ring (ground hits), a column emitter (black smoke for 1.2 s since 1.10,
thinning out), an `scLightBursts` entry (1.6 s) and a short CSS shake of the renderer's canvas. A
ball that burns out becomes a black smoke puff of its size. Driven by `scCore.onFrame` while
anything is alive; `window.scRockets.fire(start, d)` fires a rocket and `bang(x, y, z, n)` sets off a fireball (tests; the alien invasion calls it with the wall normal n).

Cops 1.18: setting `cops` (toggle "Politie", default on, in Stad). Off: `sc:shot` is ignored (no
response, no spawned cars), `clearAll()` removes the officers who are out, hearts hidden, `hurt()` does
nothing. `scCops.placeAt` (the test city) still places officers.
The app's own exhaust (a `Points` with `aSize`/`aAlpha` and no `aColor`, white soft points sized for
the top-down camera, only emitted in a barrel roll) is hidden and mirrored every frame as solid
puffs of the same place and size (`APP_EXHAUST`). The app's explosion points (`aColor`: fire, smoke,
debris of a crash) are left alone: they're one draw call already, and fire wants glow.
With 6 burning wrecks the draw calls went from ~400 to ~170 per frame (the rest: the city, fire cubes).

Sound gotcha: never name a local variable `out` in a script that uses the shared `out(ctx)` –
residents' scream did (`const out = a.createGain()`), `out(a)` threw inside a try and fleeing
people were silent from the sound-button change until residents 1.18.

Performance of chunks: every flying chunk's vertices are recomputed on the CPU and uploaded each
frame, so the vertex count is the cost. The nuke keeps its whole city under ~60k vertices
(measured ~140 vertices per volume ÷ size³, ruin columns 0.8 × chunk size wide) and 1500 rubble
cubes; a 15 kt blast over the whole local city: 1437 pieces / 53k vertices (was 7620 / 274k).

Settings so far: `detail` (core; buildings: chunk budget × factor and minimum chunk size ÷ ∛factor;
nuke: vertex budget and rubble × factor, fixed when the bomb is prepared), `hitsToCollapse`
(buildings), `residents` (per road, respawns everyone), `carTopSpeed` (drive). Define settings at
load time through `whenCore`, read them when needed (so a change applies to what happens next).

Residents 1.16: `avoid(x, z, r, seconds)` – places to stay away from (the nuke's damage radius for
good, rubble for 2 minutes). Nobody plans a way into one, whoever is in one walks out, doors in one
aren't used. People in a panic still look before crossing, at their running pace (20 % don't:
`RECKLESS`). The nuke only hurts people and cars while its wave passes (`waving(t)`); before 3.1 it
kept knocking down everyone within its radius every frame, so the death toll kept rising.


- Read the boxes from the facade mesh (top quads give the rect + height, wall quads give the base
  and the UV mapping per wall).
- Cut each box into convex chunks by random, slightly tilted planes (`split` = Sutherland–Hodgman on
  every face + a cap polygon; `shatter` cuts the longest direction until ≤ size). Faces on the
  box's outside get the facade UVs and colours (windows line up), inside faces are "concrete"
  (wall colour, dusty). Precompute in time slices (generators / `setTimeout`) – it's heavy.
- Swap: hide the original triangles (collapse them to a point) in the city block meshes – test the
  triangle's centre against the footprint + 0.08 (roof rims stick out) – and draw all chunks in one
  mesh with the facade material; animate chunks on the CPU (per-chunk rotation + offset), land on
  their largest face.
- GPU uploads: use `attribute.addUpdateRange(...)` + `needsUpdate`, **never `clearUpdateRanges()`
  before adding** (if a frame isn't rendered in between, earlier changes are lost).

## Bits: small flying pieces (core 1.13, walk mode 1.48, black hole 1.1)

`scCore.bits(x, y, z, opts)` – chips, debris, sparks, leaves, blood mist. Like the smoke: one
InstancedMesh of a unit cube per look (`lit`: Lambert, cap 6000; `glow`: unlit, cap 2500, for sparks
and embers), a ring buffer (24 floats per piece, a random spin axis per slot), nothing drawn when
nothing flies. Opts: `vx, vy, vz, size` (edge), `life, delay, color, glow, g` (gravity, 3), `drag`
(0.4), `bounce` (0.3; a piece slower than 0.25 on landing rests and stops spinning), `flat` (>1: a
flake), `spin` (rad/s; 0 none), `flutter` (0…1: sways and drifts with the wind – leaves), `streak`
(stretched along its speed – sparks), `hold` (part of its life at full size, 0.8), `floor` (0.04).
`scCore.bitsStats()` → `{ lit: { live, capacity }, glow: … }`. Meshes: `userData.scBits`, `scPuff`.
- Walk mode's `spawn` sends `spark`, `leaf`, `wood`, `glass`, `debris` there (fire and flash stay
  cubes: they grow); before 1.48 every piece was its own Mesh (a draw call each).
- Bullet impacts (walk mode `impactFx`, `scWalk.impact(type, at, d, n)`): `wall` (also the coarse
  wall grid), `car`, `ground` (a shot that ends on the ground with nothing else hit) – sparks along
  the ricochet, chips around the normal, a small dust puff. People (residents and officers –
  `other.h.cop`): `bloodMist` (`scWalk.bloodMist(at, d)`), a fine spray (× √ blood setting) plus a
  tiny red smoke puff; it leaves no stains (the residents' drops do that).
- Every `sc:blast` (not `source: 'yuletide'`): `BLAST_DEBRIS` pieces (× the knock radius ÷
  `BLAST_KNOCK_RADIUS` × 0.8, clamped 0.5…1.6; meteors × 0.35, they have their own), every 5th a glowing
  ember; trees (`tree`/`itree`, not down/gone) within knock × `LEAF_REACH` shed leaves from their
  crown spheres (`parts` with `c, r`), up to `LEAF_MAX`, blown away from the blast, a twig now and then.
- Black hole 1.1 – the disk on the GPU: `DISK_BITS` (2400) per hole, one InstancedMesh per hole slot
  (made once, `visible` while in use). Per particle its constants go once into its instance matrix
  (column 0: orbit radius, phase, 1/r^1.5, height; column 1: length, thickness; columns 2–3 identity,
  so the normal chunks don't divide by zero). The vertex shader replaces `#include <project_vertex>`:
  orbit angle = phase + `scBhSpin` (CPU: += dt·2.6·(1 + 3·collapse)) / r^1.5, a spiral ripple,
  the streak along its orbit, the disk basis (`scBhB`, column-major Float32Array – a mat3 uniform
  takes a plain array), then lensing in view space: a point behind the centre (−z) is pushed
  out across the line of sight to θ' = (θ + √(θ² + 4E²)) / 2, E = `DISK_LENS` × r; and Doppler
  (`vColor` × 1 + 0.7·dot(orbit direction, towards the camera)). The material chains the core's
  unlit `onBeforeCompile` and has its own cache key (`sc-blackhole-disk|…`; graphics skips `sc-` keys).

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
  `scResidents.blast(5, 0.2, 0.6, 2.5, 8, 0.3)` at the north row after `reseed()`: 4 deaths on every
  run with seed 1 (6 runs), the same positions 1 s later in about two runs out of three – some
  per-frame randomness still depends on timing (not found yet: no `Math.random` calls outside
  frames are left, and `performance.now` is a counter). Compare counts and events, not pixels.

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

## Gotchas found along the way

- The app draws its scene with more than one orthographic camera: the night map draws the city
  top-down (layer 3, an override material) to find what blocks the lamps' light, but only when its
  light list changes (a lamp goes out, a building goes dark). Walk mode used to swap in its own
  camera for every render of the scene, so that pass saw the first-person view and every lamp's
  light went out when a lamp fell. Only the view's own camera (`view.camera`, also what
  `scCore.camera` returns since core 1.12) may be swapped; leave other passes alone.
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

## People (residents 2.0): the app's pedestrians and the handover

The app has its own pedestrians (`view.pedestrians`, class `rb`, since the 27 Nov build): one list
(`list`, a person per entry: `x, z, h, state` = `walk` / `enter` / `exit` / `inside`, `speed, dir, a, b, s,
side, path, parent, child, k` for a child) and four instanced meshes (`legs, torsos, heads, hairs`,
colours per index, `bald` per index). It walks the roads (its own network: `eb()`), crosses at
junctions, goes through doors (`enter`/`exit`) and has children. `share` (0…1, the app's `crowd`
setting) × the road and path length gives the crowd, capped at 4000 (`iy`); `populate()` makes it;
`density` is its setter. Its draw (`draw(i, person)`) writes the matrices.

Residents 2.0 uses that population and adds what happens to it (`savings-city-residents`):

- **Handover.** Anything that acts on someone (a shot, an explosion, a fire, a car, a panic, a
  building coming down, a place to stay away from) calls `ownOf(p)`: the person leaves the app's list
  (`removeNative`: the last one takes the index, its colours and bald flag with it, its matrix is
  rewritten) and gets a slot of ours (`own`, residents' own four meshes, colours copied from the app's
  index). Our figures fall, burn, bleed, lose their heads, are gibbed and skinned exactly as before.
  `adopt` also detaches a child from its parent (and a parent from its child, which then walks on alone).
- **Runners.** A panicking, burning or zone-escaping person keeps walking on *our* copy of the road
  network (`ensurePlaced` puts them on it where they stand; the old walker engine: `step`, `place`,
  `panic`, doors, `walkAway`). When the panic is over (no `panic`, `away`, `burn`, `frozen`, `keep`) and
  they're not inside, they're removed (`temp`, state `gone`), and residents' `topUp(P)` fills the
  app's list up again (`topUpAt` every 0.5 s; `crowdTarget` is the list length after the app's last
  `populate()`, which the residents wrap; `scResidents.shrinkCrowd(n)` lowers it for good, residents
  2.7, used by the snap so the dusted aren't replaced). No top-up while a zone that lasts for good exists (the
  nuke's ground zero): the dead stay dead and nobody new walks the ruins.
- **Top-ups never call the app's `populate()`** (residents 2.6). `populate()` rebuilds the list:
  children are moved next to their parents and anyone who doesn't `fits()` (someone in a door,
  `enter`) is `put()` somewhere random – and the colours belong to the *index*, so everyone whose
  index changed swapped colours, and people popped up elsewhere. With a crowd that shrinks for a
  while (the snap, the aliens) that ran every 0.5 s: in one test-city snap 226 colour swaps and 43
  jumps, against 0 and 2 now. `topUp` only appends: `newPerson()`, `put()`, then `state 'inside'`
  with a `timer` of `TOPUP_EXIT` (0.5–12 s) so they walk out of a door (no doors: where `put()` left
  them), with a child at `TOPUP_CHILD` (0.18, `makeChild`). `P.scNoTopUp` (the test city with its
  held crowd) turns it off. `populate()` itself is only called for a density change.
- **Ids.** Every person has `scId`. `hit()` returns `index: id`; `knockDown`, `skin`, `gib`, `behead`,
  `ignite`, `unfreeze` take the id (or the person object). `find()` also finds a person who was handed over
  since (their id stays with them). Other scripts that held an index into `res.people` pass the object now
  (flamethrower, drive, yuletide).
- **Density.** The 'residents' setting (default 2 = the app's own crowd, shown as 1×; range 0.25…4×) is a
  multiplier: `share = app's base × multiplier`, applied through `applyDensity`. The app's `density`
  setter is replaced by one that keeps the base (`scBase`), so the app's own `crowd` setting still works.
- **Cars** run over the app's people too, but only fast cars (`hitByCar`: a calm person never walks in
  front of a car, and the app's people are calm, so only a car speeding up or with a siren hits them).
- **Own slots:** `MAX_OWN` = `MAX_PEOPLE` (4000, the app's crowd cap); when full, the oldest lying figure
  is dropped (`freeSlot`) – but only for someone who dies: taking in a runner (`alarm`, a blast's panic
  ring, a zone, a collapse's panic ring) passes `evict = false` (`ownOf(p, false)`) and leaves them
  to the app when there's no free slot, so runners never make bodies disappear.

Test hooks: `scResidents.freeze(x, z)` (returns the id) and the skinner harness (`local/harness.js`).

## Skinner (savings-city-skinner 1.10, residents 2.0, cops 1.12)

- A walk-mode weapon (key 5, `scWalkWeapons.push`). Its beam takes the nearest resident
  (`scResidents.hit`) or officer (a cylinder test over `scCops.officers()`) before a wall or car.
  On arrival it calls `scResidents.skin(id)` or `scCops.skin(i)`: the person or officer leaves the
  city (state `gone`, `sc:kill` cause `skinned`) and their place `{ x, z, y, h, k, th, colors }` is
  returned; `th` is their heading (the figure's front is local +z turned by `th`), so the insides
  face the way the person was walking. `hit().index` is an id (residents 2.0), so it stays valid
  while the beam travels.
- The script draws the body itself: one InstancedMesh per kind (blobs, rods, skin, rings), with
  slot pools. The insides are built at once, inside the skin: about 90 overlapping red blobs on a
  jittered grid fill the figure's torso and legs (`flesh()`, new jitter per body), plus organs, a
  skull, ribs, spine and leg bones (`INSIDE`), all within the resident figure's boxes (no arms:
  the figure has none).
- Phases: peel (`PEEL_TIME` 0.5 s, a rising ring; it starts in the click itself: no tracer, `skin()`
  is called at once). The skin (1.10) is a shell of exactly the person's shape: `FIGURE` is the boxes
  residents and the app draw a person with (legs, shirt, head, hair top and back – the same as the
  snap's; a bald head gets a skin-coloured top instead of the hair boxes), and `SKIN_PANELS` cuts
  their visible faces into ~110 pieces of about `SKIN_CELL`, each flush with the surface and
  `SKIN_T` (3 cm) thick inwards. Children: the whole shell is scaled by `h / H_PERSON`. Each piece
  leaves within `SKIN_STAGGER` of the click and moves in a straight line from where it sat to the
  muzzle (`SUCK_TIME` 0.35 s, `e = 0.35q + 0.65q²`: moving at once, faster and faster), tumbling a
  little (`SKIN_SPIN`) and shrinking, and vanishes there (its slot is given back). The muzzle is
  followed live: at the shot `gunAnchor(start)` keeps walk mode's muzzle position as an offset from
  the player in the player's yaw frame; `gunAt(b)` puts it back each frame (fixed at the shot spot
  when you put the skinner away, drive or leave walk mode). At the end of the peel `dropSkin` frees
  whatever skin is left (also after `hurry`). Each piece has the person's own colour (`skinColor`:
  legs = trousers, torso = shirt, head = skin, hair, from `skin().colors`; officers get the uniform,
  `COP_COLORS`). Exposed (1 s, heart pulses). Fall (gravity, bounce, push, spin). Pile (20 s, then fade).
- (Before 1.8 the panels were pulled straight up and then floated down to the floor 2–4 m away.)
  At most 6 bodies are moving and 30 in all; the skin pool holds `CAP_SKIN` = 800 pieces (only
  bodies still peeling use any).
- The fall calls `scResidents.spatter` for blood and `scResidents.avoid` around the heap.
- `local/harness.js` + `local/harness-layout.json`: fixed shots (stand at a point, aim at a point,
  fire, report events, screenshots at set times). A shot can name a placed subject (`target`).
- Test hooks (for `local/harness.js` and by hand in the console): `scResidents.freeze(x, z)` pins
  the walking adult nearest to (x, z) there (returns their id; `unfreeze(id)` lets them walk again);
  `scCops.placeAt(x, z)` creates a still officer that can be shot (cops 1.9).
- Headless Chromium runs the simulation slowly: the frame time step is clamped to 0.05 s, so
  "1.8 s" on screen is less game time. Give the skinner's fall about 4 s before judging it.

## Yuletide grenade (savings-city-yuletide 1.1, residents 1.25, cops 1.13)

- A walk-mode weapon (key 6, `scWalkWeapons.push`); the model in your hand pushes its cones
  straight into the builder's `P`/`C` arrays (the builder only has boxes and prisms along z).
- The throw is a plain `K.Mesh` (vertex colours, Lambert) with gravity, bouncing off the ground
  bouncing off walls (`rayBuildings` normal); it goes off the moment it reaches the ground (y 0.038),
  or after `MAX_FLIGHT` s in the air. `sc:blast` carries `source: 'yuletide'` and `landed`.
- The blast radius is shown by a ring of green sprinkles (box-pool slots): they fly out with an
  ease-out to exactly `RADIUS` (a fifth land inside), lie there 1.6 s, then shrink away.
- The blast takes everyone outside within `RADIUS` (0.5 tiles ≈ 10 m): residents from
  `scResidents.people`, officers from `scCops.officers()`, both through `skin(i, 'tree')` (the
  `cause` argument is new in residents 1.25 / cops 1.13; residents' `skin()` now also returns
  `colors` – shirt, trousers, skin, hair as hex, read from the instanced figures – and cops' `cop: true`).
- Each victim is a "tree": three InstancedMesh pools (cones, blobs, boxes; Lambert, normals from
  `computeVertexNormals` on both-winding triangles). Parts are groups of instances that sit in the
  body, fly an arc from `t0` to `t1`, and then stay at a target that follows the growing tree
  (`onTree`) or lies on the ground; an item's `end` size lets clothes go flat as they land.
  Timeline: wait (ripple by distance), swell 0.4 s, burst (spatter in 8 directions + a pool,
  clothes slump into a heap at the foot, organs → baubles at the tier rims, bowels → spiral
  garland, head → the tip), grow 0.65 s with overshoot, stand 30 s (head drips 5 s), shrink.
- Winter: the app patches three.js' Lambert shader (`pf()` in CityCanvas) to lay snow on every
  upward-facing surface, per material by the `SNOW_COVER` define (0.9 when unset). Lambert
  materials of our own that must keep their colour set `defines.SNOW_COVER = '-0.50'` (the
  yuletide pools and grenade; residents' blood drops since 1.25 – before that, stains on snow
  came out white).
- Test hooks: `scYuletide.detonate(x, z)` sets one off at once (with `scResidents.freeze` to put
  people there first); `scYuletide.throw(start, dir)` throws one as the weapon does (synthetic
  clicks in headless runs don't fire reliably).

## Black hole grenade (savings-city-blackhole 1.0, buildings 1.6, walk mode 1.35, residents 2.2)

- A walk-mode weapon (key 7). The marble bounces and rolls (`rayBuildings` for walls) and opens
  `FUSE` s after the throw: it rises to `HOVER`, then the hole grows (black `Basic` sphere, two
  additive back-face spheres as rim and halo, an instanced unlit disk of streaks in a tilted plane).
- Nobody notices it (no `alarm`): people walk on until the pull's reach (growing to `REACH`) has them.
- Pull (`pullStep`, the same in buildings' `pull`): acceleration `PULL / d²` (capped) towards the
  hole, plus a sideways speed steered towards `SWIRL × 0.7 × √(a·d)` – **below the orbit speed**.
  A constant sideways *acceleration* (the first try) slung everything back out near the middle
  (v²/d outgrew the pull), so nothing was ever swallowed. Swallowed when within the eat radius,
  also when a fast step passes through it (closest point on the step's segment).
- Spaghettification: near the middle the instance/object matrix is `S · R` with `S` stretched along
  the pull (`1 + 6·near`) and thinner across, times a shrink. People are drawn by this script
  (instanced boxes: legs, torso, head, hair in their own colours); cars from their batch's geometry;
  props are walk mode's `takeProp` objects (`matrixAutoUpdate = false`, matrix written directly).
- Buildings 1.6 – `scBuildings.well({ x, y, z, radius, strength, eat, peel, swirl })` → `{ set(p),
  spit(speed), close(), eaten }`: flying chunks within `radius × 1.2` are pulled (less gravity:
  `fr.lift`), stretched (`fr.stretch`) and shrunk (`fr.scale`, both in `writeChunk`); swallowed chunks
  get state `eaten` (collapsed to the well's point) until `spit` relaunches them (smaller, tumbling,
  sliding). Peeling: still and resting chunks in reach fly with a chance `peel·dt·(1 − d/r)²` (near
  side first; resting rubble keeps its place and turn); at `PEEL_COLLAPSE` (30 %) the rest is
  collapsed towards the well.
- Walk mode 1.35 – `scWalk.takeProp(p)`: instanced props get a Mesh per instance (own colour from
  `instanceColor`) under an Object3D at the foot, the instance zeroed; merged ones are `detach`ed.
  `fallen` remembers `{ gone: true }` so a rebuild hides them again. Lamps go out (`lampOut`).
- Residents 2.2 – a fix found here: the app's children have no street of their own (they follow
  their parent, `a`/`b` empty). Taking a parent over (`adopt`) left the child with `a = b = ''`
  and the app's walker threw in `plan()` every frame (`n.xy.get(e.b)` undefined), stopping the
  app's tick. Now the child gets the parent's street (`placeOnEdge`), or is taken over too.
- The end: `spit` – the well spits its chunks, the core's damage bus gets a `blast` (source
  `blackhole`), walk mode's `blastResidents`; people come back as gore (blobs, a shoe, rags, now and
  then a head) that splats and lies `GORE_TIME` s; cars as darkened, burning shells (`sc:car-exploded`;
  occupants die when the car is swallowed); props are thrown and lie where they land.
- Test hooks: `scBlackhole.open(x, z)`, `throw(start, dir)`, `collapse()`, `holes`, `bodyInfo()`.
  Headless: skip drawing between screenshots (`scCore.onDraw(() => skip)`) or the simulation
  crawls (SwiftShader; dt is clamped to 0.05 per frame).

## Cryo gun (savings-city-cryo 1.0, cops 1.17, walk mode 1.41) – replaced the kebab harpoon

- A walk-mode weapon (key 8, `auto: true` like the flamethrower: a shot every 0.05 s while the
  button is held). Each shot finds where the beam ends from the eye along the crosshair –
  `rayBuildings`, `hitCar`, the ground – and draws it from the muzzle: two additive `Basic` boxes
  (a unit long along z, matrix written directly), frost flakes (an unlit instanced ring buffer like
  the flamethrower's blobs) and a `dust` puff with a colour where it ends. The core's `classes()`
  may not have `Basic` yet early on; the script falls back to walk mode's `classes().Basic`.
- People: everyone whose body the beam crosses (by the ground plan within `BEAM_R`, and the beam's
  height between their feet and head) freezes with `FREEZE_CHANCE` per shot: residents via
  `skin(p, 'frozen')` (sc:kill cause `frozen`), drawn by this script as a statue – the resident
  figure's boxes in their colours, legs swung ± `step` about the hip, the body leaning into the
  step (`rotX(lean)` then `rotY(th)`) – frosting over from the feet up in `FROST_TIME` (each part's
  colour lerps towards `ICE` as the frost front passes its height; two see-through Lambert boxes,
  `depthWrite: false`, grow up from the feet as the ice shell). `alarm` around them.
- Cops 1.17 – `scCops.freeze(i)`: the officer gets state `frozen` (not alive: no shooting, not hit
  by their own target, no fire, not counted as a busy unit), sc:kill cause `frozen`, their own
  model stays as it was (arms out to the gun) with a cloned material that `frost(f)` tints towards
  `FROZEN_COLOR`; `shatter()` removes it; `gone` is true once it's removed (also when walk mode
  stops and the officers are sent home: the cryo script then drops the statue). The harpoon's
  `pin(i)` and the pinned officers are gone.
- Shattering: walk mode's `addTarget` (a cylinder per statue; every gun, rockets via `hitTargets`),
  `sc:blast` (within max(gib, knock, 0.25)), `sc:crush`, you walking into one (`BUMP_R`, moving
  towards it), and a moving car within `CAR_HIT_R` (traffic with `speed > 0.1`, `scDrive.car`, a
  sliding iced car). Chunks: an outer box (the colour of the body at that height, icy) and a red box
  at 0.62 × its size set 0.22 off-centre along one axis, so the red shows on one face; 18 % are
  mostly red. They tumble (rotation matrix per chunk), bounce once, land with a random yaw and
  slide (`SLIDE_FRICTION`; `blocked()` bounces them off walls). After `MELT_AFTER` they melt over
  `MELT_TIME` (sink to 20 %, shrink to 40 %) while a pink blob puddle grows under each; it stays
  `PUDDLE_TIME` s, then shrinks away.
- Cars: `CAR_FREEZE` s of beam on a traffic car (not static, not taken, burning or a police car the
  cops hold) and it's ours like the harpoon's hooked cars were (batch geometry mesh with cloned
  materials tinted icy, proxy scaled to 0, the traffic car moved off the map); it slides along its
  heading at the traffic speed it had (0 if it was parked or held), `CAR_FRICTION`, turning at a
  random `spin`. Its nose stops it at a wall (`blocked`), traffic or a parked car ahead (which stops
  4 s), another iced car (which gets half its speed) or you; people within 0.085 are knocked down
  (cause `car`). Traffic that runs into an iced car stops 3 s once, then drives through it. After
  `ICE_CAR_TIME` the tint fades, the shell shrinks and a water puddle grows. The driver counts as
  a `frozen` kill (not for an abandoned car).
- Test hooks: `scCryo.fire(o, d)`, `freezeAt(x, z)`, `shatter(i, dx, dz, speed)`, `statues`,
  `chunks`, `cars`. Headless: select the weapon first (`Digit8`) or the beam isn't drawn; fire a
  loop of shots with `scTest.frames(3)` between them (one shot only has a chance to freeze).

## Balloonator (savings-city-balloon 1.0, walk mode 1.38)

- A walk-mode weapon (key 9). The ampoule is a plain `K.Mesh` (vertex colours) stepped every frame
  like the (former) harpoon's bolt (`DART_SPEED`, a little drop): per step `rayBuildings`, `hitCar`,
  `hitProp`, the ground, a floating balloon (ray–sphere) and the nearest person whose body the
  segment crosses (residents from `scResidents.people` with a bounding-box pre-check, officers from
  `scCops.officers()`, skipping pinned ones). The first of these wins; a solid thing shatters it.
- A hit person is taken with `skin(…, 'balloon')` (killed at once for the bodycount) and drawn by
  this script from four instanced pools: boxes (legs, the shrinking torso, head, hair, eyes, mouth),
  smooth spheres (the bare belly inside the body, the cheeks around the box head), closed half
  spheres (shirt on top, trousers underneath; pulled apart a little so a band of belly shows) and
  icosahedron blobs (gore, blood splats, the pool). Lambert with `SNOW_COVER` `-0.50`.
- `shape(b)` is a pure function of the balloon's time: inflation (smoothstep over `INFLATE`, a
  decaying jiggle), radius `R_START`…`R_FULL` × the person's scale, over-inflation in the last `OVER`
  s (+24 %, trembling, `tint()` lerps belly/cheeks/head to `FLUSH`), and the feet's height
  `ALTITUDE × lift^1.6` from `LIFT_AT` to `POP_AT` (0.4 tiles ≈ 8 m at 10 s). The sphere's centre is
  feet + leg length + 0.8 R; legs hang from it and kick; the whole figure swings (`rotX`/`rotZ`)
  and turns slowly once airborne, and drifts with a per-balloon wind.
- The pop: the insides are the skinner's `INSIDE` list plus 40 flesh lumps, spread out through
  the sphere and sent outward (`POP_SPEED`); rags (thin boxes in shirt, trousers, skin, hair colours)
  have air drag and land flat; the legs drop. Blood: `spatter` in 12 directions (`SPRAY` each),
  a blood rain under the spot for `RAIN_TIME`, drips from falling meat, a flat splat blob and a
  little spray where each piece lands, a pool growing to `POOL`. A red mist from the core's `dust`
  puffs with a colour. `avoid` and `alarm` around the spot. Heaps stay `GORE_TIME` s.
- Early pops: `scWalk.addTarget` (registered at the first shot) makes balloons shootable by every
  walk-mode weapon; `sc:blast` pops those within its knock/gib radius.
- Sounds: gas puff, glass tinkle, a rising hiss while swelling, a squeaky wail in bursts that
  climbs in pitch (one oscillator per balloon, stopped at the pop), rubber creaks, the bang.
  Positional by distance to the player (`near`).
- Test hooks: `scBalloon.infect(x, z)` (freezes and inflates the nearest person), `fire(o, d)`,
  `pop()`, `balloons` (t, position, feet height, R), `heaps`. A real headless click with the weapon
  selected (`keyboard.press('Digit9')`) fires too.

## Meteor shower (savings-city-meteors 1.1, residents 2.5)

- A ☄ entry in the core's Rampen menu (since meteors 1.2; was the `#sc-meteors` button); clicking during a shower drops the meteors that haven't been
  launched yet. Needs core and buildings; residents, walk mode and cops add people, cars and props.
- `plan()`: 10–40 meteors, one direction for the whole shower (a random bearing, 35–60° above the
  horizon), each on its own parallel line. 25–40 % are aimed: picked at random, weighted by volume,
  from the 3 × (aimed count) biggest buildings; the aim point is random inside one of the building's
  boxes (the tallest box 70 % of the time) at 30–90 % of its height, and the line is carried on to
  the ground, so the meteor ploughs into the side or roof. Aimed meteors are on the big side. The
  rest land uniformly over the city's box + 1.5 tiles, at least 0.7 apart. The order is shuffled and
  the arrivals (exponential gaps) spread over 7–14 s, the first 3 s after the click. The first
  building on every line is `prepare()`d at once (in arrival order), so the cut is ready in time.
- Flight: `SPEED` 9 tiles/s, appears `START_DIST` 34 tiles up its line. Each frame the segment is
  tested against the boxes of `scBuildings.list()` (slab test, list cached 300 ms). A building on
  the line gets damage `SEVERE` and `collapse(bd, { at, push: meteor direction, force, spread })`;
  the meteor keeps `PUNCH_KEEP` of its energy (energy = size / max size) and explodes there when it
  drops below `MIN_ENERGY` – so the biggest go through one or two buildings.
- Impact: blast radius 0.35…1.15 tiles by energy. Buildings within it get `BLAST_DAMAGE × e ×
  (1 − d/R)^1.3` (footprint distance), summed per building over the shower (`damageOf`); at
  `SEVERE` (1) they collapse pushed away from the impact, otherwise ≥ `CRATER_AT` blows a `crater`
  into the side facing it. People: `gibAround` 0.4 R, `blast` knock 0.95 R / panic 3.5 R with the
  fire band, `avoid` the crater; `sc:blast` for cops/billboard/balloons. Cars (traffic + walk mode's
  parked ones): within 0.5 R `scWalk.wreck` (burnt shell, occupants dead), up to R `igniteCar` (they
  explode a few seconds later; chain reactions); without walk mode they're squashed. Lamps:
  `lampsOut(R × 1.15, fell < 0.6 R)`; props: `propsNear` + `knockProp` (only props walk mode knows).
- Visuals: own InstancedMesh pools (ring buffers, 14 floats per particle, random rotation per slot):
  `fire` (unlit, a colour ramp white → yellow → orange → red → smoky dark), `smoke` (Lambert grey
  trail – the core's puffs are removed above 1.5 tiles, too low for a trail) and `debris` (rocks and
  dirt, ballistic, they stay where they land). The meteor itself: a lumpy rock (subdivided
  icosahedron, vertex colours, emissive) in two stretched unlit shells (orange outside, pale yellow
  inside) pointing back along the path. Craters: one InstancedMesh (bowl, jagged rim, scorched ring;
  80 at most); the rock stays in its crater and cools down over `ROCK_GLOW` s, smouldering.
  All Lambert materials set `SNOW_COVER` `-0.50`.
- Residents 2.4 – a fix found here: when a parent was taken over while walking out of a door
  (`state` `exit`), the app's child (whose state copies the parent's) was left in `exit` without a
  `next` street, and the app's walker threw in `move()` (`t.next[0]`) at the end of the door every
  frame. Now the child takes over the parent's way out (`from`, `to`, `t`, `dur`, `next`), or the
  parent's `enter` / `inside` with a timer of its own.
- Meteors 1.1 – burning ground: after a ground impact the crater (0.32 R) and 3–7 patches around it
  (0.35–0.95 R out, scorch marks = flat crater instances) burn for `FIRE_TIME` (25–45 s × energy;
  the patches less), catching over 0.6 s and dying down over the last 40 %: flames from the fire pool
  (rate ∝ patch radius), black smoke from the core. Each patch is `scResidents.groundFire(x, z, r, s)`.
- Residents 2.5 – fire: the death toll kept rising after a shower because fire spread through the
  crowd: everyone burning (and every burning body, 8 s) set alight whoever came within
  `BURN_TOUCH`, and nobody kept away. Now (`fearFire`, every `FIRE_FEAR_EVERY` s over the crowd
  cells) everyone on their feet within `FIRE_FEAR` (0.4) of a burning person, body or ground patch is
  taken over and walks away (`walkAway`), or runs (`panic`) when closer than 0.45 × that (a child
  goes with its parent); touching someone on fire ignites with a rate per second (`BURN_TOUCH_RATE`
  4 running, 1.2 writhing/dead) instead of at once. `groundFire(x, z, r, seconds)` = a fire source +
  a zone (r + 0.1) to stay out of; standing in it ignites at `GROUND_FIRE_RATE` per second.
  `walkAway` now places someone just taken over from the app on our network first (`p.dir` was
  undefined). Measured (30 meteors, local city): burning people peak at ~10 while ~185 patches burn,
  and the toll stops when the fires are out; before, 147 burning at 65 s and still rising.
- Test hooks: `scMeteors.start({ count, aimed, azimuth, elevation, duration, at: [x, z] })` (returns
  the plan), `stop()`, `plan(opts)`, `meteors`, `shower`, `damage(id)`, `fires`. Headless: skip drawing between
  screenshots (`scCore.onDraw(() => skip)`), and zoom out (the zoom-out button) to see the city.

## Alien invasion (savings-city-aliens 1.0)

- A 👽 entry in the core's Rampen menu (`id: 'aliens'`, order 25). One invasion at a time: 10 s
  arriving (`ARRIVE`), 10 s attack (`ATTACK`), 5 s leaving (`LEAVE`); the timeline runs on the core's
  frame loop (`inv.t`), so it follows game time in the test city.
- Saucers: 4–12 (`round(buildings / 6) + 3`), each with a station over the city box (at least
  `MIN_GAP` apart) at the tallest building + 1–1.8 tiles (at least 2.2). They fly in from 28 tiles
  out (spread around the compass), ease onto the station, circle and bob there, and leave outward
  and up (quadratic). Built from lathed triangle lists (hull with vertex colours, dome, emitter) and
  12 rim-light cubes whose material is swapped to make them chase. Materials are `side: 2`.
- Buildings: at the start every standing building (at most `MAX_TARGETS`, random) gets 2–4 shots
  (`SHOTS`, never more than 4) at random times in the attack, and `prepare()` is called right away
  so the cutting is done before the first shot. A shot: the nearest saucer aims at a random point in
  one of the building's boxes; `ray()` against the chunks (when `covers(id)`) or a slab test
  against the boxes gives the hit point and normal; after `REACH` (0.05 s) the beam arrives and
  `crater(bd, p, n, 0.13…0.2)` blasts a hole. Craters only: buildings stay standing.
- Panic: from `PANIC_AT` (2.5 s) until the saucers are gone, every `PANIC_EVERY` (2.5 s)
  `scResidents.alarm(u.x, u.z, 60, …)` is called below every saucer (random order), so everyone
  outside keeps running away from them – also people who calmed down or came out of a door.
- People: when the invasion starts (before the panic sends people indoors), half
  (`PEOPLE_SHARE`) of the residents outside (not inside, down or gone) plus the officers in
  `exit` / `fight` are counted, and that many shots are spread evenly over the attack. Each shot
  picks someone at random who's still outside then (running or not; a shot with nobody outside
  is lost), `skin(…, 'ufo')` takes them (sc:kill, cause `ufo`), a red beam goes to their chest and
  they become `PARTICLES` cubes in their colours (from `skin()`'s `colors`; officers: fixed cop
  colours) that rise (negative gravity), swirl around their column and shrink to nothing.
- Beams: two InstancedMeshes per colour (an opaque core and an additive see-through glow), a unit
  box along +z placed from the saucer's emitter (followed every frame) to the target; the beam grows
  to its target in `REACH`, then thins out. Particles (vapour and green sparks): one InstancedMesh,
  a ring buffer of `CAP_PARTS`.
- Sound through `scCore.audio()` / `out()`: a warbling hum (two detuned oscillators with an LFO) that
  rises in pitch as they leave, a sawtooth "pew" per green shot plus a low thud on impact, a short
  square "pew" per red shot (at most `MAX_ZAPS` per second).
- `window.scAliens`: `start({ ufos, shots })`, `state` (`t`, `shotsLeft`, `people`, `killed`, `ufos`),
  `ufos` (positions).

## The snap (savings-city-snap 1.3)

- A 🫰 entry in the core's Rampen menu (`id: 'snap'`, order 27, label "Vingerknip"). Needs only
  the core; residents / cops supply the people. One snap at a time; the timeline runs on the core's
  frame loop (`snap.t`, dt clamped to 0.05), so it follows game time in the test city.
- At the snap: a click + low thump (`scCore.audio()` / `out()`), a warm white full-screen flash
  (a fixed div, fades in `FLASH` s), a random wind direction, and half (`SHARE`) of everyone
  outside is counted (residents not inside / down / gone, officers in `exit` / `fight`). That many
  turns are spread over `FIRST` … `DURATION − CRUMBLE` (1.2 … 15 s). Each turn takes someone who's
  still outside then, at random (`skin(…, 'dust')`: sc:kill, cause `dust`); a turn with nobody
  outside is lost. Nobody panics (1.3): no alarm, no screams – the others walk on. A resident who
  turns to dust lowers residents' crowd target for good (`scResidents.shrinkCrowd(1)`), so the
  half-second top-up doesn't send replacements out of the buildings.
- The figure (1.2): exactly the boxes residents and the app draw a person with (`FIGURE`: legs,
  shirt, head, hair top and back; a child's body `CHILD_W` × narrower and `k` × shorter, its head
  lower) cut into hollow grids of cells of about `VOXEL` (~125 per adult). Each cell is drawn at its
  exact size (a box, not a cube), so the figure has no gaps and looks just like the person until it
  crumbles; a loose piece turns into a cube of the same volume in 0.3 s. Turned by `rotY(info.th)`, in the
  colours from `skin()` (officers: fixed cop colours). It fades towards `ASH` for `ASHEN` s, then
  each cube comes loose at its own time over the rest of `CRUMBLE`: mostly top-down (so the legs go
  last and nothing floats), a bit random, the windward side slightly earlier; a band-passed noise hiss (at most `MAX_HISS`).
- Loose pieces: a small puff, then the velocity relaxes towards the wind (one direction, `WIND`
  tiles/s with two slow sines as gusts, the same for every piece) and a per-piece sink speed
  (`FALL`); a small flutter across the wind. The wind fades out between 65 % and 100 % of
  `MAX_DRIFT` (0.15 tiles = 3 m) from the person's spot, and the position is clamped to that circle.
  The colour goes to one of the `DUST` browns in 0.5 s; the cube tumbles and shrinks a little. On
  the ground (the person's own ground height) it stops and shrinks away in `GROUND_LIFE` s.
- All pieces are one Lambert InstancedMesh (`sc-snap-dust`); a piece takes a free slot (state 0).
  At the snap the mesh is grown (doubled until it fits, same geometry and material, pieces copied)
  to hold every figure of this snap at once; `take()` also doubles it if it ever runs out. (Before
  1.3 it was a 30 000-slot ring: in a full city, after ~240 figures the oldest – still crumbling –
  were overwritten and vanished.) Per-piece state in one Float32Array; colours written straight into `instanceColor.array`.
- `window.scSnap`: `start({ wind, share })`, `state` (`t`, `people`, `turnsLeft`, `killed`, pieces
  in `figure` / `loose` / `ground`, `maxDrift`), `wind`.
- Testing in a hidden browser pane (rAF throttled to ~1/s): replace `requestAnimationFrame` with a
  queue and call the callbacks in a loop (`__pump(n)`) to run game time quickly.

## Public buildings (savings-city-landmarks 1.2)

A town hall, church, mosque, library, cinema, stadium, hospital, fire station, police station,
school, windmill and two statues, placed on open space. No app code is changed and the buildings
script needed no change: a public building looks like a project to everything that breaks things.

- **Free tiles** come from the app's city view (`scCore.view()`): `placed` (`gx, gy, fp.w, fp.d`;
  `fp.w` is the x extent, `fp.d` the y extent – `fp.rows` has `w` strings of `d` characters), the
  tiles the app paves or parks on between projects (`context.paving[].tile`, `context.parking[].tile`,
  kinds `square` / `alley` / parking), `water`, the welcome sign (`app().n`, ±3 tiles), and the
  bounds of `christmasDecor` and `billboard`. The view also has `treeSpots`, `bushSpots`, `solids`,
  `obstacles`, `lotKeepOff` (boxes `{ x, z, angle, hu, hv }`), `lamps`, `greenery` (+ `greeneryKey`).
  A lot is a free rectangle with no road line inside it and its front along a road (`facing` as for
  projects: 0 N = line y = gy, 1 E = x = gx + w, 2 S = y = gy + d, 3 W = x = gx). Placed one at a
  time in `DEFS` order, scored by distance from the centroid of the projects' tiles against a wanted
  distance (`center` 0, `any` 0.5 R, `edge` 0.85 R), GAP tiles apart (statues may touch). The plan is
  redone when `placed` / roads / water / paving change; a building whose id (kind + tile + facing)
  stays is kept as it is (also in ruins).
- **Model:** an invisible group with `userData.projectId` and one indexed facade-material mesh of
  quads (4 walls + top per box, the app's window mapping `u` = along / bay, `v` = y / storey) – the
  masses `readMasses` reads; parts that aren't boxes get "ghost" boxes there only (stepped under
  gable roofs and spires, so their chunks keep the shape). What you see is a non-indexed mesh in the
  same facade material (vertex colours, `uv` (0.04, 0.96) for plain surfaces): when the building is
  swapped for chunks, the buildings script's `removeIn` hides its triangles above y 0.036 inside the
  footprint + 0.08, as with the app's city blocks, and the nuke sweeps it like any other mesh. Keep
  masses ≥ 0.3 from a lot's edge (sidewalks, street lamps) and make every mass touch the ground or
  another mass (the support graph drops floating ones).
- **Extras** (name signs on canvas textures with an unlit material, the windmill's sails) are in
  their own group: hidden when `scBuildings.covers(id)` or the nuke claimed it (`state(id).claimed`,
  asked twice a second – `state()` counts every piece); the sails drop flat in front of the mill.
- The app's trees and bushes on the lots (instances in `view.greenery`) get a zero matrix, again
  when `greeneryKey` changes.
- **Placement (1.2):** `DEFS` entries can have `count(n)` (instances for n projects), `fill`
  (between buildings: skipped without a project/landmark tile in the ring around the lot, scored by
  how much of that ring is buildings, pulled less to its wanted distance, no GAP zone of its own),
  `front: false` (no road needed: parks), `likes` (−1.5 within 3 tiles of one of those kinds) and
  `spread` (min. distance to its own kind). Each lot gets `m` = room on its left/right/back: 0.3 where
  a road runs on that side, else 0.08 (so shops stand wall to wall). Local sides → world sides: right
  = (f + 1) % 4, back = (f + 2) % 4, left = (f + 3) % 4. Builders get `b.rng()` (seeded by the id),
  `b.w`, `b.d`, `b.m`, `b.H`. A model without masses (a small park) gets no `projectId`.
- **The tower** is placed first (`pref: 'center'`). Its top `b.H` = the highest world y of the
  facade-material meshes in `view.buildings` + 0.5 (10 m); the height is part of its id.
- **No names:** signs are coloured panels with a trim (`signMesh`); text is drawn only with
  `keep: true` (the stadium's scoreboard).
- **Undersides:** every box, gable, pyramid and cylinder that doesn't stand on the lot (y0 > 0.036)
  gets a bottom face, so nothing is open seen from below in walk mode.
- **Door:** the group's `userData.scDoor = { x, z, facing }` (middle of the front, on the road line);
  walk mode's `doorStart` uses it, and its fallback for groups without a door now starts 0.45
  outside the wall instead of on it.
- `window.scLandmarks`: `list()` (id, kind, lot, rect, gone), `plan()`, `refresh()`; since 1.3 also
  `only(kinds | null)` (plan only those kinds – the test city has room for little else), `pumps()`,
  `boom(i)`, `burning()`.

### Chains and exploding pumps (landmarks 1.3, rocket launcher 1.12)

- New kinds, placed right after the stadium so they get a spot first: `furniture` (4×3, edge: a
  blue box with a yellow band, a yellow entrance, a car park), two `petrol` (spread 8), two
  `supermarket` (always 2 now), `burger`, `chicken`, `fastfood` (2×2, each with a drive-through
  lane: `driveThru`) and `discounter` (3×2, a monopitch roof drawn with `b.quad`, ghost boxes under
  it). Look-alikes of chains by shape and colour only: no names, no logos (signs are blank panels).
  The full local city still fits every landmark.
- Builder additions: `b.quad`, `b.mansard(x0, z0, x1, z1, y0, y1, inset, cols, stripe, top)` (sloped
  sides, in stripes of `cols` when `stripe` > 0) and `b.piece(kind, at, fn)`: what `fn` draws goes
  into a mesh of its own (extraMat), pivot `at` (no masses in it). Kinds: `spin` (turns around y:
  the burger and the bucket on their poles), `pump`, `tanker`. Pieces are in the extras group; when
  the building is in chunks they're hidden, except pumps (they go up instead; with the nuke they're
  hidden).
- **Pumps** (`pumps`, state `ok` → `fuse` → `boom`, or `gone`): set off by 3 bullets (walk-mode
  target: a ray against the piece's bounding box; a rocket hit at once), a damage event within its
  radius + `PUMP_REACH` (not `source` `petrol` / `nuke`), an `sc:blast` within its knock radius (burning
  cars), driving into one (`scDrive.car` within 0.08), or the station shown as chunks (all remaining
  pumps, 0.3–1.9 s apart). A fuse sprays sparks. `boom`: the pump becomes a black squashed stump;
  `scRockets.bang` three times (scale 2.8 on the ground, 0.6× at 0.15 s higher up, 0.55× at 0.38 s on
  top; the tanker 1.4×), a `blast` damage event (`hits: 2`, radius 0.3) for the canopy and shop,
  `gibAround` / `blast` for people, `sc:blast` (`source: 'petrol'`), trees and lamps knocked over,
  cars within 0.4 wrecked and within 0.9 set alight (`igniteCar`: they explode a few seconds later),
  pumps within `CHAIN` fused (0.18 + 0.6 s per tile), and the spot burns for `BURN_TIME` s (walk-mode
  fire cubes, core black smoke). Delays run in game time (`queue`). Event `sc:pump-exploded`.
- **Vehicles (landmarks 1.4)** are the app's own models, box for box: `appCar(kind, colour)` = CityCanvas
  `Hg` (sedan 0.22 × 0.105, 0.115 high, wheels 0.044; kinds sedan / police / taxi / sport, palette `kg`,
  sport 12 %), `appVan(o)` = `Vg` (0.36 × 0.115, white box 0.2 high, orange cab; `box: null` drops the
  box, `cab`, `extra` boxes). Boxes are `[x, y, z, w, h, d, colour]` with the front at +x, as in the
  bundle (`$(…)`); `b.model` turns them to lie along z, the front to the road (`back` flips it). The
  fire engine, ambulance and tanker are vans with extra boxes; the police car is the app's. The car
  park's storeys are `FL` (0.22) high. Find `Hg` / `Vg` again by shape: `sedan:${…}`, `#5fe0d8`, `.36`.
- Car tyres is not in the loader (and not in the local runner's default list: `EXCLUDED` in
  `local/server.js`) since 1.66; `?plugins=…,car-tyres` still loads it.
- A `THREE.Object3D.add: object not an instance of THREE.Object3D` error in the console comes from the
  app itself (it shows with the core alone, old and new bundles).
- Rocket launcher 1.12: `bang(x, y, z, n, opts)` – `scale`, `puffs`, `embers`, `column`, `shake`,
  `life`, `source`; `FIRE_CAP` 900 (a station going up is ~10 bangs).
- Test city: a blast on a building there makes people nearby panic; runners are removed when calm and
  the held crowd isn't topped up, so they're simply gone (not counted as deaths). Test killing with
  the first explosion.
