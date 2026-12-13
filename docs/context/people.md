# People and blood: residents, the handover, wounds and stains

## People: the app's pedestrians and the handover

The app has its own pedestrians (`view.pedestrians`, class `rb`): one list (`list`, a person per
entry: `x, z, h, state` = `walk` / `enter` / `exit` / `inside`, `speed, dir, a, b, s, side, path,
parent, child, k` for a child) and four instanced meshes (`legs, torsos, heads, hairs`, colours per
index, `bald` per index). It walks the roads (its own network: `eb()`), crosses at junctions, goes
through doors and has children. `share` (0…1, the app's `crowd` setting) × the road and path length
gives the crowd, capped at 4000 (`iy`); `populate()` makes it; `density` is its setter. Its draw
(`draw(i, person)`) writes the matrices.

`savings-city-residents` uses that population and adds what happens to it:

- **Handover.** Anything that acts on someone (a shot, an explosion, a fire, a car, a panic, a
  building coming down, a place to stay away from) calls `ownOf(p)`: the person leaves the app's list
  (`removeNative`: the last one takes the index, its colours and bald flag with it, its matrix is
  rewritten) and gets a slot of ours (`own`, residents' own four meshes, colours copied from the app's
  index). `adopt` also detaches a child from its parent (and a parent from its child, which walks on).
- **Runners.** A panicking (or burning) person leaves the road network: `runStep` runs them in one
  direction (`p.run`, away from `fleeFrom` + their own `p.runSpread`; a new alarm re-aims only when
  the danger's bearing differs by more than 1 rad, so shot after shot doesn't make them zigzag),
  sliding along walls (`wallAt`: `scBuildings.list()` boxes above the base slab, walk mode's tree
  trunks, `city.water` tiles off the bridges, cars standing still, `scMountains` hills) and turning
  round only at a dead end. Without the buildings script they run through buildings. A runner never enters a
  door: only calm walkers do (`ENTER_CHANCE`). A zone-escaping (`walkAway`) or kept person walks on
  *our* copy of the road network (`ensurePlaced`; `step`, `place`); `place` brings someone off the
  sidewalk back onto it at walking pace at most, never faster. Calm again (no `panic`, `away`,
  `burn`, `frozen`, `keep`) and not inside: removed (`temp`, state `gone`), and `topUp(P)` fills the
  app's list up again (every 0.5 s to `crowdTarget`, the list length after the app's last
  `populate()`; `scResidents.shrinkCrowd(n)` lowers it for good, so the snap's dusted aren't
  replaced). No top-up while a zone that lasts for good exists (the nuke's ground zero).
- **Ground height.** On the sidewalk a figure stands at `SIDEWALK_HEIGHT`; off it (a runner, a body
  where a run ended) at `p.gy` = `groundAt(x, z)`: asphalt, the sidewalk band (≤ 0.25 from a road
  line), a building's lot (`LOT_MARGIN` round its masses: `LOT_HEIGHT`), hills, else the bare
  ground at 0. Everything person-relative uses `baseY(p)`: the draw, `hit()`, wounds, `behead`,
  `gib`, bleeding, flames. A new person-relative height must too, or shots miss the figure.
- **The app's `startExit` is wrapped** (`hookCrowd`): the app leaves someone coming out of a door
  at the spot where they went in for a frame, and their child (`follow`, fresh while the parent is
  inside) snaps there and then glides to the far door at 10/s – people flying across the city. The
  wrapper puts them at the door at once and marks the child fresh. Our own `startExit` does the same.
- **Top-ups only append; they never call the app's `populate()`.** `populate()` rebuilds the list and
  moves people around, and colours belong to the *index*: everyone whose index changed swaps colours.
  `topUp` (at most `TOPUP_MS` per call, the rest next time): `newPerson()`, `put()`, `state 'inside'`
  with a `timer` of `TOPUP_EXIT` so they walk out of a door, a child at `TOPUP_CHILD`.
  `P.scNoTopUp` turns it off. `populate()` is only called for a density change.
- **Ids.** Every person has `scId`. `hit()` returns `index: id`; `knockDown`, `skin`, `gib`, `behead`,
  `ignite`, `unfreeze` take the id or the person object; `find()` follows a person who was handed
  over. Never hold an index into `res.people`.
- **Density.** The 'residents' setting (default 2 = the app's own crowd, shown as 1×; 0.25…4×) is a
  multiplier on the app's base share (`applyDensity`). The app's `density` setter is replaced by one
  that keeps the base (`scBase`), so the app's own `crowd` setting still works.
- **Cars** only hit the app's people when fast (`hitByCar`: a calm person never walks in front of a
  car, so only a car speeding up or with a siren hits them).
- **Own slots:** `MAX_OWN` = 4000; when full, the oldest lying figure is dropped (`freeSlot`) – only
  for someone who dies: taking in a runner passes `evict = false` (`ownOf(p, false)`) and leaves them
  to the app, so runners never make bodies disappear.
- **Strollers.** Every 2 s `syncStrolls()` keeps each of `scLandmarks.walks()`'s `n` people on it:
  figures of ours (`newOwnAt`, `keep`, `p.stroll = { id, route, s, dir, pause, y }`) walked by
  `strollStep`, drawn at `p.stroll.y` on a bridge, skipping `ensurePlaced`. A panic, `away`, fire or
  zone calls `leaveStroll(p, 3)` (a runner from then on). Lost strollers come back after
  `STROLL_REFILL` s; a walk that's gone sends its people off running. `p.dir` must be set (`steer`).
- **Three shots.** `knockDown(id, d)` with no cause or `'shot'` goes to `shoot()`: `p.shots` counts,
  `SHOTS_TO_KILL` kills (a head shot through `behead` kills at once; other causes knock down at once).
  Before that: a wound, drops without a pool (`bleed(…, pool = false)`), a scream, a panic run of
  `HURT_PANIC` s, then `p.hurt` (and `keep`) walks back to the sidewalk at walking pace (the
  ambulance stops at the road) and stands still there up to `HURT_WAIT` s.
  Event `sc:hurt { x, z, id }`.
- **For the ambulance:** `casualties()` → `[{ id, x, z, dead, since }]` (hurt and standing still, or
  down and not taken); a vehicle only takes who is within 0.6 of it. `collect(id)` takes them away
  (`p.collected`, state `gone`; pool and stains stay).
- **Visitors.** `visit(pts, then, wait)` → id: a figure of ours walks the world points; `then`
  `'gone'` (into a building or car) or `'walk'` (on the road network, `keep` for `VISIT_WALK` s via
  `p.walkOn`, then a calm runner). `visitNear(x, z, r, pts, then)` takes a calm walker within r
  instead. `visiting(id)` → `'walking'` / `'done'` / `'lost'`. Visitors skip `ensurePlaced` and `steer`.
- `nearestEdge` searches `net.edgeCells` ring by ring, ties to the lower edge index (a collapse
  panics hundreds: a scan of every edge is too slow).

Test hooks: `scResidents.freeze(x, z)` (returns the id) and the skinner harness (`local/harness.js`).

## Blood: wet, wounds, stains on things

- **Wet blood:** the blood material (pools, drops, stains, wounds) has the define `SC_BLOOD`.
  Graphics' world code (`W_OUT`) branches on it before water/wet street: a little Fresnel mirror of
  the probe (`BLOOD_MIRROR`, kept low – more turns the dark red grey), a sun sheen plus glint, a
  slight noise tilt (faded by `fwidth`), the night map. Without graphics it is plain red.
- **Wounds:** `knockDown(id, d, cause, at)` – a shot on someone standing adds a wound; walk mode
  passes the bullet's end point as `at` (else chest high on the shot's side). The point goes into the
  figure's own frame (inverse of rotation `h`, ÷ the child scale), onto the legs or torso face the
  shot came through, size capped to that face. One InstancedMesh (`woundMesh`) in a ring of
  `MAX_WOUNDS`; per frame a wound is `p.bodyM` × its own, so it falls with the body. Hidden when the
  person is gone, inside or their slot reused. `scResidents.wounds` counts them.
- **Stains on walls, cars, trees:** flying drops are tested against boxes (never triangles):
  buildings' masses from `scBuildings.list()` (not once a building is shown as chunks), tree trunks
  from walk mode's `propsNear` (`tree`/`itree`; a crown takes the drop without a stain: open-land
  crowns sway in the shader), and cars in their proxy's frame against the app's car model boxes (body
  `−0.11…0.11 × 0.022…0.067 × ±0.0525`, cabin + roof `−0.055…0.045 × 0.067…0.115 × ±0.0445`; a batch
  geometry longer than 0.26 – the van – uses its bounding box). Buildings and trees sit in a 0.5-tile
  grid rebuilt once a second while drops fly; cars are gridded per frame. The face hit is the one the
  drop's previous position was outside of. Every 0.5 s stains of a broken building or fallen tree are
  hidden (`unstickBroken`, if the slot wasn't reused). Car stains: their own InstancedMesh
  (`MAX_CAR_STAINS`) moved in a core `onRender` hook (proxy `matrixWorld` × local; a hidden proxy
  hides them). `scResidents.stains` = `{ walls, trees, cars, onCars, places }`.
