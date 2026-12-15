# Disasters: meteor shower, alien invasion, the snap

## Meteor shower

- A ☄ entry in the core's Rampen menu; clicking during a shower drops the meteors not launched yet. Needs core and buildings; residents, walk mode and cops add people, cars and props.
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
- A parent taken over while in a door (`exit`): the app's child copies the parent's state and has no
  `next` street, so the app's walker throws in `move()`. The child takes over the parent's way out
  (`from`, `to`, `t`, `dur`, `next`), or the parent's `enter` / `inside` with a timer of its own.
- Burning ground: after a ground impact the crater (0.32 R) and 3–7 patches around it
  (0.35–0.95 R out, scorch marks = flat crater instances) burn for `FIRE_TIME` (25–45 s × energy;
  the patches less), catching over 0.6 s and dying down over the last 40 %: flames from the fire pool
  (rate ∝ patch radius), black smoke from the core. Each patch is `scResidents.groundFire(x, z, r, s)`.
- Fire spreads through a crowd unless people keep away: `fearFire` (every `FIRE_FEAR_EVERY` s over
  the crowd cells) has everyone on their feet within `FIRE_FEAR` (0.4) of a burning person, body or ground
  patch taken over and walk away (`walkAway`), or run (`panic`) when closer than 0.45 × that (a child
  goes with its parent); touching someone on fire ignites with a rate per second (`BURN_TOUCH_RATE`
  4 running, 1.2 writhing/dead). `groundFire(x, z, r, seconds)` = a fire source +
  a zone (r + 0.1) to stay out of; standing in it ignites at `GROUND_FIRE_RATE` per second.
  `walkAway` places someone just taken over from the app on our network first (`p.dir` is set there).
  Expected (30 meteors, local city): burning people peak at ~10, the toll stops when the fires are out.
- Test hooks: `scMeteors.start({ count, aimed, azimuth, elevation, duration, at: [x, z] })` (returns
  the plan), `stop()`, `plan(opts)`, `meteors`, `shower`, `damage(id)`, `fires`. Headless: skip drawing between
  screenshots (`scCore.onDraw(() => skip)`), and zoom out (the zoom-out button) to see the city.

## Alien invasion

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

## The snap

- A 🫰 entry in the core's Rampen menu (`id: 'snap'`, order 27, label "Vingerknip"). Needs only
  the core; residents / cops supply the people. One snap at a time; the timeline runs on the core's
  frame loop (`snap.t`, dt clamped to 0.05), so it follows game time in the test city.
- At the snap: a click + low thump (`scCore.audio()` / `out()`), a warm white full-screen flash
  (a fixed div, fades in `FLASH` s), a random wind direction, and half (`SHARE`) of everyone
  outside is counted (residents not inside / down / gone, officers in `exit` / `fight`). That many
  turns are spread over `FIRST` … `DURATION − CRUMBLE` (1.2 … 15 s). Each turn takes someone who's
  still outside then, at random (`skin(…, 'dust')`: sc:kill, cause `dust`); a turn with nobody
  outside is lost. Nobody panics: no alarm, no screams – the others walk on. A resident who
  turns to dust lowers residents' crowd target for good (`scResidents.shrinkCrowd(1)`), so the
  half-second top-up doesn't send replacements out of the buildings.
- The figure: exactly the boxes residents and the app draw a person with (`FIGURE`: legs,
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
  to hold every figure of this snap at once; `take()` also doubles it if it ever runs out (a fixed
  ring overwrote crumbling figures in a full city). Per-piece state in one Float32Array; colours written straight into `instanceColor.array`.
- `window.scSnap`: `start({ wind, share })`, `state` (`t`, `people`, `turnsLeft`, `killed`, pieces
  in `figure` / `loose` / `ground`, `maxDrift`), `wind`.

## Giant worms

- A 🪱 entry in the core's Rampen menu (`id: 'worms'`, order 28, label "Reuzenwormen"; clicking
  again while active sends surviving worms into `leave`). Runs on `scCore.onFrame` (game time).
- 3 worms (`WORMS`), radius 0.24–0.30 tiles, 38 articulated rings (`SEGMENTS`) plus a sculpted
  Dune × Tremors head (dark gullet with two tooth rings, 3 hinged split beak-mandibles, inner
  tongues). Body segments follow a dense 3D spine trail in a twist-free breach-plane frame; normal
  rings and torn rim caps are two shared Lambert InstancedMeshes (`SNOW_COVER` `-0.50`).
- Lifecycle: `approach` (underground from `START_DIST` outside the city box, pushing up an animated
  earth mound, persistent raised furrows in `sc-worm-furrows`, quick dirt bits and short-lived dust)
  → `roam` for `ROAM_TIME` (30 s), alternating `burrow` and `breach` arcs (each breach/dive stamps a
  hole in `sc-worm-breaches`, bursts dirt/dust, shakes the camera and roars) → `leave` underground
  out past `LEAVE_DIST`.
- Destruction: targeted buildings are `prepare()`/`expect()`ed ahead of a breach and chewed with
  `scBuildings.hit(bd, p, n, { radius, count: 2 })` (holes and rocket-like collapse); petrol pumps
  and tankers within reach detonate via `scLandmarks.boom(i)`; cars are swallowed or blown up
  (`scWalk.wreck` / `igniteCar`, plus `scServices.ignite`); people/officers are swallowed via
  `skin(…, 'worm')` while nearby crowds flee (`alarm`, `avoid`); props/lamps knocked over; walking
  player hurt on contact.
- Rocket kill: worms register via `scWalk.addTarget` (bullets splash ichor without killing; live
  worms also appear on `scWalk.addRadar`) and listen to `scCore.onDamage` for `source: 'rocket'`. A
  rocket hit blows out 4 rings around the impact, caps both torn ends with charred/bloody rim rings,
  triggers a fireball/gore burst and freezes the worm dead in place with a visible hole through its
  body.
- `window.scWorms`: `start(opts)`, `stop()`, `kill(i, at)`, `active`, `worms`, `stats`.
