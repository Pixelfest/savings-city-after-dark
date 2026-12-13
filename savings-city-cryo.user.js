// ==UserScript==
// @name         Savings City – cryo gun (walk mode)
// @namespace    savings-city-tweaks
// @version      1.2
// @description  Adds a freeze ray to walk mode (hold the mouse button): a frosty blue beam that freezes people solid in mid-step – ice statues in their own colours – while the people around them panic. Shoot a statue, drive into it or bump into it and it shatters into chunks of ice with red inside that slide across the street and melt into pink puddles. Cars in the beam ice over, lose grip and slide into whatever is ahead. Frozen officers keep their guns raised.
// @match        https://your-savings-city-host.example/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * Needs walk mode (1.37 or newer: plugin weapons with `auto`, rayBuildings, hitCar, addTarget,
 * blocked, trafficCars, carObjects), the core (classes, frame loop, sound output, puffs) and
 * residents (skin(p, cause) with the person's colours, alarm, screamAt, knockDown). Officers are
 * frozen with cops 1.17 or newer (freeze).
 *
 * - The beam: while the button is held (20 shots a second) a bright core and a wider glow (two
 *   additive boxes) from the muzzle to the first wall, car or the ground, with frost flakes
 *   drifting off it and frost mist where it ends.
 * - People in the beam (a cylinder of BEAM_R around it) are frozen with FREEZE_CHANCE per shot:
 *   they leave the city (residents' skin(p, 'frozen'), counted as "frozen" in the bodycount) and
 *   this script draws them as a statue in mid-step (legs apart, leaning into the step), in their own
 *   colours, frosting over from the feet up (the colours turn icy, a see-through ice shell grows
 *   up around them). Everyone around them panics and runs (alarm). Officers: cops' freeze(i) – their
 *   own model stays, gun raised, tinted icy by frost(f); the shell is ours.
 * - A statue shatters when it's shot (walk mode's addTarget: every gun, the rocket's blast too), in
 *   an explosion (sc:blast) or a collapse (sc:crush), when a car drives into it (traffic, a sliding
 *   iced car, the car you drive) or when you walk into it. It breaks into CHUNKS chunks of ice in its
 *   colours with red inside (a red box set a little off-centre in each, so it shows on one side),
 *   which fly, land and slide over the street (low friction, bouncing off walls), lie a while and
 *   melt: they sink and shrink while a pink puddle grows under each. Puddles stay PUDDLE_TIME s.
 * - Cars: a traffic car in the beam for CAR_FREEZE s ices over (drawn from its batch's model with
 *   an icy tint and an ice shell; the traffic car itself leaves the road, as the harpoon and drive
 *   scripts do), loses grip and slides on at the speed it had, slowly turning, until it hits a wall,
 *   a car (which stops a moment), a statue (shatters) or you; people in its way go over. The driver
 *   inside is frozen too (counted). After ICE_CAR_TIME s the ice melts off (a puddle of water).
 * - Sound: a hissing, shimmering hum while the beam is on, a crackle when someone freezes, glassy
 *   shattering, a crunch when an iced car hits something. Through the core's output.
 */
(function () {
  'use strict';

  // ---- settings (tiles; 1 tile ≈ 20 m; a person is 0.135 tall) ----
  const KEY = 'Digit5';            // only if walk mode's WEAPON_SLOTS doesn't list this weapon
  const INTERVAL = 0.05;           // seconds between shots while the button is held
  const RANGE = 2.2;               // tiles (≈ 44 m): how far the beam reaches
  const BEAM_R = 0.035;            // people this close to the beam's line are in it
  const FREEZE_CHANCE = 0.55;      // per shot, for someone in the beam
  const FROST_TIME = 0.7;          // seconds a fresh statue takes to frost over from the feet up
  const PANIC_RADIUS = 0.9;        // people this close to someone who freezes run…
  const PANIC_SECONDS = 9;         // …for about this long
  const MAX_STATUES = 40;          // more: the oldest shatters on its own
  const CHUNKS = [11, 15];         // chunks of ice per statue
  const CHUNK_SPEED = [0.25, 0.8]; // tiles/s they fly off with (more from a blast)
  const SLIDE_FRICTION = 0.45;     // tiles/s² a chunk slows down with on the street (ice: it slides)
  const MELT_AFTER = [8, 14];      // seconds a chunk lies before it starts melting…
  const MELT_TIME = [10, 16];      // …and melts this long
  const PUDDLE_TIME = 40;          // seconds a pink puddle stays once its chunk has melted
  const CAR_FREEZE = 0.25;         // seconds of beam on a car before it ices over
  const CAR_FRICTION = 0.3;        // tiles/s² an iced car slows down with (no grip)
  const CAR_SPIN = 0.9;            // rad/s it may turn with while it slides
  const ICE_CAR_TIME = 45;         // seconds before the ice on a car has melted off
  const MAX_ICE_CARS = 8;          // more: the oldest goes
  const BUMP_R = 0.04;             // you walking this close into a statue shatters it
  const CAR_HIT_R = 0.1;           // a car this close to a statue shatters it
  const VOLUME = 0.35;
  const CAP_BOXES = MAX_STATUES * 5 + 640 * 2, CAP_SHELLS = MAX_STATUES * 2 + MAX_ICE_CARS, CAP_PUDDLES = 700, MAX_CHUNKS = 640, MAX_FLAKES = 500;
  // --------------------------------------------------------------

  const H_PERSON = 0.135, FLOOR = 0.038;
  const ICE = '#cbeeff', SHELL = '#d9f3ff', PUDDLE = '#e59aa9', WATER = '#a9cfe2';
  const RED = ['#a3121a', '#7d0a12', '#c42a32'];
  const COP_COLORS = { trousers: '#1f2a4a', shirt: '#3b5a9a', skin: '#e0b48f', hair: '#1f2a4a', bald: false };
  const rnd = (a, b) => a + Math.random() * (b - a);
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const W = () => window.scWalk;
  const C = () => window.scCore;
  const RES = () => window.scResidents;
  const COPS = () => window.scCops;

  // ---------- small 3D maths (3×3 row-major) ----------
  function rotM(x, y, z, a) {
    const c = Math.cos(a), s = Math.sin(a), t = 1 - c;
    return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
  }
  const mul = (A, B) => [
    A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
    A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
    A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8]];
  const apply = (M, v) => [M[0] * v[0] + M[1] * v[1] + M[2] * v[2], M[3] * v[0] + M[4] * v[1] + M[5] * v[2], M[6] * v[0] + M[7] * v[1] + M[8] * v[2]];
  const rotY = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; };
  const rotX = (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; };
  const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  // a basis whose local +z points along d and +y is as up as can be
  function alongBasis(d) {
    const z = d, up = Math.abs(d[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
    let x = [up[1] * z[2] - up[2] * z[1], up[2] * z[0] - up[0] * z[2], up[0] * z[1] - up[1] * z[0]];
    const xl = Math.hypot(...x) || 1; x = x.map((a) => a / xl);
    const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
    return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]];
  }
  function writeM(e, o, B, t, sx = 1, sy = 1, sz = 1) {
    e[o] = B[0] * sx; e[o + 1] = B[3] * sx; e[o + 2] = B[6] * sx; e[o + 3] = 0;
    e[o + 4] = B[1] * sy; e[o + 5] = B[4] * sy; e[o + 6] = B[7] * sy; e[o + 7] = 0;
    e[o + 8] = B[2] * sz; e[o + 9] = B[5] * sz; e[o + 10] = B[8] * sz; e[o + 11] = 0;
    e[o + 12] = t[0]; e[o + 13] = t[1]; e[o + 14] = t[2]; e[o + 15] = 1;
  }

  // ---------- geometry ----------
  function boxTris() {
    const v = [[-.5, -.5, -.5], [.5, -.5, -.5], [.5, .5, -.5], [-.5, .5, -.5], [-.5, -.5, .5], [.5, -.5, .5], [.5, .5, .5], [-.5, .5, .5]];
    const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6], [1, 2, 6], [1, 6, 5], [0, 4, 7], [0, 7, 3]];
    const P = [];
    for (const t of f) for (const k of t) P.push(...v[k]);
    return P;
  }
  function blobTris() {  // icosahedron of radius 0.5
    const t = (1 + Math.sqrt(5)) / 2;
    const V = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]]
      .map((v) => { const l = Math.hypot(...v) * 2; return v.map((x) => x / l); });
    const F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    const P = [];
    for (const [a, b, c] of F) P.push(...V[a], ...V[c], ...V[b]);
    return P;
  }
  // the figure (person-local, feet at 0, z = front): [part, x, y, z, w, h, d]
  const FIGURE = [['legs', -0.0075, 0.024, 0, 0.014, 0.048, 0.018], ['legs', 0.0075, 0.024, 0, 0.014, 0.048, 0.018],
    ['shirt', 0, 0.076, 0, 0.036, 0.054, 0.024], ['skin', 0, 0.116, 0, 0.022, 0.022, 0.022], ['hair', 0, 0.1305, -0.001, 0.024, 0.007, 0.024]];
  const HIP = 0.048;

  // ---------- the weapon ----------
  // In your hand: a stubby white ray gun with a glowing blue coolant tank on top, cooling rings
  // around the barrel and a wide emitter.
  const def = {
    id: 'cryo', name: 'Vriesstraal', key: KEY, interval: INTERVAL, auto: true, kick: 0.05,
    at: [0.13, -0.12, -0.26], aim: 1.15, roll: -0.04, muzzle: [0, 0, -0.33],
    build({ builder, mesh, colors }) {
      const { DARK, GRIP, SKIN, SLEEVE, METAL } = colors;
      const WHITE = '#e7ecf1', BLUE = '#58c6ff', GLOW = '#b9ecff';
      const b = builder();
      b.box(0, 0, -0.1, 0.045, 0.045, 0.2, WHITE);                  // body
      b.prism(0, 0, -0.24, 0.016, 0.1, 8, METAL);                   // barrel
      for (const z of [-0.2, -0.235, -0.27]) b.prism(0, 0, z, 0.024, 0.008, 8, BLUE);   // cooling rings
      b.prism(0, 0, -0.31, 0.03, 0.025, 8, WHITE);                  // emitter
      b.prism(0, 0, -0.323, 0.022, 0.004, 8, GLOW);
      b.prism(0, 0.037, -0.09, 0.017, 0.12, 8, BLUE);              // the coolant tank on top
      b.prism(0, 0.037, -0.155, 0.02, 0.012, 8, METAL);
      b.prism(0, 0.037, -0.025, 0.02, 0.012, 8, METAL);
      b.box(0, -0.045, 0.0, 0.026, 0.07, 0.034, GRIP, -0.3);        // grip
      b.box(0, -0.055, 0.0, 0.044, 0.05, 0.05, SKIN, -0.3);         // hand
      b.box(0.005, -0.1, 0.08, 0.06, 0.065, 0.16, SLEEVE, 0.45);    // sleeve
      b.box(0, -0.026, -0.18, 0.02, 0.03, 0.03, DARK);              // front grip…
      b.box(-0.003, -0.034, -0.18, 0.044, 0.045, 0.045, SKIN);      // …with the other hand
      b.box(-0.02, -0.1, -0.12, 0.06, 0.06, 0.16, SLEEVE, 0.6);
      const fl = builder();                                         // the "flash": a blue glow at the emitter
      fl.box(0, 0, -0.01, 0.05, 0.05, 0.02, GLOW);
      fl.box(0, 0, -0.02, 0.03, 0.03, 0.04, BLUE);
      const flash = mesh(fl); flash.visible = false;
      return { root: mesh(b), flash };
    },
    fire({ o, d, start }) { shoot(o, d, start); },
  };
  (window.scWalkWeapons = window.scWalkWeapons || []).push(def);

  // ---------- pools and meshes ----------
  let K = null, scene = null, ready = false, beamCore = null, beamGlow = null, flakes = null, flakeData = null, flakeNext = 0, flakeUsed = 0;
  const pools = {};
  function noSnow(m) { m.defines = { ...(m.defines || {}), SNOW_COVER: '-0.50' }; return m; }
  function makePool(name, tris, cap, mat, shadow) {
    const g = new K.Geometry();
    g.setAttribute('position', new K.Attr(new Float32Array(tris), 3));
    g.computeVertexNormals();
    const mesh = new K.Instanced(g, mat, cap);
    mesh.frustumCulled = false; mesh.count = 0; mesh.name = 'sc-cryo-' + name;
    mesh.castShadow = !!shadow; mesh.receiveShadow = true;
    const w = new K.Color('#ffffff');
    for (let i = 0; i < cap; i++) mesh.setColorAt(i, w);
    mesh.instanceMatrix.array.fill(0);
    scene.add(mesh);
    const free = [];
    for (let i = cap - 1; i >= 0; i--) free.push(i);
    return { mesh, free, hi: 0, dirty: false, cdirty: false, m: mesh.instanceMatrix.array, colors: new Map() };
  }
  function take(pool, hex) {
    const i = pool.free.pop();
    if (i === undefined) return -1;
    if (i + 1 > pool.hi) pool.hi = i + 1;
    if (hex) tint(pool, i, hex);
    return i;
  }
  const tmpC = () => (tmpC.c = tmpC.c || new K.Color());
  function tint(pool, i, hex, mix, hex2) {
    if (i < 0) return;
    const c = tmpC().set(hex);
    if (mix) c.lerp(colorOf(hex2), mix);
    pool.mesh.setColorAt(i, c); pool.cdirty = true;
  }
  const colCache = new Map();
  function colorOf(hex) { let c = colCache.get(hex); if (!c) colCache.set(hex, (c = new K.Color(hex))); return c; }
  function give(pool, i) { if (i < 0) return; pool.m.fill(0, i * 16, i * 16 + 16); pool.free.push(i); pool.dirty = true; }
  function put(pool, i, B, t, sx, sy, sz) { if (i < 0) return; writeM(pool.m, i * 16, B, t, sx, sy, sz); pool.dirty = true; }
  function ensure() {
    if (ready) return true;
    const c = C();
    K = c && c.classes && c.classes();
    if (K && !K.Basic) { const wk = W() && W().classes && W().classes(); if (wk && wk.Basic) K = { ...K, Basic: wk.Basic }; }   // the core finds it late
    if (!K || !K.Instanced || !K.Geometry || !K.Attr || !K.Color || !K.Lambert || !K.Basic || !c.scene) return false;
    scene = c.scene;
    pools.box = makePool('box', boxTris(), CAP_BOXES, noSnow(new K.Lambert({ color: '#ffffff' })), true);
    const shellMat = noSnow(new K.Lambert({ color: '#ffffff', emissive: '#1d3a4c', transparent: true, opacity: 0.38, depthWrite: false }));
    pools.shell = makePool('shell', boxTris(), CAP_SHELLS, shellMat, false);
    pools.shell.mesh.renderOrder = 5;
    pools.puddle = makePool('puddle', blobTris(), CAP_PUDDLES, noSnow(new K.Lambert({ color: '#ffffff' })), false);
    // the beam: two additive boxes, a unit long along z
    const g = new K.Geometry();
    g.setAttribute('position', new K.Attr(new Float32Array(boxTris().map((v, i) => (i % 3 === 2 ? v + 0.5 : v))), 3));
    g.computeVertexNormals();
    const additive = (hex, opacity) => { const m = new K.Basic({ color: hex, transparent: true, opacity, depthWrite: false }); m.blending = 2; m.toneMapped = false; return m; };
    beamCore = new K.Mesh(g, additive('#eaf9ff', 0.9));
    beamGlow = new K.Mesh(g, additive('#4fb8ff', 0.35));
    for (const m of [beamCore, beamGlow]) { m.frustumCulled = false; m.visible = false; m.matrixAutoUpdate = false; m.renderOrder = 6; scene.add(m); }
    // frost flakes drifting off the beam: unlit, a ring buffer (position, velocity, age, life, size)
    const fg = new K.Geometry();
    fg.setAttribute('position', new K.Attr(new Float32Array(blobTris()), 3));
    fg.computeVertexNormals();
    flakes = new K.Instanced(fg, new K.Basic({ color: '#ffffff' }), MAX_FLAKES);
    flakes.frustumCulled = false; flakes.count = 0; flakes.name = 'sc-cryo-flakes'; flakes.userData.scPuff = true;
    flakes.instanceMatrix.array.fill(0);
    for (let i = 0; i < MAX_FLAKES; i++) flakes.setColorAt(i, colorOf(i % 3 ? '#e8f8ff' : '#8fd6ff'));
    flakeData = new Float32Array(MAX_FLAKES * 9);
    scene.add(flakes);
    ready = true;
    c.onFrame(step);
    register();
    return true;
  }
  function flush() {
    for (const p of Object.values(pools)) {
      if (p.cdirty && p.mesh.instanceColor) { p.mesh.instanceColor.needsUpdate = true; p.cdirty = false; }
      if (!p.dirty) continue;
      p.dirty = false; p.mesh.count = p.hi; p.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  // ---------- shooting ----------
  let beamUntil = 0, beamFrom = null, beamTo = null;
  const carCold = new WeakMap();      // traffic car → seconds in the beam
  function shoot(o, d, start) {
    if (!ensure()) return;
    const w = W();
    const s = start || { x: o.x + d.x * 0.05, y: o.y - 0.02, z: o.z + d.z * 0.05 };
    // where the beam ends: the first wall, car or the ground (aimed from the eye, drawn from the muzzle)
    let reach = RANGE, car = null;
    const wall = w && w.rayBuildings ? w.rayBuildings(o, d, RANGE) : null;
    if (wall) reach = Math.min(reach, wall.t);
    const hc = w && w.hitCar ? w.hitCar(o, d, reach) : null;
    if (hc && hc.t < reach) { reach = hc.t; car = hc; }
    if (d.y < -0.01) { const tg = (o.y - FLOOR) / -d.y; if (tg < reach) { reach = tg; car = null; } }
    const end = { x: o.x + d.x * reach, y: o.y + d.y * reach, z: o.z + d.z * reach };
    beamFrom = s; beamTo = end; beamUntil = performance.now() + INTERVAL * 2600;
    hum();
    freezePeople(o, d, reach);
    if (car && car.index !== undefined && car.car && !car.car.isStatic) {
      const t = (carCold.get(car.car) || 0) + INTERVAL;
      carCold.set(car.car, t);
      if (t >= CAR_FREEZE) iceCar(car.car, car.index);
    }
    // flakes along the beam, mist where it ends
    for (let k = 0; k < 4; k++) {
      const f = Math.random(), x = s.x + (end.x - s.x) * f, y = s.y + (end.y - s.y) * f, z = s.z + (end.z - s.z) * f;
      addFlake(x, y, z, rnd(-0.15, 0.15), rnd(-0.1, 0.12), rnd(-0.15, 0.15), rnd(0.3, 0.6), rnd(0.004, 0.008));
    }
    for (let k = 0; k < 3; k++) addFlake(end.x, end.y, end.z, rnd(-0.4, 0.4), rnd(0, 0.4), rnd(-0.4, 0.4), rnd(0.4, 0.8), rnd(0.005, 0.01));
    const c = C();
    if (c && c.smoke && Math.random() < 0.5) c.smoke('dust', end.x, Math.max(FLOOR + 0.02, end.y), end.z,
      { vx: rnd(-0.1, 0.1), vy: rnd(0.02, 0.12), vz: rnd(-0.1, 0.1), rise: 0.02, size: rnd(0.03, 0.06), grow: 2.5, life: rnd(0.8, 1.6), alpha: 0.5, color: '#e3f6ff' });
  }
  function addFlake(x, y, z, vx, vy, vz, life, size) {
    const i = flakeNext; flakeNext = (flakeNext + 1) % MAX_FLAKES; flakeUsed = Math.max(flakeUsed, Math.min(MAX_FLAKES, i + 1));
    const b = i * 9;
    flakeData[b] = x; flakeData[b + 1] = y; flakeData[b + 2] = z; flakeData[b + 3] = vx; flakeData[b + 4] = vy; flakeData[b + 5] = vz;
    flakeData[b + 6] = 0; flakeData[b + 7] = life; flakeData[b + 8] = size;
  }

  // everyone whose body the beam crosses (from the eye o along d, up to reach)
  function freezePeople(o, d, reach) {
    const res = RES(), hh = d.x * d.x + d.z * d.z;
    if (hh < 1e-6) return;
    const inBeam = (x, z, y0, H) => {
      const u = ((x - o.x) * d.x + (z - o.z) * d.z) / hh;           // along the beam, by the ground plan
      if (u < 0.03 || u > reach + 0.02) return false;
      if (Math.hypot(o.x + d.x * u - x, o.z + d.z * u - z) > BEAM_R) return false;
      const y = o.y + d.y * u;
      return y >= y0 - 0.01 && y <= y0 + H + 0.01;
    };
    if (res && res.people && res.skin) {
      const x1 = o.x + d.x * reach, z1 = o.z + d.z * reach;
      const bx0 = Math.min(o.x, x1) - 0.06, bx1 = Math.max(o.x, x1) + 0.06, bz0 = Math.min(o.z, z1) - 0.06, bz1 = Math.max(o.z, z1) + 0.06;
      for (const q of res.people) {
        if (!q || q.x < bx0 || q.x > bx1 || q.z < bz0 || q.z > bz1) continue;
        if (q.state === 'inside' || q.state === 'gone' || q.state === 'down') continue;
        if (!inBeam(q.x, q.z, FLOOR, H_PERSON * (q.k ? 0.8 : 1)) || Math.random() > FREEZE_CHANCE) continue;
        let info = null;
        try { info = res.skin(q, 'frozen'); } catch (e) { console.warn('[cryo] freeze', e); }
        if (info) addStatue({ info });
      }
    }
    const cops = COPS();
    if (cops && typeof cops.officers === 'function' && typeof cops.freeze === 'function') cops.officers().forEach((c, i) => {
      if (!c || (c.state !== 'exit' && c.state !== 'fight')) return;
      if (!inBeam(c.x, c.z, FLOOR, H_PERSON) || Math.random() > FREEZE_CHANCE) return;
      let h = null;
      try { h = cops.freeze(i); } catch (e) { h = null; }
      if (h) addStatue({ cop: h });
    });
  }

  // ---------- statues ----------
  const statues = [];
  function addStatue({ info, cop }) {
    while (statues.length >= MAX_STATUES) shatter(statues[0], [rnd(-1, 1), 0, rnd(-1, 1)], 0.3);
    const x = info ? info.x : cop.x, z = info ? info.z : cop.z, y = info && typeof info.y === 'number' ? info.y : FLOOR;
    const sc = info ? (info.h || H_PERSON) / H_PERSON : 1;
    const colors = info ? (info.colors || { shirt: '#4f8fd8', trousers: '#2f4a7a', skin: '#eec4a2', hair: '#3d2a1c', bald: false }) : COP_COLORS;
    const st = { x, z, y, sc, th: info ? (typeof info.th === 'number' ? info.th : 0) : cop.h, cop: cop || null, colors, parts: [], t: 0, frost: 0,
      step: rnd(0.28, 0.48) * (Math.random() < 0.5 ? 1 : -1), lean: rnd(0.04, 0.1), shells: [take(pools.shell, SHELL), take(pools.shell, SHELL)], shellYaw: rnd(-0.3, 0.3) };
    if (info) for (const [kind, px, py, pz, sx, sy, sz] of FIGURE) {
      if (kind === 'hair' && colors.bald) continue;
      const hex = kind === 'legs' ? colors.trousers : kind === 'shirt' ? colors.shirt : kind === 'skin' ? colors.skin : colors.hair;
      // the legs swing about the hip, one forward and one back: frozen in mid-step
      const swing = kind === 'legs' ? (px < 0 ? st.step : -st.step) : 0;
      st.parts.push({ slot: take(pools.box, hex), hex, kind, c: [px, py, pz], s: [sx, sy, sz], swing });
    }
    statues.push(st);
    drawStatue(st);
    // everyone around runs; a scream now and then
    const res = RES();
    if (res && res.alarm) res.alarm(x, z, PANIC_RADIUS, PANIC_SECONDS);
    if (res && res.screamAt && Math.random() < 0.5) res.screamAt(x + rnd(-0.2, 0.2), z + rnd(-0.2, 0.2), undefined, true);
    crackle();
    const c = C();
    if (c && c.smoke) for (let k = 0; k < 3; k++) c.smoke('dust', x + rnd(-0.02, 0.02), y + rnd(0.02, 0.12), z + rnd(-0.02, 0.02), { vx: rnd(-0.05, 0.05), vy: rnd(0.02, 0.08), vz: rnd(-0.05, 0.05), rise: 0.02, size: rnd(0.03, 0.05), grow: 2, life: rnd(1, 1.8), alpha: 0.5, color: '#eef9ff' });
    return st;
  }
  function bodyRot(st) { return mul(rotY(st.th), rotX(st.lean)); }
  function drawStatue(st) {
    const sc = st.sc, H = H_PERSON * sc, R = bodyRot(st), f = st.frost, front = f * H * 1.15;
    for (const p of st.parts) {
      // legs about the hip, then the whole body (leaning into the step, turned to its heading)
      let pr = p.c, M = R;
      if (p.swing) {
        const S = rotX(p.swing), rel = apply(S, [0, p.c[1] - HIP, 0]);
        pr = [p.c[0], HIP + rel[1], p.c[2] + rel[2]]; M = mul(R, S);
      }
      const o = apply(R, [pr[0] * sc, pr[1] * sc, pr[2] * sc]);
      put(pools.box, p.slot, M, [st.x + o[0], st.y + o[1], st.z + o[2]], p.s[0] * sc, p.s[1] * sc, p.s[2] * sc);
      if (f < 1.05) tint(pools.box, p.slot, p.hex, 0.55 * clamp01((front - pr[1] * sc) / (0.03 * sc) + 0.2), ICE);
    }
    if (st.cop && st.cop.frost) st.cop.frost(f);
    // the ice shell: two see-through boxes growing up from the feet
    const hgt = Math.max(0.002, H * 1.05 * Math.min(1, f));
    put(pools.shell, st.shells[0], rotY(st.th + st.shellYaw), [st.x, st.y + hgt / 2, st.z], 0.05 * sc, hgt, 0.048 * sc);
    const h2 = Math.max(0.002, Math.min(hgt, H * 0.62));
    put(pools.shell, st.shells[1], mul(rotY(st.th - st.shellYaw * 0.7), rotX(st.lean * 0.6)), [st.x, st.y + h2 / 2 + 0.004, st.z], 0.058 * sc, h2, 0.04 * sc);
  }
  function removeStatue(st) {
    const i = statues.indexOf(st); if (i >= 0) statues.splice(i, 1);
    for (const p of st.parts) give(pools.box, p.slot);
    for (const s of st.shells) give(pools.shell, s);
    st.parts = []; st.shells = [];
  }

  // a statue breaks: chunks of ice (with red inside) fly off along dir (unit-ish, xz) at about speed
  const chunks = [];
  function shatter(st, dir, speed = 0.5) {
    if (!statues.includes(st)) return;
    removeStatue(st);
    if (st.cop) try { st.cop.shatter(); } catch (e) { /* gone already */ }
    const sc = st.sc, H = H_PERSON * sc, n = Math.round(rnd(CHUNKS[0], CHUNKS[1]) * (0.6 + 0.4 * sc));
    const dl = Math.hypot(dir[0], dir[2]) || 1, dx = dir[0] / dl, dz = dir[2] / dl;
    const c = st.colors, pick = (y) => (y < 0.048 * sc ? c.trousers : y < 0.103 * sc ? c.shirt : y < 0.127 * sc ? c.skin : (c.bald ? c.skin : c.hair));
    for (let k = 0; k < n; k++) {
      while (chunks.length >= MAX_CHUNKS) removeChunk(chunks[0]);
      const y = rnd(0.005, H), s = rnd(0.011, 0.02) * sc, sp = speed * rnd(0.4, 1.1);
      const flesh = Math.random() < 0.18;                              // now and then a chunk that's mostly red
      const ch = {
        x: st.x + rnd(-0.012, 0.012), y: st.y + y, z: st.z + rnd(-0.012, 0.012),
        vx: dx * sp + rnd(-0.3, 0.3) * speed, vy: rnd(0.15, 0.7) * Math.min(1.6, 0.5 + speed), vz: dz * sp + rnd(-0.3, 0.3) * speed,
        s: [s * rnd(0.7, 1.3), s * rnd(0.6, 1.2), s * rnd(0.7, 1.3)], R: rotM(...unit([rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)]), rnd(0, 6)),
        w: unit([rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)]), ws: rnd(4, 14), landed: false, t: 0,
        melt: rnd(...MELT_AFTER), meltT: rnd(...MELT_TIME), m: 0,
        outer: take(pools.box, flesh ? RED[1] : pick(y)), inner: take(pools.box, RED[(Math.random() * 3) | 0]),
        off: [0, 0, 0], puddle: -1, pr: 0, done: false, gone: 0,
      };
      if (!flesh) tint(pools.box, ch.outer, pick(y), 0.55, ICE); else tint(pools.box, ch.outer, RED[1], 0.35, ICE);
      const ax = (Math.random() * 3) | 0; ch.off[ax] = (Math.random() < 0.5 ? -1 : 1) * 0.22;   // the red core shows on this side
      chunks.push(ch);
    }
    // ice dust and glitter, the sound of breaking glass
    const w = W();
    if (w && w.spawn) {
      for (let k = 0; k < 14; k++) w.spawn('debris', st.x, st.y + rnd(0.02, H), st.z, { color: k % 3 ? '#e9f8ff' : '#9fdcff', vx: dx * speed * rnd(0.2, 1) + rnd(-0.4, 0.4), vy: rnd(0.2, 0.9), vz: dz * speed * rnd(0.2, 1) + rnd(-0.4, 0.4), g: 3, size: rnd(0.002, 0.005), life: rnd(0.6, 1.4), land: true });
      if (w.startEffects) w.startEffects();
    }
    const core = C();
    if (core && core.smoke) for (let k = 0; k < 4; k++) core.smoke('dust', st.x + rnd(-0.03, 0.03), st.y + rnd(0.02, H), st.z + rnd(-0.03, 0.03), { vx: dx * 0.1 + rnd(-0.08, 0.08), vy: rnd(0.02, 0.1), vz: dz * 0.1 + rnd(-0.08, 0.08), rise: 0.02, size: rnd(0.03, 0.06), grow: 2, life: rnd(0.8, 1.6), alpha: 0.5, color: '#eef9ff' });
    tinkle(st.x, st.z);
  }
  function unit(v) { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
  function removeChunk(ch) {
    const i = chunks.indexOf(ch); if (i >= 0) chunks.splice(i, 1);
    give(pools.box, ch.outer); give(pools.box, ch.inner); give(pools.puddle, ch.puddle);
    ch.outer = ch.inner = ch.puddle = -1;
  }
  function stepChunks(dt) {
    const w = W();
    for (const ch of chunks.slice()) {
      ch.t += dt;
      if (ch.done) {                                                  // only the puddle is left
        ch.gone += dt;
        if (ch.gone > PUDDLE_TIME) {
          const f = 1 - (ch.gone - PUDDLE_TIME) / 3;
          if (f <= 0) { removeChunk(ch); continue; }
          put(pools.puddle, ch.puddle, ch.pR, [ch.x, FLOOR + 0.0012, ch.z], ch.pr * 2 * f, 0.0022, ch.pr * 1.6 * f);
        }
        continue;
      }
      const half = ch.s[1] / 2 * (1 - ch.m * 0.8);
      if (!ch.landed) {
        ch.vy -= 3 * dt;
        ch.R = mul(rotM(ch.w[0], ch.w[1], ch.w[2], ch.ws * dt), ch.R);
        ch.y += ch.vy * dt;
        if (ch.y <= FLOOR + half) {
          ch.y = FLOOR + half;
          if (ch.vy < -0.35) { ch.vy = -ch.vy * 0.3; ch.ws *= 0.6; }      // a little bounce
          else {                                                       // lands flat-ish and slides
            ch.landed = true; ch.vy = 0;
            ch.R = rotY(rnd(0, 6.3)); ch.ws = rnd(-6, 6);
          }
        }
      } else {
        const sp = Math.hypot(ch.vx, ch.vz);
        if (sp > 0) { const k = Math.max(0, sp - SLIDE_FRICTION * dt) / sp; ch.vx *= k; ch.vz *= k; }
        ch.ws *= Math.max(0, 1 - dt * 2);
        if (Math.abs(ch.ws) > 0.01) ch.R = mul(rotY(ch.ws * dt), ch.R);
        ch.y = FLOOR + half;
        if (ch.t > ch.melt) {                                         // melting: sinks and shrinks, a puddle grows
          ch.m = Math.min(1, (ch.t - ch.melt) / ch.meltT);
          if (ch.puddle < 0) { ch.puddle = take(pools.puddle, PUDDLE); ch.pR = rotY(rnd(0, 6.3)); }
          ch.pr = Math.max(ch.s[0], ch.s[2]) * (0.8 + 1.4 * ch.m);
          put(pools.puddle, ch.puddle, ch.pR, [ch.x, FLOOR + 0.0012, ch.z], ch.pr * 2, 0.0022, ch.pr * 1.6);
          if (ch.m >= 1) { give(pools.box, ch.outer); give(pools.box, ch.inner); ch.outer = ch.inner = -1; ch.done = true; continue; }
        }
      }
      if (ch.vx || ch.vz) {
        const nx = ch.x + ch.vx * dt, nz = ch.z + ch.vz * dt;
        if (w && w.blocked && w.blocked(nx, ch.z)) ch.vx *= -0.4; else ch.x = nx;
        if (w && w.blocked && w.blocked(ch.x, nz)) ch.vz *= -0.4; else ch.z = nz;
      }
      const m = 1 - ch.m, sx = ch.s[0] * (0.4 + 0.6 * m), sy = ch.s[1] * (0.2 + 0.8 * m), sz = ch.s[2] * (0.4 + 0.6 * m);
      put(pools.box, ch.outer, ch.R, [ch.x, ch.y, ch.z], sx, sy, sz);
      const io = apply(ch.R, [ch.off[0] * sx, ch.off[1] * sy, ch.off[2] * sz]);
      put(pools.box, ch.inner, ch.R, [ch.x + io[0], ch.y + io[1], ch.z + io[2]], sx * 0.62, sy * 0.62, sz * 0.62);
    }
  }

  // ---------- what makes a statue shatter ----------
  // shots: every walk-mode gun (and the rocket) asks the targets what's on its line
  let registered = false;
  function register() {
    const w = W();
    if (registered || !w || typeof w.addTarget !== 'function') return;
    registered = true;
    w.addTarget({
      hit(o, d, maxT) {
        const a = d.x * d.x + d.z * d.z;
        if (a < 1e-9) return null;
        let best = null;
        for (const st of statues) {
          const R = 0.024 * st.sc, ex = o.x - st.x, ez = o.z - st.z, b = 2 * (ex * d.x + ez * d.z), c = ex * ex + ez * ez - R * R, disc = b * b - 4 * a * c;
          if (disc < 0) continue;
          const t = (-b - Math.sqrt(disc)) / (2 * a), y = o.y + d.y * t;
          if (t > 0 && t < maxT && y >= st.y && y <= st.y + H_PERSON * st.sc * 1.05 && (!best || t < best.t)) best = { t, st };
        }
        return best;
      },
      onHit(h, d, weapon) { shatter(h.st, [d.x, 0, d.z], weapon === 'minigun' ? 0.7 : 0.5); },
    });
  }
  window.addEventListener('sc:blast', (e) => {
    const { x, z, gib = 0, knock = 0 } = e.detail || {};
    const r = Math.max(gib, knock, 0.25);
    for (const st of statues.slice()) {
      const dx = st.x - x, dz = st.z - z, dist = Math.hypot(dx, dz);
      if (dist <= r) shatter(st, [dx || 1e-3, 0, dz], 0.8 + 1.2 * (1 - dist / r));
    }
  });
  window.addEventListener('sc:crush', (e) => {
    const { x0, z0, x1, z1, margin = 0.3 } = e.detail || {};
    for (const st of statues.slice()) {
      const ox = Math.max(x0 - st.x, 0, st.x - x1), oz = Math.max(z0 - st.z, 0, st.z - z1);
      if (Math.hypot(ox, oz) <= margin) shatter(st, [st.x - (x0 + x1) / 2 || 1e-3, 0, st.z - (z0 + z1) / 2], 0.4);
    }
  });
  // you, walking into one; cars driving into one
  let lastPl = null;
  function bumps(dt) {
    const w = W();
    if (!statues.length || !w) { lastPl = null; return; }
    if (w.walking && !w.driving) {
      const pl = w.player;
      if (lastPl && dt > 0) {
        const vx = (pl.x - lastPl.x) / dt, vz = (pl.z - lastPl.z) / dt, sp = Math.hypot(vx, vz);
        if (sp > 0.1) for (const st of statues.slice()) if (Math.hypot(st.x - pl.x, st.z - pl.z) < BUMP_R && (st.x - pl.x) * vx + (st.z - pl.z) * vz > 0) shatter(st, [vx, 0, vz], Math.min(1, sp * 0.5));
      }
      lastPl = { x: pl.x, z: pl.z };
    } else lastPl = null;
    const movers = [];
    const traffic = w.trafficCars ? w.trafficCars() || [] : [];
    for (const t of traffic) if (t && !t.scTaken && t.speed > 0.1) movers.push({ x: t.x, z: t.z, vx: Math.cos(t.heading) * t.speed, vz: Math.sin(t.heading) * t.speed });
    const dr = window.scDrive && window.scDrive.driving && window.scDrive.car;
    if (dr && Math.abs(dr.v) > 0.1) movers.push({ x: dr.x, z: dr.z, vx: Math.cos(dr.h) * dr.v, vz: Math.sin(dr.h) * dr.v });
    for (const car of iceCars) { const sp = Math.hypot(car.vx, car.vz); if (sp > 0.1) movers.push({ x: car.x, z: car.z, vx: car.vx, vz: car.vz }); }
    for (const m of movers) for (const st of statues.slice()) {
      if (Math.abs(st.x - m.x) > CAR_HIT_R || Math.abs(st.z - m.z) > CAR_HIT_R || Math.hypot(st.x - m.x, st.z - m.z) > CAR_HIT_R) continue;
      shatter(st, [m.vx, 0, m.vz], Math.min(1.6, 0.4 + Math.hypot(m.vx, m.vz) * 0.6));
      if (w.sound) w.sound('hit');
    }
  }

  // ---------- iced cars ----------
  const iceCars = [];
  const bumped = new WeakSet();
  function iceCar(t, index) {
    const w = W(), res = RES();
    if (t.scTaken || t.scBurst || t.scFlat || (w.carBurning && w.carBurning(t))) return;
    const proxy = w.carObjects().get(index);
    if (!proxy) return;
    const kind = proxy.userData && proxy.userData.car && proxy.userData.car.kind;
    if (kind === 'police' && t.parked === Infinity) return;          // a police car the cops are using
    let batch = null;
    w.scene.traverse((o) => { if (!batch && o.isInstancedMesh && Array.isArray(o.userData.cars) && o.userData.cars.includes(index)) batch = o; });
    if (!batch) return;
    while (iceCars.length >= MAX_ICE_CARS) removeIceCar(iceCars[0]);
    proxy.updateWorldMatrix(true, false);
    const e = proxy.matrixWorld.elements;
    // our own copy with an icy tint
    const tintMat = (m) => { const q = m.clone(); if (q.color) q.color.set('#b2dcf6'); if (q.emissive) q.emissive.set('#16303f'); return q; };
    const mats = Array.isArray(batch.material) ? batch.material.map(tintMat) : tintMat(batch.material);
    const mesh = new K.Mesh(batch.geometry, mats);
    mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.rotation.order = 'YXZ';
    scene.add(mesh);
    proxy.scale.setScalar(0.0001);
    const moving = t.parked === Infinity || t.parked > 0 ? 0 : Math.max(0, t.speed || 0);
    const car = { mesh, x: e[12], y: e[13], z: e[14], h: t.heading, vx: Math.cos(t.heading) * moving, vz: Math.sin(t.heading) * moving,
      spin: moving > 0.2 ? rnd(-1, 1) * CAR_SPIN : 0, t: 0, mats: [].concat(mats), shell: take(pools.shell, SHELL), src: t, crashAt: 0, water: -1 };
    // the driver freezes with it (not in a car nobody's in)
    if (!t.scAbandoned) window.dispatchEvent(new CustomEvent('sc:kill', { detail: { x: car.x, z: car.z, cause: 'frozen', who: 'driver' } }));
    t.scTaken = true; t.scAbandoned = true;
    // the traffic car itself leaves the road
    Object.assign(t, { from: '100000,100000', to: '100000,100001', s: 0, lane: 1, prev: undefined, next: undefined, route: undefined, dest: undefined, side: undefined, parked: Infinity, speed: 0, passing: false, x: 100000, z: 100000 });
    iceCars.push(car);
    placeCar(car);
    crackle();
    if (res && res.alarm) res.alarm(car.x, car.z, PANIC_RADIUS, PANIC_SECONDS);
  }
  // the car's heading h is the traffic's (forward = (cos h, sin h)); its mesh is turned by −h
  function placeCar(car) {
    car.mesh.position.set(car.x, car.y, car.z); car.mesh.rotation.set(0, -car.h, 0);
    const melt = clamp01((car.t - ICE_CAR_TIME) / 6), f = clamp01(car.t / 0.5) * (1 - melt);
    if (car.shell >= 0) put(pools.shell, car.shell, rotY(-car.h), [car.x, FLOOR + 0.06 * Math.max(0.05, f), car.z], 0.26 * Math.max(0.05, f), 0.125 * Math.max(0.05, f), 0.14 * Math.max(0.05, f));
    if (melt > 0) {
      for (const m of car.mats) { if (m.color) m.color.set('#b2dcf6').lerp(colorOf('#ffffff'), melt); if (m.emissive) m.emissive.set('#16303f').lerp(colorOf('#000000'), melt); }
      if (car.water < 0) car.water = take(pools.puddle, WATER);
      put(pools.puddle, car.water, rotY(-car.h), [car.x, FLOOR + 0.001, car.z], 0.3 * melt, 0.002, 0.2 * melt);
    }
    if (melt >= 1 && car.shell >= 0) { give(pools.shell, car.shell); car.shell = -1; }
  }
  function removeIceCar(car) {
    const i = iceCars.indexOf(car); if (i >= 0) iceCars.splice(i, 1);
    car.mesh.removeFromParent();
    give(pools.shell, car.shell); give(pools.puddle, car.water);
  }
  function crash(car, other, w) {
    const now = performance.now();
    if (now - car.crashAt < 300) return;
    car.crashAt = now;
    const sp = Math.hypot(car.vx, car.vz);
    if (w && w.sound) w.sound(sp > 0.5 ? 'crack' : 'thud');
    if (sp > 0.3) crunch();
    if (w && w.spawn) {
      for (let k = 0; k < 10; k++) w.spawn('debris', car.x + Math.cos(car.h) * 0.11, 0.07, car.z + Math.sin(car.h) * 0.11, { color: k % 2 ? '#e9f8ff' : '#9fdcff', vx: rnd(-0.5, 0.5), vy: rnd(0.2, 0.8), vz: rnd(-0.5, 0.5), g: 3, size: rnd(0.003, 0.007), life: rnd(0.8, 1.6), land: true });
      if (w.startEffects) w.startEffects();
    }
    if (other) { other.vx = (other.vx || 0) + car.vx * 0.5; other.vz = (other.vz || 0) + car.vz * 0.5; }
    car.vx *= 0.1; car.vz *= 0.1; car.spin = rnd(-1.5, 1.5) * Math.min(1, sp);
  }
  function stepCars(dt) {
    const w = W(), res = RES();
    if (!w) return;
    const traffic = w.trafficCars ? w.trafficCars() || [] : [];
    const parked = w.parkedCars ? w.parkedCars() : [];
    for (const car of iceCars) {
      car.t += dt;
      let sp = Math.hypot(car.vx, car.vz);
      if (sp > 0) {
        const k = Math.max(0, sp - CAR_FRICTION * dt) / sp; car.vx *= k; car.vz *= k;
        car.h += car.spin * dt * Math.min(1, sp / 0.5);
        car.spin *= Math.max(0, 1 - dt * 0.4);
        sp *= k;
      }
      // traffic driving into it stops a moment (once per car), and is pushed off it
      for (const o of traffic) {
        if (!o || o.scTaken || Math.abs(o.x - car.x) > 0.2 || Math.abs(o.z - car.z) > 0.2) continue;
        if (Math.hypot(o.x - car.x, o.z - car.z) < 0.19 && !bumped.has(o) && o.parked !== Infinity) { bumped.add(o); o.parked = Math.max(o.parked || 0, 3); o.speed = 0; }
      }
      if (sp < 1e-3) { placeCar(car); continue; }
      const nx = car.x + car.vx * dt, nz = car.z + car.vz * dt, fx = car.vx / sp, fz = car.vz / sp;
      const nose = [nx + fx * 0.11, nz + fz * 0.11];
      let hit = false;
      if (w.blocked && w.blocked(nose[0], nose[1])) { hit = true; crash(car, null, w); car.vx = -fx * sp * 0.08; car.vz = -fz * sp * 0.08; }
      // whatever is ahead: traffic, parked cars, other iced cars, you
      if (!hit) for (const o of traffic) {
        if (!o || o.scTaken || Math.abs(o.x - nx) > 0.25 || Math.abs(o.z - nz) > 0.25) continue;
        const dx = o.x - nx, dz = o.z - nz;
        if (Math.hypot(dx, dz) < 0.2 && dx * fx + dz * fz > 0) {
          hit = true; crash(car, null, w);
          if (o.parked !== Infinity) { o.parked = Math.max(o.parked || 0, 4); o.speed = 0; }
          break;
        }
      }
      if (!hit) for (const o of parked) {
        const dx = o.x - nx, dz = o.z - nz;
        if (Math.abs(dx) < 0.25 && Math.abs(dz) < 0.25 && Math.hypot(dx, dz) < 0.2 && dx * fx + dz * fz > 0) { hit = true; crash(car, null, w); break; }
      }
      if (!hit) for (const o of iceCars) {
        if (o === car) continue;
        const dx = o.x - nx, dz = o.z - nz;
        if (Math.hypot(dx, dz) < 0.2 && dx * fx + dz * fz > 0) { hit = true; crash(car, o, w); break; }
      }
      if (!hit && w.walking && w.player) {
        const pl = w.player, dx = pl.x - nx, dz = pl.z - nz;
        if (Math.hypot(dx, dz) < 0.13 && dx * fx + dz * fz > 0) { hit = true; car.vx = car.vz = 0; if (w.sound) w.sound('thud'); }
      }
      if (!hit) { car.x = nx; car.z = nz; }
      // people in the way go over
      if (sp > 0.25 && res && res.people && res.knockDown) for (const q of res.people) {
        if (!q || q.state !== 'walk' || Math.abs(q.x - car.x) > 0.1 || Math.abs(q.z - car.z) > 0.1) continue;
        if (Math.hypot(q.x - car.x, q.z - car.z) < 0.085 && res.knockDown(q, { x: fx, y: 0, z: fz }, 'car') && w.sound) w.sound('hit');
      }
      placeCar(car);
    }
  }

  // ---------- drawing the beam and the flakes ----------
  function drawBeam(now) {
    const on = beamFrom && now < beamUntil && W() && W().walking && W().weapon === 'cryo';
    beamCore.visible = beamGlow.visible = !!on;
    if (!on) return;
    const a = beamFrom, b = beamTo, d = [b.x - a.x, b.y - a.y, b.z - a.z], L = Math.hypot(...d) || 1e-6;
    const B = alongBasis(d.map((x) => x / L));
    const fl = 1 + 0.25 * Math.sin(now * 0.05) + rnd(-0.15, 0.15);
    for (const [m, r] of [[beamCore, 0.0035 * fl], [beamGlow, 0.011 * (2 - fl * 0.6)]]) {
      writeM(m.matrix.elements, 0, B, [a.x, a.y, a.z], r, r, L);
      m.matrixWorldNeedsUpdate = true;
    }
  }
  function stepFlakes(dt) {
    if (!flakeUsed) return;
    const m = flakes.instanceMatrix.array;
    let hi = 0;
    for (let i = 0; i < flakeUsed; i++) {
      const b = i * 9, e = i * 16;
      if (!(flakeData[b + 6] < flakeData[b + 7])) { if (m[e + 15] !== 0) m.fill(0, e, e + 16); continue; }
      hi = i + 1;
      const f = (flakeData[b + 6] += dt) / flakeData[b + 7];
      flakeData[b + 3] *= 1 - dt * 2; flakeData[b + 5] *= 1 - dt * 2; flakeData[b + 4] -= 0.15 * dt;
      flakeData[b] += flakeData[b + 3] * dt; flakeData[b + 1] = Math.max(FLOOR + 0.003, flakeData[b + 1] + flakeData[b + 4] * dt); flakeData[b + 2] += flakeData[b + 5] * dt;
      const s = flakeData[b + 8] * (f < 0.2 ? f * 5 : 1 - (f - 0.2) / 0.8);
      m[e] = s; m[e + 1] = 0; m[e + 2] = 0; m[e + 3] = 0; m[e + 4] = 0; m[e + 5] = s; m[e + 6] = 0; m[e + 7] = 0;
      m[e + 8] = 0; m[e + 9] = 0; m[e + 10] = s; m[e + 11] = 0; m[e + 12] = flakeData[b]; m[e + 13] = flakeData[b + 1]; m[e + 14] = flakeData[b + 2]; m[e + 15] = 1;
    }
    if (!hi) { flakeUsed = 0; flakeNext = 0; }
    flakes.count = hi;
    flakes.instanceMatrix.needsUpdate = true;
  }

  function step(dt) {
    dt = Math.min(dt || 0, 0.05);
    if (!ready) return;
    const now = performance.now();
    for (const st of statues.slice()) {
      if (st.cop && st.cop.gone) { removeStatue(st); continue; }   // the officers were sent home (walk mode stopped)
      if (st.frost < 1.05) { st.t += dt; st.frost = Math.min(1.05, st.t / FROST_TIME); drawStatue(st); }
    }
    try { bumps(dt); } catch (e) { warnOnce('[cryo] bumps', e); }
    try { stepCars(dt); } catch (e) { warnOnce('[cryo] cars', e); }
    stepChunks(dt);
    stepFlakes(dt);
    drawBeam(now);
    flush();
  }
  const warned = new Set();
  function warnOnce(tag, e) { const k = tag + (e && e.message); if (warned.has(k)) return; warned.add(k); console.warn(tag, e); }

  // ---------- sounds (through the core's output: follows the sound button) ----------
  function audio() { const c = C(); return c && c.audio && c.out ? c : null; }
  let noiseBuf = null;
  function noise(a) {
    if (!noiseBuf || noiseBuf.sampleRate !== a.sampleRate) {
      noiseBuf = a.createBuffer(1, a.sampleRate, a.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const s = a.createBufferSource(); s.buffer = noiseBuf; return s;
  }
  function play(fn) { const c = audio(); if (!c) return; try { const a = c.audio(); fn(a, a.currentTime, c.out(a)); } catch (e) { /* no sound */ } }
  function env(a, t, peak, len) { const g = a.createGain(); g.gain.setValueAtTime(peak, t); g.gain.exponentialRampToValueAtTime(0.0001, t + len); return g; }
  // the beam: hissing noise and two detuned sines that wobble, faded in and out with the button
  let humSnd = null, humTimer = 0;
  function hum() {
    const c = audio(); if (!c) return;
    try {
      if (!humSnd) {
        const a = c.audio(), gain = a.createGain(); gain.gain.value = 0.0001; gain.connect(c.out(a));
        const n = noise(a); n.loop = true;
        const hp = a.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 5200; hp.Q.value = 0.9;
        const ng = a.createGain(); ng.gain.value = 0.35;
        n.connect(hp); hp.connect(ng); ng.connect(gain); n.start();
        const lfo = a.createOscillator(), lg = a.createGain(); lfo.frequency.value = 7; lg.gain.value = 12; lfo.connect(lg);
        for (const f0 of [880, 1323]) {
          const o = a.createOscillator(), og = a.createGain(); o.type = 'sine'; o.frequency.value = f0; og.gain.value = 0.12;
          lg.connect(o.frequency); o.connect(og); og.connect(gain); o.start();
        }
        lfo.start();
        humSnd = { a, gain };
      }
      humSnd.gain.gain.setTargetAtTime(VOLUME, humSnd.a.currentTime, 0.05);
      clearTimeout(humTimer);
      humTimer = setTimeout(() => { if (humSnd) humSnd.gain.gain.setTargetAtTime(0.0001, humSnd.a.currentTime, 0.08); }, INTERVAL * 1000 * 2.5);
    } catch (e) { /* no sound */ }
  }
  let lastCrackle = 0;
  function crackle() {   // freezing: ice crackling over a body
    const now = performance.now(); if (now - lastCrackle < 60) return; lastCrackle = now;
    play((a, t, out) => {
      for (let k = 0; k < 7; k++) {
        const s = t + k * rnd(0.03, 0.07), n = noise(a), f = a.createBiquadFilter(), g = env(a, s, VOLUME * rnd(0.4, 0.9), 0.04);
        f.type = 'highpass'; f.frequency.value = rnd(2500, 5000); n.connect(f); f.connect(g); g.connect(out); n.start(s); n.stop(s + 0.05);
      }
    });
  }
  let lastTinkle = 0;
  function tinkle(x, z) {   // a statue shatters: breaking glass and little bells of ice
    const now = performance.now(); if (now - lastTinkle < 40) return; lastTinkle = now;
    const w = W(); if (w && w.sound) w.sound('glass');
    play((a, t, out) => {
      const n = noise(a), f = a.createBiquadFilter(), g = env(a, t, VOLUME * 1.1, 0.35);
      f.type = 'highpass'; f.frequency.value = 1800; n.connect(f); f.connect(g); g.connect(out); n.start(t); n.stop(t + 0.36);
      for (let k = 0; k < 6; k++) {
        const s = t + rnd(0, 0.4), o = a.createOscillator(), og = env(a, s, VOLUME * 0.25, rnd(0.15, 0.4));
        o.type = 'triangle'; o.frequency.value = rnd(2200, 5200); o.connect(og); og.connect(out); o.start(s); o.stop(s + 0.45);
      }
    });
  }
  function crunch() {   // an iced car hits something
    play((a, t, out) => {
      const n = noise(a), f = a.createBiquadFilter(), g = env(a, t, VOLUME * 1.2, 0.3);
      f.type = 'lowpass'; f.frequency.setValueAtTime(2500, t); f.frequency.exponentialRampToValueAtTime(300, t + 0.3);
      n.connect(f); f.connect(g); g.connect(out); n.start(t); n.stop(t + 0.31);
    });
  }

  // test hooks (by hand in the console, headless runs): fire(o, d) one shot from o along d (unit);
  // freezeAt(x, z) freezes the person nearest to (x, z); shatter(i, dx, dz) breaks statue i;
  // statues / chunks / cars: what's out there
  window.scCryo = {
    fire(o, d) { shoot(o, d, null); },
    freezeAt(x, z) {
      if (!ensure()) return null;
      const res = RES(); if (!res || !res.people) return null;
      let best = null, bd = Infinity;
      for (const q of res.people) { if (!q || q.state === 'inside' || q.state === 'gone' || q.state === 'down') continue; const d = Math.hypot(q.x - x, q.z - z); if (d < bd) { bd = d; best = q; } }
      const info = best && res.skin(best, 'frozen');
      return info ? statues.indexOf(addStatue({ info })) : null;
    },
    shatter(i = 0, dx = 1, dz = 0, speed = 0.5) { if (statues[i]) { shatter(statues[i], [dx, 0, dz], speed); return true; } return false; },
    get statues() { return statues.map((s) => ({ x: +s.x.toFixed(3), z: +s.z.toFixed(3), cop: !!s.cop, frost: +Math.min(1, s.frost).toFixed(2) })); },
    get chunks() { return { n: chunks.length, landed: chunks.filter((c) => c.landed).length, melting: chunks.filter((c) => c.m > 0).length, puddles: chunks.filter((c) => c.puddle >= 0).length }; },
    get cars() { return iceCars.map((c) => ({ x: +c.x.toFixed(3), z: +c.z.toFixed(3), speed: +Math.hypot(c.vx, c.vz).toFixed(3) })); },
  };
  // compiled at load, not at the first use (core 1.16): ice, shells, puddles, the beam, flakes
  ((fn) => (window.scCore ? fn(window.scCore) : (window.scCoreWaiting = window.scCoreWaiting || []).push(fn)))((c) => c.warm && c.warm(() => (ensure() ? [] : null)));
})();
