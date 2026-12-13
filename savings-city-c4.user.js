// ==UserScript==
// @name         Savings City – C4 (walk mode)
// @namespace    savings-city-tweaks
// @version      1.0
// @description  Adds bricks of C4 to walk mode: click to stick a brick on a wall, the street or a roof – point at a brick and click to stack the next one onto that face, like building blocks. Right-click sets off every stack; the bigger the stack, the bigger the fireball, the crater and the number of hits on the building.
// @match        https://your-savings-city-host.example/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * Needs the walk-mode script (1.59 or newer: right-click `alt`, `quiet`, `label` for plugin
 * weapons), the core and residents. The fireball is the rocket launcher's (window.scRockets.bang);
 * without it there are only sparks. Buildings break through the damage bus (scCore.damage, kind
 * 'blast', with `hits`), so the buildings script decides craters and collapse.
 *
 * - Bricks sit on a grid per stack: a stack has an origin on the surface you clicked and three
 *   axes (ay = the surface's normal, ax = along the surface, az = the third). Pointing at a brick
 *   puts the next one on the face you point at (cell + that face's normal), Minecraft-style. A
 *   see-through box shows where the next brick goes.
 * - Right-click: a beep from the detonator in your hand, then every stack goes off, the nearest
 *   first, a few frames apart (so one frame doesn't carry all of it). A stack of n bricks scales
 *   with ∛n: crater radius, reach for people, trees and cars, the fireball; the hits on the
 *   building grow with n (HITS_PER_BRICK; buildings come down at 7 hits).
 * - A blast close to a stack (a rocket, an exploding car) sets it off too; so does a bullet.
 * - A stack on a building that comes down falls to the ground.
 * - Test hooks: window.scC4 = { aim(o, d), place(o, d), stacks(), detonate(), clear() }.
 */
(function () {
  'use strict';

  // ---- settings (tiles; 1 tile ≈ 20 m; a resident is ~0.12 tall) ----
  const KEY = 'Digit6';            // only if walk mode's WEAPON_SLOTS doesn't list this weapon
  const INTERVAL = 0.16;           // seconds between two bricks
  const REACH = 0.4;               // tiles (≈ 8 m): how far away you can stick a brick
  const MAX_BRICKS = 150;          // bricks in the city at once (all stacks together)
  const CELL = [0.03, 0.015, 0.021];   // a brick's cell: along the surface (ax), out of it (ay), the third axis (az) – chunky, so you see it
  const GAP = 0.94;                // a brick fills this share of its cell (the seams show)
  const GROUND = 0.038;            // the street's height
  const SINK = 0.02;               // a wall or the street up to this far in front of a brick doesn't hide it (stacking still works)
  const DETONATE_DELAY = 0.35;     // seconds from the right click (beep) to the first bang…
  const STAGGER = 0.09;            // …and between two stacks
  // one brick; bigger stacks × ∛bricks
  const HOLE_RADIUS = 0.1;         // crater radius in a building (a rocket: 0.16)…
  const HOLE_MAX = 0.6;            // …at most
  const HITS_PER_BRICK = 1 / 3;    // hits on the building per brick (rounded, at least 1; it comes down at 7: 21 bricks)
  const GIB_RADIUS = 0.11;         // residents this close are blown apart
  const KNOCK_RADIUS = 0.4;        // …this close they're knocked down
  const PANIC_RADIUS = 2.5;        // …this close (+ ∛bricks) they run
  const PROP_RADIUS = 0.3;         // trees and lamps this close fall over
  const CAR_RADIUS = 0.22;         // traffic cars this close explode, twice as far they take two hits
  const CHAIN_RADIUS = 0.15;       // another blast this close (or its gib radius × 1.2) sets a stack off
  const FIREBALL = 0.55;           // the rocket launcher's fireball: scale for one brick (+ 0.35 × ∛bricks)
  const PUTTY = '#d9d2b8', BAND = '#4f5b33', LABEL = '#efe9d2', INK = '#1d1d1d', DET = '#25281f', LED = '#ff2a1a';
  // --------------------------------------------

  const rnd = (a, b) => a + Math.random() * (b - a);
  const W = () => window.scWalk;
  const C = () => window.scCore;
  let K = null, scene = null;
  const stacks = [];
  let total = 0, clock = 0, nextId = 1;
  const timers = [];
  const later = (s, fn) => timers.push({ at: clock + s, fn });
  // the hand: the brick you hold disappears when you stick it, the detonator's button goes down
  const hand = { brick: null, button: null, placedAt: -9, pressedAt: -9 };

  // ---------- the weapon ----------
  const def = {
    id: 'c4', name: 'C4', key: KEY, interval: INTERVAL, kick: 0.15, quiet: true,
    at: [0.13, -0.14, -0.3], aim: 1.2, roll: -0.05, muzzle: [0, 0.03, -0.04],
    build({ builder, mesh, colors }) {
      const { SKIN, SLEEVE } = colors;
      const b = builder();
      b.box(0.002, -0.048, 0.01, 0.05, 0.045, 0.06, SKIN, -0.2);              // right hand under the brick
      b.box(0.008, -0.1, 0.09, 0.06, 0.065, 0.16, SLEEVE, 0.45);              // sleeve
      // left hand: the detonator (a clacker with a little antenna and a red button)
      b.box(-0.2, -0.03, -0.02, 0.034, 0.064, 0.022, DET, 0.15);
      b.box(-0.2, 0.012, -0.026, 0.026, 0.012, 0.016, '#3a3e33', 0.15);
      b.box(-0.21, 0.035, -0.03, 0.004, 0.05, 0.004, '#111111', 0.15);       // antenna
      b.box(-0.21, 0.062, -0.034, 0.008, 0.008, 0.008, LED, 0.15);
      b.box(-0.198, -0.075, -0.004, 0.046, 0.05, 0.046, SKIN, 0.15);          // left hand round it
      b.box(-0.2, -0.13, 0.07, 0.06, 0.065, 0.16, SLEEVE, 0.6);
      const root = mesh(b);
      const br = builder();                                                   // the brick in your hand
      br.box(0, 0, -0.02, 0.064, 0.03, 0.044, PUTTY);
      for (const sx of [-1, 1]) br.box(sx * 0.018, 0, -0.02, 0.008, 0.032, 0.046, BAND);
      br.box(0, 0.0155, -0.02, 0.022, 0.001, 0.026, LABEL);
      br.box(0, 0.016, -0.02, 0.018, 0.001, 0.005, INK);
      br.box(0.006, 0.022, -0.03, 0.006, 0.012, 0.006, '#b8b8b8');           // blasting cap…
      br.box(0.012, 0.03, -0.022, 0.016, 0.002, 0.002, '#c0201a');           // …and its wires
      br.box(0.012, 0.027, -0.018, 0.016, 0.002, 0.002, '#2050c0');
      hand.brick = mesh(br);
      root.add(hand.brick);
      const bt = builder();
      bt.box(-0.2, 0.021, -0.026, 0.012, 0.006, 0.012, '#d0261c', 0.15);     // the button
      hand.button = mesh(bt);
      root.add(hand.button);
      return { root, flash: mesh(builder()) };                                // no muzzle flash
    },
    fire({ o, d }) { place(o, d); },
    alt() { detonateAll(); },
    label: () => (total ? String(total) : ''),
  };
  (window.scWalkWeapons = window.scWalkWeapons || []).push(def);

  // ---------- setup ----------
  let brickMat = null, ledMat = null, ghost = null;
  function ensure() {
    if (scene) return true;
    const c = C();
    K = c && c.classes && c.classes();
    if (!K || !K.Mesh || !K.Geometry || !K.Attr || !K.Color || !c.scene) return false;
    scene = c.scene;
    brickMat = new (K.Lambert || K.Basic)({ vertexColors: true });
    brickMat.defines = { ...(brickMat.defines || {}), SNOW_COVER: '-0.50' };   // no snow on our bricks in winter
    ledMat = new K.Basic({ color: LED });
    // the ghost: where the next brick goes
    const g = new K.Geometry();
    g.setAttribute('position', new K.Attr(new Float32Array(boxTris()), 3));
    ghost = new K.Mesh(g, new K.Basic({ color: '#fff2a0', transparent: true, opacity: 0.35, depthWrite: false }));
    ghost.matrixAutoUpdate = false; ghost.frustumCulled = false; ghost.visible = false; ghost.name = 'sc-c4-ghost';
    scene.add(ghost);
    return true;
  }
  function boxTris() {   // a unit cube round the origin, as triangles
    const P = [];
    const q = (a, b, c, d) => { for (const v of [a, b, c, a, c, d]) P.push(v[0] * 0.5, v[1] * 0.5, v[2] * 0.5); };
    q([-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]); q([1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]);
    q([1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]); q([-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]);
    q([-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]); q([-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]);
    return P;
  }

  // ---------- vectors ----------
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const key = (c) => c.join(',');
  // a cell's centre in the world
  function centre(st, c) {
    const f = [c[0] * CELL[0], (c[1] + 0.5) * CELL[1], c[2] * CELL[2]];
    return [st.o[0] + st.ax[0] * f[0] + st.ay[0] * f[1] + st.az[0] * f[2],
      st.o[1] + st.ax[1] * f[0] + st.ay[1] * f[1] + st.az[1] * f[2] + st.lift,
      st.o[2] + st.ax[2] * f[0] + st.ay[2] * f[1] + st.az[2] * f[2]];
  }

  // ---------- what you point at ----------
  // The nearest brick along the ray: { t, st, cell, face } (face: the step to the cell in front of that face)
  function rayBricks(o, d, maxT) {
    let best = null;
    const O = [o.x, o.y, o.z], D = [d.x, d.y, d.z];
    for (const st of stacks) {
      const ld = [dot(D, st.ax), dot(D, st.ay), dot(D, st.az)];
      for (const cell of st.cells.values()) {
        const ctr = centre(st, cell), rel = [O[0] - ctr[0], O[1] - ctr[1], O[2] - ctr[2]];
        const lo = [dot(rel, st.ax), dot(rel, st.ay), dot(rel, st.az)];
        let t0 = -Infinity, t1 = Infinity, axis = -1;
        for (let k = 0; k < 3; k++) {
          const h = CELL[k] / 2;
          if (Math.abs(ld[k]) < 1e-9) { if (Math.abs(lo[k]) > h) { t0 = Infinity; break; } continue; }
          let a = (-h - lo[k]) / ld[k], b = (h - lo[k]) / ld[k];
          if (a > b) [a, b] = [b, a];
          if (a > t0) { t0 = a; axis = k; }
          if (b < t1) t1 = b;
        }
        if (t0 > t1 || t1 < 0 || t0 < 0 || axis < 0 || t0 >= (best ? best.t : maxT)) continue;
        const face = [0, 0, 0]; face[axis] = ld[axis] > 0 ? -1 : 1;
        best = { t: t0, st, cell, face };
      }
    }
    return best;
  }
  // Where a click would put the next brick: on a brick (that face), a wall or roof, or the street.
  // → { st, cell } (a stack that exists) or { o, n } (a new stack on that surface) or null
  function aim(o, d) {
    const w = W();
    if (!w) return null;
    const b = rayBricks(o, d, REACH);
    let surf = null, maxT = REACH;
    const wall = w.rayBuildings(o, d, maxT);
    if (wall && wall.t < maxT) { surf = { t: wall.t, n: wall.n ? [wall.n.x, wall.n.y, wall.n.z] : [-d.x, 0, -d.z] }; maxT = wall.t; }
    if (d.y < -1e-6) { const t = (o.y - GROUND) / -d.y; if (t > 0 && t < maxT) { surf = { t, n: [0, 1, 0] }; maxT = t; } }
    // a brick wins over a surface just in front of it (a brick half sunk into a facade that sticks out)
    const onBrick = b && (!surf || surf.t > b.t - SINK);
    const car = w.hitCar ? w.hitCar(o, d, onBrick ? b.t : maxT) : null;
    if (car) return null;                                                    // not on cars: they drive off
    if (!onBrick && surf) {
      let n = norm(surf.n);
      if (dot(n, [d.x, d.y, d.z]) > 0) n = [-n[0], -n[1], -n[2]];          // facing you
      return { o: [o.x + d.x * surf.t, o.y + d.y * surf.t, o.z + d.z * surf.t], n };
    }
    if (b) {
      const cell = [b.cell[0] + b.face[0], b.cell[1] + b.face[1], b.cell[2] + b.face[2]];
      return b.st.cells.has(key(cell)) ? null : { st: b.st, cell };
    }
    return null;
  }
  // a new stack's axes: ay = the surface's normal, ax = your right (on a floor) or along the wall
  function frame(n, yaw) {
    const ay = n;
    let ax;
    if (Math.abs(n[1]) > 0.7) { const r = [Math.cos(yaw), 0, -Math.sin(yaw)]; const k = dot(r, ay); ax = norm([r[0] - ay[0] * k, r[1] - ay[1] * k, r[2] - ay[2] * k]); }
    else ax = norm(cross([0, 1, 0], ay));
    return { ax, ay, az: cross(ax, ay) };
  }

  // ---------- sticking a brick ----------
  function place(o, d) {
    if (!ensure()) return null;
    const w = W();
    if (total >= MAX_BRICKS) { if (w) w.note('Geen C4 meer (' + MAX_BRICKS + ' blokken)'); return null; }
    const a = aim(o, d);
    if (!a) { if (w) w.note('Te ver weg'); return null; }
    let st = a.st, cell = a.cell;
    if (!st) {
      const yaw = w ? w.player.yaw : 0, f = frame(a.n, yaw);
      st = { id: nextId++, o: a.o, ...f, cells: new Map(), mesh: null, led: null, last: null, lift: 0, vy: 0, falling: false, bd: null };
      const B = window.scBuildings;
      if (B && B.at && (Math.abs(a.n[1]) < 0.99 || a.o[1] > GROUND + 0.01)) { const bd = B.at({ x: a.o[0], y: a.o[1], z: a.o[2] }, 0.04); st.bd = bd ? bd.id : null; }
      stacks.push(st);
      cell = [0, 0, 0];
    }
    st.cells.set(key(cell), cell);
    st.last = cell;
    total++;
    rebuild(st);
    hand.placedAt = clock;
    if (w) { w.sound('thud'); w.hud(); }
    return { stack: st.id, bricks: st.cells.size, cell };
  }
  // the stack's mesh: every brick (putty block, two olive bands, a label), baked in world coordinates;
  // the newest brick carries the detonator with the blinking light
  function rebuild(st) {
    const P = [], N = [], Cl = [], col = new K.Color();
    const box = (ctr, off, size, hex) => {
      col.set(hex);
      const c = [ctr[0] + st.ax[0] * off[0] + st.ay[0] * off[1] + st.az[0] * off[2],
        ctr[1] + st.ax[1] * off[0] + st.ay[1] * off[1] + st.az[1] * off[2],
        ctr[2] + st.ax[2] * off[0] + st.ay[2] * off[1] + st.az[2] * off[2]];
      const A = [st.ax, st.ay, st.az], h = [size[0] / 2, size[1] / 2, size[2] / 2];
      const pt = (s0, s1, s2) => [0, 1, 2].map((i) => c[i] + A[0][i] * s0 * h[0] + A[1][i] * s1 * h[1] + A[2][i] * s2 * h[2]);
      const quad = (a, b, e, f, n) => { for (const v of [a, b, e, a, e, f]) { P.push(...v); N.push(...n); Cl.push(col.r, col.g, col.b); } };
      const neg = (v) => [-v[0], -v[1], -v[2]];
      quad(pt(-1, -1, 1), pt(1, -1, 1), pt(1, 1, 1), pt(-1, 1, 1), st.az); quad(pt(1, -1, -1), pt(-1, -1, -1), pt(-1, 1, -1), pt(1, 1, -1), neg(st.az));
      quad(pt(1, -1, 1), pt(1, -1, -1), pt(1, 1, -1), pt(1, 1, 1), st.ax); quad(pt(-1, -1, -1), pt(-1, -1, 1), pt(-1, 1, 1), pt(-1, 1, -1), neg(st.ax));
      quad(pt(-1, 1, 1), pt(1, 1, 1), pt(1, 1, -1), pt(-1, 1, -1), st.ay); quad(pt(-1, -1, -1), pt(1, -1, -1), pt(1, -1, 1), pt(-1, -1, 1), neg(st.ay));
    };
    const bw = CELL[0] * GAP, bh = CELL[1] * GAP, bd = CELL[2] * GAP;
    for (const cell of st.cells.values()) {
      const ctr = centre(st, cell);
      ctr[1] -= st.lift;                                                     // baked without the drop (mesh.position carries it)
      box(ctr, [0, 0, 0], [bw, bh, bd], PUTTY);
      for (const sx of [-1, 1]) box(ctr, [sx * bw * 0.28, 0, 0], [bw * 0.12, bh * 1.05, bd * 1.05], BAND);
      box(ctr, [0, bh / 2 + 0.0003, 0], [bw * 0.38, 0.0006, bd * 0.6], LABEL);
      box(ctr, [0, bh / 2 + 0.0006, 0], [bw * 0.3, 0.0006, bd * 0.12], INK);
    }
    let ledAt = null;
    if (st.last) {                                                           // the detonator on the newest brick
      const ctr = centre(st, st.last); ctr[1] -= st.lift;
      box(ctr, [bw * 0.1, bh / 2 + 0.003, 0], [0.009, 0.006, 0.008], DET);
      box(ctr, [-bw * 0.12, bh / 2 + 0.0015, bd * 0.15], [0.012, 0.0015, 0.0015], '#c0201a');   // wires into the putty
      box(ctr, [-bw * 0.12, bh / 2 + 0.0015, -bd * 0.15], [0.012, 0.0015, 0.0015], '#2050c0');
      ledAt = [0, 1, 2].map((i) => ctr[i] + st.ay[i] * (bh / 2 + 0.0068) + st.ax[i] * bw * 0.1);
    }
    const g = new K.Geometry();
    g.setAttribute('position', new K.Attr(new Float32Array(P), 3));
    g.setAttribute('normal', new K.Attr(new Float32Array(N), 3));
    g.setAttribute('color', new K.Attr(new Float32Array(Cl), 3));
    if (st.mesh) { st.mesh.geometry.dispose(); st.mesh.geometry = g; }
    else { st.mesh = new K.Mesh(g, brickMat); st.mesh.name = 'sc-c4'; st.mesh.castShadow = true; st.mesh.frustumCulled = false; scene.add(st.mesh); }
    if (!st.led) {
      const lg = new K.Geometry();
      lg.setAttribute('position', new K.Attr(new Float32Array(boxTris().map((v) => v * 0.003)), 3));
      st.led = new K.Mesh(lg, ledMat); st.led.name = 'sc-c4-led'; scene.add(st.led);
    }
    if (ledAt) st.led.position.set(ledAt[0], ledAt[1], ledAt[2]);
    st.mesh.position.y = st.lift;
  }
  function removeStack(st) {
    const i = stacks.indexOf(st);
    if (i < 0) return false;
    stacks.splice(i, 1);
    total -= st.cells.size;
    if (st.mesh) { st.mesh.removeFromParent(); st.mesh.geometry.dispose(); }
    if (st.led) { st.led.removeFromParent(); st.led.geometry.dispose(); }
    const w = W(); if (w) w.hud();
    return true;
  }

  // ---------- boom ----------
  let armedUntil = -9;
  function detonateAll() {
    const w = W();
    hand.pressedAt = clock;
    beep(1800, 0.06, 0); beep(2400, 0.08, 0.09);
    if (!stacks.length) { if (w) w.note('Geen C4 geplaatst'); return 0; }
    armedUntil = clock + DETONATE_DELAY + stacks.length * STAGGER;
    const p = w ? w.player : { x: 0, y: 0, z: 0 };
    const order = stacks.slice().sort((a, b) => Math.hypot(a.o[0] - p.x, a.o[2] - p.z) - Math.hypot(b.o[0] - p.x, b.o[2] - p.z));
    order.forEach((st, i) => later(DETONATE_DELAY + i * STAGGER, () => explode(st)));
    return order.length;
  }
  function explode(st) {
    if (!removeStack(st)) return null;                                      // gone already (a chain got it first)
    const w = W(), n = st.cells.size, s = Math.cbrt(n);
    // the middle of the stack, a little out of the surface
    let x = 0, y = 0, z = 0;
    const cs = [...st.cells.values()].map((cell) => centre(st, cell));
    for (const c of cs) { x += c[0]; y += c[1]; z += c[2]; }
    x = x / n + st.ay[0] * 0.01; y = Math.max(GROUND + 0.01, y / n + st.ay[1] * 0.01); z = z / n + st.ay[2] * 0.01;
    const normal = { x: st.ay[0], y: st.ay[1], z: st.ay[2] };
    const gibR = GIB_RADIUS * s, knockR = KNOCK_RADIUS * s, panicR = PANIC_RADIUS + s;
    if (w) {
      w.sound('boom'); if (n >= 8) later(0.07, () => w.sound('boom'));
      w.spawn('flash', x, y, z, { size: 0.2 * s, life: 0.22, grow: 2.5 });
      const R = window.scRockets;
      if (R && R.bang) {
        try { R.bang(x, y, z, normal, { scale: FIREBALL + 0.35 * s, puffs: Math.min(180, Math.round(24 + 9 * n)), embers: Math.min(24, 3 + n), column: Math.min(3, 0.4 + 0.3 * s), shake: Math.min(30, 5 + 3 * s), life: Math.min(1.8, 0.9 + 0.15 * s), source: 'c4' }); } catch (e) { console.warn('[c4] fireball', e); }
      } else {
        for (let k = 0; k < 12 + 4 * s; k++) { const a = Math.random() * Math.PI * 2, sp = rnd(0.3, 1) * s; w.spawn('fire', x, y, z, { vx: Math.cos(a) * sp, vy: rnd(0.3, 1.3), vz: Math.sin(a) * sp, g: 1.6, size: rnd(0.02, 0.04), life: rnd(0.3, 0.7) }); }
      }
      for (let k = 0, m = Math.min(40, 6 + 2 * n); k < m; k++) { const a = Math.random() * Math.PI * 2, sp = rnd(0.4, 1) * s; w.spawn('debris', x, y, z, { vx: Math.cos(a) * sp, vy: rnd(0.5, 1.3), vz: Math.sin(a) * sp, g: 3, size: rnd(0.006, 0.014), life: rnd(2, 3), land: true, spin: true }); }
      w.startEffects();
    }
    // people: blown apart close by, knocked down further out, running further still
    const res = window.scResidents;
    let gibbed = 0, down = 0;
    try { if (res && res.gibAround) gibbed = res.gibAround(x, z, gibR, 1.2 + 0.15 * s) || 0; } catch (e) { console.warn('[c4] gib', e); }
    if (w) w.blastEvent(x, z, gibR, knockR, panicR, y);                      // cops, trees, debris, other stacks
    try { if (res && res.blast) { const r = res.blast(x, z, knockR, panicR, 12, gibR); down = r ? r.down : 0; } } catch (e) { console.warn('[c4] blast', e); }
    // trees and lamps, cars
    if (w) {
      for (const p of w.propsNear(x, z, PROP_RADIUS * s)) { const dx = p.x - x, dz = p.z - z, l = Math.hypot(dx, dz) || 1; w.knockProp(p, { x: dx / l, y: 0, z: dz / l }); }
      const cars = w.trafficCars();
      if (cars) cars.forEach((car) => {
        if (!car || !Number.isFinite(car.x)) return;
        const dd = Math.hypot(car.x - x, car.z - z);
        try { if (dd <= CAR_RADIUS * s) w.wreck(car); else if (dd <= 2 * CAR_RADIUS * s) w.damageCar(car, 2); } catch (e) { /* not a car we can hurt */ }
      });
    }
    // buildings within the crater's reach: a hit at the nearest point of each, fewer further away
    const c = C(), B = window.scBuildings, holeR = Math.min(HOLE_MAX, HOLE_RADIUS * s), hits = Math.max(1, Math.round(n * HITS_PER_BRICK));
    const sent = [];
    if (c && c.damage) {
      const reach = holeR + Math.max(...cs.map((c) => Math.hypot(c[0] - x, c[2] - z)));   // the stack's own size too
      const near = B && B.near ? B.near(x, z, reach) : null;
      if (near) for (const bd of near) {
        if (y > bd.top + holeR) continue;                                   // well above its roof
        const qx = Math.max(bd.x0, Math.min(bd.x1, x)), qz = Math.max(bd.z0, Math.min(bd.z1, z)), qy = Math.max(0.05, Math.min(bd.top - 0.01, y));
        // how far: from the brick nearest to it (a deep stack on a wall still touches the wall)
        let dist = Infinity;
        for (const cc of cs) dist = Math.min(dist, Math.max(0, Math.hypot(Math.max(bd.x0 - cc[0], 0, cc[0] - bd.x1), Math.max(bd.z0 - cc[2], 0, cc[2] - bd.z1)) - CELL[1]));
        if (dist > holeR) continue;
        const k = 1 - 0.6 * Math.min(1, dist / holeR);
        const dq = Math.hypot(x - qx, z - qz), nn = dq > 0.005 ? { x: (x - qx) / dq, y: 0, z: (z - qz) / dq } : normal;
        const ev = { kind: 'blast', source: 'c4', x: qx, y: qy, z: qz, n: nn, radius: holeR * k, hits: Math.max(1, Math.round(hits * k)) };
        try { c.damage(ev); sent.push({ building: bd.id, radius: ev.radius, hits: ev.hits }); } catch (e) { console.warn('[c4] damage', e); }
      }
      else { try { c.damage({ kind: 'blast', source: 'c4', x, y, z, n: normal, radius: holeR, hits }); } catch (e) { console.warn('[c4] damage', e); } }
    }
    const out = { bricks: n, x, y, z, gibR, knockR, holeR, hits, gibbed, down, buildings: sent };
    last = out;
    return out;
  }
  let last = null;

  // a blast close to a stack sets it off
  window.addEventListener('sc:blast', (e) => {
    const b = e.detail || {};
    if (!Number.isFinite(b.x) || !stacks.length) return;
    const r = Math.max(CHAIN_RADIUS, (b.gib || 0) * 1.2);
    for (const st of stacks.slice()) {
      if (st.chained) continue;
      const c = centre(st, st.last || [0, 0, 0]);
      if (Math.hypot(c[0] - b.x, c[2] - b.z) <= r && Math.abs(c[1] - (b.y ?? c[1])) <= r + 0.1) { st.chained = true; later(rnd(0.05, 0.15), () => explode(st)); }
    }
  });

  // ---------- sounds: the detonator's beep ----------
  function beep(freq, len, delay) {
    const c = C();
    if (!c || !c.audio) return;
    try {
      const a = c.audio(), t = a.currentTime + delay, o = a.createOscillator(), g = a.createGain();
      o.type = 'square'; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.08, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(g); g.connect(c.out ? c.out(a) : a.destination); o.start(t); o.stop(t + len + 0.02);
    } catch { /* no sound */ }
  }

  // ---------- every frame: the ghost brick, the lights, the hand, stacks that fall, timers ----------
  let checkAt = 0;
  function step(dt) {
    clock += dt;
    for (let i = timers.length - 1; i >= 0; i--) if (clock >= timers[i].at) { const t = timers.splice(i, 1)[0]; try { t.fn(); } catch (e) { console.warn('[c4]', e); } }
    const w = W();
    if (!scene) return;
    // the ghost: only while the C4 is in your hands
    let show = false;
    if (w && w.walking && !w.driving && w.weapon === 'c4' && total < MAX_BRICKS) {
      const p = w.player, d = { x: -Math.sin(p.yaw) * Math.cos(p.pitch), y: Math.sin(p.pitch), z: -Math.cos(p.yaw) * Math.cos(p.pitch) };
      const a = aim({ x: p.x, y: p.y, z: p.z }, d);
      if (a) {
        let ax, ay, az, ctr;
        if (a.st) { ({ ax, ay, az } = a.st); ctr = centre(a.st, a.cell); }
        else { ({ ax, ay, az } = frame(a.n, p.yaw)); ctr = [0, 1, 2].map((i) => a.o[i] + ay[i] * CELL[1] / 2); }
        const s = [CELL[0] * 1.02, CELL[1] * 1.02, CELL[2] * 1.02];
        ghost.matrix.set(ax[0] * s[0], ay[0] * s[1], az[0] * s[2], ctr[0], ax[1] * s[0], ay[1] * s[1], az[1] * s[2], ctr[1], ax[2] * s[0], ay[2] * s[1], az[2] * s[2], ctr[2], 0, 0, 0, 1);
        ghost.matrixWorldNeedsUpdate = true;
        show = true;
      }
    }
    ghost.visible = show;
    // lights: a slow blink, fast once the button is pressed
    const fast = clock < armedUntil, on = fast ? (clock * 10) % 1 < 0.5 : (clock * 1.2) % 1 < 0.15;
    for (const st of stacks) if (st.led) st.led.visible = on;
    // the hand: the brick you held comes back up, the button springs back
    if (hand.brick) { const k = Math.min(1, Math.max(0, (clock - hand.placedAt - 0.12) / 0.25)); hand.brick.visible = clock - hand.placedAt > 0.12; hand.brick.position.y = -0.06 * (1 - k * (2 - k)); }
    if (hand.button) hand.button.position.y = clock - hand.pressedAt < 0.25 ? -0.004 : 0;
    // a stack on a building that came down falls to the street
    if (clock > checkAt) {
      checkAt = clock + 0.5;
      const B = window.scBuildings;
      for (const st of stacks) if (st.bd != null && !st.falling && B && B.isDown && B.isDown(st.bd)) st.falling = true;
    }
    for (const st of stacks) if (st.falling) {
      st.vy -= 3 * dt;
      st.lift += st.vy * dt;
      const hy = Math.abs(st.ax[1]) * CELL[0] / 2 + Math.abs(st.ay[1]) * CELL[1] / 2 + Math.abs(st.az[1]) * CELL[2] / 2;
      let low = Infinity;
      for (const cell of st.cells.values()) low = Math.min(low, centre(st, cell)[1] - hy);
      if (low <= GROUND) { st.lift += GROUND - low; st.falling = false; st.vy = 0; st.bd = null; }
      st.mesh.position.y = st.lift;
      if (st.led && st.last) { const c = centre(st, st.last); st.led.position.y = c[1] + st.ay[1] * (CELL[1] * GAP / 2 + 0.0068); }
    }
  }

  (function attach() {
    const c = C(), w = W();
    if (!c || !c.onFrame || !w) { if ((attach.n = (attach.n || 0) + 1) < 480) setTimeout(attach, 250); return; }
    c.onFrame((dt) => { try { step(Math.min(dt, 0.1)); } catch (e) { if (!step.warned) { step.warned = true; console.warn('[c4]', e); } } });
    // a bullet in a stack sets it off
    w.addTarget({
      hit: (o, d, maxT) => { const b = rayBricks(o, d, maxT); return b ? { t: b.t, st: b.st } : null; },
      onHit: (h) => { if (h && h.st && !h.st.chained) { h.st.chained = true; later(0.02, () => explode(h.st)); } },
    });
    w.addHelp('klik (C4): blok plakken – op een blok: erbij stapelen · rechtsklik (C4): alle C4 opblazen');
  })();

  // ---------- test hooks ----------
  window.scC4 = {
    aim: (o, d) => { const a = aim(o, d); return a ? (a.st ? { stack: a.st.id, cell: a.cell } : { o: a.o, n: a.n }) : null; },
    place: (o, d) => place(o, d),
    stacks: () => stacks.map((st) => ({ id: st.id, bricks: st.cells.size, o: st.o, n: st.ay, building: st.bd, falling: st.falling })),
    get total() { return total; },
    detonate: () => detonateAll(),
    explode: (id) => { const st = stacks.find((s) => s.id === id); return st ? explode(st) : null; },
    get last() { return last; },
    clear() { for (const st of stacks.slice()) removeStack(st); },
  };
})();
