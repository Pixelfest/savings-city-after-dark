# Clock, seasons, daylight, night lights, explosion lights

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
  AO: radius 0.45, intensity 2.0, angle bias 0.3 (lower and flat ground at a grazing angle in walk
  mode shades itself). `show.value = 2` shows the normals (cyan/pink), not the raw AO.
  **One post-processing chain** (`window.scGraphics.post`, also `.ao`). The app draws every frame
  through its bloom composer (`this.bloom.render(scene, camera)`, a render target, not only at night):
  the scene goes into our own target and the result back into the composer's target (`prev`) for it
  to finish (tone mapping and colour space come from its last pass). The composer renders with
  `renderer.autoClear = false`, so clear our scene target (`renderer.clear()`) before drawing into it,
  or moving things smear. The scene is drawn once into the HalfFloat/FloatDepth target whenever any
  effect is active; then optional passes: AO (full size, daylight only: `scCore.view().night > 0.5`
  skips it) → `aoRT`; light shafts (half size, HalfFloat) → `shaftRT`; and one composite into `prev`
  that does lens (barrel distortion + chromatic aberration), AO, outlines, haze and rays, then tone
  mapping. Nothing active (no AO, outlines, sun shafts, burst or lens kick) → the app draws on its
  own, at no cost. `scGraphics.ao.state()`: `frames` grows when it runs.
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
    haze values are core settings (`hazeTop`, `hazeThick`, `hazeDim`, `hazeGlow`, `hazeColor` – the
    core's `type: 'color'` –, `hazeTint`, `hazeWind`), section "Nevel (zonnestralen)", shown only
    while `shafts` is 2 (`when`).
  - Bursts: `window.scLightBursts` (a Set, created by whoever loads first) of
    `{ x, y, z, radius, strength, color: [r, g, b] }` in world units, updated by the owner every
    frame and deleted when done. The strongest gets a radial blur (48 samples towards its point on
    screen) of what's bright (> 0.6) within ~3 radii of it. Its strength also kicks the lens
    (`BURST_KICK`); every `sc:blast` adds `BLAST_KICK`; the kick decays in `KICK_DECAY` s.
    The nuke adds its fireball (spike at the flash, the fireball, then the glowing cap, scaled with
    the yield like its light boost).
  - Debug views: `scGraphics.post.U.show.value` = 1 AO, 2 normals, 3 outlines, 4 shafts.
  - Testing headless: SwiftShader draws about one frame a second, so a nuke's first frame is
    already seconds after the flash. Slow the page's clock (wrap `performance.now` in an init
    script and scale it after the click) to see the flash and fireball.

**Reflections, facade relief and the other GPU effects** (`window.scGraphics.reflect`).
  - Both are code in the app's facade shader, put there through the core's shader hook
    (`onShader('facade', …)`, `scripts.md` → "Shared shader hooks"): `PARS`, `NORMAL` (normal
    slot, after the textures' part: the relief starts from `scNormalW`), `W_LIGHT`, and `INTERIOR`
    + `REFLECT` (out slot). The settings only set uniforms (`scReflOn`, `scDetail`, …).
    Check: `scGraphics.reflect.state()` (the core's `shaderState()` plus `captured` = probe faces
    drawn), and the facade programs in `renderer.info.programs` have the `sc*` uniforms.
    `scGraphics.reflect.U.scReflShow.value = 1` shows only the reflections.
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
  - Hashes per pane or wall never take raw positions: interpolated `vFacadePos` differs in its last
    bits per pixel and `sin × 43758` turns that into grain (it did, in reflections). `scWallId`
    rounds the plane offset, direction and colour first; the app's own lit-window pick is used
    only to undo the app's glow.
  - Probe faces are drawn in `ORDER`: the four sideways faces twice as often as down, four times
    as often as up; reflections show once all six were drawn.
  - A probe at the eye read as if everything were infinitely far grows what a window mirrors as you
    walk away from it. So in walk mode glass reads it box-projected (`scParallax`, `scParOn`): the
    box is the walls around the probe (`scReflBox`, world coordinates: walk mode's `rayBuildings`
    along ±x, ±z at eye height, one ray per capture in turn – a ray costs ~1 ms in a big city, so
    never all four every frame), the street at the bottom, open on top. Only glass on a box wall
    gets it; box-projecting any other glass (from above: all of it) distorts badly.
  - The relief tilts the normal steeply at the glass' edges, so the mirrored ray can point into the
    wall: it is bent just out of it before the lookup, else those edges turn to noise.
  - Far glass (`REFL_DETAIL`, by `fwidth(vMapUv)`) gets no probe detail – a few probe pixels per
    window flicker, and every window catches the same far change at once – but `scEnvFar`: an
    ambient cube of the probe's average colour per face (`avgRT`, 3×2 half-float pixels, a
    full-screen pass over the atlas after each capture, blended in by `REFL_SETTLE`) and the sky
    above. Only the facade uses these; water and wet streets read the probe plainly (`scEnv`).
  - Rooms behind the windows (`INTERIOR`, `scRoom`, uniform `scInterior`): interior mapping on the
    pane, after the lights and before the mirror. Room = one uv cell (bay × storey) × `ROOM_DEPTH`,
    in room space x = `fract(u)` along the wall tangent, y = `fract(v)`, z into the wall; furniture
    is a few ray–box tests. Per building (office or home) from a hash of `vColor`, per room from
    `floor(vMapUv)`. Daylight inside = `indirectDiffuse ÷ diffuseColor` (the wall's ambient
    irradiance) plus a little sun. At night the pane's `totalEmissiveRadiance` (the app's or our
    lit window) only gives the lamp's colour (normalised: the glow carries curtain and stripe
    patterns) and the lit room is put back as emissive, so the reflection still goes under it.
    Rooms lower the glass' head-on mirror to `REFL_F0_ROOMS`.
  - Window texture: `WINDOWS` in the script has the app's layout (the fillRects of `ym()`; the
    sill's shadow is `#f3f3f3` – three.js scales the colour in linear space) and a symmetric one;
    setting "Ramen" rewrites the DataTexture's pixels (row 0 = canvas bottom) and sets the relief's
    frame and sill boxes (`scFrame`, `scSill` uniforms). The glass box must stay where it is.
    The render target class is borrowed by the reflections themselves too (every 30th frame while
    missing): before, a late shadow map meant no borrow and silently no reflections.
  - Reflection levels (`REFL_SIZES`, `REFL_FACES`): Laag 96 px faces every other frame, Hoog
    192 px every frame, Ultra 320 px two faces a frame (the whole probe every 3 frames).
  - **The rest of the world** (all other Lambert materials, the core's `'world'` family): the code
    is the same everywhere and differs only by uniforms (shared `U`, plus `scSway` per material in
    `userData.scSwayU`; graphics' `scanScene` gives the instanced crowns theirs, `state().swayMats`).
    What goes in (`W_PARS`, `W_LIGHT` in the light slot, `W_OUT` in the out slot, `W_SWAY` in vbegin):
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
  - Tilt-shift: in the post chain's output pass (from above only: not at eye level, see graphics' `eyeLevel`), a 16-tap disc blur
    growing outside a sharp band of `TILT_BAND` around the middle, plus `TILT_SATURATE`.
  - Sharp shadows: shadow map 4096 (`SHARP_MAP`), and in walk mode the shadow camera narrowed to
    `SHARP_RADIUS` around the eye; back to the app's 2048 when off.
  - Cost, full city (draw calls / triangles per frame, winter evening, top view): everything off
    172 / 343 k, defaults (reflections Laag, clouds Licht, …) 206 / 468 k, everything on (Ultra,
    puddles, tilt-shift strong, sharp shadows) 354 / 837 k. All the shader effects together are
    negligible; the cost is the probe (and Ultra's extra faces). The browser pane caps at 30 fps,
    so frame time didn't move there.
  - If the view ever goes pale with no buildings after quick setting switches: before reloading, read `renderer.getRenderTarget()`,
    `getScissorTest()`, `shadowMap.autoUpdate` and `scGraphics.reflect.state()`.

## Night lights and lights out

Most night light is not in the scene graph, so breaking geometry doesn't switch it off (a nuke
leaves halos of light where buildings stood unless the core darkens them):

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

## Ambient occlusion range

The AO samples a disc on screen of `radius` world units, capped at `AO_SCREEN_MAX` of the view. The
distance falloff uses the radius that disc really covers (`rEff = radius × capped / uncapped`): with
the falloff on the full radius, walls far behind a patch of ground count and draw dark bands down
from every building. Keep `AO_RADIUS` small.

## Explosion lights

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
  texture there WebGL refuses the draw calls (no error in the console): the whole city is gone.
- Something that should not block explosion light (the nuke's mushroom cloud, which the fireball sits in)
  gets a `customDistanceMaterial` that writes nothing: the point-light shadow pass uses that material,
  the sun's pass doesn't.
- Moving lights: a flying rocket and a falling meteor
  each keep a burst in the set with `lightOnly: true` (no rays, no lens kick, not counted when a blast
  checks for an existing burst, sits at the object, no lift) and their own `reach`. The pool takes the
  bursts with the highest strength × reach. The meteor rock has the empty `customDistanceMaterial`.
- The nuke's light boost (`setLightBoost`) skips `userData.scBurstLight` lights.
- `scGraphics.blastLight.state()` / `.pool` for testing.
