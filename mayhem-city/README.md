# Mayhem City

A low-poly city sandbox where everything can be destroyed, built step by step. three.js for
graphics, Rapier for physics, TypeScript, Vite. It will take over the features of the Savings
City userscripts in this repository, built into the app itself.

## Run

```bash
cd mayhem-city
npm install
npx playwright install chromium   # once, for the browser tests
npm run dev                        # http://localhost:5173
```

URL options: `?scenario=empty&seed=7&detail=low&view=fps&projection=ortho&paused=1`.

**Scenario picker:** `http://localhost:5173/scenarios.html` (also the "Scenarios" link in the
game). Scenarios: `empty`, `shooting-range`, `wounds`, `man-styles`, `woman-styles`, `neutral-styles`, `boy-styles`,
`girl-styles`, `child-styles`, `hair-and-hats`, `town-voronoi` (a generated old town with streets
and about 100 lots; `&seed=2` gives another), `crowd-300`, `crowd-600`, `crowd-4000`.
`&personStyle=` gives everyone that model fits, you included: `classic`, `jointed`, `soft`,
`cartoon` (men), `casual`, `dress`, `sporty` (women), `hoodie`, `tunic`, `jacket` (neutral),
`boy-shorts`, `boy-cap`, `boy-sport`, `girl-dress`, `girl-ponytail`, `girl-dungarees`, `kid-bowl`,
`kid-hoodie`, `kid-beanie`.
`&lod=<metres>` sets how far away people are drawn as simple boxes (`0`: everyone, `10000`: nobody).

## Controls

| | |
|---|---|
| Always | **V** first person / top view · **P** pause · **.** one step while paused · **T** slow motion · **[ ]** slower / faster · **G** grid · **H** help |
| Top view | WASD / arrows or drag: pan · right-drag: rotate and tilt · wheel: zoom · Q / E: rotate · O: orthographic · F: find yourself |
| First person | click to capture the mouse, Esc to release it · WASD walk · Shift run · Space jump · left click shoot · right click reload |

**Damage:** a head shot kills, two shots in the body kill, and a hit arm, hand, leg or foot is
blown off. Without a leg part someone falls and crawls away; with an arm part gone or one body
shot they panic and run; with two parts gone they die. Children cannot be wounded; they run from
gunfire.

The detail level (low / medium / high / ultra) is in the top right and is remembered.

## Test

```bash
npm run typecheck
npm test            # unit tests (vitest), no browser
npm run test:e2e    # browser tests (Playwright), starts its own dev server on :5174
npm run test:all    # all three
```

Browser screenshots go to `test-results/`. How the code is put together, and the rules every
change follows, are in [CONTEXT.md](CONTEXT.md).
