# Savings City – After Dark

Tampermonkey userscripts that add mayhem to the Savings City web app: walk through the city in first
person, residents who panic and scream, cars that explode, a rocket launcher, a flamethrower, police who shoot
back, a black hole grenade, a freeze ray, a Balloonator, a nuke, a giant monster, a meteor shower, an alien invasion, cars you can steal and drive, a billboard to shoot to pieces, public buildings to blow up (a town hall, a church, a mosque, a stadium, …) – and a
bodycount. They hook into the app's three.js scene from the outside (no changes to the app itself);
everything happens only in your own browser – reload the page and the city is back as it was.

Want to try them without the real app, or work on them? The repository also holds a copy of the
app and a local server: see [Running the app locally](#running-the-app-locally) and
[Development](#development).

## Installing

### All scripts at once (recommended)

1. Install [Tampermonkey](https://www.tampermonkey.net/).
2. Install the loader: open
   [`savings-city-after-dark.user.js`](https://raw.githubusercontent.com/Pixelfest/savings-city-after-dark/main/savings-city-after-dark.user.js)
   and Tampermonkey offers to install it.
3. **Set the app's address once:** in the loader, replace
   `// @match        https://your-savings-city-host.example/*` with the address of your Savings City
   app (keep the `/*` at the end), or add the address under the loader's *Settings →
   Includes/Excludes → User matches* in Tampermonkey.
4. **Updates:** every new release gets a new loader version, and the loader then fetches all
   scripts fresh. Tampermonkey checks for script updates on its own (Settings → *Script Update* →
   *Check Interval*); to get a release right away, use **Check for userscript updates** in the
   Tampermonkey menu, or open the loader link above again and install it over the old one.
   The browser console shows which loader version is running: `[Savings City After Dark] loader x.y`.
   Remove the scripts you installed one by one, or they run twice.

The loader contains every script below. To leave one out, delete its `@require` line in the loader.
Keep the core and buildings: almost every script needs the core (only the bodycount and billboard don't), and the rocket launcher, the monster, the nuke, the meteor shower, the alien invasion and the public buildings also need buildings.

Set the address under *User matches* rather than editing the loader: once you edit the loader,
Tampermonkey stops updating it, and then the scripts it loads don't update either.

### Scripts one by one

Add each `.user.js` file separately (Dashboard → `+` → paste, or drag the file in) and set the
`@match` address in every one. They don't update by themselves. Always install the core (every script
except the bodycount and billboard needs it), and the buildings script too for the
rocket launcher, the monster, the nuke, the meteor shower or the alien invasion. The order in Tampermonkey's list doesn't matter.

Settings are constants at the top of each script; the most useful ones are also sliders in the
settings popup (the menu button with the sliders icon): detail when things break (5 steps, each
doubles the pieces – prettier, heavier), blood (1–16× as much spatter), rockets before a building collapses, how many people walk the streets (the crowd slider),
the car's top speed, and the graphics settings: pixel-art windows, winter, day and night, shadows, light from explosions, ambient occlusion, outlines, light shafts (with their haze), lens effect, reflections (windows, water, wet streets), facade relief, rooms behind the windows, sun glints, tilt-shift, lively night windows, light from the ground, cloud shadows, swaying trees, the mountains around the city and pixel size, and the camera (orthographic or perspective). All sounds follow the app's own sound button (mute and volume).

| Script | Needs | What it does |
|---|---|---|
| `savings-city-core.user.js` | – | Shared base for the Savings City scripts: the app's scene and renderer, three.js classes, city data, traffic, sound, one frame loop, dust and the damage bus, the settings popup and the disasters menu. Install it first; other scripts build on it. |
| `savings-city-buildings.user.js` | core | Shared building destruction for the Savings City scripts: buildings turn into solid chunks (facade outside, concrete inside) that can be blasted into craters, collapse from an impact or be pushed over. Used by the rocket launcher, the monster and the nuke. Needs the core script. |
| `savings-city-graphics.user.js` | core | Graphics settings in the settings popup (needs the core): winter on/off, day and night or always day/night, shadows, explosions that light up the city and cast shadows, ambient occlusion, outlines, light shafts and their haze, lens effects, window reflections, window relief, rooms behind the windows and bigger pixels. |
| `savings-city-textures.user.js` | core (graphics: relief and reflections on top) | Pixel-art windows on the city's buildings (needs the core): one of six designs per building (sash, Georgian, casement, office, French doors, square), drawn at a pixel per centimetre with a frame colour per building, the glass staying the app's own. Setting "Pixelramen" (Uit / Laag / Hoog). |
| `savings-city-auto-layout.user.js` | core | Shows the city rearranged like a real town: a main boulevard from the welcome sign with the tallest buildings along it and a city park in the middle of it, city blocks around it, smaller buildings outward, every street part of a loop (no dead ends), no water. View only – nothing is saved to the server. |
| `savings-city-mountains.user.js` | core (walk mode for collisions) | Surrounds the city with low-poly mountain ranges, so the world no longer ends in an endless green plane. Green foothills, grey rock and snowy peaks (more snow in winter), hazy in the distance. They follow the city when it grows, and walk mode (and cars, police, …) can't go through them. Needs the core script. |
| `savings-city-camera.user.js` | core | A freer overview camera (needs the core): zoom much further in and out, turn and tilt the view with the right (or middle) mouse button and keep it there, and a choice between the app's orthographic view and a perspective one. |
| `savings-city-car-tyres.user.js` | core – not in the loader | Makes car tyres stick out slightly from the car body (no more flicker) and optionally round. |
| `savings-city-walk-mode.user.js` | core | Adds a "Lopen" button: walk through the city in first person. Mouse to look, WASD to walk, Shift to run, scroll wheel for weapons (a number key again: the next weapon under that number), , and . for speed, R/F up and down (to 500 m), V for a top-down view, I for all keys, Esc to stop. |
| `savings-city-residents.user.js` | core (buildings: walls for people running away) | The app's people (who walk the sidewalks, cross at junctions and go in and out of buildings) now react to everything: shot, blown up, set alight, run over, buried. Panicking people scream and run straight away from the danger, across streets and lawns. People stroll in the parks. A density slider. |
| `savings-city-rocket-launcher.user.js` | core, walk mode, buildings | Adds a rocket launcher to walk mode. Residents and cars are blown apart, walls get holes blown in them. |
| `savings-city-flamethrower.user.js` | core, walk mode, residents | Adds a flamethrower to walk mode (hold the mouse button): a roaring stream of fire that sets residents alight – they run screaming, fall and writhe, and burn to death (a charred body stays), setting others on fire. |
| `savings-city-cops.user.js` | core | Shoot in walk mode and nearby police cars stop: two officers get out and shoot back. You have 10 hearts; lose them all and you die. Hit? Hamburgers drop on the sidewalk: walk over one to fix a heart. |
| `savings-city-heli-crane.user.js` | core, walk mode | In walk mode the helicopter and the construction cranes can be destroyed: 2 shots or a rocket. The helicopter explodes and spins down, the crane topples over. |
| `savings-city-drive.user.js` | core, walk mode | In walk mode, walk up to a car and press E: the driver runs off and you drive it (W/S gas and brake, A/D steer, Shift handbrake, Space the Tesla jump (a barrel roll on rocket thrusters, like the app's selected car), E to get out; the camera follows behind the car). Bump into other cars, run people over; buildings, trees, lamps and fountains stop you. |
| `savings-city-landmarks.user.js` | core, buildings | Fills open spaces in the city with public buildings in the app's own style: a town hall, a church, a mosque, a library, a cinema, a small football stadium, a hospital, a fire station, a police station, a school, a windmill, two statues, a glass-topped tower in the centre (the tallest building + 10 m), a sports hall, two supermarkets and a discount supermarket, a furniture warehouse, a burger place, a fried-chicken place and a classic hamburger restaurant (no names or logos), a car park, a market, a pool, two petrol stations whose pumps blow up in a giant fireball, a water tower, and shops, cafés, parks (one for every ten buildings), playgrounds and kiosks in the gaps between the buildings, and with the auto layout a big city park in the centre (a fountain, a pond with a bridge, paths, bushes and trees, people strolling). All of them can be destroyed like the app's buildings. Needs the core and buildings scripts. |
| `savings-city-services.user.js` | core (landmarks, residents, walk mode bring it to life) | Life around the public buildings: cars come and go at the petrol stations and car parks, people walk in and out. Ambulances, fire engines, a police patrol and a refuse lorry drive round the city; wound someone and an ambulance comes with its siren on and takes them away; now and then a hearse fetches the dead. |
| `savings-city-billboard.user.js` | walk mode | In walk mode the big "Savings City" billboard can be destroyed: every shot knocks a piece out of it, rockets blow holes in it and can take out its posts, and whatever is no longer held up falls down. |
| `savings-city-bodycount.user.js` | – | Counts the dead (shot, run over, blown up, buried under collapsing buildings, officers too) as "FTE bespaard". |
| `savings-city-nuke.user.js` | core, buildings | ☢ in the disasters menu: pick a yield and a target, after a 10 second countdown a nuclear bomb goes off. Flash, shockwave, buildings blown to pieces, a crater that swallows what stood there and the cars that drive into it, mushroom cloud, camera shake. As many bombs as you like. Only in your browser – reload to rebuild. |
| `savings-city-skinner.user.js` | core, walk mode, residents (cops for officers) | Adds a sci-fi skinner to walk mode (click): whoever it hits – a resident or a police officer – loses their skin in a flash of energy: it is ripped off and sucked into the gun. The insides and bones are visible for a second, then all the parts fall in a heap on the floor, as if the skin was the only thing holding them together. |
| `savings-city-yuletide.user.js` | core, walk mode, residents (cops for officers) | Adds a yuletide grenade to walk mode (click to throw): a little Christmas tree that goes off the moment it hits the ground, throwing out a ring of green sprinkles that shows how far it reaches. A Christmas tree grows out of everyone within 10 m and tears them apart: their organs hang in it as baubles, their bowels are the garland, their head goes on top, and the blood splatters on the ground. |
| `savings-city-blackhole.user.js` | core, walk mode, residents (buildings, cops) | Adds a black hole grenade to walk mode (click to throw): a dark marble that rolls to a stop and opens into a black hole with a glowing accretion disk. It pulls in people, police officers, cars, trees, lamps, benches and building chunks on a growing spiral – people stretch into long strands as they cross the horizon – and after a few seconds it collapses and spits everything back out, mangled. |
| `savings-city-cryo.user.js` | core, walk mode, residents (cops for officers) | Adds a freeze ray to walk mode (hold the mouse button): a frosty blue beam that freezes people solid in mid-step – ice statues in their own colours – while the people around them panic. Shoot a statue, drive into it or bump into it and it shatters into chunks of ice with red inside that slide across the street and melt into pink puddles. Cars in the beam ice over, lose grip and slide into whatever is ahead. Frozen officers keep their guns raised. |
| `savings-city-balloon.user.js` | core, walk mode, residents (cops for officers) | Adds the Balloonator to walk mode (click): a dart gun that shoots small ampoules. Whoever is hit bloats up into a sphere with a puffy head, floats up into the sky, and about 8 m up, 10 seconds later, bursts – their insides and a lot of blood rain down on the street below. |
| `savings-city-c4.user.js` | core, walk mode, residents (rocket launcher for the fireball, buildings for craters) | Adds bricks of C4 to walk mode: click to stick a brick on a wall, the street or a roof – point at a brick and click to stack the next one onto that face, like building blocks. Right-click sets off every stack; the bigger the stack, the bigger the fireball, the crater and the number of hits on the building. |
| `savings-city-monster.user.js` | core, buildings | 👾 in the disasters menu releases a giant green monster with round glasses that walks into the city and smashes buildings into solid chunks. Only in your browser – reload to rebuild. |
| `savings-city-meteors.user.js` | core, buildings (residents, walk mode, cops) | ☄ in the disasters menu: a shower of 10–40 burning meteors falls on the city at one angle. They smash through whatever is in their way, leave burning craters, and badly damaged buildings collapse. Only in your browser – reload to rebuild. |
| `savings-city-aliens.user.js` | core, buildings (residents, cops) | 👽 in the disasters menu: retro flying saucers come over the city and attack for 10 seconds. Green laser beams blast holes in the buildings (at most 4 per building), thin red beams vaporize half of the people into rising, shrinking particles in their own colours. Then the saucers fly off. Only in your browser – reload to rebuild. |
| `savings-city-snap.user.js` | core (residents, cops) | 🫰 in the disasters menu: a snap of the fingers and a flash – over the next 20 seconds half of the people slowly crumble into brown dust that drifts on a soft wind, sinks to the ground and disappears. Only in your browser – reload to rebuild. |
| `savings-city-worms.user.js` | core (buildings, landmarks, residents, walk mode, rocket launcher, cops) | 🪱 in the disasters menu: 3 giant earthworms tunnel in from afar pushing up the earth, roam the city for 30 seconds breaching and diving through buildings, cars, gas stations and people, then burrow away. A rocket shot blows a hole through one and freezes it dead. Only in your browser – reload to rebuild. |

Some work together (walk mode + residents + rocket launcher + flamethrower + cops + helicopter/cranes + billboard + drive;
the rocket launcher, the monster and the nuke share damaged buildings; the bodycount counts what the others
report). Each script's header comment explains how it works.

## Running the app locally

This repository contains a copy of the Savings City app (`app/`) and a small local server
(`local/`), so you can run the city with all scripts on your own machine – no Tampermonkey and no
access to the real app needed. The city comes from `local/city.json`, an anonymous example city.

**Needs:** [Node.js](https://nodejs.org/) 18 or newer. Nothing to install for the server itself.

```bash
git clone https://github.com/Pixelfest/savings-city-after-dark.git
cd savings-city-after-dark
node local/server.js
```

(or `npm start`). Then open:

- http://localhost:8080/ – the city with all scripts,
- http://localhost:8080/plugins – tick the scripts you want and open the city,
- or choose them in the address: `http://localhost:8080/?plugins=walk-mode,residents`
  (`?plugins=` = no scripts at all, the plain app).

Options:

| Option | What it does |
|---|---|
| `--port 9000` | Another port (default 8080, or `$PORT`). |
| `--city other.json` | Another city file (the `/api/city` format). |
| `--test-city other.json` | Another city file for the test city (below). |
| `--plugins nuke,monster` | The scripts loaded when the address has no `?plugins=` (default: all). |
| `?date=2026-07-01`, `?time=22:00`, `?timelapse=60` | In the address: date, time and clock speed, as in the real app (the graphics script sets these itself for winter and day/night). |

Edits you make in the app (placing projects, roads, …) are kept in memory until the server stops;
`city.json` is never written. The scripts are served straight from the repository, so after editing
a script just reload the page. The loading-screen images aren't in the copy (shown blank), and the
font comes from Google Fonts when you're online.

### Test city

http://localhost:8080/test (with the same `?plugins=`, or the "Open teststad" button on `/plugins`)
opens a small city that is the same every time, for quick and repeatable testing:

- 3 buildings (small, medium, large) inside a ring road (`local/test-city.json`),
- 100 people standing still in rows on the sidewalks of the north and south road,
- 8 police officers in a row along the east road (with the cops and walk mode scripts; they appear
  the first time you start walking),
- the 6 cars parked nose to tail on the south road,
- a summer afternoon that stands still and a seeded random generator; in automated runs
  (Playwright) also a fixed frame step.

Nothing walks or drives until something happens to it (a shot, a blast, a fire). Every load of
`/test` starts again from the same city (edits are kept only until the next load) and doesn't
touch the normal city. A red badge at the bottom left shows you're in the test city.

| In the address | What it does |
|---|---|
| `?seed=2` | Another random sequence (default 1). Same seed, same run. |
| `?people=40`, `?cops=0` | How many people (up to 200) and officers. |
| `?fps=60` | A fixed step: each frame is exactly 1/60 s, however long it took (default in automated runs; `?fps=0` = real time, the default in your own browser). |
| `?hold=0` | People and cars move as usual. |
| `?date=`, `?time=`, `?timelapse=` | Another moment (default 22 June 2026, 14:00, standing still). |

In the console, `scTest` has the people, officers, cars and buildings, and `scTest.wait(seconds)` /
`scTest.frames(n)` wait in game time.

**Big test city:** http://localhost:8080/big-test-city (same `?plugins=`, or the "Open grote
teststad (4×)" button on `/plugins`) opens four copies of the example city in a 2 × 2 grid, joined
by roads: 372 buildings instead of 93, for performance tests and many buildings. It's built in
memory from `local/city.json` when the server starts (`local/big-city.js`); edits last until the
server restarts and don't touch the normal city.

`local/test-run.js` runs one repeatable test there headless: it opens the test city with the chosen
scripts, can start walking and stand somewhere, runs an action at a known random state, and saves
screenshots at set game times plus a JSON report of what happened (deaths, kills, blasts):

```bash
node local/test-run.js --plugins core,walk-mode,residents,cops --walk 7,1.6 --look 5,0.05,0.2 \
  --do "scResidents.blast(5, 0.2, 0.6, 2.5, 8, 0.3)" --at 0,1,3 --out /tmp/run
```

### Screenshots without a browser

`local/shot.js` opens the local city in headless Chromium and saves a PNG – handy for checking a
change (and for agents). It needs Playwright: `npm install` and `npx playwright install chromium`
once (or use a global Playwright install).

```bash
node local/server.js --port 8123 &
node local/shot.js 'http://localhost:8123/?plugins=core,graphics' city.png --wait 15000
```

`--eval "js"` runs code in the page before the screenshot, e.g.
`--eval "scCore.menu.open()"` (the Rampen menu). On the test city
(`http://localhost:8123/test?plugins=…`) it first waits until the test scene is set up.

## Development

- `CONTEXT.md` – how the app works internally and how the scripts hook into it. Read this first.
- `AGENTS.md` (and `CLAUDE.md`) – instructions for coding agents: conventions, releases, and how to
  bring in a newer version of the app.
- `app/` – an anonymised copy of the app (`Savings City.html` and `Savings City_files/`: minified JS
  bundles, including the lazily loaded 3D code `CityCanvas-*.js`, CSS, logo). It's all in the
  repository; the local runner serves it. Reference only – don't edit the bundles.
- `local/city.json` – the anonymous example city; `local/test-city.json` + `local/test-scene.js` –
  the small test city (`/test`); `local/test-run.js` – one repeatable test in it;
  `local/big-city.js` – the big test city (`/big-test-city`, 4 × `city.json`).
- How changes are tested: first in the test city, then by you, for real, in the browser – see
  `docs/context/testing.md`.

When the real app changes, a developer can hand the newest app files to an agent; how to bring
them in (anonymised): `docs/updating-app.md`.

### Privacy

This repository is public. It must never contain the real app's address or anything that could
identify a person or the organisation behind it (only public libraries and placeholder addresses
such as `example.com`). A guard (`tools/check-privacy.js`) checks this; turn it on so it runs
before every `git push` from your own clone (`npm install` does this too):

```bash
git config core.hooksPath .githooks
```

`npm run check` runs it together with the syntax and version checks (as CI does).

To also check for the real address and names, list them in a file `.private-terms` (one per line)
in your own copy; it's git-ignored and never leaves your machine.

### Releases

Bump the changed scripts' `@version`, then the loader's `@version`, every `?v=` on its `@require`
lines and its console line to the new release number (`npm run check` says what's missing), and
commit as `Release X.Y: …`. Tampermonkey then picks up the new loader and fetches all scripts again.
