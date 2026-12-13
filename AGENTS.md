# Savings City – After Dark: instructions for agents

Tampermonkey userscripts that add features (and mayhem) to the Savings City web app, plus a local
copy of that app to test them on. Before changing a script, read the index in `CONTEXT.md` and the
`docs/context/` files your change touches.

## Privacy (this repository is public)

- No real addresses: the app's host, API, logos, internal hosts. Use the placeholder
  `https://your-savings-city-host.example/` (every script's `@match`) or a root-relative path. Public
  hosts that are allowed are `ALLOWED_HOSTS` in `tools/check-privacy.js`.
- No personal or identifying data: names of people, teams, the company or its customers, e-mail
  addresses, user ids, real project names, real figures, real database ids. City data is anonymous:
  made-up project names, authors `Bouwer A`, `Bouwer B` …, scrambled figures.
- Private material you're given (prompts, files, logs, screenshots) is for doing the work only, never
  for the repo, a commit message or a PR. Found private data already committed? Stop and tell the user.
- Real host and names for the check go in the git-ignored `.private-terms`.

## Conventions

- One script per feature, `savings-city-<feature>.user.js`. Settings are constants at the top;
  comments in English, UI text in Dutch.
- `app/` is the anonymised real app: never edit its bundles. Replace them only when a developer hands
  you new app files: follow `docs/updating-app.md`.
- New shared needs (hooks, traps, borrowed classes) go into the core, not into each script.
- A fact lives in one place: the code when it can (weapon keys: walk mode's `WEAPON_SLOTS`), else
  one doc. Point to it; never restate it.

## Docs are a rulebook, not a log

`README.md`'s script table and `docs/context/` describe how things work **now**: the rules, the
gotchas, the reasons the code can't tell. A change edits the line it makes wrong, adds a line only
for a new rule, and deletes what no longer holds. History (versions, "since", "fixed", "before")
lives in git. A doc that grows every release is wrong.

## Releases

Every script change is a release: bump the script's `@version`, then the loader's `@version`, every
`?v=` on its `@require` lines and its console line. `npm run check` (privacy, syntax, versions;
also run by CI and, privacy only, the pre-push hook) says what is missing. Run it before every commit.

## Testing

Test in the test city (`/test`: 3 buildings, 100 still people, seeded random, fixed frame step) a few
runs, then hand over to the user. How: `docs/context/testing.md`.

- Wait in game time (`scTest.wait(s)`), never wall-clock timeouts. Check counts and events with
  JavaScript; take a screenshot (`scale: 0.5`) only to judge a look, one per look.
- On the third tweak-and-rerun round for the same thing, stop and ask the user.
- Finish by asking the user to test in their own browser: say exactly what to try and what they
  should see. Their report decides what's next.
