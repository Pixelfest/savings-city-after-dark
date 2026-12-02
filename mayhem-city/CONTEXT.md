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

## Layout

| Path | What |
|---|---|
| `src/core/` | No DOM. `clock.ts` (simulation clock), `rng.ts` (seeded random), `city.ts` (city file format + validation), `citySource.ts` (where city files come from), `detail.ts` (detail levels and budgets), `module.ts` (the module interface), `world.ts` (clock + rng + Rapier + scene + modules). |
| `src/world/`, `src/people/`, `src/player/` | Modules: ground, other people, you. |
| `src/game/` | The page side: `game.ts` (ties it together), `loop.ts` (the only real-time code), `cameraRig.ts`, `renderer.ts`, `input.ts`, `hud.ts`. |
| `src/scenarios/` | Test scenarios (city file + setup), opened with `?scenario=`. |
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

## Simulation clock

`SimClock` has a base step of 1/60 s and a time scale (0…4). Slow motion makes the steps smaller
(`step = 1/60 × timeScale`) instead of skipping frames, so it stays smooth; fast forward runs
more steps per frame (at most 8). Tests start with `?paused=1` and call `mc.step(n)` /
`mc.wait(seconds)`: same seed + same steps + same input = the same snapshot.

## Physics

Rapier (`@dimforge/rapier3d-compat`, WebAssembly). The player is a kinematic capsule moved by
Rapier's character controller (walks, collides, steps up, jumps); other people are kinematic
capsules for now. The ground is a fixed slab with walls at the edges of the field.
Pitfall: while grounded, never ask the character controller for a purely vertical downward move;
Rapier lets it sink through the ground. Leave staying on the ground to snap-to-ground.
For debugging, `window.mc.game` is the live `Game` (scene, physics, modules).

## Plans for scale and destruction (not built yet)

- **Many things**: intact people, cars and repeated props become `InstancedMesh`es with
  per-instance colour and scale; their state lives in flat typed arrays. Asleep or far-away
  things have no awake physics body.
- **Destruction**: when an object is hit hard enough, its instance is swapped for pieces, and
  those become Rapier bodies. How it breaks depends on the object and on where and how hard it
  was hit: fracture patterns around the impact point (several variants per object), loose parts
  (doors, wheels, roofs), dents for small hits, ragdolls for people. Pieces sleep, go static
  and fade within the detail level's budget. People are already built from named parts
  (`personModel.ts`) for this.

## Testing

```bash
npm run typecheck && npm test && npm run test:e2e
```

Keep it to a few runs. Then ask the user to try it themselves (`npm run dev`) and say exactly
what to do and what they should see.
