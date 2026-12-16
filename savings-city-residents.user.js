// ==UserScript==
// @name         Savings City – residents
// @namespace    savings-city-tweaks
// @version      2.16
// @description  The app's people (who walk the sidewalks, cross at junctions and go in and out of buildings) now react to everything: shot, blown up, set alight, run over, buried. Panicking people scream and run straight away from the danger, across streets and lawns. People stroll in the parks. A density slider.
// @match        https://your-savings-city-host.example/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * How it works
 * ------------
 * - Needs the core script (savings-city-core): the scene, the city data (roads, buildings – what
 *   the app itself reads, so it also follows the auto-layout script), traffic, the app's helpers,
 *   sound and the frame loop come from there.
 * - The app walks the calm people itself (its pedestrians: the sidewalks, crossings, front doors,
 *   children, the crowd setting). This script adds what happens to them: a shot, an explosion, a
 *   fire, a car, a panic, a building coming down on them. Then the person is handed over to us
 *   (see "People" below): they leave the app's list and get a figure of ours, with the same colours,
 *   that falls, burns, bleeds or runs away. Everyone is a person to the other scripts (hit(),
 *   people, the ids): nothing outside needs to know which crowd they are in.
 * - Panicking people leave the sidewalks: they run straight away from the danger, across roads and
 *   lawns, and only walls, tree trunks, hills and places to stay away from turn them aside (runStep).
 *   They never go indoors. When the panic is over they're removed: the app tops its crowd up with
 *   new pedestrians, so the number of people stays the same. Calm walkers of ours (walking away
 *   from a place to stay away from, a visitor walking on) use our copy of the road network.
 * - Roads lie on the lines between tiles: asphalt ±0.16 from the line, sidewalk from 0.16 to
 *   0.25. Our runners walk along the road lines, SIDEWALK_OFFSET to one side (p.side), on either
 *   side of the street in either direction. Their path is the road network shifted onto the
 *   sidewalk: round a corner they walk to the corner of the sidewalk and on from there, so the only
 *   time they're on the asphalt is a real crossing, straight across, all the way.
 * - Highways (the app draws them as wider asphalt, 0.48 across, and without sidewalks) are not
 *   walked on at all: no path along them, no door onto them, and no road that runs into one (a
 *   junction with one is a dead end for people). Found from the drawn road boxes, once a second.
 * - Places to stay away from (avoid(x, z, r, seconds): ground zero, a collapsed building's rubble):
 *   the app's people in one are taken in and walk out, away from its middle.
 * - Figures of ours are four instanced meshes (trousers, shirt, head, hair): a figure's colours are
 *   copied from the app's when it's handed over. No animation: they're static shapes that glide,
 *   and fall over, burn or lie in their blood.
 * - Density: the 'residents' slider (2 = the app's own crowd) multiplies the app's crowd size; the
 *   app's crowd setting still applies (it is the base).
 */
(function () {
  'use strict';

  // the core script, also when this script loads before it; sound through its output, which
  // follows the app's own sound button (mute + volume)
  const whenCore = (fn) => (window.scCore ? fn(window.scCore) : (window.scCoreWaiting = window.scCoreWaiting || []).push(fn));
  const out = (ctx) => (window.scCore ? window.scCore.out(ctx) : ctx.destination);


  // ---- settings -------------------------------------------------------------------------
  const MAX_PEOPLE = 4000;        // capacity of our instanced figure meshes (slots in use: at most MAX_OWN)
  const SPEED = 0.15;             // tiles per second (cars drive about 1–2)
  const SPEED_VARIATION = 0.35;   // ±35 %
  const SIDEWALK_OFFSET = 0.205;  // distance from the road line (middle of the sidewalk)
  const CROSS_CHANCE = 0.2;       // at a corner: chance to take the far side of the next street (cross over)
  const PASS_SHIFT = 0.022;       // how far people step aside to pass each other (the sidewalk is 0.09 wide)
  const PASS_LOOKAHEAD = 0.12;    // they start stepping aside when someone is this close in front
  const CHILD_HEIGHT = 0.62;      // a child's body is this much of an adult's (the head stays the same size)
  const CHILD_WIDTH = 0.78;
  const CHILD_GAP = 0.03;         // how far beside the parent (on the building side)
  const SIDEWALK_HEIGHT = 0.036;  // the app's sidewalks are blocks this high: residents stand on top
  // people strolling in the parks (the landmarks script's walks: scLandmarks.walks())
  const STROLL_PACE = 0.6;        // × walking speed
  const STROLL_PAUSE = [1.5, 6];  // now and then they stand still a moment (seconds) …
  const STROLL_PAUSE_CHANCE = 0.04;   // … this often per second
  const STROLL_REFILL = 30;       // seconds before someone new comes to stroll where a stroller was lost
  const ASPHALT = 0.16;           // the asphalt reaches this far from the road line
  const LOOK_BEFORE_CROSSING = true;   // calm residents wait at the kerb when a car is coming
  const CROSSING_MARGIN = 0.5;    // seconds of extra room they keep from cars
  const ENTER_CHANCE = 0.25;      // chance to go in when passing a front door on that side
  const INSIDE_SECONDS = [8, 45]; // how long someone stays inside
  const SCALE = 1;                // size of the figures
  // Every resident gets their own combination: shirt, trousers, skin and hair are picked separately.
  const SHIRTS = ['#e25d5d', '#4f8fd8', '#f0a24a', '#7bc77b', '#f2f2f2', '#9b6fd8', '#f6e46f', '#3cb7b0',
                  '#555b66', '#d87bb0', '#2f3a56', '#a8423f', '#6f8f4e', '#c9b38a', '#1f1f24', '#8fb8de'];
  const TROUSERS = ['#2f4a7a', '#3b5d94', '#1f2a44', '#26262b', '#5a5d66', '#8b7d62', '#6b4f3a', '#3e4a3a', '#a9a196'];
  // Realistic skin tones, light to dark. Each has the hair colours that suit it, with weights.
  const SKINS = [
    { c: '#f6dcc6', hair: { '#e6c77a': 3, '#b08a4f': 3, '#6b4a2e': 3, '#a0522d': 1, '#2b1d14': 1, '#c9c6c2': 1 } },
    { c: '#eec4a2', hair: { '#b08a4f': 2, '#6b4a2e': 4, '#3d2a1c': 3, '#e6c77a': 1, '#a0522d': 1, '#c9c6c2': 1 } },
    { c: '#dba97f', hair: { '#3d2a1c': 4, '#2b1d14': 4, '#6b4a2e': 2, '#c9c6c2': 1 } },
    { c: '#c08a5e', hair: { '#2b1d14': 5, '#1a1410': 3, '#3d2a1c': 2, '#c9c6c2': 1 } },
    { c: '#9a6440', hair: { '#1a1410': 6, '#2b1d14': 3, '#c9c6c2': 1 } },
    { c: '#6e4329', hair: { '#1a1410': 7, '#2b1d14': 2, '#c9c6c2': 1 } },
    { c: '#4b2c1c', hair: { '#1a1410': 8, '#c9c6c2': 1 } },
  ];
  const BALD = 0.07;              // share of residents without hair
  const FALL_SECONDS = 0.45;      // how long falling over takes when shot (walk mode)
  const PANIC_SPEED = 2.2;        // running away: this many times faster than walking
  const TOPUP_EXIT = [0.5, 12];   // new people (crowd top-ups) come out of a door within this many seconds
  const TOPUP_CHILD = 0.18;       // chance a new person has a child with them (as the app)
  const TOPUP_MS = 3;             // time per top-up (twice a second): a big crowd comes back over a few seconds
  const RUN_SPREAD = 0.5;         // a panic: they run straight away from the danger, give or take this much (radians)…
  const RUN_CLEARANCE = 0.03;     // …across roads, lawns and squares alike, keeping this far from walls, tree trunks and hills
  const CAR_COLLISIONS = true;    // a moving car that touches a resident knocks them over
  const BLOOD = true;             // blood spatters when someone is knocked down, and a pool grows under them
  const BLOOD_DROPS = 22;         // drops per person knocked down
  const BLOOD_SPEED = 0.7;        // how hard the drops fly (tiles per second)
  const BLOOD_POOL_SIZE = 0.065;  // final radius of the pool (a person is 0.135 tall)
  const BLOOD_POOL_SECONDS = 10;  // how long the pool keeps growing
  const MAX_BLOOD_DROPS = 5000;   // drops + stains on the ground; the oldest stains disappear after this (× the blood setting, up to 4×)
  const STICK = true;             // blood drops stick to walls, roofs, cars and tree trunks they fly into
  const MAX_CAR_STAINS = 800;     // stains on cars (they move with the car); the oldest disappear after this many
  const WOUNDS = true;            // shot (walk mode): a red spot where the bullet went in, spreading through the clothes
  const WOUND_SIZE = 0.008;       // its final radius (tiles; the torso is 0.032 wide, 0.055 high)
  const WOUND_SECONDS = 6;        // how long it keeps spreading (fast at first)
  const MAX_WOUNDS = 2000;        // the oldest disappear after this many
  const ASPHALT_HEIGHT = 0.04;    // top of the road surface
  const LOT_HEIGHT = 0.03;        // top of a building's base slab and lot (the bare ground is at 0)
  const HEADSHOTS = true;         // shot in the head (walk mode): the head pops off and flies on its own
  const SHOTS_TO_KILL = 3;        // body shots (walk mode) before someone goes down dead; a head shot still kills at once
  const HURT_PANIC = [3, 6];      // a shot that doesn't kill: they run off bleeding for this many seconds…
  const VISIT_WALK = [15, 40];    // someone who came out of a public building walks on this long, then is gone (services script)
  const HURT_WAIT = 90;           // …then stand still, hurt, this long waiting for the ambulance (services), then walk on
  const HEAD_SPEED = 0.8;         // how hard a head is knocked away (tiles per second; 1 tile ≈ 20 m)
  const NECK_SQUIRT_SECONDS = 3.5;// blood keeps squirting from the neck in pulses this long
  const MAX_LOOSE_HEADS = 300;    // the oldest loose heads disappear after this many
  const SCREAMS = true;           // people in a panic scream (synthesised, no sound files)
  const SCREAM_CHANCE = 0.45;     // chance someone screams when they start to panic…
  const SCREAM_REPEAT = 0.12;     // …and per second while they keep running
  const MAX_SCREAMS = 6;          // at most this many at the same time
  const SCREAM_VOLUME = 0.45;
  const SCREAM_HEARING = 9;       // walk mode: tiles; further away you don't hear them
  const CRUSH_MARGIN = 0.3;       // a building coming down kills people outside this close to its walls
  // On fire (flamethrower, explosions): run screaming, fall and writhe on the ground, die there.
  const BURN_RUN = [1, 5];        // seconds someone on fire runs screaming…
  const BURN_WRITHE = 5;          // …then lies on the ground shaking (less and less) this long, and dies
  const BURN_TOUCH = 0.035;       // tiles: someone on fire can set people this close alight…
  const BURN_TOUCH_RATE = [4, 1.2];// …with this chance per second of touching (running / writhing or dead)
  const FIRE_FEAR = 0.4;          // tiles (≈ 8 m): people keep this far from fire (people on fire, burning bodies, burning ground)…
  const FIRE_FEAR_EVERY = 0.25;   // …checked this often (seconds)
  const GROUND_FIRE_RATE = 3;     // burning ground (groundFire): chance per second to catch fire while standing in it
  const BURN_CORPSE = 8;          // seconds a dead body keeps burning (the fire dies down at the end)
  const CHAR_COLOR = '#151210';   // a burnt body ends up this colour (charred)…
  const CHAR_RATE = [0.15, 0.35, 0.6];   // …blackening this fast (per second) running, writhing, dead
  const BLAST_FIRE_BAND = 0.25;   // tiles (≈ 5 m) just outside where an explosion blows people apart…
  const BLAST_FIRE_CHANCE = 0.5;  // …this chance to be set on fire (instead of knocked down)
  const MAX_FLAMES = 1500;        // flames drawn on burning people (3 each)
  // ---------------------------------------------------------------------------------------

  // ---------- the scene, city data, traffic and the app's helpers: from the core ----------
  let scene = null, built = false, trafficCars = null;
  let city = null, cityVersion = 0, appModule = null;
  whenCore((c) => c.onCity((d) => { city = d; cityVersion++; c.app().then((m) => { appModule = m; }).catch(() => {}); }));

  // ---------- road network ----------
  const tk = (x, y) => x + ',' + y;
  const NORMALS = [[0, -1], [1, 0], [0, 1], [-1, 0]];   // door facing 0=N 1=E 2=S 3=W → outward
  let net = null;   // { adj: Map(node → [node]), nodes: [[x,y]], edges: [[a,b,key]], doors: Map(edgeKey → n), doorList }
  let hwSig = null, hwCheckedAt = -Infinity;   // which roads are highways (rechecked each second)

  // Highways: the app draws each highway segment as one box 1 long and 0.48 wide (normal roads are
  // 0.32 wide, with sidewalks beside them; highways have none). Their asphalt reaches into where a
  // sidewalk would be, so nobody walks on a highway, nor onto a road that runs into one.
  const HIGHWAY_WIDTH = 0.48;
  function highwayKeys() {
    const out = new Set();
    if (!scene) return out;
    const near = (v, t) => Math.abs(v - t) < 0.002;
    scene.traverse((o) => {
      if (!o.isInstancedMesh || !o.instanceMatrix) return;
      const e = o.instanceMatrix.array;
      for (let i = 0; i < o.count; i++) {
        const b = i * 16;
        const sx = Math.hypot(e[b], e[b + 1], e[b + 2]), sy = Math.hypot(e[b + 4], e[b + 5], e[b + 6]), sz = Math.hypot(e[b + 8], e[b + 9], e[b + 10]);
        if (!near(sy, ASPHALT_HEIGHT)) continue;
        const cx = e[b + 12], cz = e[b + 14];                       // the box's centre: the middle of its road segment
        if (near(sx, 1) && near(sz, HIGHWAY_WIDTH)) out.add(`${Math.round(cx - 0.5)},${Math.round(cz)},h`);
        else if (near(sz, 1) && near(sx, HIGHWAY_WIDTH)) out.add(`${Math.round(cx)},${Math.round(cz - 0.5)},v`);
      }
    });
    return out;
  }

  function buildNetwork() {
    const adj = new Map(), edges = [], xy = new Map(), all = [];
    const add = (a, b) => { if (!adj.has(a)) adj.set(a, []); adj.get(a).push(b); };
    const highways = highwayKeys(), hwNodes = new Set();
    for (const k of city.roads) {
      const [x, y, t] = String(k).split(','); const X = +x, Y = +y;
      if (!Number.isFinite(X) || !Number.isFinite(Y)) continue;
      const a = tk(X, Y), b = t === 'h' ? tk(X + 1, Y) : tk(X, Y + 1);
      xy.set(a, [X, Y]); xy.set(b, t === 'h' ? [X + 1, Y] : [X, Y + 1]);
      all.push([a, b, k]);
      if (highways.has(String(k))) { hwNodes.add(a); hwNodes.add(b); }
    }
    // people walk only on the roads that don't touch a highway
    const walkKeys = new Set();
    for (const [a, b, k] of all) {
      if (highways.has(String(k)) || hwNodes.has(a) || hwNodes.has(b)) continue;
      add(a, b); add(b, a); edges.push([a, b, k]); walkKeys.add(String(k));
    }
    const doors = new Map(), doorList = [];
    if (appModule) {
      try {
        for (const b of appModule.v(city.projects)) {
          const n = NORMALS[b.facing]; if (!n) continue;
          for (const k of appModule.a(b.gx, b.gy, b.fp.base ?? b.fp, b.facing)) {
            if (!walkKeys.has(k)) continue;                          // no door onto a highway
            doors.set(k, n); doorList.push(k);
          }
        }
      } catch (e) { console.warn('[residents] no doors:', e); }
    }
    // road segments per tile, to tell quickly whether a point is on the asphalt (highways too)
    const cells = new Map();
    for (const [a, b] of all) {
      const [ax, ay] = xy.get(a), [bx, by] = xy.get(b);
      for (let x = Math.min(ax, bx) - 1; x <= Math.max(ax, bx); x++) for (let y = Math.min(ay, by) - 1; y <= Math.max(ay, by); y++) {
        const k = tk(x, y); (cells.get(k) || cells.set(k, []).get(k)).push([ax, ay, bx, by]);
      }
    }
    // walking edges per tile they touch, for nearestEdge
    const edgeCells = new Map();
    let span = 0;
    edges.forEach(([a, b], i) => {
      const [ax, ay] = xy.get(a), [bx, by] = xy.get(b);
      for (let x = Math.floor(Math.min(ax, bx)); x <= Math.floor(Math.max(ax, bx)); x++) for (let y = Math.floor(Math.min(ay, by)); y <= Math.floor(Math.max(ay, by)); y++) {
        const k = tk(x, y); (edgeCells.get(k) || edgeCells.set(k, []).get(k)).push(i);
        span = Math.max(span, Math.abs(x), Math.abs(y));
      }
    });
    net = { adj, xy, edges, doors, doorList, cells, edgeCells, span };
  }

  const edgeKeyOf = (a, b) => {   // road key for the segment between two neighbouring nodes
    const [ax, ay] = net.xy.get(a), [bx, by] = net.xy.get(b);
    return ay === by ? `${Math.min(ax, bx)},${ay},h` : `${ax},${Math.min(ay, by)},v`;
  };
  // right-hand normal of walking direction (dx, dz)
  const rightOf = (dx, dz) => [-dz, dx];

  // ---------- people ----------
  // The app's pedestrians walk the calm people (in the app's own list, one instanced figure each).
  // When something happens to one of them they are handed over to this script: they leave the app's
  // list (the last one takes the gap, colours and bald flag with it), and get a slot of ours (`own`),
  // with the same colours. From then on our code moves and draws them. A runner (panicking, burning,
  // in a place to stay away from) is removed when calm again; a lying one stays until the city changes
  // (or its slot is needed, the oldest first). The API takes a person or their id (from hit()).
  const own = [];                  // our figures, by slot (a gone figure's slot is reused)
  const ownSet = new WeakSet();
  const MAX_OWN = MAX_PEOPLE;      // slots for people handed over (the app's crowd is capped at 4000 too)
  let idCounter = 0;
  let crowdTarget = 0;             // the app's crowd: the length of its list after its last populate()
  let zoneCheckAt = 0, topUpAt = 0;
  const now = () => performance.now() / 1000;
  const idOf = (p) => (p.scId === undefined ? (p.scId = ++idCounter) : p.scId);
  const DENSITY_DEFAULT = 2;       // the 'residents' setting at which the app's own crowd is used

  // the app's pedestrians (its list and instanced figures), or null before the app has its view
  function nativeCrowd() {
    const core = window.scCore;
    const v = core && core.view ? core.view() : null;
    const P = v && v.pedestrians;
    return P && Array.isArray(P.list) && P.legs && P.torsos && P.heads && P.hairs && P.bald ? P : null;
  }
  // everyone there is: the app's pedestrians, then ours
  function everyone() {
    const P = nativeCrowd(), out = P ? P.list.slice() : [];
    for (const p of own) if (p) out.push(p);
    return out;
  }
  // a person from what another script passes: the object, or the id that hit() gave
  function find(x) {
    if (typeof x === 'number') {
      for (const p of own) if (p && p.scId === x) return p;
      const P = nativeCrowd();
      if (P) for (const p of P.list) if (p.scId === x) return p;
      return null;
    }
    if (!x || typeof x !== 'object') return null;
    if (ownSet.has(x)) return x;
    const P = nativeCrowd();
    if (P && P.list.indexOf(x) >= 0) return x;
    return x.scId === undefined ? null : find(x.scId);       // handed over since: their id finds the new figure
  }
  // a slot for a figure of ours: a gone one's, a new one, or (when full and evict) the oldest one
  // lying down. Only someone who dies takes a body's slot: a runner never makes a body disappear.
  function freeSlot(evict = true) {
    let oldest = -1;
    for (let i = 0; i < own.length; i++) {
      const p = own[i];
      if (!p || p.state === 'gone') return i;
      if (p.state === 'down' && (oldest < 0 || p.since < own[oldest].since)) oldest = i;
    }
    if (own.length < MAX_OWN) return own.length;
    if (oldest < 0 || !evict) return -1;
    own[oldest].state = 'gone';
    return oldest;
  }
  // takes the app's figure at index i out of its list: the last one takes its place (colours too)
  function removeNative(P, i) {
    const last = P.list.length - 1;
    if (i !== last) {
      const Col = P.torsos.material.color.constructor, c = new Col();
      for (const m of [P.legs, P.torsos, P.heads, P.hairs]) { m.getColorAt(last, c); m.setColorAt(i, c); m.instanceColor.needsUpdate = true; }
      P.bald[i] = P.bald[last];
      P.list[i] = P.list[last];
    }
    P.list.length = last;
    if (i !== last) P.draw(i, P.list[i]);
    for (const m of P.parts) { m.count = P.list.length; m.instanceMatrix.needsUpdate = true; }
  }
  // the app's person taken over into one of ours (their colours, bald flag and place); null if no slot
  // (evict = false: not at the cost of a body, for someone who only runs)
  function adopt(p, evict = true) {
    const P = nativeCrowd();
    if (!P || !built || !legs) return null;
    const i = P.list.indexOf(p);
    if (i < 0) return null;
    const slot = freeSlot(evict);
    if (slot < 0) return null;
    const Col = torsos.material.color.constructor, c = new Col();
    for (const [src, dst] of [[P.legs, legs], [P.torsos, torsos], [P.heads, heads], [P.hairs, hairs]]) {
      src.getColorAt(i, c); dst.setColorAt(slot, c); dst.instanceColor.needsUpdate = true;
    }
    bald[slot] = P.bald[i]; charredSlots.delete(slot);
    const r = { ...newPerson(), x: p.x, z: p.z, h: p.h, speed: p.speed || SPEED, slot, scId: idOf(p), temp: true, since: now() };
    if (p.k) { r.k = CHILD_HEIGHT; r.kw = CHILD_WIDTH; }
    if (p.parent) p.parent.child = null;     // a child taken over: the app's parent stays where they are
    const kid = p.child;
    if (kid) kid.parent = null;              // a parent taken over: the app's child walks on alone…
    removeNative(P, i);
    own[slot] = r; ownSet.add(r);
    // …but the app's children have no street of their own (they follow the parent): give it the
    // parent's, or the app's walker throws on it every frame; with no street to give, ours takes it too
    if (kid && P.list.includes(kid)) {
      const walkNet = P["net"], ok = (k) => k && walkNet && walkNet.xy && walkNet.xy.get(k);
      if (p.state === 'exit' && Array.isArray(p.next)) {
        // coming out of a door: the child finishes the parent's way out (it has no `next` street of
        // its own; the app's walker read kid.next[0] at the end of the door and threw every frame)
        Object.assign(kid, { state: 'exit', from: (p.from || [p.x, p.z]).slice(), to: (p.to || [p.x, p.z]).slice(), t: p.t || 0, dur: p.dur || 0.01, h: p.h, side: p.side, next: p.next.slice() });
      } else if (p.state === 'enter' || p.state === 'inside') {
        // going in / inside: the child does the same, with a time of its own to come out again
        kid.state = p.state;
        if (p.state === 'enter') Object.assign(kid, { from: (p.from || [p.x, p.z]).slice(), to: (p.to || [p.x, p.z]).slice(), t: p.t || 0, dur: p.dur || 0.01, h: p.h });
        kid.timer = p.timer > 0 ? p.timer : 2;
      } else if (ok(p.a) && ok(p.b) && walkNet.links && walkNet.links.get(`${p.a}|${p.b}`) && typeof P.placeOnEdge === 'function') {
        try { P.placeOnEdge(kid, p.a, p.b, Math.max(0, p.s || 0), p.side); kid.planFor = undefined; } catch (e) { adopt(kid); }
      } else adopt(kid);
    }
    return r;
  }
  // our figure for this person (taking the app's one over if it's still the app's); evict: see adopt
  function ownOf(p, evict = true) { if (!p) return null; return ownSet.has(p) ? p : adopt(p, evict); }
  // a living figure of ours for x (an id or a person), or null
  function alive(x) {
    const q = find(x);
    if (!q || q.state === 'inside' || q.state === 'gone') return null;
    return ownOf(q);
  }
  // a figure of ours with no slot yet (a runner from a car, a test): at (x, z)
  function newOwnAt(x, z) {
    const slot = freeSlot();
    if (slot < 0) return null;
    const r = { ...newPerson(), x, z, slot, scId: ++idCounter, temp: true, since: now() };
    bald[slot] = Math.random() < BALD ? 1 : 0;
    dress(slot);
    own[slot] = r; ownSet.add(r);
    return r;
  }
  // a figure of ours that walks gets its place on the road network, where it stands
  function ensurePlaced(p) {
    if (p.a !== undefined || !net || !net.edges.length) return;
    const e = nearestEdge(p.x, p.z);
    if (!e) return;
    const [ax, ay] = net.xy.get(e.a), [bx, by] = net.xy.get(e.b), r = rightOf(bx - ax, by - ay);
    const side = r[0] * (p.x - (ax + (bx - ax) * e.s)) + r[1] * (p.z - (ay + (by - ay) * e.s)) >= 0 ? 1 : -1;
    placeOnEdge(p, e.a, e.b, e.s, side);
    const [tx, tz] = edgePoint(p.a, p.dir, p.side, p.s);
    p.ox = p.x - tx; p.oz = p.z - tz; p.lat = 0;            // eases onto the sidewalk from where they stand
  }
  // someone who is inside a building is out of sight: removed from wherever they are kept
  function dropInside(q) {
    if (ownSet.has(q)) { q.state = 'gone'; return; }
    const P = nativeCrowd(), i = P ? P.list.indexOf(q) : -1;
    if (i >= 0) removeNative(P, i);
  }

  // Density: the 'residents' setting multiplies the app's crowd (its own 'crowd' setting is the base).
  // The app's populate() is watched (its list length is the crowd size), and its density setter is
  // replaced by one that keeps the base; the app caps the crowd at 4000 figures.
  const densityMultiplier = () => {
    const s = window.scCore && window.scCore.settings;
    const v = s ? s.get('residents') : undefined;
    return (typeof v === 'number' ? v : DENSITY_DEFAULT) / DENSITY_DEFAULT;
  };
  function applyDensity(P) {
    const want = P.scBase * densityMultiplier();
    if (P.share !== want) { P.share = want; P.populate(); }
  }
  // Tops the app's crowd up to crowdTarget without touching the people in it. (Not the app's
  // populate(): that rebuilds the list – children next to their parents, anyone who doesn't "fit",
  // like someone going in at a door, put somewhere else – and the app's colours belong to the list
  // index, so with a crowd that keeps shrinking (a disaster) people kept changing colour and
  // popping up elsewhere.) New people are added at the end, inside a building, and walk out of a
  // door within TOPUP_EXIT s; with no doors they're put on a street the app's way.
  function topUp(P) {
    if (P.scNoTopUp) return;                                   // (the test city's still crowd)
    const walkNet = P["net"];
    if (!walkNet || typeof P.newPerson !== 'function' || typeof P.put !== 'function') { P.populate(); return; }
    const doors = walkNet.doorList && walkNet.doorList.length;
    const t0 = performance.now();
    while (P.list.length < crowdTarget && performance.now() - t0 < TOPUP_MS) {
      const e = P.newPerson();
      P.put(e);
      if (doors) { e.state = 'inside'; e.timer = rnd(TOPUP_EXIT[0], TOPUP_EXIT[1]); }
      P.list.push(e);
      if (P.list.length < crowdTarget && typeof P.makeChild === 'function' && Math.random() < TOPUP_CHILD) P.list.push(P.makeChild(e));
    }
    for (const m of P.parts) m.count = P.list.length;
  }
  function hookCrowd(P) {
    P.scHooked = true;
    // The app's startExit sets the way out of a random door but leaves x, z where they went in for a
    // frame; a child (follow: fresh while the parent is inside) snaps there and then glides to the
    // door at 10/s – across the city in a few frames. At the door at once, and the child with them.
    if (typeof P.startExit === 'function') {
      const startExit = P.startExit;
      P.startExit = function (e) {
        startExit.call(this, e);
        if (e.state === 'exit' && Array.isArray(e.from)) { e.x = e.from[0]; e.z = e.from[1]; if (e.child) e.child.fresh = true; }
      };
    }
    P.scBase = P.share;
    const populate = P.populate.bind(P);
    P.populate = () => { populate(); crowdTarget = P.list.length; };
    Object.defineProperty(P, 'density', {
      configurable: true,
      get: () => P.scBase,
      set: (v) => { P.scBase = Math.min(1, Math.max(0, v)); applyDensity(P); },
    });
    crowdTarget = P.list.length;
    applyDensity(P);
  }
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

  // p.side = 1: to the right of the road line (seen walking a → b), −1: to the left of it
  function placeOnEdge(p, a, b, s, side) {
    p.a = a; p.b = b; p.s = s;
    const [ax, ay] = net.xy.get(a), [bx, by] = net.xy.get(b);
    p.dir = [bx - ax, by - ay];
    p.side = side || p.side || 1;
    p.planFor = null;
  }
  // which side of the road line someone walks on, as a direction (pointing away from the road)
  const sideOffset = (p) => { const r = rightOf(p.dir[0], p.dir[1]); return [r[0] * p.side, r[1] * p.side]; };
  // the point on the sidewalk line of edge (a, dir), at s along it
  function edgePoint(a, dir, side, s) {
    const [ax, ay] = net.xy.get(a), r = rightOf(dir[0], dir[1]);
    return [ax + dir[0] * s + r[0] * side * SIDEWALK_OFFSET, ay + dir[1] * s + r[1] * side * SIDEWALK_OFFSET];
  }

  // Run away from (x, z) for about `seconds`: straight away from it (runStep), a new way only when
  // the danger is somewhere else now.
  function panic(p, x, z, seconds) {
    const fresh = !(p.panic > 0);
    if (fresh && p.state !== 'inside' && Math.random() < SCREAM_CHANCE) scream(p, rnd(0, 0.5));
    p.panic = seconds * (0.8 + Math.random() * 0.4);
    p.fleeFrom = [x, z];
    if (fresh || p.run === undefined) { p.run = undefined; return; }   // runStep picks the way
    // already running: a new way only if this danger lies somewhere else (shot after shot from
    // someone walking along doesn't make them zigzag)
    const away = Math.atan2(p.x - x, p.z - z) + (p.runSpread || 0);
    if (Math.abs(Math.atan2(Math.sin(away - p.run), Math.cos(away - p.run))) > 1) p.run = away;
  }

  // ---------- running away ----------
  // Someone in a panic leaves the road network: they run in one direction, away from the danger
  // (± RUN_SPREAD), over roads, lawns and squares alike. Only walls (the buildings' masses from
  // scBuildings), tree trunks (walk mode's props), the hills and places to stay away from turn them
  // aside: they slide along the wall and take their own way again past its corner; a dead end
  // turns them round for good. Calm again, a runner is gone (or, kept, walks back to the sidewalk).
  const walls = { at: -Infinity, cells: new Map(), lots: new Map(), water: new Set(), cars: [], carsAt: -1 };
  const WALL_CELL = 0.5;
  const LOT_MARGIN = 0.15;        // a building's lot reaches about this far round its masses
  function refreshWalls() {
    const t = performance.now();
    if (t - walls.at < 1000) return;
    walls.at = t; walls.cells = new Map(); walls.lots = new Map();
    const put = (map, e) => {
      for (let i = Math.floor(e[0] / WALL_CELL); i <= Math.floor(e[2] / WALL_CELL); i++) for (let j = Math.floor(e[1] / WALL_CELL); j <= Math.floor(e[3] / WALL_CELL); j++) {
        const k = i + ',' + j; (map.get(k) || map.set(k, []).get(k)).push(e);
      }
    };
    const add = (x0, z0, x1, z1) => put(walls.cells, [x0 - RUN_CLEARANCE, z0 - RUN_CLEARANCE, x1 + RUN_CLEARANCE, z1 + RUN_CLEARANCE]);
    const B = window.scBuildings;
    if (B && B.list) for (const bd of B.list()) {
      for (const b of bd.boxes || []) if (b.y1 > 0.06) add(b.x0, b.z0, b.x1, b.z1);   // (not the base slabs)
      put(walls.lots, [bd.x0 - LOT_MARGIN, bd.z0 - LOT_MARGIN, bd.x1 + LOT_MARGIN, bd.z1 + LOT_MARGIN]);   // its lot, about
    }
    walls.water = new Set(city && Array.isArray(city.water) ? city.water.map(String) : []);   // tiles "x,y": x…x+1, y…y+1
    const W = window.scWalk;
    if (W && W.propsNear) for (const pr of W.propsNear(0, 0, 1e9)) if ((pr.kind === 'tree' || pr.kind === 'itree') && pr.state === 'up') add(pr.x - 0.02, pr.z - 0.02, pr.x + 0.02, pr.z + 0.02);
  }
  function wallAt(x, z) {
    const list = walls.cells.get(Math.floor(x / WALL_CELL) + ',' + Math.floor(z / WALL_CELL));
    if (list) for (const e of list) if (x >= e[0] && x <= e[2] && z >= e[1] && z <= e[3]) return true;
    if (walls.water.size && walls.water.has(Math.floor(x) + ',' + Math.floor(z)) && roadDist(x, z) > 0.25) return true;   // water (a bridge's road is not)
    // a car standing still (parked, waiting at a junction): its box, turned with it
    if (walls.carsAt !== frameNo) { walls.carsAt = frameNo; walls.cars = trafficCars ? trafficCars.filter((c) => !(c.speed > 0.08) && Number.isFinite(c.x)) : []; }
    for (const c of walls.cars) {
      const rx = x - c.x, rz = z - c.z;
      if (Math.abs(rx) > 0.2 || Math.abs(rz) > 0.2) continue;
      const fx = Math.cos(c.heading), fz = Math.sin(c.heading);
      if (Math.abs(rx * fx + rz * fz) < 0.11 + RUN_CLEARANCE && Math.abs(-rx * fz + rz * fx) < 0.0525 + RUN_CLEARANCE) return true;
    }
    return !!(window.scMountains && window.scMountains.heightAt(x, z) > 0.05);
  }
  // on a building's lot (round its masses: the base slab and paving at LOT_HEIGHT)
  function onLot(x, z) {
    refreshWalls();
    const list = walls.lots.get(Math.floor(x / WALL_CELL) + ',' + Math.floor(z / WALL_CELL));
    if (list) for (const e of list) if (x >= e[0] && x <= e[2] && z >= e[1] && z <= e[3]) return true;
    return false;
  }
  function runHeading(p) {
    const zn = zones.length ? zoneAt(p.x, p.z) : null, from = zn ? [zn.x, zn.z] : p.fleeFrom;
    const a = from && Math.hypot(p.x - from[0], p.z - from[1]) > 1e-4 ? Math.atan2(p.x - from[0], p.z - from[1]) : p.h || 0;
    p.runSpread = rnd(-RUN_SPREAD, RUN_SPREAD);                   // their own way, kept while the danger stays put
    p.run = a + p.runSpread;
    p.runTurn = Math.random() < 0.5 ? 1 : -1;                    // which way round a wall
  }
  function runStep(p, dt) {
    if (p.run === undefined) runHeading(p);
    refreshWalls();
    const dist = p.speed * PANIC_SPEED * dt, look = dist + 0.01;
    const inZone = zones.length && zoneAt(p.x, p.z);
    const free = (a) => {
      const x = p.x + Math.sin(a) * look, z = p.z + Math.cos(a) * look;
      return !wallAt(x, z) && (inZone || !zones.length || !zoneAt(x, z));
    };
    let a = null;
    if (wallAt(p.x, p.z)) {
      // in a wall's margin (taken over in a doorway): out the shortest way first
      for (let r = 0.02; r <= 0.6 && a === null; r += 0.02) for (let i = 0; i < 16; i++) {
        const b = p.run + (i % 2 ? -1 : 1) * Math.ceil(i / 2) * (Math.PI / 8);
        if (!wallAt(p.x + Math.sin(b) * r, p.z + Math.cos(b) * r)) { a = b; break; }
      }
      if (a === null) a = p.run;
    } else if (free(p.run)) a = p.run;
    else {
      for (let k = 1; k <= 9 && a === null; k++) for (const sg of [p.runTurn, -p.runTurn]) {
        const b = p.run + sg * k * 0.35;
        if (free(b)) { a = b; if (sg !== p.runTurn) p.runTurn = sg; break; }
      }
      if (a !== null && Math.abs(a - p.run) > 1.75) p.run = a;    // a dead end: back, and that way from now on
    }
    if (a === null) { p.run = p.run + Math.PI; return; }         // boxed in: turn round
    const dx = Math.sin(a), dz = Math.cos(a);
    p.x += dx * dist; p.z += dz * dist;
    p.dir = [dx, dz]; p.h = a;
    p.ox = p.oz = 0; p.lat = 0;
    p.a = undefined;                                             // off the road network
    p.gy = groundAt(p.x, p.z);
  }

  // ---------- on fire ----------
  // p.burn = { phase: 'run' | 'writhe', t, run, from }. Running: panicking, screaming, away from
  // where the fire came from. Writhing: lying on the ground (p.lie 0…1), shaking less and less, then
  // dead (state 'down'). Dead bodies burn on for a while and the fire dies out. Meanwhile the body
  // blackens (instance colours lerped to CHAR_COLOR); a body that burnt out stays charred (p.charred)
  // and doesn't catch fire again. The slot gets fresh colours when it's reused (dress()).
  let burning = 0;
  function ignite(p, fx, fz) {
    if (!p || !V || p.state === 'inside' || p.state === 'gone' || p.state === 'enter') return false;
    p = ownOf(p);
    if (!p || p.burn || p.charred) return false;
    fx = fx ?? p.x + rnd(-1, 1); fz = fz ?? p.z + rnd(-1, 1);
    if (p.state !== 'down') {
      if (p.parent) orphan(p);                                    // a child on fire runs on its own…
      if (p.child) orphan(p.child);                               // …and so does the child of a parent on fire
    }
    p.burn = { phase: 'run', t: 0, run: rnd(...BURN_RUN), from: [fx, fz] };
    if (p.state !== 'down') { panic(p, fx, fz, 30); scream(p, rnd(0, 0.15)); }
    return true;
  }
  function burnStep(p, dt) {
    const b = p.burn; b.t += dt;
    if (p.state === 'inside' || p.state === 'gone') { p.burn = null; return; }
    if (p.state === 'down') {
      char(p, CHAR_RATE[2] * dt);
      if ((b.dead = (b.dead || 0) + dt) > BURN_CORPSE) { p.burn = null; char(p, 1); p.charred = true; }   // burnt out
      return;
    }
    char(p, CHAR_RATE[b.phase === 'run' ? 0 : 1] * dt);
    if (b.phase === 'run') {
      if (!(p.panic > 1)) p.panic = 2;
      p.fleeFrom = b.from;
      if (Math.random() < 1.3 * dt) scream(p, 0);
      if (b.t >= b.run && p.state === 'walk') {                   // falls over and writhes
        b.phase = 'writhe'; b.t = 0;
        const a = rnd(0, Math.PI * 2); p.axis = new V(Math.sin(a), 0, -Math.cos(a));
        scream(p, 0);
      }
    } else if (b.phase === 'writhe') {
      p.lie = Math.min(1, (p.lie || 0) + dt / FALL_SECONDS);
      if (Math.random() < 0.8 * dt * (1 - b.t / BURN_WRITHE)) scream(p, 0, true);   // weaker and weaker…
      if (b.t >= BURN_WRITHE && p.lie >= 1) {                     // …and dead: lies still, burns on
        p.state = 'down'; p.fall = 1; p.lie = 0; p.panic = 0; p.away = 0; p.since = now();
        b.dead = 0;
        died(p, 'fire');
      }
    }
  }
  // blacken p's figure by a (0…1: the share of the way to CHAR_COLOR)
  let charCol = null, charTmp = null;
  function char(p, a) {
    if (!torsos || !(p.slot >= 0) || !(a > 0)) return;
    if (!charCol) { const Col = torsos.material.color.constructor; charCol = new Col(CHAR_COLOR); charTmp = new Col(); }
    for (const m of parts) { m.getColorAt(p.slot, charTmp); m.setColorAt(p.slot, charTmp.lerp(charCol, Math.min(1, a))); m.instanceColor.needsUpdate = true; }
    charredSlots.add(p.slot);
  }
  // fresh colours for a slot that held a charred body (a new figure of ours takes it)
  const charredSlots = new Set();
  function dress(slot) {
    if (!charredSlots.delete(slot) || !torsos) return;
    const c = new (torsos.material.color.constructor)(), pick = (a) => a[Math.floor(Math.random() * a.length)];
    const skin = pick(SKINS), hw = Object.entries(skin.hair);
    let x = Math.random() * hw.reduce((s, [, w]) => s + w, 0), hair = hw[0][0];
    for (const [k, w] of hw) { if ((x -= w) < 0) { hair = k; break; } }
    torsos.setColorAt(slot, c.set(pick(SHIRTS))); legs.setColorAt(slot, c.set(pick(TROUSERS)));
    heads.setColorAt(slot, c.set(skin.c)); hairs.setColorAt(slot, c.set(hair));
    for (const m of parts) m.instanceColor.needsUpdate = true;
  }

  function newPerson() {
    return { speed: SPEED * (1 + rnd(-SPEED_VARIATION, SPEED_VARIATION)), state: 'walk', x: 0, z: 0, h: 0, lat: 0, ox: 0, oz: 0 };
  }
  // the road network was rebuilt (new city, or the highways changed): our figures stay (bodies, runners,
  // frozen test subjects), walking ones get a place on the new network at their next step
  function spawn() {
    for (const p of own) {
      if (!p || (p.state !== 'walk' && p.state !== 'enter' && p.state !== 'exit')) continue;
      if (p.state !== 'walk') p.state = 'walk';
      p.a = undefined; p.planFor = null;
    }
  }

  // ---------- strolling in the parks ----------
  // The landmarks script's parks have walks (a loop round the park, paths there and back, over a
  // bridge: points [x, z] or [x, z, y]). Each gets its n people: figures of ours (newOwnAt) that walk
  // it at an easy pace and stand still now and then. Anything that would make someone run (a panic,
  // a fire, a place to stay away from) takes them off the walk: they run on the road network and are
  // gone when calm, like any runner. Lost strollers are replaced after STROLL_REFILL s (not after a
  // nuke). A walk that's gone (the park moved, its bridge broke) sends its people away.
  const strolls = new Map();       // walk id → { route, people: [], lost }
  let strollCheckAt = 0;
  function routeOf(wk) {
    const pts = wk.pts.slice();
    if (wk.loop) pts.push(pts[0]);
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return { pts, cum, len: cum[cum.length - 1], loop: wk.loop };
  }
  function syncStrolls() {
    const L = window.scLandmarks, walks = L && typeof L.walks === 'function' ? L.walks() : [];
    const seen = new Set(), t = now(), forGood = zones.some((z) => z.until === Infinity);
    for (const wk of walks) {
      seen.add(wk.id);
      let st = strolls.get(wk.id);
      if (!st) strolls.set(wk.id, st = { route: routeOf(wk), people: [], lost: -Infinity });
      if (!(st.route.len > 0.05)) continue;
      const before = st.people.length;
      st.people = st.people.filter((p) => p.stroll && p.stroll.id === wk.id && p.state === 'walk');
      if (st.people.length < before) st.lost = t;
      if (forGood || (st.lost > -Infinity && t - st.lost < STROLL_REFILL)) continue;
      while (st.people.length < wk.n) {
        const p = newOwnAt(st.route.pts[0][0], st.route.pts[0][1]);
        if (!p) break;
        p.keep = true;                                            // not a runner: stays while strolling
        p.stroll = { id: wk.id, route: st.route, s: Math.random() * st.route.len, dir: Math.random() < 0.5 ? 1 : -1, pause: 0 };
        strollStep(p, 0);
        st.people.push(p);
      }
    }
    // a walk that's gone (its bridge broke, the park moved): its people run off
    for (const [id, st] of strolls) if (!seen.has(id)) { for (const p of st.people) if (p.stroll && p.stroll.id === id) leaveStroll(p, 3); strolls.delete(id); }
  }
  // off the walk: from now on a runner (they run while panicking and are gone when calm)
  function leaveStroll(p, panic) {
    p.stroll = null; p.keep = false; p.a = undefined;
    if (panic) p.panic = Math.max(p.panic || 0, panic);
  }
  function strollStep(p, dt) {
    const w = p.stroll, r = w.route;
    if (w.pause > 0) w.pause -= dt;
    else {
      w.s += p.speed * STROLL_PACE * w.dir * dt;
      if (r.loop) w.s = ((w.s % r.len) + r.len) % r.len;
      else if (w.s > r.len || w.s < 0) { w.s = Math.max(0, Math.min(r.len, w.s)); w.dir = -w.dir; w.pause = rnd(...STROLL_PAUSE); }
      if (dt > 0 && Math.random() < STROLL_PAUSE_CHANCE * dt) w.pause = rnd(...STROLL_PAUSE);
    }
    let i = 1; while (i < r.cum.length - 1 && r.cum[i] < w.s) i++;
    const a = r.pts[i - 1], b = r.pts[i], seg = r.cum[i] - r.cum[i - 1] || 1, f = Math.max(0, Math.min(1, (w.s - r.cum[i - 1]) / seg));
    p.x = a[0] + (b[0] - a[0]) * f; p.z = a[1] + (b[1] - a[1]) * f;
    w.y = a[2] !== undefined || b[2] !== undefined ? (a[2] ?? SIDEWALK_HEIGHT) + ((b[2] ?? SIDEWALK_HEIGHT) - (a[2] ?? SIDEWALK_HEIGHT)) * f : undefined;
    const dx = (b[0] - a[0]) * w.dir, dz = (b[1] - a[1]) * w.dir, l = Math.hypot(dx, dz) || 1;
    p.dir = [dx / l, dz / l];
    p.h = Math.atan2(p.dir[0], p.dir[1]);
    p.ox = p.oz = 0;
  }

  // ---------- visitors (the services script) ----------
  // visit(pts, then): a figure of ours walks the points (world [x, z]) at walking pace: into a public
  // building or a car ('gone': out of sight at the last point), or out to the sidewalk ('walk': on
  // along the sidewalks for VISIT_WALK s, then gone like a calm runner). A panic, fire or a shot
  // ends the visit: from then on they're a runner.
  function visitStep(p, dt) {
    const v = p.visit;
    if (v.wait > 0) { v.wait -= dt; return true; }
    let left = p.speed * dt;
    while (left > 0 && v.i < v.pts.length) {
      const [tx, tz] = v.pts[v.i], dx = tx - p.x, dz = tz - p.z, l = Math.hypot(dx, dz);
      if (l > 1e-6) { p.dir = [dx / l, dz / l]; p.h = Math.atan2(dx, dz); }
      if (l <= left) { p.x = tx; p.z = tz; left -= l; v.i++; continue; }
      p.x += (dx / l) * left; p.z += (dz / l) * left; left = 0;
    }
    p.ox = p.oz = 0;
    if (v.i < v.pts.length) return true;
    p.visitDone = true;
    if (v.then === 'walk') { p.visit = null; p.a = undefined; ensurePlaced(p); if (p.a === undefined) { p.state = 'gone'; return true; } p.keep = true; p.walkOn = rnd(VISIT_WALK[0], VISIT_WALK[1]); return false; }
    p.visit = null; p.keep = false; p.state = 'gone';
    return true;
  }

  // Walk into the building of door edge k (building is on the −n side).
  function startEnter(p, k) {
    const n = net.doors.get(k);
    const mid = midOf(k);
    p.state = 'enter';
    p.from = [p.x, p.z];
    p.to = [mid[0] - n[0] * 0.35, mid[1] - n[1] * 0.35];
    p.insideAt = p.to;                                           // where they are while inside (for collapses)
    p.t = 0; p.dur = Math.hypot(p.to[0] - p.x, p.to[1] - p.z) / p.speed;
    p.h = Math.atan2(p.to[0] - p.x, p.to[1] - p.z);
  }

  // Come out of a random door, onto the sidewalk on the building's side, then walk on.
  function startExit(p) {
    // a door that isn't in a place to stay away from; none (yet): stay in a while longer
    let k = null;
    for (let tries = 0; tries < 8 && !k; tries++) { const c = pick(net.doorList); if (!zoneAt(...midOf(c))) k = c; }
    if (!k) { p.timer = rnd(5, 15); return; }
    const n = net.doors.get(k), mid = midOf(k);
    const [x, y, t] = k.split(',').map((v, i) => (i < 2 ? +v : v));
    let a = tk(x, y), b = t === 'h' ? tk(x + 1, y) : tk(x, y + 1);
    // walk the direction that keeps the building on our right
    const [ax, ay] = net.xy.get(a), [bx, by] = net.xy.get(b);
    const r = rightOf(bx - ax, by - ay);
    if (r[0] * -n[0] + r[1] * -n[1] < 0) [a, b] = [b, a];
    p.state = 'exit';
    p.insideAt = null;
    p.side = 1;
    p.panic = 0;                                                 // comes out calm
    p.from = [mid[0] - n[0] * 0.35, mid[1] - n[1] * 0.35];
    p.x = p.from[0]; p.z = p.from[1];                            // at the door at once (not a frame where they went in)
    p.to = [mid[0] - n[0] * SIDEWALK_OFFSET, mid[1] - n[1] * SIDEWALK_OFFSET];
    p.t = 0; p.dur = Math.hypot(p.to[0] - p.from[0], p.to[1] - p.from[1]) / p.speed;
    p.h = Math.atan2(n[0], n[1]);
    p.next = [a, b];
  }

  function midOf(k) {
    const [x, y, t] = k.split(',');
    return t === 'h' ? [+x + 0.5, +y] : [+x, +y + 0.5];
  }

  // ---------- places to stay away from (ground zero, rubble) ----------
  const zones = [];                                              // { x, z, r, until }
  function zoneAt(x, z) {
    if (!zones.length) return null;
    const now = performance.now();
    for (let i = zones.length - 1; i >= 0; i--) {
      const zn = zones[i];
      if (zn.until < now) { zones.splice(i, 1); continue; }
      if (Math.hypot(x - zn.x, z - zn.z) < zn.r) return zn;
    }
    return null;
  }
  // a crater (core) is a place to stay away from for good; who's in it is taken over and falls in
  window.addEventListener('sc:ground-changed', (e) => {
    const c = e.detail && e.detail.crater; if (!c) return;
    zones.push({ x: c.x, z: c.z, r: c.r + 0.3, until: performance.now() + 1e10 });
    for (const q of everyone()) if (ownSet.has(q) && q.state === 'walk' && !q.parent) { q.planFor = null; q.zoneT = rnd(0, 0.3); }
  });
  const nodeZone = (n) => { const q = net.xy.get(n); return q ? zoneAt(q[0], q[1]) : null; };
  // walk (not run) away from (x, z) for a while: at junctions the way that leads furthest from it
  function walkAway(p, x, z, seconds) {
    ensurePlaced(p);                                             // (someone just taken over from the app)
    p.away = seconds; p.fleeFrom = [x, z]; p.planFor = null;
    if (p.state === 'walk' && !p.parent && p.dir && p.dir[0] * (x - p.x) + p.dir[1] * (z - p.z) > 0 && !onAsphalt(...edgePoint(p.a, p.dir, p.side, p.s))) {
      placeOnEdge(p, p.b, p.a, 1 - p.s, -p.side);                // turn round: same sidewalk, other way
    }
  }

  function step(p, dt) {
    if (p.state === 'gone' || p.frozen) return;
    if (p.burn) { burnStep(p, dt); if (p.state !== 'down' && p.lie > 0) return; }   // writhing / getting up: stays put
    if (p.state === 'down') { p.fall = Math.min(1, p.fall + dt / FALL_SECONDS); return; }   // lies still
    if (p.parent) { follow(p, dt); return; }
    if (p.panic > 0) p.panic -= dt;                              // calms down, indoors too
    if (p.away > 0) p.away -= dt;
    if (p.state === 'inside') {
      p.timer -= dt;
      if (p.timer <= 0 && net.doorList.length) startExit(p);
      return;
    }
    if (p.state === 'enter' || p.state === 'exit') {
      p.t += dt;
      const f = Math.min(1, p.t / Math.max(0.01, p.dur));
      p.x = p.from[0] + (p.to[0] - p.from[0]) * f;
      p.z = p.from[1] + (p.to[1] - p.from[1]) * f;
      p.ox = p.oz = 0;
      if (f >= 1) {
        if (p.state === 'enter') { p.state = 'inside'; p.timer = rnd(...INSIDE_SECONDS); }
        else { p.state = 'walk'; placeOnEdge(p, p.next[0], p.next[1], p.nextS ?? 0.5); p.nextS = undefined; }
      }
      return;
    }
    // hurt (a shot that didn't kill): once they've stopped running, they stand and wait for the ambulance
    if (p.hurt) {
      p.hurt.t += dt;
      if (!(p.panic > 0) && !(p.away > 0)) {
        p.hurt.wait += dt;
        if (p.hurt.wait > HURT_WAIT) { p.hurt = null; p.keep = false; }   // nobody came: they walk off (and are gone, a calm runner)
        else {
          // where the run ended: back to the sidewalk at walking pace (the ambulance stops at the road), then wait
          if (p.a === undefined) ensurePlaced(p);
          if (p.a !== undefined && Math.hypot(p.ox || 0, p.oz || 0) > 0.003) { p.lat = 0; place(p, dt); p.h = Math.atan2(-p.ox, -p.oz); }
          return;
        }
      }
    }
    // a visitor (services script) on their way in or out: until something makes them run
    if (p.visit) {
      if (p.panic > 0) { p.visit = null; p.keep = !!p.hurt; p.walkOn = 0; }   // a runner from now on
      else if (p.away > 0 || p.burn || p.hurt) { p.visit = null; p.a = undefined; ensurePlaced(p); if (p.a === undefined) { p.state = 'gone'; return; } }
      else if (visitStep(p, dt)) return;
    }
    if (p.walkOn > 0 && (p.walkOn -= dt) <= 0) p.keep = !!p.hurt;   // walked on long enough: gone when calm
    // strolling in a park, until something makes them run
    if (p.stroll) {
      if (p.panic > 0 || p.away > 0 || p.burn || (zones.length && zoneAt(p.x, p.z))) leaveStroll(p, Math.max(p.panic || 0, 3));
      else { strollStep(p, dt); return; }
    }
    // in a panic: running away, off the sidewalks
    if (p.panic > 0) {
      if (Math.random() < SCREAM_REPEAT * dt) scream(p, 0);
      runStep(p, dt);
      return;
    }
    p.run = undefined;
    if (p.a === undefined) { ensurePlaced(p); if (p.a === undefined) { p.state = 'gone'; return; } }   // calm again, kept: back to the sidewalk
    // walking along a sidewalk
    if (zones.length && (p.zoneT = (p.zoneT || 0) - dt) <= 0) {
      p.zoneT = rnd(0.4, 0.8);
      const zn = zoneAt(p.x, p.z);
      if (zn) { if (!(p.away > 0)) walkAway(p, zn.x, zn.z, 4); }  // in it: out, away from its middle
      else { const zb = nodeZone(p.b); if (zb && !nodeZone(p.a)) walkAway(p, zb.x, zb.z, 2); }   // heading in: turn back
    }
    const before = p.s;
    // about to step onto the road? look left and right first
    if (LOOK_BEFORE_CROSSING && trafficCars && mustWait(p, p.speed * dt, p.speed)) { p.waiting = (p.waiting || 0) + dt; place(p, dt); return; }
    p.waiting = 0;
    if (p.queue) { place(p, dt); return; }                       // someone right in front: wait a moment
    p.s += p.speed * dt;
    // passing the middle of a door on our side: maybe go in (calm people only: a runner runs on)
    if (before < 0.5 && p.s >= 0.5 && net.doorList.length) {
      const k = edgeKeyOf(p.a, p.b), n = net.doors.get(k);
      const r = sideOffset(p);   // the side of the street we're on
      if (n && !p.burn && !p.hurt && r[0] * -n[0] + r[1] * -n[1] > 0 && Math.random() < ENTER_CHANCE && !zoneAt(...midOf(k))) { place(p, dt); startEnter(p, k); return; }
    }
    plan(p);
    while (p.s >= p.s1) {                                        // round the corner, onto the next street
      const over = p.s - p.s1;
      placeOnEdge(p, p.b, p.plan, p.planS0 + over, p.planSide);
      plan(p);
    }
    place(p, dt);
  }

  // A child next to its parent, on the building side while walking. Parent dead: the child runs.
  function follow(c, dt) {
    const p = c.parent;
    if (p.state === 'down' || p.state === 'gone') { orphan(c); return; }
    c.state = p.state; c.panic = p.panic; c.fleeFrom = p.fleeFrom; c.insideAt = p.insideAt;
    if (p.state === 'inside') { c.fresh = true; return; }
    const hx = Math.sin(p.h), hz = Math.cos(p.h), r = rightOf(hx, hz);
    if (p.state === 'walk') { const o = sideOffset(p); c.cside = r[0] * o[0] + r[1] * o[1] >= 0 ? 1 : -1; }
    const tx = p.x + r[0] * c.cside * CHILD_GAP - hx * 0.006, tz = p.z + r[1] * c.cside * CHILD_GAP - hz * 0.006;
    if (c.fresh) { c.x = tx; c.z = tz; c.fresh = false; }
    else { const k = Math.min(1, dt * 10); c.x += (tx - c.x) * k; c.z += (tz - c.z) * k; }
    c.h = p.h;
  }
  function orphan(c) {
    const p = c.parent;
    c.parent = null; if (p.child === c) p.child = null;
    if (c.state === 'inside') { c.timer = rnd(...INSIDE_SECONDS); return; }
    const e = nearestEdge(c.x, c.z); if (!e) { c.state = 'gone'; return; }
    const [ax, ay] = net.xy.get(e.a), [bx, by] = net.xy.get(e.b);
    const away = Math.hypot(bx - p.x, by - p.z) > Math.hypot(ax - p.x, ay - p.z);
    if (away) placeOnEdge(c, e.a, e.b, e.s); else placeOnEdge(c, e.b, e.a, 1 - e.s);
    const r = rightOf(c.dir[0], c.dir[1]), lx = ax + (bx - ax) * e.s, lz = ay + (by - ay) * e.s;
    c.side = r[0] * (c.x - lx) + r[1] * (c.z - lz) >= 0 ? 1 : -1;
    const [px, pz] = edgePoint(c.a, c.dir, c.side, c.s);
    c.ox = c.x - px; c.oz = c.z - pz; c.lat = 0;                // eases from where they stand onto the sidewalk
    c.state = 'walk';
    panic(c, p.x, p.z, 15);
  }
  // rings of tiles around (x, z) until nothing further out can be nearer; ties go to the lower
  // edge index, as a scan of the whole list would
  function nearestEdge(x, z) {
    let best = null;
    const cx = Math.floor(x), cz = Math.floor(z), maxR = net.span + Math.abs(cx) + Math.abs(cz) + 2;
    const test = (i) => {
      const [a, b] = net.edges[i];
      const [ax, ay] = net.xy.get(a), [bx, by] = net.xy.get(b), ex = bx - ax, ey = by - ay, l2 = ex * ex + ey * ey || 1;
      const s0 = Math.max(0, Math.min(1, ((x - ax) * ex + (z - ay) * ey) / l2)), d = Math.hypot(ax + ex * s0 - x, ay + ey * s0 - z);
      if (!best || d < best.d || (d === best.d && i < best.i)) best = { a, b, s: s0, d, i };
    };
    for (let r = 0; r <= maxR; r++) {
      for (let gx = cx - r; gx <= cx + r; gx++) for (let gz = cz - r; gz <= cz + r; gz += (gx === cx - r || gx === cx + r || r === 0) ? 1 : 2 * r) {
        const list = net.edgeCells.get(tk(gx, gz)); if (list) for (const i of list) test(i);
      }
      if (best && best.d < r) break;
    }
    return best;
  }

  // ---------- passing each other ----------
  // Everyone outside, per cell of 0.25 tiles, rebuilt every frame.
  const PASS_CELL = 0.25;
  function crowdCells() {
    const cells = new Map();
    for (const p of everyone()) {
      if (p.state === 'inside' || p.state === 'gone') continue;
      const k = Math.floor(p.x / PASS_CELL) + ',' + Math.floor(p.z / PASS_CELL);
      (cells.get(k) || cells.set(k, []).get(k)).push(p);
    }
    return cells;
  }
  const hasChild = (p) => p.child && p.child.state !== 'down' && p.child.state !== 'gone' && p.child.state !== 'inside';
  // Someone close in front (or right beside): step aside, away from them (straight towards each
  // other: both to their own right). Next to a parent with a child there's less room, so step
  // aside further. Right behind someone who stands still (waiting at the kerb) or walks the same
  // way: wait behind them instead of walking into them (p.queue).
  function steer(p, cells, dt) {
    p.queue = false;
    if (p.state !== 'walk' || p.parent || p.visit || !p.dir) return;   // (visitors walk their own way)
    const f = p.dir, r = rightOf(f[0], f[1]);
    const cx = Math.floor(p.x / PASS_CELL), cz = Math.floor(p.z / PASS_CELL);
    const kid = hasChild(p) ? p.child : null;
    // a parent looks out for the child beside them too
    const kidLat = kid ? (kid.x - p.x) * r[0] + (kid.z - p.z) * r[1] : 0;
    let block = null;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const list = cells.get((cx + i) + ',' + (cz + j)); if (!list) continue;
      for (const q of list) {
        if (q === p || q === kid) continue;
        const dx = q.x - p.x, dz = q.z - p.z, along = dx * f[0] + dz * f[1];
        if (along <= -0.025 || along > PASS_LOOKAHEAD) continue;
        const lat = dx * r[0] + dz * r[1];
        const gap = kid ? Math.min(Math.abs(lat), Math.abs(lat - kidLat)) : Math.abs(lat);
        if (gap > 0.045) continue;
        if (!block || along < block.along) block = { q, along, gap };
      }
    }
    if (block && block.along > 0.004 && block.along < 0.04 && block.gap < 0.028) {
      const q = block.q.parent || block.q;
      const same = q.state === 'walk' && q.dir && q.dir[0] * f[0] + q.dir[1] * f[1] > 0.5;
      if (same && (q.waiting > 0 || q.queue || q.speed <= p.speed)) p.queue = true;
    }
    if (block) {
      // the whole group (parent + child) counts as one obstacle
      let q = block.q, gx = q.x, gz = q.z, wide = !!kid;
      if (q.parent) { gx = (q.x + q.parent.x) / 2; gz = (q.z + q.parent.z) / 2; wide = true; q = q.parent; }
      else if (hasChild(q)) { gx = (q.x + q.child.x) / 2; gz = (q.z + q.child.z) / 2; wide = true; }
      const lat = (gx - p.x) * r[0] + (gz - p.z) * r[1] - kidLat / 2;   // seen from the middle of our own pair
      const oncoming = q.state === 'walk' && q.dir && q.dir[0] * f[0] + q.dir[1] * f[1] < -0.5;
      const dirn = Math.abs(lat) > 0.004 ? -Math.sign(lat) : oncoming ? 1 : (p.lat >= 0 ? 1 : -1);
      p.lat = dirn * PASS_SHIFT * (wide ? 1.8 : 1);
      p.latHold = 0.6;
    } else if ((p.latHold = (p.latHold || 0) - dt) <= 0) p.lat = 0;
  }

  // ---------- looking before crossing ----------
  // distance to the nearest road line (any road, highways too); Infinity further than a tile away
  function roadDist(x, z) {
    const list = net.cells.get(tk(Math.floor(x), Math.floor(z)));
    let best = Infinity;
    if (list) for (const [ax, ay, bx, by] of list) {
      const cx = Math.max(Math.min(ax, bx), Math.min(Math.max(ax, bx), x)), cz = Math.max(Math.min(ay, by), Math.min(Math.max(ay, by), z));
      best = Math.min(best, Math.hypot(x - cx, z - cz));
    }
    return best;
  }
  const onAsphalt = (x, z) => roadDist(x, z) < ASPHALT + 0.015;

  // The next street at the coming junction and which side of it to take, decided in advance (so
  // we can look where we'll walk, and nobody changes their mind halfway across). Also where the
  // two sidewalk lines meet: this edge ends at s1, the next one starts at planS0.
  function plan(p) {
    const key = p.a + '>' + p.b + '/' + p.side;
    if (p.planFor === key) return;
    p.planFor = key;
    let options = (net.adj.get(p.b) || []).filter((c) => c !== p.a);
    if (zones.length && options.length) {
      // not into a place to stay away from: another way, or back the way we came; already in one: out
      const safe = options.filter((n) => !nodeZone(n));
      if (safe.length) options = safe;
      else if (!nodeZone(p.a)) options = [];
      else { const zn = nodeZone(p.b); if (zn) { p.fleeFrom = [zn.x, zn.z]; p.away = Math.max(p.away || 0, 2); } }
    }
    let next;
    if (!options.length) next = p.a;                             // dead end: turn around
    else if ((p.panic > 0 || p.away > 0) && p.fleeFrom) {
      // fleeing: the way that leads furthest from the danger (now and then the second best)
      const far = (n) => { const [x, y] = net.xy.get(n); return Math.hypot(x - p.fleeFrom[0], y - p.fleeFrom[1]); };
      const sorted = options.slice().sort((u, v) => far(v) - far(u));
      next = sorted.length > 1 && Math.random() < 0.2 ? sorted[1] : sorted[0];
    } else next = pick(options);
    const [bx, by] = net.xy.get(p.b), [nx, ny] = net.xy.get(next), dN = [nx - bx, ny - by];
    const o = sideOffset(p), rN = rightOf(dN[0], dN[1]), dot = dN[0] * p.dir[0] + dN[1] * p.dir[1];
    let side;
    if (dot > 0.5) side = p.side;                                // straight on: same side of the street
    else if (dot < -0.5) side = -p.side;                         // back the way we came: same sidewalk
    else {
      // round a corner: the side of the new street towards where we came from needs the fewest crossings
      side = rN[0] * -p.dir[0] + rN[1] * -p.dir[1] > 0 ? 1 : -1;
      if (!(p.panic > 0) && Math.random() < CROSS_CHANCE) side = -side;   // …or cross over to the other side
    }
    if (Math.abs(dot) > 0.5) { p.s1 = 1; p.planS0 = 0; }
    else {
      const oN = [rN[0] * side, rN[1] * side];
      p.s1 = 1 + SIDEWALK_OFFSET * (oN[0] * p.dir[0] + oN[1] * p.dir[1]);
      p.planS0 = SIDEWALK_OFFSET * (o[0] * dN[0] + o[1] * dN[1]);
    }
    p.plan = next; p.planSide = side;
  }

  // Where this person will be after walking `dist` further (on their sidewalk line, without stepping aside).
  function positionAhead(p, dist) {
    plan(p);
    const s = p.s + dist;
    if (s <= p.s1) return edgePoint(p.a, p.dir, p.side, s);
    const [bx, by] = net.xy.get(p.b), [nx, ny] = net.xy.get(p.plan);
    return edgePoint(p.b, [nx - bx, ny - by], p.planSide, Math.min(p.planS0 + s - p.s1, 0.999));
  }

  // Standing on the sidewalk with the next step on the asphalt: wait if a moving car would come
  // near any point of the crossing while we're there (with CROSSING_MARGIN to spare).
  function mustWait(p, stepLen, pace = p.speed) {
    if (onAsphalt(...positionAhead(p, 0))) return false;        // already crossing: keep going
    const first = positionAhead(p, Math.max(stepLen, 0.01) + 0.01);
    if (!onAsphalt(first[0], first[1])) return false;          // not about to cross
    const path = [];
    for (let d = 0.02; d < 1.2; d += 0.04) {
      const q = positionAhead(p, d), on = onAsphalt(q[0], q[1]);
      if (on) path.push([q[0], q[1], d / pace]);
      else if (path.length) { path.push([q[0], q[1], d / pace]); break; }   // back on the kerb
    }
    for (const c of trafficCars) {
      if (!(c.speed > 0.08) || !Number.isFinite(c.x)) continue;
      if (Math.hypot(c.x - path[0][0], c.z - path[0][1]) > 8) continue;
      const fx = Math.cos(c.heading), fz = Math.sin(c.heading);
      for (const [x, z, t] of path) {
        // does the car's line pass this point, and when is it there?
        const along = (x - c.x) * fx + (z - c.z) * fz, side = Math.abs(-(x - c.x) * fz + (z - c.z) * fx);
        if (side > 0.16 || along < -0.2) continue;                // not in its way, or already past
        const when = along / c.speed, busy = 0.2 / c.speed;      // the car covers the point for ±busy seconds
        if (Math.abs(when - t) < busy + CROSSING_MARGIN) return true;
      }
    }
    return false;
  }

  function place(p, dt = 0) {
    if (p.frozen) { p.x = p.fx; p.z = p.fz; p.h = p.fh; return; }   // test hook: stays where freeze() put them
    const [x, z] = edgePoint(p.a, p.dir, p.side, p.s);
    // stepping aside, measured away from the road (+) or towards it (−); with a child on the
    // building side the parent keeps a bit closer to the road. Eased in world space, so it doesn't
    // jump round corners.
    const child = hasChild(p);
    const u = Math.max(-0.04, Math.min(child ? 0.008 : 0.03, (p.lat || 0) * p.side + (child ? -0.014 : 0)));
    // (someone off the sidewalk – taken over in a doorway, back from a run – walks onto it: at most at their pace)
    const o = sideOffset(p), k = Math.min(1, dt * 6);
    let ex = (o[0] * u - (p.ox || 0)) * k, ez = (o[1] * u - (p.oz || 0)) * k;
    const el = Math.hypot(ex, ez), cap = p.speed * dt;
    if (el > cap) { ex *= cap / el; ez *= cap / el; }
    p.ox = (p.ox || 0) + ex; p.oz = (p.oz || 0) + ez;
    p.x = x + p.ox; p.z = z + p.oz;
    p.gy = Math.hypot(p.ox, p.oz) > 0.03 ? groundAt(p.x, p.z) : undefined;   // still off the sidewalk: on the ground there
    p.h = Math.atan2(p.dir[0], p.dir[1]);
  }

  // ---------- traffic: cars can run people over ----------
  // The app's traffic list (car objects with x, z, heading, speed …) comes from the core
  // (trafficCars, refreshed every frame).

  // Moving cars, grouped per tile so each person only checks the cars close by.
  function movingCars() {
    if (!trafficCars) return null;
    const map = new Map();
    for (const c of trafficCars) {
      if (!(c.speed > 0.08) || !Number.isFinite(c.x)) continue;
      const k = tk(Math.floor(c.x), Math.floor(c.z));
      (map.get(k) || map.set(k, []).get(k)).push(c);
    }
    return map;
  }

  // Is this person inside a car's box (in the car's own coordinates)? Then they're knocked over in
  // the car's driving direction.
  // a car runs someone over: calm people don't walk in front of cars; only panicking people, or a car
  // that suddenly speeds up (fleeing, police with siren), can still be hit. Returns true when hit.
  function hitByCar(p, byTile) {
    const tx = Math.floor(p.x), tz = Math.floor(p.z), R = 0.02 * SCALE;
    for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) {
      const list = byTile.get(tk(tx + ox, tz + oz)); if (!list) continue;
      for (const c of list) {
        const fx = Math.cos(c.heading), fz = Math.sin(c.heading);   // car forward (the app turns cars by −heading)
        const dx = p.x - c.x, dz = p.z - c.z;
        const lx = dx * fx + dz * fz, lz = -dx * fz + dz * fx;
        const faster = (c.boost || 1) > 1.01 || c.speed > c.base * 1.15;
        if (!(p.panic > 0) && !faster) continue;
        if (Math.abs(lx) < 0.115 + R && Math.abs(lz) < 0.0575 + R) {
          const q = ownOf(p);
          return !!q && knockDownP(q, { x: fx, y: 0, z: fz }, 'car');
        }
      }
    }
    return false;
  }

  // ---------- 3D figures ----------
  let legs = null, torsos = null, heads = null, hairs = null, parts = [], bald = null, M = null, V = null, group = null, flames = null;

  // ---------- blood ----------
  // Knocked down → a spray of drops (mostly away from the shot, some back towards it) that fall
  // with gravity and become flat stains where they land, and a pool that slowly spreads under the
  // upper body. Drops and stains share one ring buffer of MAX_BLOOD_DROPS.
  // body sizes (before SCALE): legs, torso, head; the head starts just above the neck
  const LEG = 0.048, TORSO = 0.055, HEAD = 0.022, HEAD_Y = LEG + TORSO + 0.002;
  let pools = null, dropMesh = null, dropHead = 0;
  const drops = [];
  const GRAVITY = 3;   // tiles/s²: the figures are miniatures, so a snappy fall reads better than real g

  // The ground at (x, z): the asphalt, the sidewalk beside a road (to 0.25 from its line), a
  // building's lot (round its masses), the hills, or the bare ground (y 0). Someone off the sidewalk
  // (a runner, a body where the run ended) stands on it: p.gy; on the sidewalk p.gy is unset.
  function groundAt(x, z) {
    const c = craterH(x, z);
    if (c < 0) return c;                                         // in a crater (core): nothing else is left there
    return c + flatGround(x, z);                                 // (on its rim: higher)
  }
  const craterH = (x, z) => { const c = window.scCore && window.scCore.craters; return c && c.count ? c.heightAt(x, z) : 0; };
  function flatGround(x, z) {
    const d = net ? roadDist(x, z) : 0;
    if (d < ASPHALT + 0.015) return ASPHALT_HEIGHT;
    if (d <= 0.25) return SIDEWALK_HEIGHT;
    const h = window.scMountains ? window.scMountains.heightAt(x, z) : 0;
    if (h > 0.001) return h;
    return onLot(x, z) ? LOT_HEIGHT : 0;
  }
  const baseY = (p) => (p.gy !== undefined ? p.gy : SIDEWALK_HEIGHT);
  // a crater opened under someone (standing, lying): they fall to its side or bottom
  function dropIntoCrater(p, dt) {
    if (p.drop === undefined && !craterH(p.x, p.z)) return;
    const g = groundAt(p.x, p.z), y = baseY(p);
    if (p.drop === undefined) { if (y > g + 0.002) p.drop = 0; else { if (craterH(p.x, p.z)) p.gy = g; return; } }
    p.drop -= GRAVITY * dt;
    p.gy = Math.max(g, y + p.drop * dt);
    if (p.gy <= g) p.drop = undefined;
  }

  // the blood setting (core: 1, 2, 4, 8, 16× as much) and the room for drops it gets
  const bloodF = () => (window.scCore && window.scCore.blood ? window.scCore.blood() : 1);
  const dropCap = () => MAX_BLOOD_DROPS * Math.min(4, bloodF());
  function pushDrop(d) {
    const cap = dropCap();
    if (drops.length < cap) drops.push(d); else { dropHead %= cap; drops[dropHead] = d; dropHead = (dropHead + 1) % cap; }
  }
  function addDrop(x, y, z, vx, vy, vz, size) {
    pushDrop({ x, y, z, vx, vy, vz, size, landed: false, rot: rnd(0, Math.PI) });
  }
  // a spray of n drops (× the blood setting) from (x, y, z) towards (dx, dz) – for other scripts (cops)
  function spatter(x, y, z, dx, dz, n, speed = 0.5, up = 0.4) {
    if (!BLOOD || !dropMesh) return false;
    const l = Math.hypot(dx, dz) || 1;
    for (let k = 0, m = Math.round(n * bloodF()); k < m; k++) {
      const sp = speed * rnd(0, 1);
      addDrop(x + rnd(-0.005, 0.005), y, z + rnd(-0.005, 0.005), dx / l * sp + rnd(-0.25, 0.25) * speed, rnd(0.05, 1) * up + 0.05, dz / l * sp + rnd(-0.25, 0.25) * speed, rnd(0.0025, 0.0055) * SCALE);
    }
    return true;
  }

  function bleed(p, dx, dy, dz, pool = true, drops = 1) {
    const y0 = baseY(p) + 0.08 * SCALE;                      // chest height
    for (let k = 0, n = Math.round(BLOOD_DROPS * bloodF() * drops); k < n; k++) {
      const back = Math.random() < 0.25 ? -0.5 : 1;                 // a quarter sprays back towards the shooter
      const sp = BLOOD_SPEED * rnd(0.25, 1) * back;
      const d = { x: p.x + rnd(-0.008, 0.008), y: y0 + rnd(-0.015, 0.015), z: p.z + rnd(-0.008, 0.008),
        vx: dx * sp + rnd(-0.25, 0.25) * BLOOD_SPEED, vy: Math.max(0, dy) * sp + rnd(0.05, 0.6) * BLOOD_SPEED,
        vz: dz * sp + rnd(-0.25, 0.25) * BLOOD_SPEED, size: rnd(0.0025, 0.0055) * SCALE, landed: false, rot: rnd(0, Math.PI) };
      pushDrop(d);
    }
    if (!pool) return;
    // the pool: under the chest/head, which lands about 0.07 away from the feet in the fall direction
    p.blood = { t: -rnd(0.4, 1.2), x: p.x + dx * 0.07 * SCALE, z: p.z + dz * 0.07 * SCALE,
      a: rnd(0, Math.PI * 2), sx: rnd(0.8, 1.25), sz: rnd(0.8, 1.25), size: BLOOD_POOL_SIZE * SCALE * rnd(0.75, 1.2) };
    p.blood.y = groundAt(p.blood.x, p.blood.z) + 0.0008;
  }

  function stepBlood(dt, n, m) {
    if (!pools) return;
    const hidden = new M().makeScale(0, 0, 0);
    for (let i = 0; i < n; i++) {
      const q = own[i], b = q && q.blood;
      if (!b || (q.state !== 'down' && q.state !== 'gone')) { pools.setMatrixAt(i, hidden); continue; }
      b.t += dt;
      const g = b.t <= 0 ? 0 : 1 - Math.pow(1 - Math.min(1, b.t / BLOOD_POOL_SECONDS), 2.2);   // fast at first, then slower
      const r = b.size * Math.max(0.001, g);
      m.makeRotationY(b.a);
      m.scale(new V(r * b.sx, 1, r * b.sz));
      m.setPosition(b.x, b.y, b.z);
      pools.setMatrixAt(i, m);
    }
    pools.count = n; pools.instanceMatrix.needsUpdate = true;
    // flying drops move every frame; a stain is written once, when it lands (or its slot is reused)
    const sv = stepBlood.v || (stepBlood.v = new V());
    let lo = Infinity, hi = -1;
    const sticky = STICK && stickReady(drops.length);
    for (let i = 0; i < drops.length; i++) {
      const d = drops[i];
      if (d.written === i) continue;                              // a stain, already in place
      if (!d.landed) {
        const px = d.x, py = d.y, pz = d.z;
        d.vy -= GRAVITY * dt;
        d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
        // into a wall, a car or a tree on the way down: it sticks there (the matrix is written)
        if (sticky && stickDrop(d, i, px, py, pz, m, sv)) { if (i < lo) lo = i; if (i > hi) hi = i; continue; }
        const gy = groundAt(d.x, d.z);
        if (d.y <= gy + 0.0006) { d.landed = true; d.y = gy + 0.0006 + (i % 7) * 0.00005; }   // tiny offsets: no flicker between stains
      }
      if (d.landed) {
        m.makeRotationY(d.rot).scale(sv.set(d.size * 1.8, 0.0004, d.size * rnd(1.8, 3.2))).setPosition(d.x, d.y, d.z);
        d.written = i;
      } else {
        m.makeRotationY(Math.atan2(d.vx, d.vz));
        m.scale(sv.set(d.size, d.size, d.size * (1 + Math.min(2, Math.hypot(d.vx, d.vy, d.vz) * 2))));   // stretched while flying
        m.setPosition(d.x, d.y, d.z);
      }
      dropMesh.setMatrixAt(i, m);
      if (i < lo) lo = i; if (i > hi) hi = i;
    }
    dropMesh.count = drops.length;
    if (hi >= 0) { if (dropMesh.instanceMatrix.addUpdateRange) dropMesh.instanceMatrix.addUpdateRange(lo * 16, (hi - lo + 1) * 16); dropMesh.instanceMatrix.needsUpdate = true; }
  }

  // ---------- blood sticking to walls, cars and trees ----------
  // A flying drop that runs into a building's wall or roof, a car or a tree trunk becomes a stain
  // there instead of on the ground: on a wall a short streak running down, on a car a stain that
  // drives along with it. Tested against boxes, never triangles: buildings' masses (scBuildings),
  // the app's car model (body + cabin, or the whole van) in the car's own frame, trees' trunks
  // (walk mode's props; a crown takes the drop in without a stain – crowns on open land sway).
  // Stains on a building that breaks (hit, cut into chunks, down) or a tree that falls are removed;
  // stains on a car disappear with it (its proxy hidden or gone).
  const stick = { at: -1e9, checkAt: -1e9, frame: 0, cells: new Map(), cars: new Map(), carsAt: -1, proxies: new Map(), batchGeo: new Map(), boxes: new Map(), stained: new Map(), inv: new Map(),
    n: { walls: 0, trees: 0, cars: 0 } };   // n: stains made so far (tests)
  const NONE = [];
  const STICK_CELL = 0.5;
  const cellOf = (x, z) => (Math.floor(x / STICK_CELL) + 5000) * 10000 + Math.floor(z / STICK_CELL) + 5000;
  function intoCells(map, x0, z0, x1, z1, e) {
    for (let a = Math.floor(x0 / STICK_CELL); a <= Math.floor(x1 / STICK_CELL); a++) for (let b = Math.floor(z0 / STICK_CELL); b <= Math.floor(z1 / STICK_CELL); b++) {
      const k = (a + 5000) * 10000 + b + 5000; let l = map.get(k); if (!l) map.set(k, (l = [])); l.push(e);
    }
  }
  const SEDAN = [[-0.11, 0.022, -0.0525, 0.11, 0.067, 0.0525], [-0.055, 0.067, -0.0445, 0.045, 0.115, 0.0445]];   // the app's car: body, cabin + roof
  // a building that is broken or about to be (shown as chunks, hit, down): its walls aren't boxes any more
  function buildingBroken(B, id) {
    if (B.alive && !B.alive(id)) return true;
    if (!B.isSolid || !B.isSolid(id)) return false;
    if (B.covers && B.covers(id)) return true;
    const st = B.state && B.state(id);
    return !!(st && (st.claimed || st.down || st.hits > 0));
  }
  // the world around the drops: buildings and trees in a grid, the car proxies (once a second while drops fly)
  function stickReady(nDrops) {
    if (!nDrops) return false;
    stick.frame++;
    const t = performance.now();
    if (t - stick.checkAt > 500) { stick.checkAt = t; unstickBroken(); }
    if (t - stick.at > 1000) {
      stick.at = t; stick.cells = new Map();
      const B = window.scBuildings;
      if (B && B.list) for (const bd of B.list()) {
        if (buildingBroken(B, bd.id)) continue;
        for (const b of bd.boxes || []) intoCells(stick.cells, b.x0, b.z0, b.x1, b.z1, { kind: 'b', id: bd.id, b });
      }
      const W = window.scWalk;
      if (W && W.propsNear) for (const pr of W.propsNear(0, 0, 1e9)) {
        if ((pr.kind !== 'tree' && pr.kind !== 'itree') || !pr.parts) continue;
        intoCells(stick.cells, pr.x - 0.13, pr.z - 0.13, pr.x + 0.13, pr.z + 0.13, { kind: 't', pr });
      }
      stick.proxies.clear(); stick.batchGeo.clear();
      scene.traverse((o) => {
        const c = o.userData && o.userData.car;
        if (c && typeof c.index === 'number') stick.proxies.set(c.index, o);
        if (o.isInstancedMesh && Array.isArray(o.userData.cars)) for (const k of o.userData.cars) stick.batchGeo.set(k, o.geometry);
      });
    }
    return true;
  }
  // the cars near drops this frame: by cell, with the inverse of their frame (made when first needed)
  function carsAround(key) {
    const f = stick.frame;
    if (stick.carsAt !== f) {
      stick.carsAt = f; stick.cars.clear(); stick.inv.clear();
      for (const [i, o] of stick.proxies) {
        if (!o.parent) continue;
        const e = o.matrixWorld.elements;
        if (Math.abs(e[0]) + Math.abs(e[5]) + Math.abs(e[10]) < 1e-3) continue;   // hidden (taken, frozen, swallowed)
        intoCells(stick.cars, e[12] - 0.2, e[14] - 0.2, e[12] + 0.2, e[14] + 0.2, i);
      }
    }
    return stick.cars.get(key);
  }
  function carBoxes(i) {
    const g = stick.batchGeo.get(i);
    if (!g) return SEDAN;
    let bx = stick.boxes.get(g);
    if (!bx) {
      if (!g.boundingBox) g.computeBoundingBox();
      const bb = g.boundingBox;
      bx = bb && bb.max.x - bb.min.x > 0.26 ? [[bb.min.x, bb.min.y + 0.02, bb.min.z, bb.max.x, bb.max.y, bb.max.z]] : SEDAN;   // the van: its whole box
      stick.boxes.set(g, bx);
    }
    return bx;
  }
  // which face of box b (x0, y0, z0, x1, y1, z1) a drop coming from p went in through: its normal
  function faceOf(b, px, py, pz, x, y, z) {
    if (py >= b[4]) return [0, 1, 0];
    if (px <= b[0]) return [-1, 0, 0]; if (px >= b[3]) return [1, 0, 0];
    if (pz <= b[2]) return [0, 0, -1]; if (pz >= b[5]) return [0, 0, 1];
    // already inside (it started in it): the nearest face
    const ds = [[x - b[0], -1, 0, 0], [b[3] - x, 1, 0, 0], [z - b[2], 0, 0, -1], [b[5] - z, 0, 0, 1], [b[4] - y, 0, 1, 0]];
    ds.sort((a, c) => a[0] - c[0]);
    return ds[0].slice(1);
  }
  // a stain's matrix on a face with normal n (unit, horizontal or up) at (x, y, z): flat on it,
  // on a wall stretched downwards (it runs)
  function stainMatrix(m, sv, d, n, x, y, z) {
    if (n[1] > 0.5) return m.makeRotationY(d.rot).scale(sv.set(d.size * 1.8, 0.0004, d.size * rnd(1.8, 3.2))).setPosition(x, y + 0.0006, z);
    const ax = stainMatrix.ax || (stainMatrix.ax = new V()), ay = stainMatrix.ay || (stainMatrix.ay = new V()), an = stainMatrix.an || (stainMatrix.an = new V());
    an.set(n[0], 0, n[2]); ay.set(0, 1, 0); ax.set(n[2], 0, -n[0]);   // x = up × n, y = up, z = n (right-handed)
    const run = rnd(1.6, 3.4);
    return m.makeBasis(ax, ay, an).scale(sv.set(d.size * rnd(1.2, 1.8), d.size * run, 0.0004))
      .setPosition(x + n[0] * 0.0006, y - d.size * run * 0.3, z + n[2] * 0.0006);
  }
  function remember(key, entry, i, d) {
    let s = stick.stained.get(key);
    if (!s) stick.stained.set(key, (s = { ...entry, list: [] }));
    s.list.push([i, d]);
  }
  function stickDrop(d, i, px, py, pz, m, sv) {
    const k = cellOf(d.x, d.z);
    // buildings and trees (they stand still)
    for (const e of stick.cells.get(k) || NONE) {
      if (e.kind === 'b') {
        const b = e.b;
        if (d.x < b.x0 || d.x > b.x1 || d.z < b.z0 || d.z > b.z1 || d.y < b.y0 || d.y > b.y1) continue;
        const n = faceOf([b.x0, b.y0, b.z0, b.x1, b.y1, b.z1], px, py, pz, d.x, d.y, d.z);
        const x = n[0] ? (n[0] > 0 ? b.x1 : b.x0) : d.x, z = n[2] ? (n[2] > 0 ? b.z1 : b.z0) : d.z, y = n[1] ? b.y1 : d.y;
        dropMesh.setMatrixAt(i, stainMatrix(m, sv, d, n, x, y, z));
        d.landed = true; d.written = i; d.stuck = 'b';
        remember('b:' + e.id, { kind: 'b', id: e.id }, i, d);
        stick.n.walls++;
        return true;
      }
      const pr = e.pr;
      if (pr.state !== 'up') continue;
      const trunk = pr.parts[0], dx = d.x - pr.x, dz = d.z - pr.z, r = Math.hypot(dx, dz);
      if (trunk && trunk.cyl && r < trunk.r && d.y >= trunk.y0 && d.y <= trunk.y1) {
        const nx = r > 1e-6 ? dx / r : 1, nz = r > 1e-6 ? dz / r : 0;
        dropMesh.setMatrixAt(i, stainMatrix(m, sv, d, [nx, 0, nz], pr.x + nx * trunk.r, d.y, pr.z + nz * trunk.r));
        d.landed = true; d.written = i; d.stuck = 't';
        remember('t:' + pr.key, { kind: 't', pr }, i, d);
        stick.n.trees++;
        return true;
      }
      for (let q = 1; q < pr.parts.length; q++) {                   // into the crown: gone in the leaves
        const s = pr.parts[q];
        if (s.c && (d.x - s.c[0]) ** 2 + (d.y - s.c[1]) ** 2 + (d.z - s.c[2]) ** 2 < s.r * s.r) {
          dropMesh.setMatrixAt(i, m.makeScale(0, 0, 0)); d.landed = true; d.written = i; d.stuck = 'leaves';
          return true;
        }
      }
    }
    // cars (they move): in the car's own frame, against its boxes
    const near = carStains && carsAround(k);
    if (near) for (const ci of near) {
      const o = stick.proxies.get(ci);
      let inv = stick.inv.get(ci);
      if (!inv) { inv = new M().copy(o.matrixWorld).invert(); stick.inv.set(ci, inv); }
      const P = sv.set(d.x, d.y, d.z).applyMatrix4(inv), x = P.x, y = P.y, z = P.z;
      for (const b of carBoxes(ci)) {
        if (x < b[0] || x > b[3] || y < b[1] || y > b[4] || z < b[2] || z > b[5]) continue;
        const Q = sv.set(px, py, pz).applyMatrix4(inv);
        const n = faceOf(b, Q.x, Q.y, Q.z, x, y, z);
        const fx = n[0] ? (n[0] > 0 ? b[3] : b[0]) : x, fz = n[2] ? (n[2] > 0 ? b[5] : b[2]) : z, fy = n[1] ? b[4] : y;
        addCarStain(o, stainMatrix(new M(), new V(), d, n, fx, fy, fz));
        dropMesh.setMatrixAt(i, m.makeScale(0, 0, 0)); d.landed = true; d.written = i; d.stuck = 'car';
        stick.n.cars++;
        return true;
      }
    }
    return false;
  }
  // stains on cars: their own instanced mesh, a ring of MAX_CAR_STAINS, moved with the car right
  // before every draw of the scene (onRender: the car has its place for this frame then)
  let carStains = null, carHead = 0, carCount = 0;
  const carList = [];
  function addCarStain(o, L) {
    const idx = carHead; carHead = (carHead + 1) % MAX_CAR_STAINS; carCount = Math.max(carCount, idx + 1);
    carList[idx] = { o, L };
  }
  function moveCarStains() {
    if (!carStains || !carCount) return;
    const W = moveCarStains.w || (moveCarStains.w = new M()), hidden = moveCarStains.h || (moveCarStains.h = new M().makeScale(0, 0, 0));
    for (let i = 0; i < carCount; i++) {
      const s = carList[i];
      if (!s || !s.o.parent) { if (s) carList[i] = null; carStains.setMatrixAt(i, hidden); continue; }
      s.o.updateWorldMatrix(true, false);
      carStains.setMatrixAt(i, W.multiplyMatrices(s.o.matrixWorld, s.L));
    }
    carStains.count = carCount; carStains.instanceMatrix.needsUpdate = true;
  }
  // stains on a building that broke or a tree that fell: hidden (if their slot wasn't reused since)
  function unstickBroken() {
    if (!stick.stained.size || !dropMesh) return;
    const B = window.scBuildings, hidden = new M().makeScale(0, 0, 0);
    let any = false;
    for (const [key, s] of stick.stained) {
      const gone = s.kind === 'b' ? !B || buildingBroken(B, s.id) : s.pr.state !== 'up';
      if (!gone) { s.list = s.list.filter(([i, d]) => drops[i] === d); if (!s.list.length) stick.stained.delete(key); continue; }
      for (const [i, d] of s.list) if (drops[i] === d) {
        dropMesh.setMatrixAt(i, hidden);
        if (dropMesh.instanceMatrix.addUpdateRange) dropMesh.instanceMatrix.addUpdateRange(i * 16, 16);
        any = true;
      }
      stick.stained.delete(key);
    }
    if (any) dropMesh.instanceMatrix.needsUpdate = true;
  }

  // ---------- bullet wounds ----------
  // Where a bullet went in, a flat red spot on the body's surface spreads over WOUND_SECONDS. It is
  // kept in the figure's own frame (on a face of its legs or torso box) and follows the body as it
  // falls. One instanced mesh for all, in a ring of MAX_WOUNDS slots; a wound whose person is gone
  // (blown apart, skinned, slot reused) is hidden.
  let woundMesh = null, woundHead = 0, woundCount = 0;
  const woundSlots = [];
  const LEG_BOX = [0.013, 0.008], TORSO_BOX = [0.016, 0.01];   // half width (x) and half depth (z), before SCALE
  // p standing, shot along d (unit), the bullet arriving at `at` (or null: the side facing the shooter, chest high)
  function addWound(p, d, at) {
    if (!WOUNDS || !woundMesh) return;
    const s = SCALE, kw = p.k ? CHILD_WIDTH : 1, kh = p.k ? CHILD_HEIGHT : 1;
    const c = Math.cos(p.h), sn = Math.sin(p.h);
    const toLocal = (x, z) => [c * x - sn * z, sn * x + c * z];    // the inverse of the figure's turn (rotation y by h)
    const l = Math.hypot(d.x, d.z) || 1;
    if (!at) at = { x: p.x - d.x / l * 0.02 * s, y: baseY(p) + (LEG + TORSO * 0.6) * s * kh, z: p.z - d.z / l * 0.02 * s };
    let [lx, lz] = toLocal(at.x - p.x, at.z - p.z);
    let ly = (at.y - baseY(p)) / kh;
    lx /= kw; lz /= kw;
    const [dx, dz] = toLocal(d.x / l, d.z / l);
    // which box: legs or torso; then onto the face the bullet came in through (of the four sides,
    // the one most facing the shot), the other coordinates kept inside that face
    const torso = ly >= LEG * s;
    const [hx, hz] = (torso ? TORSO_BOX : LEG_BOX).map((v) => v * s);
    const y0 = torso ? LEG * s : 0, y1 = torso ? (LEG + TORSO) * s : LEG * s;
    const side = Math.abs(dx) * hz > Math.abs(dz) * hx;              // in through a side (±x) or the front/back (±z)
    const half = side ? hz : hx;                                     // the face's half width
    const cap = Math.min(WOUND_SIZE * s, half * 0.7);                // the spot (an irregular disc up to 1.3 × its radius) stays on the face
    ly = Math.min(y1 - cap * 1.45, Math.max(y0 + cap * 1.45, ly));     // (turned, it can reach 1.45 × cap up or down)
    let n;
    if (side) { n = [-Math.sign(dx), 0, 0]; lx = n[0] * hx; lz = Math.min(half - cap, Math.max(cap - half, lz)); }
    else { n = [0, 0, -Math.sign(dz) || 1]; lz = n[2] * hz; lx = Math.min(half - cap, Math.max(cap - half, lx)); }
    const idx = woundHead; woundHead = (woundHead + 1) % MAX_WOUNDS; woundCount = Math.max(woundCount, idx + 1);
    woundSlots[idx] = { p, n, cap, x: lx + n[0] * 0.0004, y: ly, z: lz + n[2] * 0.0004, t: 0, a: rnd(0, Math.PI * 2), sx: rnd(0.8, 1.05), sy: rnd(0.85, 1.1) };
    p.wounded = true;
  }
  const woundL = { m: null, x: null, y: null, n: null, s: null };
  function stepWounds(dt) {
    if (!woundMesh || !woundCount) return;
    const L = woundL.m || (woundL.m = new M()), W = woundL.w || (woundL.w = new M()), hidden = woundL.h || (woundL.h = new M().makeScale(0, 0, 0));
    const ax = woundL.x || (woundL.x = new V()), ay = woundL.y || (woundL.y = new V()), an = woundL.n || (woundL.n = new V()), sv = woundL.s || (woundL.s = new V());
    for (let i = 0; i < woundCount; i++) {
      const w = woundSlots[i], p = w && w.p;
      if (!w || own[p.slot] !== p || p.state === 'gone' || p.state === 'inside' || !p.bodyM) {
        if (w) woundSlots[i] = null;
        woundMesh.setMatrixAt(i, hidden);
        continue;
      }
      w.t += dt;
      const g = 1 - Math.pow(1 - Math.min(1, w.t / WOUND_SECONDS), 2.5);   // fast at first, then slower
      const r = w.cap * (0.12 + 0.88 * g);
      // the spot is the pools' irregular disc (radius 1, facing +y): its y goes along the face normal,
      // x and z along the face (turned by a); x, n, x × n keeps it right-handed (instances aren't un-mirrored)
      an.set(w.n[0], w.n[1], w.n[2]);
      const ca = Math.cos(w.a), sa = Math.sin(w.a);
      const fx = w.n[2], fz = -w.n[0];                               // along the face: up × n
      ax.set(fx * ca, sa, fz * ca); ay.set(fx * sa, -ca, fz * sa);   // ay = x × n
      L.makeBasis(ax, an, ay).scale(sv.set(r * w.sx, 1, r * w.sy)).setPosition(w.x, w.y, w.z);
      W.multiplyMatrices(p.bodyM, L);
      woundMesh.setMatrixAt(i, W);
    }
    woundMesh.count = woundCount; woundMesh.instanceMatrix.needsUpdate = true;
  }

  // ---------- headshots ----------
  // The resident's own head (and hair) is hidden; a copy in their colours flies off with physics:
  // knocked along the shot and up, tumbling, bouncing and rolling to a stop on one of its faces.
  // From the neck of the falling body blood squirts in heartbeat pulses for a few seconds.
  let looseHeads = null, looseHair = null, looseLegs = null, looseTorsos = null;
  const loose = [];
  function behead(p, d) {
    if (!p || p.state === 'down' || p.state === 'gone' || !V || !looseHeads) return false;
    const i = p.slot;
    const l = Math.hypot(d.x, d.z) || 1, dx = d.x / l, dz = d.z / l;
    const neckY = baseY(p) + (HEAD_Y * (p.k || 1) + HEAD / 2) * SCALE;
    const h = { x: p.x, y: neckY, z: p.z, vx: dx * HEAD_SPEED * rnd(0.6, 1.2) + rnd(-0.2, 0.2), vy: HEAD_SPEED * rnd(0.4, 0.9) + Math.max(0, d.y || 0),
      vz: dz * HEAD_SPEED * rnd(0.6, 1.2) + rnd(-0.2, 0.2), rx: 0, ry: p.h, rz: 0, wx: rnd(-25, 25), wy: rnd(-10, 10), wz: rnd(-25, 25),
      rest: false, trail: 0.8, person: i, bald: bald[i] };
    heads.getColorAt(i, tmpC); const skin = tmpC.clone(); hairs.getColorAt(i, tmpC);
    addLoose(looseSets[0], h, skin, tmpC.clone());
    knockDownP(p, d);
    p.headless = true; p.squirt = BLOOD ? NECK_SQUIRT_SECONDS : 0;
    if (BLOOD) {   // a burst where the head was
      for (let k = 0; k < 18; k++) addDrop(p.x, neckY, p.z, dx * rnd(0, 1) * BLOOD_SPEED + rnd(-0.3, 0.3) * BLOOD_SPEED, rnd(0.1, 0.8) * BLOOD_SPEED, dz * rnd(0, 1) * BLOOD_SPEED + rnd(-0.3, 0.3) * BLOOD_SPEED, rnd(0.002, 0.005) * SCALE);
      if (p.blood) p.blood.size *= 1.4;                            // more blood: a bigger pool
    }
    return true;
  }
  let tmpC = null;

  // heartbeat squirts from the neck of a body, along the body's axis (m = the body's matrix)
  function squirt(p, m, dt, t) {
    p.squirt -= dt;
    const e = m.elements, k = HEAD_Y * SCALE * (p.k || 1);
    const nx = e[4] * k + e[12], ny = e[5] * k + e[13], nz = e[6] * k + e[14];
    const left = p.squirt / NECK_SQUIRT_SECONDS, beat = Math.max(0, Math.sin(t * 0.0001 * 2 * Math.PI * 25 + (p.x * 7)));   // ~2.5 beats per second
    const rate = 150 * left * (0.15 + beat * beat) * bloodF();
    p.squirtAcc = (p.squirtAcc || 0) + rate * dt;
    while (p.squirtAcc >= 1) {
      p.squirtAcc -= 1;
      const sp = BLOOD_SPEED * (0.35 + 0.9 * beat) * (0.4 + 0.6 * left) * rnd(0.7, 1.1);
      addDrop(nx, ny, nz, e[4] * sp + rnd(-0.08, 0.08), e[5] * sp + rnd(-0.08, 0.08) + 0.15, e[6] * sp + rnd(-0.08, 0.08), rnd(0.0018, 0.004) * SCALE);
    }
  }

  // loose parts (heads, and legs and torsos of residents blown apart): fall, tumble, bounce, roll
  // to a stop on one of their faces. set = { list, a: mesh, b: second mesh (hair) or null, half: [x, y, z] }
  const looseSets = [];
  function stepHeads(dt) {
    if (!looseHeads) return;
    for (const set of looseSets) stepLooseSet(set, dt);
  }
  function stepLooseSet(set, dt) {
    const m = new M(), q = new M(), [hx, hy, hz] = set.half, hidden = new M().makeScale(0, 0, 0);
    for (const h of set.list) {
      if (!h.rest && dt > 0) {
        h.vy -= GRAVITY * dt;
        h.x += h.vx * dt; h.y += h.vy * dt; h.z += h.vz * dt;
        h.rx += h.wx * dt; h.ry += h.wy * dt; h.rz += h.wz * dt;
        // lowest corner of the turned box
        q.makeRotationFromEuler(eul.set(h.rx, h.ry, h.rz));
        const e = q.elements, low = hx * Math.abs(e[1]) + hy * Math.abs(e[5]) + hz * Math.abs(e[9]);
        const g = groundAt(h.x, h.z);
        if (h.y - low < g) {
          h.y = g + low;
          if (h.vy < -0.15) { h.vy = -h.vy * 0.35; h.vx *= 0.55; h.vz *= 0.55; h.wx *= 0.6; h.wz *= 0.6; h.wy *= 0.6; }   // bounce
          else {                                                    // rolling: settle onto a face
            h.vy = 0;
            const f = Math.exp(-14 * dt); h.vx *= f; h.vz *= f; h.wx *= f; h.wy *= f; h.wz *= f;
            const snap = (a) => { const t = Math.round(a / (Math.PI / 2)) * (Math.PI / 2); return a + (t - a) * Math.min(1, dt * 8); };
            h.rx = snap(h.rx); h.rz = snap(h.rz);
            if (Math.hypot(h.vx, h.vz) < 0.01 && Math.abs(h.wx) + Math.abs(h.wz) < 0.3) {
              h.rx = Math.round(h.rx / (Math.PI / 2)) * (Math.PI / 2); h.rz = Math.round(h.rz / (Math.PI / 2)) * (Math.PI / 2);
              q.makeRotationFromEuler(eul.set(h.rx, h.ry, h.rz));
              const f2 = q.elements; h.y = g + hx * Math.abs(f2[1]) + hy * Math.abs(f2[5]) + hz * Math.abs(f2[9]); h.rest = true;
            }
          }
        }
        if (BLOOD && h.trail > 0) {                                 // a few drops trail behind it
          h.trail -= dt;
          if (Math.random() < dt * 30) addDrop(h.x, h.y - hy, h.z, h.vx * 0.3, h.vy * 0.3, h.vz * 0.3, rnd(0.0015, 0.003) * SCALE);
        }
      }
      m.makeRotationFromEuler(eul.set(h.rx, h.ry, h.rz)).setPosition(h.x, h.y, h.z);
      set.a.setMatrixAt(h.slot, m);
      if (set.b) set.b.setMatrixAt(h.slot, h.bald ? hidden : m);
    }
    for (const mesh of set.b ? [set.a, set.b] : [set.a]) { mesh.count = set.list.length; mesh.instanceMatrix.needsUpdate = true; }
  }
  // a new loose part in a set; colours [a, b]
  function addLoose(set, h, colA, colB) {
    const slot = set.list.length < MAX_LOOSE_HEADS ? set.list.length : (set.ring = ((set.ring || 0) + 1) % MAX_LOOSE_HEADS);
    set.list[slot] = h; h.slot = slot;
    set.a.setColorAt(slot, colA); set.a.instanceColor.needsUpdate = true;
    if (set.b && colB) { set.b.setColorAt(slot, colB); set.b.instanceColor.needsUpdate = true; }
  }

  // Blown apart (rocket): the resident is gone; legs, torso and head (with hair) fly off on their
  // own, away from the blast at (x, z), with a lot of blood. power ≈ how hard (tiles per second).
  function gib(p, x, z, power = 1.2) {
    if (!p || p.state === 'inside' || p.state === 'gone' || !looseHeads || !looseLegs) return false;
    const i = p.slot;
    const dx0 = p.x - x, dz0 = p.z - z, l = Math.hypot(dx0, dz0) || 1, dx = dx0 / l, dz = dz0 / l;
    const base = baseY(p);
    if (p.state !== 'down') died(p, 'blast');                      // (a body blown apart again doesn't count twice)
    const kick = (y) => ({ x: p.x + rnd(-0.01, 0.01), y, z: p.z + rnd(-0.01, 0.01), vx: dx * power * rnd(0.4, 1.1) + rnd(-0.4, 0.4), vy: power * rnd(0.4, 1.0),
      vz: dz * power * rnd(0.4, 1.1) + rnd(-0.4, 0.4), rx: 0, ry: p.h, rz: 0, wx: rnd(-30, 30), wy: rnd(-15, 15), wz: rnd(-30, 30), rest: false, trail: 1.2 });
    const c1 = new tmpC.constructor(), c2 = new tmpC.constructor();
    legs.getColorAt(i, c1); addLoose(looseSets[1], kick(base + (LEG / 2) * SCALE), c1.clone());
    torsos.getColorAt(i, c1); addLoose(looseSets[2], kick(base + (LEG + TORSO / 2) * SCALE), c1.clone());
    if (!p.headless) {
      heads.getColorAt(i, c1); hairs.getColorAt(i, c2);
      const h = kick(base + (HEAD_Y * (p.k || 1) + HEAD / 2) * SCALE); h.bald = bald[i];
      addLoose(looseSets[0], h, c1.clone(), c2.clone());
    }
    p.state = 'gone'; p.squirt = 0;
    if (BLOOD) {
      const y0 = base + 0.06 * SCALE;
      for (let k = 0, nd = Math.round(60 * bloodF()); k < nd; k++) addDrop(p.x, y0, p.z, dx * rnd(-0.3, 1) * BLOOD_SPEED * 1.5 + rnd(-0.6, 0.6) * BLOOD_SPEED, rnd(0.1, 1.2) * BLOOD_SPEED, dz * rnd(-0.3, 1) * BLOOD_SPEED * 1.5 + rnd(-0.6, 0.6) * BLOOD_SPEED, rnd(0.002, 0.006) * SCALE);
      p.blood = { t: -0.2, x: p.x, z: p.z, a: rnd(0, Math.PI * 2), sx: rnd(0.8, 1.25), sz: rnd(0.8, 1.25), size: BLOOD_POOL_SIZE * SCALE * 1.3, y: groundAt(p.x, p.z) + 0.0008 };
    }
    return true;
  }
  let eul = null;

  function findBase(proto, name) {
    while (proto && !Object.prototype.hasOwnProperty.call(proto, name)) proto = Object.getPrototypeOf(proto);
    return proto && proto.constructor;
  }

  // Box (min corner x0,y0,z0, size w,h,d) as plain triangles, with one vertex colour.
  function box(pos, nor, col, x0, y0, z0, w, h, d, c) {
    const x1 = x0 + w, y1 = y0 + h, z1 = z0 + d;
    const quad = (a, b, cc, dd, n) => { for (const v of [a, b, cc, a, cc, dd]) { pos.push(...v); nor.push(...n); col.push(...c); } };
    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]);
    quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1]);
    quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0]);
    quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]);
    quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0]);
    quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]);
  }

  function buildMeshes() {
    // Borrow three.js classes from objects already in the scene (no second copy of three.js).
    let inst = null, lambert = null, anyGeo = null, color = null;
    scene.traverse((o) => {
      if (o.isInstancedMesh && !inst) inst = o;
      if (o.isMesh && o.geometry && !anyGeo) anyGeo = o.geometry;
      const m = o.material;
      if (m && !Array.isArray(m) && m.isMeshLambertMaterial && !lambert) lambert = m;
      if (m && !Array.isArray(m) && m.color && m.color.isColor && !color) color = m.color;
    });
    if (!inst || !lambert || !anyGeo || !color) return false;
    const InstancedMesh = inst.constructor;
    const Geometry = findBase(Object.getPrototypeOf(anyGeo), 'translate');
    const Attr = anyGeo.attributes.position.constructor;
    const Material = lambert.constructor, Color = color.constructor;
    M = inst.matrix.constructor;
    V = inst.position.constructor;

    const geo = (build) => {
      const pos = [], nor = [], col = []; build(pos, nor, col);
      const g = new Geometry();
      g.setAttribute('position', new Attr(new Float32Array(pos), 3));
      g.setAttribute('normal', new Attr(new Float32Array(nor), 3));
      g.setAttribute('color', new Attr(new Float32Array(col), 3));
      return g;
    };
    const s = SCALE, W = [1, 1, 1];
    // Same slim width as before, taller: about 0.135 high, cars are about 0.115. Faces +z.
    const legsGeo = geo((p, n, c) => box(p, n, c, -0.013 * s, 0, -0.008 * s, 0.026 * s, LEG * s, 0.016 * s, W));
    const torsoGeo = geo((p, n, c) => box(p, n, c, -0.016 * s, LEG * s, -0.01 * s, 0.032 * s, TORSO * s, 0.02 * s, W));
    const hy = HEAD_Y;                                 // small neck gap
    const headGeo = geo((p, n, c) => box(p, n, c, -0.011 * s, hy * s, -0.011 * s, HEAD * s, HEAD * s, HEAD * s, W));
    const hairGeo = geo((p, n, c) => {
      box(p, n, c, -0.012 * s, (hy + HEAD - 0.003) * s, -0.012 * s, 0.024 * s, 0.009 * s, 0.024 * s, W);   // top
      box(p, n, c, -0.012 * s, (hy + 0.006) * s, -0.012 * s, 0.024 * s, (HEAD - 0.006) * s, 0.006 * s, W); // back
    });
    const mat = new Material({ vertexColors: true });
    // no winter snow on our figures (the app's snow shader whitens every upward face): a body lying
    // on its back – shot, or burnt black – would otherwise look snowed over at once
    mat.defines = { ...(mat.defines || {}), SNOW_COVER: '-0.50' };

    const n = MAX_PEOPLE;
    legs = new InstancedMesh(legsGeo, mat, n);
    torsos = new InstancedMesh(torsoGeo, mat, n);
    heads = new InstancedMesh(headGeo, mat, n);
    hairs = new InstancedMesh(hairGeo, mat, n);
    parts = [legs, torsos, heads, hairs];
    for (const m of parts) { m.frustumCulled = false; m.castShadow = true; m.receiveShadow = true; m.count = 0; }

    // a fixed, varied look per resident (seeded, so it's the same after every reload)
    let seed = 12345;
    const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const choose = (arr) => arr[Math.floor(r() * arr.length)];
    const weighted = (obj) => { const e = Object.entries(obj), tot = e.reduce((a, [, w]) => a + w, 0); let x = r() * tot;
      for (const [k, w] of e) { if ((x -= w) < 0) return k; } return e[0][0]; };
    const c = new Color();
    bald = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const skin = choose(SKINS);
      torsos.setColorAt(i, c.set(choose(SHIRTS)));
      legs.setColorAt(i, c.set(choose(TROUSERS)));
      heads.setColorAt(i, c.set(skin.c));
      hairs.setColorAt(i, c.set(weighted(skin.hair)));
      bald[i] = r() < BALD ? 1 : 0;
    }
    group = new (findBase(Object.getPrototypeOf(scene), 'add'))();   // plain Object3D container
    group.name = 'sc-residents';
    group.add(...parts);
    if (HEADSHOTS) {
      // loose heads: the same head and hair, centred on the head's middle
      const cy = (hy + HEAD / 2) * s;
      const freeHead = geo((p, n, c) => box(p, n, c, -0.011 * s, hy * s - cy, -0.011 * s, HEAD * s, HEAD * s, HEAD * s, W));
      const freeHair = geo((p, n, c) => {
        box(p, n, c, -0.012 * s, (hy + HEAD - 0.003) * s - cy, -0.012 * s, 0.024 * s, 0.009 * s, 0.024 * s, W);
        box(p, n, c, -0.012 * s, (hy + 0.006) * s - cy, -0.012 * s, 0.024 * s, (HEAD - 0.006) * s, 0.006 * s, W);
      });
      looseHeads = new InstancedMesh(freeHead, mat, MAX_LOOSE_HEADS);
      looseHair = new InstancedMesh(freeHair, mat, MAX_LOOSE_HEADS);
      // legs and torso centred on their middles (for residents blown apart)
      const freeLegs = geo((p, n, c) => box(p, n, c, -0.013 * s, -LEG / 2 * s, -0.008 * s, 0.026 * s, LEG * s, 0.016 * s, W));
      const freeTorso = geo((p, n, c) => box(p, n, c, -0.016 * s, -TORSO / 2 * s, -0.01 * s, 0.032 * s, TORSO * s, 0.02 * s, W));
      looseLegs = new InstancedMesh(freeLegs, mat, MAX_LOOSE_HEADS);
      looseTorsos = new InstancedMesh(freeTorso, mat, MAX_LOOSE_HEADS);
      for (const lm of [looseHeads, looseHair, looseLegs, looseTorsos]) { lm.frustumCulled = false; lm.castShadow = true; lm.receiveShadow = true; lm.count = 0; lm.setColorAt(0, c.set('#ffffff')); }
      group.add(looseHeads, looseHair, looseLegs, looseTorsos);
      const hh = (HEAD / 2) * s;
      looseSets.push({ list: loose, a: looseHeads, b: looseHair, half: [hh, hh, hh] },
        { list: [], a: looseLegs, b: null, half: [0.013 * s, (LEG / 2) * s, 0.008 * s] },
        { list: [], a: looseTorsos, b: null, half: [0.016 * s, (TORSO / 2) * s, 0.01 * s] });
      tmpC = new Color();
      eul = new (scene.rotation.constructor)();
    }
    if (BLOOD) {
      // pools: a flat, slightly irregular disc of radius 1 (scaled per person); drops: tiny cubes
      const poolGeo = geo((pp, nn, cc) => {
        const k = 14, rad = (j) => 1 + 0.18 * Math.sin(j * 2.1) + 0.12 * Math.cos(j * 3.7);
        for (let j = 0; j < k; j++) {
          const a0 = (j / k) * Math.PI * 2, a1 = ((j + 1) / k) * Math.PI * 2, r0 = rad(j), r1 = rad((j + 1) % k);
          pp.push(0, 0, 0, Math.sin(a0) * r0, 0, Math.cos(a0) * r0, Math.sin(a1) * r1, 0, Math.cos(a1) * r1);   // counter-clockwise from above: faces up
          for (let v = 0; v < 3; v++) { nn.push(0, 1, 0); cc.push(1, 1, 1); }
        }
      });
      const dropGeo = geo((pp, nn, cc) => box(pp, nn, cc, -0.5, -0.5, -0.5, 1, 1, 1, W));
      const bloodMat = new Material({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      // no winter snow over the blood (the app's snow shader, 0.9 when not set); SC_BLOOD: the graphics
      // script makes it wet (glossy, mirroring, sun highlights, lamps gleaming in it at night)
      bloodMat.defines = { ...(bloodMat.defines || {}), SNOW_COVER: '-0.50', SC_BLOOD: '' };
      pools = new InstancedMesh(poolGeo, bloodMat, n);
      dropMesh = new InstancedMesh(dropGeo, bloodMat, MAX_BLOOD_DROPS * 4);
      for (const b of [pools, dropMesh]) { b.frustumCulled = false; b.receiveShadow = true; b.count = 0; }
      for (let i = 0; i < n; i++) pools.setColorAt(i, c.set(i % 3 ? '#5c0707' : '#4a0505'));
      for (let i = 0; i < MAX_BLOOD_DROPS * 4; i++) dropMesh.setColorAt(i, c.set(['#8a0d0d', '#6d0909', '#a31414', '#5a0606'][i % 4]));
      group.add(pools, dropMesh);
      if (WOUNDS) {
        // bullet wounds: the pools' irregular disc on the body, the same wet blood material
        woundMesh = new InstancedMesh(poolGeo, bloodMat, MAX_WOUNDS);
        woundMesh.frustumCulled = false; woundMesh.receiveShadow = true; woundMesh.count = 0;
        for (let i = 0; i < MAX_WOUNDS; i++) woundMesh.setColorAt(i, c.set(['#7d0a0a', '#8f0d0d', '#6a0808'][i % 3]));
        group.add(woundMesh);
      }
      if (STICK) {
        // stains on cars: they drive along (moved right before every draw of the scene, when the car has its place)
        carStains = new InstancedMesh(dropGeo, bloodMat, MAX_CAR_STAINS);
        carStains.frustumCulled = false; carStains.receiveShadow = true; carStains.count = 0;
        for (let i = 0; i < MAX_CAR_STAINS; i++) carStains.setColorAt(i, c.set(['#8a0d0d', '#6d0909', '#a31414', '#5a0606'][i % 4]));
        group.add(carStains);
        const core = window.scCore;
        if (core && core.onRender) core.onRender((s) => { if (s === scene) moveCarStains(); return false; });
      }
    }
    // flames on burning people: unlit blocks (no light or shade: they glow), yellow, orange, red
    const K = window.scCore && window.scCore.classes && window.scCore.classes();
    const flameMat = K && K.Basic ? new K.Basic({ vertexColors: true }) : new Material({ vertexColors: true, emissive: '#ff8a1e' });
    flames = new InstancedMesh(geo((pp, nn, cc) => box(pp, nn, cc, -0.5, -0.5, -0.5, 1, 1, 1, W)), flameMat, MAX_FLAMES);
    flames.frustumCulled = false; flames.count = 0; flames.name = 'sc-resident-flames';
    for (let i = 0; i < MAX_FLAMES; i++) flames.setColorAt(i, c.set(['#ffd24a', '#ff8a1e', '#f0531f'][i % 3]));
    group.add(flames);
    scene.add(group);
    return true;
  }

  // compiled at load, not at the first one handed over (core 1.16): figures, blood, flames
  whenCore((c) => c.warm && c.warm(() => (built && group ? [group] : null)));

  // ---------- loop ----------
  let seenVersion = 0, frameNo = 0;
  function frame(dt, t) {
    frameNo++;
    const core = window.scCore;
    scene = scene || core.scene; trafficCars = core.traffic();
    if (!scene || !city) return;
    if (!built) { built = buildMeshes(); if (!built) return; }
    if (!group.parent) scene.add(group);                       // in case the app rebuilt its scene
    // the app redraws its roads a moment after the city changes: check which roads are highways once a second
    if (t - hwCheckedAt > 1000) {
      hwCheckedAt = t;
      const sig = [...highwayKeys()].sort().join(';');
      if (sig !== hwSig) { hwSig = sig; seenVersion = -1; }
    }
    if (seenVersion !== cityVersion || (appModule && net && !net.doorList.length && city.projects.length && !net.triedDoors)) {
      seenVersion = cityVersion;
      buildNetwork();
      if (appModule) net.triedDoors = true;
      spawn();
    }
    const P = nativeCrowd();
    if (P && !P.scHooked) hookCrowd(P);
    // the app's list is topped up when people have been taken out of it (at most twice a second);
    // not after a nuke (a zone that stays for good): the dead stay dead, nobody new walks the ruins
    if (P && P.list.length < crowdTarget && t - topUpAt > 500 && !zones.some((z) => z.until === Infinity)) { topUpAt = t; topUp(P); }
    if (net && t - strollCheckAt > 2000) { strollCheckAt = t; try { syncStrolls(); } catch (e) { console.warn('[residents] strolls', e); } }
    if (!tip) {
      tip = new M(); bodyM = new M(); headM = new M();
      childBody = new M().makeScale(CHILD_WIDTH, CHILD_HEIGHT, CHILD_WIDTH);
      childHead = new M().makeTranslation(0, -(1 - CHILD_HEIGHT) * HEAD_Y * SCALE, 0);
    }
    const hidden = new M().makeScale(0, 0, 0);
    const m = new M();
    const carsByTile = CAR_COLLISIONS ? movingCars() : null;
    // the app's people: a place to stay away from takes them in (they walk out of it), cars can run them over
    if (P) {
      const zonesNow = zones.length > 0 && t - zoneCheckAt > 250;
      if (zonesNow) zoneCheckAt = t;
      for (const q of P.list.slice()) {
        if (q.state === 'inside') continue;
        if (zonesNow && zoneAt(q.x, q.z)) { const r = ownOf(q, false); if (r) r.panic = Math.max(r.panic || 0, 3); continue; }
        if (carsByTile) hitByCar(q, carsByTile);
      }
    }
    // our own figures: walking (runners), lying, burning
    const crowd = dt > 0 ? crowdCells() : null;
    burners.length = 0;
    const n = own.length;
    for (let i = 0; i < n; i++) {
      const p = own[i];
      if (!p) continue;
      if (p.state === 'walk' && p.a === undefined && !p.stroll && !p.visit && !(p.panic > 0)) ensurePlaced(p);
      if (crowd) steer(p, crowd, dt);
      step(p, dt);
      // calm again (no panic, not in a place to stay away from, not burning): back to the app's crowd
      if (p.temp && p.state === 'walk' && !(p.panic > 0) && !(p.away > 0) && !p.burn && !p.frozen && !p.keep) p.state = 'gone';
      if (p.temp && p.state === 'inside') p.state = 'gone';                  // indoors: out of sight
      if (carsByTile && p.state !== 'inside' && p.state !== 'down' && p.state !== 'gone') hitByCar(p, carsByTile);
      if (p.state === 'inside' || p.state === 'gone') { for (const part of parts) part.setMatrixAt(i, hidden); continue; }
      if (dt > 0 && core.craters && core.craters.count) dropIntoCrater(p, dt);
      m.makeRotationY(p.h);
      let y = p.stroll && p.stroll.y !== undefined ? p.stroll.y : baseY(p);   // (on a park's bridge: its deck; off the sidewalk: the ground there)
      const lie = p.state === 'down' ? p.fall : p.lie || 0;
      if (lie > 0) {
        // tip over around the feet, away from the shot, speeding up like a real fall
        const f = lie * lie;
        let ang = (Math.PI / 2) * f;
        if (p.burn && p.state !== 'down' && p.burn.phase === 'writhe') {   // on fire on the ground: shaking
          const k = f * Math.max(0, 1 - p.burn.t / BURN_WRITHE);   // shaking less and less, then still
          ang += Math.sin(t * 0.031 + i) * 0.14 * k;
          m.makeRotationY(p.h + Math.sin(t * 0.019 + i * 1.7) * 0.35 * k);
        }
        tip.makeRotationAxis(p.axis, ang);
        m.premultiply(tip);
        y += 0.011 * SCALE * f;                                 // lying on its back, not half in the sidewalk
      }
      if (p.burn) burners.push(p);
      m.setPosition(p.x, y, p.z);
      if (p.k) {                                                // a child: smaller body, the same head on top of it
        bodyM.multiplyMatrices(m, childBody); headM.multiplyMatrices(m, childHead);
        legs.setMatrixAt(i, bodyM); torsos.setMatrixAt(i, bodyM); heads.setMatrixAt(i, p.headless ? hidden : headM);
        hairs.setMatrixAt(i, bald[i] || p.headless ? hidden : headM);
      } else {
        legs.setMatrixAt(i, m); torsos.setMatrixAt(i, m); heads.setMatrixAt(i, p.headless ? hidden : m);
        hairs.setMatrixAt(i, bald[i] || p.headless ? hidden : m);
      }
      if (p.wounded) (p.bodyM || (p.bodyM = new M())).copy(p.k ? bodyM : m);   // the wounds follow the body (stepWounds)
      if (p.squirt > 0 && dt > 0) squirt(p, m, dt, t);
    }
    for (const part of parts) { part.count = n; part.instanceMatrix.needsUpdate = true; }
    stepFire(dt, t, crowd);
    if (HEADSHOTS) stepHeads(dt);
    if (BLOOD) stepBlood(dt, n, m);
    stepWounds(dt);
  }
  let tip = null, bodyM = null, headM = null, childBody = null, childHead = null;
  // Flames on everyone burning (3 flickering blocks each, one instanced mesh), a bit of smoke, and
  // the fire spreading to whoever touches them.
  const burners = [];
  let smokeAcc = 0;
  // Burning ground (other scripts: groundFire): { x, z, r, until }. People keep away from it and
  // catch fire while they stand in it.
  const groundFires = [];
  let fearAcc = 0;
  // Fire is scary: everyone outside (and on their feet) within FIRE_FEAR of a person on fire, a
  // burning body or burning ground walks away from it – runs, when it's close. The app's people
  // are taken over for that (as runners: back to the app when they've calmed down).
  function fearFire(dt, crowd) {
    fearAcc += dt;
    if (fearAcc < FIRE_FEAR_EVERY || !crowd) return;
    const step = fearAcc; fearAcc = 0;
    const tNow = now();
    for (let i = groundFires.length - 1; i >= 0; i--) if (groundFires[i].until < tNow) groundFires.splice(i, 1);
    if (!burners.length && !groundFires.length) return;
    const sources = burners.map((p) => ({ x: p.x, z: p.z, r: 0 })).concat(groundFires);
    const catchChance = 1 - Math.exp(-GROUND_FIRE_RATE * step);
    for (const src of sources) {
      const reach = src.r + FIRE_FEAR, c = Math.ceil(reach / PASS_CELL), cx = Math.floor(src.x / PASS_CELL), cz = Math.floor(src.z / PASS_CELL);
      for (let a = -c; a <= c; a++) for (let b = -c; b <= c; b++) {
        const list = crowd.get((cx + a) + ',' + (cz + b)); if (!list) continue;
        for (const q of list) {
          if (q.burn || q.state === 'down' || q.state === 'gone' || q.state === 'inside' || q.lie > 0) continue;
          const d = Math.hypot(q.x - src.x, q.z - src.z);
          if (d > reach) continue;
          if (src.r > 0 && d <= src.r && Math.random() < catchChance) { ignite(q, src.x, src.z); continue; }   // standing in the flames
          if (q.fireFear > tNow || (q.parent && q.parent.fireFear > tNow)) continue;   // already on their way
          const p = ownOf(q.parent || q, false); if (!p) continue;  // (a child goes with its parent)
          p.fireFear = tNow + 1.5;
          if (d < src.r + FIRE_FEAR * 0.45) panic(p, src.x, src.z, rnd(3, 5)); else walkAway(p, src.x, src.z, rnd(3, 5));
        }
      }
    }
  }
  function stepFire(dt, t, crowd) {
    burning = burners.length;
    if (!flames) return;
    const e = flames.instanceMatrix.array, core = window.scCore;
    let k = 0;
    for (const p of burners) {
      const lie = p.state === 'down' ? p.fall : p.lie || 0, ang = (Math.PI / 2) * lie * lie, sa = Math.sin(ang), ca = Math.cos(ang);
      const dx = p.axis ? -p.axis.z : 0, dz = p.axis ? p.axis.x : 0, kk = p.k || 1, y0 = baseY(p) + 0.004;
      const fade = p.state === 'down' ? Math.max(0, Math.min(1, (BURN_CORPSE - (p.burn.dead || 0)) / 4)) : 1;   // dying down
      for (let j = 0; j < 3 && k < MAX_FLAMES; j++, k++) {
        const h = (0.025 + j * 0.04) * kk * SCALE, fl = 0.75 + 0.5 * Math.random();
        const w = (0.03 - j * 0.004) * SCALE * fl * fade, hh = w * (1.6 + Math.random()), a = Math.random() * 6.28, c = Math.cos(a), s = Math.sin(a);
        const o = k * 16;
        e[o] = w * c; e[o + 1] = 0; e[o + 2] = -w * s; e[o + 3] = 0;
        e[o + 4] = 0; e[o + 5] = hh; e[o + 6] = 0; e[o + 7] = 0;
        e[o + 8] = w * s; e[o + 9] = 0; e[o + 10] = w * c; e[o + 11] = 0;
        e[o + 12] = p.x + dx * h * sa + rnd(-0.004, 0.004); e[o + 13] = y0 + h * ca + hh * 0.3; e[o + 14] = p.z + dz * h * sa + rnd(-0.004, 0.004); e[o + 15] = 1;
      }
    }
    flames.count = k;
    if (k) { if (flames.instanceMatrix.addUpdateRange) flames.instanceMatrix.addUpdateRange(0, k * 16); flames.instanceMatrix.needsUpdate = true; }
    if (dt > 0) fearFire(dt, crowd);
    if (!burners.length || !(dt > 0)) return;
    // smoke: about 3 puffs a second per person on fire (the core's solid puffs)
    if (core && core.smoke) {
      smokeAcc += burners.length * 3 * dt;
      while (smokeAcc >= 1) {
        smokeAcc -= 1;
        const p = burners[(Math.random() * burners.length) | 0];
        core.smoke('smoke', p.x + rnd(-0.01, 0.01), baseY(p) + (p.lie > 0.5 || p.state === 'down' ? 0.04 : 0.13), p.z + rnd(-0.01, 0.01),
          { vy: rnd(0.15, 0.3), rise: rnd(0.2, 0.35), size: rnd(0.02, 0.035), grow: 3, life: rnd(1.5, 2.5), drag: 1 });
      }
    }
    // touching someone on fire: alight too (a chance per second of touching: brushing past isn't always enough)
    if (!crowd) return;
    for (const p of burners) {
      const chance = BURN_TOUCH_RATE[p.state === 'down' || (p.burn && p.burn.phase !== 'run') ? 1 : 0] * dt;
      const cx = Math.floor(p.x / PASS_CELL), cz = Math.floor(p.z / PASS_CELL);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        const list = crowd.get((cx + a) + ',' + (cz + b)); if (!list) continue;
        for (const q of list) if (q !== p && !q.burn && Math.abs(q.x - p.x) < BURN_TOUCH && Math.abs(q.z - p.z) < BURN_TOUCH && Math.hypot(q.x - p.x, q.z - p.z) < BURN_TOUCH && Math.random() < chance) ignite(q, p.x, p.z);
      }
    }
  }
  whenCore((c) => {
    c.onFrame(frame);
    if (c.settings) {
      c.settings.define({ id: 'residents', label: 'Drukte op straat', min: 0.5, max: 8, step: 0.5, value: DENSITY_DEFAULT,
        format: (v) => `${+(v / DENSITY_DEFAULT).toFixed(2)}×`,
        help: 'Hoeveel mensen er op de stoepen lopen, vergeleken met de standaard van de app (1×). Meer mensen = drukker, maar zwaarder.' });
      c.settings.onChange('residents', () => { const P = nativeCrowd(); if (P && P.scHooked) applyDensity(P); });
    }
  });

  // ---------- deaths ----------
  // Every death is announced (the bodycount script counts them): sc:kill { x, z, cause }.
  let deaths = 0;
  function died(p, cause) {
    deaths++;
    window.dispatchEvent(new CustomEvent('sc:kill', { detail: { x: p.x, z: p.z, cause, who: 'resident' } }));
  }

  // ---------- screams ----------
  // A sawtooth voice through vowel formants ("aaah"), with a pitch that shoots up and sags, a
  // shaky vibrato and some breath noise. Each person keeps their own voice. In walk mode the
  // loudness and left/right follow where they are; seen from above everyone is fairly quiet.
  let audio = null, screaming = 0, lastScream = 0, noiseBuf = null;
  function scream(p, delay = 0, short = false) {
    if (!SCREAMS) return;
    const now = performance.now();
    if (screaming >= MAX_SCREAMS || now - lastScream < 90) return;
    let vol = SCREAM_VOLUME * 0.3, pan = 0;
    const w = window.scWalk;
    if (w && w.walking && w.player) {
      const pl = w.player, dx = p.x - pl.x, dz = p.z - pl.z, d = Math.hypot(dx, dz);
      if (d > SCREAM_HEARING) return;
      vol = SCREAM_VOLUME / (1 + d * d * 0.5);
      pan = Math.max(-1, Math.min(1, (dx * Math.cos(pl.yaw) - dz * Math.sin(pl.yaw)) / (d || 1))) * Math.min(1, d * 2);
    }
    if (vol < 0.01) return;
    lastScream = now;
    try {
      audio = audio || (window.scCore && window.scCore.audio ? window.scCore.audio() : new AudioContext());
      if (audio.state === 'suspended') audio.resume();
      const a = audio, t = a.currentTime + delay;
      const f0 = p.voice || (p.voice = Math.random() < 0.55 ? rnd(780, 1150) : rnd(430, 680));
      const len = short ? rnd(0.25, 0.45) : rnd(0.6, 1.4);
      const osc = a.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f0 * 0.75, t);
      osc.frequency.exponentialRampToValueAtTime(f0 * rnd(1.05, 1.2), t + Math.min(0.15, len * 0.3));
      osc.frequency.exponentialRampToValueAtTime(f0 * rnd(0.9, 1.0), t + len * 0.7);
      osc.frequency.exponentialRampToValueAtTime(f0 * rnd(0.55, 0.7), t + len);
      const lfo = a.createOscillator(), lfoGain = a.createGain();   // the shaky voice
      lfo.frequency.value = rnd(5, 9); lfoGain.gain.value = f0 * rnd(0.02, 0.05);
      lfo.connect(lfoGain); lfoGain.connect(osc.frequency);
      const shaper = a.createWaveShaper(), curve = new Float32Array(256);   // a bit of rasp
      for (let i = 0; i < 256; i++) { const x = i / 128 - 1; curve[i] = Math.tanh(x * 2.5); }
      shaper.curve = curve;
      const voice = a.createGain(), pn = a.createStereoPanner ? a.createStereoPanner() : null;   // (not `out`: that's the sound output)
      osc.connect(shaper);
      for (const [fr, q, g] of [[rnd(800, 1000), 5, 1], [rnd(1150, 1450), 6, 0.7], [rnd(2600, 3000), 8, 0.35]]) {   // "aaah"
        const bp = a.createBiquadFilter(), bg = a.createGain();
        bp.type = 'bandpass'; bp.frequency.value = fr; bp.Q.value = q; bg.gain.value = g;
        shaper.connect(bp); bp.connect(bg); bg.connect(voice);
      }
      if (!noiseBuf) { noiseBuf = a.createBuffer(1, a.sampleRate, a.sampleRate); const ch = noiseBuf.getChannelData(0); for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1; }
      const noise = a.createBufferSource(), nf = a.createBiquadFilter(), ng = a.createGain();
      noise.buffer = noiseBuf; nf.type = 'bandpass'; nf.frequency.value = 2500; nf.Q.value = 1; ng.gain.value = 0.25;
      noise.connect(nf); nf.connect(ng); ng.connect(voice);
      const env = a.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.exponentialRampToValueAtTime(vol, t + 0.04);
      env.gain.setValueAtTime(vol, t + len * 0.6);
      env.gain.exponentialRampToValueAtTime(0.0001, t + len);
      voice.connect(env);
      if (pn) { pn.pan.value = pan; env.connect(pn); pn.connect(out(a)); } else env.connect(out(a));
      screaming++;
      osc.onended = () => { screaming--; };
      for (const s of [osc, lfo, noise]) { s.start(t); s.stop(t + len + 0.05); }
    } catch (e) { /* no audio */ }
  }

  // resident i's own colours, as hex strings (null when the figures aren't built yet)
  function colorsOf(p) {
    const i = p.slot;
    try {
      const Col = torsos && torsos.material && torsos.material.color && torsos.material.color.constructor;
      if (!Col) return null;
      const c = new Col(), hex = (m) => { m.getColorAt(i, c); return '#' + c.getHexString(); };
      return { shirt: hex(torsos), trousers: hex(legs), skin: hex(heads), hair: hex(hairs), bald: !!(bald && bald[i]) };
    } catch (e) { return null; }
  }

  // ---------- for other scripts (walk mode shoots with this) ----------
  // hit(origin, direction, maxDistance) → { index, t } of the nearest standing resident on that line.
  // knockDown(id, direction) → makes them fall over (away from the shot) and stay down.
  // knocks a figure of ours over, away from the shot; false if they're down already
  // at: where the bullet arrived (walk mode), for the wound; without it the wound goes chest high on the side it came from
  function knockDownP(p, d, cause, at) {
    if (!p || p.state === 'down' || p.state === 'gone' || !V) return false;
    const l = Math.hypot(d.x, d.z) || 1;
    p.since = now();
    if (p.lie > 0.5 && p.axis) { p.state = 'down'; p.fall = p.lie; p.lie = 0; died(p, cause || 'shot'); return true; }   // already on the ground (on fire)
    if (!cause || cause === 'shot') addWound(p, d, at);                // still standing: its frame is rotation h at its feet
    p.state = 'down'; p.fall = 0; p.lie = 0;
    if (p.hurt) { p.hurt = null; p.keep = false; }
    p.axis = new V(d.z / l, 0, -d.x / l);                    // horizontal axis ⟂ to the shot
    died(p, cause || 'shot');
    if (Math.random() < 0.3) scream(p, 0, true);
    if (BLOOD) bleed(p, d.x / l, d.y || 0, d.z / l);
    return true;
  }

  // A bullet that doesn't kill (shots 1 … SHOTS_TO_KILL − 1): a wound, a spray of blood, a scream,
  // and they run off bleeding (HURT_PANIC s); then they stand still, hurt (p.hurt, kept: not removed
  // like a calm runner), until the ambulance takes them (collect) or HURT_WAIT s have passed.
  // Event sc:hurt { x, z, id } (the services script sends an ambulance).
  function shoot(p, d, at) {
    if (!p || p.state === 'down' || p.state === 'gone' || !V) return false;
    p = ownOf(p);
    if (!p) return false;
    p.shots = (p.shots || 0) + 1;
    if (p.shots >= SHOTS_TO_KILL || p.lie > 0.5) return knockDownP(p, d, 'shot', at);
    if (p.parent) orphan(p);
    if (p.child) orphan(p.child);
    if (p.stroll) leaveStroll(p, 0);
    addWound(p, d, at);
    const l = Math.hypot(d.x, d.z) || 1;
    if (BLOOD) bleed(p, d.x / l, d.y || 0, d.z / l, false, 0.5);
    scream(p, 0, true);
    p.since = now();
    p.hurt = { t: 0, wait: 0 }; p.keep = true; p.temp = true;
    if (p.state === 'walk') panic(p, p.x - d.x, p.z - d.z, rnd(HURT_PANIC[0], HURT_PANIC[1]));
    window.dispatchEvent(new CustomEvent('sc:hurt', { detail: { x: p.x, z: p.z, id: idOf(p) } }));
    return true;
  }

  window.scResidents = {
    // hit(origin, direction, maxDistance) → { index, t, head, person } of the nearest standing person on that
    // line. index is their id (for knockDown, skin, … later on, when the beam arrives).
    hit(o, d, max = 30) {
      const HR = 0.0125 * SCALE;
      const a = d.x * d.x + d.z * d.z;
      let best = null;
      for (const p of everyone()) {
        if (p.state === 'inside' || p.state === 'down' || p.state === 'gone') continue;
        const k = p.k || 1;                                       // children: shorter and slimmer, same head
        const H = (0.135 - (1 - k) * HEAD_Y) * SCALE, R = 0.02 * (p.kw || (p.k ? CHILD_WIDTH : 1)) * SCALE, g0 = baseY(p), neck = g0 + (HEAD_Y * k - 0.002) * SCALE;
        const ex = o.x - p.x, ez = o.z - p.z;
        const ts = [];
        if (a > 1e-9) {
          // standing person = upright cylinder; where does the line enter it?
          const b = 2 * (ex * d.x + ez * d.z), c = ex * ex + ez * ez - R * R, disc = b * b - 4 * a * c;
          if (disc >= 0) { const sq = Math.sqrt(disc); ts.push((-b - sq) / (2 * a), (-b + sq) / (2 * a)); }
        }
        if (Math.abs(d.y) > 1e-9) ts.push((g0 + H - o.y) / d.y);   // the top of the head
        for (const t of ts) {
          if (!(t > 0 && t < max)) continue;
          const y = o.y + d.y * t, x = o.x + d.x * t - p.x, z = o.z + d.z * t - p.z;
          if (y >= g0 && y < neck && x * x + z * z <= R * R * 1.0001 && (!best || t < best.t)) best = { index: idOf(p), t, head: false, person: p };
        }
        // the head: narrower than the body, from the neck up (side or top)
        const hts = [];
        if (a > 1e-9) {
          const b = 2 * (ex * d.x + ez * d.z), c = ex * ex + ez * ez - HR * HR, disc = b * b - 4 * a * c;
          if (disc >= 0) hts.push((-b - Math.sqrt(disc)) / (2 * a));
        }
        if (Math.abs(d.y) > 1e-9) hts.push((g0 + H - o.y) / d.y);
        for (const t of hts) {
          if (!(t > 0 && t < max)) continue;
          const y = o.y + d.y * t, x = o.x + d.x * t - p.x, z = o.z + d.z * t - p.z;
          if (y >= neck && y <= g0 + H + 1e-6 && x * x + z * z <= HR * HR * 1.0001 && (!best || t < best.t)) best = { index: idOf(p), t, head: true, person: p };
        }
      }
      return best;
    },
    // Skinned (the skinner script) or torn apart by a tree (the yuletide grenade): the person is
    // taken out of the city and their place is returned ({ x, z, y, h, k, th, colors }) so the
    // weapon can draw the body itself; null when there's nobody to take. cause: for the sc:kill
    // event (default 'skinned'). colors: their own shirt, trousers, skin and hair (hex), and bald.
    skin(x, cause) {
      const p = alive(x);
      if (!p) return null;
      if (p.state !== 'down') died(p, cause || 'skinned');
      p.state = 'gone'; p.squirt = 0; p.burn = null;
      const k = p.k || 1;
      return { x: p.x, z: p.z, y: baseY(p), k, h: (0.135 - (1 - k) * HEAD_Y) * SCALE, th: p.h, colors: colorsOf(p) };
    },
    // the app's crowd is n smaller for good: nobody is topped up to replace them (the snap)
    shrinkCrowd(n = 1) { crowdTarget = Math.max(0, crowdTarget - n); return crowdTarget; },
    // Test hooks: freeze(x, z, facing) pins the walking adult nearest to (x, z) at exactly that
    // spot (returns their id, or -1); unfreeze(id) lets them walk again.
    freeze(x, z, facing = 0) {
      let best = null, bd = Infinity;
      for (const q of everyone()) {
        if (q.state !== 'walk' || q.parent) continue;
        const d = Math.hypot(q.x - x, q.z - z);
        if (d < bd) { bd = d; best = q; }
      }
      const p = best && ownOf(best);
      if (!p) return -1;
      ensurePlaced(p);
      p.frozen = true; p.keep = true; p.fx = x; p.fz = z; p.fh = facing; p.x = x; p.z = z; p.h = facing;
      return idOf(p);
    },
    unfreeze(id) { const p = find(id); if (p && ownSet.has(p)) { p.frozen = false; p.keep = false; } },
    // a place to stay away from: (x, z), radius r, for `seconds` (Infinity: for good). The app's people in it
    // are taken in and walk out (frame()).
    avoid(x, z, r, seconds = 60) {
      zones.push({ x, z, r, until: performance.now() + seconds * 1000 });
      for (const q of everyone()) if (ownSet.has(q) && q.state === 'walk' && !q.parent) { q.planFor = null; q.zoneT = rnd(0, 0.3); }
      return zones.length;
    },
    get zones() { return zones.map((z) => ({ x: z.x, z: z.z, r: z.r })); },
    // Something scary (a gunshot) at (x, z): everyone outside within radius runs away from it.
    alarm(x, z, radius, seconds) {
      let fled = 0;
      for (const q of everyone()) {
        if (q.state === 'inside' || q.state === 'down' || q.state === 'gone') continue;
        if (Math.hypot(q.x - x, q.z - z) > radius) continue;
        const p = ownOf(q, false);
        if (p) { panic(p, x, z, seconds); fled++; }
      }
      return fled;
    },
    // An explosion at (x, z): everyone within knockRadius falls over (away from it), everyone within
    // panicRadius runs away for about panicSeconds. fireFrom (an explosion; not the monster's stamping):
    // people from there to BLAST_FIRE_BAND further out (about 5 m outside where people are blown apart)
    // catch fire half of the time.
    blast(x, z, knockRadius, panicRadius, panicSeconds, fireFrom) {
      let down = 0, fled = 0, burned = 0;
      for (const q of everyone()) {
        if (q.state === 'inside' || q.state === 'down' || q.state === 'gone') continue;
        const dx = q.x - x, dz = q.z - z, dist = Math.hypot(dx, dz);
        if (fireFrom !== undefined && dist >= fireFrom && dist <= fireFrom + BLAST_FIRE_BAND && Math.random() < BLAST_FIRE_CHANCE && ignite(q, x, z)) burned++;
        else if (dist <= knockRadius) { const p = ownOf(q); if (p && knockDownP(p, { x: dx || 1e-3, y: 0, z: dz }, 'blast')) down++; }
        else if (dist <= panicRadius) { const p = ownOf(q, false); if (p) { panic(p, x, z, panicSeconds); fled++; } }
      }
      return { down, fled, burned };
    },
    // set this person on fire (the fire came from fromX, fromZ: they run away from it); false when
    // they can't burn now (indoors, already burning, just put out)
    ignite(x, fromX, fromZ) { const p = find(x); return p ? ignite(p, fromX, fromZ) : false; },
    // everyone outside within r of (x, z) catches fire with this chance; returns how many
    igniteAround(x, z, r, chance = 1) {
      let n = 0;
      for (const q of everyone()) if (Math.hypot(q.x - x, q.z - z) <= r && Math.random() < chance && ignite(q, x, z)) n++;
      return n;
    },
    get burning() { return burning; },
    // burning ground at (x, z), radius r, for `seconds`: people keep away from it (and from where
    // they'd have to walk through it), and whoever stands in it catches fire (meteors)
    groundFire(x, z, r, seconds = 30) {
      groundFires.push({ x, z, r, until: now() + seconds });
      zones.push({ x, z, r: r + 0.1, until: performance.now() + seconds * 1000 });
      return groundFires.length;
    },
    get groundFires() { return groundFires.map((f) => ({ x: f.x, z: f.z, r: f.r })); },
    spatter: (x, y, z, dx, dz, n, speed, up) => spatter(x, y, z, dx, dz, n, speed, up),   // blood (n × the blood setting)
    // a scream at (x, z) (the cops on fire); voice: Hz, or random
    screamAt(x, z, voice, short) { scream({ x, z, voice }, 0, !!short); },
    // people indoors within radius of (x, z) die (the nuke); returns how many
    killInside(x, z, radius) {
      let n = 0;
      for (const q of everyone()) {
        if (q.state !== 'inside') continue;
        const at = q.insideAt || [q.x, q.z];
        if (Math.hypot(at[0] - x, at[1] - z) > radius) continue;
        dropInside(q); died({ x: at[0], z: at[1] }, 'inside'); n++;
      }
      return n;
    },
    // a building with footprint x0..x1 × z0..z1 comes down: everyone inside dies, people on the
    // street close to it are buried (knocked down), people further away run. Returns how many died.
    crush(x0, z0, x1, z1, margin = CRUSH_MARGIN, panicRadius = 3) {
      let n = 0;
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      for (const q of everyone()) {
        if (q.state === 'down' || q.state === 'gone') continue;
        if (q.state === 'inside') {
          const at = q.insideAt || [q.x, q.z];
          if (at[0] >= x0 - 0.1 && at[0] <= x1 + 0.1 && at[1] >= z0 - 0.1 && at[1] <= z1 + 0.1) { dropInside(q); died({ x: at[0], z: at[1] }, 'collapse'); n++; }
          continue;
        }
        const ox = Math.max(x0 - q.x, 0, q.x - x1), oz = Math.max(z0 - q.z, 0, q.z - z1), d = Math.hypot(ox, oz);
        const p = ownOf(q, d <= margin);
        if (!p) continue;
        if (d <= margin) { if (knockDownP(p, { x: p.x - cx || 1e-3, y: -0.5, z: p.z - cz }, 'collapse')) n++; }
        else if (d <= panicRadius) panic(p, cx, cz, 10);
      }
      return n;
    },
    get deaths() { return deaths; },
    get wounds() { return woundSlots.filter(Boolean).length; },  // bullet wounds drawn now (tests)
    // blood stuck to walls, trees, cars so far; places: buildings and trees that have stains now (tests)
    get stains() { return { ...stick.n, onCars: carList.filter(Boolean).length, places: stick.stained.size }; },
    get people() { return everyone(); },                        // read-only use (tests, other scripts): the app's and ours
    // someone jumps out of a car at (x, z) and runs away from (fromX, fromZ), screaming; returns their id
    addRunner(x, z, fromX, fromZ, seconds = 15) {
      if (!net || !net.edges.length || !V) return -1;
      const best = nearestEdge(x, z);                            // the nearest road line
      if (!best) return -1;
      // run the way that leads away from the danger
      const [ax, ay] = net.xy.get(best.a), [bx, by] = net.xy.get(best.b);
      const away = Math.hypot(bx - fromX, by - fromZ) > Math.hypot(ax - fromX, ay - fromZ);
      const p = newOwnAt(x, z);
      if (!p) return -1;
      if (away) placeOnEdge(p, best.a, best.b, best.s); else placeOnEdge(p, best.b, best.a, 1 - best.s);
      // on the sidewalk on the car's side of the road
      const r = rightOf(p.dir[0], p.dir[1]), lx = ax + (bx - ax) * best.s, lz = ay + (by - ay) * best.s;
      p.side = r[0] * (x - lx) + r[1] * (z - lz) >= 0 ? 1 : -1;
      const off = sideOffset(p);
      p.state = 'exit'; p.from = [x, z]; p.to = [lx + off[0] * SIDEWALK_OFFSET, lz + off[1] * SIDEWALK_OFFSET];
      p.t = 0; p.dur = Math.hypot(p.to[0] - x, p.to[1] - z) / (p.speed * PANIC_SPEED) + 0.05;
      p.h = Math.atan2(p.to[0] - x, p.to[1] - z);
      p.next = [p.a, p.b]; p.nextS = p.s;
      p.panic = seconds; p.fleeFrom = [fromX, fromZ];
      scream(p, 0.1);
      return idOf(p);
    },
    behead(x, d) { const p = alive(x); return p ? (HEADSHOTS ? behead(p, d) : knockDownP(p, d)) : false; },
    gib(x, px, pz, power) { const p = alive(x); return p ? gib(p, px, pz, power) : false; },
    // everyone within radius of (x, z) blown apart; returns how many
    gibAround(x, z, radius, power) {
      let n = 0;
      for (const q of everyone()) {
        if (q.state === 'inside' || q.state === 'gone' || Math.hypot(q.x - x, q.z - z) > radius) continue;
        const p = ownOf(q);
        if (p && gib(p, x, z, power)) n++;
      }
      return n;
    },
    // at (optional): the point where the bullet arrived – a shot ('shot', the default cause) leaves a wound there
    // a bullet (cause missing or 'shot') counts towards SHOTS_TO_KILL; anything else knocks them down at once
    knockDown(x, d, cause, at) { const p = alive(x); return p ? ((!cause || cause === 'shot') ? shoot(p, d, at) : knockDownP(p, d, cause, at)) : false; },
    // who's waiting for an ambulance: the hurt (standing, p.hurt) and the dead lying in the street
    // (not burnt to nothing, not taken, not in a zone that lasts for good). [{ id, x, z, dead, since }]
    casualties() {
      const out = [];
      for (const p of own) {
        if (!p || p.collected || p.state === 'gone' || p.state === 'inside') continue;
        if (p.hurt && p.state !== 'down' && !(p.panic > 0) && !(p.away > 0)) out.push({ id: idOf(p), x: p.x, z: p.z, dead: false, since: p.since || 0 });
        else if (p.state === 'down' && !p.gibbed) out.push({ id: idOf(p), x: p.x, z: p.z, dead: true, since: p.since || 0 });
      }
      return out;
    },
    // a visitor (see visitStep): walks the points pts ([[x, z] …], world) from the first; then
    // 'gone' (into a building or a car) or 'walk' (on along the sidewalks); wait: seconds before setting off.
    // Returns the id (-1: no room).
    visit(pts, then = 'gone', wait = 0) {
      if (!V || !pts || !pts.length) return -1;
      const p = newOwnAt(pts[0][0], pts[0][1]);
      if (!p) return -1;
      p.keep = true; p.visit = { pts: pts.slice(1), i: 0, then, wait };
      if (pts.length > 1) { const dx = pts[1][0] - pts[0][0], dz = pts[1][1] - pts[0][1], l = Math.hypot(dx, dz) || 1; p.dir = [dx / l, dz / l]; p.h = Math.atan2(dx, dz); }
      else p.dir = [0, 1];
      return idOf(p);
    },
    // the same for someone already walking near (x, z) (within r, calm, alone): they turn off and walk
    // the points from where they are. -1: nobody near.
    visitNear(x, z, r, pts, then = 'gone') {
      if (!V || !pts || !pts.length) return -1;
      let best = null, bd = r;
      for (const q of everyone()) {
        if (q.state !== 'walk' || q.parent || q.child || q.panic > 0 || q.burn || q.hurt || q.visit || q.stroll || q.frozen || q.scHold) continue;
        const d = Math.hypot(q.x - x, q.z - z);
        if (d < bd) { bd = d; best = q; }
      }
      const p = best && ownOf(best, false);
      if (!p) return -1;
      p.keep = true; p.visit = { pts: pts.slice(), i: 0, then, wait: 0 };
      return idOf(p);
    },
    // how a visitor is doing: 'walking', 'done' (got there), 'lost' (ran off, died, gone otherwise)
    visiting(x) {
      const p = find(x);
      if (!p) return 'lost';
      if (p.visit) return 'walking';
      return p.visitDone && (p.state === 'gone' || p.state === 'walk') && !p.hurt && !(p.panic > 0) ? 'done' : 'lost';
    },
    // taken away by the ambulance: the body (its pool and stains stay) or the hurt person is gone
    collect(x) {
      const p = find(x);
      if (!p || !ownSet.has(p) || p.state === 'gone' || p.collected) return false;
      p.collected = true; p.hurt = null; p.keep = false; p.state = 'gone'; p.squirt = 0; p.burn = null;
      return true;
    },
  };
})();
