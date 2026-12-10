# Savings City – After Dark: instructions for agents

Tampermonkey userscripts that add features (and mayhem) to the Savings City web app, plus a local
copy of that app to test them on. Before changing a script, read the index in `CONTEXT.md` and the
`docs/context/` files your change touches.

## Privacy (this repository is public)

- No real addresses: the app's host, API, logos, internal hosts. Use the placeholder
  `https://your-savings-city-host.example/` (every script's `@match`) or a root-relative path. Public
  hosts that are allowed (three.js, GitHub, this repo's `raw.githubusercontent.com` URLs, `example.com`
  …) are `ALLOWED_HOSTS` in `tools/check-privacy.js`.
- No personal or identifying data: names of people, teams, the company or its customers, e-mail
  addresses, user ids, real project names, real figures, real database ids. City data is anonymous:
  made-up project names, authors `Bouwer A`, `Bouwer B` …, scrambled figures.
- Private material you're given (prompts, files, logs, screenshots) is for doing the work only, never
  for the repo, a commit message or a PR. Found private data already committed? Stop and tell the user.
- `node tools/check-privacy.js` before every commit; the pre-push hook runs it too
  (`git config core.hooksPath .githooks`, set by `npm install`). Fix what it finds – the hook stays on.
  Real host and names for the check go in the git-ignored `.private-terms`.

## Conventions

- One script per feature, `savings-city-<feature>.user.js`. Settings are constants at the top;
  comments in English, UI text in Dutch.
- `app/` is the anonymised real app: never edit its bundles. Replace them only when a developer hands
  you new app files: follow `docs/updating-app.md`.
- New shared needs (hooks, traps, borrowed classes) go into the core, not into each script.
- Keep `README.md` (script table) and the `docs/context/` files current, but minimal: a short line
  per change, only what the next agent can't read from the code. No release-history prose.

## Releases

Every script change is a release, checked by CI (`npm run check:version`): bump the script's
`@version`; set the loader's `@version`, every `?v=` on its `@require` lines and its console line to
the new loader version; update `README.md`.

## Testing

Test in the test city first (`/test`: 3 buildings, 100 still people, officers, parked cars, seeded
random, fixed frame step – the same on every run), a few runs, then hand over to the user.

```bash
npm install                          # once per worktree (Playwright)
node local/server.js --port 8123 &   # port taken? use another and set TEST_URL=http://localhost:<port>/
node local/test-run.js --plugins core,walk-mode,residents,cops --walk 7,1.6 --look 5,0.05,0.2 \
  --do "scResidents.blast(5, 0.2, 0.6, 2.5, 8, 0.3)" --at 0,1,3 --out <scratch>/run
```

- Load only the scripts the change needs (`--plugins`); other setups through URL options
  (`--query "people=40&cops=0"`), see `docs/context/testing.md`.
- Wait in game time (`--at`, `scTest.wait(s)`), never long wall-clock timeouts.
- Check counts, events and `[pageerror]` lines, not pixels. On the third tweak-and-rerun round for
  the same thing, stop and ask the user.
- Headless Chromium won't start? Open the same URL in the in-app browser, show its pane (a hidden
  page gets no frames: waits hang) and set up with `await scTest.walk(x, z, [lx, ly, lz])`.
- Read state with JavaScript first. Screenshots are costly: take one only to judge a look that
  numbers can't show, at `scale: 0.5`, and as few as possible (one per look, not per tweak).
- The full city (`/`, or `/big-test-city` with 4×) only for what the test city can't show:
  performance, highways, water, auto layout. One check.
- Finish by asking the user to test in their own browser: say exactly what to try and what they
  should see. Their report decides what's next.
