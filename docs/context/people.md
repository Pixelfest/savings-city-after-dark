# People and blood: residents, the handover, wounds and stains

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
  jumps, against 0 and 2 now. `topUp` only appends (residents 2.13: at most `TOPUP_MS` 3 ms per call, the rest at the next; a collapse's refill took ~190 ms in one frame): `newPerson()`, `put()`, then `state 'inside'`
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

- **Strollers (residents 2.11).** Every 2 s `syncStrolls()` reads `scLandmarks.walks()` and keeps
  each walk's `n` people on it: figures of ours (`newOwnAt`, `keep = true`, `p.stroll = { id, route,
  s, dir, pause, y }`) walked by `strollStep` at `STROLL_PACE` × their speed, a loop or there and back,
  standing still now and then. They skip `ensurePlaced` (no road network) and are drawn at
  `p.stroll.y` on a bridge. A panic, `away`, fire or zone calls `leaveStroll(p, 3)`: from then on a
  runner (gone when calm). Lost strollers come back after `STROLL_REFILL` s (not while a zone lasts for
  good); a walk that's gone sends its people off running. `p.dir` is set (`steer` needs it).

- **Three shots (residents 2.12).** `knockDown(id, d)` with no cause or `'shot'` goes to `shoot()`:
  `p.shots` counts bullets, `SHOTS_TO_KILL` (3) kills (a head shot through `behead` still kills at
  once; every other cause knocks down at once). Shots before that: a wound, a spray of drops without a
  pool (`bleed(…, pool = false)`), a scream, a panic run of `HURT_PANIC` s away from the shot; then
  `p.hurt` (and `keep`) makes them stand still (`step`) for up to `HURT_WAIT` s. Hurt people never
  dive into a door. Event `sc:hurt { x, z, id }`.
- **For the ambulance:** `casualties()` → `[{ id, x, z, dead, since }]` (hurt and standing still – not
  while they still run –, or down and not taken; the ambulance (wounded) or hearse (dead) only takes who is within 0.6 of it); `collect(id)` takes them away (`p.collected`, state `gone`; the pool and stains stay).
- **Visitors (residents 2.12, services 1.0).** `visit(pts, then, wait)` → id: a new figure of ours
  walks the world points; `then` `'gone'` (into a building or car: gone at the last point) or
  `'walk'` (placed on the road network, `keep` for `VISIT_WALK` s via `p.walkOn`, then a calm runner:
  gone). `visitNear(x, z, r, pts, then)` takes a calm walker within r instead. `visiting(id)` →
  `'walking'` / `'done'` / `'lost'` (a panic, fire or shot ended the visit: from then on a runner).
  Visitors skip `ensurePlaced` and `steer`.

Test hooks: `scResidents.freeze(x, z)` (returns the id) and the skinner harness (`local/harness.js`).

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

Residents 2.13 – `nearestEdge` searches `net.edgeCells` (walking edges per tile) ring by ring, ties to the
lower edge index (the same answer as the old scan of every edge, ~100× faster; a collapse panics hundreds).
