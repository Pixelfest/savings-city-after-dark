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
the car's top speed, and the graphics settings: winter, day and night, shadows, ambient occlusion, outlines, light shafts (with their haze), lens effect, reflections (windows, water, wet streets), facade relief, sun glints, tilt-shift, lively night windows, light from the ground, cloud shadows, swaying trees and pixel size. All sounds follow the app's own sound button (mute and volume).

| Script | Version | What it does |
|---|---|---|
| `savings-city-core.user.js` | 1.12 | Shared base, install it first. Adds a settings button (sliders icon) to the menu: one popup for every setting, with two tabs since 1.12 – **Graphics** (Beeld, Licht · Tijd en seizoen, Natuur en weer, Nevel) and **Overig** (Scherm, Stad · Vernielen), the last tab used is remembered – settings that don't apply right now are hidden, e.g. the haze unless the sun's light shafts are on), colour pickers too, with sliders, on/off switches and choice buttons the scripts add (settings that only apply after a reload turn the Klaar button into "Klaar · herladen"). **Menu's van de app verbergen**: the app's panels on the left (totals, project list) and at the bottom (new project, roads, water) are gone, clicking a building opens no details and the keys 1, 2 and 3 do nothing. A **Rampen** button (flame icon) opens one dropdown for the monster, the meteor shower, the alien invasion, the snap and the nuke (red while one of them is going on) – detail when things break (5 steps, each doubles the pieces: prettier, heavier), blood (1, 2, 4, 8 or 16× as much spatter), rockets before a building collapses, how many people walk the streets (the crowd slider), the car's top speed – remembered in the browser. Also: the app's scene, renderer and camera, three.js classes, city data, traffic, sound (follows the app's sound button), one frame loop, smoke and dust (solid low-poly puffs, one draw call per kind: car fires, rockets, collapsing buildings, the monster; also the app's own exhaust puffs) that shrink away by 30 m up, and the damage bus (`scCore.damage(...)`) that weapons and disasters use to break things. Lights out: at night a destroyed building's lights go out (the glow around it, its Christmas lights, the windows of its rubble), and explosions break the street lamps in their reach. Nothing else visible on its own. Fixed: on a summer day (no unlit material in the app's scene to borrow) the black hole grenade did nothing and the skinner made people vanish; the core now supplies an unlit material itself. Smoke can now climb higher than 30 m (per puff), for the rocket's smoke column. |
| `savings-city-buildings.user.js` | 1.14 | Solid buildings, shared by the rocket launcher, the monster and the nuke (needs the core): buildings turn into chunks with the facade outside and concrete inside (at most ~800 per building: big buildings get bigger chunks), get craters, collapse from an impact or are pushed over, with dust rolling out; cutting runs in a background worker (the page doesn't stutter), a hit that arrives earlier waits for it. Where a rocket is about to hit, the chunks on the side facing you are cut again much smaller (a crater of many small pieces, a fixed maximum that follows the detail setting), and rockets at the same spot dig deeper. People keep away from the rubble. A building that comes down goes dark at night: no glow around it, no Christmas lights, no lit windows in the rubble. Gravity wells for the black hole grenade: chunks peeled off the side facing it, pulled in on a spiral, stretched, swallowed and spat back out. New setting **Gebouwen bij vernielen**: *Massief* (as before) or *Vloeren en muren* – buildings are hollow, built of storeys: outer walls (facade outside, plaster inside) on concrete floor slabs, with a concrete core in wide buildings. A crater shows the floors and the dark inside; the rubble is broken slabs and wall panels that pile up into a heap (what lay on a piece that's taken away drops), and jagged wall stumps stay standing. Applies to buildings hit after the change (no reload); the nuke follows it too. Inside a building: white-grey plaster walls, light ceilings, floors of wood, concrete or tiles; broken concrete is grey (not the facade's colour). Rubble heaps rise with the amount of rubble to at most about 5 m, and pieces no longer pop up out of a heap; a collapsing building gives way from the top as the rubble reaches each storey. **Collapse that spreads** (both models): after every hit the building is checked again every fifth of a second. What's no longer held up falls, and what has to carry too much (the load of what's above shifts to the walls around a hole, rubble landing on a floor pushes on it) gives way – so a hit can stop at a rough notch or keep growing, wider and up and floor by floor, until the whole building comes down. Sections fall as blocks, tipping over around the side that still holds them, and break up when they hit something. New setting **Stevigheid van gebouwen** (*Zwak*, *Normaal*, *Sterk*): how much a building can take before it gives way further. The checks run in the background (in the same worker that cuts the buildings), so a spreading collapse no longer makes the page stutter – most noticeable at high detail. Shots and rockets go through holes and hit what's inside (walk mode 1.39+). Lighter while rubble falls: pieces that have settled are left alone, only the moving ones are sent to the graphics card again. The graphics card moves the falling pieces itself (and their shadows): the page sends one small table of positions instead of every corner of every piece – about a tenth of the data while rubble falls. Fixed: rubble no longer stays floating in the air when the chunk it lay on (or was falling onto) is cut finer by a later hit – it drops onto the new pieces. |
| `savings-city-graphics.user.js` | 1.7 | Needs core. Graphics settings in the settings popup: **winter** (by date / on / off; snow and Christmas), **day and night** (real time / always day / always night; the page reloads for these two), **shadows** on/off, **ambient occlusion** on/off (added by this script – the app has none; darker corners where walls, roofs and the ground meet; daytime only, costs GPU; works with the app's bloom pass since 1.3; no smearing of moving things since 1.4; in walk mode since 1.7 a small radius, so it stays put when you turn), **outlines** on/off (dark lines along edges and corners, like a drawing or a scale model), **light shafts** (off / explosions only / sun and explosions: rays fanning out of the nuke's fireball, day and night; with the sun, the shadows of the buildings become shafts in a layer of haze – needs shadows, daytime, costs GPU), **Nevel (zonnestralen)**, a section of the settings popup shown while the light shafts include the sun (since 1.6; it was a separate floating panel): height, thickness, how dark it is in shadow, glow, its own colour, and wind that makes the haze drift in patches – shafts show best with movement, **lens effect** (off / at explosions / always: colour fringes and a slightly bulging lens, kicked up for a moment by every explosion), **reflections** (since 1.7; off / low / high / ultra: the city and the sky mirror in windows, wet streets and water, stronger at grazing angles – a reflection map around the camera, updated a piece every frame; higher is sharper and follows faster; ultra redraws two faces a frame at the highest resolution), **sharp shadows** (since 1.7; a 4096 shadow map, and in walk mode one that only covers the area around you), **sun in the glass** (since 1.7; a bright glint where the sun mirrors in windows, water and wet streets), **tilt-shift** (since 1.7; off / light / strong: from above the top and bottom of the view blur, so the city looks like a scale model), **lively windows at night** (since 1.7; lamps go on and off through the evening, warm and cool light, curtains, here and there a flickering TV), **light from the ground** (since 1.7; sunlight bouncing off grass and streets tints the bottom of walls), **cloud shadows** (since 1.7; off / light / cloudy: soft shadows drifting over the city), **trees in the wind** (since 1.7; the trees on open land sway a little), **wet streets** (since 1.7; off / wet / puddles: wet and drier stretches of road, rough wet asphalt with a dull, grainy sheen and smooth mirroring puddles, as after rain; at night the lamps' light gleams on the wet patches; not in winter), **glow at night** (since 1.7; normal / less / little / off: how far the app's bloom makes lamps, headlights and lit windows glow; default less), **mirroring water** (since 1.7; the water mirrors sky and city, with small ripples), **windows** (since 1.7; *Symmetrisch*, the default: an even frame all round, without the grey strip down the left – or as the app draws them), **relief on facades** (since 1.7; on/off: window frames and sills stand out and the glass sits back, each pane leaning a little so reflections break up window by window – best seen up close in walk mode; no extra textures, fades out from afar), **pixel size** (normal, 2×, 3×, 4×: bigger, blocky pixels like an old game, and lighter for the GPU). Replaces the season toggle (the app no longer reads `?winter=`). |
| `savings-city-auto-layout.user.js` | 3.0 | Needs core. Lays the city out like a real town, right next to the welcome sign (all water removed): a **main boulevard** (a divided road) runs from the sign into the city with the tallest buildings along it, city blocks around it, smaller buildings further out. Downtown (10+ floors) stands wall to wall, smaller buildings keep a tile apart. Only as many blocks as needed are used, small buildings fill the gaps, and every street goes around a block: no dead ends, one connected network. |
| `savings-city-car-tyres.user.js` | 1.5 | **Not loaded by the loader for now** (since 1.66). Needs core. Wider, optionally round tyres (no more flickering). Lighter: the fallback that repairs car models built without the fix stops once the fix is known to work. |
| `savings-city-walk-mode.user.js` | 1.43 | Needs core. First-person walk mode (WASD + mouse, `,`/`.` slower/faster, Esc to stop), start from a building's door (double-click it), or double-click open ground outside the city to start there, facing the city centre. You start with empty hands; scroll wheel (or Q, 0–9) picks a weapon: pistol, minigun, plus plugin weapons. Bullet holes; shot cars flee, or stop while the driver jumps out and runs; they explode (big blast, chain reactions, 1–2 dead inside, a column of black smoke rising and thinning out before 30 m). Destructible trees, street lamps (the road lamps, the lamps on squares and the tall lamps along highways; a fallen lamp's light goes out), benches and fountains. A sky that follows the app's clock (and the sun's shadows do too): blue by day, an orange-to-violet gradient at dusk and dawn, dark and starry at night. Shots (and rockets) at a building that's already in chunks hit its chunks: they go through holes and hit what's inside. The sun is in the sky: a disc of the real sun's size (with a soft glow) exactly where the light and shadows come from, white by day, orange and red as it sets, sinking below the horizon. R/F take you up to 500 m (faster the higher you are; above the roofs nothing blocks you), without roads flickering away up high. **V: top-down view** – fly over the city looking straight down (WASD flies, the mouse turns, R/F up and down; V again looks ahead). The sky also shows on a summer day now (it needed a material the app only had in winter or at night). Double-clicking a public building starts you on the sidewalk in front of its door (not inside it). Fixed in 1.43: knocking over a street lamp no longer puts out the light of every lamp in the city (only that lamp goes dark). |
| `savings-city-residents.user.js` | 2.7 | Needs core. Everyone walking the sidewalks is the app's own pedestrian (the app walks them: both sides of the street, crossings, doors, children, its crowd setting). When something happens to one, they're handed over to this script and react: shot, blown up, run over, buried, set alight. The **Drukte op straat** slider (2 = the app's own crowd, up to 4×; the app's crowd setting still applies) sets how many people there are. Panicking people run on the road network (not the app's walking), looking before they cross, and go into buildings now and then; they're removed when calm again and the app adds new ones (not after a nuke: the dead stay dead and the bodies stay, up to 4000). Out of the way of ground zero and rubble. They panic and scream, fall over, bleed, lose their heads on head shots and can be blown apart. People inside a building die when it comes down (or is nuked). They can catch fire (flamethrower; about 5 m outside where an explosion blows people apart, half of them): they run screaming for 1–5 seconds, fall and writhe on the ground for 5 seconds (weaker and weaker) and die there; the body burns on, the fire dies out and a charred, black body stays; whoever they touch catches fire too. The amount of blood follows the blood setting (and blood stays red on snow). Nobody walks on the highways (or on the roads that run into them), so nobody is run over there. Fixed: a child whose parent was caught while coming out of a door no longer freezes all the app's pedestrians. People are afraid of fire: they walk (or, close by, run) away from anyone burning, from burning bodies and from burning ground, and brushing past someone on fire doesn't always set you alight – so a fire no longer spreads through the whole crowd. Panicking people run a bit slower (2.2× walking speed instead of 2.8×). After a disaster the crowd is filled up again with new people walking out of doors, without the others changing colour or jumping elsewhere (that happened during long disasters like the snap). |
| `savings-city-rocket-launcher.user.js` | 1.12 | Rocket launcher for walk mode (key 3; needs walk mode 1.22+, core and buildings). Craters of solid chunks in buildings, there right away: while you aim, the building under the crosshair is already cut into chunks (and finer where the crosshair rests); after 7 hits the building comes down, starting at the last impact, with dust rolling out over the ground; cars and residents burst into parts. **Hollywood explosion:** a big fireball bursts out of the impact (away from the wall it hit), swells and rolls upwards, cooling from white-yellow through orange and red to soot and turning into black smoke; burning debris flies out on smoke trails, a ring of dust rolls over the ground, the screen shakes, and a burst of thick black smoke from the impact (sent up for about a second) floats high into the sky (~120 m), drifting with the wind. `scRockets.bang(x, y, z, n, opts)` takes the wall's normal (used by the alien invasion) and, since 1.12, `opts` `{ scale, puffs, embers, column, shake, life }` for bigger fireballs (the petrol pumps). |
| `savings-city-flamethrower.user.js` | 1.4 | Flamethrower for walk mode (key 4, hold the mouse button; needs walk mode 1.31+, core and residents 2.0+). A roaring stream of fire up to ~26 m that stops at walls and the ground and leaves black smoke; residents in it catch fire and burn to death. Cars in it catch fire after half a second: they stop, the driver jumps out burning, and a few seconds later the car explodes. Police officers catch fire too. |
| `savings-city-cops.user.js` | 1.18 | Needs core. Walk mode: shoot and the nearest police car stops, two officers get out and shoot back; now and then a police car comes along the roads from out of sight. Officers can be shot (head shots knock the head off), blown up, buried and set on fire (flamethrower, explosions, burning people: they run screaming, writhe on the ground and die there, leaving a charred body; they don't shoot meanwhile). Their aim is shaky: every officer has a steadier or shakier hand, the first shots are the worst, and from a distance they mostly miss (and miss wider). 10 hearts; each hit drops hamburgers on the sidewalks nearby – walk over one to fix a heart. When they're gone: "You died". The cryo gun freezes officers into ice statues, guns still raised. New setting **Politie** (settings popup, Stad): switch it off and no police come when you shoot – officers that are out go away and the hearts are hidden. |
| `savings-city-heli-crane.user.js` | 1.1 | Needs core. Walk mode: the helicopter and the construction cranes go down after 2 shots or a rocket – the helicopter explodes, spins down and burns, a crane topples over. |
| `savings-city-drive.user.js` | 1.7 | Needs core. Walk mode: walk up to a car and press E – the driver runs off and you drive (W gas, S brake/reverse, A/D steer, Shift handbrake, Space the Tesla jump – the app's barrel roll on rocket thrusters, also while driving –, H horn, E get out; a camera that follows behind the car; needs walk mode 1.26+). Top speed 80 km/h, smooth acceleration, braking and steering; traffic queues behind or overtakes a car you parked in a lane; your own parked cars (road, sidewalk, anywhere) can be taken again with E, before any traffic passing by; kerbs don't stop you, buildings, trees, lamps, benches and fountains do; other cars get bumped (no damage); people you hit are run over. |
| `savings-city-landmarks.user.js` | 1.4 | Needs core and buildings. **Public buildings** on open spaces in the city, in the app's own style: a town hall with a clock tower and Dutch flags, a church with a spire and a churchyard, a mosque with a dome and a minaret, a library with columns, a cinema with a marquee and posters, a small football stadium (pitch, goals, stands, floodlights, scoreboard), a hospital with a helipad and an ambulance, a fire station with a fire engine, a police station, a school with a playground, a windmill with turning sails, two statues (a person, and a rider on a horse), **a tower in the centre** (a stone base with a glass top that leans in on one side, a fin and landing pads – as high as the tallest building + 10 m), a sports hall, two supermarkets with a car park and a discount supermarket (a roof rising over the entrance), a multi-storey car park, a market, an outdoor pool and a water tower. **Chains, without their names or logos:** a furniture warehouse (a huge blue box with a yellow band, a yellow entrance, a big car park), a burger place (brown, an orange corner, a giant burger turning on a pole), a fried-chicken place (a red-and-white striped roof, a bucket turning on a pole) and a classic hamburger restaurant (brick, a red mansard roof, a tall pylon, a play area), each with a drive-through. The cars, vans, fire engine, ambulance, police car and tanker on the lots are the app's own car and van models (same size and look as the traffic); the multi-storey car park has storeys of the app's height. **Two petrol stations whose pumps explode:** shoot a pump (3 bullets; it sprays sparks first), hit it with a rocket or any other blast, drive into it, or bring the station down, and it goes up in a giant fireball (three stacked bursts, ~35 m across) that blows people apart, sets cars on fire, knocks over trees and lamps, smashes the canopy and sets off the pumps next to it one after the other – and the tanker, if one is filling the tanks; the spot keeps burning with a column of black smoke. **Between the buildings**: shops (wall to wall, striped awnings), cafés with terraces, parks with a pond and a bandstand, small green squares, playgrounds and kiosks – more of them in a bigger city, next to other buildings, cafés near shops, playgrounds and kiosks near parks. No names on the buildings (plain coloured signs). The models are closed underneath (no holes seen from below in walk mode). Each stands on a free lot with its front on a road – the town hall, church, library, cinema and statues near the centre, the stadium and the windmill towards the edge – and follows the layout (also with auto layout). Windows light up at night like the other buildings. All of them can be destroyed like the app's buildings: rockets, the monster, meteors, aliens, the black hole and the nuke. Setting **Openbare gebouwen** (Stad) turns them off. |
| `savings-city-billboard.user.js` | 1.0 | Walk mode: the big Savings City billboard breaks into pieces – every bullet knocks a piece out of it, rockets blow holes and can take out a post, and whatever is no longer held up (one post can't carry the whole width) falls down. |
| `savings-city-bodycount.user.js` | 1.1 | Counter (top right) of the dead, shown as "FTE bespaard" – residents, officers, people in exploding cars, the helicopter pilot; shot, run over, blown up, buried. Click to reset. |
| `savings-city-nuke.user.js` | 4.2 | Needs core and buildings. As many bombs as you like: the next can be fired as soon as the countdown is over (also while the last shockwave is still out); it breaks what's left again and throws the earlier ruins and rubble about. Aiming no longer selects the building under the crosshair (and the map no longer follows the mouse afterwards). In the Rampen menu (core 1.8). With the graphics script: light shafts from the fireball and a lens kick at the flash. At night the lights go out as the shockwave passes: no halos left where buildings stood, ruins without lit windows, street lamps dark (and gone where the blast flattens everything). Lighter: fewer, bigger chunks and rubble; people and cars are hit only while the shockwave passes. The blast throws buildings hard outward, away from ground zero (chunks slide on along the ground). The middle of the mushroom cloud keeps boiling (no frozen puffs). ☢ in the Rampen menu: a popup to pick the yield in tonnes of TNT (hand grenade … Tsar Bomba; blast radius, force and mushroom cloud follow it), aim with the crosshair (red rings show the reach), then a countdown while a B-2 bomber flies over and drops the bomb, which lands on ground zero as it goes off; flash, shockwave, buildings breaking into solid chunks that fly outward, ruins, mushroom cloud, camera shake. With the buildings setting *Vloeren en muren* the nuke leaves hollow ruins (walls around their floors, scorched) and blows away slabs and wall panels that pile up; a big blast over a big city makes the panels coarser (several storeys each) to stay as light as before. Broken concrete is grey (as in the buildings script) and the heaps are at most about 5 m high. The mushroom cloud is twice as big: about 1 km high for 1 kt, up to 3.4 km for the biggest bombs (the most the app's view can show). Fixed: far from ground zero roof rims and spires no longer stay floating in the sky after the walls under them were blown away – they come down with their building. |
| `savings-city-skinner.user.js` | 1.10 | Needs core, walk mode and residents (cops for officers). Sci-fi skinner for walk mode (key 5, click): whoever it hits – a resident or a police officer – loses their skin in a flash of cyan energy; the moment you click, their skin – a shell of exactly their shape in their own colours (clothes, skin, hair), cut into small pieces – flies off the body in a straight line into the gun, faster and faster, shrinking until it vanishes in the muzzle (it follows the gun while you move), revealing red flesh, organs, a skull, ribs and leg bones; the insides show for a second, then every part falls in a heap on the floor, as if the skin was the only thing holding them together. Piles stay 20 seconds, people keep away from them, and the kills count as "skinned" in the bodycount. |
| `savings-city-yuletide.user.js` | 1.2 | Needs core, walk mode and residents 2.0+ (cops 1.13+ for officers). Yuletide grenade for walk mode (key 6, click to throw): a little Christmas tree that bounces off walls and goes off the moment it hits the ground (no time to run), with tinsel, snow and sleigh bells. A ring of bright green sprinkles shoots out over the ground and stops exactly at the edge of the blast, so you see who's in it. A green Christmas tree grows out of everyone within 10 m and tears them apart: blood sprays onto the ground and pools at its foot, their clothes (in their own colours) slump into a heap in that puddle, their organs hang in the tree as baubles, their bowels wind around it as a garland and their head is stuck on top, dripping. Trees stand 30 seconds, people keep away from them, the kills count as "tree" in the bodycount. |
| `savings-city-blackhole.user.js` | 1.0 | Needs core, walk mode 1.35+ and residents (buildings 1.6+ for buildings, cops for officers). Black hole grenade for walk mode (key 7, click to throw): a dark marble that bounces and rolls, then rises and opens into a black hole with a glowing rim and an accretion disk. Nobody notices it: people walk on until its pull, growing to ~34 m, has them. It drags in residents, officers, traffic cars, trees, lamps, benches, fountains and grit from the ground on a spiral, tumbling faster and faster with a trail of blood; near the horizon they stretch into long thin strands (screaming lower and lower) and vanish. Buildings are peeled from the side facing it and come down towards it. You're dragged along too. After 9 seconds it collapses with a rising howl and spits everything back out in one blast: building chunks, mangled heaps of people (flesh, a shoe, rags of their clothes, now and then a head) splatting on the ground, burnt burning car shells, trees and lamps. Kills count as "blackhole" in the bodycount. |
| `savings-city-cryo.user.js` | 1.0 | Needs core, walk mode 1.37+ and residents 2.0+ (cops 1.17+ for officers). Cryo gun (freeze ray) for walk mode (key 8, hold the mouse button): a frosty blue beam up to ~44 m that stops at walls, cars and the ground. Whoever it hits frosts over from the feet up and freezes solid in mid-step – an ice statue in their own colours, in a see-through shell of ice – and the people around them panic and run. Police officers freeze with their guns raised. Shoot a statue, blow something up next to it, drive or slide a car into it or walk into it and it shatters into chunks of ice with red inside, which slide across the street and, after a while, slowly melt into pink puddles. A car in the beam ices over, loses grip and slides on, slowly turning, into whatever is ahead of it (a wall, another car, a statue; people in the way are run over); the ice melts off after 45 seconds. Kills count as "frozen" in the bodycount (the driver of an iced car too). Replaces the kebab harpoon. |
| `savings-city-balloon.user.js` | 1.0 | Needs core, walk mode 1.38+ and residents 2.0+ (cops 1.13+ for officers). Balloonator for walk mode (key 9, click): a dart gun that shoots small ampoules of pink serum. Whoever is hit – a resident or a police officer – swells up into a sphere (shirt on top, trousers underneath, a band of bare belly where the shirt rides up), with stubby kicking legs and a puffed-up head, and floats up into the sky, swinging, turning and wailing in a squeaky voice. In the last two seconds they over-inflate, tremble, creak and flush red, and at 10 seconds, about 8 m up, they burst: a bang, a red mist, and their insides (flesh, organs, skull, ribs, spine, bones, intestines) rain down on the street with rags of their clothes and skin fluttering after them – blood sprays everywhere, rains down for a moment, splats where every piece lands and pools under the spot. Shoot a floating balloon (or blow something up next to it) to pop it early. Heaps lie 25 seconds, people keep away from them, kills count as "balloon" in the bodycount. |
| `savings-city-monster.user.js` | 1.5 | An entry in the Rampen menu (core 1.8) that releases a giant green monster with round glasses: it walks into the city, punches and tramples buildings, which collapse into solid chunks (needs core and buildings). |
| `savings-city-meteors.user.js` | 1.2 | Needs core and buildings (residents, walk mode and cops make it worse). ☄ in the Rampen menu (core 1.8): a meteor shower of 10–40 burning rocks, all coming in at the same angle on parallel lines, with trails of fire that cool into grey smoke streaks. Some are aimed at the biggest buildings (at a random spot on the building, so it looks like chance), the rest land anywhere over the city. Whatever is in their path is destroyed: a building a meteor runs into collapses, thrown the way the meteor flies, and big meteors plough on through the next one. On the ground: an explosion, rocks and dirt flying, dust rolling out, black smoke and a crater with the rock still glowing in it. The ground keeps burning for half a minute or so – in the crater and in scorched patches around it – and people keep away from the flames (residents 2.5+; whoever stands in them catches fire). Damage adds up over the shower: a badly damaged building collapses, a lighter hit blows a crater in its side; people are blown apart, knocked down, set alight or run; cars burn out or catch fire and explode; lamps, trees and benches go down. Click again to stop the meteors that haven't come in yet. |
| `savings-city-aliens.user.js` | 1.1 | Needs core and buildings (residents and cops for people). 👽 **Buitenaardse invasie** in the Rampen menu: retro flying saucers (silver discs with a glass dome, chasing rim lights, a green glow underneath, a warbling hum) fly in from every side in 10 seconds – people see them coming and run screaming, and keep running until the saucers are gone – hover over the city for 10 seconds of attack, then climb away in 5 seconds. Thick green laser beams blast holes in the buildings (2–4 shots each, at most 4; craters, no collapse; green sparks and dust where they hit). Thin red beams vaporize half of the people (as many as were outside when it started; residents and officers): they turn into a swirl of small particles in their own colours (trousers, shirt, skin, hair) that float up, getting smaller, into nothing – lots of red beams. Kills count as "ufo" in the bodycount. **1.1:** every hit on a building is a Hollywood explosion (the rocket launcher's fireball, burning debris, smoke column and screen shake when that script is loaded, plus a green plasma ring and a shower of sparks), craters are bigger, and the last shot on about a third of the buildings brings them down. People flash white-hot, then dissolve into a swirling column of specks and glowing sparks that speeds up towards the saucer, with a red ring on the ground. |
| `savings-city-snap.user.js` | 1.3 | Needs core (residents and cops for people). 🫰 **Vingerknip** in the Rampen menu: a snap of the fingers (a sharp click and a low, rolling thump) and a warm white flash – then, over the next 20 seconds, half of the people (as many as were outside at the snap; residents and officers) slowly turn to dust, one after another. Each stands still – at first just as they looked, no seams, so you can't tell who's next – then goes ashen and crumbles from the head down; the pieces turn dust brown, tumble, sink slowly to the ground on a soft wind that blows the same way for everyone (a new direction every snap, slow gusts), never more than 3 m from where the person stood, and lie there a moment before they're gone. A soft sandy hiss as someone crumbles; nobody else seems to notice – no panic – and nobody walks out of a building to replace the dusted (the crowd stays halved). Fixed: in a big city figures no longer vanish halfway through crumbling. Kills count as "dust" in the bodycount. |

Every script needs the core except the bodycount and the billboard; the rocket
launcher, the monster, the nuke, the meteor shower, the alien invasion and the public buildings also need buildings. Some work together (walk mode + residents + rocket launcher + flamethrower + cops + helicopter/cranes + billboard + drive;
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
  the small test city (`/test`); `local/test-run.js` – one repeatable test in it.
- How changes are tested: first in the test city (a few automated runs), then by you, for real, in
  the browser – see `AGENTS.md` → "Testing".

When the real app changes, a developer can hand the newest app files to an agent; how to bring
them in (anonymised) is described in `AGENTS.md` → "Updating the app files".

### Privacy

This repository is public. It must never contain the real app's address or anything that could
identify a person or the organisation behind it (only public libraries and placeholder addresses
such as `example.com`). A guard checks this on every push and pull request (GitHub Actions). Turn on
the same check before every `git push` from your own clone (`npm install` does this too):

```bash
git config core.hooksPath .githooks
```

Or run it by hand:

```bash
node tools/check-privacy.js
```

To also check for the real address and names, list them in a file `.private-terms` (one per line)
in your own copy; it's git-ignored and never leaves your machine.

### Releases

Bump the changed scripts' `@version`, then the loader's `@version` and every `?v=` on its
`@require` lines to the new release number, update the table above, and commit as
`Release X.Y: …`. Tampermonkey then picks up the new loader and fetches all scripts again.
