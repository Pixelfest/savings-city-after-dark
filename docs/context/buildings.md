# Solid buildings: chunks, craters, collapse; the nuke; fire; walk mode's sky

## Solid buildings (savings-city-buildings: rocket launcher, monster, nuke)

`window.scBuildings`: `list()` (standing buildings `{ id, grp, mesh, boxes, x0, x1, z0, z1, top, cx, cz }`),
`at(p, slack)`, `near(x, z, r)`, `alive(bd)`, `isSolid(id)`, `isDown(id)`, `state(id)` (hits, chunks,
standing, `model`, `collapsing`), `prepare(bd)` (cut in the background), `expect(p)`, `crater(bd, p, n, r)`,
`hit(bd, p, n, opts)` (a crater that counts; down after 7), `collapse(bd, { at, out })` (from an
impact) or `collapse(bd, { at, push, force, spread })` (pushed over), `blastWave(cx, cz, front, fn)`,
`claim(id)`, `ray(o, d, maxT)`, `covers(id)`, `well(…)`, `shellModel()`; low level: `geometry`
(`readMasses`, `boxPoly`, `shatter`, `pieceTriangles`, `newell`, `bounds`, `shellPlates`, `concreteOf`),
`chunkSet(pieces, material, opts)`, `launch(set, chunk, v, delay, spin, slide)`. Chunk meshes carry
`userData.scSolid` (the nuke skips them in its own sweep).

### Cutting

- Chunk size per building = max(0.2, ∛(7.7 × volume / 800)): `shatter` makes about 7.7 × volume /
  size³ pieces, so ~800 at most (× the `detail` factor). `hit` / `crater` / `collapse` that arrive
  before the cut is back are queued (`st.pending`). `collapse` marks the building down at once and
  tells residents to avoid the rubble.
- The cutting (`shatter`/`split`/`pieceTriangles`, packing) runs in a **Web Worker** made from a Blob
  of the script's own `cutterCore` function source: that function must stay self-contained, and the
  page's constants travel with each message. The page only receives transferred typed arrays
  (`pack()`: pos, nor, n0, col, uv, orig, meta = 14 floats per piece, `kind`) and makes the mesh
  (`packedSet`). No worker (CSP, error, no answer in 4 s) → the same `cutterCore` runs on the page in
  8 ms slices. Jobs have a priority (`aim` < `fire`; a waiting hit moves its building up); a
  building's cut runs before its refinements, and a hit waits only for the cut, never a refinement
  (a late refinement drops the pieces of chunks that already flew).
- **Refining** (`expect(p)`, the rocket launcher when it fires): still chunks within 1.4 crater radii
  of the aim point, ≤ 0.9 radii deep along the shot, nearest first, at most 200 × detail pieces, are
  cut again at 0.1 (÷ ∛detail) into an extra chunk set (`st.sets`; everything loops over all sets);
  the coarse chunk is marked `gone` the same frame. A spot is refined once. A crater with few pieces
  left moves its centre inwards (rockets at the same spot dig deeper; in a hollow building only
  through an empty hole).
- Hidden chunk sets are drawn with draw range 0 (not `visible = false`), so their buffers upload
  before the first hit. Walls carry their texture mapping as numbers (`ua, sa, du, va, ya, dv`).
- Swap: the original triangles are collapsed to a point in the city block meshes (`removeIn`: centre
  inside the footprint + 0.08, roof rims stick out); chunks land on their largest face.

### The shell model (setting `buildingModel`, "Gebouwen bij vernielen")

0 *Massief*, 1 *Vloeren en muren*; read in `prepare`, so a building keeps the model it was cut with.
`shellPlates(b, m, r, ya, yb, k, out, whole)` (shared with the nuke): every box as
`round(height / 0.22)` storeys (the app's floor height `Jp` = 0.22; tiers start at 0.03): four outer walls
`SHELL_WALL` thick from floor to a slab `SHELL_SLAB` thick over the whole footprint (the top slab is
the roof), plus a concrete core in footprints ≥ `SHELL_CORE`; `k` storeys to a plate, `whole` = walls
and core as one uncut plate. Every plate is shattered on its own (`shatter` never cuts the
thickness). Inside faces `{ inner: 'floor' | 'ceil' | 'wall' }` take `box.inner[…]`; fractures are
concrete. `kind`: 0 solid, 1 wall, 2 slab, 3 core (refined pieces keep it). Piece count ≈ 2.8 × plate
area ÷ size² (`SHELL_PIECES_PER_AREA`), so `chunkSizeFor(bd, shell)` keeps the solid model's budget.
A collapse leaves walls and core standing to a jagged height (`stumpOf`, up to `SHELL_STUMP`).

- **Inside colours** (`insides(b)`, per building from a hash): plaster 0.78–0.9, ceiling
  `[0.88, 0.83, 0.91]` – pink on purpose: the app's HemisphereLight lights down-facing faces with its
  grey-green ground colour `#c9d6c0` – and floors of wood, concrete or tiles. Broken concrete (both models, the
  nuke too) is `wall × 0.1 + [0.5, 0.49, 0.47]`.
- **Rubble heaps** (sets with `piles`): a global grid of `PILE_CELL` cells. A landed piece that's flat
  and slow, or at rest, adds its thinnest side × `PILE_BULK` to the cells under the middle 60 % of its
  footprint. Landing height = `GROUND + heap(h)`, `heap(h) = PILE_MAX × (1 − e^(−h / PILE_MAX))`:
  stamping tops (not thickness) or landing on the highest top grows heaps taller than the building.
  A piece already more than 0.02 under the surface stays put (it's in the heap); `launch` (and a
  well's pull) unstamps, and pieces stamped above a lowered heap drop. Shell collapses give way from
  the top: a storey `dy` below the impact starts at 0.12 + √(dy ÷ 3) s, when the rubble reaches it.

### Collapse that spreads (both models)

- **Support graph** (`graphOf`): pieces are nodes (AABBs touching within 0.012); `holdCosts` runs Dijkstra from
  the pieces on the ground over the still ones (horizontal distance between middles; on top: minus
  `SUPPORT_SLACK`, since storeys are cut separately and don't line up; hanging under: dh + 2 × drop).
  Baselines `c0` (cost) and `L0` (load) come from the intact building (`baseline`, posted by the first
  `crater` before anything flies, `st.damaged`); refined pieces inherit them.
- **Waves:** `settle()` after every crater starts waves (`stepCollapses`, every `WAVE_DT`, at most
  `WAVE_MAX`; stops after three quiet waves; `poke()` restarts it when rubble lands on the building).
  Loads (`loadsOf`): own weight (`weightOf`) + pieces resting on it (`carried`) + landing impact (`IMPACT`), passed top down
  (by height, then furthest from support) to touching pieces under them (1 ÷ (1 + 8·dh)) and 0.25
  sideways towards support. Route by geometry, not by `holdCosts`' order (a hole reshuffles that
  order: overloads of 5×). A piece fails at `cost > c0 + SUPPORT_SPAN` or when its overload
  (load ÷ max(L0, 3 × weight)) **averaged with its still neighbours** exceeds `STRENGTH[setting]` ×
  (1 ± `STRENGTH_SPREAD`) – judged alone, one hot piece starts a runaway every time.
- The graph and waves run in the cutter (`wave` { still, extra, … } → { blocks: [{ gids, hinge }] }):
  on the page they stutter at high detail. The cutter keeps every piece by gid (`bld.all`; the page's
  `indexGids` sets `fr.gid` / `st.byGid`); `requestWave` sends one at a time per building, `applyWave`
  maps back, `fallGroup` drops or blocks. Without a worker the same code answers on the page.
- **Blocks** (`fallBlocks`): failing groups of 3+ pieces fall as one (`fr.block`). Off its contact
  with still pieces it hinges around it (`HINGE_ACC`, free after `HINGE_RELEASE`), else falls straight
  with a slow turn; `breakBlock` on landing. A falling piece lands on the highest still piece under
  it (`landOn`: `fr.floorY`, `fr.holder`; the holder's `carried` drops it when the holder goes) and
  isn't stamped into the heap.
- `ray(o, d, maxT)` → `{ t, n, id }`: Möller–Trumbore against still chunks (AABB first). Walk mode's
  `rayBuildings` skips `covers(id)` buildings' groups and asks `ray`, so shots go through holes.

### Moving pieces cheaply

- Only awake pieces are stepped: `launch` puts a piece on `set.awake` (`fr.awake`); `stepSets`
  drops what came to rest, was swallowed or is gone.
- **The GPU moves the pieces** (`gpuPieces`, `GPU_PIECES`): a set's positions and normals never
  change after it's made (still pieces and `ray()` use them). Per piece a 3×4 transform in a float
  texture (3 RGBA32F texels, `PIECE_ROW` a row; t = pivot + off − L·pivot, so identity = where it was
  cut); every vertex has `aPiece`. L = stretch · R · scale (the black hole's spaghetti). The core lends
  no DataTexture: use the facade map's `Texture` class with `isDataTexture`, `image: {data, width,
  height}`, RGBA, Float, Nearest, no mipmaps, no flipY. `pieceMat(m, set)` clones the material, runs
  its `onBeforeCompile` (the app's facade and night code follow `transformed` / `objectNormal`), then
  inserts the transform; cache key `facade+scPieces`. Lights out: `darkFacade(set.base)` → `pieceMat`
  again. Shadows: `onBeforeShadow` clones three's `MeshDepthMaterial` with the same transform into
  `customDepthMaterial`, or the shadow stays where the piece was cut. `writePiece` writes 12 numbers
  and bounds from `fr.hull`; `upload` sets `tex.needsUpdate`.
- Without the GPU path: `upload()` sends only moved pieces' vertices, runs closer than `UPLOAD_GAP`
  merged, at most `MAX_UPLOAD_RUNS` (three.js makes one `bufferSubData` per range).
- `attribute.addUpdateRange(...)` + `needsUpdate`, **never `clearUpdateRanges()` before adding** (a
  frame not rendered in between loses earlier changes).

## The nuke

- Blast: `BLAST_SPEED` 22, speed cap 60, scatter ±15°, force `(1 − d/edge)^0.4`, mostly sideways;
  chunks `launch(…, slide = true)`: they keep 70 % of their speed on landing and slide.
- **More than one bomb:** everything one bomb works out and moves is made by `makeBlast(target,
  tons)` → `{ prepareInBackground, ready, detonate, cancel, sets, summary }`. One countdown at a time
  (`pending`); stopping it calls `cancel()` (nothing changed yet). A later bomb breaks the meshes
  again and, at its flash, gathers earlier bombs' chunks within reach; as its front passes, whatever
  is above `keepHeight(d)` flies again (`advanceOld`). Rockets'/monster's buildings are thrown only
  once (`blastWave` skips `waved`). The light boosts add up (`setLightBoost`), the strongest shake
  wins (`setShake`). A car wrecked once is `car.scNuked`: no second `sc:car-exploded` / `sc:kill`.
  `window.scNuke` = `{ blasts(), counting, picking, fire(x, z, tons) }` (`fire`: no popup or
  countdown, for tests).
- **No floating roof rims:** the app's roof details are a separate non-facade mesh, broken at
  `keepHeight(d)`, which far out is higher than the walls' ruin. Every planned box has `ruinAt(x, z)`
  and `ruinUnder(x, z)` caps the keep height of anything over a box (footprint + 0.1).
- **Shell model:** `planShell` gives each box one break height (`shellKeep`, smooth jagged line
  `RUIN_JAGGED`): storeys below are the ruin (`whole`, uncut, a separate still set, outside the
  budget), storeys the line crosses are cut, everything above flies. A hollow building has at least
  one piece per plate: when plates exceed `SHELL_PLATE_SHARE` of the budget (`MAX_CHUNK_VERTICES` ÷
  36), `k` rises to `SHELL_MAX_GROUP` and the chunk size is found by bisection.
- Vertex budget: every flying chunk's vertices cost; the city stays under ~60k vertices (ruin columns
  0.8 × chunk size wide) and 1500 rubble cubes.
- **Mushroom cloud:** `CLOUD_PER_KT` 50, minimum 2.4, `CLOUD_MAX` 170. The app's orthographic camera
  sits ~150 from its target with near 1, so the top gets clipped from about H 210. After
  `CLOUD_LINGER` the cloud lifts out of view on purpose. The cap's 'top' puffs drift from the centre to
  the ring and start again, so the cap keeps moving after the cloud stops growing.

## Craters (core `craters`, made by the nuke)

- `scCore.craters`: `add({ x, z, r, depth })`, `heightAt(x, z)` (below 0 in the bowl, above it on
  the rim, 0 elsewhere), `slopeAt`, `at(x, z, margin)` (the crater whose hole it is in), `cut(material)`,
  `fall(mesh, …)`, `list()`, `fallers()`. Bowl `1 − u^2.5` (u = distance ÷ r), rim crest at `CRATER_CREST`, gone at
  `CRATER_LIP` radii. Everything that puts things on the ground reads `heightAt`: buildings'
  `groundOf(fr)` (pieces also slide down a slope > 0.2), the nuke's rubble cubes, residents'
  `groundAt` (in a hole nothing else counts), walk mode's `sink` (eye height above the bowl; every
  "where am I" uses `eye + sink`), drive (`FALL_G` over the edge, `SLOPE_G` on the sides).
- **The hole:** the world shader part `crater-hole` discards fragments inside up to `CRATER_MAX`
  circles (`vNightPos` = world position) on materials whose `__scHoleOn.value` is 1: the app's two
  4000-tile planes (found each second) and what `cut()` gets (the nuke's scorch disc). The value is an
  object kept on the material, because three.js doesn't run `onBeforeCompile` again for a program
  it already has: a uniform's value set at compile time can't be changed by recompiling.
- **What's in the hole:** the app's instanced meshes in its layers (roads, sidewalks, trees; not
  car batches, and not what the app rewrites every frame) lose their instances there; street lamps
  fall (`lampsOut`). Merged meshes are the nuke's: triangles centred in the hole vanish, corners of
  bigger ones (lots) sink under the bowl (`bury`). The bowl mesh has `userData.scTerrain` (the nuke
  leaves it alone).
- **Cars:** a traffic car whose centre is in a hole is taken (cryo's way: own mesh from its batch,
  proxy shrunk, the traffic car parked off the map), rolls on its wheels down the side and lies at
  the bottom (`stepFaller`); a hard landing kills its occupants (`sc:kill` cause `fall`). Cars the nuke
  vaporised carry `car.scVaporized` and are never taken. Cops' own cars and the services' vehicles
  are handed over with `fall(mesh, { x, y, z, h, v, hard })` the moment they are in a hole: the
  script drops them from its own lists (cops: `scFallen`, a traffic police car the core took is no
  unit any more) and `hard(x, z)` kills whoever is still inside.
- Officers stand on `feetY(cop)`: the street, or the crater's side; a crater opening under them
  drops them (`FALL_G`), landing faster than `FALL_KILL` kills (`sc:kill` cause `fall`).
- `sc:ground-changed`: buildings drops every still or resting piece within its r, every bomb its
  resting rubble cubes; residents make the crater a zone to stay out of for good, and lying figures
  fall onto the slope (`dropIntoCrater`).
- The nuke: radius `CRATER_PER_KT` × ∛kt, depth `CRATER_DEPTH` × r, none under `CRATER_MIN`; made
  at the flash, after the swap to solid pieces.

## Fire on people and cars

- `ignite(i, fromX, fromZ)` → `p.burn = { phase: 'run' | 'writhe', t, run, from }`: run 1–5 s away from
  `from` (screaming, never into a building), then writhe (`p.lie` tips the figure, shaking; `step()`
  returns early). Burning is fatal: after `BURN_WRITHE` they die where they lie (`down`, `sc:kill` cause
  `fire`); the body burns `BURN_CORPSE` and chars (`char()` lerps instance colours to `CHAR_COLOR`;
  `p.charred` can't catch fire again; `dress()` gives a reused slot fresh colours). Officers get their
  own material clone tinted to `CHAR_COLOR`. Residents' figure material sets `SNOW_COVER` `-0.50`.
- Flames: one InstancedMesh of unlit blocks (3 per person), plus the core's grey smoke.
- `blast(…, fireFrom)`: from the gib radius to 0.25 tiles further, half the people catch fire instead
  of being knocked down (walk mode's car explosions, `blastResidents`, cops' car explosions).
- Officers burn like residents (`scCops.ignite(i, fx, fz)`, `officers()[i].burning`; walk mode's fire
  cubes, at most 4) from the flamethrower, the blast fire band and touching burning people; a burning
  officer sets residents alight (`igniteAround`).
- `scWalk.igniteCar(car)`: the car stops, its driver runs out burning (`addRunner`), 4–7 s of flames,
  then `explode()` (abandoned: no occupant deaths); `carBurning(car)`. The flamethrower ignites a car
  after 0.5 s in its cone. Plugin weapons with `auto: true` fire every `interval` while held.

## Blood amount

Core setting `blood` (1…5) → `scCore.blood()` = 1, 2, 4, 8, 16: residents multiply drops by it and
keep up to 4× as many (`MAX_BLOOD_DROPS × min(4, blood)`); a stain's matrix is written once when it
lands. `scResidents.spatter(x, y, z, dx, dz, n, speed, up)` and `screamAt(x, z, voice, short)` are for
the cops (their blood goes into the residents' drops).

## Cops' aim

`ACCURACY` 0.32, min 0.07, × a per-officer `steady` (0.6–1.15), × 0.6…1 over the first 3 shots; misses
0.05–0.3 tiles wide.

## Walk mode: props, sky, sun, height

- Props: indexed meshes holding a prop colour are flattened once before props are cut out (the
  highways' tall lamps). Road lamps (`view.lampPosts`, instance i = `view.lamps[i]`) are props
  (`prop.inst`); a lamp that lands calls `scCore.lampsOut` for itself.
- **Sky dome** (`SKY_DOME`): vertex colours (rings + ~420 stars, radius 300, drawn first, centred on
  the camera), recoloured 20× a second from the sun's altitude; scene background and walk fog follow
  the horizon colour. Palette hex → linear. The core's `Attr` copies the array you give it: write into
  `attr.array`. `scWalk.skyAltitude(deg)` forces the altitude (null: real).
- The app's `sunDirection` (`fv()`) uses `max(0, altitude)` (the sun sits on the horizon all night): the sky
  takes the altitude from the app's clock (`view.clock()`, the app's solar formula `L_` at a generic place
  in the middle of the Netherlands), and the light is placed along `view.sunDirection` around you.
- **Sun disc** (`SUN_DISC`, `SUN_SIZE`, `SUN_GLOW`): a disc and an additive glow (`sc-walk-sun`,
  `toneMapped: false`, no fog) at 0.97 × `SKY_RADIUS`, placed every frame in `followView`.
  `sunDir(forLight)` is the one direction for disc and light (the light stays ≥ 0°). Colour = the
  app's light colour scaled to max 1, fading near the horizon.
- **Unlit material:** `classes().Basic` is never missing: without a `MeshBasicMaterial` in the scene
  (a summer day) the core gives `UnlitMaterial`, a Lambert subclass. `flatMat(K, params)` falls back to
  a Lambert whose fragment sets `outgoingLight = diffuseColor.rgb`.
- **Height:** R/F up to `MAX_EYE` at `(0.4 + CLIMB_RATE × eye)` tiles/s; above `maxTop` or top-down no
  collision. `fitDepth()` scales near (`eye × 0.02`, 0.01…0.5: with 0.01 roads flicker away from
  ~100 m), `far`, the fog and the shadow area (`SHADOW_RANGE × max(1, eye/4)`, restored on leave).
  **Top-down (V):** `pitch` −90°, the mouse only turns yaw, height ≥ `TOP_DOWN_HEIGHT`;
  `scWalk.topDown`, `scWalk.height` for tests.

## Residents and highways

Nobody walks on highways (their asphalt covers the sidewalk line), on a road touching a highway
junction, or through a door onto either: `buildNetwork()` leaves those roads out. `highwayKeys()`
reads the drawn road boxes (0.48 wide = highway); `frame` rebuilds the network when that set changes.

## Car tyres

Route 2 (repairing car models built without the fix, a scene walk) stops for good once route 1 has
fixed a tyre, else runs every 10 s.
