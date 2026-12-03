# Mayhem City – context for agents

Read this before changing anything in `mayhem-city/`. The repository's privacy rules
(`AGENTS.md`) apply here too: made-up data only, no real addresses or names.

## Goals that shape every change

- **Low-poly** everything, flat shading, shared materials.
- **Everything can be destroyed**, in more than one way, and it must look good: pieces, debris,
  dust. People, cars, buildings and props alike.
- **Smooth at scale**: the target is 200 buildings, 200 cars and 4000 people on a mid-range
  laptop. Lighter machines use a lower detail level (`src/core/detail.ts`).
- **One clock**: everything runs on the simulation clock, so pausing, slow motion and repeatable
  tests work for all of it.
- **Variation**: people, cars and buildings are generated from a seed, so the city looks alive
  but is the same on every run.
- **Scale**: By default everything should created on scale, a normal male adult is 180cm. A door is 230cm high. A floor is typically 300cm high. A car is typically 440cm long 180cm wide and 160cm high. Use these measurements as guidelines but allow deviations for special cases.

## Layout

| Path | What |
|---|---|
| `src/core/` | No DOM. `clock.ts` (simulation clock), `rng.ts` (seeded random), `city.ts` (city file format + validation), `citySource.ts` (where city files come from), `detail.ts` (detail levels and budgets), `module.ts` (the module interface), `world.ts` (clock + rng + Rapier + scene + modules). |
| `src/world/`, `src/people/`, `src/player/` | Modules: ground, roads (`world/roads/`), other people, you. `people/batches.ts` draws the crowd. |
| `src/weapon/` | The handgun: magazine, the module with trigger, aim and bullets, and the gun's model (see Handgun below). `game/viewModel.ts` draws it in your hands. |
| `src/game/` | The page side: `game.ts` (ties it together), `loop.ts` (the only real-time code), `cameraRig.ts`, `renderer.ts`, `input.ts`, `hud.ts`. |
| `src/scenarios/` | Test scenarios (city file + setup), opened with `?scenario=` or from the picker page. |
| `scenarios.html`, `src/menu.ts` | The scenario picker: built from the `SCENARIOS` list, so a new scenario shows up by itself. |
| `src/api/testApi.ts` | `window.mc`, the API tests and agents drive the game with. |
| `public/cities/*.json` | City files. |
| `tests/unit/` | vitest, no browser. `tests/e2e/`: Playwright against the dev server. |

## Rules

1. **The clock rule.** Game code never reads real time (`performance.now`, `Date.now`,
   `new Date`, `setTimeout`) or `Math.random`. Use `dt` from the step and `world.rng.fork(label)`.
   Only `src/game/loop.ts` reads real time. `tests/unit/rules.test.ts` enforces this. Cameras and
   the HUD run on real time on purpose (you can look around while paused).
2. **Everything is a module** (`GameModule`: `init`, `update(dt)` before physics,
   `afterPhysics(dt)`, `snapshot()`, `dispose`). A step is: all `update`s → Rapier step → all
   `afterPhysics`. Modules are added in `Game.create`.
3. **The city file is the base** (`src/core/city.ts`, format version 1). New kinds of things get
   a field there and a validation check. Later an API can implement `CitySource`.
4. **Every feature brings scenarios** in `src/scenarios/` and at least one e2e test that loads one
   paused, drives it with `window.mc` and checks `mc.snapshot()`.
5. **Budgets come from the detail level.** Anything that can pile up (debris, bodies, particles)
   has a limit in `DETAIL` and respects it.
6. UI text is English. Units are metres; x east, z south (north is -z), y up; `facing` in the city
   file is degrees (0 north, 90 east), `rotation.y = -facing` in radians (`core/math.ts`).

## Streets, blocks and lots

- **The road graph is the stored truth** (`core/roads.ts`): `nodes { id, x, z }`,
  `edges { a, b, type }`, `lotArea` and `areas { x, z, use: park | square }`. A city file has it as
  `roads`, or asks for a generated one with `town: { layout: "voronoi", lots: 100 }`. The editor
  (not built yet) will change the graph and nothing else.
- **Everything else is derived** (`world/roads/derive.ts`, no three.js): blocks are the faces of
  the graph, lots are cut out of blocks, every lot touches a street and has a front `door`
  (position and facing) for the building that will stand there (`mc.town()`).
- **Lots stay put under edits:** a block's id and lot cut come from its corner node ids and the
  seed. Keep node ids when moving nodes. Don't add anything that makes one block depend on another.
- **Only type `normal`:** 6.5 m of asphalt, 2 m sidewalk on both sides, kerb 0.12 m. Dashed centre
  line, zebra crossings at junctions. No give-way marks, traffic lanes for cars or dead ends yet
  (validation refuses dead ends, unconnected streets and streets crossing without a node).
- **Generator** (`voronoi.ts`): redraws until at most 4 arms per junction, corners of at least 45°
  and streets of at least 18 m (`LIMITS`).
- **Drawing** (`roadsModule.ts`): one merged mesh per surface, built per block (asphalt up to the
  centre line, sidewalk ring, ground), so junctions need no special meshes. Offsets assume blocks
  that are (nearly) convex; an editor that allows concave or very sharp blocks must check this.
  No `polygonOffset` (its slope term let asphalt show through parks): layers are at least 1 cm
  apart and the top view moves the near plane out as you zoom out (`renderer.ts`).
- **Physics:** one fixed trimesh for the raised ground; the player steps up the kerb.

## People, kinds and poses

A person is a look (`look.ts`: `randomLook(rng, kind, style)`, proportions in `personDims`) built
into a model by `buildPerson(look, pose)` (`personModel.ts`).

- **Kind:** `male`, `female`, `neutral` (adult), `boy`, `girl` and `child` (the neutral child).
  Heights: a normal man is 1.80 m, so male 1.66–1.94, female 1.5–1.82, neutral 1.58–1.88, all
  children 1.05–1.35. The height is the first thing drawn from the seed, so with one seed the neutral
  adult is always between the woman and the man.
- **Style:** the model. `classic` is the first all-box one (fits every kind; its woman and girl wear
  a skirt). The others have knees and elbows and share one skeleton, so a style only decides which
  shapes hang from it. `STYLE_KIND` says which kind each style is for, `DEFAULT_STYLE` what a person
  wears unnamed (both in `core/city.ts`).

  | Kind | Styles | Default (chosen) | File |
  |---|---|---|---|
  | male | `jointed` (A), `soft` (B), `cartoon` (C) | `jointed`, you included | `styles.ts` |
  | female | `casual`, `dress`, `sporty` | `casual` | `women.ts` |
  | neutral | `hoodie`, `tunic`, `jacket` | `tunic` | `others.ts` |
  | boy | `boy-shorts`, `boy-cap`, `boy-sport` | `boy-shorts` | `others.ts` |
  | girl | `girl-dress`, `girl-ponytail`, `girl-dungarees` | `girl-dress` | `others.ts` |
  | child | `kid-bowl`, `kid-hoodie`, `kid-beanie` | `kid-bowl` | `others.ts` |

- **Man A** (`jointed`): box head with no ears.
- **`casual`, the chosen woman**: trousers, short sleeves, a bob with a fringe, on man A's setup.
  No modeled bust, on purpose (the user had it removed).
- **The options in `others.ts`** are outfits (clothes and face) on the same skeleton; their
  proportions are in `look.ts`. Child styles must state child proportions (a style overrides the
  kind's), or they come out as small adults.
- Long skirts and tunics would be pierced by the legs, so hems are short or flared and walk with
  shorter steps.
- **Hair and hats are an option, never part of the model** (the user's rule: they must have no
  impact on how models are used or destroyed). Each kind has a list (`HAIR_FOR` in `core/city.ts`);
  one is drawn from the seed unless the city file sets `hair`. Builders are in `people/hair.ts`, and
  everything they make hangs in one group named `headgear` beside the head. Rig, body parts, height,
  capsule and walk are identical whichever it is (`tests/unit/hair.test.ts`). Nothing may depend on
  a particular hair part; destruction takes the whole group with the head. The round-headed
  `classic`, `soft` and `cartoon` only have four shapes (`roundHeadHair`). Keep a few variants for
  every kind.
- **Faces are textures** (`face.ts`): 8×8 pixel art, no filtering, no modeled eyes, nose or
  mouth. One 16×8 image holds the face and a plain white half; the head's UVs show the face on the
  front and white elsewhere, so a head stays **one material and one draw call**, shared per face
  and skin colour. Don't give a face its own material on one side of a box: three.js then draws
  the box six times. Redraw a face by editing `FACES`.
- **Parts** are separate named meshes (`head`, `torso`, `legL`, `shinL`, `armL`, `forearmL`…) so
  they can later come apart. Geometries are shared unit shapes that are only scaled (`parts.ts`).
- **Pose and walking** (`walk.ts`): every style has the same rig (`userData.rig`), `applyWalk`
  moves it and `GAITS` says how much per style. The body bobs on an inner `body` group, so a
  person's position never changes. `PeopleModule.update` advances walking people on the
  simulation clock (people with the same `seed` walk in step); the player's legs follow how far
  you really moved.
- A city file person can set `kind`, `pose`, `style` and `hair` (defaults `male`, `standing`, and
  `DEFAULT_STYLE` for the kind). Walking people walk on the spot. `?personStyle=` gives everyone
  the style fits (you included) that style.

Parts per model (seed 2426 / 29129): man classic 14 meshes / 184 triangles, jointed 22 / 264, soft
24 / 1336, cartoon 25 / 964; woman casual 22 / 264, dress 24 / 288, sporty 23 / 276. Parts are not
draw calls (see below). Thinner people get a thinner capsule (`personCapsule`).

## Drawing many people

The model (`person.mesh`: rig and named parts) is the source of truth and is **not in the scene**.
`people/batches.ts` draws everyone, once per rendered frame (`Game.render`), in one of three levels:

- **Full** (near): every part gets a slot in an `InstancedMesh` shared by all parts with the same
  geometry and face texture; each instance has its own matrix and colour. A few dozen batches for
  any number of people.
- **Simple** (beyond `DETAIL[level].peopleDetailDistance` from the camera, or `?lod=<metres>`): 7–8
  plain boxes per person (`farModel.ts`) in one more `InstancedMesh`. They are written once; the
  vertex shader swings arms and legs from one shared stride (`swing.ts`), in the shadow pass too.
- **Hidden** (outside the camera's view, with 2 m to spare for their shadow): no instances at all.

Anything that changes the camera for a frame (near and far planes, in `renderer.prepare`) must run
before this, or the view test uses the previous planes.

**Levels are about drawing only** (the user's concern: explosions and the like reach people nobody
sees). Positions, capsules, walk phase and snapshots never depend on the camera. But a model that
is not drawn in full has not been posed, so code that acts on people must:

1. get the model with `people.posed(person)` (poses and updates matrices) before reading parts, and
2. call `people.batches.redraw(person)` after moving, turning or re-posing it, or it keeps being
   drawn where it was. Boxes only turn about the upright axis: something thrown or broken should
   leave `batches` and get real meshes.

Also:

- The simulation only advances `phase` (and `people.stride`, the same step). Full walkers are posed
  by `batches`: only joints are recomputed, so a part's own `matrixWorld` is stale until `posed`.
- A new part needs no registration: any mesh in a model is picked up. A part's colour is its
  material's colour; its material otherwise (only the face map) comes from the batch.
- `swing.ts` patches two lines of three.js shader chunks; a unit test fails if an update moves them.
- Standing people have **fixed** physics bodies (thousands of movable ones cost milliseconds a step
  even at rest). Change the body's type for anyone who starts moving.
- `mc.drawing()` gives `{ full, simple, hidden, drawCalls, triangles }`.
- The player is still ordinary meshes.

Measured with 4000 people on an RTX 3070 laptop (medium, 1073×709). Live loop in headless
Chromium on that GPU: 60 fps (its cap) at the opening view, zoomed in and zoomed out. Timed with
the CPU made to wait for the GPU after every frame (which is stricter than live, where they
overlap): zoomed in 19–26 ms (about 600 full), zoomed out 12–18 ms, whole crowd in view 13 ms,
everyone in full 50 ms, `crowd-600` 7–9 ms; zoomed in with a 30 m switch distance, 15–16 ms. The
desktop app pane gave 17–25 fps, but only 17 with the people hidden too, so it is not a good judge.
What costs most zoomed in is posing and drawing the full people. Next levers: a shorter switch
distance, or walking full people on the graphics card too (joint chains, far more work than boxes).

## Handgun

A Beretta 92F, first person only. `weapon/magazine.ts` (15 rounds, 0.12 s between shots, 1.6 s
reload; the 15th shot starts one) and `weapon/pistol.ts` (the module: trigger, aim, bullets, hit
puffs and ground marks) are simulation; `weapon/pistolModel.ts` (gun and hands, to scale) and
`game/viewModel.ts` (pose, recoil, reload animation) only draw.

- **Aim:** a ray from the eyes through the crosshair finds the point; the bullet flies from the
  muzzle (`MUZZLE`, in camera space, where the view model's barrel is) to that point, with its
  start velocity raised to make up for the drop. Something between eye and muzzle is hit at once.
  Every cast leaves out your own body. No spread, and recoil moves the gun, not your aim.
- **Bullets** are not rigid bodies: position and velocity with gravity, ray cast along each step so
  nothing is tunnelled through. 150 m/s (a real round does about 375) so they can be seen.
- The shot happens in `afterPhysics` of the next step, from `pistol.pitch` (copied from the camera
  by `Game`) and the player's yaw. A bullet does not move in the step it is fired.
- **The view model** is a second scene and camera drawn after clearing depth, so it never clips
  into things. The renderer resets its draw counts once per frame, so they cover both passes.
- **Mouse:** with the pointer captured, buttons act on press. Where capture is refused, only a
  click without a drag counts (dragging looks around). The capturing click does nothing.
- `snapshot().pistol.hits` names the person (and `zone`), `ground` or `wall` (the invisible
  field edge). Destruction of other things should hook into `PistolModule.impact`.
- Tests: `mc.aim(facing, pitch)`, `mc.fire()`, `mc.reload()`, then step. Scenario
  `shooting-range` has people at 5, 10, 20 and 40 m. Rays only see bodies after the first step.

## Damage to people

Defined once for every model and style. **Children (`boy`, `girl`, `child`) are never wounded**
(a deliberate limit, keep it): bullets are not tested against them, and gunfire nearby makes them
run, unharmed.

- `people/damage.ts` holds the rules (no three.js): head kills; two torso (with hips) hits kill; a
  hit arm or leg part is blown off from there down; two parts off kill; a leg part off means
  falling and crawling; an arm part off or one torso hit means panic and running.
- `people/anatomy.ts` reads the zone from the rig joint a mesh hangs from, so a new style needs no
  damage code (`classic`, without knees and elbows, finds `hand*` and `shoe*` by name, and loses
  whole limbs). Severing detaches that subtree, adds a `stump` mesh and swaps the rig's references to the joints
  that went for spare ones, so poses stop moving what came off. A unit test runs every
  adult style.
- **Bullets hit the posed model's meshes**, not the physics capsule (`people.cast`); capsules are
  only for bumping into.
- `people/casualties.ts` acts it out (flinch, flee, fall, crawl, die, dead) with the poses in
  `reactions.ts`. Runners get a kinematic body and a character controller; the fallen have their
  collider disabled. `people/gore.ts` does blood (drops, splats, pools) and flying parts, capped. Pools are kept apart from splats so they last;
  trails and drips stop 25 s after the last wound.
- Drawing: a hit person has `wounded` set and is drawn in full at any distance; raise
  `revision` after re-posing, and call `batches.refit` after adding or removing meshes.
- Not done: bystanders do not react (children aside), runners pass nobody a message, nobody bleeds
  out, and gore budgets do not follow the detail level yet.
- Tests: `mc.shoot(id, zone, side)` then step; `mc.target(id)` gives `condition`, `action`,
  `torsoHits`, `lost`; `snapshot().gore` counts. Scenario `wounds`.

## Test targets

Every person in the city file has an `id`, and tests find them by that id, never by index:

- `mc.targets()` lists the ids in city-file order.
- `mc.target(id)` returns that person now: `{ id, kind, pose, style, x, y, z, facing, height }`. It
  throws for an unknown id, so a typo fails the test instead of passing silently.
- `mc.joints(id)` returns their joint angles and bob, to check the walk.

The `man-styles` scenario shows the four man models side by side with name labels:
`man-<style>-standing` faces you and `man-<style>-walking` is side-on, all with the same seed.
`woman-styles` is the same for `woman-<option>-…`, with man A (`man-standing`, `man-walking`) for
size. `neutral-styles`, `boy-styles`, `girl-styles` and `child-styles` show `man-standing` and
`woman-standing` for size, then three options each: `neutral-<hoodie|tunic|jacket>-…`,
`boy-<option>-…`, `girl-<option>-…`, `kid-<option>-…` (`-standing` / `-walking`). `crowd-300` and `crowd-600` are 75% adults and 25% children, genders equal (`man-1`, `woman-1`,
`neutral-1`, `boy-1`, `girl-1`, `child-1`…), everyone in the default style, about half walking. `crowd-4000` (4008 people) is the same at the
size the game aims for.
`hair-and-hats` shows each chosen model in every hair and hat (`<kind>-<hair>`).

In the `empty` scenario (`public/cities/empty.json`) the six targets are on a row 6 m north of
you, facing you, in the same order as the list: `man-standing` (0, -6), `man-walking` (1.5, -6),
`woman-standing` (-4, -6), `woman-walking` (-5.5, -6), `child-standing` (4, -6),
`child-walking` (5.5, -6). The player starts at (0, 0) facing north, so the walk test bumps into
`man-standing` first.

## Looking around

First person: one press of the left button captures the mouse (pointer lock), the mouse then looks
around, and Esc releases it. The capture is requested on `pointerdown`, not `click`, so a mouse that
moves while clicking still captures. Where the browser refuses (the built-in pane of the desktop app
does, and some embedded views), dragging with a button held looks around instead, and the hint says
the capture was refused. Browsers also refuse for about a second after Esc, so a very quick second
click can need repeating.

## Simulation clock

`SimClock` has a base step of 1/60 s and a time scale (0…4). Slow motion makes the steps smaller
(`step = 1/60 × timeScale`) instead of skipping frames, so it stays smooth; fast forward runs
more steps per frame (at most 8). Tests start with `?paused=1` and call `mc.step(n)` /
`mc.wait(seconds)`: same seed + same steps + same input = the same snapshot.

## Physics

Rapier (`@dimforge/rapier3d-compat`, WebAssembly). The player is a kinematic capsule moved by
Rapier's character controller (walks, collides, steps up, jumps); other people are fixed
capsules for now. The ground is a fixed slab with walls at the edges of the field.
Pitfall: while grounded, never ask the character controller for a purely vertical downward move;
Rapier lets it sink through the ground. Leave staying on the ground to snap-to-ground.
For debugging, `window.mc.game` is the live `Game` (scene, physics, modules).

## Plans for scale and destruction (not built yet)

- **Many things**: people are instanced already (above). Cars and repeated props should follow the
  same way. With thousands of people their state should move to flat typed arrays, and asleep or
  far-away things should have no awake physics body.
- **Destruction**: when an object is hit hard enough, its instance is swapped for pieces, and
  those become Rapier bodies. How it breaks depends on the object and on where and how hard it
  was hit: fracture patterns around the impact point (several variants per object), loose parts
  (doors, wheels, roofs), dents for small hits, ragdolls for people. Pieces sleep, go static
  and fade within the detail level's budget. People are already built from named parts
  (`personModel.ts`) for this: a person who is hit leaves `batches` and gets real meshes.

## Testing

```bash
npm run typecheck && npm test && npm run test:e2e
```

`test:e2e` reuses whatever already answers on port 5174. If another checkout's dev server is
there, the tests run against **its** code; use another port.

Keep it to a few runs. Then ask the user to try it themselves (`npm run dev`) and say exactly
what to do and what they should see.
