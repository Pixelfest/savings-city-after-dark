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

## Controls

| | |
|---|---|
| Always | **V** first person / top view · **P** pause · **.** one step while paused · **T** slow motion · **[ ]** slower / faster · **G** grid · **H** help |
| Top view | WASD / arrows or drag: pan · right-drag: rotate and tilt · wheel: zoom · Q / E: rotate · O: orthographic · F: find yourself |
| First person | click to capture the mouse · WASD walk · Shift run · Space jump · Esc release the mouse |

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
