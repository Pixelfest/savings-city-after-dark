# Public buildings, chains and exploding pumps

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

### Parks (landmarks 1.5, walk mode 1.49, residents 2.11, auto layout 3.1)

- **Counts:** `park` (2 × 2, pond + bandstand, now with bushes) and `garden` (*Parkje*, 2 × 1: a gravel
  path, bushes, three trees, a bench, a lamp) each `max(1, round(n / 20))` – a park per ten buildings –
  besides the 1 × 1 `square`s (n / 10). Local city (93 projects): 5 + 5 parks, 9 squares placed.
- **City park** (`citypark`, *Stadspark*, `CITY_PARK`, not in `DEFS`): only with the auto layout, on
  `scAutoLayout.park` exactly (planned first; its tiles are `taken`, no GAP ring – the others may stand
  beside it; the id has the size). `cityPark(b)`: a hedge of bushes on the lot's edge (open at the
  paths), a loop path 0.3 inside it, a cross path and a front-to-back path, the fountain on a round
  square at 30 % of the width, a wobbly oval pond (`POND` / `BANK`, not the fountain's colours) at 70 %
  that the cross path crosses on an arched bridge (`b.bridge`), benches and lamps along the paths,
  trees (`b.trees`, 0.7 per tile², ≥ 0.38 apart) and bushes (1.2 per tile²) where `clear()` allows.
  Local city: 6 × 5 tiles, 17 trees, 115 bushes, 13 benches, 9 lamps, 1 fountain, 1 bridge.
- **Nothing in a park is a mass.** Everything that should break is drawn in the shape and colours
  walk mode's `scanProps` recognises: trees (`b.tree`), benches (`b.bench`), lamps (`b.lamp`, the
  app's square lamp), the fountain (stone `#cfc6b6` + water `#69c3e6`, < 1 across) and, new in walk
  mode 1.49, bushes (`BUSHES` `#4e8a3e` / `#5f9a45`, `b.bush`: two squashed balls) and the bridge
  (`DECK` `#b0814f`, `RAIL` `#7a5634`). Bushes and bridges are grouped by touching triangles
  (`clusterTouch`), so keep bushes apart (`b.bush` refuses one within 0.2 of a tree – it would count
  as crown – or touching another bush). The small park's pond is found as a fountain (always was).
- **Walks:** `b.walk(pts, n, loop)` (lot coordinates; `[x, z, y]` points for the bridge's deck) →
  `scLandmarks.walks()` = `{ id: <landmark id>#i, pts (world), loop, n }`. A walk with a point on a
  bridge that broke (`sc:prop-broken` kind `bridge`) is left out.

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

### Sites, spots and vehicles for the services script (landmarks 1.6, services 1.0)

- `scLandmarks.sites()` – per standing building: `{ id, kind, f, w, d, world(x, z), entrance, spots, rect }`.
  `world` maps lot coordinates to world `[x, z]` (z = 0 is the road line in front; the sidewalk is
  at z ≈ 0.205). `entrance` (lot coordinates) is the front wall of the ground-floor `solid` nearest
  the middle of the front (solids ≥ 0.15 × 0.15 and > 0.12 high: not posts or pylons); null for
  parks and statues.
- `b.spot(kind, x, z, { dir })` records where a vehicle stops: `{ kind, x, z, h (world heading,
  default nose to the road), lx, lz }`. `parking()` makes the bays it leaves empty `bay` spots;
  petrol stations get two `pump` spots (dir along the islands) **instead of** the baked car; the
  hospital, fire station and police station get `ambulance` / `firetruck` / `police` spots instead of
  their baked vehicle – only when `window.scServices` exists at build time (the services script sets it
  at load), so without that script they look as before.
- `scLandmarks.vehicle(kind, colour)` – the boxes of the app's models: sedan, sport, taxi, police
  (`appCar`), hearse (`appHearse`, a stretched black car), van, ambulance, firetruck, garbage, tanker
  (`appVan` + extras; `appFiretruck`, `appAmbulance`, `appGarbage`, `appTanker`).

## The services script (savings-city-services 1.0)

- Own road graph from `scCore.onCity` (`buildRoads`, as the cops), BFS `path`, `ring(n, lo, hi)`.
  Lane points (`lanePts`): `LANE` right of the line on straights, the corner point at turns.
  `roadPts(A, B, F, C, D, T)`: from point F on edge A→B to T on edge C→D. `edgeAt` finds a lot's
  front edge with the lot on the right of the way in.
- Vehicles: one Mesh each (boxes merged, vertex colours, the core's Lambert), flashing roof lights for
  ambulance / fire engine / police. A vehicle runs `tasks` (`drive` legs, `wait`, `until`, `call`); a
  leg is points, forwards or reversing (`rev`), braking for its end. Never drives through anything:
  brakes for the app's traffic, our vehicles and you (walking) in its lane, and for cars crossing in
  front at a junction (two of ours: the younger waits). Behind something parked (`PASS_AFTER` s) or a
  car that hasn't moved for `PASS_STALL` s it pulls out (`v.off`, the path point is `v.px/pz`) when the
  other lane is free for `PASS_LOOK`, and back in once past. `holdTraffic` makes the app's cars wait
  (`parked` 0.3 s) behind ours, also one turning in close by.
- Visitors: a car from `SPAWN_ROADS` road tiles away (out of sight when walking) to a free `pump` or
  `bay` (`taken` by spot key), the driver walks in (`visit`), comes back after `PUMP_STAY` /
  `SHOP_STAY`, the car backs out of a bay (or drives on past the pumps) and drives away. A driver who
  never comes back (`visiting` lost) leaves the car standing. Walkers: someone from the sidewalk walks
  in (`visitNear`) or someone comes out (`visit … 'walk'`), `WALKERS` at once.
- Stations: a vehicle per `ambulance` / `firetruck` / `police` spot (`syncStations`; police only with
  the `cops` setting on), out on a patrol every `PATROL_GAP` s. `dispatch` sends the one at home, else
  `fromAfar` makes one out of sight that's gone after. `collectRun(group, hearse)`: `casualties()` polled each second. The wounded: an
  ambulance `CALL_DELAY` s after first seen, grouped within `GROUP`, at most `AMBULANCES` out, siren on
  there and back. The dead: no ambulance; a hearse (always from afar, `HEARSE_SPEED`, no siren, at
  most `HEARSES`) `HEARSE_DELAY` s after the first body, taking the others lying within `GROUP`. Both
  stop in the lane next to them (`legsTo`, `nearestEdge`) and `collect` whoever is still within 0.6. Fire: `sc:car-exploded` / `sc:pump-exploded` → after 4–8 s a fire engine,
  `FIRE_ENGINES` at most, sprays water (core bits) for `FIRE_STAY` s. One refuse lorry (`GARBAGE`)
  drives 2–5 road tiles at a time and stops.
- Sirens: two tones per voice (oscillator → lowpass → `scCore.out`), the nearest `SIREN_VOICES`.
- Shootable (`scWalk.addTarget`, a box per vehicle: `sizeOf`), `damage(v, n)` as walk mode's cars:
  `CAR_HITS` → dead (tasks cleared, crew runs: `addRunner`), `CAR_EXPLOSIVE` / `CAR_EXPLODE_CHANCE`.
  `ignite(v)` (the flamethrower through `scServices.ignite(id)`, or dead in a blast): stops, crew runs
  burning, flames and smoke (`stepBurn`), explodes after `CAR_FIRE_FUSE` s; `explode` uses
  `scRockets.bang` when there, residents' `gibAround` / `blast`, `sc:blast` / `sc:car-exploded` /
  `sc:kill` (crew inside), a dark material and black smoke. An `sc:blast` within r = max(0.35, knock × 0.4)
  blows them up; within r + `CAR_BLAST_NEAR` it's `CAR_BLAST_HITS` bullets (dead by then: `ignite`).
- `window.scServices` = `{ vehicles, sites, call, hearse, fire, ignite, burning, visitor, walker, shoot(id, n), stats }`.
- Test city: `scLandmarks.only(['petrol', 'firestation'])` fits (two petrol stations and a fire
  station); the hospital doesn't, so ambulances come from afar there.
