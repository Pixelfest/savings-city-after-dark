// ==UserScript==
// @name         Savings City – rocket launcher (walk mode)
// @namespace    savings-city-tweaks
// @version      1.16
// @description  Adds a rocket launcher to walk mode. Residents and cars are blown apart, walls get holes blown in them.
// @match        https://your-savings-city-host.example/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * Needs the walk-mode script (1.18 or newer): this script hands it a weapon (model, key, firing)
 * through window.scWalkWeapons, and uses window.scWalk for hit tests and effects. Buildings break
 * through the core and solid-buildings scripts: every explosion is a damage event
 * (scCore.damage({ kind: 'blast', … })); the buildings script makes the crater and brings the
 * building down after enough hits.
 * Residents are blown apart by the residents script (1.9 or newer, window.scResidents.gibAround).
 *
 * The rocket flies visibly (a flame out of its back) until it hits a wall, a car, a resident, a tree or
 * lamp, or the ground. The explosion:
 *  - residents close by are blown apart (legs, torso, head fly off); a bit further they fall over,
 *    further still they run;
 *  - cars close by burst into their parts (body, cabin, roof, lights, wheels), burnt;
 *  - trees and lamps close by fall over;
 *  - a building that is hit is turned into solid chunks (as in the nuke and monster scripts: the
 *    facade with its windows outside, broken concrete inside); the chunks around the impact are
 *    blown out, leaving a ragged crater. After HITS_TO_COLLAPSE hits the building comes straight
 *    down, a jagged stump stays. Cutting the building starts when you fire, while the rocket flies.
 *  - the collapse starts where the last rocket hit: the floor there gives way first, the part above
 *    drops and tips towards the hole, the failure spreads outwards and the floors below the impact
 *    pancake one after the other. Dust rolls out over the ground as the debris lands; everyone
 *    inside and on the street right next to it dies (residents script 1.10: crush).
 *  - a Hollywood fireball (1.9): a cluster of glowing balls that bursts out from the impact (away
 *    from the wall it hit), swells, rolls upwards and cools from white-yellow through orange and
 *    red to soot – each ball then becomes a puff of black smoke. Burning debris arcs out on smoke
 *    trails, a ring of dust rolls over the ground, the screen shakes and the fireball is a light
 *    burst for the graphics script's rays. From the impact a column of thick black smoke keeps
 *    sent up for ~1 s, floating high up into the sky (core 1.11 smoke: `top`, `hold`), drifting with the wind.
 */
(function () {
  'use strict';

  // ---- settings (tiles; 1 tile ≈ 20 m) ----
  const KEY = 'Digit3';            // only if walk mode's WEAPON_SLOTS doesn't list this weapon
  const RELOAD = 1.2;              // seconds between rockets
  const ROCKET_SPEED = 6;          // tiles per second
  const RANGE = 30;
  const GIB_RADIUS = 0.22;         // residents this close are blown apart
  const CAR_RADIUS = 0.35;         // cars this close burst into parts
  const PROP_RADIUS = 0.45;        // trees and lamps this close fall over
  const HOLE_RADIUS = 0.16;        // chunks within this distance of the impact are blown out (chunk size, hits to collapse: buildings script)
  const FLIGHT_LIGHT = 1.2, FLIGHT_LIGHT_REACH = 1.6;   // the flame's light in flight (graphics' explosion lights): strength, world units (≈ 30 m)
  const PART_SPEED = 2.2;          // how hard car parts fly
  const PART_LIGHT = 0.035, PART_HEAVY = 0.3;   // a part bigger than PART_LIGHT (half size) flies slower, at least PART_HEAVY × as fast
  const PRECUT_EVERY = 0.25;       // seconds: while the launcher is in your hands, the building under the crosshair is cut this often…
  const PRECUT_REST = 2;           // …and, finer, the spot you aim at once the crosshair has rested on it this many checks
  const PRECUT_SAME = 0.12;        // tiles: the aim point moving less than this counts as resting
  // the fireball and the smoke
  const FIREBALL = 1;              // size of the fireball (1 ≈ 12 m across at its biggest)
  const FIRE_PUFFS = 44;           // glowing balls per fireball
  const FIRE_LIFE = [1.1, 2.4];    // seconds a ball burns before it's smoke
  const EMBERS = 8;                // burning pieces flying out on smoke trails
  const COLUMN_TIME = 1.2;         // seconds the impact keeps sending up black smoke (one thick burst, then it floats up)
  const COLUMN_TOP = 6;            // tiles (≈ 120 m): how high the smoke climbs before it's gone
  const SHAKE = 7;                 // px of screen shake close by
  // --------------------------------------------

  const rnd = (a, b) => a + Math.random() * (b - a);
  const W = () => window.scWalk;
  let K = null;                     // three.js classes (from walk mode)

  // ---------- the weapon ----------
  const def = {
    id: 'rocket', name: 'Raketwerper', key: KEY, interval: RELOAD, kick: 2.2,
    at: [0.15, -0.105, -0.16], aim: 1.2, roll: -0.03, muzzle: [0, 0, -0.44],
    build({ builder, mesh, makeFlash, colors }) {
      const OLIVE = '#56613f', OLIVE2 = '#46502f', { DARK, GRIP, SKIN, SLEEVE } = colors;
      const b = builder();
      b.prism(0, 0, -0.1, 0.042, 0.62, 10, OLIVE);                // tube
      b.prism(0, 0, -0.405, 0.048, 0.03, 10, DARK);               // muzzle ring
      b.prism(0, 0, 0.2, 0.052, 0.06, 10, DARK);                  // rear flare
      b.prism(0, 0, -0.05, 0.046, 0.025, 10, OLIVE2);             // bands
      b.prism(0, 0, -0.25, 0.046, 0.025, 10, OLIVE2);
      b.prism(0, 0, -0.41, 0.026, 0.04, 8, '#6f7d4c');            // the next rocket's warhead in the muzzle
      b.prism(0, 0, -0.435, 0.015, 0.02, 8, '#3a3f2a');
      b.box(-0.045, 0.035, -0.17, 0.014, 0.035, 0.05, DARK);      // sight
      b.box(-0.045, 0.058, -0.17, 0.02, 0.012, 0.012, '#c9a227');
      b.box(0, -0.072, -0.03, 0.026, 0.07, 0.032, GRIP, -0.25);   // rear grip + trigger
      b.box(0, -0.058, -0.075, 0.006, 0.02, 0.008, '#4a4e55');
      b.box(0.002, -0.08, -0.025, 0.044, 0.06, 0.05, SKIN, -0.25);// hand
      b.box(0.006, -0.13, 0.05, 0.06, 0.065, 0.16, SLEEVE, 0.45); // sleeve
      b.box(0, -0.065, -0.24, 0.024, 0.055, 0.03, GRIP, -0.1);    // front grip with the other hand
      b.box(-0.004, -0.07, -0.235, 0.044, 0.05, 0.05, SKIN, -0.1);
      b.box(-0.02, -0.13, -0.17, 0.06, 0.06, 0.16, SLEEVE, 0.6);
      return { root: mesh(b), flash: makeFlash(2.2) };
    },
    fire({ start, d }) { launch(start, d); },
  };
  (window.scWalkWeapons = window.scWalkWeapons || []).push(def);

  // ---------- rockets ----------
  const rockets = [];
  let rocketGeo = null, rocketMat = null, finMat = null, loopOn = false, last = 0;
  function classes() { if (!K) K = W() && W().classes(); return K; }
  function rocketModel() {
    if (!rocketGeo) {
      const P = [], N = [];
      const box = (x, y, z, w, h, d) => {
        const a = w / 2, b = h / 2, c = d / 2;
        const quad = (p, q, r, s, n) => { for (const v of [p, q, r, p, r, s]) { P.push(v[0] + x, v[1] + y, v[2] + z); N.push(...n); } };
        quad([-a, -b, c], [a, -b, c], [a, b, c], [-a, b, c], [0, 0, 1]); quad([a, -b, -c], [-a, -b, -c], [-a, b, -c], [a, b, -c], [0, 0, -1]);
        quad([a, -b, c], [a, -b, -c], [a, b, -c], [a, b, c], [1, 0, 0]); quad([-a, -b, -c], [-a, -b, c], [-a, b, c], [-a, b, -c], [-1, 0, 0]);
        quad([-a, b, c], [a, b, c], [a, b, -c], [-a, b, -c], [0, 1, 0]); quad([-a, -b, -c], [a, -b, -c], [a, -b, c], [-a, -b, c], [0, -1, 0]);
      };
      box(0, 0, 0, 0.014, 0.014, 0.06); box(0, 0, 0.036, 0.009, 0.009, 0.014); box(0, 0, -0.026, 0.03, 0.003, 0.012); box(0, 0, -0.026, 0.003, 0.03, 0.012);
      rocketGeo = new K.Geometry();
      rocketGeo.setAttribute('position', new K.Attr(new Float32Array(P), 3));
      rocketGeo.setAttribute('normal', new K.Attr(new Float32Array(N), 3));
      rocketMat = new K.Basic({ color: '#5d6a44' });
    }
    const m = new K.Mesh(rocketGeo, rocketMat);
    // flame behind the tail: a bright yellow core in an orange tongue, pointing backwards (-z)
    if (!flameGeo) {
      const P = [], N = [];
      const spike = (len, r) => {                                  // a pointed 6-sided cone from z = 0 back to z = -len
        for (let i = 0; i < 6; i++) {
          const a0 = (i / 6) * Math.PI * 2, a1 = ((i + 1) / 6) * Math.PI * 2;
          const p0 = [Math.cos(a0) * r, Math.sin(a0) * r, 0], p1 = [Math.cos(a1) * r, Math.sin(a1) * r, 0], tip = [0, 0, -len];
          for (const v of [p0, tip, p1]) { P.push(...v); N.push(0, 0, -1); }
          for (const v of [p0, p1, [0, 0, 0]]) { P.push(...v); N.push(0, 0, 1); }
        }
        const g = new K.Geometry();
        g.setAttribute('position', new K.Attr(new Float32Array(P.splice(0)), 3));
        g.setAttribute('normal', new K.Attr(new Float32Array(N.splice(0)), 3));
        return g;
      };
      flameGeo = [spike(0.07, 0.009), spike(0.04, 0.005)];
      flameMat = [new K.Basic({ color: '#ff7a14', side: 2, transparent: true, opacity: 0.9, blending: 2, depthWrite: false }), new K.Basic({ color: '#fff3a0', side: 2, transparent: true, blending: 2, depthWrite: false })];   // glowing (added light)
    }
    const flame = new K.Mesh(flameGeo[0], flameMat[0]), core = new K.Mesh(flameGeo[1], flameMat[1]);
    flame.position.z = -0.032; core.position.z = 0.002;
    flame.add(core); m.add(flame);
    m.userData.flame = flame;
    return m;
  }
  let flameGeo = null, flameMat = null;
  function launch(start, d) {
    if (!classes()) return;
    const w = W();
    w.sound('rocket');
    const m = rocketModel();
    m.position.set(start.x, start.y, start.z);
    m.lookAt(start.x + d.x, start.y + d.y, start.z + d.z);        // +z (the nose) forward
    m.frustumCulled = false;
    w.scene.add(m);
    // its flame lights the street and walls it flies past (graphics: a moving point light, with shadows)
    const lights = window.scLightBursts = window.scLightBursts || new Set();
    const light = { x: start.x, y: start.y, z: start.z, radius: 0.03, reach: FLIGHT_LIGHT_REACH, strength: FLIGHT_LIGHT, color: [1, 0.6, 0.25], source: 'rocket-flight', lightOnly: true };
    lights.add(light);
    rockets.push({ m, flame: m.userData.flame, p: { ...start }, d, travelled: 0, smoke: 0, speed: ROCKET_SPEED * 0.6, light });
    // the building it is going to hit: start cutting it into chunks now, while the rocket flies
    // the building it will hit is cut into chunks now, while the rocket flies – small ones around
    // where it will hit (buildings script: expect)
    try { const B = window.scBuildings, h = B && w.rayBuildings(start, d, RANGE); if (h) { const p = { x: start.x + d.x * h.t, y: start.y + d.y * h.t, z: start.z + d.z * h.t }; if (B.expect) B.expect(p, HOLE_RADIUS, { dir: d, prio: 'fire' }); else B.prepare(B.at(p)); } } catch (e) { console.warn('[rockets] prepare', e); }
    for (let k = 0; k < 5; k++) w.spawn('fire', start.x - d.x * 0.1, start.y, start.z - d.z * 0.1, { vx: -d.x * rnd(0.3, 0.8), vy: rnd(0, 0.1), vz: -d.z * rnd(0.3, 0.8), size: rnd(0.01, 0.018), life: rnd(0.06, 0.12) });   // a short flash out of the back
    w.startEffects();
    if (!loopOn) { loopOn = true; last = 0; requestAnimationFrame(loop); }
  }
  function loop(t) {
    const dt = Math.min(0.05, last ? (t - last) / 1000 : 0); last = t;
    const w = W();
    for (let k = rockets.length - 1; k >= 0; k--) {
      const r = rockets[k];
      r.speed = Math.min(ROCKET_SPEED, r.speed + ROCKET_SPEED * 3 * dt);   // the motor kicks in
      const len = r.speed * dt;
      if (len > 0) {
        const hit = firstHit(r.p, r.d, len);
        if (hit) { r.m.removeFromParent(); dropLight(r); rockets.splice(k, 1); explode(hit); continue; }
      }
      r.p.x += r.d.x * len; r.p.y += r.d.y * len; r.p.z += r.d.z * len; r.travelled += len;
      r.m.position.set(r.p.x, r.p.y, r.p.z);
      if (r.light) { r.light.x = r.p.x - r.d.x * 0.06; r.light.y = r.p.y - r.d.y * 0.06; r.light.z = r.p.z - r.d.z * 0.06; r.light.strength = FLIGHT_LIGHT * (0.8 + Math.random() * 0.4); }   // flickers with the flame
      // the flame out of its back flickers; now and then a spark is left behind (no smoke)
      const fl = 0.75 + Math.random() * 0.5;
      r.flame.scale.set(fl, fl, 0.7 + Math.random() * 0.8);
      r.smoke -= dt;
      while (r.smoke <= 0) {
        r.smoke += 0.03;
        w.spawn('fire', r.p.x - r.d.x * 0.06, r.p.y - r.d.y * 0.06, r.p.z - r.d.z * 0.06, { vx: rnd(-0.05, 0.05), vy: rnd(-0.05, 0.05), vz: rnd(-0.05, 0.05), size: rnd(0.006, 0.011), life: rnd(0.05, 0.12) });
      }
      w.startEffects();
      if (r.travelled > RANGE) { r.m.removeFromParent(); dropLight(r); rockets.splice(k, 1); }
    }
    if (rockets.length) requestAnimationFrame(loop); else loopOn = false;
  }

  function dropLight(r) { if (r.light && window.scLightBursts) window.scLightBursts.delete(r.light); r.light = null; }

  // what the rocket meets first on this stretch
  function firstHit(o, d, len) {
    const w = W();
    let best = null;
    const take = (t, kind, extra) => { if (t !== null && t !== undefined && t >= 0 && t <= len && (!best || t < best.t)) best = { t, kind, ...extra }; };
    const wall = w.rayBuildings(o, d, len); if (wall) take(wall.t, 'wall', { n: wall.n });
    if (d.y < 0) { const g = (o.y - 0.04) / -d.y; take(g, 'ground', { n: { x: 0, y: 1, z: 0 } }); }
    const car = w.hitCar(o, d, best ? best.t : len); if (car) take(car.t, 'car', { car: car.car });
    const res = window.scResidents; if (res && res.hit) { const h = res.hit(o, d, best ? best.t : len); if (h) take(h.t, 'person', {}); }
    const pr = w.hitProp(o, d, best ? best.t : len); if (pr) take(pr.t, 'prop', { prop: pr.prop });
    if (w.hitTargets) { const tg = w.hitTargets(o, d, best ? best.t : len); if (tg) take(tg.t, 'person', {}); }
    if (!best) return null;
    best.at = { x: o.x + d.x * best.t, y: o.y + d.y * best.t, z: o.z + d.z * best.t };
    best.d = d;
    return best;
  }

  // ---------- the explosion ----------
  function explode(hit) {
    const w = W(), { x, y, z } = hit.at;
    w.sound('boom');
    // pull the blast a little back out of what it hit
    const bx = x - hit.d.x * 0.03, by = Math.max(0.05, y - hit.d.y * 0.03), bz = z - hit.d.z * 0.03;
    w.spawn('flash', bx, by, bz, { size: 0.3, life: 0.2, grow: 2.5 });
    for (let k = 0; k < 28; k++) {
      const a = Math.random() * Math.PI * 2, up = Math.random(), sp = rnd(0.4, 1.1);
      w.spawn('fire', bx, by, bz, { vx: Math.cos(a) * sp * (1 - up * 0.5), vy: 0.3 + up * 1.2, vz: Math.sin(a) * sp * (1 - up * 0.5), g: 1.6, size: rnd(0.02, 0.045), life: rnd(0.3, 0.7) });
    }
    try { bigBang(bx, by, bz, hit.n || null); } catch (e) { console.warn('[rockets] fireball', e); }
    for (let k = 0; k < 10; k++) { const a = Math.random() * Math.PI * 2, sp = rnd(0.4, 1); w.spawn('debris', bx, by, bz, { vx: Math.cos(a) * sp, vy: rnd(0.5, 1.3), vz: Math.sin(a) * sp, g: 3, size: rnd(0.008, 0.016), life: rnd(2, 3), land: true, spin: true }); }
    w.startEffects();
    // people
    const res = window.scResidents;
    if (res && res.gibAround) res.gibAround(bx, bz, GIB_RADIUS, 1.3);
    w.blastResidents(bx, bz, GIB_RADIUS, by);
    // trees and lamps
    for (const p of w.propsNear(bx, bz, PROP_RADIUS)) { const dx = p.x - bx, dz = p.z - bz, l = Math.hypot(dx, dz) || 1; w.knockProp(p, { x: dx / l, y: 0, z: dz / l }); }
    // cars
    try { burstCars(bx, by, bz, hit.kind === 'car' ? hit.car : null); } catch (e) { console.warn('[rockets] cars', e); }
    // a building close by: a crater of blown-out chunks, and after enough hits it comes down
    const core = window.scCore;
    if (core) core.damage({ kind: 'blast', source: 'rocket', x: hit.at.x, y: hit.at.y, z: hit.at.z, n: hit.n, radius: HOLE_RADIUS });
  }

  // ---------- cutting ahead, while you aim ----------
  // A few times a second while the launcher is in your hands: the building under the crosshair is
  // cut into chunks (buildings script, in its worker) and, once the crosshair rests on a spot, the
  // chunks there are cut finer – usually all done before you fire. The buildings script does
  // nothing twice for the same building or spot.
  let aimLast = null, aimRest = 0, aimAt = 0;
  function aimAhead(now) {
    const w = W(), B = window.scBuildings;
    if (!w || !B || !B.expect || !w.walking || w.driving || w.weapon !== 'rocket') { aimLast = null; return; }
    if (now - aimAt < PRECUT_EVERY * 1000) return;
    aimAt = now;
    const pl = w.player, d = { x: -Math.sin(pl.yaw) * Math.cos(pl.pitch), y: Math.sin(pl.pitch), z: -Math.cos(pl.yaw) * Math.cos(pl.pitch) };
    const o = { x: pl.x, y: pl.y, z: pl.z }, h = w.rayBuildings(o, d, RANGE);
    if (!h) { aimLast = null; return; }
    const p = { x: o.x + d.x * h.t, y: o.y + d.y * h.t, z: o.z + d.z * h.t };
    aimRest = aimLast && Math.hypot(p.x - aimLast.x, p.y - aimLast.y, p.z - aimLast.z) < PRECUT_SAME ? aimRest + 1 : 0;
    aimLast = p;
    const bd = B.at(p, 0.05); if (!bd) return;
    if (aimRest >= PRECUT_REST) B.expect(p, HOLE_RADIUS, { dir: d, prio: 'aim' });
    else if (!B.isSolid(bd.id)) B.prepare(bd);
  }
  (function attach() {
    const c = window.scCore;
    if (!c) { if ((attach.n = (attach.n || 0) + 1) < 240) setTimeout(attach, 250); return; }
    c.onFrame((dt, now) => { try { aimAhead(now); } catch (e) { if (!aimAhead.warned) { aimAhead.warned = true; console.warn('[rockets] aim', e); } } });
  })();

  // ---------- cars burst into their parts ----------
  const parts = [];
  let partsOn = false, partsLast = 0;
  function burstCars(x, y, z, direct) {
    const w = W(), list = w.trafficCars(); if (!list) return;
    const proxies = w.carObjects();
    let batches = null;
    list.forEach((car, i) => {
      if (car.scBurst) return;
      const d = Math.hypot(car.x - x, car.z - z);
      if (car !== direct && d > CAR_RADIUS) return;
      const proxy = proxies.get(i); if (!proxy) return;
      if (!batches) { batches = []; w.scene.traverse((o) => { if (o.isInstancedMesh && Array.isArray(o.userData.cars)) batches.push(o); }); }
      const batch = batches.find((b) => b.userData.cars.includes(i)); if (!batch) return;
      car.scBurst = true;
      proxy.updateWorldMatrix(true, false);
      splitCar(batch.geometry, batch.material, proxy.matrixWorld, x, y, z, 1 - Math.min(1, d / CAR_RADIUS));
      proxy.scale.setScalar(0.0001);                               // the car itself: gone
      w.wreck(car);
      for (let k = 0; k < 16; k++) w.spawn('fire', car.x, 0.08, car.z, { vx: rnd(-0.4, 0.4), vy: rnd(0.4, 1.2), vz: rnd(-0.4, 0.4), g: 1.6, size: rnd(0.02, 0.04), life: rnd(0.4, 0.8) });
      if (w.blackSmoke) for (let k = 0; k < 16; k++) w.blackSmoke(car.x + rnd(-0.1, 0.1), rnd(0.08, 0.3), car.z + rnd(-0.1, 0.1), { vx: rnd(-0.3, 0.3), vy: rnd(0.5, 1.2), vz: rnd(-0.3, 0.3), rise: rnd(0.3, 0.6), size: rnd(0.07, 0.13), life: rnd(4, 8) });
    });
    if (parts.length && !partsOn) { partsOn = true; partsLast = 0; requestAnimationFrame(stepParts); }
  }
  // split the car model into its parts: the app builds every model from boxes (body, cabin, the
  // van's cargo box and cab, wheels, lights), merged into one geometry. Triangles that share an edge
  // belong to the same box, so each box flies off whole. (Up to 1.12 parts were grouped by colour
  // and by height above/below 0.1: the van's 0.17 high cargo box was cut along the diagonals of its
  // walls into loose triangles.)
  function splitCar(geo, material, mw, x, y, z, near) {
    const pos = geo.attributes.position, nor = geo.attributes.normal, col = geo.attributes.color;
    if (!pos || !col) return;
    const idx = geo.index, nTri = Math.floor((idx ? idx.count : pos.count) / 3);
    const vi = (t, k) => (idx ? idx.getX(t * 3 + k) : t * 3 + k);
    const up = new Int32Array(nTri).map((_, i) => i);
    const root = (a) => { while (up[a] !== a) a = up[a] = up[up[a]]; return a; };
    const q = (v) => `${Math.round(pos.getX(v) * 1e4)},${Math.round(pos.getY(v) * 1e4)},${Math.round(pos.getZ(v) * 1e4)}`;
    const edges = new Map();
    for (let t = 0; t < nTri; t++) {
      const k = [q(vi(t, 0)), q(vi(t, 1)), q(vi(t, 2))];
      for (let j = 0; j < 3; j++) {
        const a = k[j], b = k[(j + 1) % 3], key = a < b ? a + '|' + b : b + '|' + a;
        const o = edges.get(key);
        if (o === undefined) edges.set(key, t); else up[root(o)] = root(t);
      }
    }
    const groups = new Map(), e = mw.elements;
    for (let t = 0; t < nTri; t++) { const r = root(t); (groups.get(r) || groups.set(r, []).get(r)).push(t); }
    for (const tris of groups.values()) {
      // world positions, centred on the part
      const P = [], N = [], C = [];
      let mx = 0, my = 0, mz = 0;
      for (const t of tris) for (let k = 0; k < 3; k++) {
        const v = vi(t, k);
        const lx = pos.getX(v), ly = pos.getY(v), lz = pos.getZ(v);
        const wx = e[0] * lx + e[4] * ly + e[8] * lz + e[12], wy = e[1] * lx + e[5] * ly + e[9] * lz + e[13], wz = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
        P.push(wx, wy, wz); mx += wx; my += wy; mz += wz;
        const nx = nor ? nor.getX(v) : 0, ny = nor ? nor.getY(v) : 1, nz = nor ? nor.getZ(v) : 0;
        N.push(e[0] * nx + e[4] * ny + e[8] * nz, e[1] * nx + e[5] * ny + e[9] * nz, e[2] * nx + e[6] * ny + e[10] * nz);
        const burnt = 0.3 + Math.random() * 0.1;                  // burnt and sooty
        C.push(col.getX(v) * burnt, col.getY(v) * burnt, col.getZ(v) * burnt);
      }
      const n = P.length / 3; mx /= n; my /= n; mz /= n;
      let hx = 0, hy = 0, hz = 0;
      for (let k = 0; k < n; k++) { P[k * 3] -= mx; P[k * 3 + 1] -= my; P[k * 3 + 2] -= mz; hx = Math.max(hx, Math.abs(P[k * 3])); hy = Math.max(hy, Math.abs(P[k * 3 + 1])); hz = Math.max(hz, Math.abs(P[k * 3 + 2])); }
      const g = new K.Geometry();
      g.setAttribute('position', new K.Attr(new Float32Array(P), 3));
      g.setAttribute('normal', new K.Attr(new Float32Array(N), 3));
      g.setAttribute('color', new K.Attr(new Float32Array(C), 3));
      const m = new K.Mesh(g, material);
      m.position.set(mx, my, mz); m.castShadow = m.receiveShadow = true; m.frustumCulled = false;
      W().scene.add(m);
      const dx = mx - x, dz = mz - z, l = Math.hypot(dx, dz) || 1, power = PART_SPEED * (0.5 + near) * Math.min(1, Math.max(PART_HEAVY, PART_LIGHT / Math.max(hx, hy, hz, 1e-3)));   // big pieces (a van's cargo box) fly less far
      parts.push({ m, v: [dx / l * power * rnd(0.4, 1.2) + rnd(-0.3, 0.3), power * rnd(0.5, 1.2), dz / l * power * rnd(0.4, 1.2) + rnd(-0.3, 0.3)],
        w: [rnd(-12, 12), rnd(-12, 12), rnd(-12, 12)], half: [hx, hy, hz], rest: false, smoke: Math.random() < 0.4 ? rnd(2, 6) : 0 });
    }
  }
  function stepParts(t) {
    const dt = Math.min(0.05, partsLast ? (t - partsLast) / 1000 : 0); partsLast = t;
    let busy = false;
    for (const p of parts) {
      if (p.smoke > 0) { p.smoke -= dt; if (Math.random() < dt * 8) { W().spawn('smoke', p.m.position.x, p.m.position.y + 0.02, p.m.position.z, { vy: rnd(0.1, 0.2), size: 0.02, grow: 3, life: rnd(1.5, 2.5) }); W().startEffects(); } busy = true; }
      if (p.rest || !dt) continue;
      busy = true;
      p.v[1] -= 3 * dt;
      p.m.position.x += p.v[0] * dt; p.m.position.y += p.v[1] * dt; p.m.position.z += p.v[2] * dt;
      p.m.rotation.x += p.w[0] * dt; p.m.rotation.y += p.w[1] * dt; p.m.rotation.z += p.w[2] * dt;
      p.m.updateMatrix();
      const e = p.m.matrix.elements, s = (k) => Math.hypot(e[k], e[k + 1], e[k + 2]) || 1;
      const low = p.half[0] * Math.abs(e[1] / s(0)) + p.half[1] * Math.abs(e[5] / s(4)) + p.half[2] * Math.abs(e[9] / s(8));
      if (p.m.position.y - low < 0.04) {
        p.m.position.y = 0.04 + low;
        if (p.v[1] < -0.2) { p.v[1] = -p.v[1] * 0.3; p.v[0] *= 0.5; p.v[2] *= 0.5; p.w = p.w.map((v) => v * 0.5); }
        else {
          p.v[1] = 0; const f = Math.exp(-12 * dt); p.v[0] *= f; p.v[2] *= f; p.w = p.w.map((v) => v * f);
          const snap = (a) => { const q = Math.round(a / (Math.PI / 2)) * (Math.PI / 2); return a + (q - a) * Math.min(1, dt * 6); };
          p.m.rotation.x = snap(p.m.rotation.x); p.m.rotation.z = snap(p.m.rotation.z);
          const flat = (a) => Math.abs(a - Math.round(a / (Math.PI / 2)) * (Math.PI / 2)) < 0.01;   // lying on a side, not leaning
          if (Math.hypot(p.v[0], p.v[2]) < 0.01 && Math.abs(p.w[0]) + Math.abs(p.w[2]) < 0.3 && flat(p.m.rotation.x) && flat(p.m.rotation.z)) p.rest = true;
        }
      }
    }
    if (busy) requestAnimationFrame(stepParts); else partsOn = false;
  }

  // ---------- the fireball, burning debris and the smoke column ----------
  // Fire balls: one InstancedMesh of a rounded low-poly ball, unlit, per-instance colour (its
  // temperature), shared by every explosion. Smoke: the core's black smoke puffs.
  const FIRE_CAP = 900;
  const RAMP = [[1, '#fffbe6'], [0.85, '#ffe27a'], [0.68, '#ffad33'], [0.5, '#ff6a14'], [0.34, '#d83a10'], [0.2, '#7a2210'], [0.08, '#2e1c16'], [0, '#1c1a19']];
  let fireMesh = null, ramp = null;
  const balls = [], embers = [], columns = [], bursts = [];
  let shakeT = 0, shakeAmp = 0, canvas = null;
  const C = () => window.scCore;
  function fireBall() {
    if (fireMesh) { if (!fireMesh.parent && W()) W().scene.add(fireMesh); return fireMesh; }
    const K2 = C() && C().classes(); if (!K2 || !K2.Instanced || !K2.Basic) return null;
    // icosahedron, each face split in 4, pushed out to the sphere: 80 flat faces, radius 0.5;
    // a baked shade per face (lighter on top, a little random) so the balls read as round and fiery
    const t = (1 + Math.sqrt(5)) / 2;
    const V = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
    const F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    const norm = (v) => { const l = Math.hypot(...v) * 2; return v.map((c) => c / l); };
    const mid = (a, b) => norm([a[0] + b[0], a[1] + b[1], a[2] + b[2]]);
    const P = [], N = [], Cc = [];
    for (const [i, j, k] of F) {
      const a = norm(V[i]), b = norm(V[j]), c = norm(V[k]), ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      for (const [p, q, u] of [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]]) {
        const n = norm([p[0] + q[0] + u[0], p[1] + q[1] + u[1], p[2] + q[2] + u[2]]).map((x) => x * 2);
        const shade = (0.72 + 0.28 * (n[1] * 0.5 + 0.5)) * rnd(0.88, 1);
        for (const v of [p, q, u]) { P.push(...v); N.push(...n); Cc.push(shade, shade, shade); }
      }
    }
    const g = new K2.Geometry();
    g.setAttribute('position', new K2.Attr(new Float32Array(P), 3));
    g.setAttribute('normal', new K2.Attr(new Float32Array(N), 3));
    g.setAttribute('color', new K2.Attr(new Float32Array(Cc), 3));
    const mat = new K2.Basic({ color: '#ffffff', vertexColors: true });
    mat.fog = false;
    fireMesh = new K2.Instanced(g, mat, FIRE_CAP);
    fireMesh.count = 0; fireMesh.frustumCulled = false; fireMesh.castShadow = fireMesh.receiveShadow = false;
    fireMesh.name = 'sc-rocket-fireball';
    fireMesh.setColorAt(0, new K2.Color('#ffffff'));
    ramp = RAMP.map(([at, hex]) => { const c = new K2.Color(hex); return [at, c.r, c.g, c.b]; });
    W().scene.add(fireMesh);
    return fireMesh;
  }
  function heat(T, out) {                                          // temperature 0…1 → colour (linear)
    for (let i = 1; i < ramp.length; i++) {
      const [a, r1, g1, b1] = ramp[i - 1], [b, r2, g2, b2] = ramp[i];
      if (T >= b || i === ramp.length - 1) { const f = Math.max(0, Math.min(1, (T - b) / (a - b))); out[0] = r2 + (r1 - r2) * f; out[1] = g2 + (g1 - g2) * f; out[2] = b2 + (b1 - b2) * f; return out; }
    }
    return out;
  }

  // o (optional): scale (size × FIREBALL), puffs, embers, column (× COLUMN_TIME), shake (px), life (× FIRE_LIFE)
  function bigBang(x, y, z, n, o = {}) {
    const w = W(), S = FIREBALL * (o.scale || 1), LIFE = o.life || 1;
    // which way the fire goes: away from what it hit, and up
    const nx = n ? n.x || 0 : 0, nz = n ? n.z || 0 : 0, ny = n ? n.y || 0 : 1;
    if (fireBall()) {
      for (let k = 0, np = o.puffs || FIRE_PUFFS; k < np; k++) {
        if (balls.length >= FIRE_CAP) balls.shift();
        // a random direction on the sphere, folded to the open side, leaning up
        let dx = rnd(-1, 1), dy = rnd(-0.2, 1), dz = rnd(-1, 1);
        if (dx * nx + dy * ny + dz * nz < 0) { const dot = dx * nx + dy * ny + dz * nz; dx -= 2 * dot * nx; dy -= 2 * dot * ny; dz -= 2 * dot * nz; }
        dx += nx * 0.5; dz += nz * 0.5; dy += 0.35;
        const l = Math.hypot(dx, dy, dz) || 1, inner = Math.random() < 0.35, sp = (inner ? rnd(0.3, 0.8) : rnd(0.9, 1.9)) * S;
        balls.push({ x, y, z, vx: dx / l * sp, vy: Math.max(0, dy / l * sp), vz: dz / l * sp,
          age: -k * 0.004, life: rnd(...FIRE_LIFE) * LIFE * (inner ? 1.15 : 0.85), size: rnd(0.03, 0.05) * S, max: (inner ? rnd(0.16, 0.24) : rnd(0.1, 0.18)) * S,
          hot: inner ? 1 : rnd(0.8, 0.95), lift: rnd(0.35, 0.7) * S, flick: Math.random() * 10, rot: Math.random() * 6.3 });
      }
    }
    // burning debris on smoke trails
    for (let k = 0, ne = o.embers ?? EMBERS; k < ne; k++) {
      const a = Math.random() * Math.PI * 2, up = rnd(0.5, 1.4), sp = rnd(0.9, 1.8) * Math.sqrt(S / FIREBALL);
      embers.push({ x, y: y + 0.02, z, vx: Math.cos(a) * sp + nx * 0.8, vy: up * 1.6, vz: Math.sin(a) * sp + nz * 0.8, age: 0, smoke: 0 });
    }
    // dust ring rolling over the ground
    const core = C();
    if (core && core.smoke && y < 0.35) {
      for (let k = 0; k < 26; k++) {
        const a = (k / 26) * Math.PI * 2 + rnd(-0.1, 0.1), sp = rnd(0.9, 1.5) * Math.sqrt(S / FIREBALL);
        core.smoke('dust', x + Math.cos(a) * 0.05, 0.06, z + Math.sin(a) * 0.05, { vx: Math.cos(a) * sp, vy: 0.05, vz: Math.sin(a) * sp, size: rnd(0.05, 0.08), grow: 4, flat: 1.6, drag: 2.5, rise: 0.04, life: rnd(2, 3.2) });
      }
    }
    columns.push({ x, y: Math.max(0.06, y), z, age: 0, emit: 0, len: COLUMN_TIME * (o.column || 1), s: S });
    // a light burst for the graphics script (rays, lens kick)
    const set = window.scLightBursts = window.scLightBursts || new Set();
    const b = { x, y, z, radius: 0.25 * S, strength: 2, color: [1, 0.72, 0.42], source: o.source || 'rocket', t: 0, s: S };
    set.add(b); bursts.push(b);
    // shake, less the further away you are
    const pl = w.player, d = pl ? Math.hypot(pl.x - x, pl.y - y, pl.z - z) : 3;
    shakeAmp = Math.max(shakeAmp, (o.shake || SHAKE) / (1 + d / (1.5 * S / FIREBALL))); shakeT = 0;
    startFx();
  }

  let fxOn = false;
  function startFx() {
    if (fxOn) return;
    fxOn = true;
    const c = C();
    if (c && c.onFrame) { const off = c.onFrame((dt) => { let busy = true; try { busy = stepFx(Math.min(0.05, dt || 0)); } catch (e) { console.warn('[rockets] fx', e); busy = false; } if (!busy) { off(); fxOn = false; } }); }
    else fxOn = false;
    if (c && c.onRenderer && !canvas) c.onRenderer((r) => { canvas = r.domElement; });
  }
  const tmp = [0, 0, 0];
  function stepFx(dt) {
    const core = C(), w = W();
    // fire balls
    if (fireMesh) {
      const m = fireMesh.instanceMatrix.array, col = fireMesh.instanceColor.array;
      let n = 0;
      for (let i = balls.length - 1; i >= 0; i--) {
        const b = balls[i];
        b.age += dt;
        if (b.age >= b.life) {
          // burnt out: it goes on as a puff of black smoke of the same size, rising with the column
          if (core && core.smoke) core.smoke('blacksmoke', b.x, b.y, b.z, { vx: b.vx * 0.4, vy: b.vy * 0.5 + 0.2, vz: b.vz * 0.4, size: b.max * 0.9, grow: rnd(2, 3), rise: rnd(0.3, 0.5), drag: 0.8, life: rnd(9, 15), top: COLUMN_TOP, hold: 0.7, alpha: 0.95 });
          balls.splice(i, 1); continue;
        }
      }
      for (const b of balls) {
        if (b.age < 0) continue;
        const f = b.age / b.life;
        // bursts out, brakes hard, then climbs and rolls up
        const k = Math.exp(-4.5 * dt);
        b.vx *= k; b.vz *= k; b.vy = b.vy * k + b.lift * (0.4 + f) * dt * 3;
        b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
        if (b.y < 0.05) { b.y = 0.05; b.vy = Math.abs(b.vy) * 0.3; }
        const grow = 1 - Math.pow(1 - Math.min(1, f / 0.35), 3);
        const s = (b.size + (b.max - b.size) * grow) * (f > 0.85 ? 1 - (f - 0.85) / 0.15 * 0.3 : 1);
        // temperature: falls with age; flickers
        b.flick += dt * 25;
        const T = Math.max(0, b.hot * (1 - Math.pow(f, 0.8)) + Math.sin(b.flick) * 0.04);
        heat(T, tmp);
        const glow = T > 0.5 ? 1.25 : 1;                           // hot balls a touch over white for the bloom/rays
        b.rot += dt * 0.6;
        const c = Math.cos(b.rot) * s, sn = Math.sin(b.rot) * s, e = n * 16;
        m[e] = c; m[e + 1] = 0; m[e + 2] = -sn; m[e + 3] = 0;
        m[e + 4] = 0; m[e + 5] = s; m[e + 6] = 0; m[e + 7] = 0;
        m[e + 8] = sn; m[e + 9] = 0; m[e + 10] = c; m[e + 11] = 0;
        m[e + 12] = b.x; m[e + 13] = b.y; m[e + 14] = b.z; m[e + 15] = 1;
        col[n * 3] = tmp[0] * glow; col[n * 3 + 1] = tmp[1] * glow; col[n * 3 + 2] = tmp[2] * glow;
        n++;
      }
      fireMesh.count = n;
      fireMesh.instanceMatrix.needsUpdate = true; fireMesh.instanceColor.needsUpdate = true;
    }
    // burning debris
    for (let i = embers.length - 1; i >= 0; i--) {
      const e = embers[i];
      e.age += dt; e.vy -= 3 * dt;
      e.x += e.vx * dt; e.y += e.vy * dt; e.z += e.vz * dt;
      if (w) w.spawn('fire', e.x, e.y, e.z, { vx: rnd(-0.05, 0.05), vy: rnd(0, 0.1), vz: rnd(-0.05, 0.05), size: rnd(0.012, 0.022), life: rnd(0.12, 0.25) });
      e.smoke -= dt;
      while (e.smoke <= 0 && core && core.smoke) { e.smoke += 0.035; core.smoke('blacksmoke', e.x, e.y, e.z, { size: rnd(0.025, 0.04), grow: 3.5, rise: 0.12, drag: 1.5, life: rnd(2, 3.5), alpha: 0.85, top: COLUMN_TOP }); }
      if (e.y < 0.04 || e.age > 3) {
        if (w) for (let k = 0; k < 6; k++) w.spawn('fire', e.x, 0.05, e.z, { vx: rnd(-0.3, 0.3), vy: rnd(0.2, 0.6), vz: rnd(-0.3, 0.3), g: 1.6, size: rnd(0.012, 0.025), life: rnd(0.3, 0.6) });
        embers.splice(i, 1);
      }
    }
    if (w && embers.length) w.startEffects();
    // the smoke column: thick at first, thinning out
    for (let i = columns.length - 1; i >= 0; i--) {
      const c = columns[i];
      c.age += dt;
      const f = c.age / c.len;
      if (f >= 1) { columns.splice(i, 1); continue; }
      if (c.age < 0.25) continue;                                  // the fireball comes first
      const rate = 30 * (1 - f) + 6;
      c.emit -= dt * rate;
      while (c.emit <= 0 && core && core.smoke) {
        c.emit += 1;
        const a = Math.random() * Math.PI * 2, r = rnd(0, 0.08);
        core.smoke('blacksmoke', c.x + Math.cos(a) * r, c.y + rnd(0, 0.06), c.z + Math.sin(a) * r, {
          vx: Math.cos(a) * 0.05, vy: rnd(0.5, 0.9), vz: Math.sin(a) * 0.05, size: rnd(0.09, 0.16) * (1 - f * 0.5) * c.s, grow: rnd(3, 4.5),
          rise: rnd(0.32, 0.55), drag: 0.7, life: rnd(12, 20), top: COLUMN_TOP, hold: 0.72, alpha: 0.95 });
      }
      // embers still glowing at the foot now and then
      if (w && c.age < 4 && Math.random() < dt * 10) { w.spawn('fire', c.x + rnd(-0.05, 0.05), c.y + 0.02, c.z + rnd(-0.05, 0.05), { vy: rnd(0.2, 0.5), size: rnd(0.015, 0.03), life: rnd(0.2, 0.4) }); w.startEffects(); }
    }
    // light bursts
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i];
      b.t += dt;
      b.strength = 2.2 * Math.exp(-b.t / 0.18) + 0.9 * Math.max(0, 1 - b.t / 1.6);
      b.radius = (0.12 + 0.25 * Math.min(1, b.t / 0.4)) * b.s;
      b.y += dt * 0.15;
      if (b.t > 1.6) { window.scLightBursts && window.scLightBursts.delete(b); bursts.splice(i, 1); }
    }
    // screen shake
    if (canvas) {
      if (shakeAmp > 0.3) {
        shakeT += dt;
        const a = shakeAmp * Math.exp(-shakeT / 0.18);
        if (a < 0.3) { shakeAmp = 0; canvas.style.transform = ''; }
        else canvas.style.transform = `translate(${(rnd(-1, 1) * a).toFixed(1)}px, ${(rnd(-1, 1) * a).toFixed(1)}px)`;
      }
    }
    return balls.length || embers.length || columns.length || bursts.length || shakeAmp > 0;
  }
  // compiled at load, not at the first shot (core 1.16): the rocket with its flame, the fireball
  const whenCore = (fn) => (window.scCore ? fn(window.scCore) : (window.scCoreWaiting = window.scCoreWaiting || []).push(fn));
  whenCore((c) => c.warm && c.warm(() => (classes() && fireBall() ? [rocketModel(), fireMesh] : null)));
  window.scRockets = { fire: (start, d) => launch(start, d), bang: (x, y, z, n, o) => bigBang(x, y, z, n || null, o || {}), stats: () => ({ balls: balls.length, embers: embers.length, columns: columns.length }) };

})();
