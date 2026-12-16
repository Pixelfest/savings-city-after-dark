// ==UserScript==
// @name         Savings City – services
// @namespace    savings-city-tweaks
// @version      1.2
// @description  Life around the public buildings: cars come and go at the petrol stations and car parks, people walk in and out. Ambulances, fire engines, a police patrol and a refuse lorry drive round the city; wound someone and an ambulance comes with its siren on and takes them away; now and then a hearse fetches the dead.
// @match        https://your-savings-city-host.example/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * Needs the core. Works with what's there:
 * - landmarks (1.6): the public buildings – scLandmarks.sites() (entrances, the spots where vehicles
 *   stop: pumps, free parking bays, the station bays) and scLandmarks.vehicle(kind) (the app's car
 *   and van models, box for box). Without it: no visitors, and service vehicles start out of sight
 *   on the road instead of at their station.
 * - residents (2.12): casualties() / collect(id) for the ambulance (the wounded) and the hearse (the dead), visit() / visitNear() /
 *   visiting() for people walking in and out and drivers getting out of their car.
 * - walk mode: the vehicles are shootable (addTarget: CAR_HITS bullets and it stops for good, a
 *   quarter can explode), sirens are loud close to you; explosions (sc:blast) wreck them right next
 *   to them and count as CAR_BLAST_HITS bullets a bit further (dead by then: on fire, then it
 *   explodes); the flamethrower sets them on fire (ignite).
 *
 * Vehicles are our own meshes (one per vehicle, the boxes merged, vertex colours, the app's Lambert),
 * driving our own copy of the road network (the city's roads from the core) on the right-hand lane
 * (LANE). They brake for the app's traffic, each other and you, and never drive through anything:
 * behind something parked they pull out and pass it when the other lane is free (PASS_AFTER), else wait;
 * a queue they wait in. The app's cars wait behind ours (holdTraffic). A vehicle runs a list of tasks
 * (drive / wait / until / call), so every errand – a visit, a call-out, a patrol – is a short script.
 *
 * window.scServices = { vehicles, sites, call(x, z), fire(x, z), stats } (tests).
 */
(function () {
  'use strict';

  // ---------- settings ----------
  const LANE = 0.075;             // right-hand lane: this far right of the road line (the app's lane offset)
  const ROAD_Y = 0.04;            // vehicles stand on the asphalt
  const SPEED = 0.95;             // tiles per second, normal driving (1 tile/s ≈ 72 km/h)
  const SPEED_SIREN = 80 / 72;    // with the siren on: the limit for every vehicle, 80 km/h (the core's maxSpeed)
  const SPEED_LOT = 0.35;         // on a lot, in and out of a bay
  const ACCEL = 1.0, BRAKE = 2.5; // tiles/s²
  const KEEP_GAP = 0.32;          // brakes for a car this far ahead in its lane (car length 0.22)
  const PASS_AFTER = 1.5;         // seconds behind something that stands still before pulling out to pass it
  const PASS_STALL = 8;           // …or behind a car that's only waiting but doesn't move for this long
  const PASS_LOOK = 1.4;          // the other lane must be free this far ahead to pass
  const PASS_SIDE = 0.35;         // tiles per second sideways when pulling out or back in
  const TURN = 9;                 // how fast the heading follows the road (1/s)
  // the ambulance
  const AMBULANCES = 3;           // at most this many out at once
  const CALL_DELAY = [3, 6];      // seconds between someone getting hurt and the ambulance setting off (the dead: no ambulance)
  const GROUP = 1.2;              // casualties this close (tiles) are fetched in one go
  const REACH = 1.6;              // casualties further than this from a road are left lying
  const LOAD_TIME = [1.2, 2];     // seconds per casualty to get them in
  // the fire brigade
  const HEARSES = 1;              // at most this many out at once
  const HEARSE_DELAY = [25, 70];  // seconds a body lies before a hearse comes for it (with the others lying near)
  const HEARSE_SPEED = 0.8;       // tiles per second: no hurry

  const FIRE_ENGINES = 2;
  const FIRE_STAY = [14, 22];     // seconds at a fire, spraying water
  // patrols (no siren) from their station, and the refuse lorry that's always out
  const PATROL_GAP = [35, 90];    // seconds a vehicle stays at its station between rounds
  const PATROL_LENGTH = [8, 18];  // road tiles out
  const GARBAGE = 1;              // refuse lorries driving round
  // visitors at the public buildings
  const VISITOR_CARS = 8;         // cars at the petrol stations and car parks at once (× detail level, up to 2×)
  const VISITOR_EVERY = [2.5, 6]; // seconds between new ones
  const PUMP_STAY = [6, 12];      // seconds at the pump
  const SHOP_STAY = [12, 35];     // seconds in a car park
  const WALKERS = 10;             // people walking in or out of a public building at once
  const WALKER_EVERY = [1.5, 4];  // seconds between new ones
  const SPAWN_ROADS = [5, 12];    // new cars start this many road tiles away (out of sight when you walk)
  // shooting them (walk mode), as walk mode's traffic
  const CAR_HITS = 5;             // bullets before it's dead: it stops for good, whoever's inside runs
  const CAR_EXPLOSIVE = 0.25;     // this share can explode…
  const CAR_EXPLODE_CHANCE = 0.2; // …with this chance per bullet from then on
  const CAR_BLAST_HITS = 2;       // a blast close by (a car going up next to it) counts as this many bullets; dead by then: it catches fire
  const CAR_BLAST_NEAR = 0.3;     // …within this much beyond the reach that blows it up at once
  const CAR_FIRE_FUSE = [4, 7];   // seconds a vehicle on fire burns before it explodes (as the app's cars)
  const SIREN = true;
  const SIREN_VOICES = 3;         // sirens heard at once (the nearest)

  // ---------- small helpers ----------
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const C = () => window.scCore;
  const W = () => window.scWalk;
  const R = () => window.scResidents;
  const L = () => window.scLandmarks;
  const nowS = () => performance.now() / 1000;

  // ---------- the road network ----------
  let adj = null, nodes = [];
  const xy = (n) => n.split(',').map(Number);
  function buildRoads(keys) {
    const a = new Map(), add = (p, q) => { (a.get(p) || a.set(p, []).get(p)).push(q); };
    for (const k of keys || []) {
      const [x, y, t] = String(k).split(','), p = x + ',' + y, q = t === 'h' ? (+x + 1) + ',' + y : x + ',' + (+y + 1);
      if (!Number.isFinite(+x) || !Number.isFinite(+y)) continue;
      add(p, q); add(q, p);
    }
    adj = a; nodes = [...a.keys()];
    siteCache = null;
  }
  // breadth-first: the node path from a to b (null: none)
  function path(a, b) {
    if (!adj || !adj.has(a) || !adj.has(b)) return null;
    if (a === b) return [a];
    const prev = new Map([[a, null]]), q = [a];
    for (let i = 0; i < q.length; i++) {
      const n = q[i];
      for (const m of adj.get(n)) if (!prev.has(m)) { prev.set(m, n); if (m === b) { const out = [b]; let k = n; while (k) { out.push(k); k = prev.get(k); } return out.reverse(); } q.push(m); }
    }
    return null;
  }
  // nodes a given number of road tiles from n (BFS rings)
  function ring(n, lo, hi) {
    const dist = new Map([[n, 0]]), q = [n], out = [];
    for (let i = 0; i < q.length; i++) {
      const p = q[i], d = dist.get(p);
      if (d >= lo) out.push(p);
      if (d >= hi) continue;
      for (const m of adj.get(p) || []) if (!dist.has(m)) { dist.set(m, d + 1); q.push(m); }
    }
    return out;
  }
  const rightOf = (dx, dz) => [-dz, dx];      // the right-hand side of a direction (as the cops' cars)
  // lane points for a node path: on each straight the lane LANE right of the line; at a turn the corner
  function lanePts(ns) {
    const pts = [];
    for (let i = 0; i < ns.length; i++) {
      const [x, z] = xy(ns[i]);
      const dirTo = (p, q) => { const [px, pz] = xy(p), [qx, qz] = xy(q), l = Math.hypot(qx - px, qz - pz) || 1; return [(qx - px) / l, (qz - pz) / l]; };
      const rin = i > 0 ? rightOf(...dirTo(ns[i - 1], ns[i])) : null, rout = i < ns.length - 1 ? rightOf(...dirTo(ns[i], ns[i + 1])) : null;
      let o;
      if (rin && rout) o = Math.abs(rin[0] - rout[0]) < 1e-6 && Math.abs(rin[1] - rout[1]) < 1e-6 ? rin : [rin[0] + rout[0], rin[1] + rout[1]];
      else o = rin || rout || [0, 0];
      pts.push([x + o[0] * LANE, z + o[1] * LANE]);
    }
    return pts;
  }
  // the road edge (a, b) that a point on a road line lies on, with a → b chosen so that `side` (a
  // direction) is on the right; null when there's no road there
  function edgeAt(px, pz, side) {
    if (!adj) return null;
    const fx = Math.floor(px + 1e-6), fz = Math.floor(pz + 1e-6), cand = [];
    const onX = Math.abs(pz - Math.round(pz)) < 0.02, onZ = Math.abs(px - Math.round(px)) < 0.02;
    if (onX) cand.push([fx + ',' + Math.round(pz), (fx + 1) + ',' + Math.round(pz)]);
    if (onZ) cand.push([Math.round(px) + ',' + fz, Math.round(px) + ',' + (fz + 1)]);
    for (const [a, b] of cand) {
      if (!adj.has(a) || !(adj.get(a) || []).includes(b)) continue;
      const [ax, az] = xy(a), [bx, bz] = xy(b), r = rightOf(bx - ax, bz - az);
      return side && r[0] * side[0] + r[1] * side[1] < 0 ? { a: b, b: a } : { a, b };
    }
    return null;
  }
  // the nearest point on any road line to (x, z): { a, b, t, d, px, pz }
  function nearestEdge(x, z, maxD = 2) {
    let best = null;
    for (let gx = Math.floor(x) - 2; gx <= Math.floor(x) + 2; gx++) for (let gz = Math.floor(z) - 2; gz <= Math.floor(z) + 2; gz++) {
      const a = gx + ',' + gz;
      for (const b of adj.get(a) || []) {
        const [ax, az] = xy(a), [bx, bz] = xy(b), dx = bx - ax, dz = bz - az;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
        const px = ax + dx * t, pz = az + dz * t, d = Math.hypot(x - px, z - pz);
        if (d <= maxD && (!best || d < best.d)) best = { a, b, t, d, px, pz };
      }
    }
    return best;
  }
  // A drive on the road: from point F on edge (A → B) to point T on edge (Cn → D), in the lane.
  // Returns the lane points (null: no way).
  function roadPts(A, B, F, Cn, D, T) {
    const [ax, az] = xy(A), [bx, bz] = xy(B), [cx, cz] = xy(Cn), [dx, dz] = xy(D);
    const laneAt = (p, q, P) => { const [px, pz] = xy(p), [qx, qz] = xy(q), l = Math.hypot(qx - px, qz - pz) || 1, r = rightOf((qx - px) / l, (qz - pz) / l); return [P[0] + r[0] * LANE, P[1] + r[1] * LANE]; };
    if (A === Cn && B === D) {
      const along = (P) => (P[0] - ax) * (bx - ax) + (P[1] - az) * (bz - az);
      if (along(T) >= along(F) - 1e-6) return [laneAt(A, B, F), laneAt(A, B, T)];
    }
    let ns = path(B, Cn);
    if (!ns) return null;
    ns = [A, ...ns, D];
    // no U-turn on the spot at the start (B → A again): fine, lanePts makes it a turn round the line
    const pts = lanePts(ns);
    pts[0] = laneAt(A, B, F);
    pts[pts.length - 1] = laneAt(Cn, D, T);
    void cx; void cz; void dx; void dz;
    return pts;
  }

  // ---------- vehicle models ----------
  let K = null;
  const geoCache = new Map();
  const FALLBACK = { sedan: [[-0.11, 0.022, -0.0525, 0.22, 0.045, 0.105, '#4f8fd8'], [-0.055, 0.067, -0.0445, 0.1, 0.04, 0.089, '#5fe0d8']] };
  function boxesOf(kind, color) {
    const l = L();
    if (l && typeof l.vehicle === 'function') return l.vehicle(kind, color);
    return FALLBACK.sedan;
  }
  function geometryOf(kind, color) {
    const key = kind + '|' + (color || '');
    if (geoCache.has(key)) return geoCache.get(key);
    const P = [], N = [], Cc = [];
    for (const [x0, y0, z0, w, h, d, hex] of boxesOf(kind, color)) {
      const c = new K.Color(hex), x1 = x0 + w, y1 = y0 + h, z1 = z0 + d;
      const quad = (a, b, cc, e, n, sh) => { for (const v of [a, b, cc, a, cc, e]) { P.push(...v); N.push(...n); Cc.push(c.r * sh, c.g * sh, c.b * sh); } };
      quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], 1); quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], 1);
      quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], 1); quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], 1);
      quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], 1);
    }
    const g = new K.Geometry();
    g.setAttribute('position', new K.Attr(new Float32Array(P), 3));
    g.setAttribute('normal', new K.Attr(new Float32Array(N), 3));
    g.setAttribute('color', new K.Attr(new Float32Array(Cc), 3));
    g.computeBoundingBox();
    geoCache.set(key, g);
    return g;
  }
  let lambert = null;
  const LIGHTS = { ambulance: [0.1, 0.165], firetruck: [0.11, 0.165], police: [-0.005, 0.124] };
  function makeMesh(kind, color) {
    if (!lambert) lambert = new K.Lambert({ vertexColors: true });
    const m = new K.Mesh(geometryOf(kind, color), lambert);
    m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.name = 'sc-services';
    m.userData.scServices = true;
    if (LIGHTS[kind]) {                                          // flashing lights on the roof
      const [lx, ly] = LIGHTS[kind];
      const lamp = (hex, z) => { const b = new K.Mesh(lightGeo(), new K.Basic({ color: hex })); b.scale.set(0.028, 0.016, 0.026); b.position.set(lx, ly + 0.008, z); b.visible = false; m.add(b); return b; };
      m.userData.lights = kind === 'police' ? [lamp('#ff2a2a', -0.016), lamp('#2a6bff', 0.016)] : [lamp('#2a6bff', -0.02), lamp('#2a6bff', 0.02)];
    }
    return m;
  }
  let lightG = null;
  function lightGeo() {
    if (lightG) return lightG;
    const P = [], N = [], h = 0.5;
    const quad = (a, b, c, e, n) => { for (const v of [a, b, c, a, c, e]) { P.push(...v); N.push(...n); } };
    quad([-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h], [0, 0, 1]); quad([h, -h, -h], [-h, -h, -h], [-h, h, -h], [h, h, -h], [0, 0, -1]);
    quad([h, -h, h], [h, -h, -h], [h, h, -h], [h, h, h], [1, 0, 0]); quad([-h, -h, -h], [-h, -h, h], [-h, h, h], [-h, h, -h], [-1, 0, 0]);
    quad([-h, h, h], [h, h, h], [h, h, -h], [-h, h, -h], [0, 1, 0]);
    lightG = new K.Geometry();
    lightG.setAttribute('position', new K.Attr(new Float32Array(P), 3)); lightG.setAttribute('normal', new K.Attr(new Float32Array(N), 3));
    return lightG;
  }
  // the vehicle's size (half length, height, half width) for hit tests and braking
  const sizeOf = (kind) => kind === 'hearse' ? [0.185, 0.13, 0.055] : (kind === 'ambulance' || kind === 'firetruck' || kind === 'garbage' || kind === 'van' || kind === 'tanker' ? [0.19, 0.22, 0.06] : [0.115, 0.13, 0.055]);

  // ---------- vehicles ----------
  // { id, kind, role ('visitor' | 'ambulance' | 'fire' | 'police' | 'garbage'), mesh, x, z, h, speed,
  //   tasks: [{ type: 'drive', legs } | { type: 'wait', t } | { type: 'until', fn } | { type: 'call', fn }],
  //   legs: current drive legs [{ pts, i, rev, max }], siren, flash, hits, dead, wreck, home (spot) }
  const vehicles = [];
  let idCounter = 0;
  function addVehicle(kind, role, x, z, h, color) {
    const c = C();
    if (!K || !c || !c.scene) return null;
    const v = { id: ++idCounter, kind, role, x, z, h, speed: 0, tasks: [], siren: false, flash: false, hits: 0, blocked: 0, born: nowS() };
    v.mesh = makeMesh(kind, color);
    c.scene.add(v.mesh);
    place(v);
    vehicles.push(v);
    return v;
  }
  function removeVehicle(v) {
    const i = vehicles.indexOf(v); if (i >= 0) vehicles.splice(i, 1);
    if (v.mesh) v.mesh.removeFromParent();
    v.gone = true;
    freeSpot(v);
  }
  // into a crater (core): the core takes the mesh and lets it fall; for us the vehicle is gone
  function fallIn(v, cr) {
    for (const l of (v.mesh && v.mesh.userData.lights) || []) l.visible = false;
    const crew = v.dead || v.wreck ? 0 : 1 + (v.role === 'fire' || v.role === 'ambulance' ? 1 : 0);
    cr.fall(v.mesh, { x: v.x, y: ROAD_Y - 0.002, z: v.z, h: v.h, v: v.speed, hard: (x, z) => { for (let n = 0; n < crew; n++) window.dispatchEvent(new CustomEvent('sc:kill', { detail: { x, z, cause: 'fall', who: 'occupant' } })); } });
    offCall(v);
    const i = vehicles.indexOf(v); if (i >= 0) vehicles.splice(i, 1);
    v.gone = true; v.tasks.length = 0; v.siren = false; v.flash = false;
    freeSpot(v);
  }
  function place(v) {
    v.mesh.position.set(v.x, ROAD_Y - 0.002, v.z);
    v.mesh.rotation.y = -v.h;
  }
  // a drive leg: follow pts ([x, z] …), forwards or backwards (rev: reversing), at most max tiles/s
  const leg = (pts, o = {}) => ({ pts, i: 0, rev: !!o.rev, max: o.max || SPEED, stop: o.stop !== false });

  function stepVehicle(v, dt, t) {
    if (v.wreck) { stepWreck(v, dt, t); return; }
    // lights
    const lights = v.mesh.userData.lights;
    if (lights) { const on = v.flash && Math.floor(t * 5) % 2; lights[0].visible = v.flash && !!on; lights[1].visible = v.flash && !on; }
    if (v.burnUntil) stepBurn(v, dt, t);
    if (v.dead) return;
    let task = v.tasks[0];
    while (task) {
      if (task.type === 'call') { v.tasks.shift(); try { task.fn(v); } catch (e) { console.warn('[services] task', e); } if (v.gone) return; task = v.tasks[0]; continue; }
      if (task.type === 'wait') { task.t -= dt; if (task.t > 0) return; v.tasks.shift(); task = v.tasks[0]; continue; }
      if (task.type === 'until') { let ok = true; try { ok = task.fn(v); } catch (e) { ok = true; } if (!ok) return; v.tasks.shift(); task = v.tasks[0]; continue; }
      if (task.type === 'drive') { if (drive(v, task, dt, t)) { v.tasks.shift(); task = v.tasks[0]; continue; } return; }
      v.tasks.shift(); task = v.tasks[0];
    }
  }
  // moves along the drive task's legs; true when the last one is done
  function drive(v, task, dt, t) {
    const lg = task.legs[0];
    if (!lg) return true;
    if (v.px === undefined) { v.px = v.x; v.pz = v.z; v.off = 0; v.offWant = 0; }
    if (lg.i >= lg.pts.length) { task.legs.shift(); if (lg.stop) v.speed = 0; return !task.legs.length; }
    // the distance left on this leg (to brake for its end)
    let left = 0, px = v.px, pz = v.pz;
    for (let i = lg.i; i < lg.pts.length; i++) { left += Math.hypot(lg.pts[i][0] - px, lg.pts[i][1] - pz); [px, pz] = lg.pts[i]; }
    let want = Math.min(lg.max, lg.stop ? Math.sqrt(2 * BRAKE * left) + 0.05 : lg.max);
    // Traffic: brake for whatever is in front in the lane we're in (the app's cars, ours, you). Never
    // through it: behind something that stands still we wait, and after PASS_AFTER s pull out into
    // the other lane to go round it when nothing comes the other way (as the app's cars pass parked
    // ones), and back in once past it.
    if (!lg.rev) {
      const fx = Math.cos(v.h), fz = Math.sin(v.h), mine = sizeOf(v.kind)[0];
      const others = [];
      // parked for good or a while (a wreck, a car left standing, one of ours loading): pass it soon;
      // a car that's only waiting (a queue, a junction): only when it hasn't moved for PASS_STALL s
      for (const c of trafficList()) if (c && Number.isFinite(c.x)) others.push({ x: c.x, z: c.z, h: c.heading, still: c.parked === Infinity || c.parked > 1, len: 0.11 });
      for (const o of vehicles) if (o !== v && !o.gone) others.push({ x: o.x, z: o.z, h: o.h, ours: o.id, still: !!o.dead || (o.speed < 0.05 && !!o.tasks[0] && o.tasks[0].type !== 'drive'), len: sizeOf(o.kind)[0] });
      const W0 = W(); if (W0 && W0.walking && W0.player && !(window.scDrive && window.scDrive.driving)) others.push({ x: W0.player.x, z: W0.player.z, still: true, len: 0.03, you: true });
      // lateral: + to the right of our heading; our own lane is lateral −v.off from where we are
      let gap = Infinity, block = null, laneBusy = false, oncoming = false;
      for (const o of others) {
        const dx = o.x - v.x, dz = o.z - v.z, ahead = dx * fx + dz * fz, side = -dx * fz + dz * fx;
        if (ahead > 0.02 && ahead < KEEP_GAP + mine + o.len + 0.1 && Math.abs(side) < 0.07) {
          const g = ahead - mine - o.len;
          if (g < gap) { gap = g; block = o; }
        }
        // crossing in front of us (a junction): wait for it (two of ours: the younger one waits)
        else if (Number.isFinite(o.h) && !o.still && !(o.ours > v.id) && ahead > 0.02 && ahead < mine + 0.25 && Math.abs(side) < 0.2 && Math.abs(Math.cos(o.h) * fx + Math.sin(o.h) * fz) < 0.5) gap = Math.min(gap, Math.max(0, ahead - mine - 0.06));
        // our own lane, beside and just ahead (while passing: may we pull back in?)
        const sideLane = side - v.off;
        if (Math.abs(sideLane) < 0.07 && ahead > -(mine + o.len + 0.08) && ahead < mine + o.len + 0.25) laneBusy = true;
        // the other lane ahead: something coming towards us?
        const sideOther = side + 2 * LANE - v.off;
        const towards = Number.isFinite(o.h) ? Math.cos(o.h) * fx + Math.sin(o.h) * fz < 0 : true;
        if (Math.abs(sideOther) < 0.09 && ahead > -(mine + o.len) && ahead < PASS_LOOK && (towards || ahead < mine + o.len + 0.2)) oncoming = true;
      }
      if (gap < KEEP_GAP) {
        want = Math.min(want, Math.max(0, (gap - 0.04) * 3));
        if (block && v.speed < 0.1) v.blocked += dt; else v.blocked = 0;
        if (v.offWant === 0 && v.blocked > (block && block.still ? PASS_AFTER : PASS_STALL) && !oncoming && left > 0.6) { v.offWant = 2 * LANE; v.blocked = 0; }
      } else v.blocked = 0;
      if (v.offWant > 0) {
        if (oncoming && v.off < LANE) v.offWant = 0;               // something's coming after all: stay in
        else if (!laneBusy && v.off > LANE * 1.5 && gap === Infinity) v.offWant = 0;   // past it: back in
        if (v.offWant > 0 && oncoming) want = Math.min(want, 0.1); // half out, something coming: hold
      }
    } else v.offWant = 0;
    want = Math.min(want, SPEED_SIREN);                             // 80 km/h at most
    if (v.speed < want) v.speed = Math.min(want, v.speed + ACCEL * dt); else v.speed = Math.max(want, v.speed - BRAKE * 1.6 * dt);
    let step = v.speed * dt;
    while (step > 0 && lg.i < lg.pts.length) {
      const [tx, tz] = lg.pts[lg.i], dx = tx - v.px, dz = tz - v.pz, l = Math.hypot(dx, dz);
      if (l > 1e-5) {
        let want = Math.atan2(dz, dx); if (lg.rev) want += Math.PI;
        let dh = want - v.h; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
        v.h += l < 0.02 ? 0 : dh * Math.min(1, TURN * dt * Math.max(0.6, v.speed));
      }
      if (l <= step) { v.px = tx; v.pz = tz; step -= l; lg.i++; continue; }
      v.px += (dx / l) * step; v.pz += (dz / l) * step; step = 0;
    }
    // sideways towards the lane it wants (pulling out to pass, back in), at walking pace
    const sd = Math.min(Math.abs(v.offWant - v.off), PASS_SIDE * dt * Math.max(0.3, Math.min(1, v.speed)));
    v.off += Math.sign(v.offWant - v.off) * sd;
    v.x = v.px + Math.sin(v.h) * v.off; v.z = v.pz - Math.cos(v.h) * v.off;   // (left of the heading)
    place(v);
    return false;
  }
  // The app's traffic doesn't know our vehicles: a car about to run into one waits behind it (a
  // short `parked` countdown, which the app's cars respect), like it queues behind its own.
  function holdTraffic() {
    for (const c of trafficList()) {
      if (!c || c.parked === Infinity || !Number.isFinite(c.heading)) continue;
      const fx = Math.cos(c.heading), fz = Math.sin(c.heading);
      for (const v of vehicles) {
        if (v.gone || v.dead) continue;                       // (not behind a wreck: they would wait for good)
        const dx = v.x - c.x, dz = v.z - c.z, ahead = dx * fx + dz * fz;
        // in its lane ahead, or close by in its way while it turns in at a junction
        if (ahead <= 0 || ahead > sizeOf(v.kind)[0] + 0.3 || Math.abs(-dx * fz + dz * fx) > (ahead < sizeOf(v.kind)[0] + 0.15 ? 0.12 : 0.07)) continue;
        c.parked = Math.max(c.parked || 0, 0.3);
        break;
      }
    }
  }
  const trafficList = () => { const c = C(); const tr = c && typeof c.traffic === 'function' ? c.traffic() : null; return Array.isArray(tr) ? tr : []; };

  // ---------- getting about: out of a spot, along the roads, into a spot ----------
  // A vehicle's place on the road network once it's on the road: { A, B, F } (F on edge A → B).
  // A spot on a site: its front edge is found by edgeAt (the lot on the right of the way in).
  function frontOf(site, lx) {
    const [fx, fz] = site.world(lx, 0), [ix, iz] = site.world(lx, 1);
    const e = edgeAt(fx, fz, [ix - fx, iz - fz]);
    return e ? { A: e.a, B: e.b, F: [fx, fz] } : null;
  }
  // legs out of a spot onto the road (ending in the lane, heading for B); null if the lot has no road
  function legsOut(v, site, spot) {
    const lx = spot.kind === 'pump' ? Math.min(site.w - 0.3, 1.45) : spot.lx, fr = frontOf(site, lx);
    if (!fr) return null;
    const legs = [];
    if (spot.kind === 'pump') legs.push(leg([site.world(lx, spot.lz), site.world(lx, 0.2)], { max: SPEED_LOT, stop: false }));
    else {
      // parked nose-in (heading into the lot): back out first; nose to the road: drive out
      const [ix, iz] = site.world(spot.lx, 1), [ox, oz] = site.world(spot.lx, 0), intoLot = Math.cos(v.h) * (ix - ox) + Math.sin(v.h) * (iz - oz) > 0;
      if (intoLot) legs.push(leg([site.world(spot.lx, 0.24)], { rev: true, max: SPEED_LOT * 0.7 }));
      else legs.push(leg([site.world(spot.lx, 0.2)], { max: SPEED_LOT, stop: false }));
    }
    const [ax, az] = xy(fr.A), [bx, bz] = xy(fr.B), l = Math.hypot(bx - ax, bz - az) || 1, r = rightOf((bx - ax) / l, (bz - az) / l);
    // into the lane, a little way along it
    const on = [fr.F[0] + r[0] * LANE + (bx - ax) / l * 0.12, fr.F[1] + r[1] * LANE + (bz - az) / l * 0.12];
    legs.push(leg([on], { max: SPEED_LOT * 1.4, stop: false }));
    return { legs, at: { A: fr.A, B: fr.B, F: [fr.F[0] + (bx - ax) / l * 0.12, fr.F[1] + (bz - az) / l * 0.12] } };
  }
  // legs from a road position to a spot on a site (into the lot, along its way in); null: no way
  function legsIn(from, site, spot, max) {
    const lxIn = spot.kind === 'pump' ? 0.22 : spot.lx, fr = frontOf(site, lxIn);
    if (!fr) return null;
    const road = roadPts(from.A, from.B, from.F, fr.A, fr.B, fr.F);
    if (!road) return null;
    const legs = [leg(road, { max, stop: false })];
    if (spot.kind === 'pump') legs.push(leg([site.world(0.24, 0.2), site.world(0.3, spot.lz), [spot.x, spot.z]], { max: SPEED_LOT }));
    else legs.push(leg([site.world(spot.lx, 0.16), [spot.x, spot.z]], { max: SPEED_LOT }));
    return legs;
  }
  // from a road position to a point T near the roads (the casualty, the fire): stops in the lane next to it
  function legsTo(from, x, z, max) {
    const e = nearestEdge(x, z, REACH);
    if (!e) return null;
    // the side of the road the point is on: on the right of the way there
    const [ax, az] = xy(e.a), [bx, bz] = xy(e.b), r = rightOf(bx - ax, bz - az), s = r[0] * (x - e.px) + r[1] * (z - e.pz);
    const [Cn, D] = s >= 0 ? [e.a, e.b] : [e.b, e.a];
    const pts = roadPts(from.A, from.B, from.F, Cn, D, [e.px, e.pz]);
    if (!pts) return null;
    return { legs: [leg(pts, { max })], at: { A: Cn, B: D, F: [e.px, e.pz] } };
  }
  // from a road position to a node far away (then gone)
  function legsAway(from, lo = SPAWN_ROADS[0], hi = SPAWN_ROADS[1]) {
    const far = ring(from.B, lo, hi);
    if (!far.length) return null;
    const end = pickHidden(far);
    const ns = path(from.B, end);
    if (!ns) return null;
    const last = (adj.get(end) || []).find((m) => m !== ns[ns.length - 2]) || ns[ns.length - 2];
    const pts = roadPts(from.A, from.B, from.F, end, last || end, xy(end));
    return pts ? [leg(pts, { max: SPEED, stop: false })] : null;
  }
  // a road node, preferably out of your sight (behind you) when you walk
  function pickHidden(list) {
    const w = W(), pl = w && w.walking ? w.player : null;
    if (!pl) return pick(list);
    const fx = -Math.sin(pl.yaw), fz = -Math.cos(pl.yaw);
    const hidden = list.filter((n) => { const [x, z] = xy(n), dx = x - pl.x, dz = z - pl.z, l = Math.hypot(dx, dz) || 1; return (dx * fx + dz * fz) / l < 0.2 || l > 6; });
    return pick(hidden.length ? hidden : list);
  }
  // a start on the road: a node a few road tiles from n, out of sight; { A, B, F, h }
  function startNear(n, lo = SPAWN_ROADS[0], hi = SPAWN_ROADS[1]) {
    const list = ring(n, lo, hi);
    if (!list.length) return null;
    const A = pickHidden(list), towards = path(A, n), B = towards && towards[1] ? towards[1] : (adj.get(A) || [])[0];
    if (!B) return null;
    const [ax, az] = xy(A), [bx, bz] = xy(B);
    return { A, B, F: [ax, az], h: Math.atan2(bz - az, bx - ax) };
  }
  function nodeNear(x, z) {
    let best = null, bd = Infinity;
    for (const n of nodes) { const [nx, nz] = xy(n), d = Math.hypot(nx - x, nz - z); if (d < bd) { bd = d; best = n; } }
    return best;
  }
  const laneStart = (st) => { const [ax, az] = xy(st.A), [bx, bz] = xy(st.B), l = Math.hypot(bx - ax, bz - az) || 1, r = rightOf((bx - ax) / l, (bz - az) / l); return [st.F[0] + r[0] * LANE, st.F[1] + r[1] * LANE]; };

  // ---------- sites (the landmarks script's public buildings) ----------
  let siteCache = null, siteAt = 0;
  function sites() {
    const t = nowS();
    if (siteCache && t - siteAt < 2) return siteCache;
    siteAt = t;
    const l = L();
    siteCache = l && typeof l.sites === 'function' ? l.sites() : [];
    // keep the spots' state (taken) between reads: the same objects while the building stands
    return siteCache;
  }
  const taken = new Map();          // spot key → vehicle
  const spotKey = (site, s) => site.id + '|' + s.kind + '|' + s.lx.toFixed(2) + ',' + s.lz.toFixed(2);
  const free = (site, s) => { const v = taken.get(spotKey(site, s)); return !v || v.gone; };
  function takeSpot(v, site, s) { freeSpot(v); taken.set(spotKey(site, s), v); v.spot = { key: spotKey(site, s) }; }
  function freeSpot(v) { if (v.spot) { if (taken.get(v.spot.key) === v) taken.delete(v.spot.key); v.spot = null; } }

  // ---------- visitors: cars to the pumps and car parks, people in and out ----------
  let nextVisitor = 0, nextWalker = 0;
  const visitorCount = () => vehicles.filter((v) => v.role === 'visitor' && !v.dead && !v.wreck).length;
  function visitorCap() { const c = C(); const f = c && c.detail ? c.detail().level || 3 : 3; return Math.round(VISITOR_CARS * Math.min(2, 0.5 + f / 4)); }
  function spawnVisitor() {
    const all = [];
    for (const site of sites()) for (const s of site.spots || []) if ((s.kind === 'pump' || s.kind === 'bay') && free(site, s)) all.push([site, s]);
    if (!all.length) return false;
    const [site, s] = pick(all);
    const fr = frontOf(site, s.kind === 'pump' ? 0.22 : s.lx);
    if (!fr) return false;
    const st = startNear(fr.A);
    if (!st) return false;
    const legs = legsIn(st, site, s, SPEED);
    if (!legs) return false;
    const [x, z] = laneStart(st);
    const v = addVehicle(Math.random() < 0.12 ? 'sport' : Math.random() < 0.08 ? 'van' : 'sedan', 'visitor', x, z, st.h);
    if (!v) return false;
    takeSpot(v, site, s);
    const stay = s.kind === 'pump' ? PUMP_STAY : SHOP_STAY;
    let driver = -1;
    v.tasks.push({ type: 'drive', legs });
    v.tasks.push({ type: 'call', fn: () => {
      v.h = s.h + (s.kind === 'pump' ? 0 : Math.PI);           // (nose-in in a bay)
      place(v); v.crew = false;                                  // nobody inside while the driver is away
      // the driver gets out and walks in (at the pumps: to the shop and back)
      const res = R(), ent = site.entrance;
      if (!res || typeof res.visit !== 'function' || !ent) return;
      const sx = -Math.sin(v.h), sz = Math.cos(v.h), door = [v.x + sx * 0.08, v.z + sz * 0.08];
      driver = res.visit([door, site.world(ent.x, Math.max(0.3, ent.z - 0.25)), site.world(ent.x, ent.z - 0.01)], 'gone', 0.4);
    } });
    v.tasks.push({ type: 'wait', t: rnd(...stay) });
    v.tasks.push({ type: 'call', fn: () => {
      const res = R(), ent = site.entrance;
      if (!res || typeof res.visit !== 'function' || !ent || driver < 0) { driver = -1; return; }
      const sx = -Math.sin(v.h), sz = Math.cos(v.h), door = [v.x + sx * 0.08, v.z + sz * 0.08];
      driver = res.visit([site.world(ent.x, ent.z - 0.01), site.world(ent.x, Math.max(0.3, ent.z - 0.25)), door], 'gone');
    } });
    v.tasks.push({ type: 'until', fn: () => { const res = R(); if (driver < 0 || !res || !res.visiting) return true; const st2 = res.visiting(driver); if (st2 === 'lost') { v.abandoned = true; return true; } return st2 === 'done'; } });
    v.tasks.push({ type: 'call', fn: () => {
      if (v.abandoned) { v.tasks.length = 0; return; }           // the driver never came back: the car stays
      v.crew = true;
      const out = legsOut(v, site, s);
      freeSpot(v);
      if (!out) { removeVehicle(v); return; }
      const away = legsAway(out.at) || [];
      v.tasks.unshift({ type: 'drive', legs: [...out.legs, ...away] }, { type: 'call', fn: () => removeVehicle(v) });
    } });
    return true;
  }
  // people walking into a public building (someone from the sidewalk) or out of it (off along the sidewalk)
  const WALK_KINDS = new Set(['townhall', 'school', 'church', 'mosque', 'library', 'cinema', 'hospital', 'supermarket', 'discounter', 'furniture', 'burger', 'chicken', 'fastfood', 'petrol', 'sportshall', 'market', 'pool', 'shop', 'cafe', 'kiosk', 'police', 'firestation', 'stadium', 'tower', 'garage']);
  const walkers = [];
  function spawnWalker() {
    const res = R();
    if (!res || typeof res.visit !== 'function') return false;
    const list = sites().filter((s) => s.entrance && WALK_KINDS.has(s.kind) && frontOf(s, s.entrance.x));
    if (!list.length) return false;
    const site = pick(list), ent = site.entrance, side = Math.random() < 0.5 ? -1 : 1;
    const door = site.world(ent.x, ent.z - 0.01), walk = site.world(ent.x, 0.205), off = site.world(ent.x + side * rnd(0.3, 0.6), 0.205);
    let id = -1;
    if (Math.random() < 0.5 && typeof res.visitNear === 'function') id = res.visitNear(walk[0], walk[1], 1.2, [walk, site.world(ent.x, Math.max(0.3, ent.z - 0.2)), door], 'gone');   // someone passing goes in
    if (id < 0) id = res.visit([door, site.world(ent.x, Math.max(0.3, ent.z - 0.2)), walk, off], 'walk', 0);                    // someone comes out
    if (id >= 0) walkers.push(id);
    return id >= 0;
  }

  // ---------- service vehicles: stations, patrols, call-outs ----------
  // at home at its station's spot (or, without one, nowhere: it's made when needed and gone after)
  const services = [];              // { v, role, kind, site, spot, busy, nextPatrol }
  function stationsOf(kind) { const out = []; for (const site of sites()) for (const s of site.spots || []) if (s.kind === kind) out.push([site, s]); return out; }
  // service vehicles standing at their stations (made when a station appears, dropped when it goes)
  function syncStations() {
    for (const [kind, role] of [['ambulance', 'ambulance'], ['firetruck', 'fire'], ['police', 'police']]) {
      if (role === 'police' && !copsOn()) continue;
      for (const [site, s] of stationsOf(kind)) {
        if (services.some((q) => q.key === spotKey(site, s)) || !free(site, s)) continue;
        const v = addVehicle(kind, role, s.x, s.z, s.h);
        if (!v) continue;
        takeSpot(v, site, s);
        services.push({ v, role, kind, site, spot: s, key: spotKey(site, s), busy: false, nextPatrol: nowS() + rnd(...PATROL_GAP) });
      }
    }
    // a station that's gone (blown up, moved): its vehicles that are at home go with it
    const keys = new Set(); for (const site of sites()) for (const s of site.spots || []) keys.add(spotKey(site, s));
    for (let i = services.length - 1; i >= 0; i--) {
      const q = services[i];
      if (q.v.gone || q.v.dead || q.v.wreck) services.splice(i, 1);               // shot or blown up: a new one comes when the bay is free
      else if (!keys.has(q.key) && !q.busy) { removeVehicle(q.v); services.splice(i, 1); }
    }
  }
  const copsOn = () => { const c = C(); return !c || !c.settings || c.settings.get('cops') !== false; };
  // send a vehicle of this role out on an errand: run(v, from) adds its tasks and returns true.
  // From its station if one is free, else a new one from out of sight (gone when done).
  function dispatch(role, kind, run) {
    const home = services.find((q) => q.role === role && !q.busy && !q.v.dead && !q.v.wreck && !q.v.gone && q.v.tasks.length === 0);
    if (home) {
      const v = home.v, out = legsOut(v, home.site, home.spot);
      if (!out) return false;
      home.busy = true; freeSpot(v);
      v.tasks.push({ type: 'drive', legs: out.legs });
      const ok = run(v, out.at, () => goHome(home));
      if (!ok) { v.tasks.length = 0; home.busy = false; takeSpot(v, home.site, home.spot); return false; }
      return true;
    }
    return false;
  }
  // back to the station, into its spot (nose in), not busy any more
  function goHome(home) {
    const v = home.v;
    v.tasks.push({ type: 'call', fn: () => {
      const legs = v.at ? legsIn(v.at, home.site, home.spot, v.siren ? SPEED_SIREN : SPEED) : null;
      if (!legs) { removeVehicle(v); const i = services.indexOf(home); if (i >= 0) services.splice(i, 1); return; }
      takeSpot(v, home.site, home.spot);
      v.tasks.unshift({ type: 'drive', legs }, { type: 'call', fn: () => { v.siren = false; v.flash = false; home.busy = false; v.speed = 0; home.nextPatrol = nowS() + rnd(...PATROL_GAP); } });
    } });
  }
  // a vehicle from out of sight (no station free): drives the errand, then off and gone
  function fromAfar(kind, role, x, z, run, speed) {
    const n = nodeNear(x, z);
    if (!n) return false;
    const st = startNear(n);
    if (!st) return false;
    const [lx, lz] = laneStart(st);
    const v = addVehicle(kind, role, lx, lz, st.h);
    if (!v) return false;
    const ok = run(v, st, () => v.tasks.push({ type: 'call', fn: () => {
      if (role !== 'ambulance') { v.siren = false; v.flash = false; }
      const away = v.at && legsAway(v.at); if (!away) { removeVehicle(v); return; }
      if (speed || v.siren) for (const lg of away) lg.max = v.siren ? SPEED_SIREN : speed;   // (never above SPEED_SIREN)
      v.tasks.unshift({ type: 'drive', legs: away }, { type: 'call', fn: () => removeVehicle(v) });
    } }));
    if (!ok) { removeVehicle(v); return false; }
    return true;
  }

  function offCall(v) {
    if (v.onCall === 'ambulance') ambulancesOut = Math.max(0, ambulancesOut - 1);
    if (v.onCall === 'fire') enginesOut = Math.max(0, enginesOut - 1);
    if (v.onCall === 'hearse') hearsesOut = Math.max(0, hearsesOut - 1);
    v.onCall = null;
  }
  // The ambulance comes for the wounded (siren on there and back), the hearse now and then for the
  // dead (no hurry, no siren). Both stop in the lane next to them and take them in one by one: only
  // who's still there, next to it (someone hurt may have run on: a later run fetches them).
  const assigned = new Set(), firstSeen = new Map();
  let ambulancesOut = 0, hearsesOut = 0;
  function collectRun(group, hearse) {
    const cx = group.reduce((a, c) => a + c.x, 0) / group.length, cz = group.reduce((a, c) => a + c.z, 0) / group.length;
    const run = (v, from, back) => {
      const to = legsTo(from, cx, cz, hearse ? HEARSE_SPEED : SPEED_SIREN);
      if (!to) return false;
      if (hearse) { hearsesOut++; v.onCall = 'hearse'; }
      else { ambulancesOut++; v.onCall = 'ambulance'; v.role = 'ambulance'; v.siren = true; v.flash = true; }
      for (const c of group) assigned.add(c.id);
      v.tasks.push({ type: 'drive', legs: to.legs });
      v.tasks.push({ type: 'call', fn: () => { v.at = to.at; v.siren = false; } });
      v.tasks.push({ type: 'wait', t: hearse ? 2 : 1 });
      for (const c of group) {
        v.tasks.push({ type: 'wait', t: rnd(...LOAD_TIME) * (hearse ? 1.5 : 1) });
        v.tasks.push({ type: 'call', fn: () => {
          const res = R(); if (!res || !res.collect) return;
          const now = res.casualties().find((q) => q.id === c.id);
          if (c.id >= 0 && (!now || Math.hypot(now.x - v.x, now.z - v.z) > 0.6)) { assigned.delete(c.id); firstSeen.delete(c.id); return; }
          res.collect(c.id);
        } });
      }
      v.tasks.push({ type: 'wait', t: 0.8 });
      v.tasks.push({ type: 'call', fn: () => { if (!hearse) { v.siren = true; v.flash = true; } offCall(v); } });
      back();
      return true;
    };
    if (hearse) return fromAfar('hearse', 'hearse', cx, cz, run, HEARSE_SPEED);
    return dispatch('ambulance', 'ambulance', run) || fromAfar('ambulance', 'ambulance', cx, cz, run);
  }
  function checkCasualties() {
    const res = R();
    if (!res || typeof res.casualties !== 'function') return;
    const t = nowS(), list = res.casualties().filter((c) => !assigned.has(c.id));
    for (const c of list) if (!firstSeen.has(c.id)) firstSeen.set(c.id, t + (c.dead ? rnd(...HEARSE_DELAY) : rnd(...CALL_DELAY)));
    for (const id of [...firstSeen.keys()]) if (assigned.has(id)) firstSeen.delete(id);
    for (const dead of [false, true]) {
      // the wounded once their delay is up; the dead when the first one's is (the others near go along)
      const due = list.filter((c) => !!c.dead === dead);
      const ready = due.filter((c) => firstSeen.get(c.id) <= t);
      while (ready.length && (dead ? hearsesOut < HEARSES : ambulancesOut < AMBULANCES)) {
        const a = ready.shift(), group = [a];
        const pool = dead ? due : ready;
        for (let i = pool.length - 1; i >= 0; i--) if (pool[i] !== a && Math.hypot(pool[i].x - a.x, pool[i].z - a.z) <= GROUP && !group.includes(pool[i])) group.push(pool[i]);
        for (const c of group) { const i = ready.indexOf(c); if (i >= 0) ready.splice(i, 1); }
        if (!collectRun(group, dead)) for (const c of group) assigned.add(c.id);   // nowhere near a road: left lying
      }
    }
  }

  // the fire brigade: to a burning wreck or petrol station, sprays water for a while
  const fires = [];                 // { x, z, t }
  let enginesOut = 0;
  function fireRun(x, z) {
    if (enginesOut >= FIRE_ENGINES) return false;
    const run = (v, from, back) => {
      const to = legsTo(from, x, z, SPEED_SIREN);
      if (!to) return false;
      enginesOut++; v.onCall = 'fire';
      v.siren = true; v.flash = true;
      v.tasks.push({ type: 'drive', legs: to.legs });
      v.tasks.push({ type: 'call', fn: () => { v.at = to.at; v.siren = false; v.spray = { x, z, t: rnd(...FIRE_STAY) }; } });
      v.tasks.push({ type: 'until', fn: () => !v.spray });
      v.tasks.push({ type: 'call', fn: () => { v.flash = false; offCall(v); } });
      back();
      return true;
    };
    return dispatch('fire', 'firetruck', run) || fromAfar('firetruck', 'fire', x, z, run);
  }
  // water in an arc from the truck to the fire (the core's bits, blue)
  function stepSpray(v, dt) {
    const s = v.spray;
    if (!s) return;
    s.t -= dt;
    if (s.t <= 0 || v.dead || v.wreck) { v.spray = null; return; }
    const c = C(); if (!c || !c.bits) return;
    const dx = s.x - v.x, dz = s.z - v.z, l = Math.hypot(dx, dz) || 1, T = Math.max(0.35, l / 1.6);
    for (let k = 0; k < 3; k++) c.bits(v.x, 0.2, v.z, { color: pick(['#9fd4f0', '#c8e8f8', '#7fbfe6']), vx: dx / T + rnd(-0.05, 0.05), vy: 1.5 * T + rnd(-0.1, 0.1), vz: dz / T + rnd(-0.05, 0.05), g: 3, size: rnd(0.004, 0.007), life: T + 0.4, drag: 0, bounce: 0.1 });
  }

  // patrols: now and then a vehicle at its station goes round the block (no siren), and the refuse lorry
  function patrol(home) {
    const v = home.v, out = legsOut(v, home.site, home.spot);
    if (!out) return;
    const far = ring(out.at.B, PATROL_LENGTH[0], PATROL_LENGTH[1]);
    if (!far.length) return;
    const end = pick(far), ns = path(out.at.B, end);
    if (!ns || ns.length < 2) return;
    const pts = roadPts(out.at.A, out.at.B, out.at.F, ns[ns.length - 2], end, xy(end));
    if (!pts) return;
    home.busy = true; freeSpot(v);
    v.tasks.push({ type: 'drive', legs: [...out.legs, leg(pts, { max: SPEED, stop: false })] });
    v.tasks.push({ type: 'call', fn: () => { v.at = { A: ns[ns.length - 2], B: end, F: xy(end) }; } });
    goHome(home);
  }
  function stepGarbage() {
    const have = vehicles.filter((v) => v.role === 'garbage' && !v.dead && !v.wreck).length;
    if (have >= GARBAGE || !nodes.length) return;
    const st = startNear(pick(nodes), 2, 6);
    if (!st) return;
    const [x, z] = laneStart(st);
    const v = addVehicle('garbage', 'garbage', x, z, st.h);
    if (v) { v.at = st; garbageRound(v); }
  }
  // a few road tiles on, a stop at the kerb to empty the bins, again; now and then off and gone
  function garbageRound(v) {
    v.tasks.push({ type: 'call', fn: () => {
      const far = ring(v.at.B, 2, 5);
      const end = far.length ? pick(far) : null, ns = end && path(v.at.B, end);
      if (!ns || ns.length < 2) { removeVehicle(v); return; }
      const pts = roadPts(v.at.A, v.at.B, v.at.F, ns[ns.length - 2], end, xy(end));
      if (!pts) { removeVehicle(v); return; }
      v.tasks.unshift({ type: 'drive', legs: [leg(pts, { max: SPEED * 0.7 })] }, { type: 'call', fn: () => { v.at = { A: ns[ns.length - 2], B: end, F: xy(end) }; } }, { type: 'wait', t: rnd(2, 5) });
      garbageRound(v);
    } });
  }

  // ---------- sirens ----------
  // Two tones (the Dutch "taa-tuu"), per voice; the nearest SIREN_VOICES sirens are heard. Loud close
  // to you when you walk, faint from above.
  const voices = [];                // { osc, gain, v }
  function stepSirens() {
    if (!SIREN) return;
    const c = C(); if (!c || !c.audio) return;
    const w = W(), pl = w && w.walking && w.player ? w.player : null;
    const on = vehicles.filter((v) => v.siren && !v.dead && !v.wreck);
    const dist = (v) => (pl ? Math.hypot(v.x - pl.x, v.z - pl.z) : 8);
    on.sort((a, b) => dist(a) - dist(b));
    const want = on.slice(0, SIREN_VOICES);
    let a;
    try { a = c.audio(); } catch (e) { return; }
    for (const vo of voices) if (!want.includes(vo.v)) { vo.gain.gain.setTargetAtTime(0, a.currentTime, 0.15); vo.v = null; }
    for (const v of want) {
      let vo = voices.find((q) => q.v === v) || voices.find((q) => !q.v);
      if (!vo) {
        if (voices.length >= SIREN_VOICES) continue;
        try {
          const osc = a.createOscillator(), gain = a.createGain(), f = a.createBiquadFilter();
          osc.type = 'square'; f.type = 'lowpass'; f.frequency.value = 2000; gain.gain.value = 0;
          osc.connect(f); f.connect(gain); gain.connect(c.out(a)); osc.start();
          vo = { osc, gain, v: null, phase: Math.random() };
          voices.push(vo);
        } catch (e) { return; }
      }
      vo.v = v;
      const d = dist(v), hi = Math.floor(a.currentTime / 0.65 + vo.phase) % 2, base = v.kind === 'police' ? 1.1 : v.kind === 'firetruck' ? 0.92 : 1;
      vo.osc.frequency.setTargetAtTime((hi ? 587 : 440) * base, a.currentTime, 0.01);
      vo.gain.gain.setTargetAtTime((pl ? 0.1 / (1 + d * d * 0.06) : 0.015), a.currentTime, 0.1);
    }
  }

  // ---------- shot at, blown up ----------
  function hitVehicle(o, d, maxT) {
    let best = null;
    for (const v of vehicles) {
      if (v.wreck || v.gone) continue;
      const [hl, hh, hw] = sizeOf(v.kind), co = Math.cos(v.h), si = Math.sin(v.h), rx = o.x - v.x, rz = o.z - v.z;
      const OO = [rx * co + rz * si, o.y - ROAD_Y, -rx * si + rz * co], DD = [d.x * co + d.z * si, d.y, -d.x * si + d.z * co];
      const lo = [-hl, 0, -hw], hi = [hl, hh, hw];
      let t0 = 0, t1 = best ? best.t : maxT, ok = true;
      for (let k = 0; k < 3 && ok; k++) {
        if (Math.abs(DD[k]) < 1e-12) { if (OO[k] < lo[k] || OO[k] > hi[k]) ok = false; continue; }
        let a = (lo[k] - OO[k]) / DD[k], b = (hi[k] - OO[k]) / DD[k]; if (a > b) [a, b] = [b, a];
        t0 = Math.max(t0, a); t1 = Math.min(t1, b); if (t0 > t1) ok = false;
      }
      if (ok && t0 > 0) best = { t: t0, v };
    }
    return best;
  }
  function shootVehicle(v, d) {
    const w = W();
    if (w && w.impact) { try { w.impact('car', { x: v.x, y: 0.08, z: v.z }, d, null); } catch (e) { /* fine */ } }
    damage(v, 1, d);
  }
  // as the app's cars (walk mode): CAR_HITS and it's dead, one in four can explode from then on
  function damage(v, n, d) {
    if (v.wreck || v.gone) return;
    const before = v.hits;
    v.hits += n;
    if (v.hits >= CAR_HITS && before < CAR_HITS) kill(v, d);
    if (v.hits >= CAR_HITS && v.boom && Math.random() < CAR_EXPLODE_CHANCE) explode(v);
  }
  // on fire (the flamethrower, dead in a blast): it stops, the crew runs off burning, flames and black
  // smoke, and after CAR_FIRE_FUSE seconds it explodes
  function ignite(v) {
    if (v.wreck || v.gone || v.burnUntil) return false;
    const crew = v.crew !== false && !v.dead;
    kill(v, null);
    v.crew = false;
    v.burnUntil = nowS() + rnd(...CAR_FIRE_FUSE); v.fireAt = 0;
    const res = R();
    if (crew && res && res.addRunner) {
      const sx = -Math.sin(v.h), sz = Math.cos(v.h);
      setTimeout(() => { const i = res.addRunner(v.x + sx * 0.08, v.z + sz * 0.08, v.x, v.z); if (i >= 0 && res.ignite) res.ignite(i, v.x, v.z); }, 300);
    }
    return true;
  }
  function stepBurn(v, dt, t) {
    if (v.wreck) { v.burnUntil = 0; return; }
    if (t >= v.burnUntil) { v.burnUntil = 0; explode(v); return; }
    const w = W(), c = C(), [hl] = sizeOf(v.kind);
    v.fireAt = (v.fireAt || 0) - dt;
    while (v.fireAt <= 0) {
      v.fireAt += 0.05;
      const a = rnd(-hl, hl) * 0.8, x = v.x + Math.cos(v.h) * a, z = v.z + Math.sin(v.h) * a;
      if (w && w.spawn) w.spawn('fire', x, 0.1, z, { vx: rnd(-0.1, 0.1), vy: rnd(0.3, 0.7), vz: rnd(-0.1, 0.1), g: -0.2, size: rnd(0.03, 0.06), life: rnd(0.3, 0.6) });
      if (c && c.smoke && Math.random() < 0.3) c.smoke('blacksmoke', x, 0.16, z, { vy: rnd(0.3, 0.5), rise: rnd(0.3, 0.5), size: rnd(0.05, 0.08), life: rnd(3, 5), grow: 5 });
    }
  }
  // dead: stops for good, whoever's inside runs off; one in four can still explode
  function kill(v, d) {
    if (v.dead) return;
    v.dead = true; v.siren = false; v.flash = false; v.spray = null; v.speed = 0; v.tasks.length = 0;
    v.boom = Math.random() < CAR_EXPLOSIVE;
    offCall(v);
    const res = R();
    if (res && res.addRunner && d && v.crew !== false) {
      v.crew = false; const sx = -Math.sin(v.h), sz = Math.cos(v.h); setTimeout(() => res.addRunner(v.x + sx * 0.08, v.z + sz * 0.08, v.x - d.x, v.z - d.z), 350);
    }
  }
  function explode(v) {
    if (v.wreck) return;
    v.dead = true; v.wreck = { t: 0, smokeAt: 0 }; v.siren = false; v.flash = false; v.spray = null; v.tasks.length = 0;
    offCall(v); freeSpot(v);
    const x = v.x, z = v.z, w = W(), res = R();
    if (window.scRockets && window.scRockets.bang) { try { window.scRockets.bang(x, 0.08, z, { x: 0, y: 1, z: 0 }, { scale: 1, source: 'services' }); } catch (e) { /* fine */ } }
    else if (w && w.spawn) { w.spawn('flash', x, 0.08, z, { size: 0.5, life: 0.3, grow: 2.2 }); for (let k = 0; k < 40; k++) { const a = Math.random() * Math.PI * 2, sp = rnd(0.6, 1.6); w.spawn('fire', x, 0.08, z, { vx: Math.cos(a) * sp, vy: rnd(0.5, 2), vz: Math.sin(a) * sp, g: 1.6, size: rnd(0.04, 0.08), life: rnd(0.5, 1.1) }); } }
    if (w && w.sound) w.sound('boom');
    if (res && res.gibAround) res.gibAround(x, z, 0.3, 1.1);
    if (res && res.blast) res.blast(x, z, 1.3, 5, 12, 0.3);
    window.dispatchEvent(new CustomEvent('sc:blast', { detail: { x, y: 0.08, z, gib: 0.3, knock: 1.3, panic: 5, source: 'services' } }));
    window.dispatchEvent(new CustomEvent('sc:car-exploded', { detail: { x, z } }));
    if (v.crew !== false) for (let i = 0; i < (v.role === 'garbage' || v.role === 'fire' ? 2 : 1); i++) window.dispatchEvent(new CustomEvent('sc:kill', { detail: { x, z, cause: 'car', who: 'occupant' } }));
    // the burnt-out shell
    const dark = lambert.clone(); dark.color = new K.Color('#2a2522');
    v.mesh.material = dark;
    if (v.mesh.userData.lights) for (const l of v.mesh.userData.lights) l.visible = false;
  }
  function stepWreck(v, dt) {
    const wr = v.wreck; wr.t += dt;
    const c = C();
    if (!c || !c.smoke || wr.t > 25 || dt <= 0) return;
    wr.smokeAt -= dt;
    while (wr.smokeAt <= 0) { wr.smokeAt += 0.15 + wr.t * 0.02; c.smoke('blacksmoke', v.x + rnd(-0.05, 0.05), 0.12, v.z + rnd(-0.05, 0.05), { vy: rnd(0.3, 0.5), rise: rnd(0.3, 0.5), size: rnd(0.05, 0.08), life: rnd(3, 5), grow: 5 }); }
  }
  window.addEventListener('sc:blast', (e) => {
    const b = e.detail || {};
    if (!Number.isFinite(b.x) || !Number.isFinite(b.z) || b.source === 'yuletide') return;
    for (const v of [...vehicles]) {
      if (v.wreck || v.gone) continue;
      // right next to it: blown up (as a rocket wrecks the app's cars); a bit further: hits, and dead by then it catches fire
      const l = Math.hypot(v.x - b.x, v.z - b.z), r = Math.max(0.35, (b.knock || 0) * 0.4);
      if (l <= r) setTimeout(() => explode(v), 200 + Math.random() * 400);
      else if (l <= r + CAR_BLAST_NEAR) setTimeout(() => { damage(v, CAR_BLAST_HITS, { x: v.x - b.x, y: 0, z: v.z - b.z }); if (v.dead && !v.wreck) ignite(v); }, 300 + Math.random() * 400);
    }
  });
  // fires: the fire brigade comes (a burning wreck, a petrol station going up)
  for (const ev of ['sc:car-exploded', 'sc:pump-exploded']) window.addEventListener(ev, (e) => {
    const d = e.detail || {};
    if (!Number.isFinite(d.x) || !Number.isFinite(d.z)) return;
    if (fires.some((f) => Math.hypot(f.x - d.x, f.z - d.z) < 1.5 && nowS() - f.t < 30)) return;
    fires.push({ x: d.x, z: d.z, t: nowS(), go: nowS() + rnd(4, 8) });
  });
  let walkRegistered = false;
  function registerTargets() {
    const w = W();
    if (walkRegistered || !w || typeof w.addTarget !== 'function') return;
    walkRegistered = true;
    w.addTarget({ hit: (o, d, maxT) => hitVehicle(o, d, maxT), onHit: (h, d) => shootVehicle(h.v, d) });
  }

  // ---------- every frame ----------
  let checkAt = 0, ready = false;
  function frame(dt) {
    const c = C();
    if (!adj || !c || !c.scene) return;
    if (!K) { K = c.classes && c.classes(); if (!K) return; }
    const t = nowS();
    registerTargets();
    if (t - checkAt > 1) {
      checkAt = t;
      try {
        syncStations();
        checkCasualties();
        for (let i = fires.length - 1; i >= 0; i--) { const f = fires[i]; if (f.go && t >= f.go) { f.go = 0; fireRun(f.x, f.z); } if (t - f.t > 60) fires.splice(i, 1); }
        for (const q of services) if (!q.busy && q.v.tasks.length === 0 && !q.v.dead && t > q.nextPatrol) { q.nextPatrol = t + rnd(...PATROL_GAP) * 2; if (q.role !== 'police' || copsOn()) patrol(q); }
        if (copsOn() === false) for (const q of services.filter((s) => s.role === 'police' && !s.busy)) { removeVehicle(q.v); services.splice(services.indexOf(q), 1); }
        stepGarbage();
        if (!ready) ready = true;
      } catch (e) { console.warn('[services]', e); }
    }
    if (t > nextVisitor) { nextVisitor = t + rnd(...VISITOR_EVERY); if (visitorCount() < visitorCap()) try { spawnVisitor(); } catch (e) { console.warn('[services] visitor', e); } }
    if (t > nextWalker) {
      nextWalker = t + rnd(...WALKER_EVERY);
      const res = R();
      for (let i = walkers.length - 1; i >= 0; i--) if (!res || !res.visiting || res.visiting(walkers[i]) !== 'walking') walkers.splice(i, 1);
      if (walkers.length < WALKERS) try { spawnWalker(); } catch (e) { console.warn('[services] walker', e); }
    }
    const cr = c.craters && c.craters.count ? c.craters : null;
    for (const v of [...vehicles]) { if (cr && cr.at(v.x, v.z)) { fallIn(v, cr); continue; } stepVehicle(v, dt, t); stepSpray(v, dt); }
    holdTraffic();
    stepSirens();
  }

  const whenCore = (fn) => { if (window.scCore) fn(window.scCore); else (window.scCoreWaiting = window.scCoreWaiting || []).push(fn); };
  whenCore((c) => {
    c.onCity((d) => { try { buildRoads(d.roads); } catch (e) { console.warn('[services] roads', e); } });
    c.onFrame((dt) => { try { frame(dt); } catch (e) { if (!frame.warned) { frame.warned = true; console.warn('[services]', e); } } });
  });

  window.scServices = {
    get vehicles() { return vehicles.map((v) => ({ id: v.id, kind: v.kind, role: v.role, x: v.x, z: v.z, h: v.h, speed: v.speed, siren: v.siren, tasks: v.tasks.length, hits: v.hits, dead: !!v.dead, wreck: !!v.wreck })); },
    sites: () => sites(),
    // tests: an ambulance to (x, z) for whoever lies there; the fire brigade to (x, z); shoot a vehicle
    call: (x, z) => collectRun([{ id: -1, x, z, dead: false }], false),
    hearse: (x, z) => collectRun([{ id: -1, x, z, dead: true }], true),
    // the flamethrower: a vehicle in the stream catches fire
    ignite: (id) => { const v = vehicles.find((q) => q.id === id); return v ? ignite(v) : false; },
    burning: (id) => { const v = vehicles.find((q) => q.id === id); return !!(v && (v.burnUntil || v.wreck)); },
    fire: (x, z) => fireRun(x, z),
    visitor: () => spawnVisitor(),
    walker: () => spawnWalker(),
    shoot: (id, n = 1) => { const v = vehicles.find((q) => q.id === id); if (!v) return null; for (let i = 0; i < n; i++) shootVehicle(v, { x: 1, y: 0, z: 0 }); return { hits: v.hits, dead: !!v.dead, wreck: !!v.wreck }; },
    stats: () => ({ vehicles: vehicles.length, visitors: visitorCount(), walkers: walkers.length, ambulancesOut, hearsesOut, enginesOut, services: services.length, roads: nodes.length }),
  };
})();
