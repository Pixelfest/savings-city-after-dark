# Walk-mode weapons: slots, AK-47, car parts, skinner, yuletide, black hole, cryo, balloon, C4

## Weapon slots and the AK-47

- `WEAPON_SLOTS` (walk mode settings) decides which ids sit under which number and in what order;
  a plugin's `def.key` only counts for ids it doesn't list. `pressSlot(code)`: first of the group,
  or the next one when you already hold one of it (no key repeat). `weaponOrder()` (scroll, Q):
  none, slot 1…9 in group order, then anything else. Status bar: dots under a grouped number.
- AK-47 is built in (like pistol/minigun: it uses `shoot()`). `stepAk` fires at `AK_RATE` while
  held (first round on the click), heat widens the spread, each round climbs `pitch`. Empty →
  reload starts by itself 150 ms later; switching away cancels it, `leave()` refills. The reload
  pose is keyframes on shares of `AK_RELOAD` (`AK_*_KEYS`, `keyed()`): magazine, bolt and both hands
  are child meshes of the model; each forearm is a unit box stretched every frame from the back of
  the hand to an elbow keyframe (so it never swings rigidly through the gun). The left hand changes
  the magazine, the right hand racks the handle on its own side: the camera is left of the gun, so
  a left arm reaching over the top fills the view. Paths go round the gun, not through it. Brass
  casings are 8 meshes in the gun scene (camera space).
  Headless or in a slow pane the frame dt cap (0.1 s) limits it to one round a frame: test with `fps=60`.
- Test hooks: `scWalk.selectWeapon(id)`, `pressSlot('Digit2')`, `cycleWeapon(step)`, `weaponOrder()`,
  `ak` (`{ ammo, mag, reloading }`), `reloadAk(share?)` (a share holds the reload at that pose to look at it, -1 lets go), `trigger(true/false)` (left button), `alt()` (right click), `hud()`.

## C4

- Plugin weapon with `quiet: true` (placing makes no `sc:shot`, nobody panics), `alt` (right click:
  `detonateAll`) and `label()` (bricks in the city). Placement and the ghost box use
  `aim(o, d)`: own bricks (slab test per cell in the stack's frame), `rayBuildings`, the ground
  plane (y 0.038); a traffic car in front blocks it. Stacks are cells on a grid with axes from the
  surface normal; one merged Lambert mesh per stack (world coordinates baked), rebuilt per brick.
- Scale by n bricks, s = ∛n: crater `HOLE_RADIUS`·s (max `HOLE_MAX`), hits round(n/3); the damage
  is sent to every building in `scBuildings.near(x, z, holeR)` at its footprint's nearest point
  (fewer hits further away), so a stack on the pavement next to a wall still breaks it. Fireball
  via `scRockets.bang(…, { scale, puffs, … })`.
- A stack goes off on a nearby `sc:blast` (`CHAIN_RADIUS` or gib × 1.2) and when shot
  (`scWalk.addTarget`). A stack on a building that is `isDown` falls (`lift`, `mesh.position.y`).
- Test hooks: `scC4.aim(o, d)`, `place(o, d)`, `stacks()`, `total`, `detonate()`, `explode(id)` (→ radii,
  hits, gibbed, down, buildings hit), `last`, `clear()`.

## Cars burst into parts

`splitCar` (rocket launcher) breaks a traffic car hit by a rocket into its parts. The app builds every
car model from boxes (`$(x, y, z, w, h, d, colour)` = a BoxGeometry with a colour attribute, merged); the
parts are the connected components of the merged geometry: triangles that share an edge (positions
rounded to 1e-4) are one box. Indexed and non-indexed geometry both work. Up to 1.12 parts were
grouped by colour and by triangle centre above/below y 0.1, which cut the van's ("truck", `Vg`) 0.17
high cargo box along its wall diagonals into loose triangles. Part speed falls off with size
(`PART_LIGHT`, `PART_HEAVY`); a part only comes to rest once its x/z rotation has snapped flat.

## Skinner

- A walk-mode weapon (`scWalkWeapons.push`). Its beam takes the nearest resident
  (`scResidents.hit`) or officer (a cylinder test over `scCops.officers()`) before a wall or car.
  On arrival it calls `scResidents.skin(id)` or `scCops.skin(i)`: the person or officer leaves the
  city (state `gone`, `sc:kill` cause `skinned`) and their place `{ x, z, y, h, k, th, colors }` is
  returned; `th` is their heading (the figure's front is local +z turned by `th`), so the insides
  face the way the person was walking. `hit().index` is an id, so it stays valid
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
- At most 6 bodies are moving and 30 in all; the skin pool holds `CAP_SKIN` = 800 pieces (only
  bodies still peeling use any).
- The fall calls `scResidents.spatter` for blood and `scResidents.avoid` around the heap.
- `local/harness.js` + `local/harness-layout.json`: fixed shots (stand at a point, aim at a point,
  fire, report events, screenshots at set times). A shot can name a placed subject (`target`).
- Test hooks (for `local/harness.js` and by hand in the console): `scResidents.freeze(x, z)` pins
  the walking adult nearest to (x, z) there (returns their id; `unfreeze(id)` lets them walk again);
  `scCops.placeAt(x, z)` creates a still officer that can be shot.
- Headless Chromium runs the simulation slowly: the frame time step is clamped to 0.05 s, so
  "1.8 s" on screen is less game time. Give the skinner's fall about 4 s before judging it.

## Yuletide grenade

- A walk-mode weapon (`scWalkWeapons.push`); the model in your hand pushes its cones
  straight into the builder's `P`/`C` arrays (the builder only has boxes and prisms along z).
- The throw is a plain `K.Mesh` (vertex colours, Lambert) with gravity, bouncing off the ground
  bouncing off walls (`rayBuildings` normal); it goes off the moment it reaches the ground (y 0.038),
  or after `MAX_FLIGHT` s in the air. `sc:blast` carries `source: 'yuletide'` and `landed`.
- The blast radius is shown by a ring of green sprinkles (box-pool slots): they fly out with an
  ease-out to exactly `RADIUS` (a fifth land inside), lie there 1.6 s, then shrink away.
- The blast takes everyone outside within `RADIUS` (0.5 tiles ≈ 10 m): residents from
  `scResidents.people`, officers from `scCops.officers()`, both through `skin(i, 'tree')` (residents'
  `skin()` returns `colors` – shirt, trousers, skin, hair as hex, read from the instanced figures – and cops' `cop: true`).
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
  yuletide pools and grenade; residents' blood drops – without it, stains on snow come out white).
- Test hooks: `scYuletide.detonate(x, z)` sets one off at once (with `scResidents.freeze` to put
  people there first); `scYuletide.throw(start, dir)` throws one as the weapon does (synthetic
  clicks in headless runs don't fire reliably).

## Black hole grenade

- A walk-mode weapon. The marble bounces and rolls (`rayBuildings` for walls) and opens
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
- `scBuildings.well({ x, y, z, radius, strength, eat, peel, swirl })` → `{ set(p),
  spit(speed), close(), eaten }`: flying chunks within `radius × 1.2` are pulled (less gravity:
  `fr.lift`), stretched (`fr.stretch`) and shrunk (`fr.scale`, both in `writeChunk`); swallowed chunks
  get state `eaten` (collapsed to the well's point) until `spit` relaunches them (smaller, tumbling,
  sliding). Peeling: still and resting chunks in reach fly with a chance `peel·dt·(1 − d/r)²` (near
  side first; resting rubble keeps its place and turn); at `PEEL_COLLAPSE` (30 %) the rest is
  collapsed towards the well.
- `scWalk.takeProp(p)`: instanced props get a Mesh per instance (own colour from
  `instanceColor`) under an Object3D at the foot, the instance zeroed; merged ones are `detach`ed.
  `fallen` remembers `{ gone: true }` so a rebuild hides them again. Lamps go out (`lampOut`).
- The app's children have no street of their own (they follow their parent, `a`/`b` empty): when a
  parent is taken over (`adopt`), the child gets the parent's street (`placeOnEdge`) or is taken over
  too – with `a = b = ''` the app's walker throws in `plan()` every frame and stops the app's tick.
- The end: `spit` – the well spits its chunks, the core's damage bus gets a `blast` (source
  `blackhole`), walk mode's `blastResidents`; people come back as gore (blobs, a shoe, rags, now and
  then a head) that splats and lies `GORE_TIME` s; cars as darkened, burning shells (`sc:car-exploded`;
  occupants die when the car is swallowed); props are thrown and lie where they land.
- Test hooks: `scBlackhole.open(x, z)`, `throw(start, dir)`, `collapse()`, `holes`, `bodyInfo()`.
  Headless: skip drawing between screenshots (`scCore.onDraw(() => skip)`) or the simulation
  crawls (SwiftShader; dt is clamped to 0.05 per frame).

## Cryo gun

- A walk-mode weapon (`auto: true` like the flamethrower: a shot every 0.05 s while the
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
- `scCops.freeze(i)`: the officer gets state `frozen` (not alive: no shooting, not hit
  by their own target, no fire, not counted as a busy unit), sc:kill cause `frozen`, their own
  model stays as it was (arms out to the gun) with a cloned material that `frost(f)` tints towards
  `FROZEN_COLOR`; `shatter()` removes it; `gone` is true once it's removed (also when walk mode
  stops and the officers are sent home: the cryo script then drops the statue).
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
  `chunks`, `cars`. Headless: select the weapon first (`scWalk.selectWeapon('cryo')`) or the beam isn't drawn; fire a
  loop of shots with `scTest.frames(3)` between them (one shot only has a chance to freeze).

## Balloonator

- A walk-mode weapon. The ampoule is a plain `K.Mesh` (vertex colours) stepped every frame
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
  selected (`scWalk.selectWeapon('balloon')`) fires too.

## Bullet counts, burning and exploding trees

- **Cars** (`damageCar(car, hits)`): hits 1 … `CAR_HITS` − 1 make a traffic car flee (boost). Hit
  `CAR_HITS` (5) kills it: `st.dead`, `parked = Infinity`, steam from the bonnet for 20 s, the people
  inside run (`abandon`, `CAR_ABANDON_CHANCE`, not police), and `st.boom` is rolled once
  (`CAR_EXPLOSIVE` 0.25; `car.scExplosive` forces it, tests). A car that can explode goes up with
  `CAR_EXPLODE_CHANCE` (0.2) per bullet from then on; the rest never explode from bullets. A car
  caught by another car's explosion (`blastCar`) takes `CAR_BLAST_HITS` (2); dead by then it catches
  fire (`igniteCar`: explodes after its fuse), so chains still happen. Fire and rockets are unchanged.
  Test hook `scWalk.damageCar(car, hits, explosive)` → `{ hits, dead, boom, wreck }`.
  The cops' own cars and the services' vehicles use the same numbers.
- **Trees** take `TREE_HITS` (6) bullets (`hitsOf(p)`; lamps, benches, bushes, bridges keep
  `PROP_HITS` 2). Blasts and `knockProp` set hits to one short of the kind's count.
- **Officers** take 3 body shots (`cop.wounds`; a head shot kills; each hit delays their next shot by
  `FLINCH`).
- **Burning trees** (`scWalk.igniteProp(p)`, `igniteTreesAround(x, z, r)`, `burningTrees`): `p.fire`
  for `TREE_BURN` s, stepped in the effects loop (`stepTrees`). `setBurn(p, k, a)` shrinks the crown
  towards the top of the trunk (`crownBase`) to `TREE_BURN_LEFT` and darkens it to `TREE_CHAR`;
  the hit spheres (`p.parts`, kept in `p.parts0`) shrink too. Instanced trees: `poseInstanced` folds
  the shrink into the crown instances' pose (so a wobble or fall keeps it) and their instance colour
  is lerped; merged trees are detached and their crown vertices (above the trunk top) moved and
  recoloured (`p.burnGeo` keeps the originals). `fire`, `burnK`, `burnA`, `burnt`, `burnGeo` survive
  `scanProps` (the app's rebuilds); `treePoint` turns flame spots with a falling or fallen tree.
  Ignited by: the flamethrower (crown in the stream for `TREE_HEAT` s), and every `sc:blast`: within
  max(0.5, gib × `TREE_FIRE_REACH`) a chance of `TREE_FIRE_CHANCE`.
- **Exploding trees** (`burstTree`): every `sc:blast` (not yuletide) within max(0.25, gib ×
  `TREE_BURST_REACH`) of the crown blows the tree apart: hidden for good (`hideProp`, `fallen` gone),
  `TREE_BURST` leaves (× √ detail factor, up to 2×; charred colours for a burnt tree; all the trees
  one blast bursts share `TREE_BURST_BUDGET`, at least 40 each) as fluttering
  core bits flying away from the blast, twigs, trunk splinters.
- Walk mode's prop scan skips the services' vehicles (`isOurs`: `userData.scServices`, name
  `sc-services`): their meshes look like merged props (vertex colours) and would trigger a rescan on
  every spawn.
