# Updating the app files (only when a developer asks)

The app files in `app/` and the test city in `local/` are already in the repository; developing
and testing needs nothing else. Only when a developer hands you newer files from the real app (a
"Save page as" folder, files from DevTools → Network such as `index-*.js`, the lazily loaded
`CityCanvas-*.js`, `index-*.css`, `logo.webp`, or an `/api/city` dump) do you update them – by
hand, following these steps. Keep the given files outside the repository (a scratch folder, or
`incoming/`, which is git-ignored).

1. **Bundles and CSS:** copy the new `index-*.js`, `CityCanvas-*.js`, `index-*.css` (and
   `logo.webp` / `css2` if they changed) into `app/Savings City_files/` and delete the old
   bundles with the same name prefix, so there is exactly one build (the local runner takes the
   `index-*.js` / `index-*.css` it finds). Don't change their code. Search them for addresses
   (`grep -oE 'https?://[^"\x60 ]+'`): if a bundle contains the real host or another private
   address, stop and ask the developer what to do.
2. **HTML:** replace `app/Savings City.html` with the new one, then anonymise it:
   - every absolute URL to the real host (the "saved from url" comment, favicon, preloaded logos,
     …) → `https://your-savings-city-host.example/…`;
   - `./<name>_files/` paths → `./Savings City_files/` (rename the folder references if the page
     was saved under another name), and point the bundle references at the bundles in step 1;
   - the rendered page inside `<div id="root">`: real project names → made-up ones (like the test
     city's: "Snelle Exportscript"), people's names → `Bouwer A`, …, totals (hours saved, AI
     costs) and other real figures → the test city's values or made-up ones;
   - anything else that identifies the organisation or a person.
3. **City dump** → `local/city.json` (one project per line, `roads`, `revision`), per project:
   a fresh UUID for `id` (keep nothing from the real ids), a made-up `name`, `description`
   `Voorbeeldproject (geanonimiseerd).`, `authors` → `Bouwer A`, `Bouwer B`, … (the same person
   keeps the same letter), `link` → `https://example.com/` or `null`, `time_estimated_no_ai`,
   `time_spent_ai`, `budget_spent` × a random 0.7…1.3, rounded. Keep `gx`, `gy`, `facing`,
   `color`, dates, `open_for_placement` and `roads` (the city's shape).
4. Run `node tools/check-privacy.js` (with the real host and names in `.private-terms`, so it
   checks for them too) and fix whatever it finds.
5. See what changed in the app (`git diff --stat app/`; grep the new bundles for the shapes
   `docs/context/` mentions, e.g. the helpers the core finds by code shape), fix the scripts that
   broke (minified names change every build; find things by shape/strings), bump their versions,
   and test with the local runner.
6. Update `docs/context/app.md` (bundle names and dates) and the topic files for what changed, and `README.md`, then commit.
