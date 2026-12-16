# How the scripts talk to each other: the core, the damage bus, events, smoke, bits

## Scripts and how they talk to each other

| Script | Exposes / uses |
|---|---|
| core | `window.scCore`: `settings` (`define({ id, label, min, max, step, value, format, help })`, or `type: 'toggle'`, or `options: [names]` (value = index), `reload: true` = applies after a reload; `get`, `set`, `onChange`; popup from a menu button with tabs (`SETTINGS_TABS`: Graphics and Overig, each two columns of sections; a setting not listed there goes to the tab named by its `tab` field or the last tab, in section `group` or Overig; last tab in localStorage `sc-settings-tab`), stored in localStorage `sc-settings`), `detail()` → `{ level 1…5, factor 1…16 }` (scripts multiply piece budgets by it), `renderer`, `scene`, `camera` (the view's own: orthographic, or perspective with the camera script), `classes()`, `city` / `onCity(fn)`, `traffic()`, `out(ctx)` / `audio()` (sound), `onFrame(fn(dt, now))`, `smoke(kind, x, y, z, opts)` / `smokeStats()`, `puff(x, y, z, opts)`, `damage(ev)` / `onDamage(fn)`, `isFacade(m)`, `projectOf(o)`, `craters` (holes in the ground: `buildings.md`, "Craters") |
| buildings | `window.scBuildings` (see "Solid buildings"); handles `damage` events of kind `blast` / `impact` (crater + hit) and `push` (pushed over) |
| walk mode | `window.scWalk` (hit tests, effects, sounds, props, cars) and `window.scWalkWeapons.push(def)` for plugin weapons; listens to `sc:geometry-changed` (rebuild walls) |
| residents | `window.scResidents` = `{ hit, knockDown, behead, gib, gibAround, alarm, blast, people, ignite, igniteAround, burning, skin, … }`. `people` = the app's pedestrians + ours (a fresh array), and every call that takes a person accepts the **object or the id** (`hit().index` is the id, stable over time; see "People" below) |
| drive | uses `scWalk.setDriver` / `onKey` / `setHelp` / `note` / `parkedCars`; takes traffic cars (`car.scTaken = true`, held and proxy hidden); `window.scDrive` = `{ driving, car, getIn, getOut, place }` (camera always behind the car; `car.jumping` during the Tesla jump: Space, the app's barrel roll – `startBarrelRoll`, 1.2 s, 0.16 up, one roll around the length – redone on our own car mesh; Shift is the handbrake) |
| billboard | shootable via `scWalk.addTarget`, listens to `sc:blast`; `window.scBillboard` = `{ tilesLeft, postsLeft, center }` |
| cops | `window.scCops` = `{ hearts, dead, officers, cars, spawnCar, hurt(n), burgers, skin, freeze, placeAt, ignite }`. Hearts are fractional: a bullet 1, a car hitting you (`carHits`, traffic and the services' vehicles) `CAR_HURT` 15–40 % by speed, an `sc:blast` up to `BLAST_HURT` 50 % falling off to `BLAST_REACH` × knock |
| flamethrower | registers weapon `flamethrower` (`auto: true`, fires every 0.05 s while held); its fire blobs are one InstancedMesh (unlit); sets residents in a cone along the stream alight (`scResidents.ignite`) |
| rocket launcher | registers weapon `rocket` with walk mode; every explosion is `scCore.damage({ kind: 'blast', … })`; while it's the selected weapon (`scWalk.weapon`), cuts the building under the crosshair ahead (`scBuildings.prepare` / `expect(p, r, { dir, prio: 'aim' })`), and again when it fires (`prio: 'fire'`) |
| black hole | registers weapon `blackhole`; takes people via `scResidents.skin(p, 'blackhole')` / `scCops.skin(i, 'blackhole')`, traffic cars (`scBurst`, proxy hidden, moved off the map like drive's `hideGhost`), props via `scWalk.takeProp`; buildings via `scBuildings.well`; `window.scBlackhole` test hooks |
| cryo | registers weapon `cryo` (`auto`); takes residents via `scResidents.skin(p, 'frozen')` and draws them as statues, freezes officers with `scCops.freeze(i)` (a handle: `x, z, h`, `frost(f)`, `gone`, `shatter()`), ices traffic cars (taken like drive does: `scTaken`, proxy hidden, moved off the map); statues are shootable (`scWalk.addTarget`), listen to `sc:blast` / `sc:crush`; `window.scCryo` test hooks |
| balloon | registers weapon `balloon`; takes residents via `scResidents.skin(p, 'balloon')`, officers via `scCops.skin(i, 'balloon')`; `scWalk.addTarget` (shooting a balloon pops it), listens to `sc:blast`; `window.scBalloon` test hooks |
| C4 | registers weapon `c4` (`quiet`, `alt` = detonate, `label`); `scRockets.bang` for the fireball, `scCore.damage({ kind: 'blast', radius, hits })` per building in `scBuildings.near`, `scResidents.gibAround` / `blast`, `scWalk.blastEvent` / `wreck` / `damageCar` / `knockProp` / `addTarget`; listens to `sc:blast` (chain); `window.scC4` test hooks |
| monster | `scBuildings.list()` / `alive()` / `collapse(bd, { at, push, force, spread })`; dust from `scCore.puff` |
| meteors | `scBuildings.list()` / `near()` / `prepare()` / `crater()` / `collapse()`, `scResidents.gibAround` / `blast` / `avoid` / `alarm`, `scWalk.wreck` / `igniteCar` / `propsNear` / `knockProp`, `scCore.lampsOut` / `smoke`; sends `sc:blast` and `damage({ kind: 'meteor' })`; `window.scMeteors` test hooks |
| aliens | `scBuildings.list()` / `prepare()` / `alive()` / `covers()` / `ray()` / `crater()` (never `collapse`), `scResidents.people` / `skin(p, 'ufo')` / `alarm`, `scCops.officers()` / `skin(i, 'ufo')`, `scCore.smoke` / `audio`; Rampen entry `aliens`; `window.scAliens` test hooks |
| landmarks | builds public buildings as fake projects (`userData.projectId` `sc-landmark:<kind>:<x>,<y>,<facing>`) that buildings, walk mode and the nuke handle like the app's; reads `scCore.view()` (`placed`, `roads`, `water`, `context.paving` / `parking`, `greenery`), `scBuildings.covers` / `isSolid` / `state`, `scAutoLayout.park` (the city park's lot); `window.scLandmarks` = `{ list, plan, refresh, only, pumps, boom, burning, walks }` (`walks()`: the parks' paths for strollers, see people.md) |
| snap | `scResidents.people` / `skin(p, 'dust')` / `alarm` / `screamAt`, `scCops.officers()` / `skin(i, 'dust')`, `scCore.onFrame` / `audio` / `out`; Rampen entry `snap`; `window.scSnap` test hooks |
| worms | `scBuildings.list()` / `prepare()` / `expect()` / `hit()`, `scLandmarks.pumps()` / `boom()`, `scResidents.people` / `skin(p, 'worm')` / `alarm` / `avoid` / `spatter`, `scCops.officers()` / `skin(i, 'worm')` / `hurt`, `scWalk.addTarget` / `addRadar` / `wreck` / `igniteCar` / `propsNear` / `knockProp`, `scCore.onDamage` / `bits` / `smoke` / `lampsOut`; Rampen entry `worms`; `window.scWorms` test hooks |
| services | `scLandmarks.sites()` / `vehicle()`, `scResidents.casualties` / `collect` / `visit` / `visitNear` / `visiting` / `addRunner`, `scWalk.addTarget` / `impact`, `scCore.onCity` / `traffic` / `bits` / `smoke` / `audio`; listens to `sc:car-exploded`, `sc:pump-exploded`, `sc:blast`; `window.scServices` (see landmarks.md) |
| mountains | one `Mesh` (`name 'sc-mountains'`, `raycast` a no-op, Lambert with cache key `sc-mountains`, so the core's shader hook leaves it alone) added to `scCore.scene`; city bounds from `scCore.view()` (`placed`, `roads`, `water` + the welcome sign); `window.scMountains` = `{ heightAt(x, z), bounds, mesh, rebuild() }`. Walk mode reads `heightAt`: `blocked(x, z)` is true where it's over 0.05 (so cops, drive, cryo, … stop there too), flying needs `eye > heightAt + 0.05`, and the eye stays 0.1 above the slope |
| camera | `window.scCamera` (`perspective`, `tilt` in degrees, `camera`); setting `projection`. Replaces the view's `zoomBy`, `zoomLimit`, `orbitBy`, `updateCamera`, `placeHaze` and `elevation` on the instance and may set `view.camera` to a `PerspectiveCamera`: a script that needs "walking or not" can't use `isPerspectiveCamera` (compare with `view.camera`, as graphics' `eyeLevel` does) |
| nuke | plans its own ruins and flight with `scBuildings.geometry` + `chunkSet` + `launch`; claims the buildings it cuts (`claim`) at the flash; `blastWave` for buildings already in chunks |
| textures (the pixel windows) | a facade part on the core's shader hook (order 10, before graphics); `window.scTextures` = `{ U, state() }` (see `textures.md`) |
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
| `sc:hurt` | residents | `{ x, z, id }` a shot that didn't kill (the services' ambulance comes) |
| `sc:kill` | residents, cops, walk mode (car occupants), nuke (car occupants), heli-crane (pilot) | `{ x, z, cause, who }` every death (bodycount) |
| `sc:ground-changed` | core (`craters.add`) | `{ x, z, r, crater }`: the ground within r changed (buildings drops pieces lying there, residents stay out) |
| `sc:car-exploded` | walk mode (also via `wreck()`), nuke, cops, black hole | `{ x, z }` (cops) |
| `sc:prop-broken` | walk mode (a bench, fountain, bush or bridge breaking apart) | `{ kind, x, z, radius }` (landmarks drops the walks over a broken bridge) |
| `sc:damage` | core (every `scCore.damage(ev)`) | the damage event: `{ kind: 'blast' \| 'impact' \| 'push' \| 'crush' \| 'meteor', x, y, z, radius, power, dir, n, source }` (buildings ignore `meteor`: the meteor script breaks buildings itself) |
| `sc:god` | walk mode (IDDQD, or `scWalk.god = …`) | `{ on }`; while `scWalk.god` scripts that hurt you skip it (cops refills your health when it goes on) |

`scWalk` also gives:
- `player` (x, y = eye, z, yaw, pitch), `leave()`, `blocked(x, z)`, `tracer(start, end, cb)`,
  `addTarget({ hit(o, d, max), onHit(h, d, weapon) })` (things you can shoot, e.g. officers; rockets
  check them via `hitTargets`), `blackSmoke(x, y, z, opts)`, `moveTo(x, z)`, `lookAt(x, y, z)`, `weapon`.
- `spawn(kind, …, { fade: true, alpha, rise, drag, flat, grow })`: smoke/dust spawns (`smoke`,
  `blacksmoke`, `dust`, anything with `fade`) go to the core's solid puffs (see "Smoke and dust"),
  other kinds are small cube meshes or bits.
- `setDriver({ step(dt, keysHeld, mouseMove) → { x, z, eye, yaw, pitch, roll?, cam? } })` hands
  moving and the camera to another script (null gives it back; the weapon is put away, eye height
  restored); `onKey(fn(code, e) → handled)` sees keys first (not Escape); `note(text, ms)` (the small
  notice); `parkedCars()`.
- Status bar and help screen (I): `setHelp(text|null)` feeds the help screen, `addHelp(text)` adds keys
  to it ('key: action · key: action'); `setHealth(value, max)` (null = none) drives the bar's health
  and face – cops call it and hide their hearts when it exists. *FTE bespaard* = every `sc:kill`,
  officers included. Bar font: Bahnschrift (Windows), DIN, Roboto Condensed …
- Radar: `addRadar(fn)`, fn() → `[{ x, z, kind }]` ('cop' / 'enemy' red dot, 'car' blue square), polled
  20× a second (`drawRadar`: top left, `RADAR_RANGE` tiles, up = your view; up to `RADAR_ARROWS` tiles:
  arrows at the screen's edge). The cops add standing officers and their cars.
- Double-click open ground (nothing within `OPEN_GROUND` tiles) in the normal view starts walking
  there, facing the centre of the box around all roads and buildings.

Residents: `crush(x0, z0, x1, z1)`, `killInside(x, z, r)`, `deaths`; they remember where they are
inside a building (`insideAt`).

Traffic `car.parked` is a countdown in seconds (Infinity = held for good); a car stands still while
it's set. Traffic avoids a car by its street, not its position: it queues behind cars on the same
`from>to` street (or the next one) with a larger `s`, and overtakes parked ones when it can. `place()`
recomputes `x, z, heading` from `from, to, s, lane` (lane offset `lane × 0.075` to the right). Node
ids are `"x,y"` strings. On a road-network change, cars on a street that's gone are dropped.
The drive script uses this: a car you parked in a lane is a parked traffic car at that spot.

## Core and the damage bus

`savings-city-core` sets up once what every script needs: the devtools hook (renderer, scene,
camera), borrowed three.js classes, the `/api/city` data, the traffic list, the sound output, one
`requestAnimationFrame` loop and dust puffs. Scripts look `window.scCore` up when they need it (never
at load time). Something that has to be registered at page start (a render hook, the geometry trap)
goes through `whenCore(fn)`: `window.scCoreWaiting.push(fn)` when the core isn't there yet, run as
soon as it is – so install order doesn't matter as long as all run at document-start. Hooks:
`onDraw(fn(scene, camera, draw) → handled)` – the last step of every render call, including the ones
onRender hooks make with their `render`; `onRenderer(fn(renderer))` – right when the renderer is
created, before the app configures it; `onRender(fn(scene, camera, render) → handled)` (walk mode
draws with its own camera there); `overlay` (the app's selection/hover layer); `onGeometryProto(fn)`
(BufferGeometry's prototype); `app()` (the app's helpers, found by code shape). Every script uses the
core except the bodycount, season toggle and billboard. Hooking `__THREE_DEVTOOLS__`,
`Response.prototype.json`, `Array.prototype.forEach` or the `isBufferGeometry` trap belongs in the core.

Breaking things goes through `scCore.damage(ev)`: a weapon or disaster says what happens (a blast
at a point, a push in a direction), whatever can break registers `onDamage(fn)` and decides for
itself (buildings). A new way to destroy stuff only needs to send damage events.

## Smoke and dust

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
Two more per-puff opts (20 floats per puff): `top` (tiles: the height it may climb to
before it's gone, default `SMOKE_TOP`) and `hold` (0…1: the part of its life it keeps its size
before shrinking away, default 0.5). The rocket launcher's smoke column uses `top: 6`, `hold: 0.7`.

The rocket launcher's fireball: its own `InstancedMesh` (`sc-rocket-fireball`, cap 400) of an
80-face ball with a baked per-face shade (vertex colours) and an unlit material; per instance a
colour from a temperature ramp (white-yellow → orange → red → soot). Each explosion adds 44 balls
(folded away from the hit surface's normal, braking hard, then climbing), 8 burning embers (fire
cubes + black smoke trails), a dust ring (ground hits), a column emitter (black smoke for 1.2 s,
thinning out), an `scLightBursts` entry (1.6 s) and a short CSS shake of the renderer's canvas. A
ball that burns out becomes a black smoke puff of its size. Driven by `scCore.onFrame` while
anything is alive; `window.scRockets.fire(start, d)` fires a rocket and `bang(x, y, z, n)` sets off a fireball (tests; the alien invasion calls it with the wall normal n).

Cops: setting `cops` (toggle "Politie", default on, in Stad). Off: `sc:shot` is ignored (no response,
no spawned cars), `clearAll()` removes the officers who are out, hearts hidden, `hurt()` does nothing.
`scCops.placeAt` (the test city) still places officers.

The app's own exhaust (a `Points` with `aSize`/`aAlpha` and no `aColor`, white soft points sized for
the top-down camera, only emitted in a barrel roll) is hidden and mirrored every frame as solid
puffs of the same place and size (`APP_EXHAUST`). The app's explosion points (`aColor`: fire, smoke,
debris of a crash) are left alone: they're one draw call already, and fire wants glow.

Sound gotcha: never name a local variable `out` in a script that uses the shared `out(ctx)`: `out(a)`
then throws inside a try and the sound is silently gone.

`sc:geometry-changed` must not re-read the whole city (a collapse froze the page): `buildColliders`
keeps the wall cells per geometry (`wallCells`, key: matrix, attribute ids and versions, draw range,
grid; cleared when the set of building groups changes) and `scanProps` keeps what each merged mesh
holds (`meshProps`, same key, and `noProps` for indexed meshes). To profile a freeze: Playwright + CDP
`Profiler` on `/?fps=0` (real time), rAF callbacks timed; ignore `(program)` (SwiftShader).

Performance of chunks: every flying chunk's vertices are recomputed on the CPU and uploaded each
frame, so the vertex count is the cost. The nuke keeps its whole city under ~60k vertices
(measured ~140 vertices per volume ÷ size³, ruin columns 0.8 × chunk size wide) and 1500 rubble
cubes (a 15 kt blast over the whole local city: ~1400 pieces / ~53k vertices).

Settings: `detail` (core; buildings: chunk budget × factor and minimum chunk size ÷ ∛factor;
nuke: vertex budget and rubble × factor, fixed when the bomb is prepared), `hitsToCollapse`
(buildings), `residents` (per road, respawns everyone), `carTopSpeed` (drive). Define settings at
load time through `whenCore`, read them when needed (so a change applies to what happens next).

Residents' `avoid(x, z, r, seconds)` – places to stay away from (the nuke's damage radius for
good, rubble for 2 minutes). Nobody plans a way into one, whoever is in one walks out, doors in one
aren't used. People in a panic still look before crossing, at their running pace (20 % don't:
`RECKLESS`). The nuke only hurts people and cars while its wave passes (`waving(t)`): hurting everyone in its
radius every frame makes the toll rise for good.

### Cutting buildings into chunks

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

## Shared shader hooks

`scCore.onShader(family, part)` puts a script's GLSL into the app's Lambert shaders; the core does
the wrapping once, so two scripts never wrap the same `onBeforeCompile`. Slots and the part's
fields are in the core's comment ("shared shader hooks"); parts run by `order` (textures 10,
graphics 50). Register in `whenCore`, at page start: the code must be in before the first compile.
A part added later makes the core rebuild (facade materials disposed, world materials recompiled).
- `'facade'`: the app's facade material (`onBeforeCompile` = the app's, cache key `'facade'`; found
  by `isFacade` every 10th render of the scene until found, then wrapped; `facadeMaterial()`).
  Every facade material (core's `darkFacade` clones, buildings' `facade+scPieces`) wraps that
  function, so they share the code. Compiled before it was found (Firefox): every material whose key
  starts with `facade` is disposed, releasing the program; the next draw compiles it through the
  wrapper (`shaderState().rebuilt`). Needs `vFacadeNormal` and `vNightPos`.
- `'world'`: the app's `lf()` puts one `onBeforeCompile` (the night lights, `cf()`) on
  `MeshLambertMaterial.prototype`; it is wrapped once (marker `__scWorld`; checked every 10th render:
  the app sets it again when the view is rebuilt). Its program key is the function's text, so the
  wrapper's `toString` carries a version (a late part gives new programs) and the code is the same
  for every material. Materials with an `onBeforeCompile` of their own that still call `cf()` (the
  ground `waterMask`, the billboard) are wrapped one by one (a few scans at the start, then every 120
  renders) with key `<old key>+scWorld<version>`; keys starting `facade` or `sc-` are skipped.
  Shaders without `vNightPos` (our unlit materials) are left alone.
- Shared fragment globals: `scNormalW` (world-space normal; parts that perturb it also set `normal`)
  and `scRough`. A part's `need` lists strings the shader must contain (the textures need the app's
  `facadeTexel`), else it is left out.
- `scCore.shaderState()`: `found`, `injected` (facade programs), `world`, `worldInjected`,
  `worldRecompiled`, `ownWrapped`, `rebuilt`, `parts`.

## Shader warm-up and sound

`scCore.warm(fn(K) → objects | null)`: what a script draws later; null = not ready, asked again
(30 tries). ~3 s after ready core compiles stand-ins of those (plus never-drawn meshes in the scene,
not ShaderMaterials) for screen and render targets, then draws them tiny for 20 frames under a faint
point light (shadow shaders). `scCore.compile(root, cam)` for own scenes (the gun). A "write nothing"
shadow material must be Basic: a Lambert samples the shadow map it's drawn into (WebGL feedback loop).
`scCore.audio()` is the one AudioContext (made at the first click/key); `onAudio(fn)` runs once it
exists; `noise(key, seconds, shape)` caches a noise buffer.

## Bits: small flying pieces

`scCore.bits(x, y, z, opts)` – chips, debris, sparks, leaves, blood mist. Like the smoke: one
InstancedMesh of a unit cube per look (`lit`: Lambert, cap 6000; `glow`: unlit, cap 2500, for sparks
and embers), a ring buffer (24 floats per piece, a random spin axis per slot), nothing drawn when
nothing flies. Opts: `vx, vy, vz, size` (edge), `life, delay, color, glow, g` (gravity, 3), `drag`
(0.4), `bounce` (0.3; a piece slower than 0.25 on landing rests and stops spinning), `flat` (>1: a
flake), `spin` (rad/s; 0 none), `flutter` (0…1: sways and drifts with the wind – leaves), `streak`
(stretched along its speed – sparks), `hold` (part of its life at full size, 0.8), `floor` (0.04).
`scCore.bitsStats()` → `{ lit: { live, capacity }, glow: … }`. Meshes: `userData.scBits`, `scPuff`.
- Walk mode's `spawn` sends `spark`, `leaf`, `wood`, `glass`, `debris` there (fire and flash stay
  cubes: they grow).
- Bullet impacts (walk mode `impactFx`, `scWalk.impact(type, at, d, n)`): `wall` (also the coarse
  wall grid), `car`, `ground` (a shot that ends on the ground with nothing else hit) – sparks along
  the ricochet, chips around the normal, a small dust puff. People (residents and officers –
  `other.h.cop`): `bloodMist` (`scWalk.bloodMist(at, d)`), a fine spray (× √ blood setting) plus a
  tiny red smoke puff; it leaves no stains (the residents' drops do that).
- Every `sc:blast` (not `source: 'yuletide'`): `BLAST_DEBRIS` pieces (× the knock radius ÷
  `BLAST_KNOCK_RADIUS` × 0.8, clamped 0.5…1.6; meteors × 0.35, they have their own), every 5th a glowing
  ember; trees (`tree`/`itree`, not down/gone) within knock × `LEAF_REACH` shed leaves from their
  crown spheres (`parts` with `c, r`), up to `LEAF_MAX`, blown away from the blast, a twig now and then.
- The black hole's disk is on the GPU: `DISK_BITS` (2400) per hole, one InstancedMesh per hole slot
  (made once, `visible` while in use). Per particle its constants go once into its instance matrix
  (column 0: orbit radius, phase, 1/r^1.5, height; column 1: length, thickness; columns 2–3 identity,
  so the normal chunks don't divide by zero). The vertex shader replaces `#include <project_vertex>`:
  orbit angle = phase + `scBhSpin` (CPU: += dt·2.6·(1 + 3·collapse)) / r^1.5, a spiral ripple,
  the streak along its orbit, the disk basis (`scBhB`, column-major Float32Array – a mat3 uniform
  takes a plain array), then lensing in view space: a point behind the centre (−z) is pushed
  out across the line of sight to θ' = (θ + √(θ² + 4E²)) / 2, E = `DISK_LENS` × r; and Doppler
  (`vColor` × 1 + 0.7·dot(orbit direction, towards the camera)). The material chains the core's
  unlit `onBeforeCompile` and has its own cache key (`sc-blackhole-disk|…`; the core's shader hook skips `sc-` keys).
