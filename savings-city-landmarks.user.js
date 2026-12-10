// ==UserScript==
// @name         Savings City – public buildings (town hall, church, stadium, …)
// @namespace    savings-city-tweaks
// @version      1.7
// @description  Fills open spaces in the city with public buildings in the app's own style: a town hall, a church, a mosque, a library, a cinema, a small football stadium, a hospital, a fire station, a police station, a school, a windmill, two statues, a glass-topped tower in the centre (the tallest building + 10 m), a sports hall, two supermarkets and a discount supermarket, a furniture warehouse, a burger place, a fried-chicken place and a classic hamburger restaurant (no names or logos), a car park, a market, a pool, two petrol stations whose pumps blow up in a giant fireball, a water tower, and shops, cafés, parks (one for every ten buildings), playgrounds and kiosks in the gaps between the buildings, and with the auto layout a big city park in the centre (a fountain, a pond with a bridge, paths, bushes and trees, people strolling). All of them can be destroyed like the app's buildings. Needs the core and buildings scripts.
// @match        https://your-savings-city-host.example/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * Needs savings-city-core (window.scCore: scene, classes, the app's city view) and, to make them
 * destructible, savings-city-buildings.
 *
 * Where they go
 * -------------
 * The app's city view (scCore.view()) knows every tile in use: the projects' lots (view.placed,
 * footprint w × d from gx, gy), the paved squares and alleys and the parking lots it adds between
 * them (view.context.paving / parking), water (view.water) and the welcome sign (the app's helper
 * `n`). Roads lie on the grid lines between tiles (view.roads: "x,y,h" runs from point (x,y) to
 * (x+1,y), "x,y,v" to (x,y+1)). A public building needs a free rectangle of tiles inside the
 * city whose front side lies along a road (like a project's front door) and that no road crosses.
 * The tower comes first (in the centre, as high as the tallest building + 10 m); then the big ones
 * are placed one at a time; each takes the free spot that suits it
 * best: the town hall, church, library, cinema and statues close to the city centre, the stadium
 * and the windmill towards the edge, the others in between. A building keeps a tile away from the
 * other public buildings (the statues may stand right next to one). Same city → same spots; when
 * the city changes (another layout, a new project) they are placed again – buildings that keep
 * their spot stay as they are (also when they're in ruins). The app's trees on those tiles are
 * hidden.
 * After them come the small things that fill the gaps between buildings (shops, cafés, parks,
 * playgrounds, kiosks; more of them in a bigger city): they need a building next to them and
 * like spots surrounded by buildings, near their own sort (cafés by shops, playgrounds by parks),
 * may stand wall to wall, and keep the sidewalk free only on the sides where a road runs. Parks
 * need no road. Signs carry no names: they're plain coloured panels.
 *
 * How they're built (and why they break)
 * --------------------------------------
 * Every public building is built like one of the app's projects, so everything that destroys
 * buildings handles it without knowing about it:
 *   - an invisible group with userData.projectId (`sc-landmark:<kind>:<x>,<y>`) holding one indexed
 *     mesh of boxes ("masses": four walls and a flat top each, in the facade material, with the
 *     facade's window mapping) – what savings-city-buildings reads (readMasses), cuts into chunks
 *     and knocks down, what walk mode collides with and what the nuke plans its ruins from. Parts
 *     that aren't boxes (roofs, domes, spires, a horse's neck) have a box of about their size in
 *     this mesh only (ghost boxes), so they break into chunks too;
 *   - the visible model: one non-indexed mesh in the same facade material (vertex colours, windows
 *     where a wall has them, lit at night like the app's), with the lot (paving, lawn, trees). When
 *     a building is shown as chunks, the buildings script hides everything of it above the lot within
 *     its footprint – exactly what it does to the app's city blocks;
 *   - extras that aren't in the facade material (the name signs, the windmill's sails) are in a
 *     group of their own and disappear when the building is in chunks (the sails fall off).
 * Parks have no masses: their trees, bushes, benches, lamps, fountain and bridge are drawn in the
 * shapes and colours walk mode finds (its props, savings-city-walk-mode): shot or blown up they fall
 * over or break apart like the app's. Their paths are walks (scLandmarks.walks()) that the
 * residents script fills with people strolling.
 * The city park: with the auto layout on, savings-city-auto-layout keeps a lot free in the centre
 * on the boulevard (scAutoLayout.park, as big as two of the biggest buildings); it's laid out here
 * first, before everything else.
 * The model is drawn in the lot's own coordinates (x across, z deep, the front at z = 0, y up from
 * the ground; one tile = 1, a storey 0.22) and turned to the side its front faces.
 */
(function () {
  'use strict';

  // ---- settings -------------------------------------------------------------------------------
  const GAP = 1;                // free tiles between two public buildings (statues may stand closer)
  const CHECK_MS = 1500;        // how often the city is checked for changes
  const SAIL_SPEED = 0.9;       // windmill sails, radians per second
  const SPIN_SPEED = 0.8;       // the burger and the bucket on their poles, radians per second
  // petrol pumps (tiles; 1 tile ≈ 20 m)
  const PUMP_HITS = 3;          // bullets before a pump starts leaking and goes up (a rocket or any blast: at once)
  const PUMP_FUSE = [0.5, 1.1]; // seconds a shot pump sprays sparks and fuel before it blows
  const PUMP_REACH = 0.25;      // a blast this much further than its own radius still sets a pump off
  const FIREBALL = 2.8;         // size of a pump's fireball (× the rocket's; the tanker's is 1.4× that)
  const CHAIN = 1.1;            // pumps (and the tanker) this close to one that blows go up too, one after the other
  const GIB_R = 0.35, KNOCK_R = 0.95, PANIC_R = 4;   // people: blown apart / knocked down (some catch fire) / run
  const CAR_WRECK_R = 0.4, CAR_FIRE_R = 0.9;          // cars: wrecked at once / catch fire and explode a little later
  const BURN_TIME = 25;         // seconds the spot keeps burning
  // ----------------------------------------------------------------------------------------------

  const FL = 0.22;              // the app's storey height
  const B0 = 0.03;              // top of a lot / bottom of a building
  const PLAIN = [0.04, 0.96];   // a spot on the facade texture without a window (vertex colour only)
  const TAG = 'sc-landmark:';

  const C = () => window.scCore;
  const B = () => window.scBuildings;
  const whenCore = (fn) => (window.scCore ? fn(window.scCore) : (window.scCoreWaiting = window.scCoreWaiting || []).push(fn));

  let K = null, facade = null, extraMat = null, TexClass = null, root = null;
  const built = new Map();      // id → { id, def, lot, grp, vis, extras, rect, sails, fall }
  let sig = '', treesKey = '', enabled = true, lastPlan = [], onlyKinds = null;

  // =============================================================================================
  // The buildings. Lot coordinates: x 0…w across, z 0…d deep, the front (on the road) at z = 0.
  // Keep the masses 0.3 from the lot's edges (sidewalks and street lamps are there).
  // =============================================================================================
  const STONE = '#e8dcc6', SLATE = '#5d626d', BRONZE = '#5e8c78', BRONZE2 = '#4c7764', PEDESTAL = '#d6cfc1';
  const PAVING = '#d8d2c4', LAWN = '#9cc77a', DOOR = '#5a3d2e', GOLD = '#e0b54a', WHITE = '#f6f4ee';
  // parks: walk mode knows these colours (bushes, the bridge); the big pond is not a fountain's water and stone
  const BUSHES = ['#4e8a3e', '#5f9a45'], DECK = '#b0814f', RAIL = '#7a5634', POND = '#5aa9d0', BANK = '#b3a58c', GRAVEL = '#e0d3b4';
  const FOUNTAIN_STONE = '#cfc6b6', FOUNTAIN_WATER = '#69c3e6';

  // pref: where in the city (center / any / edge). small: may stand right next to others.
  // count(n): how many for a city of n projects (default 1). fill: likes to stand between
  // buildings (and needs a neighbour). front: false = needs no road (a park). likes: stands near
  // one of these if it can. spread: keeps this many tiles from another of its kind.
  const DEFS = [
    { kind: 'tower', name: 'Toren', w: 2, d: 2, pref: 'center', tower: true, build: tower },
    { kind: 'stadium', name: 'Stadion', w: 4, d: 3, pref: 'edge', build: stadium },
    { kind: 'furniture', name: 'Meubelwarenhuis', w: 4, d: 3, pref: 'edge', build: furniture },
    { kind: 'petrol', name: 'Tankstation', w: 2, d: 2, pref: 'edge', count: () => 2, spread: 8, build: petrol },
    { kind: 'supermarket', name: 'Supermarkt', w: 2, d: 2, pref: 'any', count: () => 2, spread: 8, build: supermarket },
    { kind: 'burger', name: 'Burgerrestaurant', w: 2, d: 2, pref: 'any', spread: 4, build: burger },
    { kind: 'chicken', name: 'Kiprestaurant', w: 2, d: 2, pref: 'any', spread: 4, build: chicken },
    { kind: 'fastfood', name: 'Hamburgerrestaurant', w: 2, d: 2, pref: 'any', spread: 4, build: fastfood },
    { kind: 'discounter', name: 'Supermarkt (discount)', w: 3, d: 2, pref: 'any', spread: 6, build: discounter },
    { kind: 'hospital', name: 'Ziekenhuis', w: 3, d: 2, pref: 'any', build: hospital },
    { kind: 'townhall', name: 'Stadhuis', w: 3, d: 2, pref: 'center', build: townhall },
    { kind: 'school', name: 'School', w: 3, d: 2, pref: 'any', build: school },
    { kind: 'church', name: 'Kerk', w: 2, d: 3, pref: 'center', build: church },
    { kind: 'mosque', name: 'Moskee', w: 2, d: 2, pref: 'any', build: mosque },
    { kind: 'library', name: 'Bibliotheek', w: 2, d: 2, pref: 'center', build: library },
    { kind: 'cinema', name: 'Bioscoop', w: 2, d: 2, pref: 'center', build: cinema },
    { kind: 'firestation', name: 'Brandweerkazerne', w: 2, d: 2, pref: 'any', build: firestation },
    { kind: 'police', name: 'Politiebureau', w: 2, d: 2, pref: 'any', build: police },
    { kind: 'windmill', name: 'Molen', w: 2, d: 2, pref: 'edge', build: windmill },
    { kind: 'statue', name: 'Standbeeld', w: 1, d: 1, pref: 'center', small: true, build: statuePerson },
    { kind: 'rider', name: 'Ruiterstandbeeld', w: 1, d: 1, pref: 'center', small: true, build: statueRider },
    { kind: 'sportshall', name: 'Sporthal', w: 3, d: 2, pref: 'any', build: sportshall },
    { kind: 'garage', name: 'Parkeergarage', w: 2, d: 2, pref: 'center', build: garage },
    { kind: 'market', name: 'Markt', w: 2, d: 2, pref: 'center', build: market },
    { kind: 'pool', name: 'Zwembad', w: 2, d: 2, pref: 'edge', build: pool },
    { kind: 'watertower', name: 'Watertoren', w: 1, d: 1, pref: 'edge', small: true, build: watertower },
    // the small things between the buildings
    { kind: 'park', name: 'Park', w: 2, d: 2, pref: 'any', count: (n) => Math.max(1, Math.round(n / 20)), small: true, fill: true, front: false, spread: 5, build: park },
    { kind: 'garden', name: 'Parkje', w: 2, d: 1, pref: 'any', count: (n) => Math.max(1, Math.round(n / 20)), small: true, fill: true, front: false, spread: 4, build: garden },
    { kind: 'shop', name: 'Winkel', w: 1, d: 1, pref: 'center', count: (n) => Math.max(2, Math.round(n / 6)), small: true, fill: true, likes: ['shop', 'market'], build: shop },
    { kind: 'cafe', name: 'Café', w: 1, d: 1, pref: 'center', count: (n) => Math.max(1, Math.round(n / 12)), small: true, fill: true, likes: ['shop', 'cinema', 'market'], spread: 2, build: cafe },
    { kind: 'square', name: 'Plantsoen', w: 1, d: 1, pref: 'any', count: (n) => Math.max(1, Math.round(n / 10)), small: true, fill: true, front: false, spread: 3, build: park },
    { kind: 'playground', name: 'Speeltuin', w: 1, d: 1, pref: 'any', count: (n) => Math.max(1, Math.round(n / 20)), small: true, fill: true, likes: ['park', 'square', 'school'], spread: 4, build: playground },
    { kind: 'kiosk', name: 'Kiosk', w: 1, d: 1, pref: 'any', count: (n) => Math.max(1, Math.round(n / 20)), small: true, fill: true, likes: ['park', 'square', 'stadium', 'pool'], spread: 4, build: kiosk },
  ];

  // the city park: not in DEFS – it goes on the lot the auto layout kept for it (scAutoLayout.park)
  const CITY_PARK = { kind: 'citypark', name: 'Stadspark', pref: 'center', small: true, front: false, build: cityPark };

  function townhall(b) {
    b.plate(0, 0, 3, 2, PAVING);
    b.plate(0.05, 1.78, 2.95, 1.97, LAWN, 0.0335);
    const brick = '#cf8466', roof = '#5c606b';
    b.solid(0.3, B0, 0.55, 2.7, B0 + 3 * FL, 1.72, brick, roof, { bay: 0.26 });
    b.gable(0.3, 2.7, 0.55, 1.72, B0 + 3 * FL, 0.93, 'x', roof, brick);
    b.gableMass(0.3, 2.7, 0.55, 1.72, B0 + 3 * FL, 0.93, 'x', roof, 3, 0.3, 1.27);
    b.gableMass(0.3, 2.7, 0.55, 1.72, B0 + 3 * FL, 0.93, 'x', roof, 3, 1.73, 2.7);
    // the middle part sticks out, with a pediment
    b.solid(1.12, B0, 0.42, 1.88, 0.8, 0.55, STONE, STONE, { bay: 0.25 });
    b.gable(1.1, 1.9, 0.41, 0.6, 0.8, 0.95, 'z', roof, STONE);
    b.box(1.1, 0.25, 0.405, 1.9, 0.27, 0.55, '#d2c4aa');
    // clock tower on the roof
    b.solid(1.27, 0.69, 0.85, 1.73, 1.2, 1.31, STONE, STONE, { bay: 0.23 });
    b.solid(1.3, 1.2, 0.88, 1.7, 1.37, 1.28, '#efe6d3', '#efe6d3', null);
    for (const dir of 'nesw') b.clock(1.5, 1.285, 1.08, 0.2, 0.075, dir);
    b.pyramid(1.28, 1.72, 0.86, 1.3, 1.37, 1.68, '#4f8a76');
    b.spireMass(1.5, 1.08, 0.22, 1.37, 1.68, '#4f8a76', 3);
    b.ball(1.5, 1.7, 1.08, 0.022, GOLD);
    // door, steps, sign, flags
    b.box(1.4, B0, 0.405, 1.6, 0.21, 0.42, DOOR);
    b.box(1.18, B0, 0.32, 1.82, 0.045, 0.42, '#cdc6b6');
    b.box(1.22, 0.045, 0.35, 1.78, 0.06, 0.42, '#cdc6b6');
    b.sign('STADHUIS', 1.2, 0.28, 0.404, 1.8, 0.4, 'n', { bg: '#2f3b52', fg: '#f3e3a6' });
    for (const x of [0.8, 2.2]) b.flag(x, 0.27, 0.62);
    b.tree(0.3, 1.86, 0.8); b.tree(2.7, 1.86, 0.8);
    b.bench(0.7, 0.3, 'x'); b.bench(2.3, 0.3, 'x');
  }

  function church(b) {
    b.plate(0, 0, 2, 3, LAWN);
    b.plate(0.86, 0, 1.14, 0.4, PAVING, 0.0335);
    const wall = '#e4d8c1', roof = '#7a4b3a', tower = '#d9ccb2', slate = '#56606e';
    // tower with a spire
    b.solid(0.72, B0, 0.38, 1.28, 1.05, 0.92, tower, tower, { bay: 0.28, fh: 0.36 });
    b.box(0.7, 1.05, 0.36, 1.3, 1.08, 0.94, '#cbbda0');
    b.cyl(1, 0.65, 0.29, 0, 1.08, 1.86, 8, slate, { phase: Math.PI / 8 });
    b.spireMass(1, 0.65, 0.27, 1.08, 1.86, slate, 4);
    for (const [x, z] of [[0.75, 0.41], [1.25, 0.41], [0.75, 0.89], [1.25, 0.89]]) b.pyramid(x - 0.03, x + 0.03, z - 0.03, z + 0.03, 1.08, 1.2, slate);
    b.ball(1, 1.88, 0.65, 0.022, GOLD);
    b.box(0.994, 1.9, 0.644, 1.006, 2.0, 0.656, GOLD);
    b.box(0.97, 1.955, 0.644, 1.03, 1.965, 0.656, GOLD);
    b.clock(1, 0.82, 0.65, 0.28, 0.07, 'n');
    b.box(0.9, B0, 0.372, 1.1, 0.27, 0.38, DOOR);
    b.box(0.92, 0.27, 0.372, 1.08, 0.29, 0.38, '#cbbda0');
    // nave and choir
    b.solid(0.6, B0, 0.92, 1.4, 0.55, 2.52, wall, roof, { bay: 0.3, fh: 0.45 });
    b.gable(0.56, 1.44, 0.92, 2.55, 0.55, 0.96, 'z', roof, wall);
    b.gableMass(0.6, 1.4, 0.92, 2.52, 0.55, 0.96, 'z', roof, 3);
    b.solid(0.74, B0, 2.52, 1.26, 0.44, 2.7, wall, roof, { bay: 0.18, fh: 0.36 });
    b.pyramid(0.72, 1.28, 2.5, 2.72, 0.44, 0.62, roof);
    // churchyard: gravestones and trees
    for (let i = 0; i < 4; i++) for (const x of [0.22, 0.38, 1.62, 1.78]) b.box(x - 0.03, B0, 1.25 + i * 0.32, x + 0.03, 0.08, 1.27 + i * 0.32, '#a9a8a4');
    b.tree(0.3, 0.55, 0.9); b.tree(1.7, 0.55, 0.9); b.tree(0.32, 2.68, 0.8); b.tree(1.68, 2.68, 0.8);
  }

  function mosque(b) {
    b.plate(0, 0, 2, 2, '#e3dccb');
    const wall = '#f1ead9', dome = '#4aa3a2', trim = '#d8cdb4';
    b.solid(0.32, B0, 0.6, 1.58, 0.5, 1.72, wall, wall, { bay: 0.26, fh: 0.36 });
    b.box(0.3, 0.5, 0.58, 1.6, 0.53, 1.74, trim);
    b.cyl(0.95, 1.16, 0.37, 0.37, 0.53, 0.63, 16, wall);
    b.dome(0.95, 1.16, 0.37, 0.63, 0.38, 16, 5, dome);
    b.ghost(0.65, 0.5, 0.86, 1.25, 0.74, 1.46, dome, dome);
    b.ghost(0.75, 0.74, 0.96, 1.15, 0.9, 1.36, dome, dome);
    b.ghost(0.87, 0.9, 1.08, 1.03, 1.0, 1.24, dome, dome);
    b.cyl(0.95, 1.16, 0.008, 0.008, 1.0, 1.1, 6, GOLD); b.ball(0.95, 1.06, 1.16, 0.018, GOLD);
    for (const [x, z] of [[0.45, 0.73], [1.45, 0.73]]) { b.cyl(x, z, 0.08, 0.08, 0.53, 0.57, 8, wall); b.dome(x, z, 0.08, 0.57, 0.08, 8, 3, dome); }
    // the portal
    b.solid(0.72, B0, 0.42, 1.18, 0.64, 0.6, '#ebe2cc', '#ebe2cc', null);
    b.box(0.81, B0, 0.414, 1.09, 0.42, 0.42, '#3d6f86');
    b.tri([0.81, 0.42, 0.414], [0.95, 0.54, 0.414], [1.09, 0.42, 0.414], '#3d6f86', [0, 0, -1]);
    b.box(0.88, B0, 0.408, 1.02, 0.22, 0.414, DOOR);
    // the minaret
    const mx = 1.62, mz = 0.45;
    b.cyl(mx, mz, 0.085, 0.072, B0, 1.12, 8, wall);
    b.cyl(mx, mz, 0.125, 0.125, 1.0, 1.035, 8, trim);
    b.cyl(mx, mz, 0.06, 0.06, 1.035, 1.3, 8, wall);
    b.cyl(mx, mz, 0.08, 0, 1.3, 1.52, 8, dome);
    b.ball(mx, 1.535, mz, 0.014, GOLD);
    b.ghost(mx - 0.07, B0, mz - 0.07, mx + 0.07, 1.3, mz + 0.07, wall, wall);
    b.ghost(mx - 0.04, 1.3, mz - 0.04, mx + 0.04, 1.45, mz + 0.04, dome, dome);
    b.tree(0.3, 1.82, 0.75); b.tree(1.7, 1.82, 0.75);
    b.sign('MOSKEE', 0.78, 0.47, 0.414, 1.12, 0.57, 'n', { bg: '#2f6a6e', fg: '#f6eccc' });
  }

  function library(b) {
    b.plate(0, 0, 2, 2, PAVING);
    b.plate(0.05, 1.76, 1.95, 1.97, LAWN, 0.0335);
    const wall = '#e7d4a8', col = '#f4efe2';
    b.solid(0.3, B0, 0.62, 1.7, 0.52, 1.7, wall, '#bdb6a6', { bay: 0.3, fh: 0.245, y0: B0 });
    b.box(0.28, 0.52, 0.6, 1.72, 0.555, 1.72, '#d8c592');
    // the portico: steps, six columns, a pediment
    b.box(0.44, B0, 0.31, 1.56, 0.045, 0.62, '#d9d3c3');
    b.box(0.47, 0.045, 0.34, 1.53, 0.06, 0.62, '#d9d3c3');
    for (let i = 0; i < 6; i++) {
      const x = 0.55 + i * 0.18;
      b.cyl(x, 0.42, 0.032, 0.032, 0.06, 0.42, 8, col);
      b.ghost(x - 0.03, B0, 0.39, x + 0.03, 0.42, 0.45, col, col);
    }
    b.solid(0.45, 0.42, 0.34, 1.55, 0.49, 0.62, col, col, null);
    b.gable(0.45, 1.55, 0.34, 0.62, 0.49, 0.62, 'z', '#cfc7b3', col);
    b.box(0.86, 0.06, 0.615, 1.14, 0.3, 0.62, DOOR);
    b.sign('BIBLIOTHEEK', 0.52, 0.425, 0.338, 1.48, 0.485, 'n', { bg: '#efe8d6', fg: '#4b3b2a' });
    b.bench(0.3, 0.45, 'z'); b.bench(1.7, 0.45, 'z');
    b.tree(0.3, 1.84, 0.8); b.tree(1.7, 1.84, 0.8);
  }

  function cinema(b) {
    b.plate(0, 0, 2, 2, '#cfc9bd');
    const wall = '#6e4a7e', roof = '#4a4f5c';
    b.solid(0.3, B0, 0.55, 1.7, 0.66, 1.72, wall, roof, null);
    b.solid(0.36, B0, 0.43, 1.64, 0.24, 0.55, '#a9d7e2', roof, { bay: 0.2, fh: 0.21, y0: B0 });
    // the canopy with light bulbs
    b.box(0.32, 0.24, 0.3, 1.68, 0.3, 0.55, '#f2c14e');
    for (let x = 0.36; x < 1.66; x += 0.08) b.box(x - 0.008, 0.226, 0.302, x + 0.008, 0.24, 0.318, '#fff6c2');
    b.sign('BIOSCOOP', 0.36, 0.245, 0.298, 1.64, 0.297, 'n', { bg: '#7a1f2b', fg: '#ffe8a0', bulbs: true });
    // posters above the canopy, and a blade sign on the corner
    const posters = [['#1f3b73', '#f2a541'], ['#2d6a4f', '#f4f1de'], ['#9b2226', '#ffd166']];
    posters.forEach(([bg, fg], i) => b.poster(0.48 + i * 0.36, 0.36, 0.546, 0.24, 0.24, bg, fg, i));
    b.box(1.5, 0.3, 0.33, 1.54, 0.86, 0.5, '#d9473f');
    b.sign('BIOS', 1.5, 0.33, 0.34, 1.5 - 0.001, 0.83, 'w', { bg: '#d9473f', fg: '#fff6c2', vertical: true, z1: 0.49 });
    b.sign('BIOS', 1.54, 0.33, 0.34, 1.54 + 0.001, 0.83, 'e', { bg: '#d9473f', fg: '#fff6c2', vertical: true, z1: 0.49 });
    b.bench(0.28, 1.2, 'z');
  }

  function stadium(b) {
    b.plate(0, 0, 4, 3, '#cbc6bb');
    // the pitch: stripes and lines
    const x0 = 0.62, x1 = 3.38, z0 = 0.62, z1 = 2.38, Y = 0.0332, L = 0.0338, lw = 0.008;
    for (let i = 0; i < 12; i++) { const a = x0 + ((x1 - x0) * i) / 12; b.plate(a, z0, a + (x1 - x0) / 12, z1, i % 2 ? '#62a84c' : '#6fb558', Y); }
    const line = (ax, az, bx, bz) => b.plate(Math.min(ax, bx) - lw, Math.min(az, bz) - lw, Math.max(ax, bx) + lw, Math.max(az, bz) + lw, WHITE, L);
    const px0 = x0 + 0.06, px1 = x1 - 0.06, pz0 = z0 + 0.06, pz1 = z1 - 0.06, mz = (z0 + z1) / 2, mx = (x0 + x1) / 2;
    line(px0, pz0, px1, pz0); line(px0, pz1, px1, pz1); line(px0, pz0, px0, pz1); line(px1, pz0, px1, pz1); line(mx, pz0, mx, pz1);
    b.ring(mx, mz, 0.17, 0.186, L, 24, WHITE);
    for (const s of [1, -1]) {
      const gx = s > 0 ? px0 : px1, dx = 0.31 * s, gx2 = 0.1 * s;
      line(gx, mz - 0.4, gx + dx, mz - 0.4); line(gx, mz + 0.4, gx + dx, mz + 0.4); line(gx + dx, mz - 0.4, gx + dx, mz + 0.4);
      line(gx, mz - 0.18, gx + gx2, mz - 0.18); line(gx, mz + 0.18, gx + gx2, mz + 0.18); line(gx + gx2, mz - 0.18, gx + gx2, mz + 0.18);
      // goal: posts and crossbar on the line, the net behind
      const gb = gx - 0.06 * s;
      for (const z of [mz - 0.185, mz + 0.185]) b.box(gx - 0.005, B0, z - 0.005, gx + 0.005, 0.15, z + 0.005, WHITE);
      b.box(gx - 0.005, 0.14, mz - 0.19, gx + 0.005, 0.15, mz + 0.19, WHITE);
      b.box(gb - 0.002, B0, mz - 0.19, gb + 0.002, 0.14, mz + 0.19, '#e3e7ea');
      for (const z of [mz - 0.19, mz + 0.188]) b.box(Math.min(gx, gb), B0, z, Math.max(gx, gb), 0.14, z + 0.002, '#e3e7ea');
    }
    // stands: tiers stepping up away from the pitch (concrete sides, seats on top)
    const conc = '#b9bec6', seatA = '#c8473d', seatB = '#eeeeec';
    const tiers = (n, fn) => { for (let i = 0; i < n; i++) fn(i, i % 2 ? seatB : seatA); };
    tiers(3, (i, s) => b.solid(x0, B0, 0.55 - 0.08 * (i + 1) + 0.0, x1, 0.1 + 0.075 * i, 0.55 - 0.08 * i, conc, s, null));
    tiers(3, (i, s) => b.solid(0.55 - 0.08 * (i + 1), B0, z0, 0.55 - 0.08 * i, 0.1 + 0.075 * i, z1, conc, s, null));
    tiers(3, (i, s) => b.solid(3.45 + 0.08 * i, B0, z0, 3.45 + 0.08 * (i + 1), 0.1 + 0.075 * i, z1, conc, s, null));
    // main stand at the back, under a roof
    tiers(4, (i, s) => b.solid(x0, B0, 2.45 + 0.065 * i, x1, 0.1 + 0.075 * i, 2.45 + 0.065 * (i + 1), conc, s, null));
    b.solid(x0, B0, 2.71, x1, 0.5, 2.74, conc, conc, { bay: 0.3, fh: FL });
    b.solid(x0, 0.5, 2.38, x1, 0.53, 2.74, '#e9eaec', '#dfe1e4', null);
    // corners filled in (low), the club's sign, a scoreboard, floodlights
    for (const [cx, cz] of [[0.31, 0.31], [3.45, 0.31]]) b.solid(cx, B0, cz, cx + 0.24, 0.1, cz + 0.24, conc, conc, null);
    b.sign('STADION', 1.4, 0.06, 0.308, 2.6, 0.2, 'n', { bg: '#c8473d', fg: '#ffffff' });
    b.solid(3.62, 0.25, 1.2, 3.67, 0.6, 1.8, '#2b2f38', '#2b2f38', null);
    b.sign('2 - 1', 3.619, 0.35, 1.24, 3.618, 0.58, 'w', { bg: '#14161b', fg: '#ffcc33', z1: 1.76, keep: true });
    for (const [cx, cz] of [[0.34, 0.34], [3.66, 0.34], [0.34, 2.66], [3.66, 2.66]]) {
      b.solid(cx - 0.022, cz < 1.5 ? 0.1 : B0, cz - 0.022, cx + 0.022, 0.98, cz + 0.022, '#9aa0a8', '#9aa0a8', null);
      b.solid(cx - 0.09, 0.98, cz - 0.03, cx + 0.09, 1.07, cz + 0.03, '#5b6068', '#5b6068', null);
      b.box(cx - 0.085, 0.985, cz + (cz < 1.5 ? 0.03 : -0.032), cx + 0.085, 1.065, cz + (cz < 1.5 ? 0.032 : -0.03), '#fffbe0');
    }
  }

  function hospital(b) {
    b.plate(0, 0, 3, 2, PAVING);
    b.plate(0.05, 1.78, 2.95, 1.97, LAWN, 0.0335);
    const wall = '#f0efe9', roof = '#c9ccd1', glass = '#bfe1ea';
    b.solid(0.3, B0, 0.85, 2.7, B0 + 5 * FL, 1.72, wall, roof, { bay: 0.22 });
    b.box(0.3, B0 + 5 * FL, 0.85, 2.7, B0 + 5 * FL + 0.025, 0.87, '#d6d9de');
    b.solid(0.85, B0, 0.42, 2.15, B0 + FL, 0.85, '#e4edf0', roof, { bay: 0.2 });
    b.box(1.15, 0.2, 0.3, 1.85, 0.225, 0.42, '#e8e8e8');
    for (const x of [1.18, 1.82]) b.box(x - 0.01, B0, 0.31, x + 0.01, 0.2, 0.33, '#c5c8cc');
    b.box(1.35, B0, 0.415, 1.65, 0.19, 0.42, glass);
    b.sign('ZIEKENHUIS', 1.0, 0.075, 0.414, 1.34, 0.2, 'n', { bg: '#ffffff', fg: '#c0302b' });
    b.cross(1.5, B0 + 5 * FL - 0.22, 0.847, 0.16);
    // helipad on the roof
    const ry = B0 + 5 * FL + 0.002;
    b.solid(1.8, B0 + 5 * FL, 1.0, 2.5, B0 + 5 * FL + 0.03, 1.62, '#6d7178', '#6d7178', null);
    b.ring(2.15, 1.31, 0.24, 0.26, ry + 0.03, 20, '#f2c230');
    const hy = ry + 0.0305;
    b.plate(2.06, 1.2, 2.09, 1.42, WHITE, hy); b.plate(2.21, 1.2, 2.24, 1.42, WHITE, hy); b.plate(2.09, 1.295, 2.21, 1.325, WHITE, hy);
    b.solid(0.5, B0 + 5 * FL, 1.1, 0.8, B0 + 5 * FL + 0.1, 1.4, '#c9ccd1', '#b4b8be', null);
    if (window.scServices) b.spot('ambulance', 0.55, 0.5); else b.ambulance(0.55, 0.5);   // (the services script drives it)
    b.tree(0.3, 1.86, 0.8); b.tree(2.7, 1.86, 0.8);
  }

  function firestation(b) {
    b.plate(0, 0, 2, 2, PAVING);
    b.plate(0.32, 0.12, 1.68, 0.6, '#8d9096', 0.0335);
    const wall = '#c94b3f', roof = '#5c5f66';
    b.solid(0.3, B0, 0.6, 1.7, B0 + 2 * FL, 1.72, wall, roof, { bay: 0.25 });
    for (let i = 0; i < 3; i++) {
      const x0 = 0.38 + i * 0.42;
      b.box(x0, B0, 0.594, x0 + 0.38, 0.21, 0.6, '#efe9dc');
      for (let k = 1; k < 5; k++) b.box(x0, B0 + k * 0.036, 0.591, x0 + 0.38, B0 + k * 0.036 + 0.004, 0.594, '#c9c2b2');
    }
    b.box(0.3, 0.215, 0.592, 1.7, 0.24, 0.6, WHITE);
    b.sign('BRANDWEER', 0.5, 0.25, 0.591, 1.5, 0.33, 'n', { bg: '#ffffff', fg: '#b3261e' });
    // the hose tower
    b.solid(1.32, B0 + 2 * FL, 1.3, 1.64, 1.02, 1.62, wall, roof, { bay: 0.16, fh: 0.3 });
    b.pyramid(1.3, 1.66, 1.28, 1.64, 1.02, 1.14, roof);
    b.spireMass(1.48, 1.46, 0.18, 1.02, 1.14, roof, 2);
    if (window.scServices) b.spot('firetruck', 0.57, 0.41); else b.firetruck(0.57, 0.41);
    b.tree(0.3, 1.84, 0.75);
  }

  function police(b) {
    b.plate(0, 0, 2, 2, PAVING);
    const wall = '#e9edf2', roof = '#5c6370', blue = '#1f4e9c';
    b.solid(0.3, B0, 0.6, 1.7, B0 + 3 * FL, 1.72, wall, roof, { bay: 0.24 });
    b.box(0.29, 0.25, 0.59, 1.71, 0.29, 1.73, blue);
    b.box(0.29, B0 + 3 * FL, 0.59, 1.71, B0 + 3 * FL + 0.03, 1.73, blue);
    b.box(0.85, 0.2, 0.42, 1.15, 0.225, 0.6, '#d6dbe2');
    b.box(0.9, B0, 0.594, 1.1, 0.2, 0.6, '#2f3540');
    b.sign('POLITIE', 0.62, 0.3, 0.588, 1.38, 0.4, 'n', { bg: blue, fg: '#ffffff' });
    b.box(0.86, 0.225, 0.43, 0.9, 0.265, 0.47, '#3d7bff');
    if (window.scServices) b.spot('police', 1.5, 0.43); else b.policecar(1.5, 0.43);
    b.tree(0.3, 1.84, 0.75); b.tree(1.7, 1.84, 0.75);
  }

  function school(b) {
    b.plate(0, 0, 3, 2, PAVING);
    const wall = '#e4b45f', roof = '#a35b45', top = B0 + 2 * FL;
    b.solid(0.3, B0, 0.42, 1.9, top, 1.0, wall, roof, { bay: 0.26 });
    b.solid(1.9, B0, 0.42, 2.7, top, 1.72, wall, roof, { bay: 0.26 });
    b.gable(0.28, 1.9, 0.4, 1.02, top, top + 0.2, 'x', roof, wall);
    b.gable(1.88, 2.72, 0.4, 1.74, top, top + 0.24, 'z', roof, wall);
    b.gableMass(0.3, 1.9, 0.42, 1.0, top, top + 0.2, 'x', roof, 2);
    b.gableMass(1.9, 2.7, 0.42, 1.72, top, top + 0.24, 'z', roof, 2);
    b.box(0.95, B0, 0.414, 1.15, 0.2, 0.42, '#2f6f9f');
    b.sign('SCHOOL', 0.62, 0.22, 0.414, 1.48, 0.3, 'n', { bg: '#2f6f9f', fg: '#ffffff' });
    b.clock(2.3, 0.37, 0.42, 0.0, 0.045, 'n');
    // the playground behind the front wing: court lines, a climbing frame, a hoop, a fence
    const py = 0.0335, pl = 0.0338;
    b.plate(0.3, 1.1, 1.82, 1.74, '#a7acb5', py);
    const line = (ax, az, bx, bz) => b.plate(Math.min(ax, bx) - 0.006, Math.min(az, bz) - 0.006, Math.max(ax, bx) + 0.006, Math.max(az, bz) + 0.006, WHITE, pl);
    line(0.45, 1.2, 1.15, 1.2); line(0.45, 1.64, 1.15, 1.64); line(0.45, 1.2, 0.45, 1.64); line(1.15, 1.2, 1.15, 1.64); line(0.8, 1.2, 0.8, 1.64);
    b.ring(0.8, 1.42, 0.08, 0.092, pl, 16, WHITE);
    b.box(0.43, B0, 1.4, 0.45, 0.2, 1.44, '#4b5058'); b.box(0.44, 0.17, 1.37, 0.47, 0.22, 1.47, WHITE);
    const kids = ['#e63946', '#2a9d8f', '#f4a261', '#457b9d'];
    for (let i = 0; i < 4; i++) b.box(1.35 + (i % 2) * 0.16, B0, 1.25 + (i >> 1) * 0.2, 1.37 + (i % 2) * 0.16, 0.16, 1.27 + (i >> 1) * 0.2, kids[i]);
    b.box(1.35, 0.15, 1.25, 1.53, 0.165, 1.47, kids[1]);
    b.box(1.37, 0.08, 1.27, 1.51, 0.09, 1.45, kids[2]);
    for (let x = 0.3; x <= 1.83; x += 0.15) b.box(x - 0.005, B0, 1.735, x + 0.005, 0.09, 1.745, '#6b7078');
    b.box(0.3, 0.075, 1.737, 1.83, 0.085, 1.743, '#6b7078');
    b.tree(2.7, 1.84, 0.8);
  }

  function windmill(b) {
    b.plate(0, 0, 2, 2, LAWN);
    b.plate(0.9, 0, 1.1, 0.6, '#cbbd9c', 0.0335);
    const brick = '#9a5a46', thatch = '#5c4c3e', cap = '#3f4248';
    b.cyl(1, 1, 0.42, 0.4, B0, 0.2, 8, brick, { phase: Math.PI / 8 });
    b.cyl(1, 1, 0.53, 0.53, 0.2, 0.218, 8, '#ece5d6', { phase: Math.PI / 8 });
    for (let i = 0; i < 8; i++) { const a = Math.PI / 8 + (i * Math.PI) / 4; b.box(1 + Math.cos(a) * 0.5 - 0.006, 0.218, 1 + Math.sin(a) * 0.5 - 0.006, 1 + Math.cos(a) * 0.5 + 0.006, 0.27, 1 + Math.sin(a) * 0.5 + 0.006, '#ece5d6'); }
    b.cyl(1, 1, 0.36, 0.22, 0.218, 0.95, 8, thatch, { phase: Math.PI / 8 });
    b.box(0.92, B0, 0.585, 1.08, 0.17, 0.6, DOOR);
    // the cap, turned to the front, with the sails' axle
    b.box(0.78, 0.95, 0.8, 1.22, 1.03, 1.24, cap);
    b.gable(0.78, 1.22, 0.8, 1.24, 1.03, 1.13, 'z', cap, cap);
    b.box(0.97, 0.97, 0.66, 1.03, 1.03, 0.8, '#6a4a32');
    b.ghost(0.6, B0, 0.6, 1.4, 0.2, 1.4, brick, brick);
    b.ghost(0.67, 0.2, 0.67, 1.33, 0.45, 1.33, thatch, thatch);
    b.ghost(0.72, 0.45, 0.72, 1.28, 0.7, 1.28, thatch, thatch);
    b.ghost(0.78, 0.7, 0.78, 1.22, 0.95, 1.22, thatch, thatch);
    b.ghost(0.8, 0.95, 0.82, 1.2, 1.1, 1.22, cap, cap);
    b.sails(1, 1.0, 0.65, 0.74);
    b.tree(0.32, 1.7, 0.9); b.tree(1.68, 1.7, 0.9); b.tree(0.35, 0.4, 0.7);
  }

  // a round little square with a statue on a plinth
  function statueBase(b, w = 0.24, d = 0.24) {
    b.disc(0.5, 0.5, 0.36, 0.0332, 20, PAVING);
    b.ring(0.5, 0.5, 0.33, 0.36, 0.0335, 20, '#bdb5a5');
    b.solid(0.5 - w / 2 - 0.02, B0, 0.5 - d / 2 - 0.02, 0.5 + w / 2 + 0.02, 0.07, 0.5 + d / 2 + 0.02, '#c9c2b4', '#c9c2b4', null);
    b.solid(0.5 - w / 2, 0.07, 0.5 - d / 2, 0.5 + w / 2, 0.25, 0.5 + d / 2, PEDESTAL, PEDESTAL, null);
    b.solid(0.5 - w / 2 - 0.012, 0.25, 0.5 - d / 2 - 0.012, 0.5 + w / 2 + 0.012, 0.275, 0.5 + d / 2 + 0.012, '#c9c2b4', '#c9c2b4', null);
    for (const [x, z, a] of [[0.5, 0.8, 'x'], [0.2, 0.5, 'z'], [0.8, 0.5, 'z']]) b.bench(x, z, a);
  }
  function statuePerson(b) {
    statueBase(b);
    const Y = 0.275;
    b.solid(0.465, Y, 0.48, 0.494, Y + 0.09, 0.52, BRONZE2, BRONZE2, null);
    b.solid(0.506, Y, 0.48, 0.535, Y + 0.09, 0.52, BRONZE2, BRONZE2, null);
    b.solid(0.455, Y + 0.09, 0.468, 0.545, Y + 0.19, 0.532, BRONZE, BRONZE, null);         // coat
    b.solid(0.478, Y + 0.19, 0.478, 0.522, Y + 0.235, 0.522, BRONZE, BRONZE, null);      // head
    b.solid(0.472, Y + 0.232, 0.472, 0.528, Y + 0.242, 0.528, BRONZE2, BRONZE2, null);   // hat brim
    b.solid(0.482, Y + 0.242, 0.482, 0.518, Y + 0.27, 0.518, BRONZE2, BRONZE2, null);    // hat
    b.solid(0.433, Y + 0.1, 0.484, 0.455, Y + 0.185, 0.516, BRONZE, BRONZE, null);       // left arm, down
    // right arm raised, holding up a book
    b.rbox(0.56, Y + 0.215, 0.5, 0.022, 0.1, 0.03, 0, 0, -0.45, BRONZE);
    b.rbox(0.585, Y + 0.27, 0.5, 0.045, 0.012, 0.055, 0, 0, -0.45, BRONZE2);
    b.ghost(0.545, Y + 0.16, 0.485, 0.59, Y + 0.28, 0.515, BRONZE, BRONZE);
  }
  function statueRider(b) {
    statueBase(b, 0.38, 0.18);
    const Y = 0.275, z = 0.5;
    // the horse: legs, body, neck and head, tail
    for (const [x, zz] of [[0.41, z - 0.03], [0.41, z + 0.008], [0.57, z + 0.008]]) b.solid(x, Y, zz, x + 0.022, Y + 0.085, zz + 0.022, BRONZE2, BRONZE2, null);
    b.rbox(0.585, Y + 0.075, z - 0.019, 0.022, 0.07, 0.022, 0, 0, 0.9, BRONZE2);                 // a front leg, lifted
    b.ghost(0.57, Y + 0.05, z - 0.03, 0.62, Y + 0.085, z - 0.008, BRONZE2, BRONZE2);
    b.solid(0.4, Y + 0.085, z - 0.035, 0.6, Y + 0.165, z + 0.035, BRONZE, BRONZE, null);
    b.rbox(0.62, Y + 0.2, z, 0.05, 0.11, 0.045, 0, 0, -0.55, BRONZE);
    b.rbox(0.66, Y + 0.24, z, 0.085, 0.04, 0.036, 0, 0, -0.45, BRONZE);
    b.ghost(0.6, Y + 0.165, z - 0.022, 0.65, Y + 0.24, z + 0.022, BRONZE, BRONZE);
    b.ghost(0.65, Y + 0.22, z - 0.018, 0.7, Y + 0.26, z + 0.018, BRONZE, BRONZE);
    b.rbox(0.39, Y + 0.12, z, 0.016, 0.08, 0.02, 0, 0, -0.5, BRONZE2);
    // the rider, sabre raised
    b.solid(0.475, Y + 0.165, z - 0.022, 0.52, Y + 0.255, z + 0.022, BRONZE, BRONZE, null);
    b.solid(0.482, Y + 0.255, z - 0.014, 0.508, Y + 0.285, z + 0.014, BRONZE, BRONZE, null);
    b.solid(0.47, Y + 0.285, z - 0.03, 0.52, Y + 0.297, z + 0.03, BRONZE2, BRONZE2, null);  // hat
    for (const s of [-1, 1]) b.solid(0.48, Y + 0.1, s < 0 ? z - 0.05 : z + 0.035, 0.51, Y + 0.17, s < 0 ? z - 0.035 : z + 0.05, BRONZE2, BRONZE2, null);
    b.rbox(0.53, Y + 0.27, z + 0.03, 0.016, 0.075, 0.016, 0, 0, -0.5, BRONZE);
    b.rbox(0.575, Y + 0.33, z + 0.03, 0.006, 0.11, 0.004, 0, 0, -0.5, '#8fb3a3');
    b.ghost(0.515, Y + 0.24, z + 0.022, 0.55, Y + 0.31, z + 0.038, BRONZE, BRONZE);
  }

  // ---- the tower in the centre: an old stone tower with a new glass top that leans in on one
  // side, a tall fin and landing pads; its top is the tallest building + 10 m (b.H) ----
  function tower(b) {
    const H = Math.max(2.5, b.H || 4);
    b.plate(0, 0, 2, 2, '#cfcac0');
    const stone = '#d8d2c6', stone2 = '#c2bbae', glass = '#86aecb', steel = '#d3dae1', trim = '#eef3f7';
    b.solid(0.3, B0, 0.3, 1.7, B0 + FL, 1.7, stone2, '#a9adb3', { bay: 0.2 });
    const h1 = H * 0.4, h2 = H * 0.48;
    b.solid(0.42, B0 + FL, 0.42, 1.58, h1, 1.58, stone, stone2, { bay: 0.14, fh: 0.13 });
    b.solid(0.5, h1, 0.5, 1.5, h2, 1.5, stone, stone2, { bay: 0.14, fh: 0.13 });
    // the glass part: its east side steps in as it rises
    const n = 8, g0 = h2, g1 = H * 0.9, xAt = (i) => 1.5 - (0.45 * (i + 1)) / n;
    for (let i = 0; i < n; i++) {
      const ya = g0 + ((g1 - g0) * i) / n, yb = g0 + ((g1 - g0) * (i + 1)) / n;
      b.solid(0.52, ya, 0.55, xAt(i), yb, 1.45, glass, steel, { bay: 0.1, fh: 0.1 });
      b.box(xAt(i) - 0.004, yb - 0.012, 0.545, xAt(i) + 0.004, yb, 1.455, trim);
    }
    // the fin on the west side up to the top, and the crown
    b.solid(0.44, g0, 0.68, 0.52, H, 1.32, steel, steel, { bay: 0.08, fh: 0.1 });
    b.solid(0.52, g1, 0.62, 0.92, H * 0.96, 1.38, glass, steel, { bay: 0.1, fh: 0.1 });
    b.box(0.43, H - 0.02, 0.67, 0.53, H, 1.33, trim);
    // landing pads sticking out on the east side
    for (const [t, cz] of [[0.55, 0.82], [0.7, 1.18]]) {
      const i = Math.min(n - 1, Math.floor(t * n)), y = g0 + ((g1 - g0) * (i + 0.5)) / n, x = xAt(i);
      b.cyl(x + 0.15, cz, 0.16, 0.16, y, y + 0.02, 16, '#8f99a4');
      b.ring(x + 0.15, cz, 0.1, 0.115, y + 0.0205, 16, '#f2c230');
      b.ghost(x, y, cz - 0.11, x + 0.27, y + 0.02, cz + 0.11, '#8f99a4', '#8f99a4');
    }
    // light strips on the corners of the stone tower
    for (const [x, z] of [[0.42, 0.42], [1.58, 0.42], [0.42, 1.58], [1.58, 1.58]]) b.box(x - 0.006, B0 + FL, z - 0.006, x + 0.006, h1, z + 0.006, trim);
  }

  // ---- small things that fill the gaps between buildings (b.m: room to the sides and back) ----
  const PASTEL = ['#e9a7b8', '#a7c7e9', '#f2d38a', '#b8e0b0', '#d7b8e6', '#f4b98a', '#9fd6cf', '#e6d2b5', '#f0a99a', '#c5d86d'];
  const AWNINGS = [['#d9473f', '#f6f4ee'], ['#2a9d8f', '#f6f4ee'], ['#264653', '#e9c46a'], ['#6a4c93', '#f6f4ee'], ['#1d6fb8', '#f6f4ee'], ['#3a7d44', '#f2e8cf']];
  const pick = (b, arr) => arr[Math.floor(b.rng() * arr.length) % arr.length];
  function shopFront(b, z0, floors) {
    const m = b.m, x0 = m.l, x1 = b.w - m.r, z1 = b.d - m.b, cx = (x0 + x1) / 2, top = B0 + floors * FL;
    const wall = pick(b, PASTEL);
    b.solid(x0, B0, z0, x1, top, z1, wall, '#a9adb3', { bay: 0.2 });
    b.box(x0 - 0.006, top, z0 - 0.006, x1 + 0.006, top + 0.025, z1 + 0.006, '#efece4');
    b.box(x0 + 0.03, B0 + 0.015, z0 - 0.004, x1 - 0.03, B0 + 0.17, z0, '#bfe1ea', { only: 'n' });
    b.box(cx - 0.035, B0, z0 - 0.007, cx + 0.035, B0 + 0.16, z0, DOOR, { only: 'n' });
    // a striped awning over the shop window
    const [a, c] = pick(b, AWNINGS), k = Math.max(4, Math.round((x1 - x0) / 0.05)), sw = (x1 - x0 - 0.02) / k;
    for (let i = 0; i < k; i++) b.rbox(x0 + 0.01 + sw * (i + 0.5), B0 + 0.2, z0 - 0.055, sw, 0.008, 0.12, -0.35, 0, 0, i % 2 ? c : a);
    return { x0, x1, z0, z1, cx, top, wall };
  }
  function shop(b) {
    b.plate(0, 0, b.w, b.d, PAVING);
    const s = shopFront(b, 0.3, b.rng() < 0.35 ? 3 : 2);
    // crates of fruit or flowers outside
    const goods = pick(b, [['#e63946', '#f4a261', '#90be6d'], ['#f7d1cd', '#e5989b', '#b5838d'], ['#ffd166', '#06d6a0', '#ef476f']]);
    for (let i = 0; i < 3; i++) { const x = s.x0 + 0.06 + i * 0.05; b.box(x, B0, 0.26, x + 0.04, B0 + 0.025, 0.295, '#a0703c'); b.box(x + 0.004, B0 + 0.025, 0.264, x + 0.036, B0 + 0.035, 0.291, goods[i]); }
  }
  function cafe(b) {
    b.plate(0, 0, b.w, b.d, PAVING);
    const s = shopFront(b, 0.5, 2);
    b.plate(s.x0, 0.3, s.x1, 0.5, '#c9b79c', 0.0335);
    const umb = pick(b, [['#d9473f', '#f6f4ee'], ['#2a9d8f', '#e9c46a'], ['#264653', '#f6f4ee']]);
    const xs = s.x1 - s.x0 > 0.5 ? [s.x0 + 0.12, s.x1 - 0.12] : [s.cx];
    for (const x of xs) {
      const z = 0.4;
      b.cyl(x, z, 0.03, 0.03, B0 + 0.035, B0 + 0.04, 8, WHITE); b.box(x - 0.004, B0, z - 0.004, x + 0.004, B0 + 0.035, z + 0.004, '#4b5058');
      for (const dx of [-0.05, 0.05]) b.box(x + dx - 0.012, B0, z - 0.012, x + dx + 0.012, B0 + 0.022, z + 0.012, '#4b5058');
      b.box(x - 0.003, B0, z - 0.003, x + 0.003, B0 + 0.12, z + 0.003, '#d9dce0');
      b.cyl(x, z, 0.085, 0, B0 + 0.1, B0 + 0.135, 8, umb[0]);
      b.cyl(x, z, 0.086, 0.086, B0 + 0.095, B0 + 0.1, 8, umb[1], { cap: false });
    }
  }
  function kiosk(b) {
    b.plate(0, 0, 1, 1, LAWN); b.plate(0.25, 0.25, 0.75, 0.72, PAVING, 0.0335);
    const c = pick(b, PASTEL), roof = pick(b, ['#d9473f', '#2a9d8f', '#1d6fb8']);
    b.solid(0.36, B0, 0.38, 0.64, 0.17, 0.62, c, c, null);
    b.solid(0.31, 0.17, 0.33, 0.69, 0.2, 0.67, roof, roof, null);
    b.box(0.4, 0.07, 0.374, 0.6, 0.14, 0.38, '#3b3f47', { only: 'n' });
    b.box(0.39, 0.065, 0.33, 0.61, 0.07, 0.38, '#d9dce0');
    b.bench(0.3, 0.8, 'x'); b.bench(0.7, 0.8, 'x');
    b.tree(0.82, 0.3, 0.6);
  }
  function park(b) {
    const w = b.w, d = b.d;
    b.plate(0, 0, w, d, LAWN);
    b.plate(w / 2 - 0.06, 0, w / 2 + 0.06, d, PAVING, 0.0335);
    b.plate(0, d / 2 - 0.06, w, d / 2 + 0.06, PAVING, 0.0336);
    if (w >= 2 && d >= 2) {
      // a pond in one quarter, a bandstand in the middle
      b.disc(0.55, d - 0.55, 0.3, 0.0337, 16, '#69c3e6'); b.ring(0.55, d - 0.55, 0.3, 0.33, 0.0338, 16, '#cfc6b6');
      b.disc(w / 2, d / 2, 0.22, 0.0339, 8, '#cfc6b6');
      b.solid(w / 2 - 0.15, B0, d / 2 - 0.15, w / 2 + 0.15, 0.06, d / 2 + 0.15, '#e8e2d4', '#c9a27a', null);
      for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b.solid(w / 2 + dx * 0.12 - 0.01, 0.06, d / 2 + dz * 0.12 - 0.01, w / 2 + dx * 0.12 + 0.01, 0.2, d / 2 + dz * 0.12 + 0.01, WHITE, WHITE, null);
      b.solid(w / 2 - 0.17, 0.2, d / 2 - 0.17, w / 2 + 0.17, 0.22, d / 2 + 0.17, WHITE, WHITE, null);
      b.cyl(w / 2, d / 2, 0.2, 0, 0.22, 0.34, 8, '#2f7d6d', { phase: Math.PI / 8 });
      b.spireMass(w / 2, d / 2, 0.2, 0.22, 0.34, '#2f7d6d', 2);
      for (const [x, z] of [[0.35, 0.35], [w - 0.35, 0.35], [w - 0.35, d - 0.35], [w - 0.7, d - 0.3], [0.3, d / 2 - 0.35]]) b.tree(x, z, 0.85 + b.rng() * 0.3);
      for (const [x, z, a] of [[w / 2 + 0.25, 0.3, 'z'], [w / 2 - 0.25, d - 0.3, 'z'], [0.3, d / 2 + 0.2, 'x']]) b.bench(x, z, a);
      // bushes on the lawn, clear of the paths, the pond and the bandstand
      const lawn = (x, z) => Math.abs(x - w / 2) > 0.14 && Math.abs(z - d / 2) > 0.14 && Math.hypot(x - 0.55, z - (d - 0.55)) > 0.42 && Math.hypot(x - w / 2, z - d / 2) > 0.34;
      b.bushes(8, 0.1, 0.1, w - 0.1, d - 0.1, lawn);
      b.walk([[w / 2, 0.05], [w / 2, d - 0.05]], 1, false);
      b.walk([[0.05, d / 2], [w - 0.05, d / 2]], 1, false);
    } else {
      for (const [x, z] of [[0.25, 0.25], [0.75, 0.75], [0.22, 0.75]]) b.tree(x, z, 0.75 + b.rng() * 0.3);
      b.bushes(2, 0.1, 0.1, 0.9, 0.9, (x, z) => !(x > 0.55 && z > 0.25 && z < 0.72));
      b.bench(0.7, 0.36, 'x');
      const fl = pick(b, ['#e63946', '#f4a261', '#ffd166', '#c77dff']);
      b.plate(0.6, 0.58, 0.86, 0.66, '#7a5a3a', 0.0337); for (let i = 0; i < 5; i++) b.ball(0.63 + i * 0.05, B0 + 0.015, 0.62, 0.014, fl);
    }
  }
  // a strip of park between the buildings: a gravel path along it, bushes, trees, a bench, a lamp
  function garden(b) {
    const w = b.w, d = b.d, zp = d / 2;
    b.plate(0, 0, w, d, LAWN);
    b.plate(0, zp - 0.05, w, zp + 0.05, GRAVEL, 0.0335);
    b.tree(0.3, 0.24, 0.8 + b.rng() * 0.3); b.tree(w - 0.35, d - 0.24, 0.8 + b.rng() * 0.3); b.tree(w * 0.55, 0.22, 0.75 + b.rng() * 0.3);
    b.bench(w * 0.3, zp + 0.13, 'x');
    b.lamp(w * 0.75, zp - 0.12);
    b.bushes(7, 0.08, 0.08, w - 0.08, d - 0.08, (x, z) => Math.abs(z - zp) > 0.13 && !(Math.abs(x - w * 0.3) < 0.14 && z > zp) && Math.hypot(x - w * 0.75, z - (zp - 0.12)) > 0.12);
    b.walk([[0.05, zp], [w - 0.05, zp]], 1, false);
  }

  // The city park (with the auto layout: in the centre, on the boulevard; at least 5 × 4 tiles): a
  // path all round, a fountain on a round square, a pond with a wooden bridge, trees, bushes along
  // the edges and on the lawns, benches and lamps along the paths. People stroll along the paths.
  function cityPark(b) {
    const w = b.w, d = b.d, m = b.m, rng = b.rng;
    const L = m.l + 0.1, R = w - m.r - 0.1, T = 0.4, Bk = d - m.b - 0.1;   // the lawn inside the sidewalks
    const loop = { x0: L + 0.3, x1: R - 0.3, z0: T + 0.3, z1: Bk - 0.3 }, PW = 0.07, PY = 0.0335;
    const zc = (loop.z0 + loop.z1) / 2;
    const fx = loop.x0 + (loop.x1 - loop.x0) * 0.3, fr = 0.42;                // the fountain's square
    // the pond: a wobbly oval in the other part, the cross path runs over it on a bridge
    const px = loop.x0 + (loop.x1 - loop.x0) * 0.7;
    const prx = Math.min(1.1, (loop.x1 - px) - 0.3, px - (fx + fr) - 0.35), prz = Math.min(1.2, (loop.z1 - loop.z0) / 2 - 0.3);
    const ph = rng() * 6.3, wob = (a) => 1 + 0.12 * Math.sin(3 * a + ph) + 0.06 * Math.sin(5 * a + 2 * ph);
    const inPond = (x, z, pad = 0) => { const dx = x - px, dz = z - zc, a = Math.atan2(dz / prz, dx / prx), k = wob(a); return Math.hypot(dx / (prx * k + pad), dz / (prz * k + pad)) < 1; };
    b.plate(0, 0, w, d, LAWN);
    // the pond (water, a bank of stones round it)
    const N = 28, edge = (a, s) => [px + Math.cos(a) * prx * wob(a) * s, zc + Math.sin(a) * prz * wob(a) * s];
    for (let i = 0; i < N; i++) {
      const a0 = (i / N) * 2 * Math.PI, a1 = ((i + 1) / N) * 2 * Math.PI, p0 = edge(a0, 1), p1 = edge(a1, 1), q0 = edge(a0, 1.08), q1 = edge(a1, 1.08);
      b.tri([px, 0.0337, zc], [p0[0], 0.0337, p0[1]], [p1[0], 0.0337, p1[1]], POND, [0, 1, 0]);
      b.quad([p0[0], 0.0338, p0[1]], [q0[0], 0.0338, q0[1]], [q1[0], 0.0338, q1[1]], [p1[0], 0.0338, p1[1]], BANK, [0, 1, 0]);
    }
    const ba = edge(Math.PI, 1.08)[0] - 0.12, bb = edge(0, 1.08)[0] + 0.12;      // the bridge's ends
    // paths: all round, the cross path (broken by the pond), from the front to the back
    b.plate(loop.x0 - PW, loop.z0 - PW, loop.x1 + PW, loop.z0 + PW, PAVING, PY);
    b.plate(loop.x0 - PW, loop.z1 - PW, loop.x1 + PW, loop.z1 + PW, PAVING, PY);
    b.plate(loop.x0 - PW, loop.z0 - PW, loop.x0 + PW, loop.z1 + PW, PAVING, PY);
    b.plate(loop.x1 - PW, loop.z0 - PW, loop.x1 + PW, loop.z1 + PW, PAVING, PY);
    b.plate(L - 0.1, zc - PW, ba + 0.02, zc + PW, PAVING, PY);
    b.plate(bb - 0.02, zc - PW, R + 0.1, zc + PW, PAVING, PY);
    b.plate(fx - PW, 0, fx + PW, Bk + 0.1, PAVING, PY);
    b.disc(fx, zc, fr, 0.0336, 20, PAVING);
    // the fountain: a round stone basin with water, a column with a bowl, a jet
    b.cyl(fx, zc, 0.26, 0.26, B0, B0 + 0.045, 16, FOUNTAIN_STONE, { cap: false });
    b.ring(fx, zc, 0.225, 0.26, B0 + 0.045, 16, FOUNTAIN_STONE);
    b.disc(fx, zc, 0.225, B0 + 0.035, 16, FOUNTAIN_WATER);
    b.cyl(fx, zc, 0.035, 0.03, B0 + 0.035, B0 + 0.14, 8, FOUNTAIN_STONE);
    b.cyl(fx, zc, 0.03, 0.1, B0 + 0.14, B0 + 0.165, 12, FOUNTAIN_STONE, { cap: false });
    b.disc(fx, zc, 0.095, B0 + 0.16, 12, FOUNTAIN_WATER);
    b.cyl(fx, zc, 0.012, 0.004, B0 + 0.16, B0 + 0.26, 6, FOUNTAIN_WATER);
    // the bridge: an arched wooden deck with railings
    const deckY = b.bridge(ba, bb, zc, 0.17, 0.045);
    // benches round the fountain and along the paths, lamps at the corners and the crossings
    for (const [dx, dz, a] of [[0, -1, 'x'], [0, 1, 'x'], [-1, 0, 'z']]) b.bench(fx + dx * (fr + 0.07), zc + dz * (fr + 0.07), a);
    const benches = [];
    for (let x = loop.x0 + 0.6; x < loop.x1 - 0.4; x += 1.3) if (Math.abs(x - fx) > 0.3) { benches.push([x, loop.z0 + 0.14]); b.bench(x, loop.z0 + 0.14, 'x'); }
    for (let x = loop.x0 + 1.2; x < loop.x1 - 0.4; x += 1.3) if (Math.abs(x - fx) > 0.3) { benches.push([x, loop.z1 - 0.14]); b.bench(x, loop.z1 - 0.14, 'x'); }
    const lamps = [[loop.x0 + 0.12, loop.z0 + 0.12], [loop.x1 - 0.12, loop.z0 + 0.12], [loop.x0 + 0.12, loop.z1 - 0.12], [loop.x1 - 0.12, loop.z1 - 0.12],
      [fx + 0.14, loop.z0 - 0.14], [ba - 0.08, zc + 0.14], [bb + 0.08, zc - 0.14]];
    for (const [x, z] of lamps) b.lamp(x, z);
    // what has to stay clear of trees and bushes
    const onPath = (x, z, pad) => (Math.abs(z - loop.z0) < PW + pad || Math.abs(z - loop.z1) < PW + pad) && x > loop.x0 - PW - pad && x < loop.x1 + PW + pad
      || (Math.abs(x - loop.x0) < PW + pad || Math.abs(x - loop.x1) < PW + pad) && z > loop.z0 - PW - pad && z < loop.z1 + PW + pad
      || Math.abs(z - zc) < PW + pad || Math.abs(x - fx) < PW + pad;
    const clear = (x, z, pad) => !onPath(x, z, pad) && Math.hypot(x - fx, z - zc) > fr + pad && !inPond(x, z, pad + 0.06)
      && !lamps.some(([lx, lz]) => Math.hypot(x - lx, z - lz) < pad + 0.08) && !benches.some(([bx, bz]) => Math.hypot(x - bx, z - bz) < pad + 0.1);
    // trees: scattered over the lawns, some along the edge
    b.trees(Math.round((R - L) * (Bk - T) * 0.7), L + 0.05, T + 0.05, R - 0.05, Bk - 0.05, (x, z) => clear(x, z, 0.16), 0.38);
    // bushes: a hedge along the edges (open where the paths come in), clumps on the lawns and by the pond
    const hedge = [];
    for (let x = L + 0.08; x <= R - 0.08; x += 0.17) hedge.push([x, T - 0.02], [x, Bk + 0.02]);
    for (let z = T + 0.15; z <= Bk - 0.15; z += 0.17) hedge.push([L - 0.02, z], [R + 0.02, z]);
    for (const [x, z] of hedge) if (Math.abs(x - fx) > 0.18 && Math.abs(z - zc) > 0.18) b.bush(x, z);
    b.bushes(Math.round((R - L) * (Bk - T) * 1.2), L + 0.12, T + 0.12, R - 0.12, Bk - 0.12, (x, z) => clear(x, z, 0.07));
    // the walks: round the park, and across it over the bridge
    b.walk([[loop.x0, loop.z0], [loop.x1, loop.z0], [loop.x1, loop.z1], [loop.x0, loop.z1]], Math.max(4, Math.round((loop.x1 - loop.x0 + loop.z1 - loop.z0) * 1.6)), true);
    const arc = (s) => [[fx - fr, zc], [fx - fr * 0.7, zc + s * fr * 0.7], [fx, zc + s * fr], [fx + fr * 0.7, zc + s * fr * 0.7], [fx + fr, zc]];
    b.walk([[L - 0.05, zc], ...arc(1), ...deckY.map(([x, y]) => [x, zc, y]), [R + 0.05, zc]], 2, false);
    b.walk([[fx, 0.1], [fx, zc - fr], [fx - fr * 0.7, zc - fr * 0.7], [fx - fr, zc], [fx - fr * 0.7, zc + fr * 0.7], [fx, zc + fr], [fx, Bk + 0.05]], 2, false);

  }

  function playground(b) {
    b.plate(0, 0, 1, 1, LAWN);
    b.plate(0.25, 0.28, 0.75, 0.75, '#d9744a', 0.0335);
    b.plate(0.62, 0.32, 0.74, 0.46, '#e9d8a6', 0.0337);
    for (const [x0, z0, x1, z1] of [[0.6, 0.3, 0.76, 0.32], [0.6, 0.46, 0.76, 0.48], [0.6, 0.32, 0.62, 0.46], [0.74, 0.32, 0.76, 0.46]]) b.box(x0, B0, z0, x1, B0 + 0.02, z1, '#a0703c');
    // swings
    for (const x of [0.3, 0.52]) b.solid(x - 0.008, B0, 0.6, x + 0.008, 0.15, 0.616, '#e63946', '#e63946', null);
    b.solid(0.292, 0.15, 0.598, 0.528, 0.162, 0.618, '#e63946', '#e63946', null);
    for (const x of [0.37, 0.45]) { b.box(x - 0.002, 0.06, 0.606, x + 0.002, 0.15, 0.61, '#4b5058'); b.box(x - 0.02, 0.055, 0.598, x + 0.02, 0.062, 0.618, '#2a9d8f'); }
    // a slide
    b.solid(0.36, B0, 0.36, 0.44, 0.13, 0.44, '#f4a261', '#f4a261', null);
    b.rbox(0.51, 0.08, 0.4, 0.16, 0.008, 0.06, 0, 0, -0.62, '#457b9d');
    b.bench(0.5, 0.82, 'x'); b.tree(0.82, 0.82, 0.7);
  }
  function supermarket(b) {
    b.plate(0, 0, 2, 2, '#8d9096');
    const wall = '#ece9e1', band = pick(b, ['#e63946', '#1d6fb8', '#2a9d8f', '#f2a541']);
    b.solid(0.3, B0, 1.05, 1.7, B0 + 0.3, 1.7, wall, '#b4b8be', null);
    b.box(0.295, B0 + 0.22, 1.045, 1.705, B0 + 0.3, 1.705, band, { only: 'nwe' });
    b.box(0.7, B0, 1.044, 1.3, B0 + 0.2, 1.05, '#bfe1ea', { only: 'n' });
    b.box(0.68, B0 + 0.19, 0.95, 1.32, B0 + 0.215, 1.044, band);
    for (let i = 0; i <= 5; i++) b.plate(0.38 + i * 0.25 - 0.006, 0.4, 0.38 + i * 0.25 + 0.006, 0.66, WHITE, 0.0335);
    for (let i = 0; i < 5; i++) if (b.rng() < 0.65) b.car(0.505 + i * 0.25, 0.53);
    b.tree(0.35, 0.85, 0.7); b.tree(1.65, 0.85, 0.7);
  }
  // ---- the big chains (no names, no logos: shapes and colours only) ----
  // the app's cars and vans (CityCanvas Hg / Vg, the same boxes): [x, y, z, w, h, d, colour], the
  // corner and size of each box, the front at +x, the length along x
  const APP_CARS = ['#4f8fd8', '#5aa0e6', '#e25d5d', '#f2f2f2', '#7bc77b', '#f0a24a'];
  const CAR_GLASS = '#5fe0d8', TYRE = '#2a2a2e', HEAD = '#fff6c2', TAIL = '#c8322a';
  function appCar(kind, color) {
    const body = kind === 'taxi' ? '#f6e46f' : kind === 'police' ? '#1f2230' : kind === 'sport' ? '#e8434f' : color;
    const roof = kind === 'police' || kind === 'sport' ? '#f4f4f4' : body;
    const r = [[-0.11, 0.022, -0.0525, 0.22, 0.045, 0.105, body], [-0.055, 0.067, -0.0445, 0.1, 0.04, 0.089, CAR_GLASS], [-0.05, 0.107, -0.0425, 0.09, 0.008, 0.085, roof],
      [0.106, 0.035, -0.0405, 0.006, 0.014, 0.02, HEAD], [0.106, 0.035, 0.0205, 0.006, 0.014, 0.02, HEAD], [-0.112, 0.035, -0.0405, 0.006, 0.014, 0.02, TAIL], [-0.112, 0.035, 0.0205, 0.006, 0.014, 0.02, TAIL]];
    if (kind === 'police') r.push([-0.005, 0.067, -0.0505, 0.095, 0.03, 0.101, '#f4f4f4'], [-0.005, 0.115, -0.03, 0.03, 0.016, 0.028, '#e33b3b'], [-0.005, 0.115, 0.002, 0.03, 0.016, 0.028, '#3b6fe3']);
    if (kind === 'taxi') r.push([-0.01, 0.115, -0.025, 0.04, 0.02, 0.05, '#222222']);
    if (kind === 'sport') r.push([-0.11, 0.075, -0.0525, 0.02, 0.012, 0.105, '#e8434f']);
    for (const e of [-0.065, 0.065]) for (const t of [-0.054, 0.038]) r.push([e - 0.022, 0, t, 0.044, 0.04, 0.016, TYRE]);
    return r;
  }
  function appVan(o = {}) {
    const r = [[-0.18, 0.012, -0.0525, 0.36, 0.03, 0.105, TYRE], [0.045, 0.03, -0.0575, 0.135, 0.13, 0.115, o.cab || '#f0a24a'],
      [0.176, 0.09, -0.0495, 0.006, 0.05, 0.099, CAR_GLASS], [0.11, 0.09, -0.0585, 0.05, 0.04, 0.002, CAR_GLASS], [0.11, 0.09, 0.0565, 0.05, 0.04, 0.002, CAR_GLASS],
      [0.176, 0.035, -0.0455, 0.006, 0.014, 0.02, HEAD], [0.176, 0.035, 0.0255, 0.006, 0.014, 0.02, HEAD], [-0.182, 0.035, -0.0455, 0.006, 0.014, 0.02, TAIL], [-0.182, 0.035, 0.0255, 0.006, 0.014, 0.02, TAIL]];
    if (o.box !== null) r.push([-0.18, 0.03, -0.0575, 0.22, 0.17, 0.115, o.box || '#e9ecef']);
    for (const e of [-0.13, 0.1]) for (const t of [-0.059, 0.043]) r.push([e - 0.022, 0, t, 0.044, 0.04, 0.016, TYRE]);
    return r.concat(o.extra || []);
  }
  // the service vehicles: the app's van with other boxes (also driven by the services script)
  function appFiretruck() {
    const ladder = [[-0.17, 0.2, -0.035, 0.3, 0.008, 0.006, '#eeeeee'], [-0.17, 0.2, 0.029, 0.3, 0.008, 0.006, '#eeeeee']];
    for (let k = 0; k < 8; k++) ladder.push([-0.16 + k * 0.038, 0.2, -0.029, 0.006, 0.006, 0.058, '#eeeeee']);
    return appVan({ box: '#d4372c', cab: '#d4372c', extra: [[-0.181, 0.09, -0.0585, 0.22, 0.012, 0.117, '#eeeeee'], [0.09, 0.16, -0.03, 0.04, 0.015, 0.06, '#3d7bff'], ...ladder] });
  }
  const appAmbulance = () => appVan({ box: '#f7f7f2', cab: '#f7f7f2', extra: [[-0.181, 0.1, -0.0585, 0.357, 0.022, 0.117, '#f2c230'], [0.07, 0.16, -0.03, 0.05, 0.015, 0.06, '#3d7bff']] });
  const appGarbage = () => appVan({ box: '#3f8f4e', cab: '#f2f2f2', extra: [[-0.181, 0.06, -0.0585, 0.222, 0.02, 0.117, '#f2c230'], [-0.19, 0.03, -0.05, 0.012, 0.08, 0.1, '#2b2f38']] });
  const appTanker = (band = '#e63946') => appVan({ box: null, cab: band, extra: [
    [-0.18, 0.05, -0.0575, 0.215, 0.11, 0.115, '#dfe2e6'], [-0.18, 0.035, -0.045, 0.215, 0.14, 0.09, '#dfe2e6'], [-0.178, 0.095, -0.0585, 0.211, 0.025, 0.117, band]] });
  // a vehicle's boxes by kind (scLandmarks.vehicle): [x, y, z, w, h, d, colour], front at +x
  // a hearse: the app's car stretched, black, a long dark rear compartment with a chrome strip
  function appHearse() {
    // 0.36 long (the app's car: 0.22); the windscreen reaches the roof, which runs over the whole back
    const B = '#16161a', r = [[-0.18, 0.022, -0.0525, 0.36, 0.045, 0.105, B],
      [0.03, 0.067, -0.0445, 0.07, 0.048, 0.089, CAR_GLASS],                           // windscreen and front side windows, up to the roof
      [-0.175, 0.067, -0.0475, 0.205, 0.048, 0.095, B],                                // the long rear compartment
      [-0.15, 0.075, -0.0485, 0.16, 0.028, 0.097, '#3a3a44'],                          // its dark side windows
      [-0.175, 0.115, -0.0475, 0.28, 0.008, 0.095, B],                                 // roof, windscreen to the back
      [-0.18, 0.062, -0.0535, 0.36, 0.004, 0.107, '#c9ccd2'],                          // chrome strip
      [0.176, 0.035, -0.0405, 0.006, 0.014, 0.02, HEAD], [0.176, 0.035, 0.0205, 0.006, 0.014, 0.02, HEAD], [-0.182, 0.035, -0.0405, 0.006, 0.014, 0.02, TAIL], [-0.182, 0.035, 0.0205, 0.006, 0.014, 0.02, TAIL]];
    for (const e of [-0.12, 0.115]) for (const t of [-0.054, 0.038]) r.push([e - 0.022, 0, t, 0.044, 0.04, 0.016, TYRE]);
    return r;
  }
  function vehicleBoxes(kind, color) {
    if (kind === 'ambulance') return appAmbulance();
    if (kind === 'hearse') return appHearse();
    if (kind === 'firetruck') return appFiretruck();
    if (kind === 'garbage') return appGarbage();
    if (kind === 'tanker') return appTanker(color);
    if (kind === 'van') return appVan({ box: color });
    return appCar(kind, color || APP_CARS[Math.floor(Math.random() * APP_CARS.length)]);
  }
  const ASPHALT = '#8d9096', GLASS = '#bfe1ea';
  // a row of parking bays from x0 to x1 (bays `bay` wide, z0…z1 deep), some taken
  function parking(b, x0, x1, z0, z1, bay = 0.25, fill = 0.6) {
    const n = Math.max(1, Math.floor((x1 - x0) / bay));
    for (let i = 0; i <= n; i++) b.plate(x0 + i * bay - 0.006, z0, x0 + i * bay + 0.006, z1, WHITE, 0.0335);
    for (let i = 0; i < n; i++) if (b.rng() < fill) b.car(x0 + (i + 0.5) * bay, (z0 + z1) / 2); else b.spot('bay', x0 + (i + 0.5) * bay, (z0 + z1) / 2);
  }
  // a drive-through lane along the right side (x0…x1), from the road to the back, with arrows and a menu board
  function driveThru(b, x0, x1, z0, z1, wallX) {
    b.plate(x0, z0, x1, z1, '#73777e', 0.0334);
    const cx = (x0 + x1) / 2;
    for (let z = z0 + 0.15; z < z1 - 0.1; z += 0.35) b.tri([cx - 0.04, 0.0337, z + 0.08], [cx + 0.04, 0.0337, z + 0.08], [cx, 0.0337, z], WHITE, [0, 1, 0]);
    b.box(x1 - 0.02, B0, z1 - 0.42, x1 - 0.01, 0.1, z1 - 0.4, '#4b5058');
    b.box(x1 - 0.03, 0.06, z1 - 0.5, x1 - 0.008, 0.17, z1 - 0.32, '#2b2f38');
    b.box(x1 - 0.031, 0.075, z1 - 0.49, x1 - 0.03, 0.16, z1 - 0.33, '#f2e6b8', { only: 'w' });
    if (wallX) b.box(wallX, 0.07, z1 - 0.75, wallX + 0.006, 0.19, z1 - 0.55, GLASS, { only: 'e' });
  }
  // a pole up to y with a turning piece on top (drawn by fn around the pole's top)
  function poleSign(b, x, z, y, fn) {
    b.box(x - 0.014, B0, z - 0.014, x + 0.014, y, z + 0.014, '#9aa0a8');
    b.piece('spin', [x, y, z], fn);
  }
  // a tapered cylinder in vertical stripes (the chicken bucket)
  function stripes(b, cx, cz, r0, r1, y0, y1, n, cols) {
    const p = (r, y, a) => [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r];
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * 2 * Math.PI, a1 = ((i + 1) / n) * 2 * Math.PI, am = (a0 + a1) / 2;
      b.quad(p(r0, y0, a0), p(r0, y0, a1), p(r1, y1, a1), p(r1, y1, a0), cols[i % cols.length], [Math.cos(am), 0, Math.sin(am)]);
      b.tri([cx, y0, cz], p(r0, y0, a0), p(r0, y0, a1), cols[i % cols.length], [0, -1, 0]);
    }
  }

  // a furniture warehouse: a huge blue box with a yellow band, a yellow entrance, a big car park
  function furniture(b) {
    b.plate(0, 0, 4, 3, ASPHALT);
    const blue = '#1b5fae', yellow = '#f7d117', roof = '#9aa1aa', top = 0.68;
    b.solid(0.3, B0, 1.2, 3.7, top, 2.7, blue, roof, null);
    b.box(0.295, top - 0.11, 1.195, 3.705, top - 0.06, 2.705, yellow, { only: 'nwe' });
    // the entrance: a yellow block sticking out, glass doors under a blue canopy
    b.solid(0.55, B0, 0.98, 1.45, 0.44, 1.2, yellow, roof, null);
    b.box(0.72, B0, 0.974, 1.28, 0.2, 0.98, GLASS, { only: 'n' });
    for (let x = 0.72; x <= 1.29; x += 0.14) b.box(x - 0.004, B0, 0.97, x + 0.004, 0.2, 0.974, '#5d626d');
    b.box(0.68, 0.2, 0.86, 1.32, 0.225, 0.98, blue);
    b.sign('MEUBELS', 0.62, 0.27, 0.974, 1.38, 0.4, 'n', { bg: blue, fg: yellow });
    // the restaurant's windows high up, and a big blank panel on the box
    b.box(2.55, 0.34, 1.194, 3.55, 0.48, 1.2, GLASS, { only: 'n' });
    for (let x = 2.55; x <= 3.56; x += 0.1) b.box(x - 0.004, 0.34, 1.19, x + 0.004, 0.48, 1.194, '#d7dde3');
    b.sign('MEUBELS', 1.7, 0.3, 1.194, 2.35, 0.52, 'n', { bg: yellow, fg: blue });
    b.sign('MEUBELS', 0.294, 0.3, 1.5, 0.294, 0.52, 'w', { bg: yellow, fg: blue, z1: 2.2 });
    // loading docks on the side, a cart shelter, flags, the car park
    for (const z of [1.6, 1.95, 2.3]) { b.box(3.7, B0, z - 0.12, 3.706, 0.22, z + 0.12, '#c5c9ce', { only: 'e' }); b.box(3.706, 0.22, z - 0.14, 3.76, 0.235, z + 0.14, '#5d626d'); }
    parking(b, 1.6, 3.6, 0.36, 0.84, 0.25, 0.7);
    b.van(0.475, 0.6, { back: true });
    b.box(0.72, 0.15, 0.5, 1.28, 0.165, 0.7, blue);
    for (const [x, z] of [[0.74, 0.52], [1.26, 0.52], [0.74, 0.68], [1.26, 0.68]]) b.box(x - 0.006, B0, z - 0.006, x + 0.006, 0.15, z + 0.006, '#9aa0a8');
    for (let i = 0; i < 6; i++) b.box(0.8 + i * 0.075, B0, 0.56, 0.85 + i * 0.075, 0.06, 0.64, '#c9ced4');
    [blue, yellow, blue].forEach((c, i) => {
      const x = 1.85 + i * 0.15;
      b.box(x - 0.005, B0, 0.31, x + 0.005, 0.62, 0.315, '#d9dce0');
      b.box(x + 0.005, 0.5, 0.311, x + 0.12, 0.6, 0.314, c);
    });
    b.tree(3.55, 0.95, 0.7); b.tree(0.4, 0.95, 0.7);
  }

  // a burger restaurant: brown with an orange corner and a red band, a giant burger turning on a pole
  function burger(b) {
    b.plate(0, 0, 2, 2, ASPHALT);
    const brown = '#6e3f26', orange = '#ef7d22', red = '#d0281c', cream = '#f3e6cf', roof = '#7d8189';
    b.solid(0.3, B0, 0.85, 1.35, 0.3, 1.7, brown, roof, { bay: 0.18, fh: 0.27 });
    b.box(0.295, 0.25, 0.845, 1.355, 0.3, 1.705, red, { only: 'nswe' });
    b.solid(0.3, B0, 0.74, 0.72, 0.44, 1.12, orange, roof, null);
    b.box(0.42, B0, 0.734, 0.6, 0.2, 0.74, GLASS, { only: 'n' });
    b.sign('BURGERS', 0.34, 0.27, 0.734, 0.68, 0.4, 'n', { bg: cream, fg: red });
    b.box(0.72, 0.36, 0.84, 1.35, 0.38, 1.1, red);
    // a terrace with tables
    for (const x of [0.85, 1.12]) { b.box(x - 0.004, B0, 0.72 - 0.004, x + 0.004, B0 + 0.05, 0.72 + 0.004, '#4b5058'); b.cyl(x, 0.72, 0.045, 0.045, B0 + 0.05, B0 + 0.056, 8, cream); }
    driveThru(b, 1.43, 1.72, 0.5, 1.85, 1.35);
    parking(b, 0.32, 1.32, 0.3, 0.6, 0.25, 0.55);
    poleSign(b, 1.58, 0.34, 0.78, () => {
      const x = 1.58, z = 0.34, y = 0.78;
      b.cyl(x, z, 0.1, 0.11, y, y + 0.045, 12, '#d9913a');
      b.cyl(x, z, 0.118, 0.118, y + 0.045, y + 0.075, 12, '#5a2d1a');
      b.box(x - 0.1, y + 0.075, z - 0.1, x + 0.1, y + 0.083, z + 0.1, '#ffc928');
      b.cyl(x, z, 0.122, 0.122, y + 0.083, y + 0.094, 12, '#5fb33f');
      b.cyl(x, z, 0.108, 0.108, y + 0.094, y + 0.106, 12, '#e0402c');
      b.cyl(x, z, 0.112, 0.112, y + 0.106, y + 0.13, 12, '#e09a40');
      b.dome(x, z, 0.112, y + 0.13, 0.075, 12, 3, '#e09a40');
      for (let i = 0; i < 9; i++) { const a = i * 2.4, r = 0.035 + (i % 3) * 0.022; b.ball(x + Math.cos(a) * r, y + 0.13 + 0.075 * Math.sqrt(1 - (r / 0.112) ** 2), z + Math.sin(a) * r, 0.008, '#fbf1d6'); }
    });
  }

  // a fried-chicken place: white with a red-and-white striped roof, a bucket turning on a pole
  function chicken(b) {
    b.plate(0, 0, 2, 2, ASPHALT);
    const white = '#f4f1ea', red = '#c41f2e', roof = '#7d8189';
    b.solid(0.3, B0, 0.85, 1.38, 0.27, 1.7, white, roof, { bay: 0.2, fh: 0.24 });
    b.box(0.295, B0, 0.845, 1.385, 0.075, 1.705, red, { only: 'nswe' });
    b.mansard(0.25, 0.8, 1.43, 1.75, 0.27, 0.4, 0.08, [red, WHITE], 0.07, roof);
    b.ghost(0.33, 0.27, 0.88, 1.35, 0.4, 1.67, red, roof);
    b.box(0.7, B0, 0.839, 0.98, 0.2, 0.845, GLASS, { only: 'n' });
    b.sign('KIP', 0.66, 0.205, 0.839, 1.02, 0.262, 'n', { bg: red, fg: WHITE });
    driveThru(b, 1.46, 1.72, 0.5, 1.85, 1.38);
    parking(b, 0.32, 1.32, 0.3, 0.62, 0.25, 0.55);
    poleSign(b, 1.6, 0.34, 0.72, () => {
      const x = 1.6, z = 0.34, y = 0.72;
      stripes(b, x, z, 0.085, 0.115, y, y + 0.2, 14, [red, WHITE]);
      b.cyl(x, z, 0.117, 0.117, y + 0.2, y + 0.215, 14, red);
      for (let i = 0; i < 7; i++) { const a = i * 0.9; b.ball(x + Math.cos(a) * 0.06, y + 0.225, z + Math.sin(a) * 0.06, 0.04, '#c9852f'); }
    });
  }

  // a hamburger restaurant of the classic kind: brick, a red mansard roof, a tall pylon, a play area
  function fastfood(b) {
    b.plate(0, 0, 2, 2, ASPHALT);
    const brick = '#a9553b', red = '#b3262b', yellow = '#ffc72c', roof = '#7d8189';
    b.solid(0.3, B0, 0.9, 1.38, 0.24, 1.7, brick, roof, { bay: 0.2, fh: 0.22 });
    b.box(0.255, 0.232, 0.855, 1.425, 0.25, 1.745, yellow);
    b.mansard(0.26, 0.86, 1.42, 1.74, 0.25, 0.38, 0.07, [red], 0, roof);
    b.ghost(0.33, 0.24, 0.93, 1.35, 0.38, 1.67, red, roof);
    b.box(0.95, B0, 0.82, 1.25, 0.2, 0.9, GLASS);
    b.box(0.94, 0.2, 0.81, 1.26, 0.22, 0.9, red);
    b.sign('RESTAURANT', 0.97, 0.205, 0.808, 1.23, 0.218, 'n', { bg: yellow, fg: red });
    // the play area: a glass room with tubes and a slide
    b.solid(0.32, B0, 0.55, 0.82, 0.3, 0.9, '#d7eef3', '#e9eaec', { bay: 0.08, fh: 0.1 });
    for (const [x, z, c] of [[0.5, 0.52, '#e63946'], [0.7, 0.52, '#2a9d8f']]) b.rbox(x, 0.2, z, 0.05, 0.05, 0.12, 0.3, 0, 0, c);
    b.rbox(0.4, 0.17, 0.48, 0.05, 0.012, 0.24, 0.85, 0, 0, '#f4a261');
    b.cyl(0.57, 0.725, 0.08, 0.08, 0.3, 0.34, 12, '#457b9d');
    driveThru(b, 1.46, 1.72, 0.5, 1.85, 1.38);
    parking(b, 0.9, 1.4, 0.3, 0.62, 0.25, 0.6);
    // the pylon: a red post with a yellow panel on top (blank)
    b.box(1.57, B0, 0.3, 1.61, 0.95, 0.34, red);
    b.box(1.47, 0.8, 0.3, 1.71, 1.0, 0.34, red);
    b.box(1.49, 0.82, 0.296, 1.69, 0.98, 0.344, yellow);
  }

  // a discount supermarket: low, a roof that rises to the front over the entrance, a glass corner
  function discounter(b) {
    b.plate(0, 0, 3, 2, ASPHALT);
    const wall = '#dcdfe3', acc = pick(b, ['#1d4f9c', '#e2001a', '#00843d']), roof = '#a9adb3';
    b.solid(0.3, B0, 1.0, 2.7, 0.3, 1.72, wall, roof, null);
    b.ghost(0.3, 0.3, 1.0, 2.7, 0.35, 1.5, roof, roof);
    b.ghost(0.3, 0.35, 1.0, 2.7, 0.41, 1.2, roof, roof);
    // the sloping roof and its ends
    b.quad([0.27, 0.3, 1.75], [2.73, 0.3, 1.75], [2.73, 0.45, 0.84], [0.27, 0.45, 0.84], roof, [0, 1, 0.2]);
    b.quad([0.27, 0.3, 1.75], [2.73, 0.3, 1.75], [2.73, 0.45, 0.84], [0.27, 0.45, 0.84], '#7d8189', [0, -1, -0.2]);
    for (const x of [0.3, 2.7]) b.tri([x, 0.3, 1.72], [x, 0.3, 1.0], [x, 0.43, 1.0], wall, [x < 1 ? -1 : 1, 0, 0]);
    b.box(0.26, 0.4, 0.83, 2.74, 0.46, 0.85, acc);
    for (const x of [0.3, 2.7]) b.box(x - 0.012, B0, 0.84, x + 0.012, 0.4, 0.864, '#9aa0a8');
    // glass front with mullions, a blank sign on the wall
    b.box(1.55, B0, 0.994, 2.68, 0.27, 1.0, GLASS, { only: 'n' });
    for (let x = 1.55; x <= 2.69; x += 0.14) b.box(x - 0.004, B0, 0.99, x + 0.004, 0.27, 0.994, '#5d626d');
    b.sign('SUPERMARKT', 0.45, 0.1, 0.994, 1.4, 0.24, 'n', { bg: acc, fg: WHITE });
    // carts, the car park
    b.box(0.32, 0.14, 0.86, 0.62, 0.15, 0.96, '#9aa0a8');
    for (let i = 0; i < 5; i++) b.box(0.34 + i * 0.055, B0, 0.88, 0.38 + i * 0.055, 0.06, 0.95, '#c9ced4');
    parking(b, 0.35, 2.65, 0.32, 0.76, 0.25, 0.65);
  }

  // a petrol station: a canopy over two islands with four pumps (they blow up: see "Pumps" below),
  // a shop, a price pylon, sometimes a tanker filling the tanks
  function petrol(b) {
    b.plate(0, 0, 2, 2, ASPHALT);
    const band = pick(b, ['#e63946', '#f2c230', '#2a9d8f', '#1d6fb8', '#e76f51']), dark = '#2b2f38';
    for (const [x, z] of [[0.45, 0.6], [1.25, 0.6], [0.45, 1.0], [1.25, 1.0]]) b.solid(x - 0.02, B0, z - 0.02, x + 0.02, 0.3, z + 0.02, '#d9dce0', '#d9dce0', null);
    b.solid(0.33, 0.3, 0.42, 1.37, 0.34, 1.18, '#f4f4f2', '#e9eaec', null);
    b.box(0.325, 0.302, 0.415, 1.375, 0.335, 1.185, band, { only: 'nswe' });
    for (const x of [0.55, 0.85, 1.15]) b.box(x - 0.05, 0.296, 0.5, x + 0.05, 0.3, 1.1, '#fffbe0');
    // the islands and their pumps
    for (const z of [0.6, 1.0]) {
      b.box(0.52, B0, z - 0.03, 1.18, B0 + 0.015, z + 0.03, '#cfd3d8');
      for (const x of [0.52, 1.18]) b.box(x - 0.01, B0, z - 0.01, x + 0.01, B0 + 0.06, z + 0.01, '#f2c230');
      for (const x of [0.7, 1.0]) b.piece('pump', [x, B0 + 0.015, z], () => {
        const y = B0 + 0.015;
        b.box(x - 0.035, y, z - 0.018, x + 0.035, y + 0.11, z + 0.018, '#eceef0');
        b.box(x - 0.037, y + 0.11, z - 0.02, x + 0.037, y + 0.135, z + 0.02, band);
        for (const s of [-1, 1]) {
          b.box(x - 0.022, y + 0.065, s < 0 ? z - 0.019 : z + 0.018, x + 0.022, y + 0.095, s < 0 ? z - 0.018 : z + 0.019, dark);
          b.box(x - 0.018, y + 0.072, s < 0 ? z - 0.0195 : z + 0.019, x + 0.004, y + 0.082, s < 0 ? z - 0.019 : z + 0.0195, '#8ef0a0');
          for (const dx of [-0.022, 0.022]) b.box(x + dx - 0.005, y + 0.035, s < 0 ? z - 0.026 : z + 0.018, x + dx + 0.005, y + 0.055, s < 0 ? z - 0.018 : z + 0.026, dx < 0 ? '#2a2a2e' : '#3a7d44');
        }
        b.box(x + 0.035, y + 0.02, z - 0.003, x + 0.04, y + 0.1, z + 0.003, '#2a2a2e');
      });
    }
    // the shop at the back, the air post, the price pylon on the corner
    b.solid(1.35, B0, 1.25, 1.7, 0.22, 1.7, '#f2f1ec', '#b4b8be', { bay: 0.15 });
    b.box(1.35, 0.17, 1.245, 1.7, 0.22, 1.25, band, { only: 'n' });
    b.box(1.42, B0, 1.244, 1.6, 0.15, 1.25, GLASS, { only: 'n' });
    b.box(0.34, B0, 1.3, 0.38, 0.1, 1.34, '#1d6fb8');
    b.solid(1.6, B0, 0.3, 1.66, 0.36, 0.36, band, band, null);
    b.box(1.594, 0.12, 0.294, 1.666, 0.34, 0.366, dark);
    b.sign('2,09', 1.593, 0.24, 0.31, 1.592, 0.33, 'w', { bg: dark, fg: '#ffcc33', keep: true, z1: 0.35 });
    b.sign('1,85', 1.593, 0.14, 0.31, 1.592, 0.23, 'w', { bg: dark, fg: '#8ef0a0', keep: true, z1: 0.35 });
    for (const [x, z] of [[0.95, 1.55], [1.07, 1.55], [1.19, 1.55]]) { b.disc(x, z, 0.03, 0.0336, 8, '#5d626d'); b.disc(x, z, 0.02, 0.0337, 8, band); }
    // a tanker filling the tanks (now and then), or a car at a pump
    if (b.rng() < 0.6) {
      // the app's van with a tank in place of the box (rounded: three boxes), the cab in the station's colour
      b.piece('tanker', [0.75, B0, 1.42], () => b.model(0.75, 1.42, appTanker(band)));
    }
    // where cars stop to fill up (the services script drives them in along the islands): between
    // the islands and in front of the first; without that script a car stands at the pumps
    if (window.scServices) { b.spot('pump', 0.85, 0.8, { dir: [1, 0] }); b.spot('pump', 0.85, 0.4, { dir: [1, 0] }); }
    else b.car(0.85, 0.8);
  }
  function watertower(b) {
    b.plate(0, 0, 1, 1, LAWN);
    for (const [x, z] of [[0.33, 0.33], [0.67, 0.33], [0.33, 0.67], [0.67, 0.67]]) b.solid(x - 0.022, B0, z - 0.022, x + 0.022, 0.85, z + 0.022, '#9aa0a8', '#9aa0a8', null);
    for (const y of [0.3, 0.6]) { b.box(0.31, y, 0.325, 0.69, y + 0.012, 0.335, '#9aa0a8'); b.box(0.31, y, 0.665, 0.69, y + 0.012, 0.675, '#9aa0a8'); b.box(0.325, y, 0.31, 0.335, y + 0.012, 0.69, '#9aa0a8'); b.box(0.665, y, 0.31, 0.675, y + 0.012, 0.69, '#9aa0a8'); }
    const c = pick(b, ['#9fb3c8', '#c8d6c0', '#e3d3b8']);
    b.cyl(0.5, 0.5, 0.25, 0.25, 0.85, 1.12, 16, c);
    b.cyl(0.5, 0.5, 0.26, 0, 1.12, 1.24, 16, '#6d7178');
    b.ghost(0.3, 0.85, 0.3, 0.7, 1.12, 0.7, c, c);
    b.spireMass(0.5, 0.5, 0.26, 1.12, 1.24, '#6d7178', 2);
  }
  function garage(b) {
    b.plate(0, 0, 2, 2, '#9a9ea6');
    const conc = '#c4c8cd', deck = '#9a9ea6', stripe = pick(b, ['#f2c230', '#2a9d8f', '#e76f51']);
    const levels = 4, step = FL;
    for (let k = 0; k < levels; k++) {
      const y = B0 + k * step, fl = y + (k > 0 ? 0.025 : 0);
      if (k > 0) b.solid(0.3, y, 0.35, 1.7, fl, 1.7, conc, deck, null);
      for (const x of [0.32, 1.0, 1.68]) for (const z of [0.37, 1.02, 1.68]) b.solid(x - 0.018, fl, z - 0.018, x + 0.018, y + step, z + 0.018, conc, conc, null);
      if (k > 0) b.box(0.3, y, 0.345, 1.7, fl + 0.035, 0.35, stripe, { only: 'n' });
      for (const z of [0.7, 1.35]) for (const x of [0.47, 0.73, 1.27, 1.53]) if (b.rng() < 0.55) b.car(x, z, { yo: fl - B0 });
    }
    const top = B0 + levels * step;
    b.solid(0.3, top, 0.35, 1.7, top + 0.04, 1.7, conc, deck, null);
    for (const x of [0.47, 0.73, 1.0, 1.27]) if (b.rng() < 0.4) b.car(x, 1.0, { yo: top + 0.04 - B0 });
    b.solid(1.48, top + 0.04, 1.45, 1.7, top + 0.16, 1.7, conc, conc, { bay: 0.1, fh: 0.1 });
  }
  function pool(b) {
    b.plate(0, 0, 2, 2, '#e6e1d6');
    b.plate(0.38, 0.4, 1.62, 1.22, WHITE, 0.0334);
    b.plate(0.42, 0.44, 1.58, 1.18, '#5cc1e6', 0.0336);
    for (let i = 1; i < 5; i++) b.plate(0.42, 0.44 + i * 0.148 - 0.004, 1.58, 0.44 + i * 0.148 + 0.004, '#3d8fc0', 0.0337);
    b.box(1.5, B0, 0.62, 1.68, B0 + 0.025, 0.66, WHITE);
    for (let i = 0; i < 5; i++) b.rbox(0.5 + i * 0.22, B0 + 0.015, 1.3, 0.1, 0.012, 0.04, 0, 0, -0.15, WHITE);
    for (const x of [0.4, 1.0, 1.6]) { b.box(x - 0.003, B0, 1.33, x + 0.003, B0 + 0.12, 1.336, '#d9dce0'); b.cyl(x, 1.333, 0.08, 0, B0 + 0.1, B0 + 0.135, 8, pick(b, ['#e63946', '#f2c230', '#2a9d8f'])); }
    b.solid(0.35, B0, 1.45, 1.65, 0.21, 1.7, '#f2efe6', '#5aa9c9', { bay: 0.2 });
    b.box(0.34, 0.21, 1.44, 1.66, 0.23, 1.71, '#5aa9c9');
  }
  function market(b) {
    b.plate(0, 0, 2, 2, '#cfc6b6');
    for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) {
      const x = 0.45 + i * 0.55, z = 0.65 + j * 0.65, [a, c] = pick(b, AWNINGS);
      for (const [dx, dz] of [[-0.12, -0.08], [0.12, -0.08], [-0.12, 0.08], [0.12, 0.08]]) b.box(x + dx - 0.004, B0, z + dz - 0.004, x + dx + 0.004, B0 + 0.13, z + dz + 0.004, '#6b7078');
      for (let k = 0; k < 6; k++) b.box(x - 0.13 + k * 0.0433, B0 + 0.13, z - 0.09, x - 0.13 + (k + 1) * 0.0433, B0 + 0.145, z + 0.09, k % 2 ? c : a);
      b.box(x - 0.11, B0, z - 0.06, x + 0.11, B0 + 0.05, z + 0.02, '#a0703c');
      const goods = pick(b, [['#e63946', '#f4a261', '#90be6d'], ['#ffd166', '#f6f4ee', '#e9c46a'], ['#06d6a0', '#ef476f', '#ffd166']]);
      for (let k = 0; k < 3; k++) b.box(x - 0.1 + k * 0.068, B0 + 0.05, z - 0.05, x - 0.04 + k * 0.068, B0 + 0.062, z + 0.01, goods[k]);
    }
    b.tree(0.25, 1.8, 0.7); b.tree(1.75, 1.8, 0.7);
  }
  function sportshall(b) {
    b.plate(0, 0, 3, 2, PAVING);
    const wall = pick(b, ['#cfd8dc', '#d8cfc4', '#c9d9c5']), roof = '#8e99a3', acc = pick(b, ['#e76f51', '#2a9d8f', '#1d6fb8']);
    b.solid(0.3, B0, 0.5, 2.7, 0.4, 1.7, wall, roof, { bay: 0.3, fh: 0.36 });
    b.gable(0.28, 2.72, 0.48, 1.72, 0.4, 0.58, 'x', roof, wall);
    b.gableMass(0.3, 2.7, 0.5, 1.7, 0.4, 0.58, 'x', roof, 3);
    b.solid(1.1, B0, 0.36, 1.9, 0.22, 0.5, acc, acc, { bay: 0.2 });
    b.box(1.3, B0, 0.354, 1.7, 0.18, 0.36, '#bfe1ea', { only: 'n' });
    for (const x of [0.6, 0.75, 2.25, 2.4]) b.box(x - 0.02, 0.06, 0.494, x + 0.02, 0.36, 0.5, acc, { only: 'n' });
    b.tree(0.3, 1.86, 0.75); b.tree(2.7, 1.86, 0.75);
  }

  // =============================================================================================
  // Geometry: a builder per lot. Everything is given in lot coordinates and written in world
  // coordinates (the lot turned to its facing, then moved to its tiles).
  // =============================================================================================
  function linear(hex) { const c = new K.Color(hex); return [c.r, c.g, c.b]; }
  const colCache = new Map();
  const col = (hex) => { if (!colCache.has(hex)) colCache.set(hex, linear(hex)); return colCache.get(hex); };

  function makeBuilder(lot) {
    const { gx, gy, w, d, f } = lot;
    const W = f % 2 ? d : w, D = f % 2 ? w : d;
    const turn = (x, z) => { for (let k = 0; k < f; k++) [x, z] = [-z, x]; return [x, z]; };
    const P = (p) => { const [x, z] = turn(p[0] - w / 2, p[2] - d / 2); return [x + W / 2 + gx, p[1], z + D / 2 + gy]; };
    const Nw = (n) => { const [x, z] = turn(n[0], n[2]); return [x, n[1], z]; };
    const vis = { P: [], N: [], U: [], C: [] };
    const mass = { P: [], N: [], U: [], C: [], I: [] };
    const signs = [];                 // { text, opts, quad: [4 world points], n }
    const pieces = [];                // separate meshes: { kind, at (world pivot), t (triangles), opts }
    let sails = null, tgt = vis;
    const greens = { trees: [], bushes: [] }, walks = [], spots = [], solids = [];
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

    // one triangle (lot coordinates); `want`: the side its normal should point to
    function tri(a, b, c, hex, want, uv) {
      let n = norm(cross(sub(b, a), sub(c, a)));
      let u = uv || [PLAIN, PLAIN, PLAIN];
      if (want && dot(n, want) < 0) { [b, c] = [c, b]; u = [u[0], u[2], u[1]]; n = [-n[0], -n[1], -n[2]]; }
      const cc = typeof hex === 'string' ? col(hex) : hex, nw = Nw(n);
      for (const [p, t] of [[a, u[0]], [b, u[1]], [c, u[2]]]) { tgt.P.push(...P(p)); tgt.N.push(...nw); tgt.U.push(t[0], t[1]); tgt.C.push(...cc); }
    }
    const quad = (a, b, c, e, hex, want, uv) => { tri(a, b, c, hex, want, uv && [uv[0], uv[1], uv[2]]); tri(a, c, e, hex, want, uv && [uv[0], uv[2], uv[3]]); };

    // the faces of a box: [name, normal, corners]
    function faces(x0, y0, z0, x1, y1, z1) {
      return [
        ['n', [0, 0, -1], [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]]],
        ['s', [0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]],
        ['w', [-1, 0, 0], [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]]],
        ['e', [1, 0, 0], [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]]],
        ['t', [0, 1, 0], [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]]],
      ];
    }
    // the underside of something that doesn't stand on the lot (seen from below when walking)
    const UNDER = 0.036;
    const under = (x0, y0, z0, x1, z1, hex) => { if (y0 > UNDER) quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], hex, [0, -1, 0]); };
    // texture coordinates of a wall: windows every `bay` along it (fitted to its length), a row per `fh`
    function wallUV(name, pts, win) {
      if (!win || name === 't') return [PLAIN, PLAIN, PLAIN, PLAIN];
      const along = name === 'n' || name === 's' ? 0 : 2;
      const s0 = Math.min(...pts.map((p) => p[along])), len = Math.max(...pts.map((p) => p[along])) - s0;
      const bay = len / Math.max(1, Math.round(len / (win.bay || 0.5)));
      // the app's rows (v = y / storey); a taller custom row is fitted to the wall, so no window is cut off at the top
      let fh = win.fh || FL, y0 = win.y0 || 0;
      if (win.fh) { const ya = Math.min(...pts.map((p) => p[1])), h = Math.max(...pts.map((p) => p[1])) - ya; fh = h / Math.max(1, Math.round(h / win.fh)); y0 = ya; }
      return pts.map((p) => [(p[along] - s0) / bay, (p[1] - y0) / fh]);
    }
    function box(x0, y0, z0, x1, y1, z1, wall, roof, win, only) {
      for (const [name, n, pts] of faces(x0, y0, z0, x1, y1, z1)) {
        if (only && !only.includes(name)) continue;
        quad(pts[0], pts[1], pts[2], pts[3], name === 't' ? roof || wall : wall, n, wallUV(name, pts, win));
      }
      if (!only || only.includes('b')) under(x0, y0, z0, x1, z1, wall);
    }
    // a mass: an indexed box (4 walls + top) the buildings script can read and break
    function massBox(x0, y0, z0, x1, y1, z1, wall, roof, win) {
      for (const [name, n, pts] of faces(x0, y0, z0, x1, y1, z1)) {
        const uv = wallUV(name, pts, win), cc = col(name === 't' ? roof || wall : wall), nw = Nw(n), base = mass.P.length / 3;
        pts.forEach((p, k) => { mass.P.push(...P(p)); mass.N.push(...nw); mass.U.push(uv[k][0], uv[k][1]); mass.C.push(...cc); });
        mass.I.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    }
    // a box turned by rx, ry, rz (applied z, then x, then y) around its centre
    function rbox(cx, cy, cz, sx, sy, sz, rx, ry, rz, hex) {
      const rot = (p) => {
        let [x, y, z] = p;
        [x, y] = [x * Math.cos(rz) - y * Math.sin(rz), x * Math.sin(rz) + y * Math.cos(rz)];
        [y, z] = [y * Math.cos(rx) - z * Math.sin(rx), y * Math.sin(rx) + z * Math.cos(rx)];
        [x, z] = [x * Math.cos(ry) + z * Math.sin(ry), -x * Math.sin(ry) + z * Math.cos(ry)];
        return [x, y, z];
      };
      const hx = sx / 2, hy = sy / 2, hz = sz / 2;
      for (const [, n, pts] of faces(-hx, -hy, -hz, hx, hy, hz).concat([['b', [0, -1, 0], [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]]]])) {
        const q = pts.map((p) => { const r = rot(p); return [r[0] + cx, r[1] + cy, r[2] + cz]; });
        quad(q[0], q[1], q[2], q[3], hex, rot(n));
      }
    }

    // a random number per lot (the same on every run), the lot's size, its room to the sides and back
    let seed = Math.floor(hash(lot.id || gx + ',' + gy) * 2147483647) || 1;
    const b = {
      rng: () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; },
      w, d, H: lot.H, m: lot.m || { l: 0.3, r: 0.3, b: 0.3 },
      tri: (a, bb, c, hex, want) => tri(a, bb, c, hex, want),
      quad: (a, bb, c, e, hex, want) => quad(a, bb, c, e, hex, want),
      // what fn draws becomes a mesh of its own around the pivot `at` (pumps that blow up, signs that turn); no masses in it
      piece(kind, at, fn, opts) {
        const t = { P: [], N: [], U: [], C: [] }, prev = tgt;
        tgt = t;
        try { fn(); } finally { tgt = prev; }
        pieces.push({ kind, at: P(at), t, opts: opts || {} });
      },
      box: (x0, y0, z0, x1, y1, z1, hex, opts) => box(x0, y0, z0, x1, y1, z1, hex, hex, null, opts && opts.only),
      solid(x0, y0, z0, x1, y1, z1, wall, roof, win) { box(x0, y0, z0, x1, y1, z1, wall, roof, win); massBox(x0, y0, z0, x1, y1, z1, wall, roof, win); if (y0 <= B0 + 0.01 && y1 - y0 > 0.12 && x1 - x0 >= 0.15 && z1 - z0 >= 0.15) solids.push([x0, z0, x1, z1]); },   // (a building, not a post)
      ghost: (x0, y0, z0, x1, y1, z1, wall, roof) => massBox(x0, y0, z0, x1, y1, z1, wall, roof, null),
      // ghost boxes stepping up under a gable roof (the ridge along x or z), so its chunks keep the shape;
      // [a0, a1]: only this part along the ridge (default all of it)
      gableMass(x0, x1, z0, z1, y0, y1, along, roof, n = 3, a0, a1) {
        for (let i = 0; i < n; i++) {
          const k = 1 - (i + 0.5) / n, ya = y0 + ((y1 - y0) * i) / n, yb = y0 + ((y1 - y0) * (i + 1)) / n;
          if (along === 'x') { const zm = (z0 + z1) / 2, h = ((z1 - z0) / 2) * k; massBox(a0 ?? x0, ya, zm - h, a1 ?? x1, yb, zm + h, roof, roof, null); }
          else { const xm = (x0 + x1) / 2, h = ((x1 - x0) / 2) * k; massBox(xm - h, ya, a0 ?? z0, xm + h, yb, a1 ?? z1, roof, roof, null); }
        }
      },
      // ghost boxes stepping up inside a spire or cone of radius r
      spireMass(cx, cz, r, y0, y1, hex, n = 3) {
        for (let i = 0; i < n; i++) { const h = r * 0.8 * (1 - (i + 0.5) / n); massBox(cx - h, y0 + ((y1 - y0) * i) / n, cz - h, cx + h, y0 + ((y1 - y0) * (i + 1)) / n, cz + h, hex, hex, null); }
      },
      rbox,
      // flat ground (just above the lot)
      plate(x0, z0, x1, z1, hex, y = 0.032) { quad([x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0], hex, [0, 1, 0]); },
      disc(cx, cz, r, y, n, hex) { for (let i = 0; i < n; i++) { const a0 = (i / n) * 2 * Math.PI, a1 = ((i + 1) / n) * 2 * Math.PI; tri([cx, y, cz], [cx + Math.cos(a0) * r, y, cz + Math.sin(a0) * r], [cx + Math.cos(a1) * r, y, cz + Math.sin(a1) * r], hex, [0, 1, 0]); } },
      ring(cx, cz, r0, r1, y, n, hex) {
        for (let i = 0; i < n; i++) {
          const a0 = (i / n) * 2 * Math.PI, a1 = ((i + 1) / n) * 2 * Math.PI, p = (r, a) => [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r];
          quad(p(r0, a0), p(r1, a0), p(r1, a1), p(r0, a1), hex, [0, 1, 0]);
        }
      },
      // gable roof between y0 and y1, the ridge along x or z
      gable(x0, x1, z0, z1, y0, y1, along, roof, end) {
        under(x0, y0, z0, x1, z1, roof);
        if (along === 'x') {
          const zm = (z0 + z1) / 2;
          quad([x0, y0, z0], [x1, y0, z0], [x1, y1, zm], [x0, y1, zm], roof, [0, 1, -1]);
          quad([x1, y0, z1], [x0, y0, z1], [x0, y1, zm], [x1, y1, zm], roof, [0, 1, 1]);
          tri([x0, y0, z0], [x0, y0, z1], [x0, y1, zm], end, [-1, 0, 0]);
          tri([x1, y0, z1], [x1, y0, z0], [x1, y1, zm], end, [1, 0, 0]);
        } else {
          const xm = (x0 + x1) / 2;
          quad([x0, y0, z1], [x0, y0, z0], [xm, y1, z0], [xm, y1, z1], roof, [-1, 1, 0]);
          quad([x1, y0, z0], [x1, y0, z1], [xm, y1, z1], [xm, y1, z0], roof, [1, 1, 0]);
          tri([x0, y0, z0], [x1, y0, z0], [xm, y1, z0], end, [0, 0, -1]);
          tri([x1, y0, z1], [x0, y0, z1], [xm, y1, z1], end, [0, 0, 1]);
        }
      },
      // a mansard roof: four sides sloping in by `inset` from y0 to y1 (in stripes of `cols` when stripe > 0), a flat top
      mansard(x0, z0, x1, z1, y0, y1, inset, cols, stripe, top) {
        const c = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], ci = [[x0 + inset, z0 + inset], [x1 - inset, z0 + inset], [x1 - inset, z1 - inset], [x0 + inset, z1 - inset]];
        const outs = [[0, -1], [1, 0], [0, 1], [-1, 0]], L = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
        for (let s = 0; s < 4; s++) {
          const a = c[s], e = c[(s + 1) % 4], ai = ci[s], ei = ci[(s + 1) % 4], k = stripe ? Math.max(1, Math.round(Math.hypot(e[0] - a[0], e[1] - a[1]) / stripe)) : 1;
          for (let i = 0; i < k; i++) {
            const b0 = L(a, e, i / k), b1 = L(a, e, (i + 1) / k), u0 = L(ai, ei, i / k), u1 = L(ai, ei, (i + 1) / k);
            quad([b0[0], y0, b0[1]], [b1[0], y0, b1[1]], [u1[0], y1, u1[1]], [u0[0], y1, u0[1]], cols[i % cols.length], [outs[s][0], 0.6, outs[s][1]]);
          }
        }
        b.plate(x0 + inset, z0 + inset, x1 - inset, z1 - inset, top || cols[0], y1);
        under(x0, y0, z0, x1, z1, cols[0]);
      },
      pyramid(x0, x1, z0, z1, y0, y1, hex) {
        const t = [(x0 + x1) / 2, y1, (z0 + z1) / 2], c = [t[0], (y0 + y1) / 2, t[2]];
        const pts = [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]];
        for (let i = 0; i < 4; i++) { const a = pts[i], e = pts[(i + 1) % 4]; tri(a, e, t, hex, sub([(a[0] + e[0]) / 2, c[1], (a[2] + e[2]) / 2], c)); }
        under(x0, y0, z0, x1, z1, hex);
      },
      // a cylinder (r1 = 0: a cone) with a top cap
      cyl(cx, cz, r0, r1, y0, y1, n, hex, opts = {}) {
        const ph = opts.phase || 0, p = (r, y, a) => [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r];
        for (let i = 0; i < n; i++) {
          const a0 = ph + (i / n) * 2 * Math.PI, a1 = ph + ((i + 1) / n) * 2 * Math.PI, am = (a0 + a1) / 2, out = [Math.cos(am), (r0 - r1) / Math.max(1e-6, y1 - y0) * 0.5, Math.sin(am)];
          if (r1 > 0) quad(p(r0, y0, a0), p(r0, y0, a1), p(r1, y1, a1), p(r1, y1, a0), hex, out);
          else tri(p(r0, y0, a0), p(r0, y0, a1), [cx, y1, cz], hex, out);
          if (r1 > 0 && opts.cap !== false) tri([cx, y1, cz], p(r1, y1, a0), p(r1, y1, a1), hex, [0, 1, 0]);
          if (y0 > UNDER) tri([cx, y0, cz], p(r0, y0, a0), p(r0, y0, a1), hex, [0, -1, 0]);
        }
      },
      dome(cx, cy, cz0, y0, h, n, rings, hex) { /* replaced below */ },
      ball(cx, cy, cz, r, hex) { b.sphere(cx, cy, cz, r, 6, 3, hex); },
      sphere(cx, cy, cz, r, n, rings, hex, h = r, from = -Math.PI / 2) {
        const p = (i, j) => { const a = (i / n) * 2 * Math.PI, t = from + (j / rings) * (Math.PI / 2 - from); return [cx + Math.cos(a) * Math.cos(t) * r, cy + Math.sin(t) * h, cz + Math.sin(a) * Math.cos(t) * r]; };
        for (let j = 0; j < rings; j++) for (let i = 0; i < n; i++) {
          const a = p(i, j), e = p(i + 1, j), c = p(i + 1, j + 1), g = p(i, j + 1);
          const m = [(a[0] + c[0]) / 2 - cx, ((a[1] + c[1]) / 2 - cy) / (h || 1) * r, (a[2] + c[2]) / 2 - cz];
          if (j === rings - 1) tri(a, e, c, hex, m); else quad(a, e, c, g, hex, m);
        }
      },
      // a clock face on a wall (dir: which way it faces), hands at ten past ten
      clock(cx, cy, cz, half, r, dir) {
        const nrm = { n: [0, 0, -1], s: [0, 0, 1], w: [-1, 0, 0], e: [1, 0, 0] }[dir];
        const c = [cx + nrm[0] * (half + 0.003), cy, cz + nrm[2] * (half + 0.003)], t = [nrm[2], 0, -nrm[0]];
        const at = (rr, a, out = 0) => [c[0] + t[0] * Math.cos(a) * rr + nrm[0] * out, c[1] + Math.sin(a) * rr, c[2] + t[2] * Math.cos(a) * rr + nrm[2] * out];
        for (let i = 0; i < 16; i++) tri(c, at(r, (i / 16) * 2 * Math.PI), at(r, ((i + 1) / 16) * 2 * Math.PI), '#fbf8ef', nrm);
        for (let i = 0; i < 16; i++) quad(at(r, (i / 16) * 2 * Math.PI), at(r * 1.15, (i / 16) * 2 * Math.PI), at(r * 1.15, ((i + 1) / 16) * 2 * Math.PI), at(r, ((i + 1) / 16) * 2 * Math.PI), '#2f3440', nrm);
        for (const [a, l] of [[Math.PI * (0.5 - 2 / 6), 0.85], [Math.PI * (0.5 + 2 / 12 * 2), 0.6]]) {
          const wv = [Math.cos(a + Math.PI / 2) * r * 0.06, Math.sin(a + Math.PI / 2) * r * 0.06];
          const p0 = at(0, 0, 0.002), p1 = at(r * l, a, 0.002);
          const off = (p, s) => [p[0] + t[0] * wv[0] * s, p[1] + wv[1] * s, p[2] + t[2] * wv[0] * s];
          quad(off(p0, -1), off(p1, -1), off(p1, 1), off(p0, 1), '#2f3440', nrm);
        }
      },
      tree(x, z, s = 1) {
        b.box(x - 0.022 * s, B0, z - 0.022 * s, x + 0.022 * s, B0 + 0.12 * s, z + 0.022 * s, '#8a5a3b');
        b.sphere(x, B0 + 0.17 * s, z, 0.1 * s, 6, 3, '#6fae5a');
        b.sphere(x + 0.02 * s, B0 + 0.25 * s, z - 0.01 * s, 0.07 * s, 6, 3, '#7dbb63');
        greens.trees.push([x, z]);
      },
      // a bush: a squashed ball and a smaller one beside it (walk mode finds them by colour); not
      // within 0.2 of a tree (it would count as part of the crown) or touching another bush
      bush(x, z, r = 0.045 + b.rng() * 0.02) {
        if (greens.trees.some(([tx, tz]) => Math.hypot(tx - x, tz - z) < 0.2)) return false;
        if (greens.bushes.some(([bx, bz, br]) => Math.hypot(bx - x, bz - z) < r + br + 0.03)) return false;
        const hex = BUSHES[Math.floor(b.rng() * BUSHES.length)], a = b.rng() * 6.3, h = r * 0.75;
        b.sphere(x, B0 + h * 0.55, z, r, 7, 3, hex, h);
        b.sphere(x + Math.cos(a) * r * 0.55, B0 + h * 0.4, z + Math.sin(a) * r * 0.55, r * 0.7, 6, 3, hex, h * 0.7);
        greens.bushes.push([x, z, r * 1.25]);
        return true;
      },
      // n bushes / trees at random spots in the rectangle where ok(x, z) (lot coordinates)
      bushes(n, x0, z0, x1, z1, ok) {
        for (let tries = 0, c = 0; c < n && tries < n * 40; tries++) {
          const x = x0 + (x1 - x0) * b.rng(), z = z0 + (z1 - z0) * b.rng();
          if (ok(x, z) && b.bush(x, z)) c++;
        }
      },
      trees(n, x0, z0, x1, z1, ok, apart = 0.35) {
        for (let tries = 0, c = 0; c < n && tries < n * 40; tries++) {
          const x = x0 + (x1 - x0) * b.rng(), z = z0 + (z1 - z0) * b.rng();
          if (!ok(x, z) || greens.trees.some(([tx, tz]) => Math.hypot(tx - x, tz - z) < apart) || greens.bushes.some(([bx, bz]) => Math.hypot(bx - x, bz - z) < 0.2)) continue;
          b.tree(x, z, 0.85 + b.rng() * 0.4); c++;
        }
      },
      // a street lamp like the app's on its squares (post #4b5058 0.024 × 0.32, head #f3e3a6): walk mode knocks it over
      lamp(x, z) {
        b.box(x - 0.012, B0, z - 0.012, x + 0.012, B0 + 0.32, z + 0.012, '#4b5058');
        b.box(x - 0.03, B0 + 0.32, z - 0.03, x + 0.03, B0 + 0.35, z + 0.03, '#f3e3a6');
      },
      // an arched wooden footbridge along x from xa to xb (at z, `wd` wide, rising `rise`), with
      // railings; returns the top of the deck along it: [[x, y] …] (for the walk over it)
      bridge(xa, xb, z, wd, rise) {
        const n = Math.max(6, Math.round((xb - xa) / 0.12)), th = 0.014, yOf = (t) => B0 + 0.006 + rise * Math.sin(Math.PI * t), top = [];
        for (let i = 0; i <= n; i++) {
          const t = i / n, x = xa + (xb - xa) * t, y = yOf(t);
          top.push([x, y + th / 2]);
          if (i % 2 === 0) for (const sd of [-1, 1]) { const zz = z + sd * (wd / 2 - 0.006); b.box(x - 0.006, Math.max(B0, y - th), zz - 0.006, x + 0.006, y + 0.06, zz + 0.006, RAIL); }
          if (i === n) break;
          const x1 = xa + (xb - xa) * (i + 1) / n, y1 = yOf((i + 1) / n), len = Math.hypot(x1 - x, y1 - y), ang = Math.atan2(y1 - y, x1 - x);
          rbox((x + x1) / 2, (y + y1) / 2, z, len + 0.004, th, wd, 0, 0, ang, DECK);
          for (const sd of [-1, 1]) rbox((x + x1) / 2, (y + y1) / 2 + 0.055, z + sd * (wd / 2 - 0.006), len + 0.004, 0.008, 0.008, 0, 0, ang, RAIL);
        }
        return top;
      },
      // a walk for people strolling in the park: points [x, z] or [x, z, y] (lot coordinates), a
      // loop or there and back, for n people
      walk(pts, n, loop) { walks.push({ pts: pts.map((p) => { const q = P([p[0], p[2] || 0, p[1]]); return p[2] === undefined ? [q[0], q[2]] : [q[0], q[2], p[2]]; }), n, loop: !!loop }); },
      bench(x, z, along) {
        const [hx, hz] = along === 'x' ? [0.06, 0.018] : [0.018, 0.06];
        b.box(x - hx, B0 + 0.018, z - hz, x + hx, B0 + 0.026, z + hz, '#a0703c');
        for (const s of [-1, 1]) b.box(along === 'x' ? x + s * hx * 0.8 - 0.006 : x - hz, B0, along === 'x' ? z - hz : z + s * hz * 0.8 - 0.006, along === 'x' ? x + s * hx * 0.8 + 0.006 : x + hz, B0 + 0.018, along === 'x' ? z + hz : z + s * hz * 0.8 + 0.006, '#4b5058');
      },
      // the Dutch flag on a pole
      flag(x, z, h) {
        b.box(x - 0.006, B0, z - 0.006, x + 0.006, h, z + 0.006, '#d9dce0');
        const s = 0.034;
        ['#ae1c28', '#ffffff', '#21468b'].forEach((c, i) => b.box(x + 0.006, h - 0.02 - (i + 1) * s, z - 0.003, x + 0.2, h - 0.02 - i * s, z + 0.003, c));
      },
      cross(cx, cy, cz, s) {
        b.box(cx - s / 2, cy - s / 2, cz - 0.004, cx + s / 2, cy + s / 2, cz, '#ffffff');
        b.box(cx - s * 0.12, cy - s * 0.38, cz - 0.007, cx + s * 0.12, cy + s * 0.38, cz - 0.004, '#d63a35');
        b.box(cx - s * 0.38, cy - s * 0.12, cz - 0.007, cx + s * 0.38, cy + s * 0.12, cz - 0.004, '#d63a35');
      },
      // the app's own car and van (APP_CAR / APP_VAN), parked along z: the front towards the road
      // (back: towards the back of the lot); yo lifts it (a car park's deck)
      model(x, z, boxes, yo = 0, back = false) {
        const Y = B0 + yo;
        for (const [bx, by, bz, w, h, d, c] of boxes) {
          const z0 = back ? z + bx : z - bx - w, z1 = back ? z + bx + w : z - bx;
          b.box(x + bz, Y + by, z0, x + bz + d, Y + by + h, z1, c);
        }
      },
      car(x, z, o = {}) {
        const kind = o.kind || (b.rng() < 0.12 ? 'sport' : 'sedan');
        b.model(x, z, appCar(kind, o.color || pick(b, APP_CARS)), o.yo, o.back ?? b.rng() < 0.5);
      },
      van(x, z, o = {}) { b.model(x, z, appVan(o), o.yo, o.back); },
      firetruck(x, z) { b.model(x, z, appFiretruck()); },
      ambulance(x, z) { b.model(x, z, appAmbulance()); },
      // a place where a vehicle can stop (services script): along z, the front to the road (dir: its
      // own direction in lot coordinates); kinds pump, bay, ambulance, firetruck, police
      spot(kind, x, z, o = {}) {
        const dir = o.dir || [0, -1], q = P([x, 0, z]), n = Nw([dir[0], 0, dir[1]]);
        spots.push({ kind, x: q[0], z: q[2], h: Math.atan2(n[2], n[0]), lx: x, lz: z });
      },
      policecar(x, z) { b.car(x, z, { kind: 'police', back: false }); },
      // a poster on the front wall: a little picture (no text)
      poster(cx, cy, z, wv, hv, bg, fg, seed) { signs.push(signQuad({ draw: posterArt(bg, fg, seed) }, cx - wv / 2, cy, z, cx + wv / 2, cy + hv, 'n')); },
      // a name sign: text on a quad facing dir (n: the front)
      sign(text, x0, y0, z0, x1, y1, dir, opts = {}) {
        if (dir === 'n' || dir === 's') signs.push(signQuad({ text, ...opts }, x0, y0, z0, x1, y1, dir));
        else signs.push(signQuad({ text, ...opts }, z0, y0, x0, opts.z1, y1, dir));
      },
      sails(cx, cy, cz, r) { sails = { at: P([cx, cy, cz]), r, f }; },
    };
    // a quad for a sign: along x (dir n/s, at depth `at`) or along z (dir e/w, at x = `at`)
    function signQuad(spec, a0, y0, at, a1, y1, dir) {
      let pts;
      if (dir === 'n') pts = [[a1, y0, at], [a0, y0, at], [a0, y1, at], [a1, y1, at]];        // seen from the front: u runs from x1 to x0
      else if (dir === 's') pts = [[a0, y0, at], [a1, y0, at], [a1, y1, at], [a0, y1, at]];
      else if (dir === 'e') pts = [[at, y0, a1], [at, y0, a0], [at, y1, a0], [at, y1, a1]];
      else pts = [[at, y0, a0], [at, y0, a1], [at, y1, a1], [at, y1, a0]];
      const n = { n: [0, 0, -1], s: [0, 0, 1], e: [1, 0, 0], w: [-1, 0, 0] }[dir];
      const wv = dir === 'n' || dir === 's' ? Math.abs(a1 - a0) : Math.abs(a1 - a0);
      return { spec, pts: pts.map(P), n: Nw(n), aspect: wv / Math.abs(y1 - y0) };
    }
    // the dome: a half sphere on y0, h high
    b.dome = (cx, cz, r, y0, h, n, rings, hex) => b.sphere(cx, y0, cz, r, n, rings, hex, h, 0);
    // the way in: the front wall of the building nearest the middle of the lot's front (lot coordinates)
    const entrance = () => {
      let best = null;
      for (const r of solids) { const cx = Math.min(Math.max(w / 2, r[0] + 0.05), r[2] - 0.05), sc = r[1] + Math.abs(cx - w / 2) * 0.5; if (!best || sc < best.sc) best = { x: cx, z: r[1], sc }; }
      return best;
    };
    const world = (x, z) => { const q = P([x, 0, z]); return [q[0], q[2]]; };
    return { b, vis, mass, signs, pieces, walks, spots, entrance, world, get sails() { return sails; }, rect: { x0: gx, z0: gy, x1: gx + W, z1: gy + D }, door: P([w / 2, 0, 0]) };
  }

  // little pictures for the cinema's posters
  function posterArt(bg, fg, seed) {
    return (g, w, h) => {
      g.fillStyle = bg; g.fillRect(0, 0, w, h);
      g.fillStyle = fg;
      if (seed === 0) { g.beginPath(); g.arc(w / 2, h * 0.42, w * 0.22, 0, Math.PI * 2); g.fill(); g.fillRect(w * 0.15, h * 0.75, w * 0.7, h * 0.06); }
      else if (seed === 1) { g.beginPath(); g.moveTo(w * 0.1, h * 0.8); g.lineTo(w * 0.45, h * 0.25); g.lineTo(w * 0.62, h * 0.55); g.lineTo(w * 0.72, h * 0.4); g.lineTo(w * 0.9, h * 0.8); g.fill(); }
      else { for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + (i * 4 * Math.PI) / 5; g.lineTo(w / 2 + Math.cos(a) * w * 0.3, h * 0.45 + Math.sin(a) * w * 0.3); } g.fill(); }
      g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = Math.max(2, w * 0.03); g.strokeRect(w * 0.03, h * 0.03, w * 0.94, h * 0.94);
    };
  }

  // =============================================================================================
  // Three.js objects
  // =============================================================================================
  function geometryOf(t, indexed) {
    const g = new K.Geometry();
    g.setAttribute('position', new K.Attr(new Float32Array(t.P), 3));
    g.setAttribute('normal', new K.Attr(new Float32Array(t.N), 3));
    g.setAttribute('uv', new K.Attr(new Float32Array(t.U), 2));
    g.setAttribute('color', new K.Attr(new Float32Array(t.C), 3));
    if (indexed) g.setIndex(t.I);
    g.computeBoundingBox(); g.computeBoundingSphere();
    return g;
  }
  function signMesh(s) {
    const cv = document.createElement('canvas');
    const { spec } = s;
    const h = 64, w = spec.vertical ? Math.max(32, Math.round(h * s.aspect * 4)) : Math.max(64, Math.round(h * s.aspect));
    cv.width = spec.vertical ? 64 : Math.min(1024, w); cv.height = spec.vertical ? Math.min(512, Math.round(64 / s.aspect)) : h;
    const g = cv.getContext('2d');
    if (spec.draw) spec.draw(g, cv.width, cv.height);
    else if (!spec.keep) {
      // no names on the buildings: a coloured panel with a trim (and the cinema's bulbs)
      const W = cv.width, H = cv.height, t = Math.max(2, Math.round(Math.min(W, H) * 0.06));
      g.fillStyle = spec.bg || '#ffffff'; g.fillRect(0, 0, W, H);
      g.strokeStyle = spec.fg || '#000000'; g.lineWidth = t; g.strokeRect(t * 1.5, t * 1.5, W - t * 3, H - t * 3);
      if (spec.bulbs) { g.fillStyle = '#fff6c2'; for (let x = 8; x < W; x += 16) { g.beginPath(); g.arc(x, 5, 3, 0, 7); g.arc(x, H - 5, 3, 0, 7); g.fill(); } }
      else if (spec.vertical) { g.fillStyle = spec.fg || '#000000'; for (let i = 1; i <= 3; i++) { g.beginPath(); g.arc(W / 2, (H * i) / 4, W * 0.14, 0, 7); g.fill(); } }
    } else {
      g.fillStyle = spec.bg || '#ffffff'; g.fillRect(0, 0, cv.width, cv.height);
      g.fillStyle = spec.fg || '#000000'; g.textAlign = 'center'; g.textBaseline = 'middle';
      if (spec.vertical) {
        const letters = spec.text.split(''), step = cv.height / letters.length;
        g.font = `bold ${Math.round(Math.min(step * 0.8, cv.width * 0.8))}px "Fredoka", "Baloo 2", Arial, sans-serif`;
        letters.forEach((ch, i) => g.fillText(ch, cv.width / 2, step * (i + 0.55)));
      } else {
        let size = Math.round(cv.height * 0.62);
        g.font = `bold ${size}px "Fredoka", "Baloo 2", Arial, sans-serif`;
        while (size > 10 && g.measureText(spec.text).width > cv.width * 0.9) { size -= 2; g.font = `bold ${size}px "Fredoka", "Baloo 2", Arial, sans-serif`; }
        g.fillText(spec.text, cv.width / 2, cv.height * 0.54);
        if (spec.bulbs) { g.fillStyle = '#fff6c2'; for (let x = 8; x < cv.width; x += 16) { g.beginPath(); g.arc(x, 5, 3, 0, 7); g.arc(x, cv.height - 5, 3, 0, 7); g.fill(); } }
      }
    }
    const tex = new TexClass(cv);
    tex.colorSpace = 'srgb'; tex.anisotropy = 4; tex.needsUpdate = true;
    const mat = new K.Basic({ map: tex });
    const off = 0.0015, P = [], N = [], U = [];
    // the corners come bottom-left, bottom-right, top-right, top-left as seen from the front
    const order = [[0, 1, 2], [0, 2, 3]];
    for (const tr of order) for (const k of tr) {
      const p = s.pts[k]; P.push(p[0] + s.n[0] * off, p[1], p[2] + s.n[2] * off); N.push(...s.n);
      U.push(...[[0, 0], [1, 0], [1, 1], [0, 1]][k]);
    }
    const geo = new K.Geometry();
    geo.setAttribute('position', new K.Attr(new Float32Array(P), 3));
    geo.setAttribute('normal', new K.Attr(new Float32Array(N), 3));
    geo.setAttribute('uv', new K.Attr(new Float32Array(U), 2));
    const m = new K.Mesh(geo, mat);
    m.userData.scLandmark = true;
    return m;
  }
  // windmill sails: four lattice arms on an axle, turning in the plane facing the road
  function sailsObject(sp) {
    const t = { P: [], N: [], U: [], C: [] };
    const push = (pts, hex, n) => { const c = col(hex); for (const k of [0, 1, 2, 0, 2, 3]) { t.P.push(...pts[k]); t.N.push(...n); t.U.push(...PLAIN); t.C.push(...c); } };
    const slab = (x0, y0, x1, y1, z0, z1, hex) => {
      push([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], hex, [0, 0, -1]);
      push([[x1, y0, z1], [x0, y0, z1], [x0, y1, z1], [x1, y1, z1]], hex, [0, 0, 1]);
      push([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], hex, [0, 1, 0]);
      push([[x1, y0, z0], [x0, y0, z0], [x0, y0, z1], [x1, y0, z1]], hex, [0, -1, 0]);
      push([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], hex, [1, 0, 0]);
      push([[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]], hex, [-1, 0, 0]);
    };
    const r = sp.r;
    // one arm along +y, then copied turned by 90°
    const arm = [];
    arm.push([-0.012, 0, 0.012, r, -0.012, 0.012, '#6a4a32']);
    arm.push([0.012, r * 0.22, 0.13, r, -0.004, 0.004, '#e9e2d0']);
    for (let y = r * 0.22; y <= r; y += r * 0.11) arm.push([0.012, y - 0.005, 0.13, y + 0.005, -0.008, 0.008, '#8a2f2a']);
    arm.push([0.125, r * 0.22, 0.135, r, -0.008, 0.008, '#8a2f2a']);
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2, c = Math.cos(a), s = Math.sin(a);
      for (const [x0, y0, x1, y1, z0, z1, hex] of arm) {
        const before = t.P.length;
        slab(x0, y0, x1, y1, z0, z1, hex);
        for (let i = before; i < t.P.length; i += 3) { const x = t.P[i], y = t.P[i + 1]; t.P[i] = x * c - y * s; t.P[i + 1] = x * s + y * c; }
        for (let i = before; i < t.N.length; i += 3) { const x = t.N[i], y = t.N[i + 1]; t.N[i] = x * c - y * s; t.N[i + 1] = x * s + y * c; }
      }
    }
    slab(-0.03, -0.03, 0.03, 0.03, -0.03, 0.02, '#4a3a2a');
    const spin = new K.Mesh(geometryOf(t), extraMat);
    spin.castShadow = true; spin.receiveShadow = true;
    const holder = new K.Object3D();
    holder.position.set(sp.at[0], sp.at[1], sp.at[2]);
    holder.rotation.y = (-sp.f * Math.PI) / 2;
    holder.add(spin);
    return { holder, spin };
  }

  // =============================================================================================
  // Finding open space
  // =============================================================================================
  async function plan(v) {
    const placed = Array.isArray(v.placed) ? v.placed : [];
    if (!placed.length) return [];
    const used = new Set(), proj = new Set(), roads = v.roads instanceof Set ? v.roads : new Set(v.roads || []);
    const k = (x, y) => x + ',' + y;
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity, sx = 0, sy = 0, n = 0;
    for (const p of placed) {
      const w = p.fp && p.fp.w || 1, d = p.fp && p.fp.d || 1;
      for (let x = 0; x < w; x++) for (let y = 0; y < d; y++) { used.add(k(p.gx + x, p.gy + y)); proj.add(k(p.gx + x, p.gy + y)); sx += p.gx + x + 0.5; sy += p.gy + y + 0.5; n++; }
      bx0 = Math.min(bx0, p.gx); by0 = Math.min(by0, p.gy); bx1 = Math.max(bx1, p.gx + w); by1 = Math.max(by1, p.gy + d);
    }
    const ctx = v.context || {};
    for (const t of [].concat(ctx.paving || [], ctx.parking || [])) if (t && t.tile) used.add(k(t.tile[0], t.tile[1]));
    if (v.water) for (const key of v.water) used.add(String(key));
    // the welcome sign and its free zone (the app keeps 5 tiles around it free)
    let sign = [];
    try { const m = await C().app(); if (Array.isArray(m.n)) sign = m.n; } catch (e) { /* no helpers: no sign */ }
    for (const [x, y] of sign) for (let a = -3; a <= 3; a++) for (let c = -3; c <= 3; c++) used.add(k(x + a, y + c));
    // the Christmas square and anything else the app put on open land
    for (const o of [v.christmasDecor, v.billboard]) {
      const bb = o && boundsOf(o); if (!bb) continue;
      for (let x = Math.floor(bb.x0); x < Math.ceil(bb.x1); x++) for (let y = Math.floor(bb.z0); y < Math.ceil(bb.z1); y++) used.add(k(x, y));
    }
    const cx = sx / n, cy = sy / n;
    let R = 1; for (const key of used) { const [x, y] = key.split(',').map(Number); if (Math.abs(x - cx) < 200 && Math.abs(y - cy) < 200) R = Math.max(R, Math.hypot(x + 0.5 - cx, y + 0.5 - cy)); }
    const road = (x, y, t) => roads.has(x + ',' + y + ',' + t);
    // road segments along each side of a rectangle (world sides: 0 N, 1 E, 2 S, 3 W)
    const sides = (gx, gy, W, D) => {
      const s = [0, 0, 0, 0];
      for (let i = 0; i < W; i++) { if (road(gx + i, gy, 'h')) s[0]++; if (road(gx + i, gy + D, 'h')) s[2]++; }
      for (let i = 0; i < D; i++) { if (road(gx + W, gy + i, 'v')) s[1]++; if (road(gx, gy + i, 'v')) s[3]++; }
      return s;
    };
    // how much of the ring around a rectangle is buildings (projects or ours): 0…1
    const neighbours = (gx, gy, W, D) => {
      let c = 0;
      for (let i = 0; i < W; i++) { if (proj.has(k(gx + i, gy - 1)) || taken.has(k(gx + i, gy - 1))) c++; if (proj.has(k(gx + i, gy + D)) || taken.has(k(gx + i, gy + D))) c++; }
      for (let i = 0; i < D; i++) { if (proj.has(k(gx - 1, gy + i)) || taken.has(k(gx - 1, gy + i))) c++; if (proj.has(k(gx + W, gy + i)) || taken.has(k(gx + W, gy + i))) c++; }
      return c / (2 * (W + D));
    };
    const top = tallest(v);
    const taken = new Set(), near = new Set(), out = [], spots = [];
    const list = [];
    // the city park the auto layout kept free in the centre: first, on exactly that lot
    const cp = window.scAutoLayout && window.scAutoLayout.park;
    if (cp && (!onlyKinds || onlyKinds.has(CITY_PARK.kind))) {
      const gx = cp.x0, gy = cp.y0, W = cp.x1 - cp.x0, D = cp.y1 - cp.y0, f = cp.facing | 0;
      let free = W > 0 && D > 0;
      for (let x = 0; x < W && free; x++) for (let y = 0; y < D; y++) if (proj.has(k(gx + x, gy + y))) { free = false; break; }
      if (free) {
        const s = sides(gx, gy, W, D), room = (side) => (s[side] ? 0.3 : 0.08);
        const lot = { gx, gy, w: f % 2 ? D : W, d: f % 2 ? W : D, f, W, D, m: { l: room((f + 3) % 4), r: room((f + 1) % 4), b: room((f + 2) % 4) } };
        for (let x = 0; x < W; x++) for (let y = 0; y < D; y++) taken.add(k(gx + x, gy + y));   // (others may stand right beside it)
        spots.push({ kind: CITY_PARK.kind, x: gx + W / 2, y: gy + D / 2 });
        lot.id = TAG + CITY_PARK.kind + ':' + gx + ',' + gy + ',' + f + ':' + W + 'x' + D;
        out.push({ def: CITY_PARK, lot, id: lot.id });
      }
    }
    for (const def of DEFS) { if (onlyKinds && !onlyKinds.has(def.kind)) continue; const c = def.count ? def.count(placed.length) : 1; for (let i = 0; i < c; i++) list.push(def); }
    for (const def of list) {
      let best = null;
      const want = def.pref === 'center' ? 0 : def.pref === 'edge' ? 0.85 * R : 0.5 * R;
      const mine = spots.filter((s) => s.kind === def.kind), liked = def.likes ? spots.filter((s) => def.likes.includes(s.kind)) : [];
      for (let f = 0; f < 4; f++) {
        const W = f % 2 ? def.d : def.w, D = f % 2 ? def.w : def.d;
        for (let gx = bx0 - 1; gx <= bx1 + 1 - W; gx++) for (let gy = by0 - 1; gy <= by1 + 1 - D; gy++) {
          let ok = true;
          for (let x = 0; x < W && ok; x++) for (let y = 0; y < D && ok; y++) { const t = k(gx + x, gy + y); if (used.has(t) || taken.has(t) || (!def.small && near.has(t))) ok = false; }
          if (!ok) continue;
          // no road through the lot
          for (let y = gy + 1; y < gy + D && ok; y++) for (let x = gx; x < gx + W; x++) if (road(x, y, 'h')) { ok = false; break; }
          for (let x = gx + 1; x < gx + W && ok; x++) for (let y = gy; y < gy + D; y++) if (road(x, y, 'v')) { ok = false; break; }
          if (!ok) continue;
          // the front along a road (all of it; one tile short for wide lots); a park needs no road
          const s = sides(gx, gy, W, D), front = s[f], len = f % 2 ? D : W;
          if (def.front !== false && front < (len >= 3 ? len - 1 : len)) continue;
          if (def.front === false && !front && f) continue;
          const mx = gx + W / 2, my = gy + D / 2;
          if (def.spread && mine.some((p) => Math.hypot(p.x - mx, p.y - my) < def.spread)) continue;
          const d = Math.hypot(mx - cx, my - cy);
          let score = Math.abs(d - want) * (def.fill ? 0.25 : 1) - (front === len ? 0.5 : 0) + hash(def.kind + gx + ',' + gy + ',' + f) * 0.3;
          if (def.fill) {
            // between buildings: the more of its surroundings are buildings, the better
            const nb = neighbours(gx, gy, W, D);
            if (!nb) continue;
            score -= 4 * nb;
          }
          if (liked.some((p) => Math.hypot(p.x - mx, p.y - my) < 3)) score -= 1.5;
          if (!best || score < best.score) best = { score, s, lot: { gx, gy, w: def.w, d: def.d, f, W, D } };
        }
      }
      if (!best) continue;
      const { gx, gy, W, D, f } = best.lot, s = best.s;
      // room on the sides and at the back: the sidewalk where a road runs, else nearly up to the edge
      const room = (side) => (s[side] ? 0.3 : 0.08);
      best.lot.m = { l: room((f + 3) % 4), r: room((f + 1) % 4), b: room((f + 2) % 4) };
      if (def.tower) best.lot.H = top + 0.5;
      for (let x = 0; x < W; x++) for (let y = 0; y < D; y++) taken.add(k(gx + x, gy + y));
      if (!def.fill) for (let x = -GAP; x < W + GAP; x++) for (let y = -GAP; y < D + GAP; y++) near.add(k(gx + x, gy + y));
      spots.push({ kind: def.kind, x: gx + W / 2, y: gy + D / 2 });
      const id = TAG + def.kind + ':' + gx + ',' + gy + ',' + f + (def.tower ? ':' + Math.round(best.lot.H * 10) : '');
      best.lot.id = id;
      out.push({ def, lot: best.lot, id });
    }
    return out;
  }
  // the top of the tallest of the app's buildings (world y)
  function tallest(v) {
    let top = 0;
    const c = C();
    v.buildings.updateWorldMatrix(true, true);
    v.buildings.traverse((o) => {
      if (!o.isMesh || !o.geometry || !c.isFacade(o.material)) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const e = o.matrixWorld.elements, y = e[5] * o.geometry.boundingBox.max.y + e[13];
      if (isFinite(y) && y < 100) top = Math.max(top, y);
    });
    return top || 2;
  }
  function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return ((h >>> 0) % 10000) / 10000; }
  function boundsOf(o) {
    let r = null;
    o.updateWorldMatrix(true, true);
    o.traverse((m) => {
      if (!m.geometry || !m.geometry.attributes || !m.geometry.attributes.position) return;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      const bb = m.geometry.boundingBox, e = m.matrixWorld.elements;
      for (let i = 0; i < 8; i++) {
        const x = i & 1 ? bb.max.x : bb.min.x, y = i & 2 ? bb.max.y : bb.min.y, z = i & 4 ? bb.max.z : bb.min.z;
        const wx = e[0] * x + e[4] * y + e[8] * z + e[12], wz = e[2] * x + e[6] * y + e[10] * z + e[14];
        if (!isFinite(wx) || !isFinite(wz)) continue;
        if (!r) r = { x0: wx, x1: wx, z0: wz, z1: wz };
        r.x0 = Math.min(r.x0, wx); r.x1 = Math.max(r.x1, wx); r.z0 = Math.min(r.z0, wz); r.z1 = Math.max(r.z1, wz);
      }
    });
    return r && r.x1 - r.x0 < 60 && r.z1 - r.z0 < 60 ? r : null;
  }

  // =============================================================================================
  // Building, keeping up to date
  // =============================================================================================
  function build(p) {
    const bl = makeBuilder(p.lot);
    p.def.build(bl.b);
    const id = p.id;
    // what the buildings script and walk mode see: an (invisible) group with the masses
    const grp = new K.Object3D();
    grp.userData.projectId = id; grp.userData.scLandmark = p.def.kind; grp.visible = false;
    // where the front door is (the middle of the front, on the road line) – walk mode starts there on a double-click
    grp.userData.scDoor = { x: bl.door[0], z: bl.door[2], facing: p.lot.f };
    if (bl.mass.I.length) {
      const massMesh = new K.Mesh(geometryOf(bl.mass, true), facade);
      massMesh.userData.projectId = id;
      grp.add(massMesh);
    } else delete grp.userData.projectId;
    // what you see
    const vis = new K.Mesh(geometryOf(bl.vis), facade);
    vis.castShadow = true; vis.receiveShadow = true; vis.userData.scLandmarkVis = id;
    const extras = new K.Object3D();
    for (const s of bl.signs) extras.add(signMesh(s));
    let sails = null;
    if (bl.sails) { sails = sailsObject(bl.sails); extras.add(sails.holder); }
    // pieces: a mesh each, around its pivot (pumps, turning signs)
    const parts = [];
    for (const pc of bl.pieces) {
      const t = pc.t; if (!t.P.length) continue;
      for (let i = 0; i < t.P.length; i += 3) { t.P[i] -= pc.at[0]; t.P[i + 1] -= pc.at[1]; t.P[i + 2] -= pc.at[2]; }
      const m = new K.Mesh(geometryOf(t), extraMat);
      m.castShadow = true; m.receiveShadow = true; m.userData.scLandmarkPart = pc.kind;
      m.position.set(pc.at[0], pc.at[1], pc.at[2]);
      extras.add(m);
      parts.push({ kind: pc.kind, mesh: m, x: pc.at[0], y: pc.at[1], z: pc.at[2], bb: m.geometry.boundingBox, state: 'ok', hits: 0, t: 0, id });
    }
    root.add(grp); root.add(vis); root.add(extras);
    const e = { id, def: p.def, lot: p.lot, grp, vis, extras, sails, parts, rect: bl.rect, gone: false, fall: 0, walks: bl.walks.map((wk, i) => ({ id: id + '#' + i, ...wk })), spots: bl.spots, world: bl.world, entrance: bl.entrance(), w: p.lot.w, d: p.lot.d };
    built.set(id, e);
    for (const q of parts) if (q.kind === 'pump' || q.kind === 'tanker') pumps.push(q);
    return e;
  }
  function remove(e) {
    for (const o of [e.grp, e.vis, e.extras]) {
      if (o.parent) o.parent.remove(o);
      o.traverse((m) => { if (m.geometry) m.geometry.dispose(); if (m.material && m.material.map) { m.material.map.dispose(); m.material.dispose(); } });
    }
    built.delete(e.id);
    for (let i = pumps.length - 1; i >= 0; i--) if (pumps[i].id === e.id) pumps.splice(i, 1);
  }

  function ready() {
    const c = C(); if (!c || !c.scene) return null;
    const v = c.view && c.view(); if (!v || !v.buildings) return null;
    if (!K) K = c.classes(); if (!K) return null;
    if (!facade) v.buildings.traverse((o) => { if (!facade && o.isMesh && o.geometry && o.geometry.index && c.isFacade(o.material)) facade = o.material; });
    if (!facade) return null;
    if (!TexClass) TexClass = facade.map.isDataTexture ? Object.getPrototypeOf(facade.map.constructor) : facade.map.constructor;
    if (!extraMat) extraMat = new K.Lambert({ vertexColors: true });
    if (!root) { root = new K.Object3D(); root.name = 'sc-landmarks'; c.scene.add(root); }
    if (root.parent !== c.scene) c.scene.add(root);
    return v;
  }

  let busy = false;
  async function check() {
    if (busy) return;
    const v = ready(); if (!v) return;
    const c = C();
    enabled = !c.settings || c.settings.get('landmarks') !== false;
    const roads = v.roads ? v.roads.size || v.roads.length : 0;
    const s = enabled + '|' + (v.placed || []).map((p) => p.id + '@' + p.gx + ',' + p.gy + ',' + p.facing).join(';') + '|' + roads + '|' + (v.water ? v.water.size : 0) + '|' + ((v.context && v.context.paving) || []).length + '|' + JSON.stringify((window.scAutoLayout && window.scAutoLayout.park) || null);
    if (s !== sig) {
      busy = true;
      try {
        const want = enabled ? await plan(v) : [];
        lastPlan = want;
        const keep = new Set(want.map((p) => p.id));
        for (const e of [...built.values()]) if (!keep.has(e.id)) remove(e);
        for (const p of want) if (!built.has(p.id)) { try { build(p); } catch (e) { console.warn('[landmarks]', p.def.kind, e); } }
        sig = s; treesKey = '';
        window.dispatchEvent(new Event('sc:geometry-changed'));
      } catch (e) { console.warn('[landmarks]', e); sig = s; }
      busy = false;
    }
    hideTrees(v);
  }

  // the app's trees and bushes standing on our lots: scaled to nothing
  function hideTrees(v) {
    const g = v.greenery; if (!g) return;
    const key = (v.greeneryKey || '') + '|' + [...built.keys()].join(';') + '|' + g.children.length;
    if (key === treesKey) return;
    treesKey = key;
    const rects = [...built.values()].map((e) => e.rect);
    if (!rects.length) return;
    g.updateWorldMatrix(true, true);
    g.traverse((o) => {
      if (!o.isInstancedMesh) return;
      const arr = o.instanceMatrix.array, e = o.matrixWorld.elements;
      let changed = false;
      for (let i = 0; i < o.count; i++) {
        const j = i * 16, lx = arr[j + 12], ly = arr[j + 13], lz = arr[j + 14];
        const x = e[0] * lx + e[4] * ly + e[8] * lz + e[12], z = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
        if (!rects.some((r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1)) continue;
        for (let q = 0; q < 16; q++) if (q !== 12 && q !== 13 && q !== 14) arr[j + q] = q === 15 ? 1 : 0;
        changed = true;
      }
      if (changed) { o.instanceMatrix.needsUpdate = true; if (o.computeBoundingSphere) o.computeBoundingSphere(); }
    });
  }

  // every frame: sails turn; a building shown as chunks (or taken by the nuke) loses its extras
  function frame(dt) {
    stepPumps(dt);
    if (!built.size) return;
    const bs = B();
    for (const e of built.values()) {
      let down = false, claimed = false;
      if (bs && !e.gone) {
        try {
          down = bs.covers(e.id);
          // taken by the nuke? (state() counts every piece: ask now and then, and only once it's cut)
          if (!down && bs.isSolid(e.id) && (e.claimAt = (e.claimAt || 0) - dt) <= 0) { e.claimAt = 0.5; const st = bs.state(e.id); down = claimed = !!(st && st.claimed); }
        } catch (err) { down = false; }
      }
      if (down && !e.gone) {
        e.gone = true;
        // signs and turning things go; the pumps stay – and go up one after the other (with the nuke they're simply gone)
        for (const m of e.extras.children) if (m !== (e.sails && e.sails.holder) && !(PUMPISH.has(m.userData.scLandmarkPart) && !claimed)) m.visible = false;
        for (const q of e.parts) if (PUMPISH.has(q.kind)) { if (claimed) { q.state = 'gone'; q.mesh.visible = false; } else fuse(q, 0.3 + Math.random() * 1.6); }
      }
      if (!e.gone) for (const q of e.parts) if (q.kind === 'spin') q.mesh.rotation.y += SPIN_SPEED * dt;
      if (e.sails) {
        const s = e.sails;
        if (!e.gone) s.spin.rotation.z += SAIL_SPEED * dt;
        else if (e.fall < 1) {
          // the sails come off: they drop forward and lie flat on the ground
          e.fall = Math.min(1, e.fall + dt * 1.1);
          const t = e.fall * e.fall;
          if (!s.y0) s.y0 = s.holder.position.y;
          s.holder.position.y = s.y0 + (0.06 - s.y0) * t;
          s.spin.rotation.x = -t * Math.PI / 2;
          s.spin.position.z = -t * 0.35;
        }
      }
    }
  }

  // =============================================================================================
  // Pumps: shoot one (PUMP_HITS), hit one with any blast, crash into one, or bring the station down,
  // and it goes up in a giant fireball (the rocket launcher's, much bigger, three bursts stacked),
  // setting off the pumps and the tanker next to it, cars, people and the canopy.
  // =============================================================================================
  const PUMPISH = new Set(['pump', 'tanker']);
  const pumps = [];             // parts of kind pump / tanker: { x, y, z, mesh, bb, state: ok | fuse | boom | gone, hits, t }
  const burns = [];             // spots still burning: { x, z, t, big }
  const queue = [];             // things to do a little later (game time): { t, fn }
  const rnd = (a, b) => a + Math.random() * (b - a);
  const W = () => window.scWalk;
  const later = (t, fn) => queue.push({ t, fn });

  function fuse(p, delay) {
    if (p.state !== 'ok') return;
    p.state = 'fuse'; p.t = delay;
  }
  function boom(p) {
    if (p.state === 'boom' || p.state === 'gone') return;
    p.state = 'boom';
    const big = p.kind === 'tanker' ? 1.4 : 1, x = p.x, z = p.z, w = W(), c = C(), res = window.scResidents, up = { x: 0, y: 1, z: 0 };
    // what's left: a black, squashed stump
    try {
      const col = p.mesh.geometry.attributes.color;
      for (let i = 0; i < col.array.length; i++) col.array[i] = col.array[i] * 0.08 + 0.03;
      col.needsUpdate = true;
      p.mesh.scale.set(1.15, p.kind === 'tanker' ? 0.45 : 0.3, 1.15);
      p.mesh.rotation.y = rnd(-0.4, 0.4);
    } catch (e) { p.mesh.visible = false; }
    // the fireball: a giant one on the ground, a second one rolling up out of it, a third on top
    const R = window.scRockets;
    try {
      if (R && R.bang) {
        R.bang(x, 0.1, z, up, { scale: FIREBALL * big, puffs: Math.round(130 * big), embers: 18, column: 3, shake: 24, life: 1.5, source: 'petrol' });
        later(0.15, () => R.bang(x + rnd(-0.12, 0.12), 0.4 * big, z + rnd(-0.12, 0.12), up, { scale: FIREBALL * 0.6 * big, puffs: 70, embers: 6, shake: 10, life: 1.4, source: 'petrol' }));
        later(0.38, () => R.bang(x + rnd(-0.08, 0.08), 0.85 * big, z + rnd(-0.08, 0.08), up, { scale: FIREBALL * 0.55 * big, puffs: 60, embers: 0, column: 0.6, shake: 6, life: 1.7, source: 'petrol' }));
      } else if (w && w.spawn) {
        w.spawn('flash', x, 0.1, z, { size: 1.2, life: 0.4, grow: 2.5 });
        for (let i = 0; i < 160; i++) { const a = Math.random() * Math.PI * 2, u = Math.random(), sp = rnd(0.6, 2.4); w.spawn('fire', x, 0.1, z, { vx: Math.cos(a) * sp * (1 - u * 0.5), vy: 0.6 + u * 2.6, vz: Math.sin(a) * sp * (1 - u * 0.5), g: 1.2, size: rnd(0.06, 0.14), grow: 1.8, life: rnd(0.7, 1.4) }); }
        w.startEffects();
      }
      if (w && w.sound) { w.sound('boom'); later(0.13, () => w.sound('boom')); later(0.4, () => w.sound('boom')); }
    } catch (e) { console.warn('[landmarks] fireball', e); }
    // the canopy and the shop take it (a crater that counts twice); the core puts out the lamps
    try { if (c && c.damage) c.damage({ kind: 'blast', source: 'petrol', x, y: 0.2, z, n: up, radius: 0.3 * big, hits: 2 }); } catch (e) { console.warn('[landmarks] damage', e); }
    // people
    try {
      if (res && res.gibAround) res.gibAround(x, z, GIB_R * big, 1.6);
      if (res && res.blast) res.blast(x, z, KNOCK_R * big, PANIC_R, 10, GIB_R * big);
    } catch (e) { console.warn('[landmarks] people', e); }
    window.dispatchEvent(new CustomEvent('sc:blast', { detail: { x, y: 0.1, z, gib: GIB_R * big, knock: KNOCK_R * big, panic: PANIC_R, source: 'petrol' } }));
    if (w) {
      try {
        // trees and lamps fall over, away from the blast
        if (w.propsNear) for (const q of w.propsNear(x, z, 0.75 * big)) { const dx = q.x - x, dz = q.z - z, l = Math.hypot(dx, dz) || 1; w.knockProp(q, { x: dx / l, y: 0, z: dz / l }); }
        // cars: close by blown to wrecks, a bit further they catch fire and go up a few seconds later
        const cars = [...((w.trafficCars && w.trafficCars()) || []), ...((w.parkedCars && w.parkedCars()) || [])];
        for (const car of cars) {
          if (!car || car.x === undefined) continue;
          const d = Math.hypot(car.x - x, car.z - z);
          if (d < CAR_WRECK_R * big && w.wreck) w.wreck(car);
          else if (d < CAR_FIRE_R * big && w.igniteCar) w.igniteCar(car);
        }
        if (w.startEffects) w.startEffects();
      } catch (e) { console.warn('[landmarks] props/cars', e); }
    }
    // the pumps next to it go up one after the other
    for (const q of pumps) if (q !== p && q.state === 'ok') { const d = Math.hypot(q.x - x, q.z - z); if (d < CHAIN * big) fuse(q, 0.18 + d * 0.6 + rnd(0, 0.15)); }
    burns.push({ x, z, t: BURN_TIME * big, big, emit: 0, smoke: 0 });
    window.dispatchEvent(new CustomEvent('sc:pump-exploded', { detail: { x, z, kind: p.kind } }));
  }

  function stepPumps(dt) {
    for (let i = queue.length - 1; i >= 0; i--) { const q = queue[i]; q.t -= dt; if (q.t <= 0) { queue.splice(i, 1); try { q.fn(); } catch (e) { console.warn('[landmarks]', e); } } }
    if (!pumps.length && !burns.length) return;
    const w = W(), c = C();
    // a shot pump sprays sparks and burning fuel before it goes
    for (const p of pumps) {
      if (p.state !== 'fuse') continue;
      p.t -= dt;
      if (w && w.spawn && Math.random() < dt * 40) w.spawn('fire', p.x + rnd(-0.02, 0.02), p.y + 0.08, p.z + rnd(-0.02, 0.02), { vx: rnd(-0.4, 0.4), vy: rnd(0.4, 1.1), vz: rnd(-0.4, 0.4), g: 2.5, size: rnd(0.008, 0.02), life: rnd(0.2, 0.5) });
      if (p.t <= 0) boom(p);
    }
    // crashing into one with a car
    const dv = window.scDrive;
    if (dv && dv.driving) {
      const car = dv.car;
      if (car) for (const p of pumps) if ((p.state === 'ok' || p.state === 'fuse') && Math.hypot(car.x - p.x, car.z - p.z) < (p.kind === 'tanker' ? 0.13 : 0.08)) boom(p);
    }
    // the spots keep burning: flames and a column of black smoke, dying down
    let any = false;
    for (let i = burns.length - 1; i >= 0; i--) {
      const b = burns[i];
      b.t -= dt;
      if (b.t <= 0) { burns.splice(i, 1); continue; }
      const f = Math.min(1, b.t / (BURN_TIME * b.big * 0.6));
      b.emit -= dt * (4 + 22 * f);
      while (b.emit <= 0 && w && w.spawn) {
        b.emit += 1; any = true;
        w.spawn('fire', b.x + rnd(-0.08, 0.08) * b.big, 0.05, b.z + rnd(-0.08, 0.08) * b.big, { vx: rnd(-0.05, 0.05), vy: rnd(0.25, 0.7), vz: rnd(-0.05, 0.05), size: rnd(0.03, 0.06) * (0.5 + f), grow: 1.4, life: rnd(0.4, 0.8) });
      }
      b.smoke -= dt * (1 + 5 * f);
      while (b.smoke <= 0 && c && c.smoke) {
        b.smoke += 1;
        c.smoke('blacksmoke', b.x + rnd(-0.05, 0.05), 0.12, b.z + rnd(-0.05, 0.05), { vx: rnd(-0.03, 0.03), vy: rnd(0.4, 0.7), vz: rnd(-0.03, 0.03), size: rnd(0.07, 0.12) * (0.6 + f), grow: 3.5, rise: rnd(0.3, 0.5), drag: 0.8, life: rnd(10, 16), top: 6, hold: 0.7, alpha: 0.95 });
      }
    }
    if (any && w.startEffects) w.startEffects();
  }

  // shooting a pump (walk mode's targets): the ray against its box
  function rayPump(o, d, p) {
    const bb = p.bb, sx = p.mesh.scale.x, sy = p.mesh.scale.y;
    const lo = [p.x + bb.min.x * sx, p.y + bb.min.y * sy, p.z + bb.min.z * sx], hi = [p.x + bb.max.x * sx, p.y + bb.max.y * sy, p.z + bb.max.z * sx];
    const O = [o.x, o.y, o.z], D = [d.x, d.y, d.z];
    let t0 = 0, t1 = Infinity;
    for (let k = 0; k < 3; k++) {
      if (Math.abs(D[k]) < 1e-9) { if (O[k] < lo[k] || O[k] > hi[k]) return null; continue; }
      let a = (lo[k] - O[k]) / D[k], b2 = (hi[k] - O[k]) / D[k];
      if (a > b2) [a, b2] = [b2, a];
      t0 = Math.max(t0, a); t1 = Math.min(t1, b2);
      if (t0 > t1) return null;
    }
    return t0;
  }
  let walkHooked = false;
  function hookWalk() {
    const w = W();
    if (walkHooked || !w || !w.addTarget) return;
    walkHooked = true;
    w.addTarget({
      hit(o, d, maxT) {
        let best = null;
        for (const p of pumps) {
          if ((p.state !== 'ok' && p.state !== 'fuse') || !p.mesh.visible) continue;
          const t = rayPump(o, d, p);
          if (t !== null && t > 0 && t < (best ? best.t : maxT)) best = { t, pump: p };
        }
        return best;
      },
      onHit(h, d, weapon) {
        const p = h.pump; if (!p || p.state !== 'ok') return;
        p.hits++;
        const w2 = W();
        if (w2 && w2.spawn) for (let k = 0; k < 6; k++) w2.spawn('fire', p.x, p.y + 0.07, p.z, { vx: rnd(-0.6, 0.6), vy: rnd(0.3, 0.9), vz: rnd(-0.6, 0.6), g: 3, size: rnd(0.006, 0.012), life: rnd(0.1, 0.25) });
        if (w2 && w2.startEffects) w2.startEffects();
        if (weapon === 'rocket' || p.hits >= PUMP_HITS) fuse(p, rnd(...PUMP_FUSE));
      },
    });
  }
  // blasts from anything else (rockets, meteors, the monster, a falling building, burning cars)
  function blastNear(x, z, r) {
    for (const p of pumps) if (p.state === 'ok' && Math.hypot(p.x - x, p.z - z) < r) fuse(p, rnd(0.03, 0.15));
  }
  // a bridge walk mode broke (sc:prop-broken): nobody strolls over it any more
  const brokenBridges = [];
  window.addEventListener('sc:prop-broken', (ev) => {
    const d = ev.detail; if (d && d.kind === 'bridge') brokenBridges.push({ x: d.x, z: d.z, r: (d.radius || 0.5) + 0.05 });
  });
  window.addEventListener('sc:blast', (ev) => {
    const d = ev.detail; if (!d || d.source === 'petrol' || d.x === undefined) return;
    blastNear(d.x, d.z, Math.max(d.knock || 0, d.gib || 0, 0.2));
  });

  whenCore((c) => {
    if (c.onDamage) c.onDamage((ev) => {
      if (ev && ev.x !== undefined && ev.source !== 'petrol' && ev.source !== 'nuke' && (ev.y ?? 0) < 1) blastNear(ev.x, ev.z, (ev.radius || 0.16) + PUMP_REACH);
      return null;
    });
    c.onFrame(() => hookWalk());
  });

  whenCore((c) => {
    if (c.settings) c.settings.define({ id: 'landmarks', label: 'Openbare gebouwen', type: 'toggle', value: true, group: 'Stad',
      help: 'Een toren in het centrum, een stadhuis, kerk, moskee, bibliotheek, bioscoop, stadion, ziekenhuis, brandweer, politie, school, molen, sporthal, een meubelwarenhuis, supermarkten, fastfoodrestaurants (burgers, kip, hamburgers), parkeergarage, markt, zwembad, twee tankstations, watertoren en standbeelden op vrije plekken in de stad, en winkels, cafés, parken, speeltuinen en kiosken tussen de gebouwen. Ze kunnen kapot, net als de andere gebouwen. Schiet op een benzinepomp (of raak hem met een explosie, of rijd erin) en hij ontploft in een gigantische vuurbal.' });
    if (c.settings && c.settings.onChange) c.settings.onChange('landmarks', () => { sig = ''; check(); });
    c.onFrame((dt) => { try { frame(Math.min(0.1, dt || 0.016)); } catch (e) { /* next frame */ } });
  });
  setInterval(() => { check().catch((e) => console.warn('[landmarks]', e)); }, CHECK_MS);

  window.scLandmarks = {
    list: () => [...built.values()].map((e) => ({ id: e.id, kind: e.def.kind, name: e.def.name, ...e.lot, rect: e.rect, gone: e.gone })),
    plan: () => lastPlan.map((p) => ({ id: p.id, kind: p.def.kind, ...p.lot })),
    refresh: () => { sig = ''; return check(); },
    // tests: plan only these kinds (null: all), the pumps, blow one up
    only: (kinds) => { onlyKinds = kinds ? new Set(kinds) : null; sig = ''; return check(); },
    pumps: () => pumps.map((p, i) => ({ i, kind: p.kind, x: p.x, z: p.z, state: p.state, hits: p.hits, station: p.id })),
    boom: (i) => { const p = pumps[i]; if (p) boom(p); return !!p; },
    burning: () => burns.length,
    // what the services script needs for life around the buildings: per standing building its kind,
    // facing, lot size, world(x, z) (lot → world coordinates; z = 0 is the road line in front, the
    // sidewalk is at z ≈ 0.205), the entrance (lot coordinates, the front wall; null: no building)
    // and its spots (where vehicles stop: { kind, x, z, h, lx, lz })
    sites: () => {
      const out = [];
      for (const e of built.values()) if (enabled && !e.gone) out.push({ id: e.id, kind: e.def.kind, f: e.lot.f, w: e.w, d: e.d, world: e.world, entrance: e.entrance, spots: e.spots, rect: e.rect });
      return out;
    },
    // a vehicle's boxes [x, y, z, w, h, d, colour] (front at +x, as the app's car models): sedan,
    // sport, taxi, police, van, ambulance, firetruck, garbage, tanker
    vehicle: (kind, color) => vehicleBoxes(kind, color),
    // the parks' walks (world coordinates): { id, pts: [[x, z] or [x, z, y] …], loop, n } – the
    // residents script lets n people stroll along each; a walk over a bridge that broke is left out
    walks: () => {
      const out = [];
      for (const e of built.values()) if (enabled && !e.gone) for (const wk of e.walks) if (!wk.pts.some((q) => brokenBridges.some((b) => q[2] !== undefined && Math.hypot(q[0] - b.x, q[1] - b.z) < b.r))) out.push(wk);
      return out;
    },
  };
})();
